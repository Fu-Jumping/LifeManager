/**
 * Zero-dependency PKZIP 2.0 archive reader/writer built on `node:zlib`.
 *
 * Supports:
 * - Compression methods: STORED (0) and DEFLATE (8)
 * - UTF-8 filenames (general purpose bit flag bit 11 = 0x0800)
 * - Strict path-traversal / Zip-Slip rejection, CRC32 & size verification,
 *   duplicate rejection, and zip-bomb resource caps.
 */
import zlib from 'node:zlib';

export interface ZipEntryInput {
  name: string;
  data: Buffer;
  compress?: boolean;
}

export interface ZipReadLimits {
  maxEntries?: number;
  maxTotalBytes?: number;
}

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;

const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

const FLAG_ENCRYPTED = 0x0001;
const FLAG_DATA_DESCRIPTOR = 0x0008;
const FLAG_UTF8 = 0x0800;

const VERSION_NEEDED_PKZIP_20 = 20;
const VERSION_MADE_BY_UNIX_20 = (3 << 8) | 20;

const DEFAULT_MAX_ENTRIES = 10_000;
const DEFAULT_MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const MAX_EOCD_SEARCH = 65_535 + 22;

const WINDOWS_DRIVE_PREFIX_RE = /^[A-Za-z]:/;

const hasControlChars = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
};

/**
 * Normalize and validate an archive entry path.
 * Rejects empty names, control chars, leading `/`, trailing `/`, Windows drive prefixes,
 * empty path segments, `.`, and `..` traversal segments.
 */
export const normalizeAndValidateZipEntryName = (rawName: string): string => {
  if (typeof rawName !== 'string') {
    throw new Error('Invalid ZIP entry name: expected string');
  }

  const normalized = rawName.replace(/\\/g, '/');
  if (normalized.length === 0) {
    throw new Error('Invalid ZIP entry name: empty name');
  }
  if (hasControlChars(normalized)) {
    throw new Error(`Invalid ZIP entry name (control characters): ${JSON.stringify(rawName)}`);
  }
  if (normalized.startsWith('/')) {
    throw new Error(`Invalid ZIP entry name (leading slash): ${rawName}`);
  }
  if (normalized.endsWith('/')) {
    throw new Error(`Invalid ZIP entry name (trailing slash): ${rawName}`);
  }
  if (WINDOWS_DRIVE_PREFIX_RE.test(normalized)) {
    throw new Error(`Invalid ZIP entry name (drive prefix): ${rawName}`);
  }

  const segments = normalized.split('/');
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..') {
      throw new Error(`Invalid ZIP entry name (unsafe path segment): ${rawName}`);
    }
  }

  return normalized;
};

const toDosDateTime = (date: Date): { dosTime: number; dosDate: number } => {
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const month = date.getMonth() + 1;
  const day = date.getDate();
  const hours = date.getHours();
  const minutes = date.getMinutes();
  const seconds = Math.floor(date.getSeconds() / 2);

  const dosTime = ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f);
  const dosDate = (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f);
  return { dosTime, dosDate };
};

interface PreparedZipRecord {
  nameBuf: Buffer;
  method: number;
  crc32: number;
  compressedData: Buffer;
  uncompressedSize: number;
  flags: number;
  dosTime: number;
  dosDate: number;
  localHeaderOffset: number;
}

export const createZipBuffer = (entries: readonly ZipEntryInput[]): Buffer => {
  const seenNames = new Set<string>();
  const { dosTime, dosDate } = toDosDateTime(new Date());

  const records: PreparedZipRecord[] = [];
  let currentOffset = 0;

  for (const entry of entries) {
    const normalizedName = normalizeAndValidateZipEntryName(entry.name);
    if (seenNames.has(normalizedName)) {
      throw new Error(`Duplicate ZIP entry name: ${normalizedName}`);
    }
    seenNames.add(normalizedName);

    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    const nameBuf = Buffer.from(normalizedName, 'utf8');
    const crc = zlib.crc32(rawData) >>> 0;

    let method = METHOD_STORED;
    let compressedData = rawData;

    if (entry.compress !== false && rawData.length > 0) {
      const deflated = zlib.deflateRawSync(rawData);
      if (entry.compress === true || deflated.length < rawData.length) {
        method = METHOD_DEFLATE;
        compressedData = deflated;
      }
    }

    records.push({
      nameBuf,
      method,
      crc32: crc,
      compressedData,
      uncompressedSize: rawData.length,
      flags: FLAG_UTF8,
      dosTime,
      dosDate,
      localHeaderOffset: currentOffset,
    });

    currentOffset += 30 + nameBuf.length + compressedData.length;
  }

  const centralDirOffset = currentOffset;
  let centralDirSize = 0;
  for (const rec of records) {
    centralDirSize += 46 + rec.nameBuf.length;
  }

  const totalSize = centralDirOffset + centralDirSize + 22;
  const output = Buffer.allocUnsafe(totalSize);

  let pos = 0;
  for (const rec of records) {
    output.writeUInt32LE(LOCAL_FILE_HEADER_SIG, pos);
    output.writeUInt16LE(VERSION_NEEDED_PKZIP_20, pos + 4);
    output.writeUInt16LE(rec.flags, pos + 6);
    output.writeUInt16LE(rec.method, pos + 8);
    output.writeUInt16LE(rec.dosTime, pos + 10);
    output.writeUInt16LE(rec.dosDate, pos + 12);
    output.writeUInt32LE(rec.crc32, pos + 14);
    output.writeUInt32LE(rec.compressedData.length, pos + 18);
    output.writeUInt32LE(rec.uncompressedSize, pos + 22);
    output.writeUInt16LE(rec.nameBuf.length, pos + 26);
    output.writeUInt16LE(0, pos + 28); // extra length
    rec.nameBuf.copy(output, pos + 30);
    rec.compressedData.copy(output, pos + 30 + rec.nameBuf.length);
    pos += 30 + rec.nameBuf.length + rec.compressedData.length;
  }

  for (const rec of records) {
    output.writeUInt32LE(CENTRAL_DIR_HEADER_SIG, pos);
    output.writeUInt16LE(VERSION_MADE_BY_UNIX_20, pos + 4);
    output.writeUInt16LE(VERSION_NEEDED_PKZIP_20, pos + 6);
    output.writeUInt16LE(rec.flags, pos + 8);
    output.writeUInt16LE(rec.method, pos + 10);
    output.writeUInt16LE(rec.dosTime, pos + 12);
    output.writeUInt16LE(rec.dosDate, pos + 14);
    output.writeUInt32LE(rec.crc32, pos + 16);
    output.writeUInt32LE(rec.compressedData.length, pos + 20);
    output.writeUInt32LE(rec.uncompressedSize, pos + 24);
    output.writeUInt16LE(rec.nameBuf.length, pos + 28);
    output.writeUInt16LE(0, pos + 30); // extra length
    output.writeUInt16LE(0, pos + 32); // comment length
    output.writeUInt16LE(0, pos + 34); // disk number start
    output.writeUInt16LE(0, pos + 36); // internal file attributes
    output.writeUInt32LE(0, pos + 38); // external file attributes
    output.writeUInt32LE(rec.localHeaderOffset, pos + 42);
    rec.nameBuf.copy(output, pos + 46);
    pos += 46 + rec.nameBuf.length;
  }

  output.writeUInt32LE(EOCD_SIG, pos);
  output.writeUInt16LE(0, pos + 4); // disk number
  output.writeUInt16LE(0, pos + 6); // cd start disk
  output.writeUInt16LE(records.length, pos + 8);
  output.writeUInt16LE(records.length, pos + 10);
  output.writeUInt32LE(centralDirSize, pos + 12);
  output.writeUInt32LE(centralDirOffset, pos + 16);
  output.writeUInt16LE(0, pos + 20); // comment length

  return output;
};

const findEocdOffset = (buf: Buffer): number => {
  if (buf.length < 22) {
    throw new Error('Invalid ZIP archive: file too small');
  }
  const minOffset = Math.max(0, buf.length - MAX_EOCD_SEARCH);
  for (let i = buf.length - 22; i >= minOffset; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) {
        return i;
      }
    }
  }
  throw new Error('Invalid ZIP archive: missing End of Central Directory');
};

export const readZipBuffer = (
  zipBuffer: Buffer,
  limits: ZipReadLimits = {},
): Map<string, Buffer> => {
  if (!Buffer.isBuffer(zipBuffer)) {
    throw new Error('Invalid ZIP archive: expected Buffer');
  }

  const maxEntries = limits.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxTotalBytes = limits.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;

  const eocdOffset = findEocdOffset(zipBuffer);
  const diskNumber = zipBuffer.readUInt16LE(eocdOffset + 4);
  const cdStartDisk = zipBuffer.readUInt16LE(eocdOffset + 6);
  const entriesOnDisk = zipBuffer.readUInt16LE(eocdOffset + 8);
  const totalEntries = zipBuffer.readUInt16LE(eocdOffset + 10);
  const cdSize = zipBuffer.readUInt32LE(eocdOffset + 12);
  const cdOffset = zipBuffer.readUInt32LE(eocdOffset + 16);

  if (diskNumber !== 0 || cdStartDisk !== 0 || entriesOnDisk !== totalEntries) {
    throw new Error('Unsupported multi-disk ZIP archive');
  }
  if (
    totalEntries === 0xffff ||
    cdSize === 0xffffffff ||
    cdOffset === 0xffffffff
  ) {
    throw new Error('Unsupported ZIP64 archive');
  }
  if (totalEntries > maxEntries) {
    throw new Error(`ZIP archive exceeds maxEntries limit (${totalEntries} > ${maxEntries})`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Invalid ZIP archive: central directory out of bounds');
  }

  const result = new Map<string, Buffer>();
  let totalUncompressedBytes = 0;
  let cdPos = cdOffset;

  for (let index = 0; index < totalEntries; index += 1) {
    if (cdPos + 46 > cdOffset + cdSize) {
      throw new Error('Invalid ZIP archive: truncated central directory entry');
    }
    if (zipBuffer.readUInt32LE(cdPos) !== CENTRAL_DIR_HEADER_SIG) {
      throw new Error('Invalid ZIP archive: bad central directory header signature');
    }

    const flags = zipBuffer.readUInt16LE(cdPos + 8);
    const method = zipBuffer.readUInt16LE(cdPos + 10);
    const expectedCrc32 = zipBuffer.readUInt32LE(cdPos + 16);
    const compressedSize = zipBuffer.readUInt32LE(cdPos + 20);
    const uncompressedSize = zipBuffer.readUInt32LE(cdPos + 24);
    const nameLen = zipBuffer.readUInt16LE(cdPos + 28);
    const extraLen = zipBuffer.readUInt16LE(cdPos + 30);
    const commentLen = zipBuffer.readUInt16LE(cdPos + 32);
    const localHeaderOffset = zipBuffer.readUInt32LE(cdPos + 42);

    const nextCdPos = cdPos + 46 + nameLen + extraLen + commentLen;
    if (nextCdPos > cdOffset + cdSize) {
      throw new Error('Invalid ZIP archive: central directory entry exceeds bounds');
    }

    if ((flags & FLAG_ENCRYPTED) !== 0) {
      throw new Error('Unsupported encrypted ZIP entry');
    }

    const rawName = zipBuffer.subarray(cdPos + 46, cdPos + 46 + nameLen).toString('utf8');
    const normalizedName = normalizeAndValidateZipEntryName(rawName);
    if (result.has(normalizedName)) {
      throw new Error(`Duplicate ZIP entry name: ${normalizedName}`);
    }

    if (uncompressedSize > maxTotalBytes || totalUncompressedBytes + uncompressedSize > maxTotalBytes) {
      throw new Error(`ZIP archive exceeds maxTotalBytes limit (${maxTotalBytes})`);
    }

    if (localHeaderOffset + 30 > cdOffset) {
      throw new Error(`Invalid ZIP archive: local header out of bounds for ${normalizedName}`);
    }
    if (zipBuffer.readUInt32LE(localHeaderOffset) !== LOCAL_FILE_HEADER_SIG) {
      throw new Error(`Invalid ZIP archive: bad local header signature for ${normalizedName}`);
    }

    const localFlags = zipBuffer.readUInt16LE(localHeaderOffset + 6);
    const localMethod = zipBuffer.readUInt16LE(localHeaderOffset + 8);
    const localCrc = zipBuffer.readUInt32LE(localHeaderOffset + 14);
    const localCompSize = zipBuffer.readUInt32LE(localHeaderOffset + 18);
    const localUncompSize = zipBuffer.readUInt32LE(localHeaderOffset + 22);
    const localNameLen = zipBuffer.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zipBuffer.readUInt16LE(localHeaderOffset + 28);

    if (localMethod !== method) {
      throw new Error(`Invalid ZIP archive: compression method mismatch for ${normalizedName}`);
    }

    if ((localFlags & FLAG_DATA_DESCRIPTOR) === 0) {
      if (
        localCrc !== expectedCrc32 ||
        localCompSize !== compressedSize ||
        localUncompSize !== uncompressedSize
      ) {
        throw new Error(`Invalid ZIP archive: local header metadata mismatch for ${normalizedName}`);
      }
    }

    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataStart > cdOffset || dataEnd > cdOffset) {
      throw new Error(`Invalid ZIP archive: compressed payload out of bounds for ${normalizedName}`);
    }

    const compressedSlice = zipBuffer.subarray(dataStart, dataEnd);
    let data: Buffer;

    if (method === METHOD_STORED) {
      if (compressedSize !== uncompressedSize) {
        throw new Error(`Invalid ZIP archive: STORED size mismatch for ${normalizedName}`);
      }
      data = Buffer.from(compressedSlice);
    } else if (method === METHOD_DEFLATE) {
      const remainingAllowed = maxTotalBytes - totalUncompressedBytes;
      const entryMaxOutput =
        uncompressedSize === 0
          ? 1
          : Math.min(remainingAllowed, Math.max(1, uncompressedSize + 1));
      try {
        data = zlib.inflateRawSync(compressedSlice, {
          maxOutputLength: entryMaxOutput,
        });
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        throw new Error(`Failed to inflate ZIP entry ${normalizedName}: ${message}`);
      }
      if (data.length !== uncompressedSize) {
        throw new Error(
          `Invalid ZIP archive: uncompressed size mismatch for ${normalizedName} (expected ${uncompressedSize}, got ${data.length})`,
        );
      }
    } else {
      throw new Error(`Unsupported ZIP compression method ${method} for ${normalizedName}`);
    }

    const actualCrc32 = zlib.crc32(data) >>> 0;
    if (actualCrc32 !== expectedCrc32) {
      throw new Error(
        `Corrupted ZIP entry ${normalizedName}: CRC32 mismatch (expected ${expectedCrc32}, got ${actualCrc32})`,
      );
    }

    totalUncompressedBytes += data.length;
    result.set(normalizedName, data);
    cdPos = nextCdPos;
  }

  if (cdPos !== cdOffset + cdSize) {
    throw new Error('Invalid ZIP archive: central directory size mismatch');
  }

  return result;
};

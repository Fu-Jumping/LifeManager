/**
 * Zero-dependency PKZIP 2.0 archive reader/writer built on `node:zlib`.
 *
 * Supports:
 * - Compression methods: STORED (0) and DEFLATE (8)
 * - UTF-8 filenames (general purpose bit flag bit 11 = 0x0800)
 * - Strict path-traversal / Zip-Slip rejection, CRC32 & size verification,
 *   duplicate rejection, and zip-bomb resource caps.
 */
import { constants as bufferConstants } from 'node:buffer';
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import zlib from 'node:zlib';

export interface ZipEntryInput {
  name: string;
  data: Buffer;
  compress?: boolean;
  mtime?: Date;
}

export type ZipFileEntrySource = {
  name: string;
  compress?: boolean;
  mtime?: Date;
} & ({ data: Buffer } | { filePath: string; size?: number });

export interface ZipLimits {
  maxEntries?: number;
  maxTotalBytes?: number;
}

export type ZipReadLimits = ZipLimits;
export interface ZipWriteLimits extends ZipLimits {
  maxArchiveBytes?: number;
}

export interface ZipArchiveEntryMeta {
  name: string;
  method: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  dataOffset: number;
  mtimeMs?: number;
}

export interface ZipArchiveIndex {
  totalUncompressedBytes: number;
  entries: Map<string, ZipArchiveEntryMeta>;
}

export type ZipLimitReason = 'maxEntries' | 'maxTotalBytes' | 'pkzip20Bounds';

export class ZipLimitError extends Error {
  readonly code = 'ZIP_LIMIT_EXCEEDED' as const;
  readonly reason: ZipLimitReason;

  constructor(reason: ZipLimitReason, message: string) {
    super(message);
    this.name = 'ZipLimitError';
    this.reason = reason;
  }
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

export const DEFAULT_MAX_ZIP_ENTRIES = 10_000;
export const DEFAULT_MAX_ZIP_TOTAL_BYTES = 512 * 1024 * 1024;
export const MAX_PKZIP20_ENTRIES = 0xfffe;
const MAX_PKZIP20_UINT16 = 0xffff;
const MAX_PKZIP20_UINT32 = 0xfffffffe;
const MAX_EOCD_SEARCH = 65_535 + 22;
const MAX_CENTRAL_DIR_BYTES = 64 * 1024 * 1024;
const MAX_SINGLE_CENTRAL_DIR_ENTRY_BYTES = 46 + 3 * MAX_PKZIP20_UINT16;

const assertValidCentralDirectorySize = (totalEntries: number, cdSize: number): void => {
  if (totalEntries === 0 && cdSize !== 0) {
    throw new Error('Invalid ZIP archive: non-empty central directory with zero entries');
  }
  if (cdSize < totalEntries * 46) {
    throw new Error('Invalid ZIP archive: central directory smaller than minimum entry header size');
  }
  const maxPlausibleCdBytes = Math.min(
    MAX_CENTRAL_DIR_BYTES,
    totalEntries * MAX_SINGLE_CENTRAL_DIR_ENTRY_BYTES,
  );
  if (cdSize > maxPlausibleCdBytes) {
    throw new Error(
      `Invalid ZIP archive: central directory size (${cdSize}) exceeds plausible limit for ${totalEntries} entries`,
    );
  }
};

const WINDOWS_DRIVE_PREFIX_RE = /^[A-Za-z]:/;

const utf8StrictDecoder = new TextDecoder('utf-8', { fatal: true });
const legacyNameDecoder = (() => {
  try {
    return new TextDecoder('gb18030', { fatal: true });
  } catch {
    return null;
  }
})();

const hasNonAsciiByte = (bytes: Uint8Array): boolean => {
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i]! >= 0x80) {
      return true;
    }
  }
  return false;
};

const decodeZipEntryName = (nameBytes: Buffer, flags: number): string => {
  if ((flags & FLAG_UTF8) !== 0 || !hasNonAsciiByte(nameBytes)) {
    try {
      return utf8StrictDecoder.decode(nameBytes);
    } catch {
      throw new Error('Invalid ZIP entry name: invalid UTF-8 byte sequence');
    }
  }
  try {
    return utf8StrictDecoder.decode(nameBytes);
  } catch {
    if (legacyNameDecoder) {
      try {
        return legacyNameDecoder.decode(nameBytes);
      } catch {
        throw new Error('Invalid ZIP entry name: invalid legacy GB18030 byte sequence');
      }
    }
    throw new Error('Invalid ZIP entry name: invalid UTF-8 byte sequence and GB18030 decoder unavailable');
  }
};

interface PayloadByteRange {
  start: number;
  end: number;
  name: string;
}

const insertAndCheckPayloadRange = (
  sortedRanges: PayloadByteRange[],
  start: number,
  end: number,
  name: string,
): void => {
  if (end <= start) return;
  const last = sortedRanges.length > 0 ? sortedRanges[sortedRanges.length - 1]! : null;
  if (!last || start >= last.end) {
    sortedRanges.push({ start, end, name });
    return;
  }
  let lo = 0;
  let hi = sortedRanges.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sortedRanges[mid]!.start <= start) {
      lo = mid + 1;
    } else {
      hi = mid;
    }
  }
  if (lo > 0) {
    const prev = sortedRanges[lo - 1]!;
    if (prev.start < end && start < prev.end) {
      throw new Error(`Invalid ZIP archive: overlapping compressed payload between ${prev.name} and ${name}`);
    }
  }
  if (lo < sortedRanges.length) {
    const next = sortedRanges[lo]!;
    if (next.start < end && start < next.end) {
      throw new Error(`Invalid ZIP archive: overlapping compressed payload between ${name} and ${next.name}`);
    }
  }
  sortedRanges.splice(lo, 0, { start, end, name });
};

const formatBytesForError = (bytes: number): string => {
  if (bytes >= 1024 * 1024) {
    const mb = bytes / (1024 * 1024);
    return `${Number.isInteger(mb) ? mb : mb.toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    const kb = bytes / 1024;
    return `${Number.isInteger(kb) ? kb : kb.toFixed(1)} KB`;
  }
  return `${bytes} B`;
};

const resolveLimitValue = (
  value: number | undefined,
  fallback: number,
  label: string,
): number => {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`Invalid ZIP ${label} limit: ${String(value)}`);
  }
  return Math.floor(value);
};

const resolveZipLimits = (limits: ZipLimits = {}): { maxEntries: number; maxTotalBytes: number } => ({
  maxEntries: resolveLimitValue(limits.maxEntries, DEFAULT_MAX_ZIP_ENTRIES, 'maxEntries'),
  maxTotalBytes: resolveLimitValue(limits.maxTotalBytes, DEFAULT_MAX_ZIP_TOTAL_BYTES, 'maxTotalBytes'),
});

const toCaseInsensitiveZipKey = (normalizedName: string): string => normalizedName.toLowerCase();

const createZipPathConflictTracker = () => {
  const fileKeys = new Map<string, string>();
  const dirKeys = new Map<string, string>();

  const assertAndRegister = (normalizedName: string, isDirectoryEntry: boolean): void => {
    const lowerPath = toCaseInsensitiveZipKey(normalizedName);
    const segments = lowerPath.split('/');

    let prefix = '';
    for (let i = 0; i < segments.length - 1; i += 1) {
      prefix = i === 0 ? segments[0]! : `${prefix}/${segments[i]!}`;
      const existingFile = fileKeys.get(prefix);
      if (existingFile !== undefined) {
        throw new Error(
          `Invalid ZIP archive (file/directory path conflict): ${existingFile} <-> ${normalizedName}（归档内同一路径同时作为文件与目录前缀出现）`,
        );
      }
      if (!dirKeys.has(prefix)) {
        dirKeys.set(prefix, normalizedName);
      }
    }

    if (isDirectoryEntry) {
      const existingFile = fileKeys.get(lowerPath);
      if (existingFile !== undefined) {
        throw new Error(
          `Invalid ZIP archive (file/directory path conflict): ${existingFile} <-> ${normalizedName}/（归档内同一路径同时作为文件与目录出现）`,
        );
      }
      if (!dirKeys.has(lowerPath)) {
        dirKeys.set(lowerPath, `${normalizedName}/`);
      }
    } else {
      const existingDirUser = dirKeys.get(lowerPath);
      if (existingDirUser !== undefined) {
        throw new Error(
          `Invalid ZIP archive (file/directory path conflict): ${normalizedName} <-> ${existingDirUser}（归档内同一路径同时作为文件与目录前缀出现）`,
        );
      }
      fileKeys.set(lowerPath, normalizedName);
    }
  };

  return { assertAndRegister };
};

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

const EXTENDED_TIMESTAMP_EXTRA_ID = 0x5455;
const EXTENDED_TIMESTAMP_EXTRA_LEN = 9;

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

const fromDosDateTime = (dosDate: number, dosTime: number): Date => {
  const year = ((dosDate >> 9) & 0x7f) + 1980;
  const month = (dosDate >> 5) & 0x0f;
  const day = dosDate & 0x1f;
  const hours = (dosTime >> 11) & 0x1f;
  const minutes = (dosTime >> 5) & 0x3f;
  const seconds = (dosTime & 0x1f) * 2;
  return new Date(year, Math.max(0, month - 1), Math.max(1, day), hours, minutes, seconds, 0);
};

const resolveEntryMtime = (mtime?: Date | null): Date => (
  mtime instanceof Date && Number.isFinite(mtime.getTime()) ? mtime : new Date()
);

const buildExtendedTimestampExtra = (date: Date): Buffer => {
  const buf = Buffer.allocUnsafe(EXTENDED_TIMESTAMP_EXTRA_LEN);
  buf.writeUInt16LE(EXTENDED_TIMESTAMP_EXTRA_ID, 0);
  buf.writeUInt16LE(5, 2);
  buf.writeUInt8(0x01, 4);
  const unixSeconds = Math.max(0, Math.min(0xffffffff, Math.floor(date.getTime() / 1000)));
  buf.writeUInt32LE(unixSeconds >>> 0, 5);
  return buf;
};

const parseExtendedTimestampExtra = (extraBuf: Buffer): number | undefined => {
  let offset = 0;
  while (offset + 4 <= extraBuf.length) {
    const headerId = extraBuf.readUInt16LE(offset);
    const dataSize = extraBuf.readUInt16LE(offset + 2);
    const dataStart = offset + 4;
    const dataEnd = dataStart + dataSize;
    if (dataEnd > extraBuf.length) {
      break;
    }
    if (headerId === EXTENDED_TIMESTAMP_EXTRA_ID && dataSize >= 5) {
      const flags = extraBuf.readUInt8(dataStart);
      if ((flags & 0x01) !== 0) {
        return extraBuf.readUInt32LE(dataStart + 1) * 1000;
      }
    }
    offset = dataEnd;
  }
  return undefined;
};

interface PreparedZipRecord {
  nameBuf: Buffer;
  extraBuf: Buffer;
  method: number;
  crc32: number;
  compressedData: Buffer;
  uncompressedSize: number;
  flags: number;
  dosTime: number;
  dosDate: number;
  localHeaderOffset: number;
}

export const createZipBuffer = (
  entries: readonly ZipEntryInput[],
  limits: ZipWriteLimits = {},
): Buffer => {
  const { maxEntries, maxTotalBytes } = resolveZipLimits(limits);

  if (entries.length > MAX_PKZIP20_ENTRIES) {
    throw new ZipLimitError(
      'maxEntries',
      `备份压缩包条目数量超过 PKZIP 2.0 格式上限（${entries.length} > ${MAX_PKZIP20_ENTRIES}，maxEntries），请精简笔记文件数量后重试`,
    );
  }
  if (entries.length > maxEntries) {
    throw new ZipLimitError(
      'maxEntries',
      `备份压缩包条目数量超过安全上限（${entries.length} > ${maxEntries}，maxEntries），请精简笔记附件或拆分目录后重试`,
    );
  }

  const seenNames = new Set<string>();
  const seenLowerNames = new Map<string, string>();
  const pathConflictTracker = createZipPathConflictTracker();
  const validatedEntries: Array<{
    normalizedName: string;
    nameBuf: Buffer;
    rawData: Buffer;
    compress?: boolean;
    mtime: Date;
  }> = [];
  let totalUncompressedBytes = 0;

  for (const entry of entries) {
    const normalizedName = normalizeAndValidateZipEntryName(entry.name);
    if (seenNames.has(normalizedName)) {
      throw new Error(`Duplicate ZIP entry name: ${normalizedName}`);
    }
    const lowerKey = toCaseInsensitiveZipKey(normalizedName);
    const conflictingName = seenLowerNames.get(lowerKey);
    if (conflictingName !== undefined) {
      throw new Error(
        `Duplicate ZIP entry name (case-insensitive path conflict): ${conflictingName} <-> ${normalizedName}（归档内存在仅大小写不同的重复路径，在 Windows/macOS 上会导致文件覆盖）`,
      );
    }
    pathConflictTracker.assertAndRegister(normalizedName, false);
    seenNames.add(normalizedName);
    seenLowerNames.set(lowerKey, normalizedName);

    const nameBuf = Buffer.from(normalizedName, 'utf8');
    if (nameBuf.length > MAX_PKZIP20_UINT16) {
      throw new ZipLimitError(
        'pkzip20Bounds',
        `备份条目路径过长，超过 ZIP 文件名长度上限：${normalizedName}`,
      );
    }

    const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
    if (rawData.length > MAX_PKZIP20_UINT32) {
      throw new ZipLimitError(
        'maxTotalBytes',
        `备份条目体积超过 PKZIP 2.0 单文件上限（maxTotalBytes）：${normalizedName}`,
      );
    }
    if (rawData.length > maxTotalBytes || totalUncompressedBytes + rawData.length > maxTotalBytes) {
      throw new ZipLimitError(
        'maxTotalBytes',
        `备份内容解压后总大小超过安全上限（最大 ${formatBytesForError(maxTotalBytes)}，maxTotalBytes），请清理笔记中的大体积附件后重试`,
      );
    }
    totalUncompressedBytes += rawData.length;

    validatedEntries.push({
      normalizedName,
      nameBuf,
      rawData,
      compress: entry.compress,
      mtime: resolveEntryMtime(entry.mtime),
    });
  }

  const records: PreparedZipRecord[] = [];
  let currentOffset = 0;

  for (const entry of validatedEntries) {
    const { normalizedName, nameBuf, rawData, mtime } = entry;
    const { dosTime, dosDate } = toDosDateTime(mtime);
    const extraBuf = buildExtendedTimestampExtra(mtime);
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

    if (compressedData.length > MAX_PKZIP20_UINT32 || currentOffset > MAX_PKZIP20_UINT32) {
      throw new ZipLimitError(
        'pkzip20Bounds',
        `备份压缩包体积超过 PKZIP 2.0 格式上限，无法打包条目：${normalizedName}`,
      );
    }

    records.push({
      nameBuf,
      extraBuf,
      method,
      crc32: crc,
      compressedData,
      uncompressedSize: rawData.length,
      flags: FLAG_UTF8,
      dosTime,
      dosDate,
      localHeaderOffset: currentOffset,
    });

    currentOffset += 30 + nameBuf.length + extraBuf.length + compressedData.length;
  }

  const centralDirOffset = currentOffset;
  let centralDirSize = 0;
  for (const rec of records) {
    centralDirSize += 46 + rec.nameBuf.length + rec.extraBuf.length;
  }

  if (centralDirOffset > MAX_PKZIP20_UINT32 || centralDirSize > MAX_PKZIP20_UINT32) {
    throw new ZipLimitError(
      'pkzip20Bounds',
      '备份压缩包中央目录偏移或大小超过 PKZIP 2.0 格式上限，请精简备份内容后重试',
    );
  }

  const totalSize = centralDirOffset + centralDirSize + 22;
  if (totalSize > bufferConstants.MAX_LENGTH) {
    throw new ZipLimitError(
      'pkzip20Bounds',
      '备份压缩包总大小超过单缓冲区长度上限，请精简备份内容后重试',
    );
  }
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
    output.writeUInt16LE(rec.extraBuf.length, pos + 28);
    rec.nameBuf.copy(output, pos + 30);
    rec.extraBuf.copy(output, pos + 30 + rec.nameBuf.length);
    rec.compressedData.copy(output, pos + 30 + rec.nameBuf.length + rec.extraBuf.length);
    pos += 30 + rec.nameBuf.length + rec.extraBuf.length + rec.compressedData.length;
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
    output.writeUInt16LE(rec.extraBuf.length, pos + 30);
    output.writeUInt16LE(0, pos + 32); // comment length
    output.writeUInt16LE(0, pos + 34); // disk number start
    output.writeUInt16LE(0, pos + 36); // internal file attributes
    output.writeUInt32LE(0, pos + 38); // external file attributes
    output.writeUInt32LE(rec.localHeaderOffset, pos + 42);
    rec.nameBuf.copy(output, pos + 46);
    rec.extraBuf.copy(output, pos + 46 + rec.nameBuf.length);
    pos += 46 + rec.nameBuf.length + rec.extraBuf.length;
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

  const { maxEntries, maxTotalBytes } = resolveZipLimits(limits);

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
    throw new ZipLimitError(
      'maxEntries',
      `ZIP archive exceeds maxEntries limit (${totalEntries} > ${maxEntries})`,
    );
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('Invalid ZIP archive: central directory out of bounds');
  }
  assertValidCentralDirectorySize(totalEntries, cdSize);

  const result = new Map<string, Buffer>();
  const seenLowerNames = new Map<string, string>();
  const pathConflictTracker = createZipPathConflictTracker();
  const payloadRanges: PayloadByteRange[] = [];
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

    const rawNameBytes = zipBuffer.subarray(cdPos + 46, cdPos + 46 + nameLen);
    const rawName = decodeZipEntryName(rawNameBytes, flags);
    const rawSlashNormalized = rawName.replace(/\\/g, '/');
    const isDirectoryEntry = rawSlashNormalized.endsWith('/');
    const normalizedName = isDirectoryEntry
      ? normalizeAndValidateZipEntryName(rawSlashNormalized.slice(0, -1))
      : normalizeAndValidateZipEntryName(rawName);
    if (isDirectoryEntry && (uncompressedSize !== 0 || compressedSize !== 0 || method !== METHOD_STORED)) {
      throw new Error(`Invalid ZIP directory entry (non-empty payload): ${rawName}`);
    }

    let lowerKey = '';
    if (!isDirectoryEntry) {
      if (result.has(normalizedName)) {
        throw new Error(`Duplicate ZIP entry name: ${normalizedName}`);
      }
      lowerKey = toCaseInsensitiveZipKey(normalizedName);
      const conflictingName = seenLowerNames.get(lowerKey);
      if (conflictingName !== undefined) {
        throw new Error(
          `Duplicate ZIP entry name (case-insensitive path conflict): ${conflictingName} <-> ${normalizedName}（归档内存在仅大小写不同的重复路径，在 Windows/macOS 上会导致文件覆盖）`,
        );
      }

      if (uncompressedSize > maxTotalBytes || totalUncompressedBytes + uncompressedSize > maxTotalBytes) {
        throw new ZipLimitError(
          'maxTotalBytes',
          `ZIP archive exceeds maxTotalBytes limit (${maxTotalBytes})`,
        );
      }
    }
    pathConflictTracker.assertAndRegister(normalizedName, isDirectoryEntry);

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

    if ((localFlags & FLAG_ENCRYPTED) !== 0) {
      throw new Error('Unsupported encrypted ZIP entry');
    }
    if (
      (localFlags & FLAG_UTF8) !== (flags & FLAG_UTF8) ||
      (localFlags & FLAG_DATA_DESCRIPTOR) !== (flags & FLAG_DATA_DESCRIPTOR)
    ) {
      throw new Error(`Invalid ZIP archive: local header flags mismatch for ${normalizedName}`);
    }
    if (localMethod !== method) {
      throw new Error(`Invalid ZIP archive: compression method mismatch for ${normalizedName}`);
    }

    const localNameStart = localHeaderOffset + 30;
    const localNameEnd = localNameStart + localNameLen;
    if (localNameEnd > cdOffset) {
      throw new Error(`Invalid ZIP archive: local header filename out of bounds for ${normalizedName}`);
    }
    const localNameBytes = zipBuffer.subarray(localNameStart, localNameEnd);
    if (!localNameBytes.equals(rawNameBytes)) {
      throw new Error(`Invalid ZIP archive: local header filename mismatch for ${normalizedName}`);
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

    const dataStart = localNameEnd + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataStart > cdOffset || dataEnd > cdOffset) {
      throw new Error(`Invalid ZIP archive: compressed payload out of bounds for ${normalizedName}`);
    }

    if (isDirectoryEntry) {
      cdPos = nextCdPos;
      continue;
    }

    if (compressedSize > 0) {
      insertAndCheckPayloadRange(payloadRanges, dataStart, dataEnd, normalizedName);
    }

    const compressedSlice = zipBuffer.subarray(dataStart, dataEnd);
    let data: Buffer;

    if (method === METHOD_STORED) {
      if (compressedSize !== uncompressedSize) {
        throw new Error(`Invalid ZIP archive: STORED size mismatch for ${normalizedName}`);
      }
      data = Buffer.from(compressedSlice);
    } else if (method === METHOD_DEFLATE) {
      if (compressedSize > 0 && uncompressedSize > 1024 * 1024 && uncompressedSize / compressedSize > 200) {
        throw new ZipLimitError(
          'maxTotalBytes',
          `ZIP 条目膨胀比异常（超过 200:1 安全上限），已拒绝解压：${normalizedName}`,
        );
      }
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
    seenLowerNames.set(lowerKey, normalizedName);
    cdPos = nextCdPos;
  }

  if (cdPos !== cdOffset + cdSize) {
    throw new Error('Invalid ZIP archive: central directory size mismatch');
  }

  return result;
};

const deflateRawAsync = promisify(zlib.deflateRaw);
const STREAM_COPY_HIGH_WATER_MARK = 64 * 1024;
const IN_MEMORY_DEFLATE_THRESHOLD_BYTES = 1024 * 1024;
const RETRYABLE_FS_CODES = new Set(['EPERM', 'EACCES', 'EBUSY']);
const RENAME_RETRY_DELAYS_MS = [25, 50, 100, 150, 200, 250, 300] as const;

const sleepMs = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const renameFileWithRetry = async (srcPath: string, destPath: string): Promise<void> => {
  for (let attempt = 0; attempt <= RENAME_RETRY_DELAYS_MS.length; attempt += 1) {
    try {
      await fs.rename(srcPath, destPath);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | null)?.code ?? '';
      const shouldRetry =
        attempt < RENAME_RETRY_DELAYS_MS.length && RETRYABLE_FS_CODES.has(code);
      if (!shouldRetry) {
        throw error;
      }
      await sleepMs(RENAME_RETRY_DELAYS_MS[attempt]!);
    }
  }
};

const writeAllToHandle = async (
  handle: fs.FileHandle,
  buffer: Buffer,
  position: number,
): Promise<void> => {
  let offset = 0;
  while (offset < buffer.length) {
    const { bytesWritten } = await handle.write(
      buffer,
      offset,
      buffer.length - offset,
      position + offset,
    );
    if (bytesWritten <= 0) {
      throw new Error('Unexpected zero-byte write while writing ZIP archive');
    }
    offset += bytesWritten;
  }
};

const readExactFromHandle = async (
  handle: fs.FileHandle,
  buffer: Buffer,
  length: number,
  position: number,
): Promise<void> => {
  let offset = 0;
  while (offset < length) {
    const { bytesRead } = await handle.read(
      buffer,
      offset,
      length - offset,
      position + offset,
    );
    if (bytesRead <= 0) {
      throw new Error('Invalid ZIP archive: unexpected end of file');
    }
    offset += bytesRead;
  }
};

interface StreamingZipRecord {
  nameBuf: Buffer;
  extraBuf: Buffer;
  method: number;
  crc32: number;
  compressedSize: number;
  uncompressedSize: number;
  flags: number;
  dosTime: number;
  dosDate: number;
  localHeaderOffset: number;
}

const buildLocalHeaderBuffer = (
  method: number,
  flags: number,
  dosTime: number,
  dosDate: number,
  crc32: number,
  compressedSize: number,
  uncompressedSize: number,
  nameLen: number,
  extraLen: number,
): Buffer => {
  const header = Buffer.allocUnsafe(30);
  header.writeUInt32LE(LOCAL_FILE_HEADER_SIG, 0);
  header.writeUInt16LE(VERSION_NEEDED_PKZIP_20, 4);
  header.writeUInt16LE(flags, 6);
  header.writeUInt16LE(method, 8);
  header.writeUInt16LE(dosTime, 10);
  header.writeUInt16LE(dosDate, 12);
  header.writeUInt32LE(crc32 >>> 0, 14);
  header.writeUInt32LE(compressedSize, 18);
  header.writeUInt32LE(uncompressedSize, 22);
  header.writeUInt16LE(nameLen, 26);
  header.writeUInt16LE(extraLen, 28);
  return header;
};

const buildCentralDirRecordBuffer = (rec: StreamingZipRecord): Buffer => {
  const buf = Buffer.allocUnsafe(46 + rec.nameBuf.length + rec.extraBuf.length);
  buf.writeUInt32LE(CENTRAL_DIR_HEADER_SIG, 0);
  buf.writeUInt16LE(VERSION_MADE_BY_UNIX_20, 4);
  buf.writeUInt16LE(VERSION_NEEDED_PKZIP_20, 6);
  buf.writeUInt16LE(rec.flags, 8);
  buf.writeUInt16LE(rec.method, 10);
  buf.writeUInt16LE(rec.dosTime, 12);
  buf.writeUInt16LE(rec.dosDate, 14);
  buf.writeUInt32LE(rec.crc32 >>> 0, 16);
  buf.writeUInt32LE(rec.compressedSize, 20);
  buf.writeUInt32LE(rec.uncompressedSize, 24);
  buf.writeUInt16LE(rec.nameBuf.length, 28);
  buf.writeUInt16LE(rec.extraBuf.length, 30);
  buf.writeUInt16LE(0, 32);
  buf.writeUInt16LE(0, 34);
  buf.writeUInt16LE(0, 36);
  buf.writeUInt32LE(0, 38);
  buf.writeUInt32LE(rec.localHeaderOffset, 42);
  rec.nameBuf.copy(buf, 46);
  rec.extraBuf.copy(buf, 46 + rec.nameBuf.length);
  return buf;
};

const buildEocdBuffer = (
  entryCount: number,
  centralDirSize: number,
  centralDirOffset: number,
): Buffer => {
  const buf = Buffer.allocUnsafe(22);
  buf.writeUInt32LE(EOCD_SIG, 0);
  buf.writeUInt16LE(0, 4);
  buf.writeUInt16LE(0, 6);
  buf.writeUInt16LE(entryCount, 8);
  buf.writeUInt16LE(entryCount, 10);
  buf.writeUInt32LE(centralDirSize, 12);
  buf.writeUInt32LE(centralDirOffset, 16);
  buf.writeUInt16LE(0, 20);
  return buf;
};

const streamFileIntoArchiveHandle = async (
  sourcePath: string,
  archiveHandle: fs.FileHandle,
  startOffset: number,
  computeCrc: boolean,
): Promise<{ bytes: number; crc32: number }> => {
  const { Transform, Writable } = await import('node:stream');
  const { pipeline } = await import('node:stream/promises');
  let bytes = 0;
  let crc = 0;
  let writeOffset = startOffset;

  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      bytes += chunk.length;
      if (computeCrc) {
        crc = zlib.crc32(chunk, crc);
      }
      callback(null, chunk);
    },
  });

  const sink = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      writeAllToHandle(archiveHandle, chunk, writeOffset)
        .then(() => {
          writeOffset += chunk.length;
          callback();
        })
        .catch((err: unknown) => callback(err instanceof Error ? err : new Error(String(err))));
    },
  });

  await pipeline(
    fsSync.createReadStream(sourcePath, { highWaterMark: STREAM_COPY_HIGH_WATER_MARK }),
    meter,
    sink,
  );

  return { bytes, crc32: crc >>> 0 };
};

const deflateFileToTarget = async (
  sourcePath: string,
  tempChunkPath: string | null,
): Promise<{
  uncompressedSize: number;
  compressedSize: number;
  crc32: number;
  inMemoryChunks: Buffer[] | null;
}> => {
  const { Transform, Writable } = await import('node:stream');
  const { pipeline } = await import('node:stream/promises');
  let uncompressedSize = 0;
  let compressedSize = 0;
  let crc = 0;
  const inMemoryChunks: Buffer[] | null = tempChunkPath === null ? [] : null;
  let chunkHandle: fs.FileHandle | null = null;
  let chunkOffset = 0;

  if (tempChunkPath !== null) {
    chunkHandle = await fs.open(tempChunkPath, 'w');
  }

  try {
    const meter = new Transform({
      transform(chunk: Buffer, _encoding, callback) {
        uncompressedSize += chunk.length;
        crc = zlib.crc32(chunk, crc);
        callback(null, chunk);
      },
    });

    const sink = new Writable({
      write(chunk: Buffer, _encoding, callback) {
        compressedSize += chunk.length;
        if (inMemoryChunks !== null) {
          inMemoryChunks.push(chunk);
          callback();
          return;
        }
        writeAllToHandle(chunkHandle!, chunk, chunkOffset)
          .then(() => {
            chunkOffset += chunk.length;
            callback();
          })
          .catch((err: unknown) => callback(err instanceof Error ? err : new Error(String(err))));
      },
    });

    await pipeline(
      fsSync.createReadStream(sourcePath, { highWaterMark: STREAM_COPY_HIGH_WATER_MARK }),
      meter,
      zlib.createDeflateRaw(),
      sink,
    );

    return {
      uncompressedSize,
      compressedSize,
      crc32: crc >>> 0,
      inMemoryChunks,
    };
  } finally {
    if (chunkHandle) {
      await chunkHandle.close().catch(() => undefined);
    }
  }
};

export const writeZipFileFromEntries = async (
  targetZipPath: string,
  entries: readonly ZipFileEntrySource[],
  limits: ZipWriteLimits = {},
): Promise<{ bytes: number }> => {
  const { maxEntries, maxTotalBytes } = resolveZipLimits(limits);
  const maxArchiveBytes = limits.maxArchiveBytes !== undefined
    ? resolveLimitValue(limits.maxArchiveBytes, DEFAULT_MAX_ZIP_TOTAL_BYTES, 'maxArchiveBytes')
    : undefined;

  if (entries.length > MAX_PKZIP20_ENTRIES) {
    throw new ZipLimitError(
      'maxEntries',
      `备份压缩包条目数量超过 PKZIP 2.0 格式上限（${entries.length} > ${MAX_PKZIP20_ENTRIES}，maxEntries），请精简笔记文件数量后重试`,
    );
  }
  if (entries.length > maxEntries) {
    throw new ZipLimitError(
      'maxEntries',
      `备份压缩包条目数量超过安全上限（${entries.length} > ${maxEntries}，maxEntries），请精简笔记附件或拆分目录后重试`,
    );
  }

  const seenNames = new Set<string>();
  const seenLowerNames = new Map<string, string>();
  const pathConflictTracker = createZipPathConflictTracker();
  const validatedEntries: Array<
    | {
      kind: 'buffer';
      normalizedName: string;
      nameBuf: Buffer;
      rawData: Buffer;
      compress?: boolean;
      mtime: Date;
    }
    | {
      kind: 'file';
      normalizedName: string;
      nameBuf: Buffer;
      filePath: string;
      declaredSize: number;
      compress?: boolean;
      mtime: Date;
    }
  > = [];
  let totalUncompressedBytes = 0;

  for (const entry of entries) {
    const normalizedName = normalizeAndValidateZipEntryName(entry.name);
    if (seenNames.has(normalizedName)) {
      throw new Error(`Duplicate ZIP entry name: ${normalizedName}`);
    }
    const lowerKey = toCaseInsensitiveZipKey(normalizedName);
    const conflictingName = seenLowerNames.get(lowerKey);
    if (conflictingName !== undefined) {
      throw new Error(
        `Duplicate ZIP entry name (case-insensitive path conflict): ${conflictingName} <-> ${normalizedName}（归档内存在仅大小写不同的重复路径，在 Windows/macOS 上会导致文件覆盖）`,
      );
    }
    pathConflictTracker.assertAndRegister(normalizedName, false);
    seenNames.add(normalizedName);
    seenLowerNames.set(lowerKey, normalizedName);

    const nameBuf = Buffer.from(normalizedName, 'utf8');
    if (nameBuf.length > MAX_PKZIP20_UINT16) {
      throw new ZipLimitError(
        'pkzip20Bounds',
        `备份条目路径过长，超过 ZIP 文件名长度上限：${normalizedName}`,
      );
    }

    if ('data' in entry) {
      const rawData = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data);
      if (rawData.length > MAX_PKZIP20_UINT32) {
        throw new ZipLimitError(
          'maxTotalBytes',
          `备份条目体积超过 PKZIP 2.0 单文件上限（maxTotalBytes）：${normalizedName}`,
        );
      }
      if (rawData.length > maxTotalBytes || totalUncompressedBytes + rawData.length > maxTotalBytes) {
        throw new ZipLimitError(
          'maxTotalBytes',
          `备份内容解压后总大小超过安全上限（最大 ${formatBytesForError(maxTotalBytes)}，maxTotalBytes），请清理笔记中的大体积附件后重试`,
        );
      }
      totalUncompressedBytes += rawData.length;
      validatedEntries.push({
        kind: 'buffer',
        normalizedName,
        nameBuf,
        rawData,
        compress: entry.compress,
        mtime: resolveEntryMtime(entry.mtime),
      });
    } else {
      const resolvedEntryFile = path.resolve(entry.filePath);
      const stat = await fs.stat(resolvedEntryFile);
      if (!stat.isFile()) {
        throw new Error(`Invalid ZIP file entry source (not a file): ${resolvedEntryFile}`);
      }
      const entrySize = stat.size;
      if (entrySize > MAX_PKZIP20_UINT32) {
        throw new ZipLimitError(
          'maxTotalBytes',
          `备份条目体积超过 PKZIP 2.0 单文件上限（maxTotalBytes）：${normalizedName}`,
        );
      }
      if (entrySize > maxTotalBytes || totalUncompressedBytes + entrySize > maxTotalBytes) {
        throw new ZipLimitError(
          'maxTotalBytes',
          `备份内容解压后总大小超过安全上限（最大 ${formatBytesForError(maxTotalBytes)}，maxTotalBytes），请清理笔记中的大体积附件后重试`,
        );
      }
      totalUncompressedBytes += entrySize;
      validatedEntries.push({
        kind: 'file',
        normalizedName,
        nameBuf,
        filePath: resolvedEntryFile,
        declaredSize: entrySize,
        compress: entry.compress,
        mtime: entry.mtime instanceof Date && Number.isFinite(entry.mtime.getTime())
          ? entry.mtime
          : stat.mtime,
      });
    }
  }

  const resolvedTarget = path.resolve(targetZipPath);
  const targetDir = path.dirname(resolvedTarget);
  await fs.mkdir(targetDir, { recursive: true });
  const tempZipPath = path.join(targetDir, `.lm-${crypto.randomBytes(6).toString('hex')}.tmp`);
  let archiveHandle: fs.FileHandle | null = await fs.open(tempZipPath, 'w');

  try {
    const records: StreamingZipRecord[] = [];
    let currentOffset = 0;
    let streamedTotalUncompressed = 0;

    for (const entry of validatedEntries) {
      if (currentOffset > MAX_PKZIP20_UINT32) {
        throw new ZipLimitError(
          'pkzip20Bounds',
          `备份压缩包体积超过 PKZIP 2.0 格式上限，无法打包条目：${entry.normalizedName}`,
        );
      }

      const localHeaderOffset = currentOffset;
      const { dosTime, dosDate } = toDosDateTime(entry.mtime);
      const extraBuf = buildExtendedTimestampExtra(entry.mtime);

      if (entry.kind === 'buffer') {
        const { rawData, nameBuf, normalizedName } = entry;
        const crc = zlib.crc32(rawData) >>> 0;
        let method = METHOD_STORED;
        let payload = rawData;

        if (entry.compress !== false && rawData.length > 0) {
          const deflated = await deflateRawAsync(rawData);
          if (entry.compress === true || deflated.length < rawData.length) {
            method = METHOD_DEFLATE;
            payload = deflated;
          }
        }

        if (payload.length > MAX_PKZIP20_UINT32 || localHeaderOffset + 30 + nameBuf.length + extraBuf.length + payload.length > MAX_PKZIP20_UINT32) {
          throw new ZipLimitError(
            'pkzip20Bounds',
            `备份压缩包体积超过 PKZIP 2.0 格式上限，无法打包条目：${normalizedName}`,
          );
        }

        const header = buildLocalHeaderBuffer(
          method,
          FLAG_UTF8,
          dosTime,
          dosDate,
          crc,
          payload.length,
          rawData.length,
          nameBuf.length,
          extraBuf.length,
        );
        await writeAllToHandle(archiveHandle, header, localHeaderOffset);
        await writeAllToHandle(archiveHandle, nameBuf, localHeaderOffset + 30);
        await writeAllToHandle(archiveHandle, extraBuf, localHeaderOffset + 30 + nameBuf.length);
        if (payload.length > 0) {
          await writeAllToHandle(archiveHandle, payload, localHeaderOffset + 30 + nameBuf.length + extraBuf.length);
        }

        records.push({
          nameBuf,
          extraBuf,
          method,
          crc32: crc,
          compressedSize: payload.length,
          uncompressedSize: rawData.length,
          flags: FLAG_UTF8,
          dosTime,
          dosDate,
          localHeaderOffset,
        });
        streamedTotalUncompressed += rawData.length;
        currentOffset = localHeaderOffset + 30 + nameBuf.length + extraBuf.length + payload.length;
        continue;
      }

      const { filePath, declaredSize, nameBuf, normalizedName } = entry;
      if (entry.compress === false || declaredSize === 0) {
        const placeholder = buildLocalHeaderBuffer(
          METHOD_STORED,
          FLAG_UTF8,
          dosTime,
          dosDate,
          0,
          0,
          0,
          nameBuf.length,
          extraBuf.length,
        );
        await writeAllToHandle(archiveHandle, placeholder, localHeaderOffset);
        await writeAllToHandle(archiveHandle, nameBuf, localHeaderOffset + 30);
        await writeAllToHandle(archiveHandle, extraBuf, localHeaderOffset + 30 + nameBuf.length);

        const payloadOffset = localHeaderOffset + 30 + nameBuf.length + extraBuf.length;
        const { bytes: actualSize, crc32 } = await streamFileIntoArchiveHandle(
          filePath,
          archiveHandle,
          payloadOffset,
          true,
        );

        if (actualSize > MAX_PKZIP20_UINT32 || payloadOffset + actualSize > MAX_PKZIP20_UINT32) {
          throw new ZipLimitError(
            'pkzip20Bounds',
            `备份压缩包体积超过 PKZIP 2.0 格式上限，无法打包条目：${normalizedName}`,
          );
        }
        if (actualSize > maxTotalBytes || streamedTotalUncompressed + actualSize > maxTotalBytes) {
          throw new ZipLimitError(
            'maxTotalBytes',
            `备份内容解压后总大小超过安全上限（最大 ${formatBytesForError(maxTotalBytes)}，maxTotalBytes），请清理笔记中的大体积附件后重试`,
          );
        }

        const finalHeader = buildLocalHeaderBuffer(
          METHOD_STORED,
          FLAG_UTF8,
          dosTime,
          dosDate,
          crc32,
          actualSize,
          actualSize,
          nameBuf.length,
          extraBuf.length,
        );
        await writeAllToHandle(archiveHandle, finalHeader, localHeaderOffset);

        records.push({
          nameBuf,
          extraBuf,
          method: METHOD_STORED,
          crc32,
          compressedSize: actualSize,
          uncompressedSize: actualSize,
          flags: FLAG_UTF8,
          dosTime,
          dosDate,
          localHeaderOffset,
        });
        streamedTotalUncompressed += actualSize;
        currentOffset = payloadOffset + actualSize;
        continue;
      }

      const tempChunkPath = declaredSize <= IN_MEMORY_DEFLATE_THRESHOLD_BYTES
        ? null
        : path.join(targetDir, `.lm-entry-${crypto.randomBytes(6).toString('hex')}.tmp`);

      try {
        const deflatedResult = await deflateFileToTarget(filePath, tempChunkPath);
        const actualSize = deflatedResult.uncompressedSize;
        if (actualSize > MAX_PKZIP20_UINT32) {
          throw new ZipLimitError(
            'maxTotalBytes',
            `备份条目体积超过 PKZIP 2.0 单文件上限（maxTotalBytes）：${normalizedName}`,
          );
        }
        if (actualSize > maxTotalBytes || streamedTotalUncompressed + actualSize > maxTotalBytes) {
          throw new ZipLimitError(
            'maxTotalBytes',
            `备份内容解压后总大小超过安全上限（最大 ${formatBytesForError(maxTotalBytes)}，maxTotalBytes），请清理笔记中的大体积附件后重试`,
          );
        }

        const useStored = entry.compress === undefined && deflatedResult.compressedSize >= actualSize;
        const finalMethod = useStored ? METHOD_STORED : METHOD_DEFLATE;
        const finalCompressedSize = useStored ? actualSize : deflatedResult.compressedSize;
        const payloadOffset = localHeaderOffset + 30 + nameBuf.length + extraBuf.length;

        if (finalCompressedSize > MAX_PKZIP20_UINT32 || payloadOffset + finalCompressedSize > MAX_PKZIP20_UINT32) {
          throw new ZipLimitError(
            'pkzip20Bounds',
            `备份压缩包体积超过 PKZIP 2.0 格式上限，无法打包条目：${normalizedName}`,
          );
        }

        const header = buildLocalHeaderBuffer(
          finalMethod,
          FLAG_UTF8,
          dosTime,
          dosDate,
          deflatedResult.crc32,
          finalCompressedSize,
          actualSize,
          nameBuf.length,
          extraBuf.length,
        );
        await writeAllToHandle(archiveHandle, header, localHeaderOffset);
        await writeAllToHandle(archiveHandle, nameBuf, localHeaderOffset + 30);
        await writeAllToHandle(archiveHandle, extraBuf, localHeaderOffset + 30 + nameBuf.length);

        if (useStored) {
          const copied = await streamFileIntoArchiveHandle(filePath, archiveHandle, payloadOffset, true);
          if (copied.bytes !== actualSize || copied.crc32 !== deflatedResult.crc32) {
            throw new Error(`File content changed while archiving ZIP entry: ${normalizedName}`);
          }
        } else if (deflatedResult.inMemoryChunks !== null) {
          let chunkPos = payloadOffset;
          for (const chunk of deflatedResult.inMemoryChunks) {
            if (chunk.length > 0) {
              await writeAllToHandle(archiveHandle, chunk, chunkPos);
              chunkPos += chunk.length;
            }
          }
        } else if (tempChunkPath !== null) {
          const copied = await streamFileIntoArchiveHandle(tempChunkPath, archiveHandle, payloadOffset, false);
          if (copied.bytes !== finalCompressedSize) {
            throw new Error(`Temporary deflated chunk size mismatch for ZIP entry: ${normalizedName}`);
          }
        }

        records.push({
          nameBuf,
          extraBuf,
          method: finalMethod,
          crc32: deflatedResult.crc32,
          compressedSize: finalCompressedSize,
          uncompressedSize: actualSize,
          flags: FLAG_UTF8,
          dosTime,
          dosDate,
          localHeaderOffset,
        });
        streamedTotalUncompressed += actualSize;
        currentOffset = payloadOffset + finalCompressedSize;
      } finally {
        if (tempChunkPath !== null) {
          await fs.rm(tempChunkPath, { force: true }).catch(() => undefined);
        }
      }
    }

    const centralDirOffset = currentOffset;
    let centralDirSize = 0;
    for (const rec of records) {
      centralDirSize += 46 + rec.nameBuf.length + rec.extraBuf.length;
    }

    if (centralDirOffset > MAX_PKZIP20_UINT32 || centralDirSize > MAX_PKZIP20_UINT32) {
      throw new ZipLimitError(
        'pkzip20Bounds',
        '备份压缩包中央目录偏移或大小超过 PKZIP 2.0 格式上限，请精简备份内容后重试',
      );
    }

    let cdWritePos = centralDirOffset;
    for (const rec of records) {
      const cdRecord = buildCentralDirRecordBuffer(rec);
      await writeAllToHandle(archiveHandle, cdRecord, cdWritePos);
      cdWritePos += cdRecord.length;
    }

    const eocdBuf = buildEocdBuffer(records.length, centralDirSize, centralDirOffset);
    await writeAllToHandle(archiveHandle, eocdBuf, cdWritePos);

    await archiveHandle.datasync?.().catch(() => undefined);
    await archiveHandle.close();
    archiveHandle = null;

    const finalStat = await fs.stat(tempZipPath);
    if (maxArchiveBytes !== undefined && finalStat.size > maxArchiveBytes) {
      throw new ZipLimitError(
        'maxTotalBytes',
        `生成的备份压缩包体积超过安全上限（最大 ${formatBytesForError(maxArchiveBytes)}，maxTotalBytes），请清理笔记中的大体积附件后重试`,
      );
    }

    await renameFileWithRetry(tempZipPath, resolvedTarget);
    return { bytes: finalStat.size };
  } catch (error) {
    if (archiveHandle) {
      await archiveHandle.close().catch(() => undefined);
      archiveHandle = null;
    }
    await fs.rm(tempZipPath, { force: true }).catch(() => undefined);
    throw error;
  }
};

export const readZipIndexFromFile = async (
  zipFilePath: string,
  limits: ZipReadLimits = {},
): Promise<ZipArchiveIndex> => {
  const { maxEntries, maxTotalBytes } = resolveZipLimits(limits);
  const resolvedPath = path.resolve(zipFilePath);
  const handle = await fs.open(resolvedPath, 'r');

  try {
    const stat = await handle.stat();
    const fileSize = stat.size;
    if (fileSize < 22) {
      throw new Error('Invalid ZIP archive: file too small');
    }

    const tailSize = Math.min(fileSize, MAX_EOCD_SEARCH);
    const tailStart = fileSize - tailSize;
    const tailBuf = Buffer.allocUnsafe(tailSize);
    await readExactFromHandle(handle, tailBuf, tailSize, tailStart);

    const eocdRelOffset = findEocdOffset(tailBuf);
    const eocdOffset = tailStart + eocdRelOffset;

    const diskNumber = tailBuf.readUInt16LE(eocdRelOffset + 4);
    const cdStartDisk = tailBuf.readUInt16LE(eocdRelOffset + 6);
    const entriesOnDisk = tailBuf.readUInt16LE(eocdRelOffset + 8);
    const totalEntries = tailBuf.readUInt16LE(eocdRelOffset + 10);
    const cdSize = tailBuf.readUInt32LE(eocdRelOffset + 12);
    const cdOffset = tailBuf.readUInt32LE(eocdRelOffset + 16);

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
      throw new ZipLimitError(
        'maxEntries',
        `ZIP archive exceeds maxEntries limit (${totalEntries} > ${maxEntries})`,
      );
    }
    if (cdOffset + cdSize > eocdOffset) {
      throw new Error('Invalid ZIP archive: central directory out of bounds');
    }
    assertValidCentralDirectorySize(totalEntries, cdSize);

    const cdBuf = Buffer.allocUnsafe(cdSize);
    if (cdSize > 0) {
      await readExactFromHandle(handle, cdBuf, cdSize, cdOffset);
    }

    const entries = new Map<string, ZipArchiveEntryMeta>();
    const seenLowerNames = new Map<string, string>();
    const pathConflictTracker = createZipPathConflictTracker();
    const payloadRanges: PayloadByteRange[] = [];
    const localHeaderBuf = Buffer.allocUnsafe(30);
    let totalUncompressedBytes = 0;
    let cdPos = 0;

    for (let index = 0; index < totalEntries; index += 1) {
      if (cdPos + 46 > cdSize) {
        throw new Error('Invalid ZIP archive: truncated central directory entry');
      }
      if (cdBuf.readUInt32LE(cdPos) !== CENTRAL_DIR_HEADER_SIG) {
        throw new Error('Invalid ZIP archive: bad central directory header signature');
      }

      const flags = cdBuf.readUInt16LE(cdPos + 8);
      const method = cdBuf.readUInt16LE(cdPos + 10);
      const dosTime = cdBuf.readUInt16LE(cdPos + 12);
      const dosDate = cdBuf.readUInt16LE(cdPos + 14);
      const expectedCrc32 = cdBuf.readUInt32LE(cdPos + 16);
      const compressedSize = cdBuf.readUInt32LE(cdPos + 20);
      const uncompressedSize = cdBuf.readUInt32LE(cdPos + 24);
      const nameLen = cdBuf.readUInt16LE(cdPos + 28);
      const extraLen = cdBuf.readUInt16LE(cdPos + 30);
      const commentLen = cdBuf.readUInt16LE(cdPos + 32);
      const localHeaderOffset = cdBuf.readUInt32LE(cdPos + 42);

      const nextCdPos = cdPos + 46 + nameLen + extraLen + commentLen;
      if (nextCdPos > cdSize) {
        throw new Error('Invalid ZIP archive: central directory entry exceeds bounds');
      }

      if ((flags & FLAG_ENCRYPTED) !== 0) {
        throw new Error('Unsupported encrypted ZIP entry');
      }

      const rawNameBytes = cdBuf.subarray(cdPos + 46, cdPos + 46 + nameLen);
      const rawName = decodeZipEntryName(rawNameBytes, flags);
      const rawSlashNormalized = rawName.replace(/\\/g, '/');
      const isDirectoryEntry = rawSlashNormalized.endsWith('/');
      const normalizedName = isDirectoryEntry
        ? normalizeAndValidateZipEntryName(rawSlashNormalized.slice(0, -1))
        : normalizeAndValidateZipEntryName(rawName);
      if (isDirectoryEntry && (uncompressedSize !== 0 || compressedSize !== 0 || method !== METHOD_STORED)) {
        throw new Error(`Invalid ZIP directory entry (non-empty payload): ${rawName}`);
      }

      let lowerKey = '';
      if (!isDirectoryEntry) {
        if (entries.has(normalizedName)) {
          throw new Error(`Duplicate ZIP entry name: ${normalizedName}`);
        }
        lowerKey = toCaseInsensitiveZipKey(normalizedName);
        const conflictingName = seenLowerNames.get(lowerKey);
        if (conflictingName !== undefined) {
          throw new Error(
            `Duplicate ZIP entry name (case-insensitive path conflict): ${conflictingName} <-> ${normalizedName}（归档内存在仅大小写不同的重复路径，在 Windows/macOS 上会导致文件覆盖）`,
          );
        }

        if (uncompressedSize > maxTotalBytes || totalUncompressedBytes + uncompressedSize > maxTotalBytes) {
          throw new ZipLimitError(
            'maxTotalBytes',
            `ZIP archive exceeds maxTotalBytes limit (${maxTotalBytes})`,
          );
        }

        if (method !== METHOD_STORED && method !== METHOD_DEFLATE) {
          throw new Error(`Unsupported ZIP compression method ${method} for ${normalizedName}`);
        }
      }
      pathConflictTracker.assertAndRegister(normalizedName, isDirectoryEntry);

      if (localHeaderOffset + 30 > cdOffset) {
        throw new Error(`Invalid ZIP archive: local header out of bounds for ${normalizedName}`);
      }

      await readExactFromHandle(handle, localHeaderBuf, 30, localHeaderOffset);
      if (localHeaderBuf.readUInt32LE(0) !== LOCAL_FILE_HEADER_SIG) {
        throw new Error(`Invalid ZIP archive: bad local header signature for ${normalizedName}`);
      }

      const localFlags = localHeaderBuf.readUInt16LE(6);
      const localMethod = localHeaderBuf.readUInt16LE(8);
      const localCrc = localHeaderBuf.readUInt32LE(14);
      const localCompSize = localHeaderBuf.readUInt32LE(18);
      const localUncompSize = localHeaderBuf.readUInt32LE(22);
      const localNameLen = localHeaderBuf.readUInt16LE(26);
      const localExtraLen = localHeaderBuf.readUInt16LE(28);

      if ((localFlags & FLAG_ENCRYPTED) !== 0) {
        throw new Error('Unsupported encrypted ZIP entry');
      }
      if (
        (localFlags & FLAG_UTF8) !== (flags & FLAG_UTF8) ||
        (localFlags & FLAG_DATA_DESCRIPTOR) !== (flags & FLAG_DATA_DESCRIPTOR)
      ) {
        throw new Error(`Invalid ZIP archive: local header flags mismatch for ${normalizedName}`);
      }
      if (localMethod !== method) {
        throw new Error(`Invalid ZIP archive: compression method mismatch for ${normalizedName}`);
      }

      const localNameStart = localHeaderOffset + 30;
      const localNameEnd = localNameStart + localNameLen;
      if (localNameEnd > cdOffset) {
        throw new Error(`Invalid ZIP archive: local header filename out of bounds for ${normalizedName}`);
      }
      const localNameBytes = Buffer.allocUnsafe(localNameLen);
      if (localNameLen > 0) {
        await readExactFromHandle(handle, localNameBytes, localNameLen, localNameStart);
      }
      if (!localNameBytes.equals(rawNameBytes)) {
        throw new Error(`Invalid ZIP archive: local header filename mismatch for ${normalizedName}`);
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

      const dataOffset = localNameEnd + localExtraLen;
      const dataEnd = dataOffset + compressedSize;
      if (dataOffset > cdOffset || dataEnd > cdOffset) {
        throw new Error(`Invalid ZIP archive: compressed payload out of bounds for ${normalizedName}`);
      }

      if (isDirectoryEntry) {
        cdPos = nextCdPos;
        continue;
      }

      if (method === METHOD_STORED && compressedSize !== uncompressedSize) {
        throw new Error(`Invalid ZIP archive: STORED size mismatch for ${normalizedName}`);
      }

      if (compressedSize > 0) {
        insertAndCheckPayloadRange(payloadRanges, dataOffset, dataEnd, normalizedName);
      }

      const extraStart = cdPos + 46 + nameLen;
      const cdExtraBuf = extraLen > 0 ? cdBuf.subarray(extraStart, extraStart + extraLen) : null;
      const mtimeMs = (cdExtraBuf ? parseExtendedTimestampExtra(cdExtraBuf) : undefined)
        ?? fromDosDateTime(dosDate, dosTime).getTime();

      entries.set(normalizedName, {
        name: normalizedName,
        method,
        crc32: expectedCrc32 >>> 0,
        compressedSize,
        uncompressedSize,
        dataOffset,
        mtimeMs,
      });
      seenLowerNames.set(lowerKey, normalizedName);
      totalUncompressedBytes += uncompressedSize;
      cdPos = nextCdPos;
    }

    if (cdPos !== cdSize) {
      throw new Error('Invalid ZIP archive: central directory size mismatch');
    }

    return { totalUncompressedBytes, entries };
  } finally {
    await handle.close();
  }
};

const consumeZipEntryStream = async (
  zipFilePath: string,
  meta: ZipArchiveEntryMeta,
  limits: ZipReadLimits | undefined,
  onChunk: (chunk: Buffer) => Promise<void> | void,
): Promise<{ bytes: number }> => {
  const { maxTotalBytes } = resolveZipLimits(limits);
  if (meta.uncompressedSize > maxTotalBytes) {
    throw new ZipLimitError(
      'maxTotalBytes',
      `ZIP archive exceeds maxTotalBytes limit (${maxTotalBytes})`,
    );
  }

  if (meta.method !== METHOD_STORED && meta.method !== METHOD_DEFLATE) {
    throw new Error(`Unsupported ZIP compression method ${meta.method} for ${meta.name}`);
  }
  if (meta.method === METHOD_STORED && meta.compressedSize !== meta.uncompressedSize) {
    throw new Error(`Invalid ZIP archive: STORED size mismatch for ${meta.name}`);
  }

  if (meta.compressedSize === 0) {
    if (meta.method === METHOD_STORED) {
      if (meta.uncompressedSize !== 0) {
        throw new Error(
          `Invalid ZIP archive: uncompressed size mismatch for ${meta.name} (expected ${meta.uncompressedSize}, got 0)`,
        );
      }
      if ((0 >>> 0) !== meta.crc32) {
        throw new Error(
          `Corrupted ZIP entry ${meta.name}: CRC32 mismatch (expected ${meta.crc32}, got 0)`,
        );
      }
      return { bytes: 0 };
    }
    throw new Error(`Failed to inflate ZIP entry ${meta.name}: empty deflate payload`);
  }

  const { Writable } = await import('node:stream');
  const { pipeline } = await import('node:stream/promises');
  const resolvedPath = path.resolve(zipFilePath);
  const rawStream = fsSync.createReadStream(resolvedPath, {
    start: meta.dataOffset,
    end: meta.dataOffset + meta.compressedSize - 1,
    highWaterMark: STREAM_COPY_HIGH_WATER_MARK,
  });

  let actualBytes = 0;
  let crc = 0;

  const sink = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      actualBytes += chunk.length;
      if (actualBytes > maxTotalBytes) {
        callback(new ZipLimitError('maxTotalBytes', `ZIP archive exceeds maxTotalBytes limit (${maxTotalBytes})`));
        return;
      }
      if (actualBytes > meta.uncompressedSize) {
        callback(
          new Error(
            `Invalid ZIP archive: uncompressed size mismatch for ${meta.name} (expected ${meta.uncompressedSize}, got >${meta.uncompressedSize})`,
          ),
        );
        return;
      }
      crc = zlib.crc32(chunk, crc);
      Promise.resolve(onChunk(chunk))
        .then(() => callback())
        .catch((err: unknown) => callback(err instanceof Error ? err : new Error(String(err))));
    },
  });

  if (meta.method === METHOD_DEFLATE) {
    const entryMaxOutput = Math.max(1, Math.min(maxTotalBytes, meta.uncompressedSize + 1));
    const inflateStream = zlib.createInflateRaw({
      maxOutputLength: entryMaxOutput,
    });
    try {
      await pipeline(rawStream, inflateStream, sink);
    } catch (error) {
      if (error instanceof ZipLimitError) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      if (message.includes('uncompressed size mismatch') || message.includes('CRC32 mismatch')) {
        throw error;
      }
      throw new Error(`Failed to inflate ZIP entry ${meta.name}: ${message}`);
    }
  } else {
    await pipeline(rawStream, sink);
  }

  if (actualBytes !== meta.uncompressedSize) {
    throw new Error(
      `Invalid ZIP archive: uncompressed size mismatch for ${meta.name} (expected ${meta.uncompressedSize}, got ${actualBytes})`,
    );
  }

  const actualCrc32 = crc >>> 0;
  if (actualCrc32 !== meta.crc32) {
    throw new Error(
      `Corrupted ZIP entry ${meta.name}: CRC32 mismatch (expected ${meta.crc32}, got ${actualCrc32})`,
    );
  }

  return { bytes: actualBytes };
};

export const hashZipEntrySha256 = async (
  zipFilePath: string,
  meta: ZipArchiveEntryMeta,
  limits: ZipReadLimits = {},
): Promise<{ bytes: number; sha256: string }> => {
  const hash = crypto.createHash('sha256');
  const { bytes } = await consumeZipEntryStream(zipFilePath, meta, limits, (chunk) => {
    hash.update(chunk);
  });
  return {
    bytes,
    sha256: hash.digest('hex'),
  };
};

export const extractZipEntryToBuffer = async (
  zipFilePath: string,
  meta: ZipArchiveEntryMeta,
  limits: ZipReadLimits = {},
): Promise<Buffer> => {
  const chunks: Buffer[] = [];
  await consumeZipEntryStream(zipFilePath, meta, limits, (chunk) => {
    chunks.push(chunk);
  });
  return chunks.length === 0 ? Buffer.alloc(0) : Buffer.concat(chunks, meta.uncompressedSize);
};

export const extractZipEntryToFile = async (
  zipFilePath: string,
  meta: ZipArchiveEntryMeta,
  destPath: string,
  limits: ZipReadLimits = {},
): Promise<void> => {
  const resolvedDest = path.resolve(destPath);
  const destDir = path.dirname(resolvedDest);
  await fs.mkdir(destDir, { recursive: true });
  const tempPath = path.join(destDir, `.lm-${crypto.randomBytes(6).toString('hex')}.tmp`);
  let handle: fs.FileHandle | null = await fs.open(tempPath, 'w');
  let writeOffset = 0;

  try {
    await consumeZipEntryStream(zipFilePath, meta, limits, async (chunk) => {
      if (chunk.length === 0) return;
      await writeAllToHandle(handle!, chunk, writeOffset);
      writeOffset += chunk.length;
    });
    await handle.datasync?.().catch(() => undefined);
    await handle.close();
    handle = null;
    await renameFileWithRetry(tempPath, resolvedDest);
    if (typeof meta.mtimeMs === 'number' && Number.isFinite(meta.mtimeMs) && meta.mtimeMs >= 0) {
      const mtimeDate = new Date(meta.mtimeMs);
      await fs.utimes(resolvedDest, mtimeDate, mtimeDate).catch(() => undefined);
    }
  } catch (error) {
    if (handle) {
      await handle.close().catch(() => undefined);
      handle = null;
    }
    await fs.rm(tempPath, { force: true }).catch(() => undefined);
    throw error;
  }
};

import type { BackupEntryDigest } from '@desktop-core/types/backup';
import {
  BACKUP_FORMAT_VERSION,
  type BackupManifest,
  type BackupSummaryCounts,
  type DBData,
} from '@/shared/desktopCore';
import type {
  MobileNoteMeta,
  MobilePlatformAdapter,
  MobileZipBackupExportResult,
  MobileZipBackupImportResult,
} from '@/contracts/MobilePlatformAdapter';
import type { AiV2SyncSnapshot } from '@/storage/aiMemoryRepository';
import { crc32Uint32, sha256Hex } from '@/storage/cryptoHash';
import { normalizeNotePosixPath } from '@/storage/notesFilesystem';
import { SCHEMA_VERSION } from '@/storage/schema';
import type { SqlitePlatformAdapterInternals } from '@/storage/sqlitePlatformAdapter';

const LOCAL_FILE_HEADER_SIG = 0x04034b50;
const CENTRAL_DIR_HEADER_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;

const METHOD_STORED = 0;
const METHOD_DEFLATE = 8;

const FLAG_ENCRYPTED = 0x0001;
const FLAG_UTF8 = 0x0800;

const VERSION_NEEDED_PKZIP_20 = 20;
const VERSION_MADE_BY_UNIX_20 = (3 << 8) | 20;

const DEFAULT_MAX_ZIP_ENTRIES = 10_000;
const DEFAULT_MAX_ZIP_TOTAL_BYTES = 128 * 1024 * 1024;
const MAX_EOCD_SEARCH = 65_535 + 22;
const MAX_PKZIP_CLASSIC_ENTRIES = 0xfffe;
const MAX_UINT32 = 0xffffffff;

const NOTES_META_ENTRY = 'notes/.lifemanager/note-meta.json';
const DB_SNAPSHOT_ENTRY = 'db-snapshot.json';
const AI_V2_SNAPSHOT_ENTRY = 'ai-v2-snapshot.json';
const SQLITE_DB_ENTRY = 'lifemanager.db';
const BACKUP_PREFS_ENTRY = 'backup-prefs.json';
const MANIFEST_ENTRY = 'manifest.json';

const DANGEROUS_OBJECT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

const FIXED_BASE_LENGTH = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
  35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
];
const FIXED_EXTRA_LENGTH = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
  3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
];
const FIXED_BASE_DIST = [
  1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
  257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
];
const FIXED_EXTRA_DIST = [
  0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
  7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
];
const CODE_LENGTH_ORDER = [
  16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15,
];

const utf8Encoder = new TextEncoder();
const utf8FatalDecoder = new TextDecoder('utf-8', { fatal: true });

export interface ZipWriteEntry {
  name: string;
  data: Uint8Array;
}

export interface ZipReadLimits {
  maxEntries?: number;
  maxTotalBytes?: number;
}

interface HuffmanTable {
  counts: Int32Array;
  symbols: Int32Array;
}

const buildHuffmanTable = (lengths: readonly number[], numSymbols: number): HuffmanTable => {
  const MAX_BITS = 15;
  const counts = new Int32Array(MAX_BITS + 1);
  for (let sym = 0; sym < numSymbols; sym += 1) {
    const len = lengths[sym] ?? 0;
    if (len < 0 || len > MAX_BITS) {
      throw new Error(`Invalid Huffman code length: ${len}`);
    }
    counts[len] += 1;
  }
  if (counts[0] === numSymbols) {
    return { counts, symbols: new Int32Array(0) };
  }

  let left = 1;
  for (let len = 1; len <= MAX_BITS; len += 1) {
    left <<= 1;
    left -= counts[len];
    if (left < 0) {
      throw new Error('Invalid DEFLATE stream: over-subscribed Huffman table');
    }
  }

  const offsets = new Int32Array(MAX_BITS + 1);
  for (let len = 1; len < MAX_BITS; len += 1) {
    offsets[len + 1] = offsets[len] + counts[len];
  }
  const symbols = new Int32Array(numSymbols);
  for (let sym = 0; sym < numSymbols; sym += 1) {
    const len = lengths[sym] ?? 0;
    if (len !== 0) {
      symbols[offsets[len]] = sym;
      offsets[len] += 1;
    }
  }
  return { counts, symbols };
};

/**
 * 纯 TypeScript RFC 1951 raw DEFLATE 解压器（支持 BTYPE 0/1/2，使用受上限保护的可扩容 Uint8Array 防 zip-bomb OOM）。
 */
export function inflateRawDeflate(
  input: Uint8Array,
  maxOutputBytes: number = DEFAULT_MAX_ZIP_TOTAL_BYTES,
): Uint8Array {
  let bytePos = 0;
  let bitBuf = 0;
  let bitCount = 0;

  const ensureBits = (needed: number): void => {
    while (bitCount < needed) {
      if (bytePos >= input.length) {
        throw new Error('Invalid DEFLATE stream: unexpected end of input');
      }
      bitBuf |= input[bytePos] << bitCount;
      bytePos += 1;
      bitCount += 8;
    }
  };

  const readBits = (count: number): number => {
    if (count === 0) return 0;
    ensureBits(count);
    const val = bitBuf & ((1 << count) - 1);
    bitBuf >>>= count;
    bitCount -= count;
    return val;
  };

  const alignToByte = (): void => {
    bitBuf = 0;
    bitCount = 0;
  };

  const decodeSymbol = (table: HuffmanTable): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= 15; len += 1) {
      code |= readBits(1);
      const count = table.counts[len];
      if (code - count < first) {
        return table.symbols[index + (code - first)];
      }
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new Error('Invalid DEFLATE stream: Huffman code not found');
  };

  const fixedLitLengths = new Array<number>(288);
  for (let i = 0; i <= 143; i += 1) fixedLitLengths[i] = 8;
  for (let i = 144; i <= 255; i += 1) fixedLitLengths[i] = 9;
  for (let i = 256; i <= 279; i += 1) fixedLitLengths[i] = 7;
  for (let i = 280; i <= 287; i += 1) fixedLitLengths[i] = 8;
  const fixedLitTable = buildHuffmanTable(fixedLitLengths, 288);

  const fixedDistLengths = new Array<number>(32).fill(5);
  const fixedDistTable = buildHuffmanTable(fixedDistLengths, 32);

  const maxCap = Math.max(0, Math.floor(maxOutputBytes));
  let capacity = Math.min(maxCap, Math.max(256, Math.min(input.length * 4, 65_536)));
  let buffer = new Uint8Array(capacity);
  let outLen = 0;
  let isFinal = false;

  const ensureCapacity = (needed: number): void => {
    if (needed > maxCap) {
      throw new Error('ZIP inflate exceeded maximum uncompressed size');
    }
    if (needed <= capacity) {
      return;
    }
    let nextCap = capacity > 0 ? capacity : 256;
    while (nextCap < needed) {
      const doubled = Math.min(maxCap, nextCap * 2);
      if (doubled === nextCap) {
        nextCap = needed;
        break;
      }
      nextCap = doubled;
    }
    const nextBuf = new Uint8Array(nextCap);
    nextBuf.set(buffer.subarray(0, outLen), 0);
    buffer = nextBuf;
    capacity = nextCap;
  };

  const pushByte = (b: number): void => {
    if (outLen >= maxCap) {
      throw new Error('ZIP inflate exceeded maximum uncompressed size');
    }
    if (outLen + 1 > capacity) {
      ensureCapacity(outLen + 1);
    }
    buffer[outLen] = b & 0xff;
    outLen += 1;
  };

  const decodeCompressedBlock = (litTable: HuffmanTable, distTable: HuffmanTable): void => {
    while (true) {
      const sym = decodeSymbol(litTable);
      if (sym < 256) {
        pushByte(sym);
      } else if (sym === 256) {
        return;
      } else {
        const lenIdx = sym - 257;
        if (lenIdx < 0 || lenIdx >= FIXED_BASE_LENGTH.length) {
          throw new Error(`Invalid DEFLATE length symbol: ${sym}`);
        }
        const length = FIXED_BASE_LENGTH[lenIdx] + readBits(FIXED_EXTRA_LENGTH[lenIdx]);
        const distSym = decodeSymbol(distTable);
        if (distSym < 0 || distSym >= FIXED_BASE_DIST.length) {
          throw new Error(`Invalid DEFLATE distance symbol: ${distSym}`);
        }
        const distance = FIXED_BASE_DIST[distSym] + readBits(FIXED_EXTRA_DIST[distSym]);
        if (distance <= 0 || distance > outLen) {
          throw new Error(`Invalid DEFLATE back-reference distance: ${distance}`);
        }
        ensureCapacity(outLen + length);
        for (let i = 0; i < length; i += 1) {
          buffer[outLen] = buffer[outLen - distance];
          outLen += 1;
        }
      }
    }
  };

  while (!isFinal) {
    isFinal = readBits(1) === 1;
    const blockType = readBits(2);

    if (blockType === 0) {
      alignToByte();
      if (bytePos + 4 > input.length) {
        throw new Error('Invalid DEFLATE stored block header');
      }
      const len = input[bytePos] | (input[bytePos + 1] << 8);
      const nlen = input[bytePos + 2] | (input[bytePos + 3] << 8);
      bytePos += 4;
      if ((len ^ 0xffff) !== nlen) {
        throw new Error('Invalid DEFLATE stored block length complement');
      }
      if (bytePos + len > input.length) {
        throw new Error('Invalid DEFLATE stored block truncated');
      }
      ensureCapacity(outLen + len);
      buffer.set(input.subarray(bytePos, bytePos + len), outLen);
      outLen += len;
      bytePos += len;
    } else if (blockType === 1) {
      decodeCompressedBlock(fixedLitTable, fixedDistTable);
    } else if (blockType === 2) {
      const hlit = readBits(5) + 257;
      const hdist = readBits(5) + 1;
      const hclen = readBits(4) + 4;
      if (hlit > 286 || hdist > 32) {
        throw new Error('Invalid DEFLATE dynamic Huffman header counts');
      }
      const codeLenLengths = new Array<number>(19).fill(0);
      for (let i = 0; i < hclen; i += 1) {
        codeLenLengths[CODE_LENGTH_ORDER[i]] = readBits(3);
      }
      const codeLenTable = buildHuffmanTable(codeLenLengths, 19);
      const allLengths: number[] = [];
      const totalCodes = hlit + hdist;
      while (allLengths.length < totalCodes) {
        const sym = decodeSymbol(codeLenTable);
        if (sym < 16) {
          allLengths.push(sym);
        } else if (sym === 16) {
          if (allLengths.length === 0) {
            throw new Error('Invalid DEFLATE repeat code at start of lengths');
          }
          const repeat = 3 + readBits(2);
          const prev = allLengths[allLengths.length - 1];
          for (let r = 0; r < repeat; r += 1) allLengths.push(prev);
        } else if (sym === 17) {
          const repeat = 3 + readBits(3);
          for (let r = 0; r < repeat; r += 1) allLengths.push(0);
        } else if (sym === 18) {
          const repeat = 11 + readBits(7);
          for (let r = 0; r < repeat; r += 1) allLengths.push(0);
        } else {
          throw new Error(`Invalid DEFLATE code length symbol: ${sym}`);
        }
      }
      if (allLengths.length > totalCodes) {
        throw new Error('Invalid DEFLATE dynamic code length overflow');
      }
      const litLengths = allLengths.slice(0, hlit);
      const distLengths = allLengths.slice(hlit, totalCodes);
      const litTable = buildHuffmanTable(litLengths, hlit);
      const distTable = buildHuffmanTable(distLengths, hdist);
      decodeCompressedBlock(litTable, distTable);
    } else {
      throw new Error(`Invalid DEFLATE block type: ${blockType}`);
    }
  }

  return outLen === buffer.length ? buffer : buffer.slice(0, outLen);
}

const normalizeZipEntryName = (rawName: string): string => {
  if (!rawName || rawName.includes('\\')) {
    throw new Error(`非法压缩包路径：${rawName}`);
  }
  if (rawName.startsWith('/') || /^[A-Za-z]:/.test(rawName)) {
    throw new Error(`压缩包不允许绝对路径：${rawName}`);
  }
  for (let i = 0; i < rawName.length; i += 1) {
    const code = rawName.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      throw new Error(`压缩包路径含非法控制字符：${rawName}`);
    }
  }
  const segments = rawName.split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..') {
      throw new Error(`压缩包路径存在越界片段：${rawName}`);
    }
    if (DANGEROUS_OBJECT_KEYS.has(seg)) {
      throw new Error(`压缩包路径包含非法保留键名：${rawName}`);
    }
  }
  return rawName;
};

const concatBytes = (chunks: readonly Uint8Array[]): Uint8Array => {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
};

/**
 * 纯 TypeScript PKZIP 2.0 写入器（STORE 方法 0、UTF-8 标志 0x0800、IEEE CRC-32）。
 */
export function writeZipBytes(entries: readonly ZipWriteEntry[]): Uint8Array {
  if (entries.length > MAX_PKZIP_CLASSIC_ENTRIES) {
    throw new Error(`压缩包条目数超出经典 PKZIP 上限（${MAX_PKZIP_CLASSIC_ENTRIES}）`);
  }
  const fileKeySet = new Set<string>();
  const dirPrefixKeySet = new Set<string>();
  const registerDirPrefixes = (path: string): void => {
    const parts = path.split('/');
    let prefix = '';
    for (let idx = 0; idx < parts.length - 1; idx += 1) {
      prefix = prefix ? `${prefix}/${parts[idx]}` : parts[idx];
      const prefixKey = prefix.normalize('NFC').toLowerCase();
      if (fileKeySet.has(prefixKey)) {
        throw new Error(`压缩包存在文件与目录路径冲突：${path}`);
      }
      dirPrefixKeySet.add(prefixKey);
    }
  };
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const safeName = normalizeZipEntryName(entry.name);
    const conflictKey = safeName.normalize('NFC').toLowerCase();
    if (fileKeySet.has(conflictKey)) {
      throw new Error(`压缩包存在重复条目（忽略大小写）：${safeName}`);
    }
    if (dirPrefixKeySet.has(conflictKey)) {
      throw new Error(`压缩包存在文件与目录路径冲突：${safeName}`);
    }
    registerDirPrefixes(safeName);
    fileKeySet.add(conflictKey);

    const nameBytes = utf8Encoder.encode(safeName);
    const data = entry.data;
    const crc = crc32Uint32(data);
    const size = data.length;
    if (size > MAX_UINT32 || offset + 30 + nameBytes.length + size > MAX_UINT32) {
      throw new Error('压缩包体积超出经典 PKZIP 4GB 上限');
    }

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, LOCAL_FILE_HEADER_SIG, true);
    lv.setUint16(4, VERSION_NEEDED_PKZIP_20, true);
    lv.setUint16(6, FLAG_UTF8, true);
    lv.setUint16(8, METHOD_STORED, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5621, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, CENTRAL_DIR_HEADER_SIG, true);
    cv.setUint16(4, VERSION_MADE_BY_UNIX_20, true);
    cv.setUint16(6, VERSION_NEEDED_PKZIP_20, true);
    cv.setUint16(8, FLAG_UTF8, true);
    cv.setUint16(10, METHOD_STORED, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5621, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, data);
    centralParts.push(centralHeader);
    offset += localHeader.length + data.length;
  }

  const centralDirBytes = concatBytes(centralParts);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, EOCD_SIG, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralDirBytes.length, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return concatBytes([...localParts, centralDirBytes, eocd]);
}

/**
 * 纯 TypeScript PKZIP 2.0 读取器（支持 STORE 方法 0 与 DEFLATE 方法 8，严格校验 EOCD/ZIP64/分卷/边界/本地与中央头一致/CRC-32/总解压预算）。
 */
export function readZipBytes(
  zipBytes: Uint8Array,
  limits: ZipReadLimits = {},
): Map<string, Uint8Array> {
  const maxEntries = limits.maxEntries ?? DEFAULT_MAX_ZIP_ENTRIES;
  const maxTotalBytes = limits.maxTotalBytes ?? DEFAULT_MAX_ZIP_TOTAL_BYTES;
  if (zipBytes.length < 22) {
    throw new Error('压缩包文件过短或已损坏');
  }

  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const searchStart = Math.max(0, zipBytes.length - MAX_EOCD_SEARCH);
  let eocdOffset = -1;
  for (let pos = zipBytes.length - 22; pos >= searchStart; pos -= 1) {
    if (view.getUint32(pos, true) === EOCD_SIG) {
      const commentLen = view.getUint16(pos + 20, true);
      if (pos + 22 + commentLen === zipBytes.length) {
        eocdOffset = pos;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error('未找到有效的 ZIP 目录尾标记');
  }

  const diskNum = view.getUint16(eocdOffset + 4, true);
  const cdDisk = view.getUint16(eocdOffset + 6, true);
  const diskEntries = view.getUint16(eocdOffset + 8, true);
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  if (
    diskNum === 0xffff
    || cdDisk === 0xffff
    || diskEntries === 0xffff
    || totalEntries === 0xffff
    || cdSize === MAX_UINT32
    || cdOffset === MAX_UINT32
  ) {
    throw new Error('暂不支持 ZIP64 或分卷压缩包');
  }
  if (diskNum !== 0 || cdDisk !== 0 || diskEntries !== totalEntries) {
    throw new Error('暂不支持分卷 ZIP 压缩包');
  }
  if (totalEntries > maxEntries) {
    throw new Error(`压缩包条目数超过安全上限（${maxEntries}）`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('ZIP 中央目录边界无效');
  }

  const files = new Map<string, Uint8Array>();
  const fileLowerSet = new Set<string>();
  const dirPrefixLowerSet = new Set<string>();
  const registerDirPrefixes = (path: string, includeSelf: boolean): void => {
    const parts = path.split('/');
    const limit = includeSelf ? parts.length : parts.length - 1;
    let prefix = '';
    for (let idx = 0; idx < limit; idx += 1) {
      prefix = prefix ? `${prefix}/${parts[idx]}` : parts[idx];
      const lowerPrefix = prefix.normalize('NFC').toLowerCase();
      if (fileLowerSet.has(lowerPrefix)) {
        throw new Error(`压缩包存在文件与目录路径冲突：${path}`);
      }
      dirPrefixLowerSet.add(lowerPrefix);
    }
  };
  let actualTotalUncompressed = 0;
  let cursor = cdOffset;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > cdOffset + cdSize) {
      throw new Error('ZIP 中央目录项已截断');
    }
    if (view.getUint32(cursor, true) !== CENTRAL_DIR_HEADER_SIG) {
      throw new Error('ZIP 中央目录签名无效');
    }
    const flags = view.getUint16(cursor + 8, true);
    if ((flags & FLAG_ENCRYPTED) !== 0) {
      throw new Error('暂不支持加密 ZIP 备份包');
    }
    const method = view.getUint16(cursor + 10, true);
    const expectedCrc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const diskStart = view.getUint16(cursor + 34, true);
    const localOffset = view.getUint32(cursor + 42, true);

    if (
      diskStart === 0xffff
      || diskStart !== 0
      || compressedSize === MAX_UINT32
      || uncompressedSize === MAX_UINT32
      || localOffset === MAX_UINT32
    ) {
      throw new Error('暂不支持 ZIP64 或分卷压缩包条目');
    }

    const nextCursor = cursor + 46 + nameLen + extraLen + commentLen;
    if (nextCursor > cdOffset + cdSize) {
      throw new Error('ZIP 中央目录项已截断');
    }

    const nameSlice = zipBytes.subarray(cursor + 46, cursor + 46 + nameLen);
    cursor = nextCursor;

    const decodedName = utf8FatalDecoder.decode(nameSlice);
    if (decodedName.endsWith('/')) {
      const dirPath = decodedName.slice(0, -1);
      if (dirPath.length > 0) {
        const safeDir = normalizeZipEntryName(dirPath);
        registerDirPrefixes(safeDir, true);
      }
      continue;
    }
    const safeName = normalizeZipEntryName(decodedName);
    const lowerKey = safeName.normalize('NFC').toLowerCase();
    if (fileLowerSet.has(lowerKey)) {
      throw new Error(`压缩包存在重复条目：${safeName}`);
    }
    if (dirPrefixLowerSet.has(lowerKey)) {
      throw new Error(`压缩包存在文件与目录路径冲突：${safeName}`);
    }
    registerDirPrefixes(safeName, false);
    fileLowerSet.add(lowerKey);

    const remainingBudget = maxTotalBytes - actualTotalUncompressed;
    if (remainingBudget < 0 || uncompressedSize > remainingBudget) {
      throw new Error('压缩包解压后体积超出安全上限');
    }

    if (localOffset + 30 > cdOffset) {
      throw new Error(`ZIP 本地头越界：${safeName}`);
    }
    if (view.getUint32(localOffset, true) !== LOCAL_FILE_HEADER_SIG) {
      throw new Error(`ZIP 本地头签名无效：${safeName}`);
    }
    const localFlags = view.getUint16(localOffset + 6, true);
    const localMethod = view.getUint16(localOffset + 8, true);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    if (localMethod !== method) {
      throw new Error(`ZIP 本地与中央目录压缩方法不一致：${safeName}`);
    }
    if (localFlags !== flags) {
      throw new Error(`ZIP 本地与中央目录标志位不一致：${safeName}`);
    }

    const localNameStart = localOffset + 30;
    const localNameEnd = localNameStart + localNameLen;
    if (localNameEnd > cdOffset) {
      throw new Error(`ZIP 本地头文件名越界：${safeName}`);
    }
    const localDecodedName = utf8FatalDecoder.decode(zipBytes.subarray(localNameStart, localNameEnd));
    if (localDecodedName !== decodedName) {
      throw new Error(`ZIP 本地与中央目录文件名不一致：${safeName}`);
    }

    const dataStart = localNameEnd + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > cdOffset) {
      throw new Error(`ZIP 条目数据已截断或与中央目录重叠：${safeName}`);
    }

    const rawPayload = zipBytes.subarray(dataStart, dataEnd);
    let data: Uint8Array;
    if (method === METHOD_STORED) {
      if (rawPayload.length !== uncompressedSize || rawPayload.length > remainingBudget) {
        throw new Error(`ZIP 条目长度超出安全上限或不匹配：${safeName}`);
      }
      data = rawPayload.slice();
    } else if (method === METHOD_DEFLATE) {
      data = inflateRawDeflate(rawPayload, Math.min(uncompressedSize, remainingBudget));
    } else {
      throw new Error(`不支持的 ZIP 压缩方法（${method}）：${safeName}`);
    }

    if (data.length !== uncompressedSize) {
      throw new Error(`ZIP 条目解压长度不匹配：${safeName}`);
    }
    actualTotalUncompressed += data.length;
    if (actualTotalUncompressed > maxTotalBytes) {
      throw new Error('压缩包解压后体积超出安全上限');
    }

    const actualCrc = crc32Uint32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(`ZIP 条目 CRC-32 校验失败：${safeName}`);
    }
    files.set(safeName, data);
  }

  return files;
}

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isNonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

const countActive = (items: unknown): number => {
  if (!Array.isArray(items)) return 0;
  return items.filter((item) => !isPlainObject(item) || item.deletedAt == null).length;
};

const countVisibleJournals = (journals: DBData['journals'] | undefined): number => {
  if (!isPlainObject(journals)) return 0;
  return Object.values(journals).filter((entry) => {
    if (!isPlainObject(entry)) return false;
    const text = typeof entry.lifeLog === 'string' ? entry.lifeLog : '';
    return text.trim().length > 0 || entry.showInLibrary === true;
  }).length;
};

const buildSummaryCounts = (
  snapshot: DBData,
  profileCount: number,
  memoryCount: number,
  notesFiles: number,
): BackupSummaryCounts => ({
  tasks: countActive(snapshot.tasks),
  habits: countActive(snapshot.habits),
  journals: countVisibleJournals(snapshot.journals),
  focusLogs: countActive(snapshot.focusLogs),
  weeklyReviews: countActive(snapshot.weeklyReviews),
  aiChatSessions: countActive(snapshot.aiChatSessions),
  userProfileFields: profileCount,
  memoryItems: memoryCount,
  notesFiles,
});

const validateManifestShape = (raw: unknown): BackupManifest => {
  if (!isPlainObject(raw)) {
    throw new Error('manifest.json 不是有效对象');
  }
  if (raw.formatVersion !== BACKUP_FORMAT_VERSION) {
    throw new Error(`不支持的备份格式版本：${String(raw.formatVersion)}`);
  }
  if (raw.storageBackend !== 'sqlite' && raw.storageBackend !== 'json') {
    throw new Error(`不支持的存储后端标识：${String(raw.storageBackend)}`);
  }
  if (!isNonNegativeInt(raw.schemaVersion) || raw.schemaVersion < 1) {
    throw new Error('manifest.json 中的 schemaVersion 无效');
  }
  if (raw.schemaVersion > SCHEMA_VERSION) {
    throw new Error(
      `备份数据库版本（v${raw.schemaVersion}）高于当前应用支持版本（v${SCHEMA_VERSION}），请先升级应用`,
    );
  }
  if (raw.notesIncluded !== undefined && typeof raw.notesIncluded !== 'boolean') {
    throw new Error('manifest.json 中的 notesIncluded 字段无效');
  }
  if (raw.secretsExcluded !== true) {
    throw new Error('备份清单必须声明 secretsExcluded = true');
  }
  if (!isPlainObject(raw.summary) || !isPlainObject(raw.entries)) {
    throw new Error('manifest.json 缺少有效的 summary 或 entries');
  }
  const s = raw.summary;
  if (
    !isNonNegativeInt(s.tasks)
    || !isNonNegativeInt(s.habits)
    || !isNonNegativeInt(s.journals)
    || !isNonNegativeInt(s.focusLogs)
    || !isNonNegativeInt(s.weeklyReviews)
    || !isNonNegativeInt(s.aiChatSessions)
    || !isNonNegativeInt(s.userProfileFields)
    || !isNonNegativeInt(s.memoryItems)
    || !isNonNegativeInt(s.notesFiles)
  ) {
    throw new Error('manifest.json 的 summary 计数无效');
  }
  return raw as unknown as BackupManifest;
};

const normalizeNoteMetaMapForExport = (
  rawMeta: Record<string, MobileNoteMeta>,
): Record<string, MobileNoteMeta> => {
  const docs: Record<string, MobileNoteMeta> = {};
  for (const [key, value] of Object.entries(rawMeta)) {
    if (DANGEROUS_OBJECT_KEYS.has(key) || !isPlainObject(value)) continue;
    let normalizedKey: string;
    try {
      normalizedKey = normalizeNotePosixPath(key);
    } catch {
      continue;
    }
    const tags = Array.isArray(value.tags)
      ? Array.from(new Set(value.tags.filter((tag): tag is string => typeof tag === 'string')))
      : [];
    docs[normalizedKey] = {
      tags,
      ...(typeof value.starred === 'boolean' ? { starred: value.starred } : {}),
    };
  }
  return docs;
};

const hasDotPrefixedSegment = (posixPath: string): boolean =>
  posixPath.split('/').some((seg) => seg.startsWith('.'));

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

const isOptionalString = (value: unknown): boolean =>
  value === undefined || value === null || typeof value === 'string';

const isFiniteInRange = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;

const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((entry) => typeof entry === 'string');

const isObjectArray = (value: unknown): value is Array<Record<string, unknown>> =>
  Array.isArray(value) && value.every((entry) => isPlainObject(entry));

const PROFILE_AUTHORITIES: ReadonlySet<string> = new Set([
  'user_locked',
  'user_edited',
  'ai_inferred',
]);
const MEMORY_AUTHORITIES: ReadonlySet<string> = new Set([
  'user_explicit',
  'user_edited',
  'ai_inferred',
  'log_derived',
]);
const PRIVACY_LEVELS: ReadonlySet<string> = new Set([
  'standard',
  'local_only',
  'excluded_from_ai',
]);
const PROFILE_ACTORS: ReadonlySet<string> = new Set(['user', 'ai']);
const PROPOSAL_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'accepted',
  'rejected',
  'expired',
]);
const MEMORY_TYPES: ReadonlySet<string> = new Set([
  'episodic',
  'semantic',
  'procedural',
]);
const MEMORY_STATUSES: ReadonlySet<string> = new Set([
  'active',
  'archived',
  'invalidated',
]);
const PENDING_RUN_STATUSES: ReadonlySet<string> = new Set([
  'awaiting_approval',
  'resumed',
  'rejected',
  'expired',
]);

const parseNoteMetaFromBackup = (raw: unknown): Record<string, MobileNoteMeta> => {
  if (!isPlainObject(raw)) {
    return {};
  }
  const source = isPlainObject(raw.docs) ? raw.docs : raw;
  const parsedMeta: Record<string, MobileNoteMeta> = Object.create(null) as Record<
    string,
    MobileNoteMeta
  >;
  const seenMetaLower = new Set<string>();

  for (const [rawKey, rawEntry] of Object.entries(source)) {
    if (DANGEROUS_OBJECT_KEYS.has(rawKey) || !isPlainObject(rawEntry)) {
      continue;
    }
    let normalizedKey: string;
    try {
      normalizedKey = normalizeNotePosixPath(rawKey);
    } catch {
      continue;
    }
    if (hasDotPrefixedSegment(normalizedKey)) {
      throw new Error(`备份笔记元数据包含非法内部路径：${rawKey}`);
    }
    const segments = normalizedKey.split('/');
    if (segments.some((seg) => DANGEROUS_OBJECT_KEYS.has(seg))) {
      continue;
    }
    const metaLower = normalizedKey.normalize('NFC').toLowerCase();
    if (seenMetaLower.has(metaLower)) {
      throw new Error(`备份笔记元数据存在重复路径（忽略大小写）：${rawKey}`);
    }
    seenMetaLower.add(metaLower);
    const tags = Array.isArray(rawEntry.tags)
      ? rawEntry.tags.filter((tag): tag is string => typeof tag === 'string')
      : [];
    parsedMeta[normalizedKey] = {
      tags,
      ...(typeof rawEntry.starred === 'boolean' ? { starred: rawEntry.starred } : {}),
    };
  }

  return parsedMeta;
};

const parseAiV2Snapshot = (raw: unknown): AiV2SyncSnapshot => {
  if (
    !isPlainObject(raw)
    || !Array.isArray(raw.profileFields)
    || !Array.isArray(raw.profileProposals)
    || !Array.isArray(raw.memories)
    || !Array.isArray(raw.pendingRuns)
    || !Array.isArray(raw.auditLogs)
  ) {
    throw new Error('ai-v2-snapshot.json 格式无效');
  }
  for (const item of raw.profileFields) {
    if (
      !isPlainObject(item)
      || !isNonEmptyString(item.fieldKey)
      || !isNonEmptyString(item.category)
      || !isNonEmptyString(item.label)
      || typeof item.valueText !== 'string'
      || !isNonEmptyString(item.authority)
      || !PROFILE_AUTHORITIES.has(item.authority)
      || !isFiniteInRange(item.confidence, 0, 1)
      || typeof item.evidenceCount !== 'number'
      || !Number.isFinite(item.evidenceCount)
      || item.evidenceCount < 1
      || !isObjectArray(item.evidenceRefs)
      || !isNonEmptyString(item.privacyLevel)
      || !PRIVACY_LEVELS.has(item.privacyLevel)
      || !isNonEmptyString(item.updatedBy)
      || !PROFILE_ACTORS.has(item.updatedBy)
      || !isNonEmptyString(item.createdAt)
      || !isNonEmptyString(item.updatedAt)
    ) {
      throw new Error('ai-v2-snapshot.json 格式无效');
    }
  }
  for (const item of raw.profileProposals) {
    if (
      !isPlainObject(item)
      || !isNonEmptyString(item.id)
      || !isNonEmptyString(item.fieldKey)
      || !isOptionalString(item.currentValue)
      || !isNonEmptyString(item.proposedValue)
      || !isNonEmptyString(item.rationale)
      || !isObjectArray(item.evidenceRefs)
      || !isFiniteInRange(item.confidence, 0, 1)
      || !isNonEmptyString(item.status)
      || !PROPOSAL_STATUSES.has(item.status)
      || !isOptionalString(item.cooldownUntil)
      || !isNonEmptyString(item.createdAt)
      || !isOptionalString(item.resolvedAt)
    ) {
      throw new Error('ai-v2-snapshot.json 格式无效');
    }
  }
  for (const item of raw.memories) {
    if (
      !isPlainObject(item)
      || !isNonEmptyString(item.id)
      || !isNonEmptyString(item.memoryType)
      || !MEMORY_TYPES.has(item.memoryType)
      || !isNonEmptyString(item.domain)
      || !isNonEmptyString(item.title)
      || !isNonEmptyString(item.content)
      || typeof item.segmentedText !== 'string'
      || !isStringArray(item.tags)
      || !isNonEmptyString(item.validFrom)
      || !isOptionalString(item.validTo)
      || !isNonEmptyString(item.createdAt)
      || !isOptionalString(item.invalidAt)
      || !isOptionalString(item.supersededBy)
      || !isNonEmptyString(item.status)
      || !MEMORY_STATUSES.has(item.status)
      || typeof item.importance !== 'number'
      || !Number.isInteger(item.importance)
      || item.importance < 1
      || item.importance > 10
      || !isFiniteInRange(item.confidence, 0, 1)
      || typeof item.evidenceCount !== 'number'
      || !Number.isFinite(item.evidenceCount)
      || item.evidenceCount < 1
      || !isOptionalString(item.lastAccessedAt)
      || !isNonEmptyString(item.lastConfirmedAt)
      || typeof item.pinned !== 'boolean'
      || !isNonEmptyString(item.authority)
      || !MEMORY_AUTHORITIES.has(item.authority)
      || !isNonEmptyString(item.privacyLevel)
      || !PRIVACY_LEVELS.has(item.privacyLevel)
      || !isOptionalString(item.deletedAt)
      || !Array.isArray(item.provenance)
      || !item.provenance.every(
        (prov) =>
          isPlainObject(prov)
          && isNonEmptyString(prov.sourceType)
          && isNonEmptyString(prov.sourceId)
          && isNonEmptyString(prov.sourceDate)
          && isOptionalString(prov.sourceExcerpt)
          && (prov.createdAt === undefined || typeof prov.createdAt === 'string'),
      )
    ) {
      throw new Error('ai-v2-snapshot.json 格式无效');
    }
  }
  for (const item of raw.pendingRuns) {
    if (
      !isPlainObject(item)
      || !isNonEmptyString(item.runId)
      || !isNonEmptyString(item.sessionId)
      || !isNonEmptyString(item.assistantMessageId)
      || !isNonEmptyString(item.stateJson)
      || !Array.isArray(item.expectedVersions)
      || !isOptionalString(item.idempotencyKey)
      || !isNonEmptyString(item.status)
      || !PENDING_RUN_STATUSES.has(item.status)
      || !isNonEmptyString(item.expiresAt)
      || !isNonEmptyString(item.createdAt)
      || !isNonEmptyString(item.updatedAt)
    ) {
      throw new Error('ai-v2-snapshot.json 格式无效');
    }
  }
  for (const item of raw.auditLogs) {
    if (
      !isPlainObject(item)
      || !isNonEmptyString(item.targetTable)
      || !isNonEmptyString(item.targetId)
      || !isNonEmptyString(item.action)
      || !isNonEmptyString(item.actor)
      || !isOptionalString(item.beforeJson)
      || !isOptionalString(item.afterJson)
      || !isOptionalString(item.reason)
      || !isNonEmptyString(item.createdAt)
    ) {
      throw new Error('ai-v2-snapshot.json 格式无效');
    }
  }
  return raw as unknown as AiV2SyncSnapshot;
};

/**
 * 导出严格兼容桌面端 `BACKUP_FORMAT_VERSION = 1` 的离线 `.zip` 字节流（绝不包含任何 API 密钥；同时导出规范 `{ version: 1, docs }` 笔记元数据与 AI v2 快照）。
 */
export async function exportBackupZipBytes(
  internals: SqlitePlatformAdapterInternals,
  options?: { appVersion?: string; exportedAt?: string; now?: () => string },
): Promise<{
  bytes: Uint8Array;
  fileName: string;
  manifest: BackupManifest;
}> {
  const snapshot = await internals.collections.getSnapshot();
  const profileFields = await internals.aiMemory.listProfileFields();
  const memories = await internals.aiMemory.listMemoryItems({ includeArchived: true });
  const aiV2Snapshot = await internals.aiMemory.exportAiV2Snapshot();
  const rawNotes = await internals.notesFs.readAllRawFiles();
  const noteMeta = await internals.notesFs.readMeta();

  const exportedAt = options?.exportedAt ?? (options?.now ? options.now() : new Date().toISOString());
  const zipEntries: ZipWriteEntry[] = [];
  const digests: Record<string, BackupEntryDigest> = {};

  const pushEntry = (name: string, data: Uint8Array): void => {
    zipEntries.push({ name, data });
    digests[name] = {
      bytes: data.length,
      sha256: sha256Hex(data),
    };
  };

  const snapshotBytes = utf8Encoder.encode(JSON.stringify(snapshot, null, 2));
  pushEntry(DB_SNAPSHOT_ENTRY, snapshotBytes);

  const aiV2Bytes = utf8Encoder.encode(JSON.stringify(aiV2Snapshot, null, 2));
  pushEntry(AI_V2_SNAPSHOT_ENTRY, aiV2Bytes);

  const canonicalMetaEnvelope = {
    version: 1,
    docs: normalizeNoteMetaMapForExport(noteMeta),
  };
  const metaBytes = utf8Encoder.encode(JSON.stringify(canonicalMetaEnvelope, null, 2));
  pushEntry(NOTES_META_ENTRY, metaBytes);

  const sortedNotes = [...rawNotes].sort((a, b) => a.path.localeCompare(b.path));
  for (const note of sortedNotes) {
    const safeRel = normalizeNotePosixPath(note.path);
    pushEntry(`notes/${safeRel}`, utf8Encoder.encode(note.content));
  }

  const summary = buildSummaryCounts(
    snapshot,
    profileFields.length,
    memories.length,
    sortedNotes.length,
  );
  const manifest: BackupManifest = {
    formatVersion: BACKUP_FORMAT_VERSION,
    appVersion: options?.appVersion ?? '1.0.0',
    exportedAt,
    storageBackend: 'json',
    schemaVersion: SCHEMA_VERSION,
    secretsExcluded: true,
    notesIncluded: true,
    summary,
    entries: digests,
  };

  zipEntries.push({
    name: MANIFEST_ENTRY,
    data: utf8Encoder.encode(JSON.stringify(manifest, null, 2)),
  });

  const dateStamp = exportedAt.slice(0, 10) || internals.anchorDate;
  return {
    bytes: writeZipBytes(zipEntries),
    fileName: `qingzhu-backup-${dateStamp}.zip`,
    manifest,
  };
}

/**
 * 校验并从 `.zip` 字节流恢复业务快照、AI v2 记忆表与笔记文件（拒绝未登记条目、CRC-32/SHA-256 失配、SQLite 原生库提示引导与越界路径）。
 */
export async function importBackupZipBytes(
  internals: SqlitePlatformAdapterInternals,
  bytes: Uint8Array,
): Promise<{
  manifest: BackupManifest;
  restoredCounts: Record<string, number>;
}> {
  const files = readZipBytes(bytes);
  const manifestBytes = files.get(MANIFEST_ENTRY);
  if (!manifestBytes) {
    throw new Error('备份包缺少 manifest.json');
  }
  const manifest = validateManifestShape(JSON.parse(utf8FatalDecoder.decode(manifestBytes)) as unknown);

  for (const entryName of files.keys()) {
    if (entryName === MANIFEST_ENTRY) continue;
    if (!Object.prototype.hasOwnProperty.call(manifest.entries, entryName)) {
      throw new Error(`备份文件校验失败：发现未登记的额外条目 ${entryName}`);
    }
  }

  for (const [entryName, digest] of Object.entries(manifest.entries)) {
    if (
      !isPlainObject(digest)
      || !isNonNegativeInt(digest.bytes)
      || typeof digest.sha256 !== 'string'
    ) {
      throw new Error(`manifest.json 条目校验信息无效：${entryName}`);
    }
    const content = files.get(entryName);
    if (!content) {
      throw new Error(`备份文件校验失败：缺少条目 ${entryName}`);
    }
    if (content.length !== digest.bytes || sha256Hex(content) !== digest.sha256) {
      throw new Error(`备份文件校验失败：${entryName} 校验和不匹配`);
    }
  }

  const snapshotBytes = files.get(DB_SNAPSHOT_ENTRY);
  if (!snapshotBytes) {
    if (manifest.storageBackend === 'sqlite' || files.has(SQLITE_DB_ENTRY)) {
      throw new Error(
        '此备份包为桌面端 SQLite 格式（lifemanager.db），移动端暂不支持直接导入。请在桌面端导出 JSON 快照备份，或通过同 Wi-Fi 局域网同步迁移数据。',
      );
    }
    throw new Error('备份包缺少 db-snapshot.json');
  }
  const snapshot = JSON.parse(utf8FatalDecoder.decode(snapshotBytes)) as DBData;
  if (!isPlainObject(snapshot)) {
    throw new Error('db-snapshot.json 内容无效');
  }

  const aiV2Bytes = files.get(AI_V2_SNAPSHOT_ENTRY);
  const aiV2Snapshot = aiV2Bytes
    ? parseAiV2Snapshot(JSON.parse(utf8FatalDecoder.decode(aiV2Bytes)) as unknown)
    : null;
  const normalizedAiV2Snapshot: AiV2SyncSnapshot | null = aiV2Snapshot
    ? {
        ...aiV2Snapshot,
        pendingRuns: aiV2Snapshot.pendingRuns.map((run) =>
          run.status === 'awaiting_approval'
            ? { ...run, status: 'expired' as const }
            : run,
        ),
      }
    : null;

  const notesToWrite: Record<string, string> = {};
  const seenNoteLower = new Set<string>();
  let parsedMeta: Record<string, MobileNoteMeta> = {};

  for (const [entryName, content] of files.entries()) {
    if (
      entryName === MANIFEST_ENTRY
      || entryName === DB_SNAPSHOT_ENTRY
      || entryName === AI_V2_SNAPSHOT_ENTRY
      || entryName === BACKUP_PREFS_ENTRY
    ) {
      continue;
    }
    if (entryName === NOTES_META_ENTRY) {
      const rawMeta = JSON.parse(utf8FatalDecoder.decode(content)) as unknown;
      parsedMeta = parseNoteMetaFromBackup(rawMeta);
      continue;
    }
    if (entryName.startsWith('notes/')) {
      const rel = normalizeNotePosixPath(entryName.slice('notes/'.length));
      if (hasDotPrefixedSegment(rel)) {
        throw new Error(`备份包包含非法内部路径：${entryName}`);
      }
      if (!entryName.toLowerCase().endsWith('.md')) {
        continue;
      }
      const relLower = rel.normalize('NFC').toLowerCase();
      if (seenNoteLower.has(relLower)) {
        throw new Error(`备份包存在重复笔记路径（忽略大小写）：${rel}`);
      }
      seenNoteLower.add(relLower);
      notesToWrite[rel] = utf8FatalDecoder.decode(content);
    }
  }

  const shouldRestoreNotes =
    manifest.notesIncluded === true
    || (manifest.notesIncluded !== false
      && (Object.keys(notesToWrite).length > 0 || files.has(NOTES_META_ENTRY)));

  let previousNotesMap: Record<string, string> | null = null;
  let previousNoteMeta: Record<string, MobileNoteMeta> | null = null;
  if (shouldRestoreNotes) {
    const previousRawNotes = await internals.notesFs.readAllRawFiles();
    previousNotesMap = {};
    for (const note of previousRawNotes) {
      previousNotesMap[note.path] = note.content;
    }
    previousNoteMeta = await internals.notesFs.readMeta();
  }

  // 所有 SQLite 恢复步骤（及需要时的笔记替换）必须在单个原子事务内执行（保留 sync_peers 与 agent_committed_idempotency）。
  await internals.driver.withTransactionAsync(async (tx) => {
    await internals.collections.replaceAllFromSnapshot(snapshot, tx);
    await tx.runAsync('DELETE FROM "memory_provenance"');
    await tx.runAsync('DELETE FROM "memory_items"');
    await tx.runAsync('DELETE FROM "profile_revision_proposals"');
    await tx.runAsync('DELETE FROM "user_profile_fields"');
    await tx.runAsync('DELETE FROM "memory_audit_log"');
    await tx.runAsync('DELETE FROM "agent_pending_runs"');
    await tx.runAsync('UPDATE "sync_peers" SET sync_cursor = NULL');
    const metaRows = await tx.getAllAsync<{ key: string }>('SELECT key FROM "meta"');
    for (const row of metaRows) {
      if (
        row.key.startsWith('mobile_sync_notes_manifest_')
        || row.key.startsWith('mobile_sync_settings_baseline_')
        || row.key.startsWith('mobile_sync_notes_meta_baseline_')
        || row.key === 'mobile_sync_last_settings_baseline'
        || row.key === 'demo_seed_initial_settings_baseline'
      ) {
        await tx.runAsync('DELETE FROM "meta" WHERE key = ?', [row.key]);
      }
    }
    if (normalizedAiV2Snapshot) {
      await internals.aiMemory.importOrMergeAiV2Snapshot(normalizedAiV2Snapshot, {
        nowIso: manifest.exportedAt,
        tx,
      });
    }
    if (shouldRestoreNotes) {
      try {
        await internals.notesFs.clearAllNotes();
        await internals.notesFs.seedNotes(notesToWrite, parsedMeta);
      } catch (notesErr) {
        try {
          await internals.notesFs.clearAllNotes();
          if (
            previousNotesMap
            && (Object.keys(previousNotesMap).length > 0
              || (previousNoteMeta && Object.keys(previousNoteMeta).length > 0))
          ) {
            await internals.notesFs.seedNotes(previousNotesMap, previousNoteMeta ?? undefined);
          }
        } catch {
          // 保留原始笔记写入失败异常，交由外层回滚 SQLite 事务
        }
        throw notesErr;
      }
    }
  });
  internals.emitChange('all');

  const restoredCounts: Record<string, number> = {
    tasks: Array.isArray(snapshot.tasks) ? snapshot.tasks.length : 0,
    habits: Array.isArray(snapshot.habits) ? snapshot.habits.length : 0,
    journals: isPlainObject(snapshot.journals) ? Object.keys(snapshot.journals).length : 0,
    notes: shouldRestoreNotes ? Object.keys(notesToWrite).length : 0,
    ...(normalizedAiV2Snapshot
      ? {
          userProfileFields: normalizedAiV2Snapshot.profileFields.length,
          memoryItems: normalizedAiV2Snapshot.memories.length,
        }
      : {}),
  };

  return { manifest, restoredCounts };
}

interface ExpoDocumentPickerModuleLike {
  getDocumentAsync?: (options?: {
    type?: string | string[];
    copyToCacheDirectory?: boolean;
  }) => Promise<{ canceled?: boolean; assets?: Array<{ uri?: string }> }>;
}

const memoryBackupStore = new Map<string, Uint8Array>();

export interface MobileZipBackupServiceDeps {
  internals: SqlitePlatformAdapterInternals;
  anchorDate?: string;
  now?: () => string;
}

export interface MobileZipBackupService
  extends Pick<MobilePlatformAdapter['sync'], 'exportBackupZip' | 'importBackupZip'> {
  pickAndImportBackupZip: () => Promise<MobileZipBackupImportResult>;
  getStoredBackupBytes: (fileUri: string) => Uint8Array | null;
}

interface ExpoFsDirLike {
  uri?: string;
  create?: (options?: { intermediates?: boolean; idempotent?: boolean }) => void;
}

interface ExpoFsFileLike {
  uri: string;
  create: (options?: { intermediates?: boolean; overwrite?: boolean }) => void;
  write: (data: Uint8Array) => Promise<void> | void;
  bytes: () => Promise<ArrayBuffer | Uint8Array>;
}

interface ExpoFsModuleLike {
  Paths?: {
    document?: { uri?: string };
    cache?: { uri?: string };
  };
  Directory?: new (base: { uri?: string }, name: string) => ExpoFsDirLike;
  File?: new (dirOrUri: ExpoFsDirLike | string, name?: string) => ExpoFsFileLike;
}

/**
 * 创建移动端离线 `.zip` 备份导出/恢复服务（使用 Expo SDK 58 `Paths` / `Directory` / `File` 类 API，非原生环境回退内存存储）。
 */
export function createMobileZipBackupService(
  deps: MobileZipBackupServiceDeps,
): MobileZipBackupService {
  const { internals } = deps;
  const getNowIso = deps.now ?? (() => new Date().toISOString());

  const persistZipToUri = async (fileName: string, bytes: Uint8Array): Promise<string> => {
    let nativeTarget: {
      dir: ExpoFsDirLike;
      createDir: NonNullable<ExpoFsDirLike['create']>;
      fileCtor: NonNullable<ExpoFsModuleLike['File']>;
    } | null = null;

    try {
      const fsMod = (await import('expo-file-system')) as unknown as ExpoFsModuleLike;
      const base = fsMod.Paths?.document ?? fsMod.Paths?.cache;
      const hasBaseUri = typeof base?.uri === 'string' && base.uri.trim().length > 0;
      if (hasBaseUri && typeof fsMod.Directory === 'function' && typeof fsMod.File === 'function') {
        const dir = new fsMod.Directory(base, 'qingzhu-backups');
        if (typeof dir.create === 'function') {
          nativeTarget = {
            dir,
            createDir: dir.create.bind(dir),
            fileCtor: fsMod.File,
          };
        }
      }
    } catch {
      nativeTarget = null;
    }

    if (nativeTarget) {
      nativeTarget.createDir({ intermediates: true, idempotent: true });
      const file = new nativeTarget.fileCtor(nativeTarget.dir, fileName);
      file.create({ intermediates: true, overwrite: true });
      await file.write(bytes);
      return file.uri;
    }

    const fallbackUri = `file:///qingzhu-backups/${fileName}`;
    memoryBackupStore.set(fallbackUri, bytes);
    return fallbackUri;
  };

  const loadZipFromUri = async (fileUri: string): Promise<Uint8Array> => {
    const cached = memoryBackupStore.get(fileUri);
    if (cached) return cached;
    if (
      (fileUri.startsWith('blob:') || fileUri.startsWith('data:'))
      && typeof globalThis.fetch === 'function'
    ) {
      const res = await globalThis.fetch(fileUri);
      if (!res.ok) {
        throw new Error(`读取备份文件失败（HTTP ${res.status}）`);
      }
      return new Uint8Array(await res.arrayBuffer());
    }
    let fileCtor: ExpoFsModuleLike['File'] | null = null;
    try {
      const fsMod = (await import('expo-file-system')) as unknown as ExpoFsModuleLike;
      if (typeof fsMod.File === 'function') {
        fileCtor = fsMod.File;
      }
    } catch {
      fileCtor = null;
    }
    if (fileCtor) {
      const file = new fileCtor(fileUri);
      if (typeof file.bytes === 'function') {
        const content = await file.bytes();
        return content instanceof Uint8Array ? content : new Uint8Array(content);
      }
    }
    throw new Error('当前环境无法读取指定备份文件');
  };

  const exportBackupZip = async (): Promise<MobileZipBackupExportResult> => {
    try {
      const exported = await exportBackupZipBytes(internals, {
        exportedAt: getNowIso(),
      });
      const fileUri = await persistZipToUri(exported.fileName, exported.bytes);
      return {
        ok: true,
        fileUri,
        fileName: exported.fileName,
        bytes: exported.bytes.length,
        secretsExcluded: true,
        message: '已生成兼容桌面端的离线备份包（不含任何 API 密钥）。',
      };
    } catch (error) {
      return {
        ok: false,
        secretsExcluded: true,
        message: '导出离线备份包失败，请重试。',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const importBackupZip = async (fileUri: string): Promise<MobileZipBackupImportResult> => {
    try {
      const bytes = await loadZipFromUri(fileUri);
      const restored = await importBackupZipBytes(internals, bytes);
      return {
        ok: true,
        restoredCounts: restored.restoredCounts,
        secretsExcluded: true,
        message: '已从离线备份包完成恢复（不含任何 API 密钥，需单独配置）。',
      };
    } catch (error) {
      return {
        ok: false,
        secretsExcluded: true,
        message: error instanceof Error ? error.message : '恢复备份包失败',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  const pickAndImportBackupZip = async (): Promise<MobileZipBackupImportResult> => {
    try {
      const picker = (await import('expo-document-picker')) as unknown as ExpoDocumentPickerModuleLike;
      if (typeof picker.getDocumentAsync !== 'function') {
        return {
          ok: false,
          secretsExcluded: true,
          message: '当前运行环境不支持系统文件选择',
        };
      }
      const result = await picker.getDocumentAsync({
        type: ['application/zip', 'application/x-zip-compressed', '*/*'],
        copyToCacheDirectory: true,
      });
      const uri = result.assets?.[0]?.uri;
      if (result.canceled || !uri) {
        return {
          ok: false,
          secretsExcluded: true,
          message: '已取消选择备份文件',
        };
      }
      return await importBackupZip(uri);
    } catch (error) {
      return {
        ok: false,
        secretsExcluded: true,
        message: '无法打开系统文件选择器',
        error: error instanceof Error ? error.message : String(error),
      };
    }
  };

  return {
    exportBackupZip,
    importBackupZip,
    pickAndImportBackupZip,
    getStoredBackupBytes: (fileUri) => memoryBackupStore.get(fileUri) ?? null,
  };
}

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

const NOTES_META_ENTRY = 'notes/.lifemanager/note-meta.json';
const DB_SNAPSHOT_ENTRY = 'db-snapshot.json';
const BACKUP_PREFS_ENTRY = 'backup-prefs.json';
const MANIFEST_ENTRY = 'manifest.json';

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

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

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
 * 纯 TypeScript RFC 1951 raw DEFLATE 解压器（支持 BTYPE 0/1/2，零 Node/C++ 依赖）。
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

  const output: number[] = [];
  let isFinal = false;

  const pushByte = (b: number): void => {
    if (output.length >= maxOutputBytes) {
      throw new Error('ZIP inflate exceeded maximum uncompressed size');
    }
    output.push(b & 0xff);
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
        if (distance <= 0 || distance > output.length) {
          throw new Error(`Invalid DEFLATE back-reference distance: ${distance}`);
        }
        if (output.length + length > maxOutputBytes) {
          throw new Error('ZIP inflate exceeded maximum uncompressed size');
        }
        for (let i = 0; i < length; i += 1) {
          output.push(output[output.length - distance]);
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
      if (output.length + len > maxOutputBytes) {
        throw new Error('ZIP inflate exceeded maximum uncompressed size');
      }
      for (let i = 0; i < len; i += 1) {
        output.push(input[bytePos + i]);
      }
      bytePos += len;
    } else if (blockType === 1) {
      decodeCompressedBlock(fixedLitTable, fixedDistTable);
    } else if (blockType === 2) {
      const hlit = readBits(5) + 257;
      const hdist = readBits(5) + 1;
      const hclen = readBits(4) + 4;
      if (hlit > 286 || hdist > 30) {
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

  return Uint8Array.from(output);
}

const bytesToBase64 = (bytes: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
    const b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out += BASE64_ALPHABET[(triple >>> 18) & 0x3f];
    out += BASE64_ALPHABET[(triple >>> 12) & 0x3f];
    out += i + 1 < bytes.length ? BASE64_ALPHABET[(triple >>> 6) & 0x3f] : '=';
    out += i + 2 < bytes.length ? BASE64_ALPHABET[triple & 0x3f] : '=';
  }
  return out;
};

const base64ToBytes = (b64: string): Uint8Array => {
  const clean = b64.replace(/\s+/g, '');
  if (clean.length === 0) return new Uint8Array(0);
  if (clean.length % 4 !== 0) {
    throw new Error('Invalid Base64 length');
  }
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = BASE64_ALPHABET.indexOf(clean[i]);
    const c1 = BASE64_ALPHABET.indexOf(clean[i + 1]);
    const c2 = clean[i + 2] === '=' ? -1 : BASE64_ALPHABET.indexOf(clean[i + 2]);
    const c3 = clean[i + 3] === '=' ? -1 : BASE64_ALPHABET.indexOf(clean[i + 3]);
    if (c0 < 0 || c1 < 0 || (clean[i + 2] !== '=' && c2 < 0) || (clean[i + 3] !== '=' && c3 < 0)) {
      throw new Error('Invalid Base64 character');
    }
    const triple = (c0 << 18) | (c1 << 12) | ((Math.max(0, c2)) << 6) | Math.max(0, c3);
    out.push((triple >>> 16) & 0xff);
    if (c2 >= 0) out.push((triple >>> 8) & 0xff);
    if (c3 >= 0) out.push(triple & 0xff);
  }
  return Uint8Array.from(out);
};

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
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const safeName = normalizeZipEntryName(entry.name);
    const nameBytes = utf8Encoder.encode(safeName);
    const data = entry.data;
    const crc = crc32Uint32(data);
    const size = data.length;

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
 * 纯 TypeScript PKZIP 2.0 读取器（支持 STORE 方法 0 与 DEFLATE 方法 8，严格校验路径/CRC-32/长度）。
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
      eocdOffset = pos;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error('未找到有效的 ZIP 目录尾标记');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdSize = view.getUint32(eocdOffset + 12, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);
  if (totalEntries > maxEntries) {
    throw new Error(`压缩包条目数超过安全上限（${maxEntries}）`);
  }
  if (cdOffset + cdSize > eocdOffset) {
    throw new Error('ZIP 中央目录边界无效');
  }

  const files = new Map<string, Uint8Array>();
  const lowerKeys = new Set<string>();
  let totalUncompressed = 0;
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
    const localOffset = view.getUint32(cursor + 42, true);

    const nameSlice = zipBytes.subarray(cursor + 46, cursor + 46 + nameLen);
    cursor += 46 + nameLen + extraLen + commentLen;

    const decodedName = utf8FatalDecoder.decode(nameSlice);
    if (decodedName.endsWith('/')) {
      continue;
    }
    const safeName = normalizeZipEntryName(decodedName);
    const lowerKey = safeName.toLowerCase();
    if (lowerKeys.has(lowerKey)) {
      throw new Error(`压缩包存在重复条目：${safeName}`);
    }
    lowerKeys.add(lowerKey);

    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxTotalBytes) {
      throw new Error('压缩包解压后体积超出安全上限');
    }

    if (localOffset + 30 > zipBytes.length) {
      throw new Error(`ZIP 本地头越界：${safeName}`);
    }
    if (view.getUint32(localOffset, true) !== LOCAL_FILE_HEADER_SIG) {
      throw new Error(`ZIP 本地头签名无效：${safeName}`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > zipBytes.length) {
      throw new Error(`ZIP 条目数据已截断：${safeName}`);
    }

    const rawPayload = zipBytes.subarray(dataStart, dataEnd);
    let data: Uint8Array;
    if (method === METHOD_STORED) {
      data = rawPayload.slice();
    } else if (method === METHOD_DEFLATE) {
      data = inflateRawDeflate(rawPayload, maxTotalBytes);
    } else {
      throw new Error(`不支持的 ZIP 压缩方法（${method}）：${safeName}`);
    }

    if (data.length !== uncompressedSize) {
      throw new Error(`ZIP 条目解压长度不匹配：${safeName}`);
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
  if (raw.secretsExcluded !== true) {
    throw new Error('备份清单必须声明 secretsExcluded = true');
  }
  if (!isPlainObject(raw.summary) || !isPlainObject(raw.entries)) {
    throw new Error('manifest.json 缺少有效的 summary 或 entries');
  }
  const s = raw.summary;
  if (
    !isNonNegativeInt(s.tasks) ||
    !isNonNegativeInt(s.habits) ||
    !isNonNegativeInt(s.journals) ||
    !isNonNegativeInt(s.focusLogs) ||
    !isNonNegativeInt(s.weeklyReviews) ||
    !isNonNegativeInt(s.aiChatSessions) ||
    !isNonNegativeInt(s.userProfileFields) ||
    !isNonNegativeInt(s.memoryItems) ||
    !isNonNegativeInt(s.notesFiles)
  ) {
    throw new Error('manifest.json 的 summary 计数无效');
  }
  return raw as unknown as BackupManifest;
};

/**
 * 导出严格兼容桌面端 `BACKUP_FORMAT_VERSION = 1` 的离线 `.zip` 字节流（绝不包含任何 API 密钥）。
 */
export async function exportBackupZipBytes(
  internals: SqlitePlatformAdapterInternals,
  options?: { appVersion?: string; exportedAt?: string },
): Promise<{
  bytes: Uint8Array;
  fileName: string;
  manifest: BackupManifest;
}> {
  const snapshot = await internals.collections.getSnapshot();
  const profileFields = await internals.aiMemory.listProfileFields();
  const memories = await internals.aiMemory.listMemoryItems({ includeArchived: true });
  const rawNotes = await internals.notesFs.readAllRawFiles();
  const noteMeta = await internals.notesFs.readMeta();

  const exportedAt = options?.exportedAt ?? `${internals.anchorDate}T12:00:00.000+08:00`;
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

  const metaBytes = utf8Encoder.encode(JSON.stringify(noteMeta, null, 2));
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
 * 校验并从 `.zip` 字节流恢复业务快照与笔记文件（拒绝未登记条目、CRC-32/SHA-256 失配与越界路径）。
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
      !isPlainObject(digest) ||
      !isNonNegativeInt(digest.bytes) ||
      typeof digest.sha256 !== 'string'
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
    throw new Error('备份包缺少 db-snapshot.json');
  }
  const snapshot = JSON.parse(utf8FatalDecoder.decode(snapshotBytes)) as DBData;
  if (!isPlainObject(snapshot)) {
    throw new Error('db-snapshot.json 内容无效');
  }

  const notesToWrite: Record<string, string> = {};
  let parsedMeta: Record<string, MobileNoteMeta> = {};

  for (const [entryName, content] of files.entries()) {
    if (entryName === MANIFEST_ENTRY || entryName === DB_SNAPSHOT_ENTRY || entryName === BACKUP_PREFS_ENTRY) {
      continue;
    }
    if (entryName === NOTES_META_ENTRY) {
      const rawMeta = JSON.parse(utf8FatalDecoder.decode(content)) as unknown;
      if (isPlainObject(rawMeta)) {
        parsedMeta = rawMeta as Record<string, MobileNoteMeta>;
      }
      continue;
    }
    if (entryName.startsWith('notes/')) {
      const rel = normalizeNotePosixPath(entryName.slice('notes/'.length));
      notesToWrite[rel] = utf8FatalDecoder.decode(content);
    }
  }

  await internals.collections.replaceAllFromSnapshot(snapshot);
  if (Object.keys(notesToWrite).length > 0 || files.has(NOTES_META_ENTRY)) {
    await internals.notesFs.clearAllNotes();
    await internals.notesFs.seedNotes(notesToWrite, parsedMeta);
  }
  internals.emitChange('all');

  const restoredCounts: Record<string, number> = {
    tasks: Array.isArray(snapshot.tasks) ? snapshot.tasks.length : 0,
    habits: Array.isArray(snapshot.habits) ? snapshot.habits.length : 0,
    journals: isPlainObject(snapshot.journals) ? Object.keys(snapshot.journals).length : 0,
    notes: Object.keys(notesToWrite).length,
  };

  return { manifest, restoredCounts };
}

interface ExpoFsModuleLike {
  cacheDirectory?: string | null;
  documentDirectory?: string | null;
  EncodingType?: { Base64?: string };
  writeAsStringAsync?: (
    fileUri: string,
    contents: string,
    options?: { encoding?: string },
  ) => Promise<void>;
  readAsStringAsync?: (
    fileUri: string,
    options?: { encoding?: string },
  ) => Promise<string>;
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
}

export interface MobileZipBackupService
  extends Pick<MobilePlatformAdapter['sync'], 'exportBackupZip' | 'importBackupZip'> {
  pickAndImportBackupZip: () => Promise<MobileZipBackupImportResult>;
  getStoredBackupBytes: (fileUri: string) => Uint8Array | null;
}

/**
 * 创建移动端离线 `.zip` 备份导出/恢复服务（优先懒加载 Expo 原生文件与选择器，测试/Web 环境优雅回退）。
 */
export function createMobileZipBackupService(
  deps: MobileZipBackupServiceDeps,
): MobileZipBackupService {
  const { internals } = deps;
  const anchorDate = deps.anchorDate ?? internals.anchorDate;

  const persistZipToUri = async (fileName: string, bytes: Uint8Array): Promise<string> => {
    try {
      const fsMod = (await import('expo-file-system')) as unknown as ExpoFsModuleLike;
      const baseDir = fsMod.documentDirectory ?? fsMod.cacheDirectory;
      if (baseDir && typeof fsMod.writeAsStringAsync === 'function') {
        const uri = `${baseDir.replace(/\/+$/, '')}/${fileName}`;
        await fsMod.writeAsStringAsync(uri, bytesToBase64(bytes), {
          encoding: fsMod.EncodingType?.Base64 ?? 'base64',
        });
        memoryBackupStore.set(uri, bytes);
        return uri;
      }
    } catch {
      // 非原生环境回退至内存 URI。
    }
    const fallbackUri = `file:///qingzhu-backups/${fileName}`;
    memoryBackupStore.set(fallbackUri, bytes);
    return fallbackUri;
  };

  const loadZipFromUri = async (fileUri: string): Promise<Uint8Array> => {
    const cached = memoryBackupStore.get(fileUri);
    if (cached) return cached;
    const fsMod = (await import('expo-file-system')) as unknown as ExpoFsModuleLike;
    if (typeof fsMod.readAsStringAsync === 'function') {
      const b64 = await fsMod.readAsStringAsync(fileUri, {
        encoding: fsMod.EncodingType?.Base64 ?? 'base64',
      });
      return base64ToBytes(b64);
    }
    throw new Error('当前环境无法读取指定备份文件');
  };

  const exportBackupZip = async (): Promise<MobileZipBackupExportResult> => {
    try {
      const exported = await exportBackupZipBytes(internals, {
        exportedAt: `${anchorDate}T12:00:00.000+08:00`,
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

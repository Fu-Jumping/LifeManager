/**
 * 零依赖 ISO/IEC 18004 QR Code 矩阵与纯矢量 SVG 路径编码器。
 * 支持 UTF-8 Byte 模式、纠错等级 L / M、Version 1–12（最高 367 / 287 字节）。
 */

export type QrEccLevel = 'L' | 'M';

export interface QrMatrixResult {
  size: number;
  version: number;
  modules: boolean[][];
}

export interface QrSvgPathResult {
  viewBoxSize: number;
  pathData: string;
}

const MIN_VERSION = 1;
const MAX_VERSION = 12;

// ISO/IEC 18004 Table 1: 总码字数（index 1..12）
const TOTAL_CODEWORDS: readonly number[] = [
  0,
  26, 44, 70, 100, 134, 172,
  196, 242, 292, 346, 404, 466,
];

// ISO/IEC 18004 Table 9: [每块纠错码字数, 总分块数]（index 1..12）
const EC_SPECS: Record<QrEccLevel, ReadonlyArray<readonly [number, number]>> = {
  L: [
    [0, 0],
    [7, 1],
    [10, 1],
    [15, 1],
    [20, 1],
    [26, 1],
    [18, 2],
    [20, 2],
    [24, 2],
    [30, 2],
    [18, 4],
    [20, 4],
    [24, 4],
  ],
  M: [
    [0, 0],
    [10, 1],
    [16, 1],
    [26, 1],
    [18, 2],
    [24, 2],
    [16, 4],
    [18, 4],
    [22, 4],
    [22, 5],
    [26, 5],
    [30, 5],
    [22, 8],
  ],
};

// ISO/IEC 18004 Annex E Table E.1: 对齐图形中心坐标（index 1..12）
const ALIGNMENT_CENTERS: ReadonlyArray<readonly number[]> = [
  [],
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
  [6, 30, 54],
  [6, 32, 58],
];

// ISO/IEC 18004 Table 25: 纠错等级 2-bit 编码
const ECC_FORMAT_BITS: Record<QrEccLevel, number> = {
  L: 0b01,
  M: 0b00,
};

// GF(256) 对数/反对数查找表（本原多项式 x^8 + x^4 + x^3 + x^2 + 1 = 0x11D）
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);

(() => {
  let value = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = value;
    GF_LOG[value] = i;
    value <<= 1;
    if ((value & 0x100) !== 0) {
      value ^= 0x11d;
    }
  }
  for (let i = 255; i < 512; i += 1) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

const gfMul = (a: number, b: number): number => {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
};

const rsGeneratorCache = new Map<number, Uint8Array>();

const getRsGeneratorPoly = (degree: number): Uint8Array => {
  const cached = rsGeneratorCache.get(degree);
  if (cached) return cached;

  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i += 1) {
    const root = GF_EXP[i];
    const next = new Uint8Array(poly.length + 1);
    next[0] = poly[0];
    for (let j = 1; j < poly.length; j += 1) {
      next[j] = poly[j] ^ gfMul(poly[j - 1], root);
    }
    next[poly.length] = gfMul(poly[poly.length - 1], root);
    poly = next;
  }
  rsGeneratorCache.set(degree, poly);
  return poly;
};

const computeRsRemainder = (data: Uint8Array, ecCount: number): Uint8Array => {
  const gen = getRsGeneratorPoly(ecCount);
  const rem = new Uint8Array(ecCount);
  for (let i = 0; i < data.length; i += 1) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < ecCount - 1; j += 1) {
      rem[j] = rem[j + 1] ^ gfMul(gen[j + 1], factor);
    }
    rem[ecCount - 1] = gfMul(gen[ecCount], factor);
  }
  return rem;
};

const getCharCountBitLength = (version: number): number => (version <= 9 ? 8 : 16);

const getDataCodewordCount = (version: number, ecc: QrEccLevel): number => {
  const [ecPerBlock, numBlocks] = EC_SPECS[ecc][version];
  return TOTAL_CODEWORDS[version] - ecPerBlock * numBlocks;
};

const getMaxByteCapacity = (version: number, ecc: QrEccLevel): number => {
  const dataBits = getDataCodewordCount(version, ecc) * 8;
  const headerBits = 4 + getCharCountBitLength(version);
  return Math.floor((dataBits - headerBits) / 8);
};

const selectVersion = (byteLength: number, ecc: QrEccLevel): number => {
  for (let version = MIN_VERSION; version <= MAX_VERSION; version += 1) {
    if (byteLength <= getMaxByteCapacity(version, ecc)) {
      return version;
    }
  }
  const maxBytes = getMaxByteCapacity(MAX_VERSION, ecc);
  throw new Error(
    `QR 内容过长（${byteLength} 字节），当前纠错等级 ${ecc} 最多支持 ${maxBytes} 字节`,
  );
};

const appendBits = (buffer: number[], value: number, bitLength: number): void => {
  for (let i = bitLength - 1; i >= 0; i -= 1) {
    buffer.push((value >>> i) & 1);
  }
};

const encodeDataCodewords = (
  payload: Uint8Array,
  version: number,
  ecc: QrEccLevel,
): Uint8Array => {
  const totalDataCodewords = getDataCodewordCount(version, ecc);
  const capacityBits = totalDataCodewords * 8;
  const bits: number[] = [];

  // Byte 模式指示符 0100 + 字节长度 + UTF-8 字节流
  appendBits(bits, 0b0100, 4);
  appendBits(bits, payload.length, getCharCountBitLength(version));
  for (let i = 0; i < payload.length; i += 1) {
    appendBits(bits, payload[i], 8);
  }

  // 终止符（最多 4 个 0）
  const terminatorLen = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminatorLen; i += 1) {
    bits.push(0);
  }

  // 补齐到字节边界
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const codewords = new Uint8Array(totalDataCodewords);
  const byteCount = bits.length / 8;
  for (let i = 0; i < byteCount; i += 1) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) {
      byte = (byte << 1) | bits[i * 8 + b];
    }
    codewords[i] = byte;
  }

  // 交替填充 0xEC 与 0x11
  let padIndex = 0;
  for (let i = byteCount; i < totalDataCodewords; i += 1) {
    codewords[i] = padIndex % 2 === 0 ? 0xec : 0x11;
    padIndex += 1;
  }

  return codewords;
};

const buildInterleavedCodewords = (
  dataCodewords: Uint8Array,
  version: number,
  ecc: QrEccLevel,
): Uint8Array => {
  const totalCodewords = TOTAL_CODEWORDS[version];
  const [ecPerBlock, numBlocks] = EC_SPECS[ecc][version];
  const numLongBlocks = totalCodewords % numBlocks;
  const numShortBlocks = numBlocks - numLongBlocks;
  const shortBlockDataLen = Math.floor(totalCodewords / numBlocks) - ecPerBlock;
  const longBlockDataLen = shortBlockDataLen + 1;

  const dataBlocks: Uint8Array[] = [];
  const ecBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < numBlocks; i += 1) {
    const blockLen = i < numShortBlocks ? shortBlockDataLen : longBlockDataLen;
    const block = dataCodewords.subarray(offset, offset + blockLen);
    offset += blockLen;
    dataBlocks.push(block);
    ecBlocks.push(computeRsRemainder(block, ecPerBlock));
  }

  const interleaved = new Uint8Array(totalCodewords);
  let out = 0;
  const maxDataLen = numLongBlocks > 0 ? longBlockDataLen : shortBlockDataLen;

  for (let col = 0; col < maxDataLen; col += 1) {
    for (let b = 0; b < numBlocks; b += 1) {
      if (col < dataBlocks[b].length) {
        interleaved[out] = dataBlocks[b][col];
        out += 1;
      }
    }
  }

  for (let col = 0; col < ecPerBlock; col += 1) {
    for (let b = 0; b < numBlocks; b += 1) {
      interleaved[out] = ecBlocks[b][col];
      out += 1;
    }
  }

  return interleaved;
};

const createBooleanGrid = (size: number): boolean[][] =>
  Array.from({ length: size }, () => Array<boolean>(size).fill(false));

const computeFormatBits = (ecc: QrEccLevel, mask: number): number => {
  const data = (ECC_FORMAT_BITS[ecc] << 3) | (mask & 0b111);
  let rem = data << 10;
  for (let i = 14; i >= 10; i -= 1) {
    if (((rem >>> i) & 1) !== 0) {
      rem ^= 0x537 << (i - 10);
    }
  }
  return ((data << 10) | rem) ^ 0x5412;
};

const computeVersionBits = (version: number): number => {
  let rem = version << 12;
  for (let i = 17; i >= 12; i -= 1) {
    if (((rem >>> i) & 1) !== 0) {
      rem ^= 0x1f25 << (i - 12);
    }
  }
  return (version << 12) | rem;
};

const drawFunctionPatterns = (
  modules: boolean[][],
  isFunction: boolean[][],
  version: number,
): void => {
  const size = modules.length;
  const setFunc = (row: number, col: number, dark: boolean): void => {
    modules[row][col] = dark;
    isFunction[row][col] = true;
  };

  // 三个定位图形（7x7）及其 1 模块白色分隔区
  const finderOrigins: ReadonlyArray<readonly [number, number]> = [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ];
  for (const [r0, c0] of finderOrigins) {
    for (let dr = -1; dr <= 7; dr += 1) {
      const r = r0 + dr;
      if (r < 0 || r >= size) continue;
      for (let dc = -1; dc <= 7; dc += 1) {
        const c = c0 + dc;
        if (c < 0 || c >= size) continue;
        const inBox = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
        const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        setFunc(r, c, inBox && dist !== 2);
      }
    }
  }

  // 时序图形（第 6 行与第 6 列）
  for (let i = 8; i < size - 8; i += 1) {
    const dark = i % 2 === 0;
    setFunc(6, i, dark);
    setFunc(i, 6, dark);
  }

  // 对齐图形（Version 2–12）
  const centers = ALIGNMENT_CENTERS[version];
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      const isCorner =
        (i === 0 && j === 0)
        || (i === 0 && j === centers.length - 1)
        || (i === centers.length - 1 && j === 0);
      if (isCorner) continue;
      const cy = centers[i];
      const cx = centers[j];
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          const dist = Math.max(Math.abs(dr), Math.abs(dc));
          setFunc(cy + dr, cx + dc, dist !== 1);
        }
      }
    }
  }

  // 固定暗模块
  setFunc(size - 8, 8, true);

  // 预留格式信息区（掩码选定后再写入具体比特）
  for (let i = 0; i <= 5; i += 1) {
    isFunction[i][8] = true;
    isFunction[8][i] = true;
  }
  isFunction[7][8] = true;
  isFunction[8][7] = true;
  isFunction[8][8] = true;
  for (let i = 0; i < 8; i += 1) {
    isFunction[8][size - 1 - i] = true;
  }
  for (let i = 0; i < 7; i += 1) {
    isFunction[size - 7 + i][8] = true;
  }

  // Version 7–12 版本信息区（18-bit BCH）
  if (version >= 7) {
    const versionBits = computeVersionBits(version);
    for (let i = 0; i < 18; i += 1) {
      const dark = ((versionBits >>> i) & 1) !== 0;
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, dark);
      setFunc(b, a, dark);
    }
  }
};

const drawFormatInfo = (
  modules: boolean[][],
  ecc: QrEccLevel,
  mask: number,
): void => {
  const size = modules.length;
  const bits = computeFormatBits(ecc, mask);
  const bitAt = (index: number): boolean => ((bits >>> index) & 1) !== 0;

  // 副本 1：左上定位图形周边
  for (let i = 0; i <= 5; i += 1) {
    modules[i][8] = bitAt(i);
  }
  modules[7][8] = bitAt(6);
  modules[8][8] = bitAt(7);
  modules[8][7] = bitAt(8);
  for (let i = 9; i < 15; i += 1) {
    modules[8][14 - i] = bitAt(i);
  }

  // 副本 2：右上与左下定位图形周边
  for (let i = 0; i < 8; i += 1) {
    modules[8][size - 1 - i] = bitAt(i);
  }
  for (let i = 8; i < 15; i += 1) {
    modules[size - 15 + i][8] = bitAt(i);
  }
};

const placeDataBits = (
  modules: boolean[][],
  isFunction: boolean[][],
  codewords: Uint8Array,
): void => {
  const size = modules.length;
  const totalBits = codewords.length * 8;
  let bitIndex = 0;
  let upward = true;

  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) {
      right = 5;
    }
    for (let vert = 0; vert < size; vert += 1) {
      const row = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const col = right - j;
        if (isFunction[row][col]) continue;
        let dark = false;
        if (bitIndex < totalBits) {
          const byte = codewords[bitIndex >>> 3];
          dark = ((byte >>> (7 - (bitIndex & 7))) & 1) !== 0;
        }
        modules[row][col] = dark;
        bitIndex += 1;
      }
    }
    upward = !upward;
  }
};

const shouldInvertByMask = (mask: number, row: number, col: number): boolean => {
  switch (mask) {
    case 0:
      return (row + col) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return col % 3 === 0;
    case 3:
      return (row + col) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(col / 3)) % 2 === 0;
    case 5:
      return ((row * col) % 2) + ((row * col) % 3) === 0;
    case 6:
      return (((row * col) % 2) + ((row * col) % 3)) % 2 === 0;
    case 7:
      return (((row + col) % 2) + ((row * col) % 3)) % 2 === 0;
    default:
      return false;
  }
};

const applyMask = (
  source: boolean[][],
  isFunction: boolean[][],
  mask: number,
  ecc: QrEccLevel,
): boolean[][] => {
  const size = source.length;
  const masked = source.map((row) => row.slice());
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (!isFunction[r][c] && shouldInvertByMask(mask, r, c)) {
        masked[r][c] = !masked[r][c];
      }
    }
  }
  drawFormatInfo(masked, ecc, mask);
  return masked;
};

const matchesFinderLikePattern = (
  getter: (index: number) => boolean,
  start: number,
): boolean => {
  // 10111010000
  const forward =
    getter(start)
    && !getter(start + 1)
    && getter(start + 2)
    && getter(start + 3)
    && getter(start + 4)
    && !getter(start + 5)
    && getter(start + 6)
    && !getter(start + 7)
    && !getter(start + 8)
    && !getter(start + 9)
    && !getter(start + 10);
  if (forward) return true;
  // 00001011101
  return (
    !getter(start)
    && !getter(start + 1)
    && !getter(start + 2)
    && !getter(start + 3)
    && getter(start + 4)
    && !getter(start + 5)
    && getter(start + 6)
    && getter(start + 7)
    && getter(start + 8)
    && !getter(start + 9)
    && getter(start + 10)
  );
};

const evaluatePenalty = (modules: boolean[][]): number => {
  const size = modules.length;
  let penalty = 0;

  // N1: 同色连续 5 模块及以上（按行、按列）
  for (let r = 0; r < size; r += 1) {
    let runColor = modules[r][0];
    let runLen = 1;
    for (let c = 1; c < size; c += 1) {
      if (modules[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += runLen - 2;
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += runLen - 2;
  }

  for (let c = 0; c < size; c += 1) {
    let runColor = modules[0][c];
    let runLen = 1;
    for (let r = 1; r < size; r += 1) {
      if (modules[r][c] === runColor) {
        runLen += 1;
      } else {
        if (runLen >= 5) penalty += runLen - 2;
        runColor = modules[r][c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += runLen - 2;
  }

  // N2: 2x2 同色块
  for (let r = 0; r < size - 1; r += 1) {
    for (let c = 0; c < size - 1; c += 1) {
      const color = modules[r][c];
      if (
        modules[r][c + 1] === color
        && modules[r + 1][c] === color
        && modules[r + 1][c + 1] === color
      ) {
        penalty += 3;
      }
    }
  }

  // N3: 类定位图形 1:1:3:1:1 伴随 4 个浅色模块
  for (let r = 0; r < size; r += 1) {
    const row = modules[r];
    for (let c = 0; c <= size - 11; c += 1) {
      if (matchesFinderLikePattern((idx) => row[idx], c)) {
        penalty += 40;
      }
    }
  }
  for (let c = 0; c < size; c += 1) {
    for (let r = 0; r <= size - 11; r += 1) {
      if (matchesFinderLikePattern((idx) => modules[idx][c], r)) {
        penalty += 40;
      }
    }
  }

  // N4: 深色模块占比偏离 50%
  let darkCount = 0;
  for (let r = 0; r < size; r += 1) {
    for (let c = 0; c < size; c += 1) {
      if (modules[r][c]) darkCount += 1;
    }
  }
  const total = size * size;
  const k = Math.floor(Math.abs(darkCount * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
};

export function encodeQrMatrix(text: string, ecc: QrEccLevel = 'M'): QrMatrixResult {
  if (typeof text !== 'string' || text.length === 0) {
    throw new Error('QR 编码内容不能为空');
  }
  if (ecc !== 'L' && ecc !== 'M') {
    throw new Error(`不支持的 QR 纠错等级：${String(ecc)}（仅支持 L / M）`);
  }

  const payload = new TextEncoder().encode(text);
  const version = selectVersion(payload.length, ecc);
  const size = 4 * version + 17;

  const dataCodewords = encodeDataCodewords(payload, version, ecc);
  const fullCodewords = buildInterleavedCodewords(dataCodewords, version, ecc);

  const baseModules = createBooleanGrid(size);
  const isFunction = createBooleanGrid(size);

  drawFunctionPatterns(baseModules, isFunction, version);
  placeDataBits(baseModules, isFunction, fullCodewords);

  let bestModules = applyMask(baseModules, isFunction, 0, ecc);
  let bestPenalty = evaluatePenalty(bestModules);

  for (let mask = 1; mask < 8; mask += 1) {
    const candidate = applyMask(baseModules, isFunction, mask, ecc);
    const penalty = evaluatePenalty(candidate);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestModules = candidate;
    }
  }

  return {
    size,
    version,
    modules: bestModules,
  };
}

export function buildQrSvgPath(matrix: boolean[][], quietZone = 4): QrSvgPathResult {
  if (!Array.isArray(matrix) || matrix.length === 0) {
    throw new Error('QR 矩阵无效，必须为非空方阵');
  }
  const size = matrix.length;
  for (let r = 0; r < size; r += 1) {
    const row = matrix[r];
    if (!Array.isArray(row) || row.length !== size) {
      throw new Error('QR 矩阵无效，必须为非空方阵');
    }
  }
  const safeQuiet = Number.isFinite(quietZone) ? Math.max(0, Math.floor(quietZone)) : 4;
  const viewBoxSize = size + safeQuiet * 2;
  const segments: string[] = [];

  for (let r = 0; r < size; r += 1) {
    const row = matrix[r];
    let c = 0;
    while (c < row.length) {
      if (!row[c]) {
        c += 1;
        continue;
      }
      const start = c;
      while (c < row.length && row[c]) {
        c += 1;
      }
      const runLen = c - start;
      segments.push(`M${start + safeQuiet} ${r + safeQuiet}h${runLen}v1h-${runLen}z`);
    }
  }

  return {
    viewBoxSize,
    pathData: segments.join(''),
  };
}

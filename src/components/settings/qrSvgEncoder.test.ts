import { describe, expect, it } from 'vitest';
import { buildQrSvgPath, encodeQrMatrix, type QrEccLevel } from './qrSvgEncoder';

const PAIR_PAYLOAD =
  'qingzhu-sync://pair?host=http%3A%2F%2F192.168.1.24%3A54321&code=482910&deviceId=desktop-1234&deviceName=%E9%9D%92%E7%AB%B9%E7%94%B5%E8%84%91&v=1';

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

const TOTAL_CODEWORDS = [0, 26, 44, 70, 100, 134, 172, 196, 242, 292, 346, 404, 466];
const EC_SPECS: Record<QrEccLevel, ReadonlyArray<readonly [number, number]>> = {
  L: [
    [0, 0],
    [7, 1], [10, 1], [15, 1], [20, 1], [26, 1], [18, 2],
    [20, 2], [24, 2], [30, 2], [18, 4], [20, 4], [24, 4],
  ],
  M: [
    [0, 0],
    [10, 1], [16, 1], [26, 1], [18, 2], [24, 2], [16, 4],
    [18, 4], [22, 4], [22, 5], [26, 5], [30, 5], [22, 8],
  ],
};

// 独立 GF(256) 验证辅助，检查每个 Reed-Solomon 块的伴随式恒为 0
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i += 1) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) GF_EXP[i] = GF_EXP[i - 255];
})();

const gfMul = (a: number, b: number): number =>
  a === 0 || b === 0 ? 0 : GF_EXP[GF_LOG[a] + GF_LOG[b]];

const evalPoly = (coeffs: Uint8Array, x: number): number => {
  let acc = 0;
  for (let i = 0; i < coeffs.length; i += 1) {
    acc = gfMul(acc, x) ^ coeffs[i];
  }
  return acc;
};

const shouldInvert = (mask: number, r: number, c: number): boolean => {
  switch (mask) {
    case 0: return (r + c) % 2 === 0;
    case 1: return r % 2 === 0;
    case 2: return c % 3 === 0;
    case 3: return (r + c) % 3 === 0;
    case 4: return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5: return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6: return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7: return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default: return false;
  }
};

const buildFunctionMask = (version: number): boolean[][] => {
  const size = 4 * version + 17;
  const mask = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const origins = [[0, 0], [0, size - 7], [size - 7, 0]];
  for (const [r0, c0] of origins) {
    for (let dr = -1; dr <= 7; dr += 1) {
      for (let dc = -1; dc <= 7; dc += 1) {
        const r = r0 + dr;
        const c = c0 + dc;
        if (r >= 0 && r < size && c >= 0 && c < size) mask[r][c] = true;
      }
    }
  }
  for (let i = 8; i < size - 8; i += 1) {
    mask[6][i] = true;
    mask[i][6] = true;
  }
  const centers = ALIGNMENT_CENTERS[version];
  for (let i = 0; i < centers.length; i += 1) {
    for (let j = 0; j < centers.length; j += 1) {
      if (
        (i === 0 && j === 0)
        || (i === 0 && j === centers.length - 1)
        || (i === centers.length - 1 && j === 0)
      ) continue;
      for (let dr = -2; dr <= 2; dr += 1) {
        for (let dc = -2; dc <= 2; dc += 1) {
          mask[centers[i] + dr][centers[j] + dc] = true;
        }
      }
    }
  }
  mask[size - 8][8] = true;
  for (let i = 0; i <= 5; i += 1) {
    mask[i][8] = true;
    mask[8][i] = true;
  }
  mask[7][8] = true;
  mask[8][7] = true;
  mask[8][8] = true;
  for (let i = 0; i < 8; i += 1) mask[8][size - 1 - i] = true;
  for (let i = 0; i < 7; i += 1) mask[size - 7 + i][8] = true;
  if (version >= 7) {
    for (let i = 0; i < 18; i += 1) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      mask[a][b] = true;
      mask[b][a] = true;
    }
  }
  return mask;
};

/** 独立 ISO/IEC 18004 解码与校验：核验格式/版本 BCH、RS 伴随式与 Byte 模式 UTF-8 还原 */
const verifyAndDecodeQr = (
  modules: boolean[][],
  version: number,
  expectedEcc: QrEccLevel,
): string => {
  const size = modules.length;
  expect(size).toBe(4 * version + 17);

  // 1. 格式信息双副本一致性 + BCH(15, 5) 检验
  let fmt1 = 0;
  for (let i = 0; i <= 5; i += 1) if (modules[i][8]) fmt1 |= 1 << i;
  if (modules[7][8]) fmt1 |= 1 << 6;
  if (modules[8][8]) fmt1 |= 1 << 7;
  if (modules[8][7]) fmt1 |= 1 << 8;
  for (let i = 9; i < 15; i += 1) if (modules[8][14 - i]) fmt1 |= 1 << i;

  let fmt2 = 0;
  for (let i = 0; i < 8; i += 1) if (modules[8][size - 1 - i]) fmt2 |= 1 << i;
  for (let i = 8; i < 15; i += 1) if (modules[size - 15 + i][8]) fmt2 |= 1 << i;

  expect(fmt1).toBe(fmt2);
  const unmaskedFmt = fmt1 ^ 0x5412;
  let fmtRem = unmaskedFmt;
  for (let i = 14; i >= 10; i -= 1) {
    if ((fmtRem >>> i) & 1) fmtRem ^= 0x537 << (i - 10);
  }
  expect(fmtRem).toBe(0);

  const eccBits = (unmaskedFmt >>> 13) & 0b11;
  expect(eccBits).toBe(expectedEcc === 'L' ? 0b01 : 0b00);
  const maskId = (unmaskedFmt >>> 10) & 0b111;

  // 2. Version 7–12 版本信息双副本 + BCH(18, 6) 检验
  if (version >= 7) {
    let ver1 = 0;
    let ver2 = 0;
    for (let i = 0; i < 18; i += 1) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      if (modules[a][b]) ver1 |= 1 << i;
      if (modules[b][a]) ver2 |= 1 << i;
    }
    expect(ver1).toBe(ver2);
    expect(ver1 >>> 12).toBe(version);
    let verRem = ver1;
    for (let i = 17; i >= 12; i -= 1) {
      if ((verRem >>> i) & 1) verRem ^= 0x1f25 << (i - 12);
    }
    expect(verRem).toBe(0);
  }

  // 3. 去掩码并按之字形读取全部码字
  const fnMask = buildFunctionMask(version);
  const totalCodewords = TOTAL_CODEWORDS[version];
  const bits: number[] = [];
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      const r = upward ? size - 1 - vert : vert;
      for (let j = 0; j < 2; j += 1) {
        const c = right - j;
        if (fnMask[r][c]) continue;
        const val = modules[r][c] !== shouldInvert(maskId, r, c);
        bits.push(val ? 1 : 0);
      }
    }
    upward = !upward;
  }

  const rawCodewords = new Uint8Array(totalCodewords);
  for (let i = 0; i < totalCodewords; i += 1) {
    let byte = 0;
    for (let b = 0; b < 8; b += 1) {
      byte = (byte << 1) | bits[i * 8 + b];
    }
    rawCodewords[i] = byte;
  }

  // 4. 反交织数据块与纠错块并核验每个 RS 块在 α^0..α^(ec-1) 处伴随式均为 0
  const [ecPerBlock, numBlocks] = EC_SPECS[expectedEcc][version];
  const numLong = totalCodewords % numBlocks;
  const numShort = numBlocks - numLong;
  const shortDataLen = Math.floor(totalCodewords / numBlocks) - ecPerBlock;
  const longDataLen = shortDataLen + 1;

  const dataBlocks = Array.from({ length: numBlocks }, (_, i) =>
    new Uint8Array(i < numShort ? shortDataLen : longDataLen),
  );
  const ecBlocks = Array.from({ length: numBlocks }, () => new Uint8Array(ecPerBlock));

  let cursor = 0;
  const maxDataLen = numLong > 0 ? longDataLen : shortDataLen;
  for (let col = 0; col < maxDataLen; col += 1) {
    for (let b = 0; b < numBlocks; b += 1) {
      if (col < dataBlocks[b].length) {
        dataBlocks[b][col] = rawCodewords[cursor++];
      }
    }
  }
  for (let col = 0; col < ecPerBlock; col += 1) {
    for (let b = 0; b < numBlocks; b += 1) {
      ecBlocks[b][col] = rawCodewords[cursor++];
    }
  }
  expect(cursor).toBe(totalCodewords);

  for (let b = 0; b < numBlocks; b += 1) {
    const codeword = new Uint8Array(dataBlocks[b].length + ecPerBlock);
    codeword.set(dataBlocks[b], 0);
    codeword.set(ecBlocks[b], dataBlocks[b].length);
    for (let rootIdx = 0; rootIdx < ecPerBlock; rootIdx += 1) {
      expect(evalPoly(codeword, GF_EXP[rootIdx])).toBe(0);
    }
  }

  // 5. 拼接数据流并解析 Byte 模式 UTF-8 原始文本
  const flatDataLen = dataBlocks.reduce((sum, blk) => sum + blk.length, 0);
  const dataBits: number[] = [];
  for (const blk of dataBlocks) {
    for (let i = 0; i < blk.length; i += 1) {
      for (let b = 7; b >= 0; b -= 1) {
        dataBits.push((blk[i] >>> b) & 1);
      }
    }
  }
  expect(dataBits.length).toBe(flatDataLen * 8);

  const readBits = (offset: number, count: number): number => {
    let v = 0;
    for (let i = 0; i < count; i += 1) {
      v = (v << 1) | dataBits[offset + i];
    }
    return v;
  };

  expect(readBits(0, 4)).toBe(0b0100);
  const ccLen = version <= 9 ? 8 : 16;
  const byteLen = readBits(4, ccLen);
  const outBytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i += 1) {
    outBytes[i] = readBits(4 + ccLen + i * 8, 8);
  }
  return new TextDecoder().decode(outBytes);
};

describe('qrSvgEncoder', () => {
  it('encodes short text as Version 1 (21x21) with intact finder and timing patterns', () => {
    const result = encodeQrMatrix('hello', 'M');
    expect(result.version).toBe(1);
    expect(result.size).toBe(21);
    expect(result.modules).toHaveLength(21);
    expect(result.modules[0]).toHaveLength(21);

    // 核验三个 7x7 定位图形外框与中心 3x3
    const corners: ReadonlyArray<readonly [number, number]> = [
      [0, 0],
      [0, 14],
      [14, 0],
    ];
    for (const [r0, c0] of corners) {
      for (let dr = 0; dr < 7; dr += 1) {
        for (let dc = 0; dc < 7; dc += 1) {
          const dist = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
          expect(result.modules[r0 + dr][c0 + dc]).toBe(dist !== 2);
        }
      }
    }

    // 核验时序图形与固定暗模块
    for (let i = 8; i < 13; i += 1) {
      expect(result.modules[6][i]).toBe(i % 2 === 0);
      expect(result.modules[i][6]).toBe(i % 2 === 0);
    }
    expect(result.modules[13][8]).toBe(true);

    expect(verifyAndDecodeQr(result.modules, result.version, 'M')).toBe('hello');
  });

  it('encodes pairing URI cleanly in V6-V8 and round-trips exact payload', () => {
    const resM = encodeQrMatrix(PAIR_PAYLOAD, 'M');
    expect(resM.version).toBeGreaterThanOrEqual(6);
    expect(resM.version).toBeLessThanOrEqual(8);
    expect(verifyAndDecodeQr(resM.modules, resM.version, 'M')).toBe(PAIR_PAYLOAD);

    // 校验 Version 7/8 对齐图形 5x5 完整无损
    const centers = ALIGNMENT_CENTERS[resM.version];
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
            expect(resM.modules[cy + dr][cx + dc]).toBe(dist !== 1);
          }
        }
      }
    }

    const resL = encodeQrMatrix(PAIR_PAYLOAD, 'L');
    expect(resL.version).toBeGreaterThanOrEqual(6);
    expect(resL.version).toBeLessThanOrEqual(8);
    expect(verifyAndDecodeQr(resL.modules, resL.version, 'L')).toBe(PAIR_PAYLOAD);
  });

  it('encodes UTF-8 Chinese device names and Version 10-12 payloads accurately', () => {
    const chinesePayload = 'qingzhu-sync://pair?deviceName=青竹电脑书房主机&code=908172';
    const resCn = encodeQrMatrix(chinesePayload, 'M');
    expect(verifyAndDecodeQr(resCn.modules, resCn.version, 'M')).toBe(chinesePayload);

    // 覆盖 Version 10-12（16-bit 字节长度与多块交织）
    const longM = 'A'.repeat(287);
    const res12M = encodeQrMatrix(longM, 'M');
    expect(res12M.version).toBe(12);
    expect(res12M.size).toBe(65);
    expect(verifyAndDecodeQr(res12M.modules, 12, 'M')).toBe(longM);

    const longL = 'B'.repeat(367);
    const res12L = encodeQrMatrix(longL, 'L');
    expect(res12L.version).toBe(12);
    expect(verifyAndDecodeQr(res12L.modules, 12, 'L')).toBe(longL);
  });

  it('builds exact SVG path geometry matching every module with quiet zone', () => {
    const qr = encodeQrMatrix(PAIR_PAYLOAD, 'M');
    const quietZone = 4;
    const svg = buildQrSvgPath(qr.modules, quietZone);

    expect(svg.viewBoxSize).toBe(qr.size + quietZone * 2);
    expect(svg.pathData.startsWith('M')).toBe(true);

    // 反向栅格化 SVG 路径命令，验证与原始矩阵逐格一致
    const reconstructed = Array.from({ length: qr.size }, () =>
      Array<boolean>(qr.size).fill(false),
    );
    const tokenRe = /M(\d+) (\d+)h(\d+)v1h-\3z/g;
    let match: RegExpExecArray | null = tokenRe.exec(svg.pathData);
    let matchedCount = 0;
    while (match !== null) {
      const x = Number(match[1]) - quietZone;
      const y = Number(match[2]) - quietZone;
      const len = Number(match[3]);
      for (let dx = 0; dx < len; dx += 1) {
        reconstructed[y][x + dx] = true;
      }
      matchedCount += 1;
      match = tokenRe.exec(svg.pathData);
    }

    expect(matchedCount).toBeGreaterThan(0);
    expect(reconstructed).toEqual(qr.modules);
  });

  it('throws clear errors on empty or oversized inputs', () => {
    expect(() => encodeQrMatrix('')).toThrow(/不能为空/);
    expect(() => encodeQrMatrix('x'.repeat(288), 'M')).toThrow(/过长/);
    expect(() => encodeQrMatrix('x'.repeat(368), 'L')).toThrow(/过长/);
  });

  it('rejects unsupported runtime ecc levels including prototype property names', () => {
    expect(() => encodeQrMatrix('hello', 'H' as unknown as QrEccLevel)).toThrow(
      '不支持的 QR 纠错等级：H（仅支持 L / M）',
    );
    expect(() => encodeQrMatrix('hello', 'toString' as unknown as QrEccLevel)).toThrow(
      '不支持的 QR 纠错等级：toString（仅支持 L / M）',
    );
    expect(() => encodeQrMatrix('hello', 'Q' as unknown as QrEccLevel)).toThrow(
      '不支持的 QR 纠错等级：Q（仅支持 L / M）',
    );
    expect(() => encodeQrMatrix('hello', null as unknown as QrEccLevel)).toThrow(
      '不支持的 QR 纠错等级：null（仅支持 L / M）',
    );
  });

  it('falls back to default quietZone (4) for non-finite quietZone inputs in buildQrSvgPath', () => {
    const qr = encodeQrMatrix('hello', 'M');
    const baseline = buildQrSvgPath(qr.modules, 4);

    for (const invalidQuiet of [
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const result = buildQrSvgPath(qr.modules, invalidQuiet);
      expect(result).toEqual(baseline);
      expect(result.viewBoxSize).toBe(qr.size + 8);
      expect(result.pathData).not.toContain('NaN');
      expect(result.pathData).not.toContain('Infinity');
    }

    // Finite negative quietZone clamps to 0 and fractional quietZone floors cleanly
    expect(buildQrSvgPath(qr.modules, -3).viewBoxSize).toBe(qr.size);
    expect(buildQrSvgPath(qr.modules, 2.9).viewBoxSize).toBe(qr.size + 4);
  });

  it('rejects invalid, empty, non-square, ragged, or sparse matrices in buildQrSvgPath', () => {
    const sparse = new Array<boolean[]>(2);
    const invalidInputs: unknown[] = [
      [],
      [[true, true]],
      [[true, false], [true]],
      null,
      undefined,
      [null],
      [[true], null],
      sparse,
    ];

    for (const input of invalidInputs) {
      expect(() => buildQrSvgPath(input as boolean[][])).toThrow('QR 矩阵无效，必须为非空方阵');
    }
  });

  it('encodes 4-byte UTF-8 emoji surrogate pairs and round-trips accurately', () => {
    const emojiPayload = 'qingzhu-sync://pair?deviceName=青竹🌱💻✨&code=654321';
    expect(new TextEncoder().encode('🌱').length).toBe(4);
    expect('🌱'.length).toBe(2);

    const resM = encodeQrMatrix(emojiPayload, 'M');
    expect(verifyAndDecodeQr(resM.modules, resM.version, 'M')).toBe(emojiPayload);
    const svgM = buildQrSvgPath(resM.modules, 4);
    expect(svgM.viewBoxSize).toBe(resM.size + 8);
    expect(svgM.pathData.startsWith('M')).toBe(true);

    const resL = encodeQrMatrix(emojiPayload, 'L');
    expect(verifyAndDecodeQr(resL.modules, resL.version, 'L')).toBe(emojiPayload);
  });
});

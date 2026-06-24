import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const outputDir = path.resolve('src/assets/greenhouse-modal');
const width = 768;
const height = 768;

const makeRng = (seed) => {
  let value = seed >>> 0;
  return () => {
    value += 0x6d2b79f5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

const smoothstep = (edge0, edge1, value) => {
  const x = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return x * x * (3 - 2 * x);
};

const createPixels = () => new Uint8Array(width * height * 4);

const addPixel = (pixels, x, y, r, g, b, a) => {
  if (x < 0 || y < 0 || x >= width || y >= height || a <= 0) return;
  const index = (Math.floor(y) * width + Math.floor(x)) * 4;
  const sourceAlpha = clamp(a, 0, 255) / 255;
  const targetAlpha = pixels[index + 3] / 255;
  const outAlpha = sourceAlpha + targetAlpha * (1 - sourceAlpha);
  if (outAlpha <= 0) return;

  pixels[index] = Math.round((r * sourceAlpha + pixels[index] * targetAlpha * (1 - sourceAlpha)) / outAlpha);
  pixels[index + 1] = Math.round((g * sourceAlpha + pixels[index + 1] * targetAlpha * (1 - sourceAlpha)) / outAlpha);
  pixels[index + 2] = Math.round((b * sourceAlpha + pixels[index + 2] * targetAlpha * (1 - sourceAlpha)) / outAlpha);
  pixels[index + 3] = Math.round(outAlpha * 255);
};

const drawSoftEllipse = (pixels, cx, cy, rx, ry, angle, color, maxAlpha, ring = false) => {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const bounds = Math.hypot(rx, ry) + 4;
  const minX = Math.floor(cx - bounds);
  const maxX = Math.ceil(cx + bounds);
  const minY = Math.floor(cy - bounds);
  const maxY = Math.ceil(cy + bounds);

  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const dx = x - cx;
      const dy = y - cy;
      const localX = dx * cos + dy * sin;
      const localY = -dx * sin + dy * cos;
      const d = Math.sqrt((localX / rx) ** 2 + (localY / ry) ** 2);
      if (d > 1.18) continue;

      const body = 1 - smoothstep(0.42, 1.08, d);
      const rim = ring ? smoothstep(0.42, 0.72, d) * (1 - smoothstep(0.86, 1.12, d)) : 0;
      const alpha = maxAlpha * clamp(body * 0.34 + rim * 0.9, 0, 1);
      addPixel(pixels, x, y, color[0], color[1], color[2], alpha);
    }
  }
};

const drawDroplet = (pixels, rng, x, y, radius, strength) => {
  const stretch = 0.72 + rng() * 0.9;
  const angle = (rng() - 0.5) * 0.9;
  const rx = radius * (0.72 + rng() * 0.42);
  const ry = radius * stretch;
  drawSoftEllipse(pixels, x, y, rx, ry, angle, [246, 255, 235], 52 * strength, true);
  drawSoftEllipse(
    pixels,
    x - rx * 0.22,
    y - ry * 0.28,
    Math.max(1.2, rx * 0.22),
    Math.max(1.2, ry * 0.18),
    angle,
    [255, 255, 255],
    95 * strength,
  );
  drawSoftEllipse(
    pixels,
    x + rx * 0.18,
    y + ry * 0.26,
    Math.max(1.4, rx * 0.32),
    Math.max(1.4, ry * 0.2),
    angle,
    [76, 108, 73],
    18 * strength,
  );
};

const drawLine = (pixels, x0, y0, x1, y1, color, alpha, widthValue) => {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t;
    const fade = Math.sin(Math.PI * t);
    const radius = widthValue * (0.55 + 0.45 * fade);
    for (let oy = -radius; oy <= radius; oy += 1) {
      for (let ox = -radius; ox <= radius; ox += 1) {
        const d = Math.sqrt(ox * ox + oy * oy) / Math.max(1, radius);
        if (d > 1) continue;
        addPixel(pixels, x + ox, y + oy, color[0], color[1], color[2], alpha * fade * (1 - d * 0.72));
      }
    }
  }
};

const writePng = (fileName, pixels) => {
  const rowLength = width * 4 + 1;
  const raw = Buffer.alloc(rowLength * height);
  for (let y = 0; y < height; y += 1) {
    const rowOffset = y * rowLength;
    raw[rowOffset] = 0;
    raw.set(pixels.subarray(y * width * 4, (y + 1) * width * 4), rowOffset + 1);
  }

  const chunks = [];
  const pushChunk = (type, data) => {
    const typeBuffer = Buffer.from(type, 'ascii');
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length, 0);
    const crcInput = Buffer.concat([typeBuffer, data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(crcInput), 0);
    chunks.push(Buffer.concat([length, typeBuffer, data, crc]));
  };

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  pushChunk('IHDR', ihdr);
  pushChunk('IDAT', deflateSync(raw, { level: 9 }));
  pushChunk('IEND', Buffer.alloc(0));
  writeFileSync(path.join(outputDir, fileName), Buffer.concat([pngSignature, ...chunks]));
};

const pngSignature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

const crcTable = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) {
    c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

const generateMist = () => {
  const rng = makeRng(0x9e3779b9);
  const pixels = createPixels();
  for (let i = 0; i < 190; i += 1) {
    const edgeBias = rng();
    const x = edgeBias < 0.42 ? rng() * 190 : edgeBias > 0.76 ? width - rng() * 210 : rng() * width;
    const y = rng() * height;
    const rx = 28 + rng() * 130;
    const ry = 18 + rng() * 105;
    const alpha = 4 + rng() * 18;
    const color = rng() > 0.34 ? [248, 255, 235] : [174, 211, 153];
    drawSoftEllipse(pixels, x, y, rx, ry, rng() * Math.PI, color, alpha);
  }
  for (let i = 0; i < 4600; i += 1) {
    const x = Math.floor(rng() * width);
    const y = Math.floor(rng() * height);
    const edge = Math.max(
      0,
      1 - Math.min(x, y, width - x, height - y) / 210,
    );
    const alpha = (rng() ** 2) * (8 + edge * 18);
    addPixel(pixels, x, y, 245, 255, 230, alpha);
  }
  return pixels;
};

const generateDroplets = () => {
  const rng = makeRng(0x4f1bbcdc);
  const pixels = createPixels();
  for (let i = 0; i < 260; i += 1) {
    const cluster = rng();
    const x = cluster < 0.45 ? rng() * 230 : cluster > 0.78 ? width - rng() * 250 : rng() * width;
    const y = rng() * height;
    const radius = 2 + (rng() ** 2) * 18;
    drawDroplet(pixels, rng, x, y, radius, 0.45 + rng() * 0.8);
  }
  for (let i = 0; i < 620; i += 1) {
    const x = rng() * width;
    const y = rng() * height;
    const radius = 0.65 + rng() * 2.3;
    drawSoftEllipse(pixels, x, y, radius, radius * (0.75 + rng() * 0.8), rng() * Math.PI, [248, 255, 236], 18 + rng() * 40, true);
  }
  return pixels;
};

const generateStreaks = () => {
  const rng = makeRng(0x7a5c2f31);
  const pixels = createPixels();
  for (let i = 0; i < 76; i += 1) {
    const x = rng() < 0.56 ? rng() * 210 : width - rng() * 230;
    const y = rng() * height * 0.92;
    const length = 40 + (rng() ** 1.8) * 260;
    const waviness = 8 + rng() * 24;
    const steps = 5 + Math.floor(rng() * 5);
    let lastX = x;
    let lastY = y;
    for (let step = 1; step <= steps; step += 1) {
      const t = step / steps;
      const nextX = x + Math.sin(t * Math.PI * (1.1 + rng() * 1.5)) * waviness * (rng() - 0.32);
      const nextY = y + length * t;
      const alpha = 12 + rng() * 28;
      drawLine(pixels, lastX, lastY, nextX, nextY, rng() > 0.35 ? [247, 255, 235] : [78, 115, 72], alpha, 0.8 + rng() * 1.9);
      lastX = nextX;
      lastY = nextY;
    }
    drawDroplet(pixels, rng, lastX, lastY, 2.8 + rng() * 6.5, 0.4 + rng() * 0.5);
  }
  for (let i = 0; i < 32; i += 1) {
    drawSoftEllipse(
      pixels,
      rng() < 0.5 ? rng() * 85 : width - rng() * 85,
      rng() * height,
      14 + rng() * 52,
      44 + rng() * 155,
      (rng() - 0.5) * 0.38,
      rng() > 0.4 ? [245, 255, 235] : [65, 103, 63],
      10 + rng() * 22,
    );
  }
  return pixels;
};

mkdirSync(outputDir, { recursive: true });
writePng('condensation-mist.png', generateMist());
writePng('condensation-droplets.png', generateDroplets());
writePng('condensation-streaks.png', generateStreaks());

console.log(`Generated greenhouse condensation textures in ${outputDir}`);

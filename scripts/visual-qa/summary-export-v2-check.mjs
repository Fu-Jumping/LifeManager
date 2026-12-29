import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

// 遵循 docs/ai/GUARDRAILS.md §2.9 检查脚本日期锚定 Gate（禁止在断言目标中隐式依赖当前系统日期）
const ANCHOR_DATE = '2026-12-25';
const ANCHOR_WEEKDAY = '星期五';
const REPO_ROOT = path.resolve(
  path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')),
  '../..',
);
const PORT = 5188;
const BASE_URL = `http://127.0.0.1:${PORT}`;
const OUT_DIR = path.join(REPO_ROOT, 'artifacts', 'visual-qa', 'summary-export-v2');
const PNG_DIR = path.join(OUT_DIR, 'html2canvas');
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_EXCESS_BLANK_TAIL_CSS_PX = 48;
const MIN_BOTTOM_CONTENT_RATIO = 0.8;

const SCENARIOS = [
  // 全部 6 套主题 × 浅/深双态（12 组全覆盖）
  {
    name: 'daily-light-emerald',
    kind: 'daily-summary-export',
    testId: 'daily-summary-export',
    mode: 'light',
    theme: 'emerald',
    rangeNote: '主题×双态：翠绿浅色 · 每日默认夹具',
  },
  {
    name: 'daily-dark-emerald',
    kind: 'daily-summary-export',
    testId: 'daily-summary-export',
    mode: 'dark',
    theme: 'emerald',
    rangeNote: '主题×双态：翠绿深色 · 每日默认夹具',
  },
  {
    name: 'daily-light-mist',
    kind: 'daily-summary-export',
    testId: 'daily-summary-export',
    mode: 'light',
    theme: 'mist',
    rangeNote: '主题×双态：薄雾浅色 · 每日默认夹具',
  },
  {
    name: 'daily-dark-mist',
    kind: 'daily-summary-export',
    testId: 'daily-summary-export',
    mode: 'dark',
    theme: 'mist',
    rangeNote: '主题×双态：薄雾深色 · 每日默认夹具',
  },
  {
    name: 'weekly-light-sunrise',
    kind: 'weekly-summary-export',
    testId: 'weekly-summary-export',
    mode: 'light',
    theme: 'sunrise',
    rangeNote: '主题×双态：朝阳浅色 · 2026-12-21 ~ 2026-12-27（锚定日所在周）',
  },
  {
    name: 'weekly-dark-sunrise',
    kind: 'weekly-summary-export',
    testId: 'weekly-summary-export',
    mode: 'dark',
    theme: 'sunrise',
    rangeNote: '主题×双态：朝阳深色 · 2026-12-21 ~ 2026-12-27',
  },
  {
    name: 'weekly-light-sky',
    kind: 'weekly-summary-export',
    testId: 'weekly-summary-export',
    mode: 'light',
    theme: 'sky',
    rangeNote: '主题×双态：晴空浅色 · 2026-12-21 ~ 2026-12-27',
  },
  {
    name: 'weekly-dark-sky',
    kind: 'weekly-summary-export',
    testId: 'weekly-summary-export',
    mode: 'dark',
    theme: 'sky',
    rangeNote: '主题×双态：晴空深色 · 2026-12-21 ~ 2026-12-27',
  },
  {
    name: 'monthly-light-sunset',
    kind: 'monthly-summary-export',
    testId: 'monthly-summary-export',
    mode: 'light',
    theme: 'sunset',
    rangeNote: '主题×双态：暮光浅色 · 2026-12-01 ~ 2026-12-31（锚定月）',
  },
  {
    name: 'monthly-dark-sunset',
    kind: 'monthly-summary-export',
    testId: 'monthly-summary-export',
    mode: 'dark',
    theme: 'sunset',
    rangeNote: '主题×双态：暮光深色 · 2026-12-01 ~ 2026-12-31',
  },
  {
    name: 'monthly-light-soil',
    kind: 'monthly-summary-export',
    testId: 'monthly-summary-export',
    mode: 'light',
    theme: 'soil',
    rangeNote: '主题×双态：沃土浅色 · 2026-12-01 ~ 2026-12-31',
  },
  {
    name: 'monthly-dark-soil',
    kind: 'monthly-summary-export',
    testId: 'monthly-summary-export',
    mode: 'dark',
    theme: 'soil',
    rangeNote: '主题×双态：沃土深色 · 2026-12-01 ~ 2026-12-31',
  },

  // RC-15 补盲场景：餐食缩略图 + 嵌套引用（二级引用/表/分割线/代码块/嵌图）+ 6 列宽表
  {
    name: 'daily-rich-media-light',
    kind: 'daily-summary-export',
    testId: 'daily-summary-export',
    mode: 'light',
    theme: 'emerald',
    variant: 'rich-media',
    expectFeatures: ['mealThumbs', 'nestedBlockquote', 'blockquoteRichBlocks', 'wideTable6Cols'],
    rangeNote: '锚定单日 2026-12-25 · 餐食缩略图 + 嵌套引用 + 6 列宽表（RC-04/RC-13）',
  },
  {
    name: 'daily-rich-media-dark',
    kind: 'daily-summary-export',
    testId: 'daily-summary-export',
    mode: 'dark',
    theme: 'soil',
    variant: 'rich-media',
    expectFeatures: ['mealThumbs', 'nestedBlockquote', 'blockquoteRichBlocks', 'wideTable6Cols'],
    rangeNote: '锚定单日 2026-12-25 · 富文本深色回归（RC-04/RC-13）',
  },

  // RC-15 补盲场景：破图隐藏后克隆重测高度，拦截底部巨幅空白拖尾（RC-01）
  {
    name: 'daily-broken-images-light',
    kind: 'daily-summary-export',
    testId: 'daily-summary-export',
    mode: 'light',
    theme: 'emerald',
    variant: 'broken-images',
    allowBrokenImages: true,
    expectHeightShrink: true,
    rangeNote: '锚定单日 2026-12-25 · 6 张破图隐藏后重测自然高度，零底部空白拖尾（RC-01）',
  },

  // RC-15 补盲场景：dayStartHour=4 跨零点专注刻度「次日2:00」不越出 viewBox
  {
    name: 'daily-cross-midnight-dark',
    kind: 'daily-summary-export',
    testId: 'daily-summary-export',
    mode: 'dark',
    theme: 'sky',
    variant: 'cross-midnight',
    expectFeatures: ['nextDayTick'],
    rangeNote: '锚定单日 2026-12-25 · dayStartHour=4 跨零点专注刻度不裁切（DC-15）',
  },

  // RC-15 补盲场景：每日全零态
  {
    name: 'daily-zero-light',
    kind: 'daily-summary-export',
    testId: 'daily-summary-export',
    mode: 'light',
    theme: 'mist',
    variant: 'zero',
    rangeNote: '锚定单日 2026-12-25 · 每日全零空态',
  },

  // 长图 & 超长降采样（scale=1）
  {
    name: 'daily-long-1-light',
    kind: 'daily-summary-export',
    testId: 'daily-summary-export',
    mode: 'light',
    theme: 'emerald',
    long: '1',
    rangeNote: '长内容压力夹具（long=1）',
  },
  {
    name: 'daily-long-2-downsample',
    kind: 'daily-summary-export',
    testId: 'daily-summary-export',
    mode: 'light',
    theme: 'emerald',
    long: '2',
    expectDownsampleScale1: true,
    rangeNote: '超长内容降采样夹具（long=2 -> scale=1，width=1080）',
  },

  // RC-15 补盲场景：>6 标签合并「其他」+ ≥100h 环形图中心字号 + 三态习惯矩阵 + 睡眠无评分 + 非精确复盘信范围
  {
    name: 'weekly-heavy-tags-100h-light',
    kind: 'weekly-summary-export',
    testId: 'weekly-summary-export',
    mode: 'light',
    theme: 'sunset',
    variant: 'heavy-tags-100h',
    expectFeatures: ['otherDonutSlice', 'compactDonutCenter', 'triStateHabits'],
    rangeNote: '2026-12-21 ~ 2026-12-27 · ≥100h 环图 + 8 标签合并「其他」+ 三态习惯矩阵 + 睡眠无评分（DC-06/DC-12/DC-15）',
  },
  {
    name: 'weekly-snapshot-zero-dark',
    kind: 'weekly-summary-export',
    testId: 'weekly-summary-export',
    mode: 'dark',
    theme: 'sunrise',
    variant: 'snapshot-zero',
    rangeNote: '2026-12-14 ~ 2026-12-20 · 历史快照无逐日明细 + 全零态（DC-13）',
  },

  // RC-15 补盲场景：奇数小时 AreaTrendChart 中位刻度（3h -> 1.5h）
  {
    name: 'monthly-odd-peak-light',
    kind: 'monthly-summary-export',
    testId: 'monthly-summary-export',
    mode: 'light',
    theme: 'sky',
    variant: 'odd-peak',
    expectFeatures: ['halfHourTick'],
    rangeNote: '2026-12-01 ~ 2026-12-31 · 奇数小时峰值 3h 中位刻度 1.5h（DC-12）',
  },

  // 区间版式全覆盖：8 天周版式、12 天紧凑三态矩阵、20 天月版式、单点面积图、全零态、365 天全年热力
  {
    name: 'range-8d-light-sky',
    kind: 'range-summary-export',
    testId: 'range-summary-export',
    mode: 'light',
    theme: 'sky',
    span: '8',
    rangeNote: '2026-12-18 ~ 2026-12-25（8 天周版式）',
  },
  {
    name: 'range-12d-compact-dark',
    kind: 'range-summary-export',
    testId: 'range-summary-export',
    mode: 'dark',
    theme: 'emerald',
    variant: 'compact-12d',
    expectFeatures: ['compactHabitMatrix', 'triStateHabits', 'otherDonutSlice', 'halfHourTick'],
    rangeNote: '2026-12-14 ~ 2026-12-25（12 天紧凑三态习惯矩阵 + 奇数小时刻度）',
  },
  {
    name: 'range-20d-dark-mist',
    kind: 'range-summary-export',
    testId: 'range-summary-export',
    mode: 'dark',
    theme: 'mist',
    span: '20',
    rangeNote: '2026-12-06 ~ 2026-12-25（20 天月版式）',
  },
  {
    name: 'range-single-point-light',
    kind: 'range-summary-export',
    testId: 'range-summary-export',
    mode: 'light',
    theme: 'sunset',
    variant: 'single-point',
    expectFeatures: ['halfHourTick'],
    rangeNote: '2026-12-10 ~ 2026-12-25（单点 AreaTrendChart + 3h/1.5h 刻度）',
  },
  {
    name: 'range-zero-dark',
    kind: 'range-summary-export',
    testId: 'range-summary-export',
    mode: 'dark',
    theme: 'soil',
    variant: 'zero',
    rangeNote: '2026-12-18 ~ 2026-12-25（区间全零态）',
  },
  {
    name: 'range-365d-light-emerald',
    kind: 'range-summary-export',
    testId: 'range-summary-export',
    mode: 'light',
    theme: 'emerald',
    span: '365',
    rangeNote: '2026-01-01 ~ 2026-12-31（全年 12 月热力版式）',
  },
];

function resolveChromiumExecutable() {
  const defaultPath = chromium.executablePath();
  if (fs.existsSync(defaultPath)) return defaultPath;
  const cacheDir = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (fs.existsSync(cacheDir)) {
    const candidates = fs.readdirSync(cacheDir)
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]))
      .map((name) => path.join(cacheDir, name, 'chrome-win64', 'chrome.exe'))
      .filter((p) => fs.existsSync(p));
    if (candidates.length > 0) return candidates[0];
  }
  return undefined;
}

async function waitForServer(url, timeoutMs = 45000) {
  const start = performance.now();
  while (performance.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // keep polling
    }
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error(`Vite preview server did not become ready at ${url}`);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/**
 * 纯 Node PNG 解码与像素质量检测（零外部依赖）：
 * 校验 PNG 魔数、宽高、非全黑/非全白，以及底边非空白内容区比例与底部纯色拖尾高度。
 */
function analyzePngBuffer(buffer, domWidth, paddingBottomCssPx) {
  const validMagic = buffer.length >= 24 && buffer.subarray(0, 8).equals(PNG_MAGIC);
  if (!validMagic || buffer.toString('ascii', 12, 16) !== 'IHDR') {
    return {
      validMagic: false,
      width: 0,
      height: 0,
      decoded: false,
      isAllBlack: true,
      isAllWhite: false,
      lastInkRow: -1,
      bottomContentRatio: 0,
      bottomBlankCssPx: Number.POSITIVE_INFINITY,
      excessBlankTailCssPx: Number.POSITIVE_INFINITY,
    };
  }

  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const bitDepth = buffer[24];
  const colorType = buffer[25];
  const interlace = buffer[28];

  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;
  if (bitDepth !== 8 || bpp === 0 || interlace !== 0 || width <= 0 || height <= 0) {
    return {
      validMagic: true,
      width,
      height,
      decoded: false,
      isAllBlack: false,
      isAllWhite: false,
      lastInkRow: height - 1,
      bottomContentRatio: 1,
      bottomBlankCssPx: 0,
      excessBlankTailCssPx: 0,
    };
  }

  const idatChunks = [];
  let offset = 8;
  while (offset + 12 <= buffer.length) {
    const chunkLen = buffer.readUInt32BE(offset);
    const chunkType = buffer.toString('ascii', offset + 4, offset + 8);
    const dataStart = offset + 8;
    const dataEnd = dataStart + chunkLen;
    if (dataEnd > buffer.length) break;
    if (chunkType === 'IDAT') {
      idatChunks.push(buffer.subarray(dataStart, dataEnd));
    } else if (chunkType === 'IEND') {
      break;
    }
    offset = dataEnd + 4;
  }

  const inflated = zlib.inflateSync(Buffer.concat(idatChunks));
  const stride = width * bpp;
  const pixels = Buffer.allocUnsafe(height * stride);
  const prevRow = Buffer.alloc(stride);

  for (let y = 0; y < height; y += 1) {
    const inRowStart = y * (stride + 1);
    const filterType = inflated[inRowStart];
    const outRowStart = y * stride;

    for (let x = 0; x < stride; x += 1) {
      const raw = inflated[inRowStart + 1 + x];
      const left = x >= bpp ? pixels[outRowStart + x - bpp] : 0;
      const up = y > 0 ? prevRow[x] : 0;
      const upLeft = y > 0 && x >= bpp ? prevRow[x - bpp] : 0;

      let recon;
      if (filterType === 0) recon = raw;
      else if (filterType === 1) recon = (raw + left) & 0xff;
      else if (filterType === 2) recon = (raw + up) & 0xff;
      else if (filterType === 3) recon = (raw + ((left + up) >> 1)) & 0xff;
      else if (filterType === 4) recon = (raw + paethPredictor(left, up, upLeft)) & 0xff;
      else recon = raw;

      pixels[outRowStart + x] = recon;
    }
    pixels.copy(prevRow, 0, outRowStart, outRowStart + stride);
  }

  // 取底部 3 行均色作为背景基准（自动吸收微弱纸纹噪声）
  const sampleRows = Math.min(3, height);
  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let bgCount = 0;
  const bgStepX = Math.max(1, Math.floor(width / 120));
  for (let y = height - sampleRows; y < height; y += 1) {
    const rowOff = y * stride;
    for (let x = 0; x < width; x += bgStepX) {
      const p = rowOff + x * bpp;
      sumR += pixels[p];
      sumG += pixels[p + 1];
      sumB += pixels[p + 2];
      bgCount += 1;
    }
  }
  const bgR = bgCount > 0 ? Math.round(sumR / bgCount) : 251;
  const bgG = bgCount > 0 ? Math.round(sumG / bgCount) : 249;
  const bgB = bgCount > 0 ? Math.round(sumB / bgCount) : 246;

  // 全图抽样检测是否全黑 / 全白
  let hasNonBlack = false;
  let hasNonWhite = false;
  const stepY = Math.max(1, Math.floor(height / 180));
  const stepX = Math.max(1, Math.floor(width / 120));
  for (let y = 0; y < height; y += stepY) {
    const rowOff = y * stride;
    for (let x = 0; x < width; x += stepX) {
      const p = rowOff + x * bpp;
      const r = pixels[p];
      const g = pixels[p + 1];
      const b = pixels[p + 2];
      const a = bpp === 4 ? pixels[p + 3] : 255;
      if (a > 0 && (r > 3 || g > 3 || b > 3)) hasNonBlack = true;
      if (a > 0 && (r < 252 || g < 252 || b < 252)) hasNonWhite = true;
    }
    if (hasNonBlack && hasNonWhite) break;
  }

  // 从底边向上扫描寻找最底部的真实内容墨迹行（阈值 > 22 跳过纸纹噪点）
  const scale = domWidth > 0 ? width / domWidth : 2;
  const xStart = Math.floor(width * 0.04);
  const xEnd = Math.ceil(width * 0.96);
  const minInkPixelsInRow = Math.max(4, Math.round(scale * 4));
  let lastInkRow = -1;

  for (let y = height - 1; y >= 0; y -= 1) {
    const rowOff = y * stride;
    let inkPixels = 0;
    for (let x = xStart; x < xEnd; x += 2) {
      const p = rowOff + x * bpp;
      const dr = Math.abs(pixels[p] - bgR);
      const dg = Math.abs(pixels[p + 1] - bgG);
      const db = Math.abs(pixels[p + 2] - bgB);
      if (dr > 22 || dg > 22 || db > 22) {
        inkPixels += 1;
        if (inkPixels >= minInkPixelsInRow) {
          lastInkRow = y;
          break;
        }
      }
    }
    if (lastInkRow >= 0) break;
  }

  const bottomContentRatio = lastInkRow >= 0
    ? Number(((lastInkRow + 1) / height).toFixed(4))
    : 0;
  const bottomBlankPx = lastInkRow >= 0 ? height - 1 - lastInkRow : height;
  const bottomBlankCssPx = Number((bottomBlankPx / Math.max(1, scale)).toFixed(1));
  const excessBlankTailCssPx = Number(
    Math.max(0, bottomBlankCssPx - (paddingBottomCssPx || 52)).toFixed(1),
  );

  return {
    validMagic: true,
    width,
    height,
    scale: Number(scale.toFixed(2)),
    decoded: true,
    isAllBlack: !hasNonBlack,
    isAllWhite: !hasNonWhite,
    bgRgb: [bgR, bgG, bgB],
    lastInkRow,
    bottomContentRatio,
    bottomBlankCssPx,
    excessBlankTailCssPx,
  };
}

function startViteServer() {
  const env = { ...process.env, LM_RENDERER_ONLY: '1' };
  const viteBin = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = spawn(
    process.execPath,
    [viteBin, '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    },
  );
  let logs = '';
  child.stdout?.on('data', (d) => { logs += d.toString(); });
  child.stderr?.on('data', (d) => { logs += d.toString(); });
  return { child, getLogs: () => logs };
}

function stopViteServer(child) {
  if (!child || child.killed) return;
  try {
    if (process.platform === 'win32' && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/f', '/t'], { stdio: 'ignore' });
    } else {
      child.kill('SIGTERM');
    }
  } catch {
    // ignore cleanup error
  }
}

async function runScenario(browser, scenario) {
  const context = await browser.newContext({ viewport: { width: 1200, height: 1400 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  const params = new URLSearchParams({
    lmVisualPreview: scenario.kind,
    mode: scenario.mode,
    theme: scenario.theme,
  });
  if (scenario.long) params.set('long', scenario.long);
  if (scenario.span) params.set('span', scenario.span);
  if (scenario.variant) params.set('variant', scenario.variant);

  const url = `${BASE_URL}/?${params.toString()}`;
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.waitForSelector(`[data-testid="${scenario.testId}"]`, { timeout: 25000 });
  await page.evaluate(async () => {
    await document.fonts.ready;
    const imgs = Array.from(document.querySelectorAll('.lm-export-poster img'));
    await Promise.all(imgs.map((img) => {
      if (img.complete) return Promise.resolve();
      return new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
        setTimeout(resolve, 6000);
      });
    }));
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  });

  const domMeta = await page.evaluate((testId) => {
    const poster = document.querySelector(`[data-testid="${testId}"]`);
    const imgs = Array.from(poster?.querySelectorAll('img') || []);
    const brokenImages = imgs
      .filter((img) => !img.complete || img.naturalWidth === 0)
      .map((img) => img.getAttribute('src') || '');
    const loadedFonts = Array.from(new Set(
      Array.from(document.fonts)
        .filter((f) => f.status === 'loaded')
        .map((f) => f.family.replace(/^['"]|['"]$/g, '')),
    ));
    const chillJinshuLoaded = loadedFonts.some((family) => family.includes('ChillJinshuSong'));
    const rect = poster?.getBoundingClientRect();
    const computedStyle = poster ? window.getComputedStyle(poster) : null;
    const paddingBottom = computedStyle ? (parseFloat(computedStyle.paddingBottom) || 52) : 52;

    // 校验所有 SVG 文本节点均不越出其所属 <svg> viewBox 边界
    const svgTextOverflows = [];
    const svgs = Array.from(poster?.querySelectorAll('svg') || []);
    for (const svg of svgs) {
      const vbAttr = svg.getAttribute('viewBox');
      if (!vbAttr) continue;
      const svgRect = svg.getBoundingClientRect();
      if (svgRect.width <= 0 || svgRect.height <= 0) continue;
      const svgLabel = svg.getAttribute('aria-label') || 'unnamed-svg';
      const texts = Array.from(svg.querySelectorAll('text'));
      for (const textEl of texts) {
        const content = (textEl.textContent || '').trim();
        if (!content) continue;
        const textRect = textEl.getBoundingClientRect();
        if (textRect.width <= 0 || textRect.height <= 0) continue;
        const tolerance = 2;
        if (
          textRect.left < svgRect.left - tolerance
          || textRect.right > svgRect.right + tolerance
          || textRect.top < svgRect.top - tolerance
          || textRect.bottom > svgRect.bottom + tolerance
        ) {
          svgTextOverflows.push({
            svgLabel,
            text: content,
            leftDelta: Number((textRect.left - svgRect.left).toFixed(1)),
            rightDelta: Number((textRect.right - svgRect.right).toFixed(1)),
            topDelta: Number((textRect.top - svgRect.top).toFixed(1)),
            bottomDelta: Number((textRect.bottom - svgRect.bottom).toFixed(1)),
          });
        }
      }
    }

    // 边缘场景特性探针
    const allSvgTexts = Array.from(poster?.querySelectorAll('svg text') || [])
      .map((el) => (el.textContent || '').trim());
    const tableHeaders = Array.from(poster?.querySelectorAll('.lm-export-md__table') || [])
      .map((tbl) => tbl.querySelectorAll('thead th').length);
    const habitStateSet = new Set(
      Array.from(poster?.querySelectorAll('[data-habit-state]') || [])
        .map((el) => el.getAttribute('data-habit-state')),
    );
    const featureFlags = {
      mealThumbs: (poster?.querySelectorAll('.lm-export-meal-card__thumb img').length || 0) >= 2,
      nestedBlockquote: Boolean(poster?.querySelector('blockquote blockquote')),
      blockquoteRichBlocks: Boolean(
        poster?.querySelector('blockquote table')
        && poster?.querySelector('blockquote hr')
        && poster?.querySelector('blockquote pre'),
      ),
      wideTable6Cols: tableHeaders.some((n) => n >= 6),
      nextDayTick: allSvgTexts.some((t) => t.startsWith('次日')),
      otherDonutSlice: Array.from(poster?.querySelectorAll('.lm-export-donut-legend__name') || [])
        .some((el) => (el.textContent || '').trim() === '其他'),
      compactDonutCenter: Boolean(poster?.querySelector('.lm-export-donut-center [data-compact-center="true"]')),
      triStateHabits: habitStateSet.has('done') && habitStateSet.has('missed') && habitStateSet.has('not_due'),
      halfHourTick: allSvgTexts.some((t) => t === '1.5h'),
      compactHabitMatrix: Boolean(poster?.querySelector('.lm-export-habit-matrix--compact')),
    };

    return {
      width: Math.ceil(rect?.width || 0),
      scrollWidth: Math.ceil(poster?.scrollWidth || rect?.width || 0),
      height: Math.ceil(poster?.scrollHeight || rect?.height || 0),
      paddingBottom,
      theme: poster?.getAttribute('data-theme'),
      colorMode: poster?.getAttribute('data-color-mode'),
      dailyLayout: poster?.getAttribute('data-daily-layout'),
      rangeLayout: poster?.getAttribute('data-range-layout'),
      imgCount: imgs.length,
      brokenImages,
      loadedFonts,
      chillJinshuLoaded,
      svgTextOverflows,
      featureFlags,
    };
  }, scenario.testId);

  const captureResult = await page.evaluate(async () => {
    if (typeof window.__lmCaptureExportPreviewPng !== 'function') {
      throw new Error('__lmCaptureExportPreviewPng is missing');
    }
    return window.__lmCaptureExportPreviewPng();
  });

  const base64 = captureResult.dataUrl.replace(/^data:image\/png;base64,/, '');
  const pngBuffer = Buffer.from(base64, 'base64');
  const pngPath = path.join(PNG_DIR, `${scenario.name}.png`);
  fs.writeFileSync(pngPath, pngBuffer);
  const pngAnalysis = analyzePngBuffer(pngBuffer, domMeta.width, domMeta.paddingBottom);

  await context.close();

  const colorErrors = [...consoleErrors, ...pageErrors]
    .filter((msg) => /color\(|color-mix|tainted|SecurityError/i.test(msg));
  const missingFeatures = (scenario.expectFeatures || [])
    .filter((key) => !domMeta.featureFlags[key]);

  const brokenImageCheckOk = scenario.allowBrokenImages
    ? domMeta.brokenImages.length > 0
    : domMeta.brokenImages.length === 0;

  const expectedScale = pngAnalysis.scale || 2;
  const capturedCssHeight = pngAnalysis.height / Math.max(1, expectedScale);
  const heightShrinkOk = scenario.expectHeightShrink
    ? capturedCssHeight < domMeta.height - 40
    : true;
  const downsampleOk = scenario.expectDownsampleScale1
    ? pngAnalysis.width === 1080
    : pngAnalysis.width === 2160 || pngAnalysis.width === 1080;

  const ok =
    domMeta.width === 1080
    && domMeta.scrollWidth <= 1080
    && brokenImageCheckOk
    && domMeta.loadedFonts.length > 0
    && domMeta.chillJinshuLoaded
    && domMeta.svgTextOverflows.length === 0
    && missingFeatures.length === 0
    && pngAnalysis.validMagic
    && pngAnalysis.width > 0
    && pngAnalysis.height > 0
    && !pngAnalysis.isAllBlack
    && !pngAnalysis.isAllWhite
    && pngAnalysis.excessBlankTailCssPx <= MAX_EXCESS_BLANK_TAIL_CSS_PX
    && pngAnalysis.bottomContentRatio >= MIN_BOTTOM_CONTENT_RATIO
    && heightShrinkOk
    && downsampleOk
    && consoleErrors.length === 0
    && pageErrors.length === 0
    && colorErrors.length === 0;

  return {
    name: scenario.name,
    kind: scenario.kind,
    mode: scenario.mode,
    theme: scenario.theme,
    variant: scenario.variant || 'default',
    rangeNote: scenario.rangeNote,
    pngPath,
    bytes: pngBuffer.length,
    pngWidth: pngAnalysis.width,
    pngHeight: pngAnalysis.height,
    pngAnalysis,
    domMeta,
    missingFeatures,
    heightShrinkOk,
    downsampleOk,
    consoleErrors,
    pageErrors,
    colorErrors,
    ok,
  };
}

async function main() {
  fs.mkdirSync(PNG_DIR, { recursive: true });
  console.log(`[summary-export-v2] Anchor: ${ANCHOR_DATE} (${ANCHOR_WEEKDAY}) | Scenarios: ${SCENARIOS.length}`);
  const { child, getLogs } = startViteServer();
  let browser;
  try {
    await waitForServer(BASE_URL);
    const executablePath = resolveChromiumExecutable();
    browser = await chromium.launch({ headless: true, executablePath });

    const results = [];
    for (const scenario of SCENARIOS) {
      const res = await runScenario(browser, scenario);
      results.push(res);
      console.log(
        `[${res.ok ? 'PASS' : 'FAIL'}] ${res.name} dom=${res.domMeta.width}x${res.domMeta.height} scrollW=${res.domMeta.scrollWidth} png=${res.pngWidth}x${res.pngHeight} tail=${res.pngAnalysis.excessBlankTailCssPx}px ratio=${res.pngAnalysis.bottomContentRatio} svgOvf=${res.domMeta.svgTextOverflows.length} font=${res.domMeta.chillJinshuLoaded ? 'OK' : 'MISS'} errs=${res.consoleErrors.length + res.pageErrors.length}`,
      );
      if (!res.ok) {
        console.error('  Failure details:', JSON.stringify({
          scrollWidth: res.domMeta.scrollWidth,
          brokenImages: res.domMeta.brokenImages.length,
          chillJinshuLoaded: res.domMeta.chillJinshuLoaded,
          svgTextOverflows: res.domMeta.svgTextOverflows,
          missingFeatures: res.missingFeatures,
          excessBlankTailCssPx: res.pngAnalysis.excessBlankTailCssPx,
          bottomContentRatio: res.pngAnalysis.bottomContentRatio,
          heightShrinkOk: res.heightShrinkOk,
          downsampleOk: res.downsampleOk,
          consoleErrors: res.consoleErrors,
          pageErrors: res.pageErrors,
        }));
      }
    }

    const coveredThemeModes = Array.from(new Set(results.map((r) => `${r.theme}:${r.mode}`))).sort();
    const report = {
      anchorDate: ANCHOR_DATE,
      anchorWeekday: ANCHOR_WEEKDAY,
      rangeRationale: '锚定 2026-12-25（星期五），全覆盖 6 套主题 × 浅/深双态（12 组合）及 5 类 RC-15 补盲场景：餐食缩略图、嵌套富文本 Markdown 与 6 列宽表、破图重测高度无拖尾、dayStartHour=4 跨零点刻度、≥100h 与 >6 标签合并「其他」、奇数小时 1.5h 刻度、三态周习惯矩阵、12 天紧凑矩阵、单点与全零态、超长降采样 scale=1。',
      coveredThemeModeCount: coveredThemeModes.length,
      coveredThemeModes,
      passedCount: results.filter((r) => r.ok).length,
      totalCount: results.length,
      results,
    };
    fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2), 'utf8');

    const failed = results.filter((r) => !r.ok);
    if (failed.length > 0) {
      console.error(`Failed scenarios (${failed.length}/${results.length}): ${failed.map((f) => f.name).join(', ')}`);
      process.exitCode = 1;
    } else {
      console.log(`[summary-export-v2] ALL PASSED (${results.length}/${results.length}), theme×mode=${coveredThemeModes.length}/12`);
    }
  } catch (err) {
    console.error('QA script failed:', err, '\nVite logs:\n', getLogs().slice(-2000));
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    stopViteServer(child);
  }
}

main();

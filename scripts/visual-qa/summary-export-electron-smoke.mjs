// 总结图导出 Electron 打包/构建态隔离实机冒烟脚本（RC-10 / RC-15 / AI-06 / AI-08）
// 严格遵守 docs/ai/GUARDRAILS.md §2.9：固定锚定日期 ANCHOR_DATE = '2026-12-25'（星期五），
// 全程使用临时隔离 LM_USER_DATA_DIR / LM_JOURNAL_ROOT / APPDATA，并在结束前核对真实数据库 MD5 未发生任何变动。
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { _electron as electron } from 'playwright';

const ANCHOR_DATE = '2026-12-25';
const ANCHOR_WEEKDAY = '星期五';
const ANCHOR_ISO = '2026-12-25T10:00:00.000Z';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..', '..');
const OUT_DIR = path.join(REPO_ROOT, 'artifacts', 'visual-qa', 'summary-export-electron-smoke');
const HAS_EXTERNAL_USER_DATA_DIR = Boolean(process.env.LM_USER_DATA_DIR?.trim());
const HAS_EXTERNAL_JOURNAL_ROOT = Boolean(process.env.LM_JOURNAL_ROOT?.trim());
const USER_DATA_DIR = HAS_EXTERNAL_USER_DATA_DIR
  ? path.resolve(process.env.LM_USER_DATA_DIR.trim())
  : path.join(OUT_DIR, 'userdata');
const JOURNAL_ROOT = HAS_EXTERNAL_JOURNAL_ROOT
  ? path.resolve(process.env.LM_JOURNAL_ROOT.trim())
  : path.join(OUT_DIR, 'journals');
const APP_DATA_DIR = path.join(OUT_DIR, 'appdata');
const EXPORT_DIR = path.join(OUT_DIR, 'exports');
const REPORT_PATH = path.join(OUT_DIR, 'report.json');

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const MAX_THUMBNAIL_BYTES = 48 * 1024;
const VALID_THUMBNAIL_DATA_URL_RE = /^data:image\/(?:jpeg|png|webp);base64,([a-z0-9+/=\s]+)$/i;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const md5OfFileIfExists = (filePath) => {
  if (!fs.existsSync(filePath)) return null;
  return createHash('md5').update(fs.readFileSync(filePath)).digest('hex');
};

const sha256OfFile = (filePath) =>
  createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');

const resolveRealAppDataDir = () => {
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA?.trim();
    return appData ? path.join(appData, 'lifemanager') : null;
  }
  if (process.platform === 'darwin') {
    const home = os.homedir();
    return home ? path.join(home, 'Library', 'Application Support', 'lifemanager') : null;
  }
  const configHome = process.env.XDG_CONFIG_HOME?.trim() || (os.homedir() ? path.join(os.homedir(), '.config') : '');
  return configHome ? path.join(configHome, 'lifemanager') : null;
};

const snapshotRealAppDataHashes = () => {
  const realAppData = resolveRealAppDataDir();
  if (!realAppData) {
    return { dir: null, dbMd5: null, configMd5: null, skipped: true };
  }
  return {
    dir: realAppData,
    dbMd5: md5OfFileIfExists(path.join(realAppData, 'lifemanager.db')),
    configMd5: md5OfFileIfExists(path.join(realAppData, 'config.json')),
    skipped: false,
  };
};

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function createSolidGradientPng(width, height, baseRgb) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowOff = y * (width * 4 + 1);
    raw[rowOff] = 0;
    for (let x = 0; x < width; x += 1) {
      const p = rowOff + 1 + x * 4;
      raw[p] = Math.min(255, baseRgb[0] + Math.round((x / width) * 32));
      raw[p + 1] = Math.min(255, baseRgb[1] + Math.round((y / height) * 24));
      raw[p + 2] = baseRgb[2];
      raw[p + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    PNG_MAGIC,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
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

function inspectPngFile(filePath) {
  const buffer = fs.readFileSync(filePath);
  const validMagic = buffer.length >= 24 && buffer.subarray(0, 8).equals(PNG_MAGIC);
  if (!validMagic || buffer.toString('ascii', 12, 16) !== 'IHDR') {
    return {
      validMagic: false,
      width: 0,
      height: 0,
      bytes: buffer.length,
      isAllBlack: true,
      isAllWhite: false,
    };
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  const bitDepth = buffer[24];
  const colorType = buffer[25];
  const bpp = colorType === 6 ? 4 : colorType === 2 ? 3 : 0;

  let isAllBlack = false;
  let isAllWhite = false;
  if (bitDepth === 8 && bpp > 0) {
    const idatChunks = [];
    let offset = 8;
    while (offset + 12 <= buffer.length) {
      const chunkLen = buffer.readUInt32BE(offset);
      const chunkType = buffer.toString('ascii', offset + 4, offset + 8);
      const dataStart = offset + 8;
      const dataEnd = dataStart + chunkLen;
      if (dataEnd > buffer.length) break;
      if (chunkType === 'IDAT') idatChunks.push(buffer.subarray(dataStart, dataEnd));
      else if (chunkType === 'IEND') break;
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
    isAllBlack = !hasNonBlack;
    isAllWhite = !hasNonWhite;
  }

  return {
    validMagic: true,
    width,
    height,
    bytes: buffer.length,
    isAllBlack,
    isAllWhite,
    sha256: createHash('sha256').update(buffer).digest('hex'),
  };
}

function toCanonicalLifeManagerUrl(filePath) {
  const normalized = filePath.replace(/\\/g, '/');
  const driveMatch = /^([a-zA-Z]):\/?(.*)$/.exec(normalized);
  if (driveMatch) {
    const drive = driveMatch[1].toUpperCase();
    const rest = driveMatch[2]
      .replace(/^\/+/, '')
      .split('/')
      .filter(Boolean)
      .map((seg) => encodeURIComponent(seg))
      .join('/');
    return `lifemanager-file://${drive}/${rest}`;
  }
  const rest = normalized
    .replace(/^\/+/, '')
    .split('/')
    .filter(Boolean)
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `lifemanager-file:///${rest}`;
}

function rawHttpJsonRequest({ port, method = 'GET', reqPath = '/v1/status', headers = {}, body = undefined }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, method, path: reqPath, headers },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try {
            json = JSON.parse(text);
          } catch {
            // non-JSON response
          }
          resolve({ status: res.statusCode ?? 0, headers: res.headers, text, json });
        });
      },
    );
    req.on('error', reject);
    if (body !== undefined) {
      req.write(typeof body === 'string' ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function waitForBridgeDiscovery(discoveryPath, timeoutMs = 25_000) {
  const deadline = performance.now() + timeoutMs;
  while (performance.now() < deadline) {
    if (fs.existsSync(discoveryPath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(discoveryPath, 'utf8'));
        if (parsed && typeof parsed.port === 'number' && typeof parsed.token === 'string') {
          return parsed;
        }
      } catch {
        // file still being written
      }
    }
    await sleep(200);
  }
  throw new Error(`等待外部桥接发现文件超时：${discoveryPath}`);
}

async function main() {
  const distIndexPath = path.join(REPO_ROOT, 'dist', 'index.html');
  const distMainPath = path.join(REPO_ROOT, 'dist-electron', 'main.js');
  if (!fs.existsSync(distIndexPath) || !fs.existsSync(distMainPath)) {
    throw new Error(
      `缺少 Electron 构建产物（dist/index.html 或 dist-electron/main.js），请先执行 npm run build 或 npx vite build`,
    );
  }

  const realAppDataBefore = snapshotRealAppDataHashes();

  await fsp.rm(OUT_DIR, { recursive: true, force: true });
  await fsp.mkdir(path.join(USER_DATA_DIR, 'media'), { recursive: true });
  await fsp.mkdir(JOURNAL_ROOT, { recursive: true });
  await fsp.mkdir(path.join(APP_DATA_DIR, 'lifemanager'), { recursive: true });
  await fsp.mkdir(EXPORT_DIR, { recursive: true });

  const localOnlyProbeHits = [];
  const localOnlyProbeServer = http.createServer((req, res) => {
    localOnlyProbeHits.push(req.url || '/');
    res.writeHead(204);
    res.end();
  });
  await new Promise((resolve) => localOnlyProbeServer.listen(0, '127.0.0.1', resolve));
  const localOnlyProbePort = localOnlyProbeServer.address().port;

  const smokeMealPath = path.join(USER_DATA_DIR, 'media', 'smoke-meal.png');
  const smokeJournalPath = path.join(USER_DATA_DIR, 'media', 'smoke-journal.png');
  await fsp.writeFile(smokeMealPath, createSolidGradientPng(96, 64, [214, 152, 92]));
  await fsp.writeFile(smokeJournalPath, createSolidGradientPng(128, 80, [74, 146, 108]));

  const report = {
    anchorDate: ANCHOR_DATE,
    anchorWeekday: ANCHOR_WEEKDAY,
    rangeRationale: '锚定单日 2026-12-25（星期五），在隔离 LM_USER_DATA_DIR 下实测打包态 file:// + lifemanager-file:// CORS 与 summary-export=1 隐藏窗两次连续 PNG 导出与递增防覆盖。',
    isolatedPaths: {
      userDataDir: USER_DATA_DIR,
      journalRoot: JOURNAL_ROOT,
      exportDir: EXPORT_DIR,
    },
    checks: [],
    corsChecks: {},
    exports: [],
    consoleErrors: [],
    pageErrors: [],
    realAppDataProtected: false,
  };

  const recordCheck = (name, passed, detail = '') => {
    report.checks.push({ name, passed: Boolean(passed), detail: String(detail) });
    console.log(`[summary-export-electron-smoke] ${passed ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
  };

  console.log(`[summary-export-electron-smoke] Anchor: ${ANCHOR_DATE} (${ANCHOR_WEEKDAY}) | Isolated userData: ${USER_DATA_DIR}`);

  const childEnv = { ...process.env };
  delete childEnv.ELECTRON_RUN_AS_NODE;
  delete childEnv.VITE_DEV_SERVER_URL;
  childEnv.LM_USER_DATA_DIR = USER_DATA_DIR;
  childEnv.LM_JOURNAL_ROOT = JOURNAL_ROOT;
  childEnv.APPDATA = APP_DATA_DIR;
  childEnv.NODE_ENV = 'production';
  childEnv.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true';

  let app;
  try {
    app = await electron.launch({
      args: [REPO_ROOT],
      env: childEnv,
      timeout: 60_000,
    });

    const page = await app.firstWindow();
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        report.consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      report.pageErrors.push(String(err));
    });

    await page.getByTestId('home-summary-page').waitFor({ state: 'visible', timeout: 60_000 });
    const mainUrl = page.url();
    recordCheck(
      '主窗口以打包产物 file:// 加载 dist/index.html',
      mainUrl.startsWith('file://') && /dist\/index\.html/i.test(mainUrl.replace(/\\/g, '/')),
      mainUrl,
    );

    // 1. 验证打包态 lifemanager-file:// 协议 CORS（Origin: file:// 精确头、拒绝第三方非法 Origin，以及真实 file:// 渲染窗 CORS fetch）
    const smokeMealUrl = toCanonicalLifeManagerUrl(smokeMealPath);
    const protocolCors = await app.evaluate(async ({ session }, targetUrl) => {
      const probe = async (origin) => {
        const res = await session.defaultSession.fetch(targetUrl, {
          headers: origin ? { Origin: origin } : {},
        });
        const buf = Buffer.from(await res.arrayBuffer());
        return {
          status: res.status,
          acao: res.headers.get('access-control-allow-origin'),
          vary: res.headers.get('vary'),
          contentType: res.headers.get('content-type'),
          bytes: buf.length,
        };
      };
      return {
        fileOrigin: await probe('file://'),
        evilOrigin: await probe('https://evil.example'),
      };
    }, smokeMealUrl);

    const rendererCorsFetch = await page.evaluate(async (imgUrl) => {
      try {
        const res = await fetch(imgUrl, { mode: 'cors' });
        const buf = await res.arrayBuffer();
        return {
          ok: res.ok,
          status: res.status,
          type: res.type,
          windowOrigin: window.origin,
          bytes: buf.byteLength,
        };
      } catch (err) {
        return { ok: false, windowOrigin: window.origin, error: String(err) };
      }
    }, smokeMealUrl);

    report.corsChecks = { ...protocolCors, rendererCorsFetch };
    recordCheck(
      '打包态 lifemanager-file:// 响应 Origin: file:// 返回 Access-Control-Allow-Origin: file:// 与 Vary: Origin',
      protocolCors.fileOrigin.status === 200
        && protocolCors.fileOrigin.acao === 'file://'
        && protocolCors.fileOrigin.vary === 'Origin'
        && protocolCors.fileOrigin.bytes > 0,
      JSON.stringify(protocolCors.fileOrigin),
    );
    recordCheck(
      '真实 file:// 渲染窗发起 CORS fetch(lifemanager-file://) 通过 Chromium 同源/CORS 校验',
      rendererCorsFetch.ok === true
        && rendererCorsFetch.status === 200
        && rendererCorsFetch.bytes > 0,
      JSON.stringify(rendererCorsFetch),
    );
    recordCheck(
      '打包态 lifemanager-file:// 拒绝第三方非法 Origin 返回 ACAO 头',
      protocolCors.evilOrigin.acao === null,
      JSON.stringify(protocolCors.evilOrigin),
    );

    // 验证 file:// 渲染进程内跨协议 <img crossOrigin="anonymous"> 绘制到 canvas 不被污染
    const canvasReadback = await page.evaluate(async (imgUrl) => {
      try {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        await new Promise((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error('Image load failed'));
          img.src = imgUrl;
        });
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const dataUrl = canvas.toDataURL('image/png');
        return { ok: true, width: img.naturalWidth, height: img.naturalHeight, dataUrlLen: dataUrl.length };
      } catch (err) {
        return { ok: false, error: String(err) };
      }
    }, smokeMealUrl);
    recordCheck(
      'file:// 渲染窗加载 lifemanager-file:// 本地图片绘制 canvas 零污染',
      canvasReadback.ok === true && canvasReadback.width === 96 && canvasReadback.height === 64,
      JSON.stringify(canvasReadback),
    );

    // 2. 注入锚定日期 2026-12-25 业务数据与本地餐食/日记图片，并设置受管导出目录
    await page.evaluate(async ({ anchorDate, anchorIso, exportDir, mealImgPath, journalImgPath }) => {
      const db = await window.electronAPI.dbRead();
      await window.electronAPI.dbUpdate('settings', {
        ...db.settings,
        general: { ...db.settings.general, exportPath: exportDir },
      });
      await window.electronAPI.dbUpdate('tasks', [
        {
          id: 'smoke-task-1',
          title: '核对打包态总结图本地图片加载',
          status: 'completed',
          isDailyPlan: true,
          planDate: anchorDate,
          startDate: anchorDate,
          timeSpent: 45,
          createdAt: anchorIso,
          updatedAt: anchorIso,
        },
        {
          id: 'smoke-task-2',
          title: '验证二次导出递增不覆盖旧图',
          status: 'todo',
          isDailyPlan: true,
          planDate: anchorDate,
          startDate: anchorDate,
          timeSpent: 0,
          createdAt: anchorIso,
          updatedAt: anchorIso,
        },
      ]);
      await window.electronAPI.dbUpdate('focusLogs', [
        {
          id: 'smoke-focus-1',
          taskId: 'smoke-task-1',
          date: anchorDate,
          startTime: '09:30',
          endTime: '10:15',
          duration: 45,
          tag: '打包验证',
          createdAt: anchorIso,
          updatedAt: anchorIso,
        },
      ]);
      await window.electronAPI.dbUpdate('sleepRecords', [
        {
          id: 'smoke-sleep-1',
          date: anchorDate,
          bedTime: '23:15',
          wakeTime: '07:00',
          duration: 465,
          quality: 4,
          tags: ['reading'],
          createdAt: anchorIso,
          updatedAt: anchorIso,
        },
      ]);
      await window.electronAPI.dbUpdate('dietRecords', [
        {
          id: 'smoke-diet-1',
          date: anchorDate,
          time: '12:15',
          type: 'lunch',
          name: '番茄牛腩饭（本地图片冒烟）',
          tags: ['homemade'],
          cost: 22,
          image: mealImgPath,
          createdAt: anchorIso,
          updatedAt: anchorIso,
        },
      ]);
      await window.electronAPI.dbUpdate('waterRecords', [
        {
          id: 'smoke-water-1',
          date: anchorDate,
          amount: 1600,
          goal: 2000,
          goalUpdatedAt: anchorIso,
          intakes: [
            { intakeId: 'smoke-w-1', time: '10:00', amount: 800, createdAt: anchorIso, updatedAt: anchorIso },
            { intakeId: 'smoke-w-2', time: '15:00', amount: 800, createdAt: anchorIso, updatedAt: anchorIso },
          ],
          createdAt: anchorIso,
          updatedAt: anchorIso,
        },
      ]);
      await window.electronAPI.dbUpdate('journals', {
        ...(db.journals || {}),
        [anchorDate]: {
          date: anchorDate,
          lifeLog: [
            '### 打包态真实导出冒烟日记',
            '',
            '> 嵌套验证：验证 `summary-export=1` 独立隐藏窗加载 `lifemanager-file://` 本地图片并完整落盘 PNG。',
            '',
            `![本地测试配图](${journalImgPath} "隔离目录本地 PNG 图片")`,
          ].join('\n'),
          createdAt: anchorIso,
          updatedAt: anchorIso,
        },
      });
    }, {
      anchorDate: ANCHOR_DATE,
      anchorIso: ANCHOR_ISO,
      exportDir: EXPORT_DIR,
      mealImgPath: smokeMealPath,
      journalImgPath: smokeJournalPath,
    });

    // 3. 等待外部桥接发现文件，先验默认拒绝 allowExport，再开启 allowExport=true 执行两次真实导出
    const discovery = await waitForBridgeDiscovery(path.join(USER_DATA_DIR, 'bridge-discovery.json'));
    const authHeaders = {
      Authorization: `Bearer ${discovery.token}`,
      'Content-Type': 'application/json',
    };

    // 确认默认 allowExport=false 被拒绝（403）
    const deniedBeforeAllow = await rawHttpJsonRequest({
      port: discovery.port,
      method: 'POST',
      reqPath: '/v1/tools/call',
      headers: authHeaders,
      body: {
        toolName: 'summary.export_image',
        args: { template: 'daily', date: ANCHOR_DATE },
        context: { clientId: 'codex', scope: 'read' },
      },
    });
    recordCheck(
      '外部客户端默认关闭 allowExport 时拒绝调用 summary.export_image',
      deniedBeforeAllow.status === 403,
      `status=${deniedBeforeAllow.status} code=${deniedBeforeAllow.json?.errorCode}`,
    );

    // 验证只读工具 summary.get_export_payload 同口径返回
    const payloadResp = await rawHttpJsonRequest({
      port: discovery.port,
      method: 'POST',
      reqPath: '/v1/tools/call',
      headers: authHeaders,
      body: {
        toolName: 'summary.get_export_payload',
        args: { template: 'daily', date: ANCHOR_DATE },
        context: { clientId: 'codex', scope: 'read' },
      },
    });
    recordCheck(
      'summary.get_export_payload 返回锚定日完整同口径载荷',
      payloadResp.status === 200
        && payloadResp.json?.ok === true
        && payloadResp.json?.outcome?.kind === 'ok'
        && payloadResp.json?.outcome?.data?.window?.startDate === ANCHOR_DATE,
      `status=${payloadResp.status} startDate=${payloadResp.json?.outcome?.data?.window?.startDate}`,
    );

    // 在主窗口开启 codex 的独立导图权限 allowExport=true
    await page.evaluate(async () => {
      await window.electronAPI.externalAgentUpdateClientPolicy('codex', {
        enabled: true,
        scope: 'read',
        allowExport: true,
      });
    });

    // 4. 挂接隔离导图分区响应头与错误观测，然后首次触发 summary-export=1 独立隐藏窗导出 PNG 落盘
    await app.evaluate(({ session }) => {
      const targetSession = session.fromPartition('summary-export-sandbox');
      globalThis.__summaryExportCspSeen = [];
      globalThis.__summaryExportErrorsSeen = [];
      globalThis.__summaryExportSmbCompleted = [];
      targetSession.webRequest.onCompleted({ urls: ['*://*/*', 'file://*/*'] }, (details) => {
        if (/^file:\/\/evil\.example/i.test(details.url || '')) {
          globalThis.__summaryExportSmbCompleted.push({
            url: details.url,
            resourceType: details.resourceType,
            statusCode: details.statusCode,
          });
        }
        if (details.resourceType !== 'mainFrame') return;
        const headers = details.responseHeaders || {};
        const cspEntry = Object.entries(headers).find(([k]) => k.toLowerCase() === 'content-security-policy');
        globalThis.__summaryExportCspSeen.push({
          url: details.url,
          csp: cspEntry ? (Array.isArray(cspEntry[1]) ? cspEntry[1].join('; ') : String(cspEntry[1])) : null,
        });
      });
      targetSession.webRequest.onErrorOccurred({ urls: ['*://*/*', 'file://*/*'] }, (details) => {
        globalThis.__summaryExportErrorsSeen.push({
          url: details.url,
          error: details.error,
          resourceType: details.resourceType,
        });
      });
    });

    const exportResp1 = await rawHttpJsonRequest({
      port: discovery.port,
      method: 'POST',
      reqPath: '/v1/tools/call',
      headers: authHeaders,
      body: {
        toolName: 'summary.export_image',
        args: { template: 'daily', date: ANCHOR_DATE, theme: 'emerald', colorMode: 'light' },
        context: { clientId: 'codex', scope: 'read' },
      },
    });

    const outcome1 = exportResp1.json?.outcome;
    const artifact1 = outcome1?.exportArtifact;
    const filePath1 = artifact1?.filePath || outcome1?.data?.resolvedOutputPath;
    const file1Exists = Boolean(filePath1 && fs.existsSync(filePath1));
    const png1Info = file1Exists ? inspectPngFile(filePath1) : null;
    const thumb1Match = typeof artifact1?.thumbnailDataUrl === 'string'
      ? VALID_THUMBNAIL_DATA_URL_RE.exec(artifact1.thumbnailDataUrl)
      : null;
    const thumb1Valid = Boolean(
      thumb1Match
      && artifact1.thumbnailDataUrl.length <= MAX_THUMBNAIL_BYTES
      && Buffer.from(thumb1Match[1], 'base64').byteLength > 200,
    );

    report.exports.push({
      attempt: 1,
      httpStatus: exportResp1.status,
      ok: exportResp1.json?.ok,
      degraded: outcome1?.data?.degraded,
      filePath: filePath1,
      fileExists: file1Exists,
      pngInfo: png1Info,
      thumbnailBytes: thumb1Match ? Buffer.from(thumb1Match[1], 'base64').byteLength : 0,
      thumbnailLength: artifact1?.thumbnailDataUrl?.length ?? 0,
    });

    recordCheck(
      'summary-export=1 首次导图真实落盘成功且未降级',
      exportResp1.status === 200
        && exportResp1.json?.ok === true
        && outcome1?.kind === 'ok'
        && outcome1?.data?.degraded === false
        && file1Exists,
      `status=${exportResp1.status} file=${filePath1 ? path.basename(filePath1) : 'missing'}`,
    );
    recordCheck(
      '首次导出 PNG 魔数有效、非全黑非全白、宽度为 1080 或 2160',
      Boolean(
        png1Info
        && png1Info.validMagic
        && !png1Info.isAllBlack
        && !png1Info.isAllWhite
        && (png1Info.width === 1080 || png1Info.width === 2160)
        && png1Info.height > 400,
      ),
      png1Info ? `${png1Info.width}x${png1Info.height} bytes=${png1Info.bytes}` : 'no-png',
    );
    recordCheck(
      '首次导出缩略图 Data URL 有效且 ≤ 48 KiB',
      thumb1Valid,
      `len=${artifact1?.thumbnailDataUrl?.length ?? 0}`,
    );

    const file1ShaBeforeSecond = file1Exists ? sha256OfFile(filePath1) : null;

    // 5. 第二次同参数导出：验证递增 (2) 命名且不覆盖第一次落盘文件
    const exportResp2 = await rawHttpJsonRequest({
      port: discovery.port,
      method: 'POST',
      reqPath: '/v1/tools/call',
      headers: authHeaders,
      body: {
        toolName: 'summary.export_image',
        args: { template: 'daily', date: ANCHOR_DATE, theme: 'emerald', colorMode: 'light' },
        context: { clientId: 'codex', scope: 'read' },
      },
    });

    const outcome2 = exportResp2.json?.outcome;
    const artifact2 = outcome2?.exportArtifact;
    const filePath2 = artifact2?.filePath || outcome2?.data?.resolvedOutputPath;
    const file2Exists = Boolean(filePath2 && fs.existsSync(filePath2));
    const png2Info = file2Exists ? inspectPngFile(filePath2) : null;
    const file1ShaAfterSecond = file1Exists && fs.existsSync(filePath1) ? sha256OfFile(filePath1) : null;

    report.exports.push({
      attempt: 2,
      httpStatus: exportResp2.status,
      ok: exportResp2.json?.ok,
      degraded: outcome2?.data?.degraded,
      filePath: filePath2,
      fileExists: file2Exists,
      pngInfo: png2Info,
    });

    recordCheck(
      '二次同参数导出自动递增 (2) 落盘且完全不覆盖首次 PNG',
      exportResp2.status === 200
        && exportResp2.json?.ok === true
        && outcome2?.kind === 'ok'
        && file2Exists
        && Boolean(filePath1 && filePath2 && filePath2 !== filePath1)
        && /\(2\)\.png$/i.test(path.basename(filePath2 || ''))
        && file1ShaBeforeSecond !== null
        && file1ShaAfterSecond === file1ShaBeforeSecond
        && Boolean(png2Info && png2Info.validMagic && !png2Info.isAllBlack && !png2Info.isAllWhite && (png2Info.width === 1080 || png2Info.width === 2160)),
      `file1=${filePath1 ? path.basename(filePath1) : 'none'} file2=${filePath2 ? path.basename(filePath2) : 'none'}`,
    );

    const cspObservations = await app.evaluate(() => globalThis.__summaryExportCspSeen || []);
    const cspMatched = cspObservations.some(
      (item) => typeof item.csp === 'string' && /connect-src\s+'none'/i.test(item.csp),
    );
    report.cspChecks = cspObservations;
    recordCheck(
      '隔离导出分区响应头生效 Content-Security-Policy 且生产态含 connect-src none',
      cspMatched,
      JSON.stringify(cspObservations),
    );

    // 6. 实测 localOnly=true 下外链图片（含跨行 <img>）与 SMB file://host 被三道防线阻断
    await page.evaluate(async ({ anchorDate, anchorIso, probePort, journalImgPath }) => {
      const db = await window.electronAPI.dbRead();
      await window.electronAPI.dbUpdate('journals', {
        ...(db.journals || {}),
        [anchorDate]: {
          date: anchorDate,
          lifeLog: [
            '### localOnly 外链与 SMB 阻断冒烟',
            '',
            `![远程探测](http://127.0.0.1:${probePort}/leak-md.png)`,
            `<img\n  src="http://127.0.0.1:${probePort}/leak-img.png"\n  alt="multiline"\n>`,
            '![SMB探测](file://evil.example/share/leak.png)',
            `![本地保留](${journalImgPath})`,
          ].join('\n'),
          createdAt: anchorIso,
          updatedAt: anchorIso,
        },
      });
    }, {
      anchorDate: ANCHOR_DATE,
      anchorIso: ANCHOR_ISO,
      probePort: localOnlyProbePort,
      journalImgPath: smokeJournalPath,
    });

    // 验证 localOnly=true（由 settings.ai.outboundPolicy = 'local-only' 驱动）：导出成功且阻断外链图片与 SMB file://host
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(`
      (async () => {
        const db = await window.electronAPI.dbRead();
        const prevSettings = db.settings || {};
        await window.electronAPI.dbUpdate('settings', {
          ...prevSettings,
          ai: { ...(prevSettings.ai || {}), outboundPolicy: 'local-only' },
        });
      })()
    `));

    const localOnlyResp = await rawHttpJsonRequest({
      port: discovery.port,
      method: 'POST',
      reqPath: '/v1/tools/call',
      headers: authHeaders,
      body: {
        toolName: 'summary.export_image',
        args: { template: 'daily', date: ANCHOR_DATE, theme: 'emerald', colorMode: 'light' },
        context: { clientId: 'codex', scope: 'read' },
      },
    });
    const localOnlyOutcome = localOnlyResp.json?.outcome;
    const localOnlyErrors = await app.evaluate(() => globalThis.__summaryExportErrorsSeen || []);
    const smbCompleted = await app.evaluate(() => globalThis.__summaryExportSmbCompleted || []);
    const smbErrors = localOnlyErrors.filter((item) => /^file:\/\/evil\.example/i.test(item.url || ''));
    const smbErrorsAllBlocked = smbErrors.every(
      (item) => /ERR_BLOCKED_BY_CLIENT|ERR_ABORTED/i.test(String(item.error || '')),
    );
    report.localOnlyChecks = {
      degraded: localOnlyOutcome?.data?.degraded,
      probeHits: [...localOnlyProbeHits],
      smbCompleted,
      smbErrors,
    };
    recordCheck(
      'localOnly=true 导出成功且未降级（探测服务端零命中，无未阻断 SMB file://host 请求）',
      localOnlyResp.status === 200
        && localOnlyResp.json?.ok === true
        && localOnlyOutcome?.kind === 'ok'
        && localOnlyOutcome?.data?.degraded === false
        && localOnlyProbeHits.length === 0
        && smbCompleted.length === 0
        && smbErrorsAllBlocked,
      `status=${localOnlyResp.status} degraded=${localOnlyOutcome?.data?.degraded} probeHits=${localOnlyProbeHits.length} (${localOnlyProbeHits.join(',')}) smbCompleted=${smbCompleted.length} smbErrors=${JSON.stringify(smbErrors)}`,
    );

    // 确认隐藏导图窗口已彻底清理，无残留窗口泄漏
    await sleep(300);
    const remainingWindowCount = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length);
    recordCheck(
      '导出结束后 summary-export=1 隐藏窗已销毁无泄漏',
      remainingWindowCount === 1,
      `remainingWindows=${remainingWindowCount}`,
    );
  } finally {
    if (app) {
      await app.close();
    }
    await new Promise((resolve) => localOnlyProbeServer.close(resolve));
  }

  // 核对真实用户数据库零变动（目录不可解析时禁止假通过）
  const realAppDataAfter = snapshotRealAppDataHashes();
  const realAppDataAvailable =
    !realAppDataBefore.skipped && !realAppDataAfter.skipped && Boolean(realAppDataBefore.dir && realAppDataAfter.dir);
  const realAppDataProtected =
    realAppDataAvailable
    && realAppDataBefore.dbMd5 === realAppDataAfter.dbMd5
    && realAppDataBefore.configMd5 === realAppDataAfter.configMd5;
  report.realAppDataProtected = realAppDataAvailable ? realAppDataProtected : 'skipped';
  recordCheck(
    '隔离目录运行未触碰本机真实 lifemanager 数据库',
    realAppDataProtected,
    realAppDataAvailable
      ? `dir=${realAppDataAfter.dir} dbMd5=${realAppDataAfter.dbMd5 ?? 'absent'}`
      : 'skipped: 未能解析真实数据目录（例如 APPDATA 缺失），拒绝假通过',
  );

  recordCheck(
    '运行期零渲染控制台错误与未捕获页面错误',
    report.consoleErrors.length === 0 && report.pageErrors.length === 0,
    `consoleErrors=${report.consoleErrors.length} pageErrors=${report.pageErrors.length}`,
  );

  report.passedCount = report.checks.filter((c) => c.passed).length;
  report.totalCount = report.checks.length;
  await fsp.writeFile(REPORT_PATH, JSON.stringify(report, null, 2), 'utf8');

  const failed = report.checks.filter((c) => !c.passed);
  if (failed.length > 0) {
    console.error(`[summary-export-electron-smoke] FAILED (${failed.length}/${report.checks.length}): ${failed.map((f) => f.name).join('; ')}`);
    process.exitCode = 1;
  } else {
    console.log(`[summary-export-electron-smoke] ALL PASSED (${report.passedCount}/${report.totalCount}) -> ${REPORT_PATH}`);
  }
}

main().catch((err) => {
  console.error('[summary-export-electron-smoke] Fatal error:', err);
  process.exitCode = 1;
});

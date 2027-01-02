import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import * as electron from 'electron';
import type {
  BrowserWindow as ElectronBrowserWindow,
  BrowserWindowConstructorOptions,
  WebContents as ElectronWebContents,
} from 'electron';
import type { DBData, ResolvedThemeMode } from '../../src/types';
import type { AgentExportArtifact } from '../../src/types/aiAgent';
import {
  APP_BRAND_NAME,
  buildDailySummaryExportFileName,
  buildWeeklyReviewExportFileName,
} from '../../src/shared/brand';
import {
  buildSummaryExportPayload,
  collectLocalMediaPaths,
  extractLocalMediaPathsFromMarkdown,
  normalizeLocalMediaPathPure,
  type SummaryExportPayload,
  type SummaryExportTemplate,
  type SummaryExportWindowResult,
} from '../../src/shared/summaryAggregation';
import {
  getExportPalette,
  VALID_EXPORT_THEMES,
} from '../../src/components/summary-export/exportThemeTokens';
import { resolveStartupAppearance } from '../../src/shared/startupTheme';
import {
  assertSummaryExportWindowSender,
  isSummaryExportWindowSender,
  registerAuxiliaryWindowSender,
  unregisterAuxiliaryWindowSender,
  type IpcEventLike,
} from '../ipcSenderGuard';
import { authorizeMediaFilesForSessionAsync } from '../mediaAccess';
import { saveImageToDefaultPath, validateExportDirectory } from '../saveImage';
import { attachWindowNavigationGuards } from '../windowNavigationGuard';
import type { ExportArtifactRegistry } from './exportArtifactRegistry';

export type ThemeMode = ResolvedThemeMode;

export interface SummaryExportRequest {
  template: SummaryExportTemplate;
  date?: string;
  startDate?: string;
  endDate?: string;
  theme?: ThemeMode;
  colorMode?: 'light' | 'dark';
  fileNamePrefix?: string;
  /** 由调用方按规则解析出的受管输出目录（仅限已验 exportPath 或 Documents/青竹/Exports），绝不接受任意用户输入路径。 */
  outputDir: string;
  /** 当 outboundPolicy === 'local-only' 时为 true：阻断远程图请求并剥离 Markdown 远程图。 */
  localOnly?: boolean;
  /** 外部无头调用可开启降级，当图形合成器不可用时返回同口径 JSON/SVG 而不是报错中断。 */
  allowHeadlessDegrade?: boolean;
  /** 触发来源，用于审计与超时分级。 */
  caller: 'internal-ai' | 'external-bridge';
  signal?: AbortSignal;
}

export interface SummaryExportSuccessResult {
  ok: true;
  degraded: false;
  artifact: AgentExportArtifact;
  sha256: string;
  resolvedOutputPath: string;
  fileName: string;
  width: number;
  height: number;
  byteSize: number;
  window: SummaryExportWindowResult;
}

export interface SummaryExportDegradedResult {
  ok: true;
  degraded: true;
  degradedReason: string;
  payload: SummaryExportPayload;
  fallbackSvg?: string;
  window: SummaryExportWindowResult;
}

export type SummaryExportErrorCode =
  | 'WINDOW_RESTRICTED'
  | 'INVALID_EXPORT_DIR'
  | 'EXPORT_TOO_LARGE'
  | 'EXPORT_TIMEOUT'
  | 'RENDERER_CRASHED'
  | 'ABORTED'
  | 'SAVE_FAILED';

export interface SummaryExportFailureResult {
  ok: false;
  errorCode: SummaryExportErrorCode;
  errorMessage: string;
  window?: SummaryExportWindowResult;
}

export type SummaryExportResult =
  | SummaryExportSuccessResult
  | SummaryExportDegradedResult
  | SummaryExportFailureResult;

export interface SummaryExportService {
  exportSummaryImage: (request: SummaryExportRequest) => Promise<SummaryExportResult>;
  hasActiveJob: () => boolean;
  cleanupAll: () => void;
}

export interface SummaryExportRenderJobPayload {
  jobId: string;
  template: SummaryExportTemplate;
  payload: SummaryExportPayload;
  theme: ThemeMode;
  colorMode: 'light' | 'dark';
  localOnly: boolean;
}

export interface RendererExportSubmission {
  jobId: string;
  dataUrl: string;
  width: number;
  height: number;
  thumbnailDataUrl?: string;
}

export interface RendererExportErrorSubmission {
  jobId: string;
  errorCode: string;
  errorMessage: string;
}

export interface PngValidationResult {
  ok: boolean;
  width: number;
  height: number;
  reason?: string;
}

export interface CreateSummaryExportServiceDeps {
  getDBData: () => DBData;
  getUserDataDir: () => string;
  getResolvedThemeAndColorMode?: () => { theme: ThemeMode; colorMode: 'light' | 'dark' };
  artifactRegistry: ExportArtifactRegistry;
  preloadPath?: string;
  indexHtmlPath?: string;
  loadTimeoutMs?: number;
  renderTimeoutMs?: number;
  createBrowserWindow?: (options: BrowserWindowConstructorOptions) => ElectronBrowserWindow;
  loadExportWindow?: (
    win: ElectronBrowserWindow,
    query: { 'summary-export': '1'; jobId: string },
  ) => Promise<void>;
  authorizeMediaPaths?: (
    paths: readonly string[],
    options: { userDataDir: string; allowSvg: false },
  ) => Promise<string[]>;
  createThumbnailDataUrl?: (pngBuffer: Buffer, fallbackFromRenderer?: string) => string;
  validateRenderedPng?: (pngBuffer: Buffer) => PngValidationResult;
  saveImage?: typeof saveImageToDefaultPath;
  validateDir?: typeof validateExportDirectory;
  ipcMain?: Pick<typeof electron.ipcMain, 'handle' | 'removeHandler' | 'on' | 'removeListener'>;
  installLocalOnlyRequestBlocker?: (
    win: ElectronBrowserWindow,
    allowedDevOrigin: string | null,
  ) => () => void;
  registerProtocolForSession?: (targetSession: electron.Session) => void;
  onAllJobsDrained?: () => void;
  now?: () => Date;
}

export const SUMMARY_EXPORT_GET_JOB_CHANNEL = 'summary-export:get-job-payload';
export const SUMMARY_EXPORT_RESULT_CHANNEL = 'summary-export:result';
export const SUMMARY_EXPORT_ERROR_CHANNEL = 'summary-export:error';

const DEFAULT_LOAD_TIMEOUT_MS = 15_000;
const DEFAULT_RENDER_TIMEOUT_MS = 35_000;
const MAX_THUMBNAIL_WIDTH = 320;
const MAX_THUMBNAIL_CROP_HEIGHT = 640;
const MAX_THUMBNAIL_BYTES = 48 * 1024;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_DATA_URL_PREFIX = /^data:image\/png;base64,/i;

const TEMPLATE_LABELS: Readonly<Record<SummaryExportTemplate, string>> = {
  daily: '每日总结',
  weekly: '每周总结',
  monthly: '每月总结',
  range: '自定义区间总结',
};

const activeSummaryExportWindows = new Set<ElectronBrowserWindow>();

/**
 * 仅在主进程不可逆退出阶段调用，强制销毁全部活跃的总结导出隐藏窗。
 */
export const cleanupAllExportWindows = (): void => {
  for (const win of Array.from(activeSummaryExportWindows)) {
    try {
      const contents = win.webContents;
      if (contents) {
        unregisterAuxiliaryWindowSender(contents);
      }
      if (!win.isDestroyed?.()) {
        win.destroy?.();
      }
    } catch {
      // Ignore teardown failures during app shutdown.
    }
  }
  activeSummaryExportWindows.clear();
};

const decodeHtmlEntitiesForUrlCheck = (raw: string): string => {
  const named: Readonly<Record<string, string>> = {
    colon: ':',
    sol: '/',
    bsol: '\\',
    tab: '\t',
    newline: '\n',
    amp: '&',
  };
  let out = raw;
  for (let pass = 0; pass < 2; pass += 1) {
    const next = out.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);?/gi, (match, body: string) => {
      const lower = body.toLowerCase();
      if (lower.startsWith('#x')) {
        const codePoint = Number.parseInt(lower.slice(2), 16);
        return Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : match;
      }
      if (lower.startsWith('#')) {
        const codePoint = Number.parseInt(lower.slice(1), 10);
        return Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : match;
      }
      return Object.prototype.hasOwnProperty.call(named, lower) ? named[lower]! : match;
    });
    if (next === out) break;
    out = next;
  }
  return out;
};

const normalizeUrlForProtocolCheck = (value: string): string => {
  const decoded = decodeHtmlEntitiesForUrlCheck(value);
  let stripped = '';
  for (let i = 0; i < decoded.length; i += 1) {
    const code = decoded.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) continue;
    stripped += decoded[i]!;
  }
  return stripped;
};

const isRemoteHttpUrl = (value: string): boolean =>
  /^(?:https?:[\\/]{2}|[\\/]{2})/i.test(normalizeUrlForProtocolCheck(value));

const isRemoteFileHostUrl = (value: string): boolean => {
  const normalized = normalizeUrlForProtocolCheck(value);
  if (!/^file:[\\/]{2}/i.test(normalized)) {
    return false;
  }
  try {
    const parsed = new URL(normalized);
    if (parsed.protocol.toLowerCase() !== 'file:') {
      return false;
    }
    return Boolean(parsed.hostname);
  } catch {
    return true;
  }
};

const isBlockedRemoteImageUrl = (value: string): boolean =>
  isRemoteHttpUrl(value) || isRemoteFileHostUrl(value);

const MARKDOWN_REF_DEF_RE = /^(\s{0,3}\[([^\]]+)\]:[ \t]*)(?:<([^>\n]+)>|(\S+))(.*)$/;
const MARKDOWN_REF_DEF_GLOBAL_RE = /^(\s{0,3}\[([^\]]+)\]:[ \t]*)(?:<([^>\n]+)>|(\S+))(.*)$/gm;
const MARKDOWN_MULTILINE_REF_DEF_GLOBAL_RE = /^(\s{0,3}\[([^\]]+)\]:[ \t]*\n[ \t]*)(?:<([^>\n]+)>|(\S+))(.*)$/gm;

const mapOutsideInlineCodeSpans = (
  text: string,
  transform: (segment: string) => string,
): string => {
  let out = '';
  let i = 0;
  let plainStart = 0;
  while (i < text.length) {
    if (text[i] !== '`') {
      i += 1;
      continue;
    }
    let tickEnd = i;
    while (tickEnd < text.length && text[tickEnd] === '`') {
      tickEnd += 1;
    }
    const tickLen = tickEnd - i;
    let searchIdx = tickEnd;
    let closingStart = -1;
    while (searchIdx < text.length) {
      const nextTick = text.indexOf('`', searchIdx);
      if (nextTick === -1) break;
      let nextTickEnd = nextTick;
      while (nextTickEnd < text.length && text[nextTickEnd] === '`') {
        nextTickEnd += 1;
      }
      if (nextTickEnd - nextTick === tickLen) {
        closingStart = nextTick;
        break;
      }
      searchIdx = nextTickEnd;
    }
    if (closingStart === -1) {
      // 未闭合反引号按普通文本继续扫描（fail-closed）
      i = tickEnd;
      continue;
    }
    if (i > plainStart) {
      out += transform(text.slice(plainStart, i));
    }
    out += text.slice(i, closingStart + tickLen);
    i = closingStart + tickLen;
    plainStart = i;
  }
  if (plainStart < text.length) {
    out += transform(text.slice(plainStart));
  }
  return out;
};

/**
 * localOnly 模式下在主进程载荷层剥离 Markdown 远程图片，与渲染层 + webRequest 组成三道防线。
 */
export const stripRemoteMarkdownImagesForLocalOnly = (markdown: string): string => {
  if (typeof markdown !== 'string' || !markdown) {
    return '';
  }
  const normalizedLines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Array<{ isFenced: boolean; text: string }> = [];
  let fenceChar: '`' | '~' | null = null;
  let fenceLen = 0;
  let buffer: string[] = [];
  const flushBuffer = (isFenced: boolean) => {
    if (buffer.length > 0) {
      blocks.push({ isFenced, text: buffer.join('\n') });
      buffer = [];
    }
  };

  for (const line of normalizedLines) {
    const trimmed = line.trimStart();
    if (fenceChar) {
      buffer.push(line);
      let run = 0;
      while (run < trimmed.length && trimmed[run] === fenceChar) run += 1;
      if (run >= fenceLen && trimmed.slice(run).trim().length === 0) {
        flushBuffer(true);
        fenceChar = null;
        fenceLen = 0;
      }
      continue;
    }
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      const ch = trimmed[0] as '`' | '~';
      let run = 0;
      while (run < trimmed.length && trimmed[run] === ch) run += 1;
      if (run >= 3) {
        flushBuffer(false);
        fenceChar = ch;
        fenceLen = run;
        buffer.push(line);
        continue;
      }
    }
    buffer.push(line);
  }
  flushBuffer(fenceChar !== null);

  const remoteRefLabels = new Set<string>();
  const refUrls = new Map<string, string>();
  const recordRefDef = (_full: string, _prefix: string, rawLabel: string, angleUrl: string | undefined, plainUrl: string | undefined) => {
    const refKey = rawLabel.trim().toLowerCase().replace(/\s+/g, ' ');
    const rawUrl = (angleUrl ?? plainUrl ?? '').trim();
    refUrls.set(refKey, rawUrl);
    if (isBlockedRemoteImageUrl(rawUrl)) {
      remoteRefLabels.add(refKey);
    }
    return _full;
  };
  for (const block of blocks) {
    if (block.isFenced) continue;
    block.text.replace(MARKDOWN_REF_DEF_GLOBAL_RE, recordRefDef);
    block.text.replace(MARKDOWN_MULTILINE_REF_DEF_GLOBAL_RE, recordRefDef);
  }

  const replacePlainSegment = (segment: string): string => {
    let out = segment.replace(
      /!\[([^\]]*)\]\(\s*(?:<([^>\n]+)>|([^)\s]+(?:\([^)\s]*\)[^)\s]*)*))([^)\n]*)\)/g,
      (full, alt: string, angleUrl: string | undefined, plainUrl: string | undefined) => {
        const rawUrl = (angleUrl ?? plainUrl ?? '').trim();
        if (!isBlockedRemoteImageUrl(rawUrl)) {
          return full;
        }
        const label = alt.trim();
        return label ? `[已省略网络图片：${label}]` : '[已省略网络图片]';
      },
    );
    out = out.replace(
      /!\[([^\]]*)\]\[([^\]]*)\]/g,
      (full, alt: string, rawRef: string) => {
        const refKey = (rawRef.trim() || alt.trim()).toLowerCase().replace(/\s+/g, ' ');
        if (!remoteRefLabels.has(refKey)) {
          return full;
        }
        const label = alt.trim();
        return label ? `[已省略网络图片：${label}]` : '[已省略网络图片]';
      },
    );
    out = out.replace(
      /!\[([^\]]+)\](?!\s*[([])/g,
      (full, alt: string) => {
        const refKey = alt.trim().toLowerCase().replace(/\s+/g, ' ');
        if (!remoteRefLabels.has(refKey) || !refUrls.has(refKey)) {
          return full;
        }
        const label = alt.trim();
        return label ? `[已省略网络图片：${label}]` : '[已省略网络图片]';
      },
    );
    out = out.replace(
      /<img\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi,
      (full) => {
        const srcMatch = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(full);
        if (!srcMatch) return full;
        const rawUrl = (srcMatch[1] ?? srcMatch[2] ?? srcMatch[3] ?? '').trim();
        if (!isBlockedRemoteImageUrl(rawUrl)) {
          return full;
        }
        return '[已省略网络图片]';
      },
    );
    return out;
  };

  const replaceRefDefs = (text: string): string => {
    const stripDef = (
      full: string,
      prefix: string,
      _label: string,
      angleUrl: string | undefined,
      plainUrl: string | undefined,
      rest: string,
    ) => {
      const rawUrl = (angleUrl ?? plainUrl ?? '').trim();
      return isBlockedRemoteImageUrl(rawUrl) ? `${prefix}""${rest}` : full;
    };
    return text
      .replace(MARKDOWN_REF_DEF_GLOBAL_RE, stripDef)
      .replace(MARKDOWN_MULTILINE_REF_DEF_GLOBAL_RE, stripDef);
  };

  const sanitizeNonFencedBlock = (blockText: string): string => {
    // 按空行分段处理，遵循 CommonMark 行内代码不跨空行规则，同时支持跨行 <img> 与跨行引用定义。
    const parts = blockText.split(/(\n(?:[ \t]*\n)+)/);
    return parts
      .map((part, idx) => {
        if (idx % 2 === 1) return part;
        return mapOutsideInlineCodeSpans(part, (segment) =>
          replaceRefDefs(segment)
            .split('\n')
            .map((line) => {
              const defMatch = MARKDOWN_REF_DEF_RE.exec(line);
              if (defMatch) {
                const rawUrl = (defMatch[3] ?? defMatch[4] ?? '').trim();
                if (isBlockedRemoteImageUrl(rawUrl)) {
                  return `${defMatch[1]}""${defMatch[5]}`;
                }
              }
              return line;
            })
            .join('\n')
            .replace(/^[\s\S]*$/, (whole) => replacePlainSegment(whole)),
        );
      })
      .join('');
  };

  return blocks
    .map((block) => (block.isFenced ? block.text : sanitizeNonFencedBlock(block.text)))
    .join('\n');
};

export const sanitizeExportPayloadForLocalOnly = (
  aggregated: SummaryExportPayload,
): SummaryExportPayload => {
  if (aggregated.template === 'daily') {
    const nextDietRecords = (aggregated.payload.dietRecords ?? []).map((record) => {
      const nextImage =
        typeof record.image === 'string' && isBlockedRemoteImageUrl(record.image)
          ? undefined
          : record.image;
      return {
        ...record,
        image: nextImage,
      };
    });
    return {
      ...aggregated,
      payload: {
        ...aggregated.payload,
        journal: stripRemoteMarkdownImagesForLocalOnly(aggregated.payload.journal),
        dietRecords: nextDietRecords,
      },
    };
  }

  if (aggregated.template === 'weekly') {
    const nextAiReflection = aggregated.payload.aiReflection
      ? {
          ...aggregated.payload.aiReflection,
          ...(Array.isArray(aggregated.payload.aiReflection.observations)
            ? {
                observations: aggregated.payload.aiReflection.observations.map((obs) => ({
                  ...obs,
                  text: stripRemoteMarkdownImagesForLocalOnly(obs.text),
                  ...(typeof obs.evidence === 'string'
                    ? { evidence: stripRemoteMarkdownImagesForLocalOnly(obs.evidence) }
                    : {}),
                })),
              }
            : {}),
          ...(typeof aggregated.payload.aiReflection.encouragement === 'string'
            ? {
                encouragement: stripRemoteMarkdownImagesForLocalOnly(
                  aggregated.payload.aiReflection.encouragement,
                ),
              }
            : {}),
        }
      : aggregated.payload.aiReflection;
    return {
      ...aggregated,
      payload: {
        ...aggregated.payload,
        reviewContent: stripRemoteMarkdownImagesForLocalOnly(aggregated.payload.reviewContent),
        nextWeekPlan: stripRemoteMarkdownImagesForLocalOnly(aggregated.payload.nextWeekPlan),
        ...(aggregated.payload.aiReflection ? { aiReflection: nextAiReflection } : {}),
      },
    };
  }

  return aggregated;
};

const collectPayloadMediaPathsForPreauth = (aggregated: SummaryExportPayload): string[] => {
  const candidates: string[] = [];

  if (aggregated.template === 'daily') {
    candidates.push(...(aggregated.payload.mediaPaths ?? []));
    candidates.push(...extractLocalMediaPathsFromMarkdown(aggregated.payload.journal));
    for (const record of aggregated.payload.dietRecords ?? []) {
      if (typeof record.image === 'string') {
        candidates.push(record.image);
      }
    }
  } else if (aggregated.template === 'weekly') {
    candidates.push(...(aggregated.payload.mediaPaths ?? []));
    candidates.push(...extractLocalMediaPathsFromMarkdown(aggregated.payload.reviewContent));
    candidates.push(...extractLocalMediaPathsFromMarkdown(aggregated.payload.nextWeekPlan));
    const aiReflection = aggregated.payload.aiReflection;
    if (aiReflection) {
      if (typeof aiReflection.encouragement === 'string') {
        candidates.push(...extractLocalMediaPathsFromMarkdown(aiReflection.encouragement));
      }
      if (Array.isArray(aiReflection.observations)) {
        for (const obs of aiReflection.observations) {
          if (typeof obs.text === 'string') {
            candidates.push(...extractLocalMediaPathsFromMarkdown(obs.text));
          }
          if (typeof obs.evidence === 'string') {
            candidates.push(...extractLocalMediaPathsFromMarkdown(obs.evidence));
          }
        }
      }
    }
  }

  const seen = new Set<string>();
  const normalizedPaths: string[] = [];
  for (const resolved of collectLocalMediaPaths(candidates)) {
    const normalized = normalizeLocalMediaPathPure(resolved);
    if (!normalized) continue;
    const key = process.platform === 'win32' ? normalized.toLowerCase() : normalized;
    if (seen.has(key)) continue;
    seen.add(key);
    normalizedPaths.push(normalized);
  }
  return normalizedPaths;
};

const resolveExplicitTheme = (
  requestTheme: ThemeMode | undefined,
  fromHost: ThemeMode | undefined,
  dbData: DBData,
): ThemeMode => {
  const candidates = [
    requestTheme,
    fromHost,
    dbData?.settings?.interface?.themeAccent,
    dbData?.settings?.general?.theme,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && (VALID_EXPORT_THEMES as readonly string[]).includes(candidate)) {
      return candidate as ThemeMode;
    }
  }
  return 'emerald';
};

const resolveExplicitColorMode = (
  requestMode: 'light' | 'dark' | undefined,
  fromHost: 'light' | 'dark' | undefined,
  dbData: DBData,
): 'light' | 'dark' => {
  if (requestMode === 'dark' || requestMode === 'light') {
    return requestMode;
  }
  if (fromHost === 'dark' || fromHost === 'light') {
    return fromHost;
  }
  const pref = dbData?.settings?.interface?.colorModePref;
  if (pref === 'light') {
    return 'light';
  }
  if (pref === 'dark') {
    return 'dark';
  }
  if (pref === 'system' || pref === 'schedule') {
    try {
      const resolved = resolveStartupAppearance(
        dbData?.settings,
        new Date(),
        Boolean(electron.nativeTheme?.shouldUseDarkColors),
      );
      return resolved.colorMode === 'dark' ? 'dark' : 'light';
    } catch {
      return electron.nativeTheme?.shouldUseDarkColors ? 'dark' : 'light';
    }
  }
  if (dbData?.settings?.general?.theme === 'dark') {
    return 'dark';
  }
  return 'light';
};

const buildDefaultExportFileName = (
  template: SummaryExportTemplate,
  window: SummaryExportWindowResult,
  fileNamePrefix?: string,
): string => {
  const token = window.fileNameToken || window.startDate || 'export';
  const trimmedPrefix = typeof fileNamePrefix === 'string' ? fileNamePrefix.trim() : '';
  if (trimmedPrefix) {
    return `${trimmedPrefix}_${token}.png`;
  }
  if (template === 'daily') {
    return buildDailySummaryExportFileName(token);
  }
  if (template === 'weekly') {
    return buildWeeklyReviewExportFileName(token);
  }
  if (template === 'monthly') {
    return `${APP_BRAND_NAME}_每月总结_${token}.png`;
  }
  return `${APP_BRAND_NAME}_区间总结_${token}.png`;
};

const buildRangeLabel = (
  template: SummaryExportTemplate,
  window: SummaryExportWindowResult,
): string => (
  template === 'daily'
    ? window.startDate
    : `${window.startDate} ~ ${window.endDate}`
);

export const parsePngDimensionsFromBuffer = (
  buffer: Buffer,
): { width: number; height: number } | null => {
  if (buffer.byteLength < 24 || !buffer.subarray(0, 8).equals(PNG_MAGIC)) {
    return null;
  }
  if (buffer.toString('ascii', 12, 16) !== 'IHDR') {
    return null;
  }
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null;
  }
  return { width, height };
};

const isAllBlankOrPureBlackBitmap = (bitmap: Buffer): boolean => {
  if (!bitmap || bitmap.byteLength < 4) {
    return true;
  }
  let hasVisibleNonBlackPixel = false;
  for (let offset = 0; offset + 3 < bitmap.byteLength; offset += 4) {
    const b = bitmap[offset]!;
    const g = bitmap[offset + 1]!;
    const r = bitmap[offset + 2]!;
    const a = bitmap[offset + 3]!;
    if (a > 0 && (r > 0 || g > 0 || b > 0)) {
      hasVisibleNonBlackPixel = true;
      break;
    }
  }
  return !hasVisibleNonBlackPixel;
};

const defaultValidateRenderedPng = (pngBuffer: Buffer): PngValidationResult => {
  const dims = parsePngDimensionsFromBuffer(pngBuffer);
  if (!dims) {
    return {
      ok: false,
      width: 0,
      height: 0,
      reason: '生成的图片不是有效的 PNG 数据',
    };
  }

  const nativeImageApi = electron.nativeImage;
  if (nativeImageApi && typeof nativeImageApi.createFromBuffer === 'function') {
    try {
      const image = nativeImageApi.createFromBuffer(pngBuffer);
      if (image.isEmpty()) {
        return {
          ok: false,
          width: 0,
          height: 0,
          reason: '渲染结果为空图像',
        };
      }
      const size = image.getSize();
      if (size.width <= 0 || size.height <= 0) {
        return {
          ok: false,
          width: 0,
          height: 0,
          reason: '渲染结果尺寸为零',
        };
      }
      const sampleW = Math.max(1, Math.min(48, size.width));
      const sampleH = Math.max(1, Math.min(48, Math.round((size.height * sampleW) / size.width)));
      const bitmap = image.resize({ width: sampleW, height: sampleH }).toBitmap();
      if (bitmap.byteLength >= 4 && isAllBlankOrPureBlackBitmap(bitmap)) {
        return {
          ok: false,
          width: size.width,
          height: size.height,
          reason: '检测到渲染输出为全黑或全透明空白画布',
        };
      }
      return { ok: true, width: size.width, height: size.height };
    } catch {
      // 测试环境或非 GUI 环境下若 nativeImage 解码不可用，退回 IHDR 维度验证
    }
  }

  return { ok: true, width: dims.width, height: dims.height };
};

const defaultCreateThumbnailDataUrl = (
  pngBuffer: Buffer,
  fallbackFromRenderer?: string,
): string => {
  const nativeImageApi = electron.nativeImage;
  if (nativeImageApi && typeof nativeImageApi.createFromBuffer === 'function') {
    try {
      const source = nativeImageApi.createFromBuffer(pngBuffer);
      if (!source.isEmpty()) {
        const size = source.getSize();
        const widths = [Math.min(MAX_THUMBNAIL_WIDTH, size.width), Math.min(240, size.width)];
        const qualities = [78, 62, 46, 32];
        for (const targetWidth of widths) {
          if (targetWidth <= 0) continue;
          let thumb = source.resize({ width: targetWidth });
          const resizedSize = thumb.getSize();
          if (resizedSize.height > MAX_THUMBNAIL_CROP_HEIGHT) {
            thumb = thumb.crop({
              x: 0,
              y: 0,
              width: resizedSize.width,
              height: MAX_THUMBNAIL_CROP_HEIGHT,
            });
          }
          for (const quality of qualities) {
            const jpegBuf = thumb.toJPEG(quality);
            if (jpegBuf.byteLength > 0) {
              const dataUrl = `data:image/jpeg;base64,${jpegBuf.toString('base64')}`;
              if (dataUrl.length <= MAX_THUMBNAIL_BYTES) {
                return dataUrl;
              }
            }
          }
        }
      }
    } catch {
      // Fall back to renderer-supplied thumbnail when nativeImage is unavailable.
    }
  }

  if (
    typeof fallbackFromRenderer === 'string'
    && /^data:image\/(?:jpeg|png|webp);base64,/i.test(fallbackFromRenderer)
    && fallbackFromRenderer.length <= MAX_THUMBNAIL_BYTES
  ) {
    return fallbackFromRenderer;
  }

  return '';
};

const escapeXml = (input: string): string =>
  input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const formatDurationMinutes = (minutes: number): string => {
  const safe = Number.isFinite(minutes) && minutes > 0 ? Math.round(minutes) : 0;
  const h = Math.floor(safe / 60);
  const m = safe % 60;
  if (h > 0 && m > 0) return `${h}h ${m}min`;
  if (h > 0) return `${h}h`;
  return `${m}min`;
};

/**
 * AI-07：无头环境图形合成器不可用时的自包含纯 SVG 摘要视图（绝不伪造 PNG 落盘）。
 */
export const buildFallbackSummarySvg = (
  aggregated: SummaryExportPayload,
  theme: ThemeMode,
  colorMode: 'light' | 'dark',
): string => {
  const palette = getExportPalette(theme, colorMode);
  const templateLabel = TEMPLATE_LABELS[aggregated.template];
  const rangeLabel = buildRangeLabel(aggregated.template, aggregated.window);

  const kpi1Label = '专注时长';
  let kpi1Value = '0min';
  const kpi2Label = '任务完成';
  let kpi2Value = '-';
  let kpi3Label = '健康 / 习惯';
  let kpi3Value = '-';
  let highlightLine = '';

  if (aggregated.template === 'daily') {
    kpi1Value = aggregated.payload.stats.focus || '0min';
    kpi2Value = aggregated.payload.stats.completion || '0/0';
    kpi3Label = '日记字数';
    kpi3Value = `${aggregated.payload.stats.words ?? 0} 字`;
    highlightLine = aggregated.payload.dailyQuote || '保持节奏，记录当下';
  } else {
    kpi1Value = formatDurationMinutes(aggregated.payload.stats.totalFocus);
    kpi2Value = aggregated.payload.stats.completionRate || '0%';
    const sleepHours = aggregated.payload.sleepStats
      ? `${(aggregated.payload.sleepStats.avgDuration / 60).toFixed(1)}h`
      : '无记录';
    kpi3Label = '日均专注 / 睡眠';
    kpi3Value = `${formatDurationMinutes(aggregated.payload.stats.avgFocus)} · ${sleepHours}`;
    highlightLine = `活跃项目 ${aggregated.payload.activeProjectCount} 项 · 习惯追踪 ${aggregated.payload.habits.length} 项`;
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440" viewBox="0 0 800 440" role="img" aria-label="${escapeXml(`${APP_BRAND_NAME} ${templateLabel} ${rangeLabel}`)}">`,
    `  <rect width="800" height="440" rx="20" fill="${escapeXml(palette.bg)}" />`,
    `  <rect x="28" y="28" width="744" height="384" rx="16" fill="${escapeXml(palette.surface)}" stroke="${escapeXml(palette.lineStrong)}" stroke-width="1" />`,
    `  <rect x="52" y="52" width="136" height="28" rx="14" fill="${escapeXml(palette.accentSoft)}" stroke="${escapeXml(palette.accentLine)}" stroke-width="1" />`,
    `  <text x="120" y="71" text-anchor="middle" font-family="sans-serif" font-size="13" font-weight="600" fill="${escapeXml(palette.accentStrong)}">${escapeXml(templateLabel)}</text>`,
    `  <text x="52" y="122" font-family="sans-serif" font-size="28" font-weight="700" fill="${escapeXml(palette.text)}">${escapeXml(rangeLabel)}</text>`,
    `  <text x="52" y="154" font-family="sans-serif" font-size="14" fill="${escapeXml(palette.textSecondary)}">${escapeXml(highlightLine.slice(0, 72))}</text>`,
    `  <rect x="52" y="186" width="218" height="120" rx="12" fill="${escapeXml(palette.surfaceSubtle)}" stroke="${escapeXml(palette.line)}" stroke-width="1" />`,
    `  <text x="72" y="218" font-family="sans-serif" font-size="13" fill="${escapeXml(palette.textSecondary)}">${escapeXml(kpi1Label)}</text>`,
    `  <text x="72" y="266" font-family="sans-serif" font-size="28" font-weight="700" fill="${escapeXml(palette.accentStrong)}">${escapeXml(kpi1Value)}</text>`,
    `  <rect x="290" y="186" width="218" height="120" rx="12" fill="${escapeXml(palette.surfaceSubtle)}" stroke="${escapeXml(palette.line)}" stroke-width="1" />`,
    `  <text x="310" y="218" font-family="sans-serif" font-size="13" fill="${escapeXml(palette.textSecondary)}">${escapeXml(kpi2Label)}</text>`,
    `  <text x="310" y="266" font-family="sans-serif" font-size="28" font-weight="700" fill="${escapeXml(palette.text)}">${escapeXml(kpi2Value)}</text>`,
    `  <rect x="528" y="186" width="220" height="120" rx="12" fill="${escapeXml(palette.surfaceSubtle)}" stroke="${escapeXml(palette.line)}" stroke-width="1" />`,
    `  <text x="548" y="218" font-family="sans-serif" font-size="13" fill="${escapeXml(palette.textSecondary)}">${escapeXml(kpi3Label)}</text>`,
    `  <text x="548" y="266" font-family="sans-serif" font-size="20" font-weight="700" fill="${escapeXml(palette.text)}">${escapeXml(kpi3Value)}</text>`,
    `  <line x1="52" y1="348" x2="748" y2="348" stroke="${escapeXml(palette.line)}" stroke-width="1" />`,
    `  <text x="52" y="380" font-family="sans-serif" font-size="12" fill="${escapeXml(palette.textTertiary)}">${escapeXml(APP_BRAND_NAME)} · 无头环境结构化摘要视图（图形渲染暂不可用，未生成 PNG）</text>`,
    `</svg>`,
  ].join('\n');
};

import { resolveTrustedDevServerOrigin, resolveTrustedDevServerUrl } from '../shared/devServerUrl';

const resolveDevServerOrigin = (): string | null =>
  resolveTrustedDevServerOrigin(process.env.VITE_DEV_SERVER_URL, electron.app?.isPackaged === true);

export const isUrlAllowedInLocalOnlyExport = (
  rawUrl: string,
  allowedDevOrigin: string | null,
): boolean => {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol === 'file:') {
    // 阻断 file://host/share/... 形式的 SMB / 远程主机泄露，仅允许本地 file:/// 路径。
    return !parsed.hostname;
  }
  if (
    protocol === 'lifemanager-file:'
    || protocol === 'data:'
    || protocol === 'blob:'
    || protocol === 'about:'
    || protocol === 'devtools:'
  ) {
    return true;
  }

  if (allowedDevOrigin) {
    try {
      const devParsed = new URL(allowedDevOrigin);
      const isLocalLoopback =
        parsed.hostname === '127.0.0.1'
        || parsed.hostname === 'localhost';
      if (
        (protocol === 'http:' || protocol === 'https:')
        && parsed.origin === devParsed.origin
      ) {
        return true;
      }
      if (
        (protocol === 'ws:' || protocol === 'wss:')
        && isLocalLoopback
        && parsed.port === devParsed.port
      ) {
        return true;
      }
    } catch {
      // ignore invalid allowedDevOrigin
    }
  }

  return false;
};

const defaultInstallLocalOnlyRequestBlocker = (
  win: ElectronBrowserWindow,
  allowedDevOrigin: string | null,
): (() => void) => {
  const contents = win.webContents;
  const winSession = contents?.session;
  const webRequest = winSession?.webRequest;
  const targetWebContentsId = contents?.id;
  if (!webRequest || typeof webRequest.onBeforeRequest !== 'function') {
    return () => undefined;
  }

  const defaultSession = electron.session?.defaultSession;
  const isSharedDefaultSession = Boolean(defaultSession && winSession === defaultSession);
  let active = true;

  webRequest.onBeforeRequest((details, callback) => {
    if (!active) {
      callback({});
      return;
    }
    if (
      typeof targetWebContentsId === 'number'
      && typeof details.webContentsId === 'number'
      && details.webContentsId !== targetWebContentsId
    ) {
      callback({});
      return;
    }
    if (isUrlAllowedInLocalOnlyExport(details.url, allowedDevOrigin)) {
      callback({});
      return;
    }
    callback({ cancel: true });
  });

  return () => {
    active = false;
    // 共享 defaultSession 上绝不可传 null 清空全部拦截器，仅隔离会话允许卸载。
    if (isSharedDefaultSession) {
      return;
    }
    try {
      webRequest.onBeforeRequest(null);
    } catch {
      // Ignore cleanup failure when session is already destroyed.
    }
  };
};

class ExportRenderAttemptError extends Error {
  readonly errorCode: SummaryExportErrorCode;
  readonly retryableOffscreen: boolean;

  constructor(
    errorCode: SummaryExportErrorCode,
    message: string,
    retryableOffscreen: boolean,
  ) {
    super(message);
    this.name = 'ExportRenderAttemptError';
    this.errorCode = errorCode;
    this.retryableOffscreen = retryableOffscreen;
  }
}

const mapRendererErrorCode = (rawCode: string): SummaryExportErrorCode => {
  if (rawCode === 'EXPORT_TOO_LARGE') return 'EXPORT_TOO_LARGE';
  if (rawCode === 'EXPORT_TIMEOUT') return 'EXPORT_TIMEOUT';
  if (rawCode === 'ABORTED') return 'ABORTED';
  return 'RENDERER_CRASHED';
};

const decodePngDataUrl = (dataUrl: string): Buffer | null => {
  if (typeof dataUrl !== 'string' || !PNG_DATA_URL_PREFIX.test(dataUrl)) {
    return null;
  }
  const base64 = dataUrl.replace(PNG_DATA_URL_PREFIX, '').replace(/\s+/g, '');
  if (!base64) return null;
  try {
    const buffer = Buffer.from(base64, 'base64');
    return buffer.byteLength > 0 ? buffer : null;
  } catch {
    return null;
  }
};

export const createSummaryExportService = (
  deps: CreateSummaryExportServiceDeps,
): SummaryExportService => {
  const ipc = deps.ipcMain ?? electron.ipcMain;
  const loadTimeoutMs = deps.loadTimeoutMs ?? DEFAULT_LOAD_TIMEOUT_MS;
  const renderTimeoutMs = deps.renderTimeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS;
  const authorizeMedia = deps.authorizeMediaPaths ?? authorizeMediaFilesForSessionAsync;
  const validateDir = deps.validateDir ?? validateExportDirectory;
  const saveImage = deps.saveImage ?? saveImageToDefaultPath;
  const validatePng = deps.validateRenderedPng ?? defaultValidateRenderedPng;
  const buildThumbnail = deps.createThumbnailDataUrl ?? defaultCreateThumbnailDataUrl;
  const installLocalOnlyBlocker =
    deps.installLocalOnlyRequestBlocker ?? defaultInstallLocalOnlyRequestBlocker;
  const now = deps.now ?? (() => new Date());

  const activeJobsById = new Map<
    string,
    { payload: SummaryExportRenderJobPayload; webContents: ElectronWebContents }
  >();
  const ownedWindows = new Set<ElectronBrowserWindow>();
  const activeAbortTeardowns = new Set<() => void>();
  let disposed = false;
  let serialQueue: Promise<unknown> = Promise.resolve();
  let activeJobCount = 0;

  if (ipc && typeof ipc.handle === 'function') {
    ipc.removeHandler?.(SUMMARY_EXPORT_GET_JOB_CHANNEL);
    ipc.handle(SUMMARY_EXPORT_GET_JOB_CHANNEL, (event: unknown, jobId: unknown) => {
      const ipcEvent = event as IpcEventLike;
      assertSummaryExportWindowSender(ipcEvent, SUMMARY_EXPORT_GET_JOB_CHANNEL);
      if (typeof jobId !== 'string' || !jobId.trim()) {
        throw new Error('缺少导出任务编号');
      }
      const jobRecord = activeJobsById.get(jobId.trim());
      if (!jobRecord || jobRecord.webContents !== ipcEvent.sender) {
        throw new Error('未找到与当前导出窗口匹配的导出任务');
      }
      return jobRecord.payload;
    });
  }

  const resolvePreloadPath = (): string => (
    deps.preloadPath ?? path.join(__dirname, 'preload.mjs')
  );

  const resolveIndexHtmlPath = (): string => {
    if (deps.indexHtmlPath) {
      return deps.indexHtmlPath;
    }
    if (typeof electron.app?.getAppPath === 'function') {
      const appCandidate = path.join(electron.app.getAppPath(), 'dist', 'index.html');
      if (fs.existsSync(appCandidate)) {
        return appCandidate;
      }
    }
    return path.join(__dirname, '..', 'dist', 'index.html');
  };

  const defaultCreateWindow = (options: BrowserWindowConstructorOptions): ElectronBrowserWindow => (
    new electron.BrowserWindow(options)
  );

  const defaultLoadWindow = async (
    win: ElectronBrowserWindow,
    query: { 'summary-export': '1'; jobId: string },
  ): Promise<void> => {
    const trustedDevUrl = resolveTrustedDevServerUrl(
      process.env.VITE_DEV_SERVER_URL,
      electron.app?.isPackaged === true,
    );
    if (trustedDevUrl) {
      const exportUrl = new URL(trustedDevUrl);
      exportUrl.search = new URLSearchParams(query).toString();
      await win.loadURL(exportUrl.toString());
      return;
    }
    await win.loadFile(resolveIndexHtmlPath(), { query });
  };

  const runSingleRenderAttempt = async (params: {
    jobId: string;
    renderPayload: SummaryExportRenderJobPayload;
    useOffscreen: boolean;
    signal?: AbortSignal;
  }): Promise<{
    dataUrl: string;
    pngBuffer: Buffer;
    width: number;
    height: number;
    thumbnailDataUrl?: string;
  }> => {
    const { jobId, renderPayload, useOffscreen, signal } = params;
    if (disposed || signal?.aborted) {
      throw new ExportRenderAttemptError('ABORTED', disposed ? '导出服务已关闭' : '导出已取消', false);
    }

    const palette = getExportPalette(renderPayload.theme, renderPayload.colorMode);
    const windowOptions: BrowserWindowConstructorOptions = {
      width: 1120,
      height: 900,
      show: false,
      skipTaskbar: true,
      focusable: false,
      autoHideMenuBar: true,
      paintWhenInitiallyHidden: true,
      backgroundColor: palette.bg,
      webPreferences: {
        preload: resolvePreloadPath(),
        partition: 'summary-export-sandbox',
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
        backgroundThrottling: false,
        ...(useOffscreen ? { offscreen: true } : {}),
      },
    };
    // 铁律：严禁为隐藏导出窗设置 parent，避免绑定主窗口生命周期或阻断无头/托盘导图。
    delete (windowOptions as { parent?: unknown }).parent;

    const createWin = deps.createBrowserWindow ?? defaultCreateWindow;
    const loadWin = deps.loadExportWindow ?? defaultLoadWindow;

    let exportWin: ElectronBrowserWindow;
    try {
      exportWin = createWin(windowOptions);
    } catch (error) {
      throw new ExportRenderAttemptError(
        'RENDERER_CRASHED',
        error instanceof Error ? error.message : '无法创建隐藏导出窗口',
        !useOffscreen,
      );
    }

    const targetWebContents = exportWin.webContents;
    const exportSession = targetWebContents?.session;
    if (
      deps.registerProtocolForSession
      && exportSession
      && (!electron.session?.defaultSession || exportSession !== electron.session.defaultSession)
    ) {
      try {
        deps.registerProtocolForSession(exportSession);
      } catch {
        // Ignore protocol registration failures in mocked or teardown environments.
      }
    }
    ownedWindows.add(exportWin);
    activeSummaryExportWindows.add(exportWin);
    registerAuxiliaryWindowSender(targetWebContents, 'summary-export');
    activeJobsById.set(jobId, { payload: renderPayload, webContents: targetWebContents });

    const enforceZoomOne = () => {
      try {
        targetWebContents.setZoomFactor?.(1);
        targetWebContents.setVisualZoomLevelLimits?.(1, 1);
      } catch {
        // Ignore zoom setter errors if webContents is tearing down.
      }
    };
    enforceZoomOne();

    attachWindowNavigationGuards(exportWin, {
      allowExternalOpen: false,
      requiredQueryParams: { 'summary-export': '1' },
    });

    const removeLocalOnlyBlocker = renderPayload.localOnly
      ? installLocalOnlyBlocker(exportWin, resolveDevServerOrigin())
      : () => undefined;

    let settled = false;
    let loadTimer: ReturnType<typeof setTimeout> | null = null;
    let renderTimer: ReturnType<typeof setTimeout> | null = null;
    let onResult: ((event: unknown, submission?: RendererExportSubmission) => void) | null = null;
    let onError: ((event: unknown, submission?: RendererExportErrorSubmission) => void) | null = null;
    let onDidFinishLoad: (() => void) | null = null;
    let onDidFailLoad: ((
      _event: unknown,
      errorCode?: number,
      errorDescription?: string,
      _validatedURL?: string,
      isMainFrame?: boolean,
    ) => void) | null = null;
    let onRenderGone: ((_event: unknown, details?: { reason?: string }) => void) | null = null;
    let onClosed: (() => void) | null = null;
    let onAbort: (() => void) | null = null;
    let teardownForDispose: (() => void) | null = null;

    const cleanupListeners = () => {
      if (teardownForDispose) {
        activeAbortTeardowns.delete(teardownForDispose);
        teardownForDispose = null;
      }
      if (loadTimer !== null) {
        clearTimeout(loadTimer);
        loadTimer = null;
      }
      if (renderTimer !== null) {
        clearTimeout(renderTimer);
        renderTimer = null;
      }
      if (onResult && ipc?.removeListener) {
        ipc.removeListener(SUMMARY_EXPORT_RESULT_CHANNEL, onResult);
        onResult = null;
      }
      if (onError && ipc?.removeListener) {
        ipc.removeListener(SUMMARY_EXPORT_ERROR_CHANNEL, onError);
        onError = null;
      }
      if (onDidFinishLoad && !targetWebContents.isDestroyed?.()) {
        targetWebContents.removeListener?.('did-finish-load', onDidFinishLoad);
      }
      onDidFinishLoad = null;
      if (onDidFailLoad && !targetWebContents.isDestroyed?.()) {
        targetWebContents.removeListener?.('did-fail-load', onDidFailLoad);
      }
      onDidFailLoad = null;
      if (onRenderGone && !targetWebContents.isDestroyed?.()) {
        targetWebContents.removeListener?.('render-process-gone', onRenderGone);
      }
      onRenderGone = null;
      if (onClosed && !exportWin.isDestroyed?.()) {
        exportWin.removeListener?.('closed', onClosed);
      }
      onClosed = null;
      if (onAbort && signal) {
        signal.removeEventListener('abort', onAbort);
      }
      onAbort = null;
    };

    try {
      const submission = await new Promise<RendererExportSubmission>((resolve, reject) => {
        const fail = (error: ExportRenderAttemptError) => {
          if (settled) return;
          settled = true;
          cleanupListeners();
          reject(error);
        };
        const succeed = (result: RendererExportSubmission) => {
          if (settled) return;
          settled = true;
          cleanupListeners();
          resolve(result);
        };

        onResult = (event: unknown, payload?: RendererExportSubmission) => {
          const ipcEvent = event as IpcEventLike;
          if (settled || ipcEvent?.sender !== targetWebContents) return;
          if (!isSummaryExportWindowSender(ipcEvent)) return;
          if (!payload || payload.jobId !== jobId) return;
          succeed(payload);
        };

        onError = (event: unknown, payload?: RendererExportErrorSubmission) => {
          const ipcEvent = event as IpcEventLike;
          if (settled || ipcEvent?.sender !== targetWebContents) return;
          if (!isSummaryExportWindowSender(ipcEvent)) return;
          if (payload?.jobId && payload.jobId !== jobId) return;
          const mappedCode = mapRendererErrorCode(String(payload?.errorCode ?? 'RENDERER_CRASHED'));
          const retryable = mappedCode !== 'EXPORT_TOO_LARGE' && mappedCode !== 'ABORTED' && !useOffscreen;
          fail(
            new ExportRenderAttemptError(
              mappedCode,
              payload?.errorMessage?.trim() || '总结图渲染失败',
              retryable,
            ),
          );
        };

        onDidFinishLoad = () => {
          enforceZoomOne();
          if (loadTimer !== null) {
            clearTimeout(loadTimer);
            loadTimer = null;
          }
        };

        onDidFailLoad = (
          _event: unknown,
          errorCode?: number,
          errorDescription?: string,
          _validatedURL?: string,
          isMainFrame?: boolean,
        ) => {
          if (settled || isMainFrame === false || errorCode === -3) return;
          fail(
            new ExportRenderAttemptError(
              'RENDERER_CRASHED',
              errorDescription || '导出隐藏页面加载失败',
              !useOffscreen,
            ),
          );
        };

        onRenderGone = (_event: unknown, details?: { reason?: string }) => {
          fail(
            new ExportRenderAttemptError(
              'RENDERER_CRASHED',
              `导出渲染进程异常退出${details?.reason ? `（${details.reason}）` : ''}`,
              !useOffscreen,
            ),
          );
        };

        onClosed = () => {
          fail(
            new ExportRenderAttemptError(
              disposed ? 'ABORTED' : 'RENDERER_CRASHED',
              disposed ? '导出服务已关闭' : '导出隐藏窗口已意外关闭',
              !disposed && !useOffscreen,
            ),
          );
        };

        onAbort = () => {
          fail(new ExportRenderAttemptError('ABORTED', '导出已取消', false));
        };

        teardownForDispose = () => {
          fail(new ExportRenderAttemptError('ABORTED', '导出服务已关闭', false));
        };
        activeAbortTeardowns.add(teardownForDispose);

        loadTimer = setTimeout(() => {
          fail(
            new ExportRenderAttemptError(
              'EXPORT_TIMEOUT',
              '总结图导出页面加载超时',
              !useOffscreen,
            ),
          );
        }, loadTimeoutMs);

        renderTimer = setTimeout(() => {
          fail(
            new ExportRenderAttemptError(
              'EXPORT_TIMEOUT',
              '总结图渲染与截图超时，请稍后重试',
              !useOffscreen,
            ),
          );
        }, renderTimeoutMs);

        ipc?.on?.(SUMMARY_EXPORT_RESULT_CHANNEL, onResult);
        ipc?.on?.(SUMMARY_EXPORT_ERROR_CHANNEL, onError);
        targetWebContents.on?.('did-finish-load', onDidFinishLoad);
        targetWebContents.on?.('did-fail-load', onDidFailLoad);
        targetWebContents.on?.('render-process-gone', onRenderGone);
        exportWin.on?.('closed', onClosed);
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }

        void Promise.resolve()
          .then(() => loadWin(exportWin, { 'summary-export': '1', jobId }))
          .then(() => {
            enforceZoomOne();
            if (loadTimer !== null) {
              clearTimeout(loadTimer);
              loadTimer = null;
            }
          })
          .catch((loadErr) => {
            fail(
              new ExportRenderAttemptError(
                'RENDERER_CRASHED',
                loadErr instanceof Error ? loadErr.message : '加载总结导出视图失败',
                !useOffscreen,
              ),
            );
          });
      });

      const pngBuffer = decodePngDataUrl(submission.dataUrl);
      if (!pngBuffer) {
        throw new ExportRenderAttemptError(
          'RENDERER_CRASHED',
          '导出视图返回的 PNG 图像数据无效',
          !useOffscreen,
        );
      }

      const validation = validatePng(pngBuffer);
      if (!validation.ok) {
        throw new ExportRenderAttemptError(
          'RENDERER_CRASHED',
          validation.reason || '渲染输出未通过有效像素校验',
          !useOffscreen,
        );
      }

      return {
        dataUrl: submission.dataUrl,
        pngBuffer,
        width: validation.width || submission.width,
        height: validation.height || submission.height,
        thumbnailDataUrl: submission.thumbnailDataUrl,
      };
    } finally {
      cleanupListeners();
      removeLocalOnlyBlocker();
      activeJobsById.delete(jobId);
      unregisterAuxiliaryWindowSender(targetWebContents);
      ownedWindows.delete(exportWin);
      activeSummaryExportWindows.delete(exportWin);
      try {
        if (!exportWin.isDestroyed?.()) {
          exportWin.destroy?.();
        }
      } catch {
        // Ignore teardown failures.
      }
      if (
        exportSession
        && (!electron.session?.defaultSession || exportSession !== electron.session.defaultSession)
      ) {
        const sessionCleanups: Array<Promise<unknown>> = [];
        if (typeof exportSession.clearStorageData === 'function') {
          sessionCleanups.push(
            Promise.resolve()
              .then(() => exportSession.clearStorageData())
              .catch(() => undefined),
          );
        }
        if (typeof exportSession.clearCache === 'function') {
          sessionCleanups.push(
            Promise.resolve()
              .then(() => exportSession.clearCache())
              .catch(() => undefined),
          );
        }
        if (sessionCleanups.length > 0) {
          await Promise.all(sessionCleanups);
        }
      }
    }
  };

  const executeJob = async (request: SummaryExportRequest): Promise<SummaryExportResult> => {
    if (disposed || request.signal?.aborted) {
      return {
        ok: false,
        errorCode: 'ABORTED',
        errorMessage: disposed ? '导出服务已关闭' : '导出已取消',
      };
    }

    const userDataDir = deps.getUserDataDir();
    const dirValidation = await validateDir(request.outputDir, {
      userDataDir,
      checkWritable: true,
    });
    if (!dirValidation.ok) {
      return {
        ok: false,
        errorCode: 'INVALID_EXPORT_DIR',
        errorMessage: dirValidation.errorMessage,
      };
    }

    const dbData = deps.getDBData();
    const aggregated = buildSummaryExportPayload(
      dbData,
      {
        template: request.template,
        date: request.date,
        startDate: request.startDate,
        endDate: request.endDate,
      },
      { nowIso: now().toISOString() },
    );

    if (!aggregated.window.allowed) {
      return {
        ok: false,
        errorCode: 'WINDOW_RESTRICTED',
        errorMessage: aggregated.window.warningMessage || '当前周期窗口不允许导出总结图',
        window: aggregated.window,
      };
    }

    const hostThemeSnapshot = deps.getResolvedThemeAndColorMode?.();
    const resolvedTheme = resolveExplicitTheme(request.theme, hostThemeSnapshot?.theme, dbData);
    const resolvedColorMode = resolveExplicitColorMode(
      request.colorMode,
      hostThemeSnapshot?.colorMode,
      dbData,
    );
    const localOnly = request.localOnly === true;

    const preparedAggregated = localOnly
      ? sanitizeExportPayloadForLocalOnly(aggregated)
      : aggregated;

    // 按次预授权本次导图所需的本地餐食与日记图片路径（自动跳过 UNC/超长/敏感路径）
    const mediaPaths = collectPayloadMediaPathsForPreauth(preparedAggregated);
    if (mediaPaths.length > 0) {
      try {
        await authorizeMedia(mediaPaths, { userDataDir, allowSvg: false });
      } catch {
        // 媒体预授权失败时不阻断文字/图表主体导出
      }
    }

    if (disposed || request.signal?.aborted) {
      return {
        ok: false,
        errorCode: 'ABORTED',
        errorMessage: disposed ? '导出服务已关闭' : '导出已取消',
        window: aggregated.window,
      };
    }

    const attemptRender = async (useOffscreen: boolean) => {
      const jobId = `sumexp_${randomUUID()}`;
      const renderPayload: SummaryExportRenderJobPayload = {
        jobId,
        template: request.template,
        payload: preparedAggregated,
        theme: resolvedTheme,
        colorMode: resolvedColorMode,
        localOnly,
      };
      return runSingleRenderAttempt({
        jobId,
        renderPayload,
        useOffscreen,
        signal: request.signal,
      });
    };

    let rendered: Awaited<ReturnType<typeof attemptRender>> | null = null;
    let lastError: ExportRenderAttemptError | null = null;

    try {
      rendered = await attemptRender(false);
    } catch (firstError) {
      lastError = firstError instanceof ExportRenderAttemptError
        ? firstError
        : new ExportRenderAttemptError(
            'RENDERER_CRASHED',
            firstError instanceof Error ? firstError.message : '总结图渲染失败',
            true,
          );

      if (lastError.retryableOffscreen && !disposed && !request.signal?.aborted) {
        try {
          rendered = await attemptRender(true);
          lastError = null;
        } catch (secondError) {
          lastError = secondError instanceof ExportRenderAttemptError
            ? secondError
            : new ExportRenderAttemptError(
                'RENDERER_CRASHED',
                secondError instanceof Error ? secondError.message : '无头软渲染回退失败',
                false,
              );
        }
      }
    }

    if (!rendered) {
      const errorCode = lastError?.errorCode ?? 'RENDERER_CRASHED';
      const errorMessage = lastError?.message?.trim() || '总结图渲染失败';

      if (
        request.allowHeadlessDegrade === true
        && errorCode !== 'ABORTED'
        && errorCode !== 'EXPORT_TOO_LARGE'
      ) {
        return {
          ok: true,
          degraded: true,
          degradedReason: errorMessage,
          payload: preparedAggregated,
          fallbackSvg: buildFallbackSummarySvg(
            preparedAggregated,
            resolvedTheme,
            resolvedColorMode,
          ),
          window: aggregated.window,
        };
      }

      return {
        ok: false,
        errorCode,
        errorMessage,
        window: aggregated.window,
      };
    }

    const targetFileName = buildDefaultExportFileName(
      request.template,
      aggregated.window,
      request.fileNamePrefix,
    );

    const saveResult = await saveImage({
      data: rendered.dataUrl,
      fileName: targetFileName,
      defaultPath: dirValidation.normalizedDir,
      userDataDir,
    });

    if (saveResult.canceled || !saveResult.filePath) {
      return {
        ok: false,
        errorCode: 'SAVE_FAILED',
        errorMessage: saveResult.errorMessage || saveResult.error || '导出图片写入磁盘失败',
        window: aggregated.window,
      };
    }

    const savedFilePath = saveResult.filePath;
    const savedFileName = path.basename(savedFilePath);
    const sha256 = createHash('sha256').update(rendered.pngBuffer).digest('hex');
    const byteSize = rendered.pngBuffer.byteLength;
    const createdAt = now().toISOString();
    const artifactId = `exp_${randomUUID()}`;
    const thumbnailDataUrl = buildThumbnail(rendered.pngBuffer, rendered.thumbnailDataUrl);

    const artifact: AgentExportArtifact = {
      artifactId,
      template: request.template,
      templateLabel: TEMPLATE_LABELS[request.template],
      rangeLabel: buildRangeLabel(request.template, aggregated.window),
      fileName: savedFileName,
      filePath: savedFilePath,
      dirDisplayPath: path.dirname(savedFilePath),
      width: rendered.width,
      height: rendered.height,
      byteSize,
      thumbnailDataUrl,
      createdAt,
    };

    await deps.artifactRegistry.register({
      artifactId,
      artifact,
      filePath: savedFilePath,
      sha256,
      byteSize,
      createdAt,
    });

    return {
      ok: true,
      degraded: false,
      artifact,
      sha256,
      resolvedOutputPath: savedFilePath,
      fileName: savedFileName,
      width: rendered.width,
      height: rendered.height,
      byteSize,
      window: aggregated.window,
    };
  };

  const exportSummaryImage = (request: SummaryExportRequest): Promise<SummaryExportResult> => {
    if (disposed) {
      return Promise.resolve({
        ok: false,
        errorCode: 'ABORTED',
        errorMessage: '导出服务已关闭',
      });
    }
    const run = serialQueue.catch(() => undefined).then(async () => {
      if (disposed) {
        return {
          ok: false as const,
          errorCode: 'ABORTED' as const,
          errorMessage: '导出服务已关闭',
        };
      }
      activeJobCount += 1;
      try {
        return await executeJob(request);
      } finally {
        activeJobCount = Math.max(0, activeJobCount - 1);
        if (!disposed && activeJobCount === 0 && ownedWindows.size === 0) {
          try {
            deps.onAllJobsDrained?.();
          } catch {
            // Ignore drain callback failures.
          }
        }
      }
    });

    serialQueue = run.then(
      () => undefined,
      () => undefined,
    );

    return run;
  };

  const hasActiveJob = (): boolean => activeJobCount > 0 || ownedWindows.size > 0;

  const cleanupAll = (): void => {
    disposed = true;
    for (const abortAttempt of Array.from(activeAbortTeardowns)) {
      try {
        abortAttempt();
      } catch {
        // Ignore abort callback failures.
      }
    }
    activeAbortTeardowns.clear();
    for (const win of Array.from(ownedWindows)) {
      try {
        const contents = win.webContents;
        if (contents) {
          unregisterAuxiliaryWindowSender(contents);
        }
        if (!win.isDestroyed?.()) {
          win.destroy?.();
        }
      } catch {
        // Ignore teardown failures.
      }
      ownedWindows.delete(win);
      activeSummaryExportWindows.delete(win);
    }
    activeJobsById.clear();
  };

  return {
    exportSummaryImage,
    hasActiveJob,
    cleanupAll,
  };
};

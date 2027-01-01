import type { AgentToolRiskTier, AppSettings } from '@/shared/desktopCore';
import { normalizeNotePosixPath } from '@/storage/notesFilesystem';
import type { SqlitePlatformAdapterInternals } from '@/storage/sqlitePlatformAdapter';
import type { AgentToolDefinition } from './sseClient';
import type { NotesTrashEntry, UndoEngine } from './undoEngine';

export interface MobileLiveFocusSnapshot {
  status: 'idle' | 'running' | 'paused';
  mode: 'pomodoro' | 'stopwatch';
  taskId: string | null;
  label: string;
  durationMinutes: number;
  elapsedSeconds: number;
  idlePreviewMinutes: number;
  floatingVisible: boolean;
  startedAt: string | null;
  updatedAt: string;
}

export interface MobileChatHistoryRecord {
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
}

export interface MobileToolValidationResult {
  ok: boolean;
  normalized?: Record<string, unknown>;
  error?: string;
}

export interface MobileToolExecutionContext {
  internals: SqlitePlatformAdapterInternals;
  undoEngine: UndoEngine;
  liveFocus: MobileLiveFocusSnapshot;
  notesTrash: Map<string, NotesTrashEntry>;
  chatHistory: readonly MobileChatHistoryRecord[];
  nowIso: string;
  logicalToday: string;
  sessionId: string;
  runId: string;
  toolCallId: string;
  settings: AppSettings;
  loadedExtraDomains: Set<string>;
  fetchImpl?: typeof fetch;
  webSearchKey?: string | null;
}

export type MobileToolOutcome =
  | {
      kind: 'ok';
      data: Record<string, unknown>;
      summary: string;
      undoToken?: string;
      changedKeys?: string[];
    }
  | {
      kind: 'blocked';
      code: string;
      message: string;
      recoverable: boolean;
    };

export interface MobileRegisteredTool {
  definition: AgentToolDefinition;
  riskTier: AgentToolRiskTier;
  readOnly: boolean;
  validateArgs?: (args: Record<string, unknown>) => MobileToolValidationResult;
  execute: (
    args: Record<string, unknown>,
    ctx: MobileToolExecutionContext,
  ) => Promise<MobileToolOutcome>;
}

export const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export const getOwnRecordValue = <T>(
  record: Record<string, T> | null | undefined,
  key: string,
): T | undefined =>
  record != null && Object.prototype.hasOwnProperty.call(record, key)
    ? record[key]
    : undefined;

export const isValidIsoDate = (value: unknown): value is string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [y, m, d] = value.split('-').map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d));
  return utc.getUTCFullYear() === y && utc.getUTCMonth() === m - 1 && utc.getUTCDate() === d;
};

export const isValidTimeHHMM = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value.trim());

export const validateSafeNoteRelativePath = (
  rawPath: unknown,
): { ok: true; normalizedPath: string } | { ok: false; error: string } => {
  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return { ok: false, error: '笔记路径不能为空。' };
  }
  const rawSegments = rawPath.trim().replace(/\\/g, '/').split('/');
  if (rawSegments.some((seg) => seg.startsWith('.'))) {
    return { ok: false, error: '笔记路径禁止包含以点号开头的隐藏目录或文件段（如 . / .. / .lifemanager）。' };
  }
  try {
    const normalizedPath = normalizeNotePosixPath(rawPath);
    if (normalizedPath.split('/').some((seg) => seg.startsWith('.'))) {
      return { ok: false, error: '笔记路径禁止包含以点号开头的隐藏目录或文件段（如 . / .. / .lifemanager）。' };
    }
    return { ok: true, normalizedPath };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : '笔记路径无效。' };
  }
};

export const addCalendarDays = (isoDate: string, deltaDays: number): string => {
  const [y, m, d] = isoDate.split('-').map(Number);
  if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) {
    return isoDate;
  }
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return Number.isFinite(utc.getTime()) ? utc.toISOString().slice(0, 10) : isoDate;
};

export const diffCalendarDays = (fromDate: string, toDate: string): number => {
  const [y1, m1, d1] = fromDate.split('-').map(Number);
  const [y2, m2, d2] = toDate.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / 86_400_000);
};

export const enumerateDates = (startDate: string, endDate: string, maxDays = 3660): string[] => {
  const total = Math.min(maxDays, Math.max(0, diffCalendarDays(startDate, endDate) + 1));
  const dates: string[] = [];
  for (let i = 0; i < total; i += 1) {
    dates.push(addCalendarDays(startDate, i));
  }
  return dates;
};

export const isNotDeletedRecord = (item: unknown): boolean => {
  if (!item || typeof item !== 'object') {
    return false;
  }
  const deletedAt = (item as { deletedAt?: unknown }).deletedAt;
  return deletedAt === undefined || deletedAt === null || deletedAt === '';
};

export const shortRandomSuffix = (length = 6): string => {
  const cryptoObj = (globalThis as { crypto?: { getRandomValues?: (arr: Uint32Array) => Uint32Array } }).crypto;
  if (cryptoObj && typeof cryptoObj.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    cryptoObj.getRandomValues(buf);
    return buf[0].toString(36).padStart(length, '0').slice(-length);
  }
  return Math.random().toString(36).slice(2, 2 + length).padEnd(length, '0');
};

export const generateStableId = (prefix: string, nowIso: string, seed: number): string =>
  `${prefix}-${nowIso.replace(/[-.TZ+]/g, '').replace(/:/g, '').slice(0, 14)}-${seed}-${shortRandomSuffix(6)}`;

const formatIsoWithOffset = (ms: number, offsetSuffix: string | null): string => {
  if (!offsetSuffix) {
    return new Date(ms).toISOString();
  }
  const match = offsetSuffix.match(/^([+-])(\d{2}):?(\d{2})$/);
  if (!match) {
    return new Date(ms).toISOString();
  }
  const sign = match[1] === '-' ? -1 : 1;
  const offsetMinutes = sign * (Number(match[2]) * 60 + Number(match[3]));
  const shifted = new Date(ms + offsetMinutes * 60_000);
  if (!Number.isFinite(shifted.getTime())) {
    return new Date(ms).toISOString();
  }
  return `${shifted.toISOString().slice(0, 23)}${match[1]}${match[2]}:${match[3]}`;
};

export const createMonotonicClock = (baseNow?: () => string): (() => string) => {
  const source = baseNow ?? (() => new Date().toISOString());
  let lastMs = Number.NEGATIVE_INFINITY;
  let lastOffsetSuffix: string | null = null;
  return () => {
    const raw = source();
    const offsetMatch = raw.match(/([+-]\d{2}:?\d{2})$/);
    const offsetSuffix = offsetMatch ? offsetMatch[1] : null;
    const parsed = Date.parse(raw);
    if (!Number.isFinite(parsed)) {
      const fallback = Math.max(Date.now(), Number.isFinite(lastMs) ? lastMs + 1 : Date.now());
      lastMs = fallback;
      return formatIsoWithOffset(fallback, lastOffsetSuffix);
    }
    if (parsed <= lastMs) {
      lastMs += 1;
      return formatIsoWithOffset(lastMs, offsetSuffix ?? lastOffsetSuffix);
    }
    lastMs = parsed;
    lastOffsetSuffix = offsetSuffix;
    return raw;
  };
};

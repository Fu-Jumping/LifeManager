import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import { createWaterRecordId, mergeWaterRecords } from '../../src/commands/waterModel';
import { DEFAULT_SETTINGS, mergeSettingsPatch } from '../../src/shared/settings';
import type { AppSettings, AppSettingsPatch, DailyJournal, DailyWater, DBData } from '../../src/types';
import { isValidCalendarDate } from '../../src/utils/logicalDate';
import { compareIsoTimestamps, isSoftDeleted } from '../../src/utils/syncFilters';
import {
  DANGEROUS_OBJECT_KEYS,
  MOBILE_LAN_SYNC_ARRAY_COLLECTIONS,
  MOBILE_LAN_SYNC_ENDPOINTS,
  MOBILE_LAN_SYNC_PROTOCOL_VERSION,
  MobileLanSyncHttpError,
  encodePairingQrPayload,
  encryptApiKeyEnvelope,
  isValidPairingCode,
  normalizeLanNotePosixPath,
  type LanSyncAiV2Payload,
  type LanSyncArrayCollectionKey,
  type LanSyncDatasetPayload,
  type LanSyncDeletedNoteEntry,
  type LanSyncMemoryAuditLogRecord,
  type LanSyncMemoryItemRecord,
  type LanSyncMemoryProvenanceRecord,
  type LanSyncNoteFilePayload,
  type LanSyncNoteManifestEntry,
  type LanSyncNoteMetaEntry,
  type LanSyncPendingRunRecord,
  type LanSyncSettingsPayload,
  type MobileLanSyncDeltaRequest,
  type MobileLanSyncDeltaResponse,
  type MobileLanSyncHealthResponse,
  type MobileLanSyncNotesRequest,
  type MobileLanSyncNotesResponse,
  type MobileLanSyncPairedDevice,
  type MobileLanSyncPairingSession,
  type MobileLanSyncPairRequest,
  type MobileLanSyncPairResponse,
  type MobileLanSyncReceipt,
  type MobileLanSyncStatusSnapshot,
} from './mobileLanSyncContract';

const MAX_JSON_BODY_BYTES = 8 * 1024 * 1024;
const MAX_NOTE_CONTENT_BYTES = 5 * 1024 * 1024;
const DEFAULT_PAIRING_TTL_MS = 5 * 60 * 1000;
const DEFAULT_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_BEARER_SESSIONS = 32;
const DEFAULT_MAX_PAIRING_ATTEMPTS = 5;
const SERVER_HEADERS_TIMEOUT_MS = 10_000;
const SERVER_REQUEST_TIMEOUT_MS = 30_000;
const BODY_READ_TIMEOUT_MS = 15_000;
const AI_V2_ARRAY_FIELDS = [
  'userProfileFields',
  'profileRevisionProposals',
  'memoryItems',
  'memoryProvenance',
  'memoryAuditLog',
  'agentPendingRuns',
] as const;

const AI_V2_REQUIRED_STRING_KEYS: Record<(typeof AI_V2_ARRAY_FIELDS)[number], readonly string[]> = {
  userProfileFields: ['fieldKey'],
  profileRevisionProposals: ['id'],
  memoryItems: ['id'],
  memoryProvenance: ['memoryId', 'sourceType', 'sourceId', 'sourceDate'],
  memoryAuditLog: ['targetTable', 'targetId', 'action', 'actor', 'createdAt'],
  agentPendingRuns: ['runId'],
};

const AI_V2_PROFILE_AUTHORITY_RANK: ReadonlyMap<string, number> = new Map([
  ['ai_inferred', 0],
  ['user_edited', 1],
  ['user_locked', 2],
]);

const AI_V2_PROFILE_AUTHORITIES: ReadonlySet<string> = new Set([
  'user_locked',
  'user_edited',
  'ai_inferred',
]);

const AI_V2_PRIVACY_LEVELS: ReadonlySet<string> = new Set([
  'standard',
  'local_only',
  'excluded_from_ai',
]);

const AI_V2_PROFILE_ACTORS: ReadonlySet<string> = new Set(['user', 'ai']);

const AI_V2_PROPOSAL_STATUSES: ReadonlySet<string> = new Set([
  'pending',
  'accepted',
  'rejected',
  'expired',
]);

const AI_V2_RESOLVED_PROPOSAL_STATUSES: ReadonlySet<string> = new Set([
  'accepted',
  'rejected',
  'expired',
]);

const AI_V2_MEMORY_TYPES: ReadonlySet<string> = new Set([
  'episodic',
  'semantic',
  'procedural',
]);

const AI_V2_MEMORY_STATUSES: ReadonlySet<string> = new Set([
  'active',
  'archived',
  'invalidated',
]);

const AI_V2_MEMORY_AUTHORITIES: ReadonlySet<string> = new Set([
  'user_explicit',
  'user_edited',
  'ai_inferred',
  'log_derived',
]);

const AI_V2_PENDING_RUN_STATUSES: ReadonlySet<string> = new Set([
  'awaiting_approval',
  'resumed',
  'rejected',
  'expired',
]);

const AI_V2_TERMINAL_PENDING_RUN_STATUSES: ReadonlySet<string> = new Set([
  'resumed',
  'rejected',
  'expired',
]);

const isAllowedEnum = (value: unknown, allowed: ReadonlySet<string>): boolean =>
  typeof value === 'string' && allowed.has(value);

const isOptionalAllowedEnum = (value: unknown, allowed: ReadonlySet<string>): boolean =>
  value === undefined || (typeof value === 'string' && allowed.has(value));

const isCaseInsensitiveNoteFs = (): boolean =>
  process.platform === 'win32' || process.platform === 'darwin';

const toNoteMetaGroupKey = (normalizedPath: string, caseInsensitive: boolean): string =>
  caseInsensitive ? normalizedPath.toLowerCase() : normalizedPath;

function normalizeNoteMetaTags(rawTags: unknown): string[] {
  if (!Array.isArray(rawTags)) {
    return [];
  }
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const rawTag of rawTags) {
    if (typeof rawTag !== 'string') {
      continue;
    }
    const trimmed = rawTag.trim();
    if (!trimmed || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized;
}

function isSyncableLanNotePath(normalizedPath: string): boolean {
  const segments = normalizedPath.split('/');
  for (const segment of segments) {
    if (segment.toLowerCase() === 'node_modules') {
      return false;
    }
  }
  const leaf = segments[segments.length - 1] ?? '';
  return /\.md$/i.test(leaf);
}

function validateLanNotePathStrict(rawPath: string): string {
  const normalized = normalizeLanNotePosixPath(rawPath);
  const segments = normalized.split('/');
  for (const segment of segments) {
    if (segment.toLowerCase() === 'node_modules') {
      throw new Error('笔记路径禁止包含受限目录 node_modules');
    }
  }
  const leaf = segments[segments.length - 1] ?? '';
  if (!/\.md$/i.test(leaf)) {
    throw new Error('仅允许同步 Markdown（.md）笔记文件');
  }
  return normalized;
}

function validateAiV2ItemEnums(
  field: (typeof AI_V2_ARRAY_FIELDS)[number],
  item: Record<string, unknown>,
): string | null {
  switch (field) {
    case 'userProfileFields':
      if (!isAllowedEnum(item.authority, AI_V2_PROFILE_AUTHORITIES)) {
        return 'clientChanges.aiV2.userProfileFields[].authority 枚举值无效';
      }
      if (!isOptionalAllowedEnum(item.privacyLevel, AI_V2_PRIVACY_LEVELS)) {
        return 'clientChanges.aiV2.userProfileFields[].privacyLevel 枚举值无效';
      }
      if (!isOptionalAllowedEnum(item.updatedBy, AI_V2_PROFILE_ACTORS)) {
        return 'clientChanges.aiV2.userProfileFields[].updatedBy 枚举值无效';
      }
      return null;
    case 'profileRevisionProposals':
      if (!isAllowedEnum(item.status, AI_V2_PROPOSAL_STATUSES)) {
        return 'clientChanges.aiV2.profileRevisionProposals[].status 枚举值无效';
      }
      return null;
    case 'memoryItems':
      if (!isAllowedEnum(item.memoryType, AI_V2_MEMORY_TYPES)) {
        return 'clientChanges.aiV2.memoryItems[].memoryType 枚举值无效';
      }
      if (!isAllowedEnum(item.status, AI_V2_MEMORY_STATUSES)) {
        return 'clientChanges.aiV2.memoryItems[].status 枚举值无效';
      }
      if (!isOptionalAllowedEnum(item.authority, AI_V2_MEMORY_AUTHORITIES)) {
        return 'clientChanges.aiV2.memoryItems[].authority 枚举值无效';
      }
      if (!isOptionalAllowedEnum(item.privacyLevel, AI_V2_PRIVACY_LEVELS)) {
        return 'clientChanges.aiV2.memoryItems[].privacyLevel 枚举值无效';
      }
      return null;
    case 'agentPendingRuns':
      if (!isAllowedEnum(item.status, AI_V2_PENDING_RUN_STATUSES)) {
        return 'clientChanges.aiV2.agentPendingRuns[].status 枚举值无效';
      }
      return null;
    default:
      return null;
  }
}

const ALLOWED_THEME_MODES: ReadonlySet<string> = new Set([
  'emerald',
  'sunrise',
  'mist',
  'sky',
  'sunset',
  'soil',
]);

const WATER_RECORD_STRING_FIELDS = [
  'date',
  'id',
  'createdAt',
  'updatedAt',
  'goalUpdatedAt',
  'deletedAt',
] as const;

const WATER_INTAKE_STRING_FIELDS = [
  'intakeId',
  'time',
  'createdAt',
  'updatedAt',
  'deletedAt',
] as const;

const COLLECTION_OPTIONAL_TIMESTAMP_FIELDS = [
  'createdAt',
  'updatedAt',
  'deletedAt',
  'undoneAt',
  'clearedAt',
  'executedAt',
  'generatedAt',
  'lastUsedAt',
  'archivedAt',
  'contextClearedAt',
] as const;

const COLLECTION_OPTIONAL_TEXT_FIELDS = [
  'title',
  'description',
  'content',
  'nextWeekPlan',
] as const;

const JOURNAL_OPTIONAL_STRING_FIELDS = ['date', 'lifeLog', 'mood', 'updatedAt'] as const;
const JOURNAL_OPTIONAL_BOOLEAN_FIELDS = ['showInLibrary', 'starred'] as const;

const AI_ACTION_PROPOSAL_STATUS_RANK: ReadonlyMap<string, number> = new Map([
  ['pending', 0],
  ['executed', 1],
  ['rejected', 1],
  ['failed', 1],
  ['blocked', 1],
  ['undone', 2],
]);

const WATER_ANONYMOUS_OWNER = Symbol('__anonymous__');

const isOptionalString = (value: unknown): boolean =>
  value === undefined || value === null || typeof value === 'string';

const isOptionalBoolean = (value: unknown): boolean =>
  value === undefined || value === null || typeof value === 'boolean';

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

function isValidAiV2Record(
  field: (typeof AI_V2_ARRAY_FIELDS)[number],
  item: unknown,
): item is Record<string, unknown> {
  if (!isPlainRecord(item)) {
    return false;
  }
  const requiredKeys = AI_V2_REQUIRED_STRING_KEYS[field];
  return requiredKeys.every((key) => isNonEmptyString(item[key]));
}

export interface MobileLanSyncNoteRecord {
  path: string;
  updatedAt: string;
}

export interface MobileLanSyncNotesStore {
  listFiles: () => Promise<MobileLanSyncNoteRecord[]> | MobileLanSyncNoteRecord[];
  readFile: (
    relativePosixPath: string,
  ) => Promise<{ content: string; updatedAt: string } | null> | { content: string; updatedAt: string } | null;
  writeFile: (
    relativePosixPath: string,
    content: string,
    updatedAt: string,
  ) => Promise<void> | void;
  deleteFile?: (relativePosixPath: string) => Promise<void> | void;
  renameFile?: (
    fromRelativePosixPath: string,
    toRelativePosixPath: string,
  ) => Promise<void> | void;
  readMeta?: () => Promise<Record<string, LanSyncNoteMetaEntry>> | Record<string, LanSyncNoteMetaEntry>;
  writeMeta?: (merged: Record<string, LanSyncNoteMetaEntry>) => Promise<void> | void;
}

export interface MobileLanSyncServiceOptions {
  host?: string;
  advertiseHost?: string;
  port?: number;
  deviceId: string;
  deviceName: string;
  allowApiKeyTransfer?: boolean;
  getApiKey?: () => Promise<string | null> | string | null;
  hasDesktopAiApiKey?: () => Promise<boolean> | boolean;
  onStateChange?: (status: MobileLanSyncStatusSnapshot) => void;
  withDeltaLock?: <T>(task: () => Promise<T>) => Promise<T>;
  withNotesLock?: <T>(task: () => Promise<T>) => Promise<T>;
  assertSyncAllowed?: () => void;
  getSnapshot: () => Promise<DBData> | DBData;
  applyMergedSnapshot: (
    snapshot: DBData,
    meta: { changedCollections: string[]; journalsChanged: boolean },
  ) => Promise<void> | void;
  getAiV2Snapshot?: () => Promise<LanSyncAiV2Payload> | LanSyncAiV2Payload;
  applyAiV2Snapshot?: (merged: LanSyncAiV2Payload) => Promise<void> | void;
  notesStore?: MobileLanSyncNotesStore;
  onJournalsChanged?: (changedDates: string[]) => Promise<void> | void;
  pairingTtlMs?: number;
  sessionTtlMs?: number;
  maxPairingAttempts?: number;
  bodyReadTimeoutMs?: number;
  now?: () => number;
  nowIso?: () => string;
}

export interface MobileLanSyncService {
  start: () => Promise<{ host: string; port: number; hostUrl: string }>;
  stop: () => Promise<void>;
  createPairingSession: (options?: {
    ttlMs?: number;
    pairingCode?: string;
    allowApiKeyTransfer?: boolean;
  }) => MobileLanSyncPairingSession;
  getActivePairingSession: () => MobileLanSyncPairingSession | null;
  getStatusSnapshot: () => Promise<MobileLanSyncStatusSnapshot>;
  setAllowApiKeyTransfer: (allow: boolean) => MobileLanSyncPairingSession | null;
  revokeSessions: () => void;
  refreshStatus: () => void;
}

interface SyncEntityLike {
  id?: string;
  date?: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
  undoneAt?: string | null;
  clearedAt?: string | null;
  archivedAt?: string | null;
  contextClearedAt?: string | null;
  executedAt?: string;
  generatedAt?: string;
  lastUsedAt?: string;
  status?: string;
}

interface ActiveBearerSession {
  token: string;
  mobileDeviceId: string;
  mobileDeviceName: string;
  createdAt: string;
  lastUsedAtMs: number;
  expiresAtMs: number;
}

function sha256HexUtf8(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function pickLatestIso(...values: Array<string | null | undefined>): string | null {
  let best: string | null = null;
  for (const val of values) {
    if (typeof val !== 'string' || !val.trim()) {
      continue;
    }
    if (!best || compareIsoTimestamps(val, best) > 0) {
      best = val;
    }
  }
  return best;
}

function resolveEntityTimestamp(item: SyncEntityLike): string | null {
  return pickLatestIso(
    item.updatedAt,
    item.deletedAt,
    item.undoneAt,
    item.clearedAt,
    item.archivedAt,
    item.contextClearedAt,
    item.executedAt,
    item.generatedAt,
    item.lastUsedAt,
    item.createdAt,
  );
}

function computeProposalMonotonicUpdatedAt(item: SyncEntityLike): string | null {
  const rank =
    typeof item.status === 'string'
      ? (AI_ACTION_PROPOSAL_STATUS_RANK.get(item.status) ?? 0)
      : 0;
  if (rank <= 0 || typeof item.createdAt !== 'string') {
    return null;
  }
  const createdMs = Date.parse(item.createdAt);
  if (!Number.isFinite(createdMs) || Math.abs(createdMs + rank) > 8_640_000_000_000_000) {
    return null;
  }
  return new Date(createdMs + rank).toISOString();
}

function resolveCollectionEntityTimestamp(
  collection: LanSyncArrayCollectionKey,
  item: SyncEntityLike,
): string | null {
  const baseTs = resolveEntityTimestamp(item);
  if (collection === 'aiActionProposals') {
    return pickLatestIso(baseTs, computeProposalMonotonicUpdatedAt(item));
  }
  return baseTs;
}

function shouldIncomingEntityWin(
  collection: LanSyncArrayCollectionKey,
  existing: SyncEntityLike,
  incoming: SyncEntityLike,
): boolean {
  const existingTs = resolveCollectionEntityTimestamp(collection, existing);
  const incomingTs = resolveCollectionEntityTimestamp(collection, incoming);
  const cmp = compareIsoTimestamps(incomingTs, existingTs);
  if (cmp !== 0) {
    return cmp > 0;
  }
  for (const field of ['deletedAt', 'clearedAt', 'undoneAt'] as const) {
    const existingHas = isSoftDeleted(existing[field]);
    const incomingHas = isSoftDeleted(incoming[field]);
    if (existingHas !== incomingHas) {
      return incomingHas;
    }
  }
  if (collection === 'aiActionProposals') {
    const existingRank =
      typeof existing.status === 'string'
        ? (AI_ACTION_PROPOSAL_STATUS_RANK.get(existing.status) ?? -1)
        : -1;
    const incomingRank =
      typeof incoming.status === 'string'
        ? (AI_ACTION_PROPOSAL_STATUS_RANK.get(incoming.status) ?? -1)
        : -1;
    if (incomingRank !== existingRank) {
      return incomingRank > existingRank;
    }
  }
  return false;
}

function constantTimeStringEqual(left: string, right: string): boolean {
  const leftHash = createHash('sha256').update(left, 'utf8').digest();
  const rightHash = createHash('sha256').update(right, 'utf8').digest();
  return timingSafeEqual(leftHash, rightHash);
}

const VIRTUAL_ADAPTER_PATTERN =
  /vethernet|wsl|hyper-v|vmware|vmnet|virtualbox|vbox|docker|podman|virbr\d*|veth\w*|br-[0-9a-f]+|bridge\d+|vmenet\d*|feth\d*|cni\d*|flannel|lxcbr\d*|lxdbr\d*|tailscale|zerotier|wireguard|\bwg\d*\b|wintun|sing-?box|v2ray|warp|parallels|orbstack|\bmeta\b|clash|mihomo|utun|\btun\d*\b|\btap\d*\b/i;

export function detectPrimaryLanIpv4(): string {
  const interfaces = os.networkInterfaces();
  let bestAddress: string | null = null;
  let bestScore = Number.POSITIVE_INFINITY;

  for (const [name, list] of Object.entries(interfaces)) {
    if (!list) continue;
    const isVirtual = VIRTUAL_ADAPTER_PATTERN.test(name);
    for (const addr of list) {
      if (addr.internal || (addr.family !== 'IPv4' && String(addr.family) !== '4') || !addr.address) {
        continue;
      }
      const ip = addr.address;
      // 跳过 APIPA (169.254.0.0/16) 与 TUN/Fake-IP 保留段 (198.18.0.0/15)
      if (ip.startsWith('169.254.') || /^198\.1[89]\./.test(ip)) {
        continue;
      }
      let tier: number;
      if (ip.startsWith('192.168.')) {
        tier = 0;
      } else if (ip.startsWith('10.')) {
        tier = 1;
      } else if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(ip)) {
        tier = 2;
      } else {
        tier = 3;
      }
      const score = (isVirtual ? 10 : 0) + tier;
      if (score < bestScore) {
        bestScore = score;
        bestAddress = ip;
      }
    }
  }
  return bestAddress ?? '127.0.0.1';
}

function sanitizeWaterRecordForMerge(raw: Record<string, unknown>): Partial<DailyWater> {
  const cloned = cloneJson(raw);
  for (const field of WATER_RECORD_STRING_FIELDS) {
    const val = cloned[field];
    if (typeof val === 'string') {
      const trimmed = val.trim();
      if (trimmed) {
        cloned[field] = trimmed;
      } else {
        delete cloned[field];
      }
    } else if (val !== undefined && val !== null) {
      delete cloned[field];
    }
  }
  if (cloned.intakes !== undefined) {
    if (Array.isArray(cloned.intakes)) {
      cloned.intakes = cloned.intakes
        .filter((item): item is Record<string, unknown> => isPlainRecord(item))
        .map((intake) => {
          const cleanIntake = { ...intake };
          for (const field of WATER_INTAKE_STRING_FIELDS) {
            const val = cleanIntake[field];
            if (typeof val === 'string') {
              const trimmed = val.trim();
              if (trimmed) {
                cleanIntake[field] = trimmed;
              } else {
                delete cleanIntake[field];
              }
            } else if (val !== undefined && val !== null) {
              delete cleanIntake[field];
            }
          }
          return cleanIntake;
        });
    } else {
      delete cloned.intakes;
    }
  }
  return cloned as Partial<DailyWater>;
}

const COMPANION_SAFE_KEYS = [
  'useCustomName',
  'customName',
  'tone',
  'nameUsage',
  'lateNightCare',
  'focusCare',
] as const;

const SCHEDULE_SAFE_KEYS = [
  'startHour',
  'endHour',
  'startOfWeek',
  'dayStartHour',
  'timeFormat',
  'dateFormat',
  'dateSeparator',
] as const;

const POMODORO_SAFE_KEYS = [
  'enabled',
  'rounds',
  'shortBreakMinutes',
  'longBreakMinutes',
  'sets',
  'autoStartNext',
] as const;

const FOCUS_DISPLAY_SAFE_KEYS = [
  'clockMode',
  'clockHourCycle',
  'showClockSeconds',
  'fontFamily',
  'timeSize',
] as const;

const NOTIFICATION_DAILY_SUMMARY_SAFE_KEYS = ['enabled', 'time'] as const;
const NOTIFICATION_FOCUS_REMINDER_SAFE_KEYS = ['enabled', 'interval'] as const;
const DIET_SAFE_KEYS = ['dailyWaterGoal'] as const;
const DAILY_SUMMARY_SECTION_SAFE_KEYS = [
  'sleep',
  'focus',
  'diet',
  'journal',
  'tasks',
  'projectProgress',
  'habits',
  'tomorrowTasks',
] as const;

function pickAllowedFields<T extends object>(
  raw: Record<string, unknown>,
  keys: readonly (keyof T & string)[],
): Partial<T> {
  const out: Partial<T> = {};
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(raw, key) && raw[key] !== undefined) {
      (out as Record<string, unknown>)[key] = cloneJson(raw[key]);
    }
  }
  return out;
}

function extractSafeUserSettings(
  settings: AppSettings | LanSyncSettingsPayload | null | undefined,
): LanSyncSettingsPayload | undefined {
  if (!isPlainRecord(settings)) {
    return undefined;
  }
  const rawRecord = settings as unknown as Record<string, unknown>;
  const general = isPlainRecord(rawRecord.general) ? rawRecord.general : undefined;
  const companion = isPlainRecord(rawRecord.companion) ? rawRecord.companion : undefined;
  const schedule = isPlainRecord(rawRecord.schedule) ? rawRecord.schedule : undefined;
  const focus = isPlainRecord(rawRecord.focus) ? rawRecord.focus : undefined;
  const notifications = isPlainRecord(rawRecord.notifications) ? rawRecord.notifications : undefined;
  const diet = isPlainRecord(rawRecord.diet) ? rawRecord.diet : undefined;
  const dailySummary = isPlainRecord(rawRecord.dailySummary) ? rawRecord.dailySummary : undefined;
  const iface = isPlainRecord(rawRecord.interface) ? rawRecord.interface : undefined;
  const ai = isPlainRecord(rawRecord.ai) ? rawRecord.ai : undefined;

  const out: LanSyncSettingsPayload = {};

  if (general) {
    let safeGreetings: Record<string, string> | undefined;
    if (isPlainRecord(general.greetings)) {
      const cleaned: Record<string, string> = {};
      for (const [k, v] of Object.entries(general.greetings)) {
        if (!DANGEROUS_OBJECT_KEYS.has(k) && typeof v === 'string') {
          cleaned[k] = v;
        }
      }
      safeGreetings = cleaned;
    }
    const safeGeneral: NonNullable<LanSyncSettingsPayload['general']> = {
      ...(typeof general.username === 'string' && general.username.length > 0
        ? { username: general.username }
        : {}),
      ...(typeof general.avatar === 'string' || general.avatar === null
        ? { avatar: general.avatar as AppSettings['general']['avatar'] }
        : {}),
      ...(typeof general.theme === 'string' && ALLOWED_THEME_MODES.has(general.theme)
        ? { theme: general.theme as AppSettings['general']['theme'] }
        : {}),
      ...(typeof general.signature === 'string' ? { signature: general.signature } : {}),
      ...(safeGreetings !== undefined ? { greetings: safeGreetings } : {}),
    };
    if (Object.keys(safeGeneral).length > 0) {
      out.general = safeGeneral;
    }
  }
  if (companion) {
    const picked = pickAllowedFields<AppSettings['companion']>(companion, COMPANION_SAFE_KEYS);
    if (Object.keys(picked).length > 0) {
      out.companion = picked;
    }
  }
  if (schedule) {
    const picked = pickAllowedFields<AppSettings['schedule']>(schedule, SCHEDULE_SAFE_KEYS);
    if (Object.keys(picked).length > 0) {
      out.schedule = picked;
    }
  }
  if (focus) {
    const pomodoro = isPlainRecord(focus.pomodoro)
      ? pickAllowedFields<AppSettings['focus']['pomodoro']>(focus.pomodoro, POMODORO_SAFE_KEYS)
      : undefined;
    const display = isPlainRecord(focus.display)
      ? pickAllowedFields<AppSettings['focus']['display']>(focus.display, FOCUS_DISPLAY_SAFE_KEYS)
      : undefined;
    const safeFocus: NonNullable<LanSyncSettingsPayload['focus']> = {
      ...(focus.defaultDuration !== undefined
        ? { defaultDuration: focus.defaultDuration as AppSettings['focus']['defaultDuration'] }
        : {}),
      ...(focus.allowManualEntry !== undefined
        ? { allowManualEntry: focus.allowManualEntry as AppSettings['focus']['allowManualEntry'] }
        : {}),
      ...(pomodoro && Object.keys(pomodoro).length > 0 ? { pomodoro } : {}),
      ...(display && Object.keys(display).length > 0 ? { display } : {}),
    };
    if (Object.keys(safeFocus).length > 0) {
      out.focus = safeFocus;
    }
  }
  if (notifications) {
    const dailySummaryNotif = isPlainRecord(notifications.dailySummary)
      ? pickAllowedFields<AppSettings['notifications']['dailySummary']>(
          notifications.dailySummary,
          NOTIFICATION_DAILY_SUMMARY_SAFE_KEYS,
        )
      : undefined;
    const focusReminder = isPlainRecord(notifications.focusReminder)
      ? pickAllowedFields<AppSettings['notifications']['focusReminder']>(
          notifications.focusReminder,
          NOTIFICATION_FOCUS_REMINDER_SAFE_KEYS,
        )
      : undefined;
    const safeNotifications: NonNullable<LanSyncSettingsPayload['notifications']> = {
      ...(dailySummaryNotif && Object.keys(dailySummaryNotif).length > 0
        ? { dailySummary: dailySummaryNotif }
        : {}),
      ...(focusReminder && Object.keys(focusReminder).length > 0 ? { focusReminder } : {}),
    };
    if (Object.keys(safeNotifications).length > 0) {
      out.notifications = safeNotifications;
    }
  }
  if (diet) {
    const picked = pickAllowedFields<AppSettings['diet']>(diet, DIET_SAFE_KEYS);
    if (Object.keys(picked).length > 0) {
      out.diet = picked;
    }
  }
  if (dailySummary) {
    const sections = isPlainRecord(dailySummary.sections)
      ? pickAllowedFields<AppSettings['dailySummary']['sections']>(
          dailySummary.sections,
          DAILY_SUMMARY_SECTION_SAFE_KEYS,
        )
      : undefined;
    let journalTemplates: Partial<AppSettings['dailySummary']['journalTemplates']> | undefined;
    if (isPlainRecord(dailySummary.journalTemplates)) {
      const jt = dailySummary.journalTemplates;
      const safeJt: Partial<NonNullable<AppSettings['dailySummary']['journalTemplates']>> = {};
      if (Array.isArray(jt.customTemplates)) {
        safeJt.customTemplates = cloneJson(
          jt.customTemplates,
        ) as NonNullable<AppSettings['dailySummary']['journalTemplates']>['customTemplates'];
      }
      if (
        jt.defaultTemplateId === null
        || (typeof jt.defaultTemplateId === 'string' && jt.defaultTemplateId.trim().length > 0)
      ) {
        safeJt.defaultTemplateId =
          typeof jt.defaultTemplateId === 'string' ? jt.defaultTemplateId.trim() : null;
      }
      if (typeof jt.autoApplyOnNewDay === 'boolean') {
        safeJt.autoApplyOnNewDay = jt.autoApplyOnNewDay;
      }
      if (typeof jt.migratedFromLegacy === 'boolean') {
        safeJt.migratedFromLegacy = jt.migratedFromLegacy;
      }
      if (typeof jt.updatedAt === 'string' && jt.updatedAt.trim().length > 0) {
        safeJt.updatedAt = jt.updatedAt.trim();
      }
      if (Object.keys(safeJt).length > 0) {
        if (jt.version === 2) {
          safeJt.version = 2;
        }
        journalTemplates = safeJt;
      }
    }
    const safeDailySummary: NonNullable<LanSyncSettingsPayload['dailySummary']> = {
      ...(sections && Object.keys(sections).length > 0 ? { sections } : {}),
      ...(journalTemplates ? { journalTemplates } : {}),
    };
    if (Object.keys(safeDailySummary).length > 0) {
      out.dailySummary = safeDailySummary;
    }
  }
  if (iface) {
    const safeThemeAccent =
      typeof iface.themeAccent === 'string' && ALLOWED_THEME_MODES.has(iface.themeAccent)
        ? (iface.themeAccent as AppSettings['interface']['themeAccent'])
        : undefined;
    if (safeThemeAccent !== undefined || iface.colorModePref !== undefined) {
      out.interface = {
        ...(safeThemeAccent !== undefined ? { themeAccent: safeThemeAccent } : {}),
        ...(iface.colorModePref !== undefined
          ? { colorModePref: iface.colorModePref as AppSettings['interface']['colorModePref'] }
          : {}),
      };
    }
  }
  if (ai && (ai.allowWellnessWrites !== undefined || ai.replyLength !== undefined)) {
    out.ai = {
      ...(ai.allowWellnessWrites !== undefined
        ? { allowWellnessWrites: ai.allowWellnessWrites as AppSettings['ai']['allowWellnessWrites'] }
        : {}),
      ...(ai.replyLength !== undefined
        ? { replyLength: ai.replyLength as AppSettings['ai']['replyLength'] }
        : {}),
    };
  }

  return out;
}

export function mergeSafeUserSettings(
  baseSettings: AppSettings,
  incomingRaw: AppSettings | LanSyncSettingsPayload,
): AppSettings {
  const safeIncoming = extractSafeUserSettings(incomingRaw);
  if (!safeIncoming) {
    return baseSettings;
  }

  const safePatch: AppSettingsPatch = {};

  if (safeIncoming.general) {
    const generalPatch: NonNullable<AppSettingsPatch['general']> = {};
    if (typeof safeIncoming.general.username === 'string' && safeIncoming.general.username.length > 0) {
      generalPatch.username = safeIncoming.general.username;
    }
    if (typeof safeIncoming.general.avatar === 'string' || safeIncoming.general.avatar === null) {
      generalPatch.avatar = safeIncoming.general.avatar;
    }
    if (safeIncoming.general.theme !== undefined) {
      generalPatch.theme = safeIncoming.general.theme;
    }
    if (typeof safeIncoming.general.signature === 'string') {
      generalPatch.signature = safeIncoming.general.signature;
    }
    if (safeIncoming.general.greetings !== undefined) {
      const mergedGreetings: Record<string, string> = { ...(baseSettings.general?.greetings ?? {}) };
      let hasValidGreeting = false;
      for (const [k, v] of Object.entries(safeIncoming.general.greetings)) {
        if (!DANGEROUS_OBJECT_KEYS.has(k) && typeof v === 'string') {
          mergedGreetings[k] = v;
          hasValidGreeting = true;
        }
      }
      if (hasValidGreeting) {
        generalPatch.greetings = mergedGreetings;
      }
    }
    if (Object.keys(generalPatch).length > 0) {
      safePatch.general = generalPatch;
    }
  }

  if (safeIncoming.companion && Object.keys(safeIncoming.companion).length > 0) {
    safePatch.companion = safeIncoming.companion;
  }

  if (safeIncoming.schedule && Object.keys(safeIncoming.schedule).length > 0) {
    safePatch.schedule = safeIncoming.schedule;
  }

  if (safeIncoming.focus) {
    const focusPatch: NonNullable<AppSettingsPatch['focus']> = {};
    if (safeIncoming.focus.defaultDuration !== undefined) {
      focusPatch.defaultDuration = safeIncoming.focus.defaultDuration;
    }
    if (safeIncoming.focus.allowManualEntry !== undefined) {
      focusPatch.allowManualEntry = safeIncoming.focus.allowManualEntry;
    }
    if (safeIncoming.focus.pomodoro) {
      const p = safeIncoming.focus.pomodoro;
      const pomodoroPatch: Partial<AppSettings['focus']['pomodoro']> = {};
      if (typeof p.enabled === 'boolean') {
        pomodoroPatch.enabled = p.enabled;
      }
      if (typeof p.rounds === 'number' && Number.isFinite(p.rounds)) {
        pomodoroPatch.rounds = p.rounds;
      }
      if (typeof p.shortBreakMinutes === 'number' && Number.isFinite(p.shortBreakMinutes)) {
        pomodoroPatch.shortBreakMinutes = p.shortBreakMinutes;
      }
      if (typeof p.longBreakMinutes === 'number' && Number.isFinite(p.longBreakMinutes)) {
        pomodoroPatch.longBreakMinutes = p.longBreakMinutes;
      }
      if (typeof p.sets === 'number' && Number.isFinite(p.sets)) {
        pomodoroPatch.sets = p.sets;
      }
      if (typeof p.autoStartNext === 'boolean') {
        pomodoroPatch.autoStartNext = p.autoStartNext;
      }
      if (Object.keys(pomodoroPatch).length > 0) {
        focusPatch.pomodoro = pomodoroPatch;
      }
    }
    if (safeIncoming.focus.display && Object.keys(safeIncoming.focus.display).length > 0) {
      focusPatch.display = safeIncoming.focus.display;
    }
    if (Object.keys(focusPatch).length > 0) {
      safePatch.focus = focusPatch;
    }
  }

  if (safeIncoming.notifications) {
    const notificationsPatch: NonNullable<AppSettingsPatch['notifications']> = {};
    if (
      safeIncoming.notifications.dailySummary
      && Object.keys(safeIncoming.notifications.dailySummary).length > 0
    ) {
      notificationsPatch.dailySummary = safeIncoming.notifications.dailySummary;
    }
    if (
      safeIncoming.notifications.focusReminder
      && Object.keys(safeIncoming.notifications.focusReminder).length > 0
    ) {
      notificationsPatch.focusReminder = safeIncoming.notifications.focusReminder;
    }
    if (Object.keys(notificationsPatch).length > 0) {
      safePatch.notifications = notificationsPatch;
    }
  }

  if (safeIncoming.diet && Object.keys(safeIncoming.diet).length > 0) {
    safePatch.diet = safeIncoming.diet;
  }

  if (safeIncoming.dailySummary) {
    const dailySummaryPatch: NonNullable<AppSettingsPatch['dailySummary']> = {};
    if (
      safeIncoming.dailySummary.sections
      && Object.keys(safeIncoming.dailySummary.sections).length > 0
    ) {
      dailySummaryPatch.sections = safeIncoming.dailySummary.sections;
    }
    const incomingJt = safeIncoming.dailySummary.journalTemplates;
    if (incomingJt) {
      const baseJt = baseSettings.dailySummary?.journalTemplates;
      const hasCustomTemplates = Array.isArray(incomingJt.customTemplates);
      const hasValidDefaultId =
        incomingJt.defaultTemplateId === null
        || (typeof incomingJt.defaultTemplateId === 'string'
          && incomingJt.defaultTemplateId.trim().length > 0);
      const hasAutoApply = typeof incomingJt.autoApplyOnNewDay === 'boolean';
      const hasMigrated = typeof incomingJt.migratedFromLegacy === 'boolean';
      const hasUpdatedAt =
        typeof incomingJt.updatedAt === 'string' && incomingJt.updatedAt.trim().length > 0;
      if (hasCustomTemplates || hasValidDefaultId || hasAutoApply || hasMigrated || hasUpdatedAt) {
        dailySummaryPatch.journalTemplates = {
          version: 2,
          customTemplates: hasCustomTemplates
            ? incomingJt.customTemplates!
            : (baseJt?.customTemplates ?? []),
          defaultTemplateId: hasValidDefaultId
            ? (typeof incomingJt.defaultTemplateId === 'string'
                ? incomingJt.defaultTemplateId.trim()
                : null)
            : (baseJt?.defaultTemplateId ?? null),
          autoApplyOnNewDay: hasAutoApply
            ? incomingJt.autoApplyOnNewDay!
            : (baseJt ? baseJt.autoApplyOnNewDay !== false : true),
          ...(hasMigrated
            ? { migratedFromLegacy: incomingJt.migratedFromLegacy }
            : (baseJt?.migratedFromLegacy !== undefined
                ? { migratedFromLegacy: baseJt.migratedFromLegacy }
                : {})),
          ...(hasUpdatedAt
            ? { updatedAt: incomingJt.updatedAt!.trim() }
            : (baseJt?.updatedAt ? { updatedAt: baseJt.updatedAt } : {})),
        };
      }
    }
    if (Object.keys(dailySummaryPatch).length > 0) {
      safePatch.dailySummary = dailySummaryPatch;
    }
  }

  if (safeIncoming.interface && Object.keys(safeIncoming.interface).length > 0) {
    safePatch.interface = safeIncoming.interface;
  }

  if (safeIncoming.ai && Object.keys(safeIncoming.ai).length > 0) {
    safePatch.ai = safeIncoming.ai;
  }

  return mergeSettingsPatch(baseSettings, safePatch);
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
): void {
  if (res.writableEnded || res.destroyed) {
    return;
  }
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload, 'utf8'),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(payload);
}

export function destroyReqAfterResponse(req: IncomingMessage, res: ServerResponse): void {
  if (res.destroyed || res.writableFinished) {
    req.destroy();
    return;
  }
  const cleanup = (): void => {
    res.removeListener('finish', cleanup);
    res.removeListener('close', cleanup);
    req.destroy();
  };
  res.once('finish', cleanup);
  res.once('close', cleanup);
}

async function readJsonBody(
  req: IncomingMessage,
  bodyReadTimeoutMs = BODY_READ_TIMEOUT_MS,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  return new Promise<unknown>((resolve, reject) => {
    let settled = false;
    const cleanupListeners = (): void => {
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
      req.removeListener('close', onClose);
    };
    const finishReject = (err: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanupListeners();
      reject(err);
    };

    const timer = setTimeout(() => {
      req.pause();
      finishReject(new Error('REQUEST_TIMEOUT'));
    }, bodyReadTimeoutMs);

    const onData = (chunk: Buffer | string): void => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      totalBytes += buf.length;
      if (totalBytes > MAX_JSON_BODY_BYTES) {
        req.pause();
        finishReject(new Error('PAYLOAD_TOO_LARGE'));
        return;
      }
      chunks.push(buf);
    };

    const onEnd = (): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      cleanupListeners();
      if (totalBytes === 0) {
        resolve({});
        return;
      }
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(JSON.parse(raw) as unknown);
      } catch (err) {
        reject(err);
      }
    };

    const onError = (err: Error): void => {
      finishReject(err);
    };

    const onClose = (): void => {
      if (!req.complete && !settled) {
        finishReject(new Error('REQUEST_ABORTED'));
      }
    };

    req.on('data', onData);
    req.once('end', onEnd);
    req.once('error', onError);
    req.once('close', onClose);
  });
}

function extractBearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (typeof header !== 'string') {
    return null;
  }
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim() ?? '';
  return token.length > 0 ? token : null;
}

function mergeArrayCollectionLww(
  collection: LanSyncArrayCollectionKey,
  localRaw: unknown[],
  incomingRaw: unknown[],
  defaultWaterGoal = DEFAULT_SETTINGS.diet.dailyWaterGoal,
): { merged: unknown[]; appliedCount: number } {
  const byId = new Map<string, SyncEntityLike>();
  const waterIdOwner = new Map<string, string | symbol>();
  const anonymous: unknown[] = [];
  let appliedCount = 0;

  const allocateUniqueWaterId = (dateKey: string, preferredId?: string): string => {
    const trimmedPreferred = typeof preferredId === 'string' ? preferredId.trim() : '';
    if (trimmedPreferred) {
      const owner = waterIdOwner.get(trimmedPreferred);
      if (!owner || owner === dateKey) {
        return trimmedPreferred;
      }
    }
    const canonical = createWaterRecordId(dateKey);
    const canonicalOwner = waterIdOwner.get(canonical);
    if (!canonicalOwner || canonicalOwner === dateKey) {
      return canonical;
    }
    let suffix = 2;
    while (true) {
      const candidate = `${canonical}:${suffix}`;
      const owner = waterIdOwner.get(candidate);
      if (!owner || owner === dateKey) {
        return candidate;
      }
      suffix += 1;
    }
  };

  if (collection === 'waterRecords') {
    for (const item of localRaw) {
      if (!isPlainRecord(item)) {
        continue;
      }
      const rawDate = item.date;
      if (typeof rawDate === 'string' && rawDate.trim().length > 0) {
        continue;
      }
      const rawId = item.id;
      if (typeof rawId === 'string' && rawId.trim().length > 0) {
        waterIdOwner.set(rawId.trim(), WATER_ANONYMOUS_OWNER);
      } else if (typeof rawId === 'number' && Number.isFinite(rawId)) {
        waterIdOwner.set(String(rawId), WATER_ANONYMOUS_OWNER);
      }
    }
  }

  for (const item of localRaw) {
    if (!isPlainRecord(item)) {
      anonymous.push(item);
      continue;
    }
    const entity = item as SyncEntityLike;
    const key =
      collection === 'waterRecords'
        ? (typeof entity.date === 'string' ? entity.date.trim() : '')
        : entity.id;
    if (typeof key !== 'string' || !key.trim()) {
      anonymous.push(item);
      continue;
    }
    const normalizedKey = key.trim();
    const existingLocal = byId.get(normalizedKey);
    if (collection === 'waterRecords') {
      const sanitizedEntity = sanitizeWaterRecordForMerge(entity as Record<string, unknown>);
      if (existingLocal) {
        const mergedLocal = mergeWaterRecords(
          sanitizeWaterRecordForMerge(existingLocal as Record<string, unknown>),
          sanitizedEntity,
          defaultWaterGoal,
        );
        byId.set(normalizedKey, mergedLocal as unknown as SyncEntityLike);
        waterIdOwner.set(mergedLocal.id, normalizedKey);
      } else {
        const normalizedLocal = mergeWaterRecords(null, sanitizedEntity, defaultWaterGoal);
        const owner = waterIdOwner.get(normalizedLocal.id);
        const finalLocal =
          owner && owner !== normalizedKey
            ? { ...normalizedLocal, id: allocateUniqueWaterId(normalizedKey) }
            : normalizedLocal;
        byId.set(normalizedKey, finalLocal as unknown as SyncEntityLike);
        waterIdOwner.set(finalLocal.id, normalizedKey);
      }
    } else {
      const clonedEntity = cloneJson(entity);
      clonedEntity.id = normalizedKey;
      if (collection === 'focusLogs' && typeof clonedEntity.date === 'string' && clonedEntity.date.trim()) {
        clonedEntity.date = clonedEntity.date.trim();
      }
      if (!existingLocal || shouldIncomingEntityWin(collection, existingLocal, clonedEntity)) {
        byId.set(normalizedKey, clonedEntity);
      }
    }
  }

  for (const item of incomingRaw) {
    if (!isPlainRecord(item)) {
      continue;
    }
    const incoming = cloneJson(item) as SyncEntityLike;
    const key =
      collection === 'waterRecords'
        ? (typeof incoming.date === 'string' ? incoming.date.trim() : '')
        : incoming.id;
    if (typeof key !== 'string' || !key.trim()) {
      continue;
    }
    const normalizedKey = key.trim();
    if (collection === 'waterRecords' && !isValidCalendarDate(normalizedKey)) {
      continue;
    }
    if (collection === 'focusLogs') {
      if (typeof incoming.date !== 'string' || !isValidCalendarDate(incoming.date.trim())) {
        continue;
      }
      const incomingDuration = (incoming as Record<string, unknown>).duration;
      if (
        incomingDuration !== undefined &&
        (typeof incomingDuration !== 'number' || !Number.isFinite(incomingDuration) || incomingDuration < 0)
      ) {
        continue;
      }
      incoming.date = incoming.date.trim();
    }

    const existing = byId.get(normalizedKey);
    if (!existing) {
      if (collection === 'waterRecords') {
        const candidate = mergeWaterRecords(
          null,
          sanitizeWaterRecordForMerge(incoming as Record<string, unknown>),
          defaultWaterGoal,
        );
        const resolvedId = allocateUniqueWaterId(normalizedKey, candidate.id);
        const finalCandidate =
          resolvedId === candidate.id ? candidate : { ...candidate, id: resolvedId };
        byId.set(normalizedKey, finalCandidate as unknown as SyncEntityLike);
        waterIdOwner.set(finalCandidate.id, normalizedKey);
      } else {
        incoming.id = normalizedKey;
        byId.set(normalizedKey, incoming);
      }
      appliedCount += 1;
      continue;
    }

    if (collection === 'waterRecords') {
      const mergedWater = mergeWaterRecords(
        sanitizeWaterRecordForMerge(existing as Record<string, unknown>),
        sanitizeWaterRecordForMerge(incoming as Record<string, unknown>),
        defaultWaterGoal,
      );
      if (JSON.stringify(mergedWater) !== JSON.stringify(existing)) {
        byId.set(normalizedKey, mergedWater as unknown as SyncEntityLike);
        waterIdOwner.set(mergedWater.id, normalizedKey);
        appliedCount += 1;
      }
      continue;
    }

    incoming.id = normalizedKey;
    if (shouldIncomingEntityWin(collection, existing, incoming)) {
      byId.set(normalizedKey, incoming);
      appliedCount += 1;
    }
  }

  return {
    merged: [...anonymous, ...Array.from(byId.values())],
    appliedCount,
  };
}

function mergeJournalsLww(
  localJournals: Record<string, DailyJournal>,
  incomingJournals: Record<string, DailyJournal>,
): { merged: Record<string, DailyJournal>; changedDates: string[] } {
  const merged: Record<string, DailyJournal> = Object.create(null) as Record<string, DailyJournal>;
  for (const [rawDate, entry] of Object.entries(localJournals)) {
    if (DANGEROUS_OBJECT_KEYS.has(rawDate) || !isPlainRecord(entry)) {
      continue;
    }
    const normalizedDate = rawDate.trim();
    if (!normalizedDate || DANGEROUS_OBJECT_KEYS.has(normalizedDate)) {
      continue;
    }
    const clonedEntry = cloneJson(entry) as DailyJournal;
    clonedEntry.date = normalizedDate;
    if (!Object.prototype.hasOwnProperty.call(merged, normalizedDate)) {
      merged[normalizedDate] = clonedEntry;
    } else if (compareIsoTimestamps(clonedEntry.updatedAt, merged[normalizedDate].updatedAt) > 0) {
      merged[normalizedDate] = clonedEntry;
    }
  }
  const changedDateSet = new Set<string>();

  for (const [rawDate, incoming] of Object.entries(incomingJournals)) {
    if (DANGEROUS_OBJECT_KEYS.has(rawDate) || !isPlainRecord(incoming)) {
      continue;
    }
    const normalizedDate = rawDate.trim();
    if (DANGEROUS_OBJECT_KEYS.has(normalizedDate) || !isValidCalendarDate(normalizedDate)) {
      continue;
    }
    const clonedIncoming = cloneJson(incoming) as DailyJournal;
    clonedIncoming.date = normalizedDate;
    const hasExisting = Object.prototype.hasOwnProperty.call(merged, normalizedDate);
    if (!hasExisting) {
      merged[normalizedDate] = clonedIncoming;
      changedDateSet.add(normalizedDate);
      continue;
    }
    const existing = merged[normalizedDate];
    if (compareIsoTimestamps(clonedIncoming.updatedAt, existing.updatedAt) > 0) {
      merged[normalizedDate] = clonedIncoming;
      changedDateSet.add(normalizedDate);
    }
  }

  return { merged, changedDates: Array.from(changedDateSet) };
}

export function mergeAiV2Lww(
  localAi: LanSyncAiV2Payload,
  incomingAi: LanSyncAiV2Payload,
): { merged: LanSyncAiV2Payload; appliedCount: number } {
  let appliedCount = 0;

  // 1. user_profile_fields — 权威等级单调偏序（user_locked > user_edited > ai_inferred）+ 同级 LWW，满足交换律
  const profileMap = new Map<
    string,
    NonNullable<LanSyncAiV2Payload['userProfileFields']>[number]
  >();
  for (const item of Array.isArray(localAi?.userProfileFields) ? localAi.userProfileFields : []) {
    if (!isValidAiV2Record('userProfileFields', item)) {
      continue;
    }
    const field = item as unknown as NonNullable<LanSyncAiV2Payload['userProfileFields']>[number];
    profileMap.set(field.fieldKey, cloneJson(field));
  }
  for (const rawIncoming of Array.isArray(incomingAi?.userProfileFields) ? incomingAi.userProfileFields : []) {
    if (
      !isValidAiV2Record('userProfileFields', rawIncoming)
      || validateAiV2ItemEnums('userProfileFields', rawIncoming) !== null
    ) {
      continue;
    }
    const incoming = rawIncoming as unknown as NonNullable<
      LanSyncAiV2Payload['userProfileFields']
    >[number];
    const existing = profileMap.get(incoming.fieldKey);
    if (!existing) {
      profileMap.set(incoming.fieldKey, cloneJson(incoming));
      appliedCount += 1;
      continue;
    }
    const incomingRank = AI_V2_PROFILE_AUTHORITY_RANK.get(incoming.authority)!;
    const existingRank = AI_V2_PROFILE_AUTHORITY_RANK.get(existing.authority) ?? -1;
    if (incomingRank < existingRank) {
      continue;
    }
    if (
      incomingRank > existingRank
      || compareIsoTimestamps(incoming.updatedAt, existing.updatedAt) > 0
    ) {
      profileMap.set(incoming.fieldKey, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  // 2. profile_revision_proposals — 已决议状态单调优先于 pending（无视时钟偏移），同阶段按时间戳 LWW，满足交换律
  const proposalMap = new Map<
    string,
    NonNullable<LanSyncAiV2Payload['profileRevisionProposals']>[number]
  >();
  for (const item of Array.isArray(localAi?.profileRevisionProposals) ? localAi.profileRevisionProposals : []) {
    if (!isValidAiV2Record('profileRevisionProposals', item)) {
      continue;
    }
    const prop = item as unknown as NonNullable<
      LanSyncAiV2Payload['profileRevisionProposals']
    >[number];
    proposalMap.set(prop.id, cloneJson(prop));
  }
  for (const rawIncoming of Array.isArray(incomingAi?.profileRevisionProposals) ? incomingAi.profileRevisionProposals : []) {
    if (
      !isValidAiV2Record('profileRevisionProposals', rawIncoming)
      || validateAiV2ItemEnums('profileRevisionProposals', rawIncoming) !== null
    ) {
      continue;
    }
    const incoming = rawIncoming as unknown as NonNullable<
      LanSyncAiV2Payload['profileRevisionProposals']
    >[number];
    const existing = proposalMap.get(incoming.id);
    if (!existing) {
      proposalMap.set(incoming.id, cloneJson(incoming));
      appliedCount += 1;
      continue;
    }
    const existingIsResolved = AI_V2_RESOLVED_PROPOSAL_STATUSES.has(existing.status);
    const incomingIsResolved = AI_V2_RESOLVED_PROPOSAL_STATUSES.has(incoming.status);
    if (existingIsResolved && !incomingIsResolved) {
      continue;
    }
    if (!existingIsResolved && incomingIsResolved) {
      proposalMap.set(incoming.id, cloneJson(incoming));
      appliedCount += 1;
      continue;
    }
    const incomingTs = pickLatestIso(incoming.resolvedAt, incoming.createdAt);
    const existingTs = pickLatestIso(existing.resolvedAt, existing.createdAt);
    if (compareIsoTimestamps(incomingTs, existingTs) > 0) {
      proposalMap.set(incoming.id, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  // 3. memory_items — 包含 invalidAt，同时间戳单调优先 deleted(3) > invalidated(2) > archived(1) > active(0)
  const memoryLifecycleRank = (mem: {
    deletedAt?: string | null;
    invalidAt?: string | null;
    status?: string | null;
  }): number => {
    if (isSoftDeleted(mem.deletedAt)) return 3;
    if (mem.status === 'invalidated' || isSoftDeleted(mem.invalidAt)) return 2;
    if (mem.status === 'archived') return 1;
    return 0;
  };
  const memoryMap = new Map<string, LanSyncMemoryItemRecord>();
  for (const item of Array.isArray(localAi?.memoryItems) ? localAi.memoryItems : []) {
    if (!isValidAiV2Record('memoryItems', item)) {
      continue;
    }
    const mem = item as unknown as LanSyncMemoryItemRecord;
    memoryMap.set(mem.id, cloneJson(mem));
  }
  for (const rawIncoming of Array.isArray(incomingAi?.memoryItems) ? incomingAi.memoryItems : []) {
    if (
      !isValidAiV2Record('memoryItems', rawIncoming)
      || validateAiV2ItemEnums('memoryItems', rawIncoming) !== null
    ) {
      continue;
    }
    const incoming = rawIncoming as unknown as LanSyncMemoryItemRecord;
    const existing = memoryMap.get(incoming.id);
    if (!existing) {
      memoryMap.set(incoming.id, cloneJson(incoming));
      appliedCount += 1;
      continue;
    }
    const incomingTs = pickLatestIso(
      incoming.deletedAt,
      incoming.invalidAt,
      incoming.lastConfirmedAt,
      incoming.createdAt,
    );
    const existingTs = pickLatestIso(
      existing.deletedAt,
      existing.invalidAt,
      existing.lastConfirmedAt,
      existing.createdAt,
    );
    const cmp = compareIsoTimestamps(incomingTs, existingTs);
    const incomingRank = memoryLifecycleRank(incoming);
    const existingRank = memoryLifecycleRank(existing);
    if (
      cmp > 0
      || (cmp === 0
        && (incomingRank > existingRank
          || (incomingRank === 2
            && existingRank === 2
            && !isNonEmptyString(existing.supersededBy)
            && isNonEmptyString(incoming.supersededBy))))
    ) {
      memoryMap.set(incoming.id, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  // 4. memory_provenance（并集去重）
  const provMap = new Map<string, LanSyncMemoryProvenanceRecord>();
  const provKey = (item: LanSyncMemoryProvenanceRecord): string =>
    `${item.memoryId}|${item.sourceType}|${item.sourceId}|${item.sourceDate}`;
  for (const item of Array.isArray(localAi?.memoryProvenance) ? localAi.memoryProvenance : []) {
    if (!isValidAiV2Record('memoryProvenance', item)) {
      continue;
    }
    const prov = item as unknown as LanSyncMemoryProvenanceRecord;
    provMap.set(provKey(prov), cloneJson(prov));
  }
  for (const rawIncoming of Array.isArray(incomingAi?.memoryProvenance) ? incomingAi.memoryProvenance : []) {
    if (
      !isValidAiV2Record('memoryProvenance', rawIncoming)
      || validateAiV2ItemEnums('memoryProvenance', rawIncoming) !== null
    ) {
      continue;
    }
    const incoming = rawIncoming as unknown as LanSyncMemoryProvenanceRecord;
    const key = provKey(incoming);
    if (!provMap.has(key)) {
      provMap.set(key, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  // 5. memory_audit_log（并集去重，包含 actor）
  const auditMap = new Map<string, LanSyncMemoryAuditLogRecord>();
  const auditKey = (item: LanSyncMemoryAuditLogRecord): string =>
    `${item.targetTable}|${item.targetId}|${item.action}|${item.actor}|${item.createdAt}`;
  for (const item of Array.isArray(localAi?.memoryAuditLog) ? localAi.memoryAuditLog : []) {
    if (!isValidAiV2Record('memoryAuditLog', item)) {
      continue;
    }
    const audit = item as unknown as LanSyncMemoryAuditLogRecord;
    auditMap.set(auditKey(audit), cloneJson(audit));
  }
  for (const rawIncoming of Array.isArray(incomingAi?.memoryAuditLog) ? incomingAi.memoryAuditLog : []) {
    if (
      !isValidAiV2Record('memoryAuditLog', rawIncoming)
      || validateAiV2ItemEnums('memoryAuditLog', rawIncoming) !== null
    ) {
      continue;
    }
    const incoming = rawIncoming as unknown as LanSyncMemoryAuditLogRecord;
    const key = auditKey(incoming);
    if (!auditMap.has(key)) {
      auditMap.set(key, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  // 6. agent_pending_runs — 终态单调优先于 awaiting_approval（无视时钟偏移），同阶段按时间戳 LWW，满足交换律
  const runMap = new Map<string, LanSyncPendingRunRecord>();
  for (const item of Array.isArray(localAi?.agentPendingRuns) ? localAi.agentPendingRuns : []) {
    if (!isValidAiV2Record('agentPendingRuns', item)) {
      continue;
    }
    const run = item as unknown as LanSyncPendingRunRecord;
    runMap.set(run.runId, cloneJson(run));
  }
  for (const rawIncoming of Array.isArray(incomingAi?.agentPendingRuns) ? incomingAi.agentPendingRuns : []) {
    if (
      !isValidAiV2Record('agentPendingRuns', rawIncoming)
      || validateAiV2ItemEnums('agentPendingRuns', rawIncoming) !== null
    ) {
      continue;
    }
    const incoming = rawIncoming as unknown as LanSyncPendingRunRecord;
    const existing = runMap.get(incoming.runId);
    if (!existing) {
      runMap.set(incoming.runId, cloneJson(incoming));
      appliedCount += 1;
      continue;
    }
    const existingIsTerminal = AI_V2_TERMINAL_PENDING_RUN_STATUSES.has(existing.status);
    const incomingIsTerminal = AI_V2_TERMINAL_PENDING_RUN_STATUSES.has(incoming.status);
    if (existingIsTerminal && !incomingIsTerminal) {
      continue;
    }
    if (!existingIsTerminal && incomingIsTerminal) {
      runMap.set(incoming.runId, cloneJson(incoming));
      appliedCount += 1;
      continue;
    }
    if (compareIsoTimestamps(incoming.updatedAt, existing.updatedAt) > 0) {
      runMap.set(incoming.runId, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  return {
    merged: {
      userProfileFields: Array.from(profileMap.values()),
      profileRevisionProposals: Array.from(proposalMap.values()),
      memoryItems: Array.from(memoryMap.values()),
      memoryProvenance: Array.from(provMap.values()),
      memoryAuditLog: Array.from(auditMap.values()),
      agentPendingRuns: Array.from(runMap.values()),
    },
    appliedCount,
  };
}

function filterSinceCursor(
  snapshot: DBData,
  aiV2: LanSyncAiV2Payload | null,
  sinceCursor: string | null | undefined,
): { payload: LanSyncDatasetPayload; pulledCount: number } {
  const cursor = typeof sinceCursor === 'string' && sinceCursor.trim() ? sinceCursor.trim() : null;
  let pulledCount = 0;

  const collections: Partial<Record<LanSyncArrayCollectionKey, unknown[]>> = {};
  const snapshotRecord = snapshot as unknown as Record<string, unknown>;

  for (const col of MOBILE_LAN_SYNC_ARRAY_COLLECTIONS) {
    const raw = snapshotRecord[col];
    if (!Array.isArray(raw)) {
      continue;
    }
    const filtered = cursor
      ? raw.filter((item) => {
          if (!isPlainRecord(item)) return false;
          if (
            col === 'aiActionProposals'
            && typeof item.status === 'string'
            && item.status !== 'pending'
          ) {
            return true;
          }
          const ts = resolveEntityTimestamp(item as SyncEntityLike);
          // 缺失时间戳或与游标处于同一毫秒的本地记录也必须包含，防止静默漏同步
          return ts === null || compareIsoTimestamps(ts, cursor) >= 0;
        })
      : raw;
    if (filtered.length > 0) {
      const clonedItems = cloneJson(filtered);
      if (col === 'aiActionProposals') {
        for (const item of clonedItems) {
          if (!isPlainRecord(item)) {
            continue;
          }
          const proposal = item as SyncEntityLike;
          const monotonicTs = computeProposalMonotonicUpdatedAt(proposal);
          if (
            monotonicTs !== null
            && (!proposal.updatedAt || compareIsoTimestamps(monotonicTs, proposal.updatedAt) > 0)
          ) {
            proposal.updatedAt = monotonicTs;
          }
        }
      }
      collections[col] = clonedItems;
      pulledCount += clonedItems.length;
    }
  }

  const journals: Record<string, DailyJournal> = {};
  for (const [date, journal] of Object.entries(snapshot.journals ?? {})) {
    if (DANGEROUS_OBJECT_KEYS.has(date) || !isPlainRecord(journal)) continue;
    const ts = journal.updatedAt ?? null;
    if (!cursor || !ts || compareIsoTimestamps(ts, cursor) >= 0) {
      journals[date] = cloneJson(journal);
      pulledCount += 1;
    }
  }

  let settings: LanSyncSettingsPayload | undefined;
  const safeDesktopSettings = extractSafeUserSettings(snapshot.settings);
  // 始终下发安全 UserSettings，确保桌面端重启、首次配对或时钟偏移不会抑制设置同步；
  // 移动端通过三路叶子合并保证不会覆盖本机未冲突修改。
  if (safeDesktopSettings) {
    settings = safeDesktopSettings;
    pulledCount += 1;
  }

  const filteredAiV2: LanSyncAiV2Payload = {};
  if (aiV2) {
    const fields = (aiV2.userProfileFields ?? []).filter(
      (f) => !cursor || !f.updatedAt || compareIsoTimestamps(f.updatedAt, cursor) >= 0,
    );
    if (fields.length > 0) {
      filteredAiV2.userProfileFields = cloneJson(fields);
      pulledCount += fields.length;
    }

    const proposals = (aiV2.profileRevisionProposals ?? []).filter((p) => {
      if (!cursor) return true;
      const ts = pickLatestIso(p.resolvedAt, p.createdAt);
      return ts === null || compareIsoTimestamps(ts, cursor) >= 0;
    });
    if (proposals.length > 0) {
      filteredAiV2.profileRevisionProposals = cloneJson(proposals);
      pulledCount += proposals.length;
    }

    const memories = (aiV2.memoryItems ?? []).filter((m) => {
      if (!cursor) return true;
      const ts = pickLatestIso(m.deletedAt, m.invalidAt, m.lastConfirmedAt, m.createdAt);
      return ts === null || compareIsoTimestamps(ts, cursor) >= 0;
    });
    if (memories.length > 0) {
      filteredAiV2.memoryItems = cloneJson(memories);
      pulledCount += memories.length;
    }

    const provenance = (aiV2.memoryProvenance ?? []).filter(
      (p) => !cursor || !p.createdAt || compareIsoTimestamps(p.createdAt, cursor) >= 0,
    );
    if (provenance.length > 0) {
      filteredAiV2.memoryProvenance = cloneJson(provenance);
      pulledCount += provenance.length;
    }

    const auditLog = (aiV2.memoryAuditLog ?? []).filter(
      (a) => !cursor || !a.createdAt || compareIsoTimestamps(a.createdAt, cursor) >= 0,
    );
    if (auditLog.length > 0) {
      filteredAiV2.memoryAuditLog = cloneJson(auditLog);
      pulledCount += auditLog.length;
    }

    const pendingRuns = (aiV2.agentPendingRuns ?? []).filter(
      (r) => !cursor || !r.updatedAt || compareIsoTimestamps(r.updatedAt, cursor) >= 0,
    );
    if (pendingRuns.length > 0) {
      filteredAiV2.agentPendingRuns = cloneJson(pendingRuns);
      pulledCount += pendingRuns.length;
    }
  }

  return {
    payload: {
      collections,
      journals,
      ...(settings !== undefined ? { settings } : {}),
      ...(Object.keys(filteredAiV2).length > 0 ? { aiV2: filteredAiV2 } : {}),
    },
    pulledCount,
  };
}

export function mergeNoteMetaMaps(
  localMeta: Record<string, LanSyncNoteMetaEntry>,
  incomingMeta: Record<string, LanSyncNoteMetaEntry>,
  incomingRemovedTags: Record<string, string[]> = {},
  deletedPaths: ReadonlySet<string> = new Set(),
  options?: {
    caseInsensitive?: boolean;
    recreatedPaths?: ReadonlySet<string>;
    survivingIncomingPaths?: ReadonlySet<string>;
  },
): { merged: Record<string, LanSyncNoteMetaEntry>; changed: boolean } {
  const caseInsensitive = options?.caseInsensitive ?? isCaseInsensitiveNoteFs();
  const deletedGroupKeys = new Set<string>();
  for (const rawPath of deletedPaths) {
    try {
      deletedGroupKeys.add(toNoteMetaGroupKey(validateLanNotePathStrict(rawPath), caseInsensitive));
    } catch {
      continue;
    }
  }
  const recreatedGroupKeys = new Set<string>();
  if (options?.recreatedPaths) {
    for (const rawPath of options.recreatedPaths) {
      try {
        recreatedGroupKeys.add(
          toNoteMetaGroupKey(validateLanNotePathStrict(rawPath), caseInsensitive),
        );
      } catch {
        continue;
      }
    }
  }
  let survivingIncomingGroupKeys: Set<string> | null = null;
  if (options?.survivingIncomingPaths) {
    survivingIncomingGroupKeys = new Set<string>();
    for (const rawPath of options.survivingIncomingPaths) {
      try {
        survivingIncomingGroupKeys.add(
          toNoteMetaGroupKey(validateLanNotePathStrict(rawPath), caseInsensitive),
        );
      } catch {
        continue;
      }
    }
  }

  const merged: Record<string, LanSyncNoteMetaEntry> = Object.create(null) as Record<
    string,
    LanSyncNoteMetaEntry
  >;
  const groupToCanonicalKey = new Map<string, string>();
  let changed = false;

  for (const [k, v] of Object.entries(localMeta)) {
    if (DANGEROUS_OBJECT_KEYS.has(k) || !isPlainRecord(v)) continue;
    let normalizedKey: string;
    try {
      normalizedKey = validateLanNotePathStrict(k);
    } catch {
      continue;
    }
    const groupKey = toNoteMetaGroupKey(normalizedKey, caseInsensitive);
    if (deletedGroupKeys.has(groupKey)) {
      changed = true;
      continue;
    }
    const rawTags = Array.isArray(v.tags) ? v.tags : [];
    const tags = normalizeNoteMetaTags(rawTags);
    if (
      rawTags.length !== tags.length
      || rawTags.some((tag, idx) => tag !== tags[idx])
    ) {
      changed = true;
    }
    const nextStarred = typeof v.starred === 'boolean' ? v.starred : undefined;
    const existingCanonicalKey = groupToCanonicalKey.get(groupKey);
    if (existingCanonicalKey !== undefined) {
      const prev = merged[existingCanonicalKey];
      const mergedTags = normalizeNoteMetaTags([...prev.tags, ...tags]);
      const mergedStarred =
        prev.starred === true || nextStarred === true
          ? true
          : (prev.starred !== undefined ? prev.starred : nextStarred);
      merged[existingCanonicalKey] = {
        tags: mergedTags,
        ...(mergedStarred !== undefined ? { starred: mergedStarred } : {}),
      };
      changed = true;
      continue;
    }
    groupToCanonicalKey.set(groupKey, normalizedKey);
    if (k !== normalizedKey) {
      changed = true;
    }
    merged[normalizedKey] = {
      tags,
      ...(nextStarred !== undefined ? { starred: nextStarred } : {}),
    };
  }

  const incomingEntriesByGroup = new Map<
    string,
    { canonicalPath: string; tags: string[]; starred?: boolean }
  >();
  for (const [rawKey, rawEntry] of Object.entries(incomingMeta)) {
    if (DANGEROUS_OBJECT_KEYS.has(rawKey) || !isPlainRecord(rawEntry)) {
      continue;
    }
    const normalizedPath = validateLanNotePathStrict(rawKey);
    const groupKey = toNoteMetaGroupKey(normalizedPath, caseInsensitive);
    const cleanTags = normalizeNoteMetaTags(rawEntry.tags);
    const cleanStarred =
      rawEntry.starred !== undefined ? Boolean(rawEntry.starred) : undefined;
    const prev = incomingEntriesByGroup.get(groupKey);
    if (prev) {
      prev.tags = normalizeNoteMetaTags([...prev.tags, ...cleanTags]);
      if (cleanStarred !== undefined) {
        prev.starred = prev.starred === true || cleanStarred === true ? true : cleanStarred;
      }
    } else {
      incomingEntriesByGroup.set(groupKey, {
        canonicalPath: normalizedPath,
        tags: cleanTags,
        ...(cleanStarred !== undefined ? { starred: cleanStarred } : {}),
      });
    }
  }

  const incomingRemovedByGroup = new Map<string, Set<string>>();
  for (const [rawKey, rawTags] of Object.entries(incomingRemovedTags)) {
    if (DANGEROUS_OBJECT_KEYS.has(rawKey)) {
      continue;
    }
    const normalizedPath = validateLanNotePathStrict(rawKey);
    const groupKey = toNoteMetaGroupKey(normalizedPath, caseInsensitive);
    const cleanRemoved = normalizeNoteMetaTags(rawTags);
    let targetSet = incomingRemovedByGroup.get(groupKey);
    if (!targetSet) {
      targetSet = new Set<string>();
      incomingRemovedByGroup.set(groupKey, targetSet);
    }
    for (const tag of cleanRemoved) {
      targetSet.add(tag);
    }
  }

  const touchedGroupKeys = new Set<string>([
    ...incomingEntriesByGroup.keys(),
    ...incomingRemovedByGroup.keys(),
  ]);

  for (const groupKey of touchedGroupKeys) {
    if (deletedGroupKeys.has(groupKey) && !recreatedGroupKeys.has(groupKey)) {
      continue;
    }
    if (survivingIncomingGroupKeys && !survivingIncomingGroupKeys.has(groupKey)) {
      continue;
    }

    const entry = incomingEntriesByGroup.get(groupKey);
    const removedSet = incomingRemovedByGroup.get(groupKey) ?? new Set<string>();
    const cleanIncomingTags = entry ? entry.tags : [];

    const canonicalKey = groupToCanonicalKey.get(groupKey);
    if (canonicalKey === undefined) {
      if (!entry) {
        continue;
      }
      const nextTags = cleanIncomingTags.filter((tag) => !removedSet.has(tag));
      const targetPath = entry.canonicalPath;
      groupToCanonicalKey.set(groupKey, targetPath);
      merged[targetPath] = {
        tags: nextTags,
        ...(entry.starred !== undefined ? { starred: entry.starred } : {}),
      };
      changed = true;
      continue;
    }

    const existing = merged[canonicalKey];
    const tagSet = new Set([...existing.tags, ...cleanIncomingTags]);
    for (const removed of removedSet) {
      tagSet.delete(removed);
    }
    const nextTags = Array.from(tagSet);
    const nextStarred =
      entry && entry.starred !== undefined ? entry.starred : existing.starred;
    const tagsChanged =
      nextTags.length !== existing.tags.length
      || nextTags.some((tag, idx) => tag !== existing.tags[idx]);
    if (tagsChanged || nextStarred !== existing.starred) {
      merged[canonicalKey] = {
        tags: nextTags,
        ...(nextStarred !== undefined ? { starred: nextStarred } : {}),
      };
      changed = true;
    }
  }

  return { merged, changed };
}

/**
 * 创建桌面端同 Wi-Fi 局域网双向同步 HTTP 服务。
 * 严格遵循 `MOBILE_LAN_SYNC_PROTOCOL_VERSION = 1` 通信规范。
 */
export function createMobileLanSyncService(
  options: MobileLanSyncServiceOptions,
): MobileLanSyncService {
  const host = options.host ?? '127.0.0.1';
  const configuredPort = options.port ?? 0;
  const pairingTtlMs = options.pairingTtlMs ?? DEFAULT_PAIRING_TTL_MS;
  const sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;
  const maxPairingAttempts = options.maxPairingAttempts ?? DEFAULT_MAX_PAIRING_ATTEMPTS;
  const bodyReadTimeoutMs = options.bodyReadTimeoutMs ?? BODY_READ_TIMEOUT_MS;
  const nowMs = options.now ?? (() => Date.now());
  const nowIso = options.nowIso ?? (() => new Date(nowMs()).toISOString());

  let server: Server | null = null;
  let startPromise: Promise<{ host: string; port: number; hostUrl: string }> | null = null;
  let stopPromise: Promise<void> | null = null;
  let activeHostUrl = `http://${host}:${configuredPort}`;
  let allowApiKeyTransfer = Boolean(options.allowApiKeyTransfer);
  let pairingSession: MobileLanSyncPairingSession | null = null;
  let lastReceipt: MobileLanSyncReceipt | null = null;
  const bearerSessions = new Map<string, ActiveBearerSession>();
  let syncLockChain: Promise<void> = Promise.resolve();
  let stateNotifyChain: Promise<void> = Promise.resolve();

  const withSyncLock = async <T>(task: () => Promise<T>): Promise<T> => {
    const prev = syncLockChain;
    let release!: () => void;
    syncLockChain = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await task();
    } finally {
      release();
    }
  };

  const pruneExpiredBearerSessions = (currentMs: number): void => {
    for (const [storedToken, session] of bearerSessions.entries()) {
      if (currentMs > session.expiresAtMs) {
        bearerSessions.delete(storedToken);
      }
    }
  };

  const resolveHasDesktopAiApiKey = async (): Promise<boolean> => {
    try {
      if (options.hasDesktopAiApiKey) {
        return Boolean(await options.hasDesktopAiApiKey());
      }
      if (options.getApiKey) {
        const rawKey = await options.getApiKey();
        return typeof rawKey === 'string' && rawKey.trim().length > 0;
      }
      return false;
    } catch {
      return false;
    }
  };

  const getStatusSnapshot = async (): Promise<MobileLanSyncStatusSnapshot> => {
    const currentMs = nowMs();
    pruneExpiredBearerSessions(currentMs);
    const rawAddress = server?.address();
    const address = rawAddress && typeof rawAddress === 'object' ? rawAddress : null;
    const running = Boolean(server && address);
    const snapshotHost = running ? host : null;
    const snapshotPort = running && address ? address.port : null;
    const snapshotHostUrl = running ? activeHostUrl : null;
    const snapshotAllowApiKeyTransfer = allowApiKeyTransfer;
    const snapshotPairing = pairingSession ? { ...pairingSession } : null;
    const snapshotLastReceipt = lastReceipt ? { ...lastReceipt } : null;
    const pairedDevices: MobileLanSyncPairedDevice[] = Array.from(bearerSessions.values())
      .sort((a, b) => b.lastUsedAtMs - a.lastUsedAtMs)
      .map((session) => ({
        mobileDeviceId: session.mobileDeviceId,
        mobileDeviceName: session.mobileDeviceName,
        pairedAt: session.createdAt,
        lastUsedAt: new Date(session.lastUsedAtMs).toISOString(),
        expiresAt: new Date(session.expiresAtMs).toISOString(),
      }));
    const hasDesktopAiApiKey = await resolveHasDesktopAiApiKey();

    return {
      running,
      host: snapshotHost,
      port: snapshotPort,
      hostUrl: snapshotHostUrl,
      deviceId: options.deviceId,
      deviceName: options.deviceName,
      allowApiKeyTransfer: snapshotAllowApiKeyTransfer,
      hasDesktopAiApiKey,
      pairing: snapshotPairing,
      pairedDevices,
      lastReceipt: snapshotLastReceipt,
    };
  };

  const notifyStateChange = (): void => {
    if (!options.onStateChange) {
      return;
    }
    const snapshotPromise = getStatusSnapshot().catch(() => null);
    stateNotifyChain = stateNotifyChain
      .then(async () => {
        const snapshot = await snapshotPromise;
        if (snapshot) {
          options.onStateChange?.(snapshot);
        }
      })
      .catch(() => undefined);
  };

  const requireAuthorizedSession = (req: IncomingMessage, res: ServerResponse): ActiveBearerSession | null => {
    const currentMs = nowMs();
    pruneExpiredBearerSessions(currentMs);
    const token = extractBearerToken(req);
    if (!token) {
      sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED', message: '缺少配对会话令牌' });
      return null;
    }
    // 完整遍历并使用常量时间摘要比对，避免提前退出泄露令牌信息
    let matched: ActiveBearerSession | null = null;
    for (const [storedToken, session] of bearerSessions.entries()) {
      if (constantTimeStringEqual(token, storedToken)) {
        matched = session;
      }
    }
    if (!matched) {
      sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED', message: '配对会话令牌无效或已撤销' });
      return null;
    }
    matched.lastUsedAtMs = currentMs;
    matched.expiresAtMs = currentMs + sessionTtlMs;
    return matched;
  };

  const handleHealth = (res: ServerResponse): void => {
    const response: MobileLanSyncHealthResponse = {
      ok: true,
      protocolVersion: MOBILE_LAN_SYNC_PROTOCOL_VERSION,
      deviceId: options.deviceId,
      deviceName: options.deviceName,
    };
    sendJson(res, 200, response);
  };

  const handlePair = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const rawBody = await readJsonBody(req, bodyReadTimeoutMs);
    if (!isPlainRecord(rawBody)) {
      sendJson(res, 400, { ok: false, error: 'INVALID_BODY', message: '请求体格式错误' });
      return;
    }
    const body = rawBody as unknown as MobileLanSyncPairRequest;

    // 在任何 await 前捕获活跃会话快照，防止并发旋转/过期竞态
    const activeSession = pairingSession;
    if (!activeSession) {
      sendJson(res, 410, { ok: false, error: 'PAIRING_EXPIRED', message: '当前无有效配对会话' });
      return;
    }
    if (nowMs() > Date.parse(activeSession.expiresAt)) {
      sendJson(res, 410, { ok: false, error: 'PAIRING_EXPIRED', message: '配对码已过期，请重新生成' });
      return;
    }
    if (activeSession.locked || activeSession.failedAttempts >= maxPairingAttempts) {
      const wasLocked = activeSession.locked;
      activeSession.locked = true;
      if (!wasLocked) {
        notifyStateChange();
      }
      sendJson(res, 429, { ok: false, error: 'PAIRING_LOCKED', message: '错误次数过多，本次配对已锁定' });
      return;
    }

    const candidateCode = typeof body.pairingCode === 'string' ? body.pairingCode.trim() : '';
    if (!isValidPairingCode(candidateCode) || !constantTimeStringEqual(candidateCode, activeSession.pairingCode)) {
      activeSession.failedAttempts += 1;
      if (activeSession.failedAttempts >= maxPairingAttempts) {
        activeSession.locked = true;
        notifyStateChange();
        sendJson(res, 429, {
          ok: false,
          error: 'PAIRING_LOCKED',
          message: '错误次数过多，本次配对已锁定',
          remainingAttempts: 0,
        });
        return;
      }
      notifyStateChange();
      sendJson(res, 401, {
        ok: false,
        error: 'INVALID_PAIRING_CODE',
        message: '配对码错误',
        remainingAttempts: maxPairingAttempts - activeSession.failedAttempts,
      });
      return;
    }

    const mobileDeviceId = typeof body.mobileDeviceId === 'string' ? body.mobileDeviceId.trim() : '';
    const mobileDeviceName = typeof body.mobileDeviceName === 'string' ? body.mobileDeviceName.trim() : '';
    if (!mobileDeviceId || !mobileDeviceName) {
      sendJson(res, 400, { ok: false, error: 'INVALID_DEVICE', message: '缺少移动设备标识或名称' });
      return;
    }

    let encryptedApiKeyEnvelope: MobileLanSyncPairResponse['encryptedApiKeyEnvelope'];
    if (
      activeSession.allowApiKeyTransfer
      && body.requestApiKey === true
      && !activeSession.apiKeyTransferred
      && options.getApiKey
    ) {
      // 在 await 前同步占位，彻底消除并发 /pair 同时导出一次性 API Key 的 TOCTOU 竞态
      activeSession.apiKeyTransferred = true;
      try {
        const rawKey = (await options.getApiKey())?.trim() ?? '';
        if (!activeSession.allowApiKeyTransfer) {
          encryptedApiKeyEnvelope = undefined;
          activeSession.apiKeyTransferred = false;
        } else if (rawKey) {
          encryptedApiKeyEnvelope = encryptApiKeyEnvelope(rawKey, activeSession.pairingCode);
        } else {
          activeSession.apiKeyTransferred = false;
        }
      } catch (err) {
        activeSession.apiKeyTransferred = false;
        throw err;
      }
    }

    // 在任何异步步骤完成后再次确认配对会话未被轮换、锁定或过期，才签发 bearer token
    const issuedMs = nowMs();
    if (pairingSession !== activeSession || issuedMs > Date.parse(activeSession.expiresAt)) {
      if (encryptedApiKeyEnvelope) {
        encryptedApiKeyEnvelope = undefined;
        activeSession.apiKeyTransferred = false;
      }
      sendJson(res, 410, {
        ok: false,
        error: 'PAIRING_EXPIRED',
        message: '配对会话已失效，请重新生成',
      });
      return;
    }
    if (activeSession.locked) {
      if (encryptedApiKeyEnvelope) {
        encryptedApiKeyEnvelope = undefined;
        activeSession.apiKeyTransferred = false;
      }
      sendJson(res, 429, {
        ok: false,
        error: 'PAIRING_LOCKED',
        message: '错误次数过多，本次配对已锁定',
      });
      return;
    }
    if (!server || res.destroyed || res.writableEnded) {
      if (encryptedApiKeyEnvelope) {
        encryptedApiKeyEnvelope = undefined;
        activeSession.apiKeyTransferred = false;
      }
      return;
    }

    pruneExpiredBearerSessions(issuedMs);
    for (const [existingToken, existingSession] of bearerSessions.entries()) {
      if (existingSession.mobileDeviceId === mobileDeviceId) {
        bearerSessions.delete(existingToken);
      }
    }
    while (bearerSessions.size >= MAX_BEARER_SESSIONS) {
      let oldestToken: string | null = null;
      let oldestUsedMs = Number.POSITIVE_INFINITY;
      for (const [existingToken, existingSession] of bearerSessions.entries()) {
        if (existingSession.lastUsedAtMs < oldestUsedMs) {
          oldestUsedMs = existingSession.lastUsedAtMs;
          oldestToken = existingToken;
        }
      }
      if (!oldestToken) break;
      bearerSessions.delete(oldestToken);
    }

    const pairedAt = nowIso();
    const sessionToken = randomBytes(32).toString('hex');
    bearerSessions.set(sessionToken, {
      token: sessionToken,
      mobileDeviceId,
      mobileDeviceName,
      createdAt: pairedAt,
      lastUsedAtMs: issuedMs,
      expiresAtMs: issuedMs + sessionTtlMs,
    });
    lastReceipt = {
      kind: 'pair',
      mobileDeviceId,
      mobileDeviceName,
      at: pairedAt,
      apiKeyTransferred: Boolean(encryptedApiKeyEnvelope),
    };
    notifyStateChange();

    const response: MobileLanSyncPairResponse = {
      ok: true,
      sessionToken,
      deviceId: options.deviceId,
      deviceName: options.deviceName,
      protocolVersion: MOBILE_LAN_SYNC_PROTOCOL_VERSION,
      ...(encryptedApiKeyEnvelope ? { encryptedApiKeyEnvelope } : {}),
    };
    sendJson(res, 200, response);
  };

  const handleDelta = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const session = requireAuthorizedSession(req, res);
    if (!session) {
      return;
    }
    const rawBody = await readJsonBody(req, bodyReadTimeoutMs);
    if (!isPlainRecord(rawBody)) {
      sendJson(res, 400, { ok: false, error: 'INVALID_BODY', message: '请求体格式错误' });
      return;
    }
    const body = rawBody as unknown as MobileLanSyncDeltaRequest;
    const clientChanges: LanSyncDatasetPayload = isPlainRecord(body.clientChanges)
      ? body.clientChanges
      : {};

    if (clientChanges.collections !== undefined) {
      if (!isPlainRecord(clientChanges.collections)) {
        sendJson(res, 400, {
          ok: false,
          error: 'INVALID_COLLECTION_RECORD',
          message: 'clientChanges.collections 必须是对象',
        });
        return;
      }

      if (clientChanges.collections.waterRecords !== undefined) {
        if (!Array.isArray(clientChanges.collections.waterRecords)) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_WATER_RECORD',
            message: 'clientChanges.collections.waterRecords 必须是数组',
          });
          return;
        }
        for (const rec of clientChanges.collections.waterRecords) {
          if (!isPlainRecord(rec)) {
            sendJson(res, 400, {
              ok: false,
              error: 'INVALID_WATER_RECORD',
              message: 'clientChanges.collections.waterRecords 条目必须是对象',
            });
            return;
          }
          if (!isNonEmptyString(rec.date) || !isValidCalendarDate(rec.date.trim())) {
            sendJson(res, 400, {
              ok: false,
              error: 'INVALID_WATER_RECORD',
              message: 'waterRecords[].date 必须是合法日历日期（YYYY-MM-DD）',
            });
            return;
          }
          for (const field of WATER_RECORD_STRING_FIELDS) {
            if (!isOptionalString(rec[field])) {
              sendJson(res, 400, {
                ok: false,
                error: 'INVALID_WATER_RECORD',
                message: `waterRecords[].${field} 必须是字符串或 null`,
              });
              return;
            }
          }
          if (rec.intakes !== undefined) {
            if (!Array.isArray(rec.intakes)) {
              sendJson(res, 400, {
                ok: false,
                error: 'INVALID_WATER_RECORD',
                message: 'waterRecords[].intakes 必须是对象数组',
              });
              return;
            }
            for (const intake of rec.intakes) {
              if (!isPlainRecord(intake)) {
                sendJson(res, 400, {
                  ok: false,
                  error: 'INVALID_WATER_RECORD',
                  message: 'waterRecords[].intakes 必须是对象数组',
                });
                return;
              }
              for (const field of WATER_INTAKE_STRING_FIELDS) {
                if (!isOptionalString(intake[field])) {
                  sendJson(res, 400, {
                    ok: false,
                    error: 'INVALID_WATER_RECORD',
                    message: `waterRecords[].intakes[].${field} 必须是字符串或 null`,
                  });
                  return;
                }
              }
            }
          }
        }
      }

      for (const col of MOBILE_LAN_SYNC_ARRAY_COLLECTIONS) {
        if (col === 'waterRecords') {
          continue;
        }
        const rawItems = clientChanges.collections[col];
        if (rawItems === undefined) {
          continue;
        }
        if (!Array.isArray(rawItems)) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_COLLECTION_RECORD',
            message: `clientChanges.collections.${col} 必须是数组`,
          });
          return;
        }
        const checkOptionalTextFields = col === 'tasks' || col === 'weeklyReviews';
        for (const rec of rawItems) {
          if (!isPlainRecord(rec)) {
            sendJson(res, 400, {
              ok: false,
              error: 'INVALID_COLLECTION_RECORD',
              message: `clientChanges.collections.${col} 条目必须是对象`,
            });
            return;
          }
          if (!isNonEmptyString(rec.id)) {
            sendJson(res, 400, {
              ok: false,
              error: 'INVALID_COLLECTION_RECORD',
              message: `clientChanges.collections.${col}[].id 必须是非空字符串`,
            });
            return;
          }
          for (const field of COLLECTION_OPTIONAL_TIMESTAMP_FIELDS) {
            if (!isOptionalString(rec[field])) {
              sendJson(res, 400, {
                ok: false,
                error: 'INVALID_COLLECTION_RECORD',
                message: `clientChanges.collections.${col}[].${field} 必须是字符串或 null`,
              });
              return;
            }
          }
          if (checkOptionalTextFields) {
            for (const field of COLLECTION_OPTIONAL_TEXT_FIELDS) {
              if (!isOptionalString(rec[field])) {
                sendJson(res, 400, {
                  ok: false,
                  error: 'INVALID_COLLECTION_RECORD',
                  message: `clientChanges.collections.${col}[].${field} 必须是字符串或 null`,
                });
                return;
              }
            }
          }
          if (col === 'focusLogs') {
            if (!isNonEmptyString(rec.date) || !isValidCalendarDate(rec.date.trim())) {
              sendJson(res, 400, {
                ok: false,
                error: 'INVALID_COLLECTION_RECORD',
                message: 'clientChanges.collections.focusLogs[].date 必须是有效的 YYYY-MM-DD 日期字符串',
              });
              return;
            }
            if (
              rec.duration !== undefined &&
              (typeof rec.duration !== 'number' || !Number.isFinite(rec.duration) || rec.duration < 0)
            ) {
              sendJson(res, 400, {
                ok: false,
                error: 'INVALID_COLLECTION_RECORD',
                message: 'clientChanges.collections.focusLogs[].duration 必须是非负有限数字',
              });
              return;
            }
          }
        }
      }
    }

    if (clientChanges.journals !== undefined) {
      if (!isPlainRecord(clientChanges.journals)) {
        sendJson(res, 400, {
          ok: false,
          error: 'INVALID_JOURNAL_RECORD',
          message: 'clientChanges.journals 必须是对象映射',
        });
        return;
      }
      const seenJournalDates = new Set<string>();
      for (const [rawDate, entry] of Object.entries(clientChanges.journals)) {
        if (DANGEROUS_OBJECT_KEYS.has(rawDate)) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_JOURNAL_RECORD',
            message: 'clientChanges.journals 包含非法保留键名',
          });
          return;
        }
        const normalizedDate = rawDate.trim();
        if (!isValidCalendarDate(normalizedDate)) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_JOURNAL_RECORD',
            message: 'clientChanges.journals 的日期键必须是合法日历日期（YYYY-MM-DD）',
          });
          return;
        }
        if (seenJournalDates.has(normalizedDate)) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_JOURNAL_RECORD',
            message: `clientChanges.journals 包含重复日期键：${normalizedDate}`,
          });
          return;
        }
        seenJournalDates.add(normalizedDate);
        if (!isPlainRecord(entry)) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_JOURNAL_RECORD',
            message: `clientChanges.journals[${normalizedDate}] 条目必须是对象`,
          });
          return;
        }
        for (const field of JOURNAL_OPTIONAL_STRING_FIELDS) {
          if (!isOptionalString(entry[field])) {
            sendJson(res, 400, {
              ok: false,
              error: 'INVALID_JOURNAL_RECORD',
              message: `clientChanges.journals[${normalizedDate}].${field} 必须是字符串或 null`,
            });
            return;
          }
        }
        for (const field of JOURNAL_OPTIONAL_BOOLEAN_FIELDS) {
          if (!isOptionalBoolean(entry[field])) {
            sendJson(res, 400, {
              ok: false,
              error: 'INVALID_JOURNAL_RECORD',
              message: `clientChanges.journals[${normalizedDate}].${field} 必须是布尔值或 null`,
            });
            return;
          }
        }
      }
    }

    if (clientChanges.aiV2 !== undefined) {
      if (!isPlainRecord(clientChanges.aiV2)) {
        sendJson(res, 400, {
          ok: false,
          error: 'INVALID_AI_V2_PAYLOAD',
          message: 'clientChanges.aiV2 必须是对象',
        });
        return;
      }
      for (const field of AI_V2_ARRAY_FIELDS) {
        const fieldValue = clientChanges.aiV2[field];
        if (fieldValue === undefined) {
          continue;
        }
        if (!Array.isArray(fieldValue)) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_AI_V2_PAYLOAD',
            message: `clientChanges.aiV2.${field} 必须是数组`,
          });
          return;
        }
        for (const item of fieldValue) {
          if (!isValidAiV2Record(field, item)) {
            sendJson(res, 400, {
              ok: false,
              error: 'INVALID_AI_V2_PAYLOAD',
              message: `clientChanges.aiV2.${field} 包含格式无效的条目`,
            });
            return;
          }
          const enumError = validateAiV2ItemEnums(field, item);
          if (enumError) {
            sendJson(res, 400, {
              ok: false,
              error: 'INVALID_AI_V2_PAYLOAD',
              message: enumError,
            });
            return;
          }
        }
      }
    }

    await withSyncLock(async () => {
      if (!server || res.destroyed || res.writableEnded) {
        return;
      }
      if (bearerSessions.get(session.token) !== session || nowMs() > session.expiresAtMs) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED', message: '配对会话令牌无效或已撤销' });
        return;
      }
      const runDeltaCriticalSection = async () => {
        options.assertSyncAllowed?.();
        const currentIso = nowIso();
        const currentSnapshot = cloneJson(await options.getSnapshot());
        const snapshotRecord = currentSnapshot as unknown as Record<string, unknown>;
        const defaultWaterGoal =
          currentSnapshot.settings?.diet?.dailyWaterGoal ?? DEFAULT_SETTINGS.diet.dailyWaterGoal;
        let appliedCount = 0;
        const changedCollections: string[] = [];

        // 合并 23 个同步数组集合（显式跳过 dailyStats）
        const incomingCollections = isPlainRecord(clientChanges.collections)
          ? clientChanges.collections
          : {};
        for (const collection of MOBILE_LAN_SYNC_ARRAY_COLLECTIONS) {
          const incomingItems = incomingCollections[collection];
          if (!Array.isArray(incomingItems) || incomingItems.length === 0) {
            continue;
          }
          const localItems = Array.isArray(snapshotRecord[collection])
            ? (snapshotRecord[collection] as unknown[])
            : [];
          const result = mergeArrayCollectionLww(
            collection,
            localItems,
            incomingItems,
            defaultWaterGoal,
          );
          if (result.appliedCount > 0) {
            snapshotRecord[collection] = result.merged;
            appliedCount += result.appliedCount;
            changedCollections.push(collection);
          }
        }

        // 合并 journals
        let changedJournalDates: string[] = [];
        if (isPlainRecord(clientChanges.journals)) {
          const journalResult = mergeJournalsLww(
            currentSnapshot.journals ?? {},
            clientChanges.journals as Record<string, DailyJournal>,
          );
          if (journalResult.changedDates.length > 0) {
            currentSnapshot.journals = journalResult.merged;
            changedJournalDates = journalResult.changedDates;
            appliedCount += journalResult.changedDates.length;
            changedCollections.push('journals');
          }
        }

        // 仅合并 UserSettings 安全字段，严格保护桌面端 DeviceSettings
        if (isPlainRecord(clientChanges.settings)) {
          const baseSettings: AppSettings = currentSnapshot.settings ?? DEFAULT_SETTINGS;
          const mergedSettings = mergeSafeUserSettings(
            baseSettings,
            clientChanges.settings as AppSettings | LanSyncSettingsPayload,
          );
          if (JSON.stringify(mergedSettings) !== JSON.stringify(currentSnapshot.settings)) {
            currentSnapshot.settings = mergedSettings;
            appliedCount += 1;
            changedCollections.push('settings');
          }
        }

        if (changedCollections.length > 0) {
          await options.applyMergedSnapshot(currentSnapshot, {
            changedCollections,
            journalsChanged: changedJournalDates.length > 0,
          });
        }

        // 合并 6 张 AI v2 表（遵守 user_locked / user_edited 保护）
        let currentAiV2: LanSyncAiV2Payload | null = options.getAiV2Snapshot
          ? cloneJson(await options.getAiV2Snapshot())
          : null;
        if (currentAiV2 && isPlainRecord(clientChanges.aiV2)) {
          const aiResult = mergeAiV2Lww(currentAiV2, clientChanges.aiV2 as LanSyncAiV2Payload);
          if (aiResult.appliedCount > 0) {
            currentAiV2 = aiResult.merged;
            appliedCount += aiResult.appliedCount;
            await options.applyAiV2Snapshot?.(currentAiV2);
          }
        }

        const { payload: serverChanges, pulledCount } = filterSinceCursor(
          currentSnapshot,
          currentAiV2,
          body.sinceCursor,
        );

        const response: MobileLanSyncDeltaResponse = {
          ok: true,
          serverCursor: currentIso,
          serverChanges,
          appliedCount,
          pulledCount,
        };

        return {
          changedJournalDates,
          appliedCount,
          pulledCount,
          response,
        };
      };

      const { changedJournalDates, appliedCount, pulledCount, response } = options.withDeltaLock
        ? await options.withDeltaLock(runDeltaCriticalSection)
        : await runDeltaCriticalSection();

      if (changedJournalDates.length > 0 && options.onJournalsChanged) {
        try {
          await options.onJournalsChanged(changedJournalDates);
        } catch (err) {
          console.warn('[mobileLanSyncService] onJournalsChanged callback failed:', err);
        }
      }
      lastReceipt = {
        kind: 'delta',
        mobileDeviceId: session.mobileDeviceId,
        mobileDeviceName: session.mobileDeviceName,
        at: nowIso(),
        appliedCount,
        pulledCount,
      };
      notifyStateChange();
      sendJson(res, 200, response);
    });
  };

  const handleNotesSync = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const session = requireAuthorizedSession(req, res);
    if (!session) {
      return;
    }
    if (!options.notesStore) {
      options.assertSyncAllowed?.();
      const response: MobileLanSyncNotesResponse = {
        ok: true,
        pullFiles: [],
        mergedMeta: {},
        notesSynced: 0,
      };
      lastReceipt = {
        kind: 'notes',
        mobileDeviceId: session.mobileDeviceId,
        mobileDeviceName: session.mobileDeviceName,
        at: nowIso(),
        notesSynced: response.notesSynced,
      };
      notifyStateChange();
      sendJson(res, 200, response);
      return;
    }
    const notesStore = options.notesStore;

    const rawBody = await readJsonBody(req, bodyReadTimeoutMs);
    if (!isPlainRecord(rawBody)) {
      sendJson(res, 400, { ok: false, error: 'INVALID_BODY', message: '请求体格式错误' });
      return;
    }
    const body = rawBody as unknown as MobileLanSyncNotesRequest;
    const clientManifestRaw = Array.isArray(body.clientManifest) ? body.clientManifest : [];
    const pushFilesRaw = Array.isArray(body.pushFiles) ? body.pushFiles : [];

    if (body.noteMeta !== undefined && !isPlainRecord(body.noteMeta)) {
      sendJson(res, 400, {
        ok: false,
        error: 'INVALID_NOTE_META',
        message: 'noteMeta 必须是对象映射',
      });
      return;
    }
    if (body.noteMetaRemovedTags !== undefined && !isPlainRecord(body.noteMetaRemovedTags)) {
      sendJson(res, 400, {
        ok: false,
        error: 'INVALID_NOTE_META',
        message: 'noteMetaRemovedTags 必须是对象映射',
      });
      return;
    }
    if (body.deletedFiles !== undefined && !Array.isArray(body.deletedFiles)) {
      sendJson(res, 400, {
        ok: false,
        error: 'INVALID_DELETED_FILES',
        message: 'deletedFiles 必须是数组',
      });
      return;
    }
    const incomingMetaRaw = isPlainRecord(body.noteMeta) ? body.noteMeta : {};
    const incomingRemovedTagsRaw = isPlainRecord(body.noteMetaRemovedTags)
      ? body.noteMetaRemovedTags
      : {};
    const deletedFilesRaw = Array.isArray(body.deletedFiles) ? body.deletedFiles : [];

    // 校验所有路径、重复路径（忽略大小写）与元数据格式，拒绝恶意或畸形负载
    const clientManifestMap = new Map<string, LanSyncNoteManifestEntry>();
    const validatedPushFiles: LanSyncNoteFilePayload[] = [];
    const validatedDeletedFiles: LanSyncDeletedNoteEntry[] = [];
    const validatedIncomingMeta: Record<string, LanSyncNoteMetaEntry> = Object.create(null) as Record<
      string,
      LanSyncNoteMetaEntry
    >;
    const validatedRemovedTags: Record<string, string[]> = Object.create(null) as Record<
      string,
      string[]
    >;
    const seenPushLower = new Set<string>();
    const seenDeletedLower = new Set<string>();
    const seenMetaLower = new Set<string>();
    const seenRemovedTagsLower = new Set<string>();

    try {
      for (const entry of clientManifestRaw) {
        if (!isPlainRecord(entry) || typeof entry.path !== 'string') {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_NOTE_MANIFEST',
            message: 'clientManifest 条目格式无效',
          });
          return;
        }
        const normalizedPath = normalizeLanNotePosixPath(entry.path);
        if (!isSyncableLanNotePath(normalizedPath)) {
          continue;
        }
        clientManifestMap.set(normalizedPath, {
          path: normalizedPath,
          sha256: typeof entry.sha256 === 'string' ? entry.sha256 : '',
          updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : '',
        });
      }

      for (const file of pushFilesRaw) {
        if (
          !isPlainRecord(file)
          || typeof file.path !== 'string'
          || typeof file.content !== 'string'
          || (file.prevSha256 !== undefined && typeof file.prevSha256 !== 'string')
        ) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_NOTE_FILE',
            message: 'pushFiles 条目格式无效',
          });
          return;
        }
        const normalizedPath = validateLanNotePathStrict(file.path);
        const lowerKey = normalizedPath.toLowerCase();
        if (seenPushLower.has(lowerKey)) {
          sendJson(res, 400, {
            ok: false,
            error: 'DUPLICATE_NOTE_PATH',
            message: `pushFiles 包含重复笔记路径（忽略大小写）：${normalizedPath}`,
          });
          return;
        }
        seenPushLower.add(lowerKey);

        if (Buffer.byteLength(file.content, 'utf8') > MAX_NOTE_CONTENT_BYTES) {
          sendJson(res, 413, {
            ok: false,
            error: 'NOTE_TOO_LARGE',
            message: '单篇笔记体积超出同步上限（5MB）',
          });
          return;
        }

        const actualSha = sha256HexUtf8(file.content);
        if (typeof file.sha256 === 'string' && file.sha256 && file.sha256.toLowerCase() !== actualSha) {
          sendJson(res, 400, {
            ok: false,
            error: 'SHA256_MISMATCH',
            message: `笔记内容摘要不一致：${normalizedPath}`,
          });
          return;
        }
        let validatedResurrectMeta: LanSyncNoteMetaEntry | undefined;
        if (file.resurrectMeta !== undefined) {
          if (
            !isPlainRecord(file.resurrectMeta)
            || !Array.isArray(file.resurrectMeta.tags)
            || !file.resurrectMeta.tags.every((tag) => typeof tag === 'string')
            || (file.resurrectMeta.starred !== undefined && typeof file.resurrectMeta.starred !== 'boolean')
          ) {
            sendJson(res, 400, {
              ok: false,
              error: 'INVALID_NOTE_META',
              message: `pushFiles resurrectMeta 格式无效：${normalizedPath}`,
            });
            return;
          }
          const normalizedResurrectTags = normalizeNoteMetaTags(file.resurrectMeta.tags);
          if (normalizedResurrectTags.length > 0 || file.resurrectMeta.starred === true) {
            validatedResurrectMeta = {
              tags: normalizedResurrectTags,
              ...(file.resurrectMeta.starred !== undefined
                ? { starred: file.resurrectMeta.starred }
                : {}),
            };
          }
        }
        const normalizedPrevSha =
          typeof file.prevSha256 === 'string' && file.prevSha256.trim()
            ? file.prevSha256.trim().toLowerCase()
            : undefined;
        validatedPushFiles.push({
          path: normalizedPath,
          content: file.content,
          sha256: actualSha,
          updatedAt: typeof file.updatedAt === 'string' && file.updatedAt ? file.updatedAt : nowIso(),
          ...(normalizedPrevSha ? { prevSha256: normalizedPrevSha } : {}),
          ...(validatedResurrectMeta ? { resurrectMeta: validatedResurrectMeta } : {}),
        });
      }

      for (const entry of deletedFilesRaw) {
        if (
          !isPlainRecord(entry)
          || typeof entry.path !== 'string'
          || (entry.prevSha256 !== undefined && typeof entry.prevSha256 !== 'string')
        ) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_DELETED_FILES',
            message: 'deletedFiles 条目格式无效',
          });
          return;
        }
        const normalizedPath = validateLanNotePathStrict(entry.path);
        const lowerKey = normalizedPath.toLowerCase();
        if (seenDeletedLower.has(lowerKey)) {
          sendJson(res, 400, {
            ok: false,
            error: 'DUPLICATE_NOTE_PATH',
            message: `deletedFiles 包含重复笔记路径（忽略大小写）：${normalizedPath}`,
          });
          return;
        }
        seenDeletedLower.add(lowerKey);
        const normalizedSha =
          typeof entry.prevSha256 === 'string' && entry.prevSha256.trim()
            ? entry.prevSha256.trim().toLowerCase()
            : undefined;
        validatedDeletedFiles.push({
          path: normalizedPath,
          ...(normalizedSha ? { prevSha256: normalizedSha } : {}),
        });
      }

      for (const [rawKey, rawEntry] of Object.entries(incomingMetaRaw)) {
        if (DANGEROUS_OBJECT_KEYS.has(rawKey)) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_NOTE_PATH',
            message: 'noteMeta 包含非法保留键名',
          });
          return;
        }
        const normalizedPath = validateLanNotePathStrict(rawKey);
        const lowerKey = normalizedPath.toLowerCase();
        if (seenMetaLower.has(lowerKey)) {
          sendJson(res, 400, {
            ok: false,
            error: 'DUPLICATE_NOTE_PATH',
            message: `noteMeta 包含重复笔记路径（忽略大小写）：${normalizedPath}`,
          });
          return;
        }
        seenMetaLower.add(lowerKey);

        if (
          !isPlainRecord(rawEntry)
          || !Array.isArray(rawEntry.tags)
          || !rawEntry.tags.every((tag) => typeof tag === 'string')
          || (rawEntry.starred !== undefined && typeof rawEntry.starred !== 'boolean')
        ) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_NOTE_META',
            message: `noteMeta 条目格式无效：${normalizedPath}`,
          });
          return;
        }

        validatedIncomingMeta[normalizedPath] = {
          tags: normalizeNoteMetaTags(rawEntry.tags),
          ...(rawEntry.starred !== undefined ? { starred: rawEntry.starred } : {}),
        };
      }

      for (const [rawKey, rawTags] of Object.entries(incomingRemovedTagsRaw)) {
        if (DANGEROUS_OBJECT_KEYS.has(rawKey)) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_NOTE_PATH',
            message: 'noteMetaRemovedTags 包含非法保留键名',
          });
          return;
        }
        const normalizedPath = validateLanNotePathStrict(rawKey);
        const lowerKey = normalizedPath.toLowerCase();
        if (seenRemovedTagsLower.has(lowerKey)) {
          sendJson(res, 400, {
            ok: false,
            error: 'DUPLICATE_NOTE_PATH',
            message: `noteMetaRemovedTags 包含重复笔记路径（忽略大小写）：${normalizedPath}`,
          });
          return;
        }
        seenRemovedTagsLower.add(lowerKey);

        if (!Array.isArray(rawTags) || !rawTags.every((tag) => typeof tag === 'string')) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_NOTE_META',
            message: `noteMetaRemovedTags 条目格式无效：${normalizedPath}`,
          });
          return;
        }
        validatedRemovedTags[normalizedPath] = normalizeNoteMetaTags(rawTags);
      }
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: 'INVALID_NOTE_PATH',
        message: err instanceof Error ? err.message : '非法笔记路径',
      });
      return;
    }

    await withSyncLock(async () => {
      if (!server || res.destroyed || res.writableEnded) {
        return;
      }
      if (bearerSessions.get(session.token) !== session || nowMs() > session.expiresAtMs) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED', message: '配对会话令牌无效或已撤销' });
        return;
      }

      const run = async (): Promise<MobileLanSyncNotesResponse> => {
        options.assertSyncAllowed?.();
        const rawPathByNormalized = new Map<string, string>();
        for (const rec of await notesStore.listFiles()) {
          let normalizedPath: string;
          try {
            normalizedPath = validateLanNotePathStrict(rec.path);
          } catch {
            continue;
          }
          const existingRaw = rawPathByNormalized.get(normalizedPath);
          if (existingRaw === undefined || (existingRaw !== normalizedPath && rec.path === normalizedPath)) {
            rawPathByNormalized.set(normalizedPath, rec.path);
          }
        }

        let notesSynced = 0;
        const actuallyDeletedPaths = new Set<string>();
        const writtenPushPaths = new Set<string>();
        const pendingResurrectMeta = new Map<string, LanSyncNoteMetaEntry>();
        const pushedPaths = new Set(validatedPushFiles.map((f) => f.path));

        if (notesStore.deleteFile) {
          for (const deleted of validatedDeletedFiles) {
            if (pushedPaths.has(deleted.path)) {
              continue;
            }
            const storePath = rawPathByNormalized.get(deleted.path) ?? deleted.path;
            const local = await notesStore.readFile(storePath);
            if (!local) {
              continue;
            }
            const localSha = sha256HexUtf8(local.content).toLowerCase();
            // 编辑优先于删除：仅当未提供 prevSha256 或服务端内容摘要仍与删除基线一致时才执行删除
            if (!deleted.prevSha256 || localSha === deleted.prevSha256.toLowerCase()) {
              await notesStore.deleteFile(storePath);
              rawPathByNormalized.delete(deleted.path);
              actuallyDeletedPaths.add(deleted.path);
              notesSynced += 1;
            }
          }
        }

        for (const pushFile of validatedPushFiles) {
          const storePath = rawPathByNormalized.get(pushFile.path) ?? pushFile.path;
          const local = await notesStore.readFile(storePath);
          if (!local) {
            await notesStore.writeFile(pushFile.path, pushFile.content, pushFile.updatedAt);
            rawPathByNormalized.set(pushFile.path, pushFile.path);
            writtenPushPaths.add(pushFile.path);
            if (pushFile.resurrectMeta) {
              pendingResurrectMeta.set(pushFile.path, pushFile.resurrectMeta);
            }
            notesSynced += 1;
            continue;
          }
          const localSha = sha256HexUtf8(local.content).toLowerCase();
          const basedOnServer =
            Boolean(pushFile.prevSha256)
            && localSha === pushFile.prevSha256!.toLowerCase();
          if (
            localSha !== pushFile.sha256.toLowerCase()
            && (basedOnServer || compareIsoTimestamps(pushFile.updatedAt, local.updatedAt) > 0)
          ) {
            if (storePath !== pushFile.path) {
              if (notesStore.renameFile) {
                await notesStore.renameFile(storePath, pushFile.path);
                await notesStore.writeFile(pushFile.path, pushFile.content, pushFile.updatedAt);
              } else if (notesStore.deleteFile) {
                await notesStore.deleteFile(storePath);
                try {
                  await notesStore.writeFile(pushFile.path, pushFile.content, pushFile.updatedAt);
                } catch (err) {
                  try {
                    await notesStore.writeFile(storePath, local.content, local.updatedAt);
                  } catch {
                    // 忽略回滚写入失败，保留原始异常
                  }
                  throw err;
                }
              } else {
                await notesStore.writeFile(pushFile.path, pushFile.content, pushFile.updatedAt);
              }
            } else {
              await notesStore.writeFile(pushFile.path, pushFile.content, pushFile.updatedAt);
            }
            rawPathByNormalized.set(pushFile.path, pushFile.path);
            writtenPushPaths.add(pushFile.path);
            notesSynced += 1;
          }
        }

        const pullFiles: LanSyncNoteFilePayload[] = [];
        const serverPathsSet = new Set<string>();
        const seenServerNormalized = new Set<string>();
        const serverFiles = await notesStore.listFiles();
        const orderedServerFiles = [...serverFiles].sort((a, b) => {
          let aExact = false;
          let bExact = false;
          try {
            aExact = validateLanNotePathStrict(a.path) === a.path;
          } catch {
            aExact = false;
          }
          try {
            bExact = validateLanNotePathStrict(b.path) === b.path;
          } catch {
            bExact = false;
          }
          if (aExact !== bExact) return aExact ? -1 : 1;
          return 0;
        });
        for (const serverMeta of orderedServerFiles) {
          let normalizedPath: string;
          try {
            normalizedPath = validateLanNotePathStrict(serverMeta.path);
          } catch {
            continue;
          }
          if (seenServerNormalized.has(normalizedPath)) {
            continue;
          }
          const serverEntry = await notesStore.readFile(serverMeta.path);
          if (!serverEntry) {
            continue;
          }
          seenServerNormalized.add(normalizedPath);
          serverPathsSet.add(normalizedPath);
          const serverSha = sha256HexUtf8(serverEntry.content);
          const clientEntry = clientManifestMap.get(normalizedPath);
          if (
            !clientEntry
            || (clientEntry.sha256.toLowerCase() !== serverSha
              && (!pushedPaths.has(normalizedPath)
                || compareIsoTimestamps(serverEntry.updatedAt, clientEntry.updatedAt) >= 0))
          ) {
            pullFiles.push({
              path: normalizedPath,
              content: serverEntry.content,
              sha256: serverSha,
              updatedAt: serverEntry.updatedAt,
            });
          }
        }
        const serverPaths = Array.from(serverPathsSet).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

        const caseInsensitive = isCaseInsensitiveNoteFs();
        const deletedGroupKeys = new Set<string>();
        for (const deletedPath of actuallyDeletedPaths) {
          deletedGroupKeys.add(toNoteMetaGroupKey(deletedPath, caseInsensitive));
        }

        const localMeta = notesStore.readMeta ? await notesStore.readMeta() : {};
        for (const [path, resurrectMeta] of pendingResurrectMeta.entries()) {
          const pathGroupKey = toNoteMetaGroupKey(path, caseInsensitive);
          let hasLocalEntry = false;
          for (const [k, v] of Object.entries(localMeta)) {
            if (DANGEROUS_OBJECT_KEYS.has(k) || !isPlainRecord(v)) continue;
            try {
              const normalizedLocalKey = validateLanNotePathStrict(k);
              const localGroupKey = toNoteMetaGroupKey(normalizedLocalKey, caseInsensitive);
              if (deletedGroupKeys.has(localGroupKey)) {
                continue;
              }
              if (localGroupKey === pathGroupKey) {
                hasLocalEntry = true;
                break;
              }
            } catch {
              continue;
            }
          }
          if (!hasLocalEntry) {
            let matchedIncomingKey: string | null = null;
            for (const incomingKey of Object.keys(validatedIncomingMeta)) {
              if (toNoteMetaGroupKey(incomingKey, caseInsensitive) === pathGroupKey) {
                matchedIncomingKey = incomingKey;
                break;
              }
            }
            if (matchedIncomingKey !== null) {
              const existingIncoming = validatedIncomingMeta[matchedIncomingKey];
              const mergedTags = normalizeNoteMetaTags([
                ...resurrectMeta.tags,
                ...existingIncoming.tags,
              ]);
              const mergedStarred =
                existingIncoming.starred !== undefined
                  ? existingIncoming.starred
                  : resurrectMeta.starred;
              if (matchedIncomingKey !== path) {
                delete validatedIncomingMeta[matchedIncomingKey];
              }
              validatedIncomingMeta[path] = {
                tags: mergedTags,
                ...(mergedStarred !== undefined ? { starred: mergedStarred } : {}),
              };
            } else {
              validatedIncomingMeta[path] = resurrectMeta;
            }
          }
        }
        const { merged: mergedMeta, changed: metaChanged } = mergeNoteMetaMaps(
          localMeta,
          validatedIncomingMeta,
          validatedRemovedTags,
          actuallyDeletedPaths,
          {
            caseInsensitive,
            recreatedPaths: writtenPushPaths,
            survivingIncomingPaths: serverPathsSet,
          },
        );
        if (metaChanged && notesStore.writeMeta) {
          await notesStore.writeMeta(mergedMeta);
        }

        return {
          ok: true,
          pullFiles,
          mergedMeta,
          notesSynced: notesSynced + pullFiles.length,
          serverPaths,
        };
      };

      const response = options.withNotesLock ? await options.withNotesLock(run) : await run();
      if (!server || res.destroyed || res.writableEnded) {
        return;
      }
      options.assertSyncAllowed?.();
      lastReceipt = {
        kind: 'notes',
        mobileDeviceId: session.mobileDeviceId,
        mobileDeviceName: session.mobileDeviceName,
        at: nowIso(),
        notesSynced: response.notesSynced,
      };
      notifyStateChange();
      sendJson(res, 200, response);
    });
  };

  const handleRequest = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const pathname = (req.url ?? '/').split('?')[0];
    const method = (req.method ?? 'GET').toUpperCase();

    try {
      if (pathname === MOBILE_LAN_SYNC_ENDPOINTS.health) {
        if (method !== 'GET') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        handleHealth(res);
        return;
      }

      if (pathname === MOBILE_LAN_SYNC_ENDPOINTS.pair) {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        await handlePair(req, res);
        return;
      }

      if (pathname === MOBILE_LAN_SYNC_ENDPOINTS.delta) {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        await handleDelta(req, res);
        return;
      }

      if (pathname === MOBILE_LAN_SYNC_ENDPOINTS.notesSync) {
        if (method !== 'POST') {
          sendJson(res, 405, { ok: false, error: 'METHOD_NOT_ALLOWED' });
          return;
        }
        await handleNotesSync(req, res);
        return;
      }

      sendJson(res, 404, { ok: false, error: 'NOT_FOUND' });
    } catch (error) {
      if (error instanceof MobileLanSyncHttpError) {
        sendJson(
          res,
          error.statusCode,
          { ok: false, error: error.errorCode, message: error.message },
          error.retryAfterSeconds ? { 'Retry-After': String(error.retryAfterSeconds) } : undefined,
        );
        return;
      }
      if (error instanceof Error && error.message === 'REQUEST_ABORTED') {
        if (res.writableEnded || res.destroyed || res.closed) {
          return;
        }
        sendJson(res, 400, { ok: false, error: 'REQUEST_ABORTED', message: '请求已中断' });
        return;
      }
      if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(
          res,
          413,
          { ok: false, error: 'PAYLOAD_TOO_LARGE', message: '请求体积超出限制' },
          { Connection: 'close' },
        );
        destroyReqAfterResponse(req, res);
        return;
      }
      if (error instanceof Error && error.message === 'REQUEST_TIMEOUT') {
        sendJson(
          res,
          408,
          { ok: false, error: 'REQUEST_TIMEOUT', message: '读取请求体超时' },
          { Connection: 'close' },
        );
        destroyReqAfterResponse(req, res);
        return;
      }
      if (error instanceof SyntaxError) {
        sendJson(res, 400, { ok: false, error: 'INVALID_JSON', message: '无法解析 JSON 请求体' });
        return;
      }
      sendJson(res, 500, { ok: false, error: 'INTERNAL_ERROR', message: '局域网同步服务内部错误' });
    }
  };

  return {
    async start() {
      while (stopPromise) {
        await stopPromise.catch(() => undefined);
      }
      if (startPromise) {
        return startPromise;
      }
      if (server) {
        const rawAddress = server.address();
        if (!rawAddress || typeof rawAddress !== 'object') {
          throw new Error('同步服务监听地址不可用');
        }
        return { host, port: rawAddress.port, hostUrl: activeHostUrl };
      }

      const instance = http.createServer((req, res) => {
        void handleRequest(req, res);
      });
      instance.headersTimeout = SERVER_HEADERS_TIMEOUT_MS;
      instance.requestTimeout = SERVER_REQUEST_TIMEOUT_MS;
      server = instance;

      const pending = (async (): Promise<{ host: string; port: number; hostUrl: string }> => {
        try {
          await new Promise<void>((resolve, reject) => {
            const cleanup = (): void => {
              instance.removeListener('error', onError);
              instance.removeListener('close', onClose);
            };
            const onError = (err: Error): void => {
              cleanup();
              reject(err);
            };
            const onClose = (): void => {
              cleanup();
              reject(new Error('同步服务在启动过程中已被停止'));
            };
            instance.once('error', onError);
            instance.once('close', onClose);
            instance.listen(configuredPort, host, () => {
              cleanup();
              instance.on('error', (err) => {
                console.warn('[mobileLanSyncService] HTTP server runtime error:', err);
              });
              resolve();
            });
          });
        } catch (err) {
          if (server === instance) {
            server = null;
          }
          throw err;
        }

        if (server !== instance) {
          if (typeof instance.closeAllConnections === 'function') {
            instance.closeAllConnections();
          } else {
            instance.closeIdleConnections?.();
          }
          await new Promise<void>((resolve) => {
            instance.close(() => resolve());
          });
          throw new Error('同步服务在启动过程中已被停止');
        }

        const rawAddress = instance.address();
        if (!rawAddress || typeof rawAddress !== 'object') {
          if (server === instance) {
            server = null;
          }
          await new Promise<void>((resolve) => {
            instance.close(() => resolve());
          });
          throw new Error('同步服务监听地址不可用');
        }

        const address: AddressInfo = rawAddress;
        const advertisedHost =
          options.advertiseHost?.trim()
          || (host === '0.0.0.0' || host === '::' ? detectPrimaryLanIpv4() : host);
        const formattedHost =
          advertisedHost.includes(':') && !advertisedHost.startsWith('[')
            ? `[${advertisedHost}]`
            : advertisedHost;
        activeHostUrl = `http://${formattedHost}:${address.port}`;
        notifyStateChange();
        return { host, port: address.port, hostUrl: activeHostUrl };
      })();

      startPromise = pending;
      try {
        return await pending;
      } finally {
        if (startPromise === pending) {
          startPromise = null;
        }
      }
    },

    stop() {
      if (stopPromise) {
        return stopPromise;
      }
      const runStop = async (): Promise<void> => {
        const instance = server;
        const pendingStart = startPromise;
        server = null;
        startPromise = null;
        const hadPairing = pairingSession !== null;
        pairingSession = null;
        if (instance) {
          if (typeof instance.closeAllConnections === 'function') {
            instance.closeAllConnections();
          } else {
            instance.closeIdleConnections?.();
          }
          await new Promise<void>((resolve, reject) => {
            instance.close((err) => {
              if (err && (err as NodeJS.ErrnoException).code !== 'ERR_SERVER_NOT_RUNNING') {
                reject(err);
              } else {
                resolve();
              }
            });
          });
        }
        if (pendingStart) {
          await pendingStart.catch(() => undefined);
        }
        let lastChain: Promise<void> | null = null;
        while (lastChain !== syncLockChain) {
          lastChain = syncLockChain;
          await lastChain.catch(() => undefined);
        }
        if (instance || hadPairing) {
          notifyStateChange();
        }
      };
      const pending = runStop().finally(() => {
        if (stopPromise === pending) {
          stopPromise = null;
        }
      });
      stopPromise = pending;
      return pending;
    },

    createPairingSession(createOptions) {
      const ttlMs = createOptions?.ttlMs ?? pairingTtlMs;
      const pairingCode =
        createOptions?.pairingCode !== undefined
          ? createOptions.pairingCode.trim()
          : String(randomInt(0, 1_000_000)).padStart(6, '0');
      if (!isValidPairingCode(pairingCode)) {
        throw new Error('配对码必须为 6 位数字');
      }
      if (createOptions?.allowApiKeyTransfer !== undefined) {
        allowApiKeyTransfer = Boolean(createOptions.allowApiKeyTransfer);
      }
      const createdMs = nowMs();
      const createdAt = new Date(createdMs).toISOString();
      const expiresAt = new Date(createdMs + ttlMs).toISOString();
      const qrPayload = encodePairingQrPayload({
        hostUrl: activeHostUrl,
        pairingCode,
        deviceId: options.deviceId,
        deviceName: options.deviceName,
      });

      pairingSession = {
        hostUrl: activeHostUrl,
        pairingCode,
        qrPayload,
        deviceId: options.deviceId,
        deviceName: options.deviceName,
        createdAt,
        expiresAt,
        allowApiKeyTransfer,
        apiKeyTransferred: false,
        failedAttempts: 0,
        locked: false,
      };
      notifyStateChange();
      return { ...pairingSession };
    },

    getActivePairingSession() {
      return pairingSession ? { ...pairingSession } : null;
    },

    getStatusSnapshot,

    setAllowApiKeyTransfer(allow) {
      allowApiKeyTransfer = Boolean(allow);
      if (pairingSession) {
        pairingSession.allowApiKeyTransfer = allowApiKeyTransfer;
      }
      notifyStateChange();
      return pairingSession ? { ...pairingSession } : null;
    },

    revokeSessions() {
      bearerSessions.clear();
      pairingSession = null;
      notifyStateChange();
    },

    refreshStatus() {
      notifyStateChange();
    },
  };
}

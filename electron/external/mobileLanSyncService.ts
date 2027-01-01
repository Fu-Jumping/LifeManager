import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import { mergeWaterRecords } from '../../src/commands/waterModel';
import { DEFAULT_SETTINGS, normalizeSettings } from '../../src/shared/settings';
import type { AppSettings, DailyJournal, DailyWater, DBData } from '../../src/types';
import { compareIsoTimestamps, isSoftDeleted } from '../../src/utils/syncFilters';
import {
  DANGEROUS_OBJECT_KEYS,
  MOBILE_LAN_SYNC_ARRAY_COLLECTIONS,
  MOBILE_LAN_SYNC_ENDPOINTS,
  MOBILE_LAN_SYNC_PROTOCOL_VERSION,
  encodePairingQrPayload,
  encryptApiKeyEnvelope,
  isValidPairingCode,
  normalizeLanNotePosixPath,
  type LanSyncAiV2Payload,
  type LanSyncArrayCollectionKey,
  type LanSyncDatasetPayload,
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
  type MobileLanSyncPairingSession,
  type MobileLanSyncPairRequest,
  type MobileLanSyncPairResponse,
} from './mobileLanSyncContract';

const MAX_JSON_BODY_BYTES = 8 * 1024 * 1024;
const DEFAULT_PAIRING_TTL_MS = 5 * 60 * 1000;
const DEFAULT_MAX_PAIRING_ATTEMPTS = 5;
const SERVER_HEADERS_TIMEOUT_MS = 10_000;
const SERVER_REQUEST_TIMEOUT_MS = 30_000;
const BODY_READ_TIMEOUT_MS = 15_000;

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
  revokeSessions: () => void;
}

interface SyncEntityLike {
  id?: string;
  date?: string;
  createdAt?: string;
  updatedAt?: string;
  deletedAt?: string | null;
  executedAt?: string;
  generatedAt?: string;
  lastUsedAt?: string;
}

interface ActiveBearerSession {
  token: string;
  mobileDeviceId: string;
  mobileDeviceName: string;
  createdAt: string;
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
    item.executedAt,
    item.generatedAt,
    item.lastUsedAt,
    item.createdAt,
  );
}

function constantTimeStringEqual(left: string, right: string): boolean {
  const leftHash = createHash('sha256').update(left, 'utf8').digest();
  const rightHash = createHash('sha256').update(right, 'utf8').digest();
  return timingSafeEqual(leftHash, rightHash);
}

const VIRTUAL_ADAPTER_PATTERN =
  /vethernet|wsl|hyper-v|vmware|vmnet|virtualbox|vbox|docker|tailscale|zerotier|\bmeta\b|clash|mihomo|utun|\btun\d*\b|\btap\d*\b/i;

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

function extractSafeUserSettings(
  settings: AppSettings | LanSyncSettingsPayload | null | undefined,
): LanSyncSettingsPayload | undefined {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) {
    return undefined;
  }
  const out: LanSyncSettingsPayload = {};

  if (settings.general) {
    out.general = {
      ...(settings.general.username !== undefined ? { username: settings.general.username } : {}),
      ...(settings.general.avatar !== undefined ? { avatar: settings.general.avatar } : {}),
      ...(settings.general.theme !== undefined ? { theme: settings.general.theme } : {}),
      ...(settings.general.signature !== undefined ? { signature: settings.general.signature } : {}),
      ...(settings.general.greetings !== undefined ? { greetings: cloneJson(settings.general.greetings) } : {}),
    };
  }
  if (settings.companion) {
    out.companion = cloneJson(settings.companion);
  }
  if (settings.schedule) {
    out.schedule = cloneJson(settings.schedule);
  }
  if (settings.focus) {
    out.focus = {
      ...(settings.focus.defaultDuration !== undefined
        ? { defaultDuration: settings.focus.defaultDuration }
        : {}),
      ...(settings.focus.allowManualEntry !== undefined
        ? { allowManualEntry: settings.focus.allowManualEntry }
        : {}),
      ...(settings.focus.pomodoro !== undefined ? { pomodoro: cloneJson(settings.focus.pomodoro) } : {}),
      ...(settings.focus.display !== undefined ? { display: cloneJson(settings.focus.display) } : {}),
    };
  }
  if (settings.notifications) {
    out.notifications = {
      ...(settings.notifications.dailySummary !== undefined
        ? { dailySummary: cloneJson(settings.notifications.dailySummary) }
        : {}),
      ...(settings.notifications.focusReminder !== undefined
        ? { focusReminder: cloneJson(settings.notifications.focusReminder) }
        : {}),
    };
  }
  if (settings.diet) {
    out.diet = cloneJson(settings.diet);
  }
  if (settings.dailySummary) {
    out.dailySummary = {
      ...(settings.dailySummary.sections !== undefined
        ? { sections: cloneJson(settings.dailySummary.sections) }
        : {}),
      ...(settings.dailySummary.journalTemplates !== undefined
        ? { journalTemplates: cloneJson(settings.dailySummary.journalTemplates) }
        : {}),
    };
  }
  if (
    settings.interface
    && (settings.interface.themeAccent !== undefined || settings.interface.colorModePref !== undefined)
  ) {
    out.interface = {
      ...(settings.interface.themeAccent !== undefined
        ? { themeAccent: settings.interface.themeAccent }
        : {}),
      ...(settings.interface.colorModePref !== undefined
        ? { colorModePref: settings.interface.colorModePref }
        : {}),
    };
  }
  if (
    settings.ai
    && (settings.ai.allowWellnessWrites !== undefined || settings.ai.replyLength !== undefined)
  ) {
    out.ai = {
      ...(settings.ai.allowWellnessWrites !== undefined
        ? { allowWellnessWrites: settings.ai.allowWellnessWrites }
        : {}),
      ...(settings.ai.replyLength !== undefined ? { replyLength: settings.ai.replyLength } : {}),
    };
  }

  return out;
}

function mergeSafeUserSettings(
  baseSettings: AppSettings,
  incomingRaw: AppSettings | LanSyncSettingsPayload,
): AppSettings {
  const safeIncoming = extractSafeUserSettings(incomingRaw);
  if (!safeIncoming) {
    return baseSettings;
  }
  return normalizeSettings({
    ...baseSettings,
    general: {
      ...baseSettings.general,
      ...(safeIncoming.general?.username ? { username: safeIncoming.general.username } : {}),
      ...(safeIncoming.general?.avatar !== undefined ? { avatar: safeIncoming.general.avatar } : {}),
      ...(safeIncoming.general?.theme ? { theme: safeIncoming.general.theme } : {}),
      ...(safeIncoming.general?.signature !== undefined
        ? { signature: safeIncoming.general.signature }
        : {}),
      ...(safeIncoming.general?.greetings !== undefined
        ? { greetings: { ...baseSettings.general.greetings, ...safeIncoming.general.greetings } }
        : {}),
    },
    companion: {
      ...baseSettings.companion,
      ...safeIncoming.companion,
    },
    schedule: {
      ...baseSettings.schedule,
      ...safeIncoming.schedule,
    },
    focus: {
      ...baseSettings.focus,
      ...(safeIncoming.focus?.defaultDuration !== undefined
        ? { defaultDuration: safeIncoming.focus.defaultDuration }
        : {}),
      ...(safeIncoming.focus?.allowManualEntry !== undefined
        ? { allowManualEntry: safeIncoming.focus.allowManualEntry }
        : {}),
      pomodoro: {
        ...baseSettings.focus.pomodoro,
        ...safeIncoming.focus?.pomodoro,
      },
      display: {
        ...baseSettings.focus.display,
        ...safeIncoming.focus?.display,
      },
    },
    notifications: {
      dailySummary: {
        ...baseSettings.notifications.dailySummary,
        ...safeIncoming.notifications?.dailySummary,
      },
      focusReminder: {
        ...baseSettings.notifications.focusReminder,
        ...safeIncoming.notifications?.focusReminder,
      },
    },
    interface: {
      ...baseSettings.interface,
      ...(safeIncoming.interface?.themeAccent !== undefined
        ? { themeAccent: safeIncoming.interface.themeAccent }
        : {}),
      ...(safeIncoming.interface?.colorModePref !== undefined
        ? { colorModePref: safeIncoming.interface.colorModePref }
        : {}),
    },
    diet: {
      ...baseSettings.diet,
      ...safeIncoming.diet,
    },
    dailySummary: {
      sections: {
        ...baseSettings.dailySummary.sections,
        ...safeIncoming.dailySummary?.sections,
      },
      journalTemplates:
        safeIncoming.dailySummary?.journalTemplates ?? baseSettings.dailySummary.journalTemplates,
    },
    ai: {
      ...baseSettings.ai,
      ...(safeIncoming.ai?.allowWellnessWrites !== undefined
        ? { allowWellnessWrites: safeIncoming.ai.allowWellnessWrites }
        : {}),
      ...(safeIncoming.ai?.replyLength !== undefined
        ? { replyLength: safeIncoming.ai.replyLength }
        : {}),
    },
  }).settings;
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

async function readJsonBody(
  req: IncomingMessage,
  bodyReadTimeoutMs = BODY_READ_TIMEOUT_MS,
): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  return new Promise<unknown>((resolve, reject) => {
    let settled = false;
    const finishReject = (err: Error): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      req.removeListener('data', onData);
      req.removeListener('end', onEnd);
      req.removeListener('error', onError);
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
      req.removeListener('data', onData);
      req.removeListener('error', onError);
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

    req.on('data', onData);
    req.once('end', onEnd);
    req.once('error', onError);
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
  const anonymous: unknown[] = [];
  let appliedCount = 0;

  for (const item of localRaw) {
    if (!isPlainRecord(item)) {
      anonymous.push(item);
      continue;
    }
    const entity = item as SyncEntityLike;
    const key =
      collection === 'waterRecords'
        ? (typeof entity.date === 'string' && entity.date.trim() ? entity.date.trim() : entity.id)
        : entity.id;
    if (typeof key !== 'string' || !key.trim()) {
      anonymous.push(item);
      continue;
    }
    const normalizedKey = key.trim();
    const existingLocal = byId.get(normalizedKey);
    if (collection === 'waterRecords' && existingLocal) {
      const mergedLocal = mergeWaterRecords(
        existingLocal as Partial<DailyWater>,
        cloneJson(entity) as Partial<DailyWater>,
        defaultWaterGoal,
      );
      byId.set(normalizedKey, mergedLocal as unknown as SyncEntityLike);
    } else {
      byId.set(normalizedKey, cloneJson(entity));
    }
  }

  for (const item of incomingRaw) {
    if (!isPlainRecord(item)) {
      continue;
    }
    const incoming = cloneJson(item) as SyncEntityLike;
    const key =
      collection === 'waterRecords'
        ? (typeof incoming.date === 'string' && incoming.date.trim() ? incoming.date.trim() : incoming.id)
        : incoming.id;
    if (typeof key !== 'string' || !key.trim()) {
      continue;
    }
    const normalizedKey = key.trim();

    const existing = byId.get(normalizedKey);
    if (!existing) {
      byId.set(normalizedKey, incoming);
      appliedCount += 1;
      continue;
    }

    if (collection === 'waterRecords') {
      const mergedWater = mergeWaterRecords(
        existing as Partial<DailyWater>,
        incoming as Partial<DailyWater>,
        defaultWaterGoal,
      );
      if (JSON.stringify(mergedWater) !== JSON.stringify(existing)) {
        byId.set(normalizedKey, mergedWater as unknown as SyncEntityLike);
        appliedCount += 1;
      }
      continue;
    }

    const existingTs = resolveEntityTimestamp(existing);
    const incomingTs = resolveEntityTimestamp(incoming);
    if (compareIsoTimestamps(incomingTs, existingTs) > 0) {
      byId.set(normalizedKey, incoming);
      appliedCount += 1;
    } else if (
      compareIsoTimestamps(incomingTs, existingTs) === 0
      && isSoftDeleted(incoming.deletedAt)
      && !isSoftDeleted(existing.deletedAt)
    ) {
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
  for (const [date, entry] of Object.entries(localJournals)) {
    if (DANGEROUS_OBJECT_KEYS.has(date) || !isPlainRecord(entry)) {
      continue;
    }
    merged[date] = cloneJson(entry);
  }
  const changedDates: string[] = [];

  for (const [date, incoming] of Object.entries(incomingJournals)) {
    if (DANGEROUS_OBJECT_KEYS.has(date) || !isPlainRecord(incoming)) {
      continue;
    }
    const hasExisting = Object.prototype.hasOwnProperty.call(merged, date);
    if (!hasExisting) {
      merged[date] = cloneJson(incoming);
      changedDates.push(date);
      continue;
    }
    const existing = merged[date];
    if (compareIsoTimestamps(incoming.updatedAt, existing.updatedAt) > 0) {
      merged[date] = cloneJson(incoming);
      changedDates.push(date);
    }
  }

  return { merged, changedDates };
}

function mergeAiV2Lww(
  localAi: LanSyncAiV2Payload,
  incomingAi: LanSyncAiV2Payload,
): { merged: LanSyncAiV2Payload; appliedCount: number } {
  let appliedCount = 0;

  // 1. user_profile_fields — 保护本地 user_locked 以及防 ai_inferred 覆写 user_edited
  const profileMap = new Map(
    (localAi.userProfileFields ?? []).map((field) => [field.fieldKey, cloneJson(field)]),
  );
  for (const incoming of incomingAi.userProfileFields ?? []) {
    const existing = profileMap.get(incoming.fieldKey);
    if (!existing) {
      profileMap.set(incoming.fieldKey, cloneJson(incoming));
      appliedCount += 1;
      continue;
    }
    if (existing.authority === 'user_locked' && incoming.authority !== 'user_locked') {
      continue;
    }
    if (existing.authority === 'user_edited' && incoming.authority === 'ai_inferred') {
      continue;
    }
    if (compareIsoTimestamps(incoming.updatedAt, existing.updatedAt) > 0) {
      profileMap.set(incoming.fieldKey, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  // 2. profile_revision_proposals — 保护已决议提议不被 pending 覆写
  const proposalMap = new Map(
    (localAi.profileRevisionProposals ?? []).map((prop) => [prop.id, cloneJson(prop)]),
  );
  for (const incoming of incomingAi.profileRevisionProposals ?? []) {
    const existing = proposalMap.get(incoming.id);
    if (existing && existing.status !== 'pending' && incoming.status === 'pending') {
      continue;
    }
    const incomingTs = pickLatestIso(incoming.resolvedAt, incoming.createdAt);
    const existingTs = existing ? pickLatestIso(existing.resolvedAt, existing.createdAt) : null;
    if (!existing || compareIsoTimestamps(incomingTs, existingTs) > 0) {
      proposalMap.set(incoming.id, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  // 3. memory_items — 包含 invalidAt，同时间戳优先软删除墓碑
  const memoryMap = new Map<string, LanSyncMemoryItemRecord>(
    (localAi.memoryItems ?? []).map((mem) => [mem.id, cloneJson(mem)]),
  );
  for (const incoming of incomingAi.memoryItems ?? []) {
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
    if (
      cmp > 0
      || (cmp === 0 && isSoftDeleted(incoming.deletedAt) && !isSoftDeleted(existing.deletedAt))
    ) {
      memoryMap.set(incoming.id, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  // 4. memory_provenance（并集去重）
  const provMap = new Map<string, LanSyncMemoryProvenanceRecord>();
  const provKey = (item: LanSyncMemoryProvenanceRecord): string =>
    `${item.memoryId}|${item.sourceType}|${item.sourceId}|${item.sourceDate}`;
  for (const item of localAi.memoryProvenance ?? []) {
    provMap.set(provKey(item), cloneJson(item));
  }
  for (const incoming of incomingAi.memoryProvenance ?? []) {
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
  for (const item of localAi.memoryAuditLog ?? []) {
    auditMap.set(auditKey(item), cloneJson(item));
  }
  for (const incoming of incomingAi.memoryAuditLog ?? []) {
    const key = auditKey(incoming);
    if (!auditMap.has(key)) {
      auditMap.set(key, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  // 6. agent_pending_runs
  const runMap = new Map<string, LanSyncPendingRunRecord>(
    (localAi.agentPendingRuns ?? []).map((run) => [run.runId, cloneJson(run)]),
  );
  for (const incoming of incomingAi.agentPendingRuns ?? []) {
    const existing = runMap.get(incoming.runId);
    if (!existing || compareIsoTimestamps(incoming.updatedAt, existing.updatedAt) > 0) {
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
          const ts = resolveEntityTimestamp(item as SyncEntityLike);
          // 缺失时间戳的本地记录也必须包含，防止静默漏同步
          return ts === null || compareIsoTimestamps(ts, cursor) > 0;
        })
      : raw;
    if (filtered.length > 0) {
      collections[col] = cloneJson(filtered);
      pulledCount += filtered.length;
    }
  }

  const journals: Record<string, DailyJournal> = {};
  for (const [date, journal] of Object.entries(snapshot.journals ?? {})) {
    if (DANGEROUS_OBJECT_KEYS.has(date) || !isPlainRecord(journal)) continue;
    const ts = journal.updatedAt ?? null;
    if (!cursor || !ts || compareIsoTimestamps(ts, cursor) > 0) {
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
      (f) => !cursor || !f.updatedAt || compareIsoTimestamps(f.updatedAt, cursor) > 0,
    );
    if (fields.length > 0) {
      filteredAiV2.userProfileFields = cloneJson(fields);
      pulledCount += fields.length;
    }

    const proposals = (aiV2.profileRevisionProposals ?? []).filter((p) => {
      if (!cursor) return true;
      const ts = pickLatestIso(p.resolvedAt, p.createdAt);
      return ts === null || compareIsoTimestamps(ts, cursor) > 0;
    });
    if (proposals.length > 0) {
      filteredAiV2.profileRevisionProposals = cloneJson(proposals);
      pulledCount += proposals.length;
    }

    const memories = (aiV2.memoryItems ?? []).filter((m) => {
      if (!cursor) return true;
      const ts = pickLatestIso(m.deletedAt, m.invalidAt, m.lastConfirmedAt, m.createdAt);
      return ts === null || compareIsoTimestamps(ts, cursor) > 0;
    });
    if (memories.length > 0) {
      filteredAiV2.memoryItems = cloneJson(memories);
      pulledCount += memories.length;
    }

    const provenance = (aiV2.memoryProvenance ?? []).filter(
      (p) => !cursor || !p.createdAt || compareIsoTimestamps(p.createdAt, cursor) > 0,
    );
    if (provenance.length > 0) {
      filteredAiV2.memoryProvenance = cloneJson(provenance);
      pulledCount += provenance.length;
    }

    const auditLog = (aiV2.memoryAuditLog ?? []).filter(
      (a) => !cursor || !a.createdAt || compareIsoTimestamps(a.createdAt, cursor) > 0,
    );
    if (auditLog.length > 0) {
      filteredAiV2.memoryAuditLog = cloneJson(auditLog);
      pulledCount += auditLog.length;
    }

    const pendingRuns = (aiV2.agentPendingRuns ?? []).filter(
      (r) => !cursor || !r.updatedAt || compareIsoTimestamps(r.updatedAt, cursor) > 0,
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

function mergeNoteMetaMaps(
  localMeta: Record<string, LanSyncNoteMetaEntry>,
  incomingMeta: Record<string, LanSyncNoteMetaEntry>,
): { merged: Record<string, LanSyncNoteMetaEntry>; changed: boolean } {
  const merged: Record<string, LanSyncNoteMetaEntry> = Object.create(null) as Record<
    string,
    LanSyncNoteMetaEntry
  >;
  for (const [k, v] of Object.entries(localMeta)) {
    if (DANGEROUS_OBJECT_KEYS.has(k) || !isPlainRecord(v)) continue;
    let normalizedKey: string;
    try {
      normalizedKey = normalizeLanNotePosixPath(k);
    } catch {
      continue;
    }
    const tags = Array.isArray(v.tags)
      ? Array.from(new Set(v.tags.filter((tag): tag is string => typeof tag === 'string')))
      : [];
    merged[normalizedKey] = {
      tags,
      ...(typeof v.starred === 'boolean' ? { starred: v.starred } : {}),
    };
  }
  let changed = false;

  for (const [rawKey, entry] of Object.entries(incomingMeta)) {
    if (DANGEROUS_OBJECT_KEYS.has(rawKey) || !isPlainRecord(entry)) continue;
    const normalizedPath = normalizeLanNotePosixPath(rawKey);
    const cleanTags = Array.isArray(entry.tags)
      ? Array.from(new Set(entry.tags.filter((tag): tag is string => typeof tag === 'string')))
      : [];
    const hasExisting = Object.prototype.hasOwnProperty.call(merged, normalizedPath);
    if (!hasExisting) {
      merged[normalizedPath] = {
        tags: cleanTags,
        ...(entry.starred !== undefined ? { starred: Boolean(entry.starred) } : {}),
      };
      changed = true;
      continue;
    }
    const existing = merged[normalizedPath];
    const nextTags = Array.from(new Set([...existing.tags, ...cleanTags]));
    const nextStarred = entry.starred !== undefined ? Boolean(entry.starred) : existing.starred;
    if (
      nextTags.length !== existing.tags.length
      || nextStarred !== existing.starred
    ) {
      merged[normalizedPath] = {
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
  const maxPairingAttempts = options.maxPairingAttempts ?? DEFAULT_MAX_PAIRING_ATTEMPTS;
  const bodyReadTimeoutMs = options.bodyReadTimeoutMs ?? BODY_READ_TIMEOUT_MS;
  const nowMs = options.now ?? (() => Date.now());
  const nowIso = options.nowIso ?? (() => new Date(nowMs()).toISOString());

  let server: Server | null = null;
  let activeHostUrl = `http://${host}:${configuredPort}`;
  let pairingSession: MobileLanSyncPairingSession | null = null;
  const bearerSessions = new Map<string, ActiveBearerSession>();
  let syncLockChain: Promise<void> = Promise.resolve();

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

  const requireAuthorizedSession = (req: IncomingMessage, res: ServerResponse): ActiveBearerSession | null => {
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
      activeSession.locked = true;
      sendJson(res, 429, { ok: false, error: 'PAIRING_LOCKED', message: '错误次数过多，本次配对已锁定' });
      return;
    }

    const candidateCode = typeof body.pairingCode === 'string' ? body.pairingCode.trim() : '';
    if (!isValidPairingCode(candidateCode) || !constantTimeStringEqual(candidateCode, activeSession.pairingCode)) {
      activeSession.failedAttempts += 1;
      if (activeSession.failedAttempts >= maxPairingAttempts) {
        activeSession.locked = true;
        sendJson(res, 429, {
          ok: false,
          error: 'PAIRING_LOCKED',
          message: '错误次数过多，本次配对已锁定',
          remainingAttempts: 0,
        });
        return;
      }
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

    const sessionToken = randomBytes(32).toString('hex');
    bearerSessions.set(sessionToken, {
      token: sessionToken,
      mobileDeviceId,
      mobileDeviceName,
      createdAt: nowIso(),
    });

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
        if (rawKey) {
          encryptedApiKeyEnvelope = encryptApiKeyEnvelope(rawKey, activeSession.pairingCode);
        } else {
          activeSession.apiKeyTransferred = false;
        }
      } catch (err) {
        activeSession.apiKeyTransferred = false;
        throw err;
      }
    }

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
    if (!requireAuthorizedSession(req, res)) {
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

    await withSyncLock(async () => {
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
      if (changedJournalDates.length > 0 && options.onJournalsChanged) {
        try {
          await options.onJournalsChanged(changedJournalDates);
        } catch (err) {
          console.warn('[mobileLanSyncService] onJournalsChanged callback failed:', err);
        }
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
      sendJson(res, 200, response);
    });
  };

  const handleNotesSync = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (!requireAuthorizedSession(req, res)) {
      return;
    }
    if (!options.notesStore) {
      sendJson(res, 200, {
        ok: true,
        pullFiles: [],
        mergedMeta: {},
        notesSynced: 0,
      } satisfies MobileLanSyncNotesResponse);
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
    const incomingMetaRaw = isPlainRecord(body.noteMeta) ? body.noteMeta : {};

    // 校验所有路径、重复路径（忽略大小写）与元数据格式，拒绝恶意或畸形负载
    const clientManifestMap = new Map<string, LanSyncNoteManifestEntry>();
    const validatedPushFiles: LanSyncNoteFilePayload[] = [];
    const validatedIncomingMeta: Record<string, LanSyncNoteMetaEntry> = Object.create(null) as Record<
      string,
      LanSyncNoteMetaEntry
    >;
    const seenPushLower = new Set<string>();
    const seenMetaLower = new Set<string>();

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
        ) {
          sendJson(res, 400, {
            ok: false,
            error: 'INVALID_NOTE_FILE',
            message: 'pushFiles 条目格式无效',
          });
          return;
        }
        const normalizedPath = normalizeLanNotePosixPath(file.path);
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

        const actualSha = sha256HexUtf8(file.content);
        if (typeof file.sha256 === 'string' && file.sha256 && file.sha256.toLowerCase() !== actualSha) {
          sendJson(res, 400, {
            ok: false,
            error: 'SHA256_MISMATCH',
            message: `笔记内容摘要不一致：${normalizedPath}`,
          });
          return;
        }
        validatedPushFiles.push({
          path: normalizedPath,
          content: file.content,
          sha256: actualSha,
          updatedAt: typeof file.updatedAt === 'string' && file.updatedAt ? file.updatedAt : nowIso(),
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
        const normalizedPath = normalizeLanNotePosixPath(rawKey);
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
          tags: rawEntry.tags,
          ...(rawEntry.starred !== undefined ? { starred: rawEntry.starred } : {}),
        };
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
      let notesSynced = 0;
      for (const pushFile of validatedPushFiles) {
        const local = await notesStore.readFile(pushFile.path);
        if (!local) {
          await notesStore.writeFile(pushFile.path, pushFile.content, pushFile.updatedAt);
          notesSynced += 1;
          continue;
        }
        const localSha = sha256HexUtf8(local.content);
        if (localSha !== pushFile.sha256 && compareIsoTimestamps(pushFile.updatedAt, local.updatedAt) > 0) {
          await notesStore.writeFile(pushFile.path, pushFile.content, pushFile.updatedAt);
          notesSynced += 1;
        }
      }

      const pushedPaths = new Set(validatedPushFiles.map((f) => f.path));
      const pullFiles: LanSyncNoteFilePayload[] = [];
      const serverFiles = await notesStore.listFiles();
      for (const serverMeta of serverFiles) {
        let normalizedPath: string;
        try {
          normalizedPath = normalizeLanNotePosixPath(serverMeta.path);
        } catch {
          continue;
        }
        const serverEntry = await notesStore.readFile(normalizedPath);
        if (!serverEntry) {
          continue;
        }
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

      const localMeta = notesStore.readMeta ? await notesStore.readMeta() : {};
      const { merged: mergedMeta, changed: metaChanged } = mergeNoteMetaMaps(
        localMeta,
        validatedIncomingMeta,
      );
      if (metaChanged && notesStore.writeMeta) {
        await notesStore.writeMeta(mergedMeta);
      }

      const response: MobileLanSyncNotesResponse = {
        ok: true,
        pullFiles,
        mergedMeta,
        notesSynced: notesSynced + pullFiles.length,
      };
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
      if (error instanceof Error && error.message === 'PAYLOAD_TOO_LARGE') {
        sendJson(
          res,
          413,
          { ok: false, error: 'PAYLOAD_TOO_LARGE', message: '请求体积超出限制' },
          { Connection: 'close' },
        );
        return;
      }
      if (error instanceof Error && error.message === 'REQUEST_TIMEOUT') {
        sendJson(
          res,
          408,
          { ok: false, error: 'REQUEST_TIMEOUT', message: '读取请求体超时' },
          { Connection: 'close' },
        );
        const cleanup = (): void => {
          res.removeListener('finish', cleanup);
          res.removeListener('close', cleanup);
          req.destroy();
        };
        res.once('finish', cleanup);
        res.once('close', cleanup);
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
      if (server) {
        const address = server.address() as AddressInfo;
        return { host, port: address.port, hostUrl: activeHostUrl };
      }

      const instance = http.createServer((req, res) => {
        void handleRequest(req, res);
      });
      instance.headersTimeout = SERVER_HEADERS_TIMEOUT_MS;
      instance.requestTimeout = SERVER_REQUEST_TIMEOUT_MS;
      server = instance;

      await new Promise<void>((resolve, reject) => {
        instance.once('error', reject);
        instance.listen(configuredPort, host, () => {
          instance.removeListener('error', reject);
          resolve();
        });
      });

      const address = instance.address() as AddressInfo;
      const advertisedHost =
        options.advertiseHost?.trim()
        || (host === '0.0.0.0' || host === '::' ? detectPrimaryLanIpv4() : host);
      const formattedHost =
        advertisedHost.includes(':') && !advertisedHost.startsWith('[')
          ? `[${advertisedHost}]`
          : advertisedHost;
      activeHostUrl = `http://${formattedHost}:${address.port}`;
      return { host, port: address.port, hostUrl: activeHostUrl };
    },

    async stop() {
      const instance = server;
      server = null;
      if (!instance) {
        return;
      }
      instance.closeIdleConnections?.();
      await new Promise<void>((resolve, reject) => {
        instance.close((err) => {
          if (err) reject(err);
          else resolve();
        });
      });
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
        allowApiKeyTransfer:
          createOptions?.allowApiKeyTransfer ?? Boolean(options.allowApiKeyTransfer),
        apiKeyTransferred: false,
        failedAttempts: 0,
        locked: false,
      };
      return { ...pairingSession };
    },

    getActivePairingSession() {
      return pairingSession ? { ...pairingSession } : null;
    },

    revokeSessions() {
      bearerSessions.clear();
      pairingSession = null;
    },
  };
}

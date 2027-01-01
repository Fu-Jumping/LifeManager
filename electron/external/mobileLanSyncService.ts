import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import http, { type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mergeWaterRecords } from '../../src/commands/waterModel';
import { DEFAULT_SETTINGS, normalizeSettings } from '../../src/shared/settings';
import type { AppSettings, DailyJournal, DailyWater, DBData } from '../../src/types';
import { compareIsoTimestamps, isSoftDeleted } from '../../src/utils/syncFilters';
import {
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
  return pickLatestIso(item.updatedAt, item.deletedAt, item.createdAt);
}

function constantTimeStringEqual(left: string, right: string): boolean {
  const leftHash = createHash('sha256').update(left, 'utf8').digest();
  const rightHash = createHash('sha256').update(right, 'utf8').digest();
  return timingSafeEqual(leftHash, rightHash);
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload, 'utf8'),
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_JSON_BODY_BYTES) {
      const err = new Error('PAYLOAD_TOO_LARGE');
      throw err;
    }
    chunks.push(buf);
  }

  if (totalBytes === 0) {
    return {};
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  return JSON.parse(raw) as unknown;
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
): { merged: unknown[]; appliedCount: number } {
  const byId = new Map<string, SyncEntityLike>();
  const anonymous: unknown[] = [];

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
    byId.set(key, cloneJson(entity));
  }

  let appliedCount = 0;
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

    const existing = byId.get(key);
    if (!existing) {
      byId.set(key, incoming);
      appliedCount += 1;
      continue;
    }

    if (collection === 'waterRecords') {
      const mergedWater = mergeWaterRecords(
        existing as Partial<DailyWater>,
        incoming as Partial<DailyWater>,
      );
      if (JSON.stringify(mergedWater) !== JSON.stringify(existing)) {
        byId.set(key, mergedWater as unknown as SyncEntityLike);
        appliedCount += 1;
      }
      continue;
    }

    const existingTs = resolveEntityTimestamp(existing);
    const incomingTs = resolveEntityTimestamp(incoming);
    if (compareIsoTimestamps(incomingTs, existingTs) > 0) {
      byId.set(key, incoming);
      appliedCount += 1;
    } else if (
      compareIsoTimestamps(incomingTs, existingTs) === 0 &&
      isSoftDeleted(incoming.deletedAt) &&
      !isSoftDeleted(existing.deletedAt)
    ) {
      byId.set(key, incoming);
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
  const merged: Record<string, DailyJournal> = cloneJson(localJournals);
  const changedDates: string[] = [];

  for (const [date, incoming] of Object.entries(incomingJournals)) {
    if (!isPlainRecord(incoming)) {
      continue;
    }
    const existing = merged[date];
    if (!existing) {
      merged[date] = cloneJson(incoming);
      changedDates.push(date);
      continue;
    }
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

  // 1. user_profile_fields — 严格保护本地 user_locked 字段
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
    if (compareIsoTimestamps(incoming.updatedAt, existing.updatedAt) > 0) {
      profileMap.set(incoming.fieldKey, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  // 2. profile_revision_proposals
  const proposalMap = new Map(
    (localAi.profileRevisionProposals ?? []).map((prop) => [prop.id, cloneJson(prop)]),
  );
  for (const incoming of incomingAi.profileRevisionProposals ?? []) {
    const existing = proposalMap.get(incoming.id);
    const incomingTs = pickLatestIso(incoming.resolvedAt, incoming.createdAt);
    const existingTs = existing ? pickLatestIso(existing.resolvedAt, existing.createdAt) : null;
    if (!existing || compareIsoTimestamps(incomingTs, existingTs) > 0) {
      proposalMap.set(incoming.id, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  // 3. memory_items
  const memoryMap = new Map<string, LanSyncMemoryItemRecord>(
    (localAi.memoryItems ?? []).map((mem) => [mem.id, cloneJson(mem)]),
  );
  for (const incoming of incomingAi.memoryItems ?? []) {
    const existing = memoryMap.get(incoming.id);
    const incomingTs = pickLatestIso(
      incoming.deletedAt,
      incoming.invalidAt,
      incoming.lastConfirmedAt,
      incoming.createdAt,
    );
    const existingTs = existing
      ? pickLatestIso(
          existing.deletedAt,
          existing.invalidAt,
          existing.lastConfirmedAt,
          existing.createdAt,
        )
      : null;
    if (!existing || compareIsoTimestamps(incomingTs, existingTs) > 0) {
      memoryMap.set(incoming.id, cloneJson(incoming));
      appliedCount += 1;
    }
  }

  // 4. memory_provenance（幂等并集）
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

  // 5. memory_audit_log（幂等并集）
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
  sinceCursor?: string | null,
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
          return ts !== null && compareIsoTimestamps(ts, cursor) > 0;
        })
      : raw;
    if (filtered.length > 0) {
      collections[col] = cloneJson(filtered);
      pulledCount += filtered.length;
    }
  }

  const journals: Record<string, DailyJournal> = {};
  for (const [date, journal] of Object.entries(snapshot.journals ?? {})) {
    if (!cursor || compareIsoTimestamps(journal.updatedAt, cursor) > 0) {
      journals[date] = cloneJson(journal);
      pulledCount += 1;
    }
  }

  let settings: AppSettings | null | undefined;
  if (!cursor && snapshot.settings) {
    settings = cloneJson(snapshot.settings);
    pulledCount += 1;
  }

  const filteredAiV2: LanSyncAiV2Payload = {};
  if (aiV2) {
    const fields = (aiV2.userProfileFields ?? []).filter(
      (f) => !cursor || compareIsoTimestamps(f.updatedAt, cursor) > 0,
    );
    if (fields.length > 0) {
      filteredAiV2.userProfileFields = cloneJson(fields);
      pulledCount += fields.length;
    }

    const proposals = (aiV2.profileRevisionProposals ?? []).filter(
      (p) => !cursor || compareIsoTimestamps(pickLatestIso(p.resolvedAt, p.createdAt), cursor) > 0,
    );
    if (proposals.length > 0) {
      filteredAiV2.profileRevisionProposals = cloneJson(proposals);
      pulledCount += proposals.length;
    }

    const memories = (aiV2.memoryItems ?? []).filter((m) => {
      if (!cursor) return true;
      return compareIsoTimestamps(pickLatestIso(m.deletedAt, m.invalidAt, m.lastConfirmedAt, m.createdAt), cursor) > 0;
    });
    if (memories.length > 0) {
      filteredAiV2.memoryItems = cloneJson(memories);
      pulledCount += memories.length;
    }

    const provenance = (aiV2.memoryProvenance ?? []).filter(
      (p) => !cursor || compareIsoTimestamps(p.createdAt, cursor) > 0,
    );
    if (provenance.length > 0) {
      filteredAiV2.memoryProvenance = cloneJson(provenance);
      pulledCount += provenance.length;
    }

    const auditLog = (aiV2.memoryAuditLog ?? []).filter(
      (a) => !cursor || compareIsoTimestamps(a.createdAt, cursor) > 0,
    );
    if (auditLog.length > 0) {
      filteredAiV2.memoryAuditLog = cloneJson(auditLog);
      pulledCount += auditLog.length;
    }

    const pendingRuns = (aiV2.agentPendingRuns ?? []).filter(
      (r) => !cursor || compareIsoTimestamps(r.updatedAt, cursor) > 0,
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
  const merged: Record<string, LanSyncNoteMetaEntry> = {};
  for (const [k, v] of Object.entries(localMeta)) {
    merged[k] = {
      tags: [...v.tags],
      ...(v.starred !== undefined ? { starred: v.starred } : {}),
    };
  }
  let changed = false;

  for (const [rawKey, entry] of Object.entries(incomingMeta)) {
    const normalizedPath = normalizeLanNotePosixPath(rawKey);
    const existing = merged[normalizedPath];
    if (!existing) {
      merged[normalizedPath] = {
        tags: Array.from(new Set(entry.tags.filter((tag) => typeof tag === 'string'))),
        ...(entry.starred !== undefined ? { starred: Boolean(entry.starred) } : {}),
      };
      changed = true;
      continue;
    }
    const nextTags = Array.from(
      new Set([...existing.tags, ...entry.tags.filter((tag) => typeof tag === 'string')]),
    );
    const nextStarred = entry.starred !== undefined ? Boolean(entry.starred) : existing.starred;
    if (
      nextTags.length !== existing.tags.length ||
      nextStarred !== existing.starred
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
  const nowMs = options.now ?? (() => Date.now());
  const nowIso = options.nowIso ?? (() => new Date(nowMs()).toISOString());

  let server: Server | null = null;
  let activeHostUrl = `http://${host}:${configuredPort}`;
  let pairingSession: MobileLanSyncPairingSession | null = null;
  const bearerSessions = new Map<string, ActiveBearerSession>();

  const requireAuthorizedSession = (req: IncomingMessage, res: ServerResponse): ActiveBearerSession | null => {
    const token = extractBearerToken(req);
    if (!token) {
      sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED', message: '缺少配对会话令牌' });
      return null;
    }
    const session = bearerSessions.get(token);
    if (!session) {
      sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED', message: '配对会话令牌无效或已撤销' });
      return null;
    }
    return session;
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
    const rawBody = await readJsonBody(req);
    if (!isPlainRecord(rawBody)) {
      sendJson(res, 400, { ok: false, error: 'INVALID_BODY', message: '请求体格式错误' });
      return;
    }
    const body = rawBody as unknown as MobileLanSyncPairRequest;

    if (!pairingSession) {
      sendJson(res, 410, { ok: false, error: 'PAIRING_EXPIRED', message: '当前无有效配对会话' });
      return;
    }
    if (nowMs() > Date.parse(pairingSession.expiresAt)) {
      sendJson(res, 410, { ok: false, error: 'PAIRING_EXPIRED', message: '配对码已过期，请重新生成' });
      return;
    }
    if (pairingSession.locked || pairingSession.failedAttempts >= maxPairingAttempts) {
      pairingSession.locked = true;
      sendJson(res, 429, { ok: false, error: 'PAIRING_LOCKED', message: '错误次数过多，本次配对已锁定' });
      return;
    }

    const candidateCode = typeof body.pairingCode === 'string' ? body.pairingCode.trim() : '';
    if (!isValidPairingCode(candidateCode) || !constantTimeStringEqual(candidateCode, pairingSession.pairingCode)) {
      pairingSession.failedAttempts += 1;
      if (pairingSession.failedAttempts >= maxPairingAttempts) {
        pairingSession.locked = true;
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
        remainingAttempts: maxPairingAttempts - pairingSession.failedAttempts,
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
      pairingSession.allowApiKeyTransfer &&
      body.requestApiKey === true &&
      !pairingSession.apiKeyTransferred &&
      options.getApiKey
    ) {
      const rawKey = (await options.getApiKey())?.trim() ?? '';
      if (rawKey) {
        encryptedApiKeyEnvelope = encryptApiKeyEnvelope(rawKey, pairingSession.pairingCode);
        pairingSession.apiKeyTransferred = true;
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
    const rawBody = await readJsonBody(req);
    if (!isPlainRecord(rawBody)) {
      sendJson(res, 400, { ok: false, error: 'INVALID_BODY', message: '请求体格式错误' });
      return;
    }
    const body = rawBody as unknown as MobileLanSyncDeltaRequest;
    const clientChanges: LanSyncDatasetPayload = isPlainRecord(body.clientChanges)
      ? body.clientChanges
      : {};

    const currentSnapshot = cloneJson(await options.getSnapshot());
    const snapshotRecord = currentSnapshot as unknown as Record<string, unknown>;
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
      const result = mergeArrayCollectionLww(collection, localItems, incomingItems);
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

    // 合并 settings
    if (isPlainRecord(clientChanges.settings)) {
      const baseSettings: AppSettings = currentSnapshot.settings ?? DEFAULT_SETTINGS;
      const incomingSettings = clientChanges.settings as Partial<AppSettings>;
      const mergedSettings = normalizeSettings({
        ...baseSettings,
        ...incomingSettings,
        general: { ...baseSettings.general, ...incomingSettings.general },
        companion: { ...baseSettings.companion, ...incomingSettings.companion },
        schedule: { ...baseSettings.schedule, ...incomingSettings.schedule },
        interface: { ...baseSettings.interface, ...incomingSettings.interface },
        diet: { ...baseSettings.diet, ...incomingSettings.diet },
        ai: { ...baseSettings.ai, ...incomingSettings.ai },
      }).settings;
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
      await options.onJournalsChanged(changedJournalDates);
    }

    // 合并 6 张 AI v2 表（遵守 user_locked 保护）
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
      serverCursor: nowIso(),
      serverChanges,
      appliedCount,
      pulledCount,
    };
    sendJson(res, 200, response);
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

    const rawBody = await readJsonBody(req);
    if (!isPlainRecord(rawBody)) {
      sendJson(res, 400, { ok: false, error: 'INVALID_BODY', message: '请求体格式错误' });
      return;
    }
    const body = rawBody as unknown as MobileLanSyncNotesRequest;
    const clientManifestRaw = Array.isArray(body.clientManifest) ? body.clientManifest : [];
    const pushFilesRaw = Array.isArray(body.pushFiles) ? body.pushFiles : [];
    const incomingMetaRaw = isPlainRecord(body.noteMeta)
      ? (body.noteMeta as Record<string, LanSyncNoteMetaEntry>)
      : {};

    // 校验所有路径，拒绝任何目录穿越或非法路径
    const clientManifestMap = new Map<string, LanSyncNoteManifestEntry>();
    const validatedPushFiles: LanSyncNoteFilePayload[] = [];
    try {
      for (const entry of clientManifestRaw) {
        const path = normalizeLanNotePosixPath(entry.path);
        clientManifestMap.set(path, {
          path,
          sha256: String(entry.sha256 ?? ''),
          updatedAt: String(entry.updatedAt ?? ''),
        });
      }
      for (const file of pushFilesRaw) {
        const path = normalizeLanNotePosixPath(file.path);
        const content = String(file.content ?? '');
        const actualSha = sha256HexUtf8(content);
        if (file.sha256 && file.sha256.toLowerCase() !== actualSha) {
          sendJson(res, 400, {
            ok: false,
            error: 'SHA256_MISMATCH',
            message: `笔记内容摘要不一致：${path}`,
          });
          return;
        }
        validatedPushFiles.push({
          path,
          content,
          sha256: actualSha,
          updatedAt: String(file.updatedAt ?? nowIso()),
        });
      }
      for (const rawKey of Object.keys(incomingMetaRaw)) {
        normalizeLanNotePosixPath(rawKey);
      }
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: 'INVALID_NOTE_PATH',
        message: err instanceof Error ? err.message : '非法笔记路径',
      });
      return;
    }

    let notesSynced = 0;
    for (const pushFile of validatedPushFiles) {
      const local = await options.notesStore.readFile(pushFile.path);
      if (!local) {
        await options.notesStore.writeFile(pushFile.path, pushFile.content, pushFile.updatedAt);
        notesSynced += 1;
        continue;
      }
      const localSha = sha256HexUtf8(local.content);
      if (localSha !== pushFile.sha256 && compareIsoTimestamps(pushFile.updatedAt, local.updatedAt) > 0) {
        await options.notesStore.writeFile(pushFile.path, pushFile.content, pushFile.updatedAt);
        notesSynced += 1;
      }
    }

    const pullFiles: LanSyncNoteFilePayload[] = [];
    const serverFiles = await options.notesStore.listFiles();
    for (const serverMeta of serverFiles) {
      let normalizedPath: string;
      try {
        normalizedPath = normalizeLanNotePosixPath(serverMeta.path);
      } catch {
        continue;
      }
      const serverEntry = await options.notesStore.readFile(normalizedPath);
      if (!serverEntry) {
        continue;
      }
      const serverSha = sha256HexUtf8(serverEntry.content);
      const clientEntry = clientManifestMap.get(normalizedPath);
      if (
        !clientEntry ||
        (clientEntry.sha256.toLowerCase() !== serverSha &&
          compareIsoTimestamps(serverEntry.updatedAt, clientEntry.updatedAt) >= 0)
      ) {
        pullFiles.push({
          path: normalizedPath,
          content: serverEntry.content,
          sha256: serverSha,
          updatedAt: serverEntry.updatedAt,
        });
      }
    }

    const localMeta = options.notesStore.readMeta ? await options.notesStore.readMeta() : {};
    const { merged: mergedMeta, changed: metaChanged } = mergeNoteMetaMaps(
      localMeta,
      incomingMetaRaw,
    );
    if (metaChanged && options.notesStore.writeMeta) {
      await options.notesStore.writeMeta(mergedMeta);
    }

    const response: MobileLanSyncNotesResponse = {
      ok: true,
      pullFiles,
      mergedMeta,
      notesSynced: notesSynced + pullFiles.length,
    };
    sendJson(res, 200, response);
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
        sendJson(res, 413, { ok: false, error: 'PAYLOAD_TOO_LARGE', message: '请求体积超出限制' });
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

      server = http.createServer((req, res) => {
        void handleRequest(req, res);
      });

      await new Promise<void>((resolve, reject) => {
        const instance = server;
        if (!instance) {
          reject(new Error('HTTP server failed to initialize'));
          return;
        }
        instance.once('error', reject);
        instance.listen(configuredPort, host, () => {
          instance.removeListener('error', reject);
          resolve();
        });
      });

      const address = server.address() as AddressInfo;
      activeHostUrl = `http://${host}:${address.port}`;
      return { host, port: address.port, hostUrl: activeHostUrl };
    },

    async stop() {
      const instance = server;
      server = null;
      if (!instance) {
        return;
      }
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

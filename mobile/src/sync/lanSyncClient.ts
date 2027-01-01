import type {
  MobileLanSyncResult,
  MobilePlatformAdapter,
  MobileSyncPeerInfo,
  MobileSyncStatus,
} from '@/contracts/MobilePlatformAdapter';
import { DEFAULT_SETTINGS, type AppSettings } from '@/shared/desktopCore';
import type { AiV2SyncSnapshot } from '@/storage/aiMemoryRepository';
import type { ArrayCollectionItem } from '@/storage/collectionRepository';
import { sha256Hex } from '@/storage/cryptoHash';
import { normalizeNotePosixPath } from '@/storage/notesFilesystem';
import { readMetaValue, writeMetaValue } from '@/storage/schema';
import {
  DEMO_SEED_SETTINGS_BASELINE_META_KEY,
  type SqlitePlatformAdapterInternals,
} from '@/storage/sqlitePlatformAdapter';
import {
  decryptApiKeyEnvelope,
  generateRandomBytes,
  initExpoCryptoFallback,
  isValidPairingCode,
  MOBILE_LAN_SYNC_PROTOCOL_VERSION,
  normalizeLanHostUrl,
  parsePairingQrPayload,
  SYNCED_ARRAY_COLLECTION_KEYS,
  type LanSyncAiV2Payload,
  type LanSyncDatasetPayload,
  type LanSyncDeletedNoteEntry,
  type LanSyncNoteFile,
  type LanSyncNoteMeta,
  type LanSyncSettingsPayload,
  type MobileLanSyncDeltaRequest,
  type MobileLanSyncDeltaResponse,
  type MobileLanSyncNotesRequest,
  type MobileLanSyncNotesResponse,
  type MobileLanSyncPairRequest,
  type MobileLanSyncPairResponse,
  type SyncedArrayCollectionKey,
} from './lanSyncProtocol';
import {
  diffSafeUserSettings,
  extractSafeUserSettings,
  mergeDatasetPayloads,
  mergeNoteMetaThreeWay,
  mergeSettingsThreeWay,
} from './mergeEngine';

const PAIR_TIMEOUT_MS = 15_000;
const SYNC_TIMEOUT_MS = 30_000;
const MOBILE_DEVICE_ID_META_KEY = 'mobile_sync_device_id';
const NOTES_MANIFEST_META_PREFIX = 'mobile_sync_notes_manifest_';
const SETTINGS_BASELINE_META_PREFIX = 'mobile_sync_settings_baseline_';
const NOTE_META_BASELINE_META_PREFIX = 'mobile_sync_notes_meta_baseline_';
export const LAST_SETTINGS_BASELINE_META_KEY = 'mobile_sync_last_settings_baseline';

export interface CreateMobileLanSyncClientDeps {
  internals: SqlitePlatformAdapterInternals;
  anchorDate?: string;
  now?: () => string;
  fetchImpl?: typeof fetch;
  deviceId?: string;
  deviceName?: string;
}

export type MobileLanSyncClient = Pick<
  MobilePlatformAdapter['sync'],
  'getStatus' | 'pairWithQrPayload' | 'pairWithCode' | 'syncNow'
> & {
  unpair: () => Promise<{ ok: boolean; message: string }>;
};

const toLanSyncAiV2Payload = (snap: AiV2SyncSnapshot): LanSyncAiV2Payload => {
  const memoryProvenance = snap.memories.flatMap((m) => m.provenance ?? []);
  return {
    userProfileFields: snap.profileFields,
    profileRevisionProposals: snap.profileProposals,
    memoryItems: snap.memories,
    memoryProvenance,
    memoryAuditLog: snap.auditLogs,
    agentPendingRuns: snap.pendingRuns,
  };
};

const toAiV2Snapshot = (payload: Partial<LanSyncAiV2Payload>, exportedAt: string): AiV2SyncSnapshot => {
  const provByMemory = new Map<string, AiV2SyncSnapshot['memories'][number]['provenance']>();
  for (const p of payload.memoryProvenance ?? []) {
    const list = provByMemory.get(p.memoryId) ?? [];
    list.push(p);
    provByMemory.set(p.memoryId, list);
  }
  const memories = (payload.memoryItems ?? []).map((m) => {
    const combined = [...(m.provenance ?? []), ...(provByMemory.get(m.id) ?? [])];
    const seen = new Set<string>();
    const deduped: AiV2SyncSnapshot['memories'][number]['provenance'] = [];
    for (const p of combined) {
      const key = `${p.sourceType}|${p.sourceId}|${p.sourceDate}`;
      if (seen.has(key)) continue;
      seen.add(key);
      deduped.push(p);
    }
    return {
      ...m,
      deletedAt: m.deletedAt ?? null,
      provenance: deduped,
    };
  });
  return {
    exportedAt,
    profileFields: payload.userProfileFields ?? [],
    profileProposals: payload.profileRevisionProposals ?? [],
    memories,
    pendingRuns: payload.agentPendingRuns ?? [],
    auditLogs: payload.memoryAuditLog ?? [],
  };
};

const entityIdentityKey = (
  collection: SyncedArrayCollectionKey,
  item: Record<string, unknown>,
): string | null => {
  if (collection === 'waterRecords') {
    const dateVal = item.date;
    if (typeof dateVal === 'string' && dateVal.trim()) {
      return dateVal.trim();
    }
  }
  const idVal = item.id;
  if (typeof idVal === 'string' && idVal.trim()) return idVal.trim();
  if (typeof idVal === 'number' && Number.isFinite(idVal)) return String(idVal);
  return null;
};

const generateInstallDeviceId = (): string => {
  try {
    const rand = generateRandomBytes(8);
    let hex = '';
    for (let i = 0; i < rand.length; i += 1) {
      hex += rand[i].toString(16).padStart(2, '0');
    }
    return `mobile-qingzhu-${hex}`;
  } catch {
    const fallbackSuffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    return `mobile-qingzhu-${fallbackSuffix}`;
  }
};

const notesManifestMetaKey = (peerDeviceId: string): string =>
  `${NOTES_MANIFEST_META_PREFIX}${sha256Hex(peerDeviceId).slice(0, 24)}`;

const settingsBaselineMetaKey = (peerDeviceId: string): string =>
  `${SETTINGS_BASELINE_META_PREFIX}${sha256Hex(peerDeviceId).slice(0, 24)}`;

const noteMetaBaselineMetaKey = (peerDeviceId: string): string =>
  `${NOTE_META_BASELINE_META_PREFIX}${sha256Hex(peerDeviceId).slice(0, 24)}`;

const DANGEROUS_META_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

const tryNormalizeSyncNotePath = (rawPath: unknown): string | null => {
  if (typeof rawPath !== 'string') return null;
  let normalized: string;
  try {
    normalized = normalizeNotePosixPath(rawPath);
  } catch {
    return null;
  }
  if (normalized.split('/').some((seg) => seg.startsWith('.'))) {
    return null;
  }
  return normalized;
};

const normalizeNoteMetaMap = (raw: unknown): Record<string, LanSyncNoteMeta> => {
  if (!isPlainRecord(raw)) return {};
  const out: Record<string, LanSyncNoteMeta> = Object.create(null) as Record<
    string,
    LanSyncNoteMeta
  >;
  for (const [k, v] of Object.entries(raw)) {
    if (!isPlainRecord(v)) continue;
    const normalizedKey = tryNormalizeSyncNotePath(k);
    if (!normalizedKey) continue;
    const tags = Array.isArray(v.tags)
      ? Array.from(new Set(v.tags.filter((tag): tag is string => typeof tag === 'string')))
      : [];
    out[normalizedKey] = {
      tags,
      ...(typeof v.starred === 'boolean' ? { starred: v.starred } : {}),
    };
  }
  return out;
};

const diffNoteMetaForPush = (
  localMeta: Record<string, LanSyncNoteMeta>,
  baselineMeta: Record<string, LanSyncNoteMeta>,
  existingLocalPaths: ReadonlySet<string>,
): {
  noteMeta: Record<string, LanSyncNoteMeta>;
  noteMetaRemovedTags: Record<string, string[]>;
} => {
  const noteMeta: Record<string, LanSyncNoteMeta> = {};
  const noteMetaRemovedTags: Record<string, string[]> = {};
  const allPaths = new Set([...Object.keys(localMeta), ...Object.keys(baselineMeta)]);

  for (const path of allPaths) {
    if (DANGEROUS_META_KEYS.has(path) || !existingLocalPaths.has(path)) {
      continue;
    }
    const localEntry = Object.prototype.hasOwnProperty.call(localMeta, path)
      ? localMeta[path]
      : undefined;
    const baseEntry = Object.prototype.hasOwnProperty.call(baselineMeta, path)
      ? baselineMeta[path]
      : undefined;

    const localTags = Array.isArray(localEntry?.tags)
      ? Array.from(new Set(localEntry.tags.filter((tag): tag is string => typeof tag === 'string')))
      : [];
    const baseTags = Array.isArray(baseEntry?.tags)
      ? Array.from(new Set(baseEntry.tags.filter((tag): tag is string => typeof tag === 'string')))
      : [];

    const localTagSet = new Set(localTags);
    const baseTagSet = new Set(baseTags);
    const addedTags = localTags.filter((tag) => !baseTagSet.has(tag));
    const removedTags = baseTags.filter((tag) => !localTagSet.has(tag));
    const starredChanged = Boolean(localEntry?.starred) !== Boolean(baseEntry?.starred);

    if (addedTags.length > 0 || starredChanged) {
      noteMeta[path] = {
        tags: addedTags,
        ...(starredChanged ? { starred: Boolean(localEntry?.starred) } : {}),
      };
    }
    if (removedTags.length > 0) {
      noteMetaRemovedTags[path] = removedTags;
    }
  }

  return { noteMeta, noteMetaRemovedTags };
};

const fetchWithTimeout = async (
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> => {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    return await fetchFn(url, {
      ...init,
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('局域网请求超时，请确认桌面端仍保持开启且处于同一 Wi-Fi。');
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
};

const isPlainRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * 创建局域网扫码/6 位配对码同步客户端。
 * 令牌与解密后的 API 密钥一律存入 `secretStore`，`sync_peers` 表只记录非敏感设备信息。
 */
export function createMobileLanSyncClient(
  deps: CreateMobileLanSyncClientDeps,
): MobileLanSyncClient {
  const { internals } = deps;
  const mobileDeviceName = deps.deviceName ?? '青竹移动端';
  let cachedDeviceId: string | null = deps.deviceId?.trim() || null;
  let syncing = false;
  let lastResult: MobileSyncStatus['lastResult'] | undefined;

  const getNowIso = deps.now ?? (() => new Date().toISOString());

  const resolveDeviceId = async (): Promise<string> => {
    if (cachedDeviceId) {
      return cachedDeviceId;
    }
    await initExpoCryptoFallback();
    try {
      const stored = await readMetaValue(internals.driver, MOBILE_DEVICE_ID_META_KEY);
      if (stored && stored.trim()) {
        cachedDeviceId = stored.trim();
        return cachedDeviceId;
      }
    } catch {
      // 表尚未初始化时先在内存生成，下次写入
    }
    const generated = generateInstallDeviceId();
    cachedDeviceId = generated;
    try {
      await writeMetaValue(internals.driver, MOBILE_DEVICE_ID_META_KEY, generated);
    } catch {
      // 忽略写入失败，保持会话内稳定
    }
    return generated;
  };

  const getFetch = (): typeof fetch => {
    const fn = deps.fetchImpl ?? globalThis.fetch;
    if (typeof fn !== 'function') {
      throw new Error('当前环境不支持网络请求');
    }
    return fn;
  };

  const readPrimaryPeer = async () => {
    const peers = await internals.aiMemory.listSyncPeers();
    return peers[0] ?? null;
  };

  const readSyncedNoteManifest = async (peerDeviceId: string): Promise<Record<string, string>> => {
    try {
      const raw = await readMetaValue(internals.driver, notesManifestMetaKey(peerDeviceId));
      if (!raw) return {};
      const parsed: unknown = JSON.parse(raw);
      if (!isPlainRecord(parsed)) return {};
      const out: Record<string, string> = Object.create(null) as Record<string, string>;
      for (const [k, v] of Object.entries(parsed)) {
        const normalizedKey = tryNormalizeSyncNotePath(k);
        if (!normalizedKey) continue;
        if (typeof v === 'string' && v.trim()) {
          out[normalizedKey] = v.trim().toLowerCase();
        }
      }
      return out;
    } catch {
      return {};
    }
  };

  const writeSyncedNoteManifest = async (
    peerDeviceId: string,
    manifest: Record<string, string>,
  ): Promise<void> => {
    try {
      await writeMetaValue(
        internals.driver,
        notesManifestMetaKey(peerDeviceId),
        JSON.stringify(manifest),
      );
    } catch {
      // 非关键缓存写入失败不中断同步
    }
  };

  const readSettingsBaseline = async (
    peerDeviceId: string,
  ): Promise<LanSyncSettingsPayload | null> => {
    try {
      const raw = await readMetaValue(internals.driver, settingsBaselineMetaKey(peerDeviceId));
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!isPlainRecord(parsed)) return null;
      return extractSafeUserSettings(parsed as LanSyncSettingsPayload) ?? null;
    } catch {
      return null;
    }
  };

  const readLastGlobalSettingsBaseline = async (): Promise<LanSyncSettingsPayload | null> => {
    try {
      const raw = await readMetaValue(internals.driver, LAST_SETTINGS_BASELINE_META_KEY);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!isPlainRecord(parsed)) return null;
      return extractSafeUserSettings(parsed as LanSyncSettingsPayload) ?? null;
    } catch {
      return null;
    }
  };

  const writeLastGlobalSettingsBaseline = async (
    baseline: LanSyncSettingsPayload | undefined,
  ): Promise<void> => {
    if (!baseline) return;
    try {
      await writeMetaValue(
        internals.driver,
        LAST_SETTINGS_BASELINE_META_KEY,
        JSON.stringify(baseline),
      );
    } catch {
      // 非关键缓存写入失败不中断同步
    }
  };

  const readDemoSeedSettingsBaseline = async (): Promise<LanSyncSettingsPayload | null> => {
    try {
      const raw = await readMetaValue(internals.driver, DEMO_SEED_SETTINGS_BASELINE_META_KEY);
      if (!raw) return null;
      const parsed: unknown = JSON.parse(raw);
      if (!isPlainRecord(parsed)) return null;
      return extractSafeUserSettings(parsed as LanSyncSettingsPayload) ?? null;
    } catch {
      return null;
    }
  };

  const writeSettingsBaseline = async (
    peerDeviceId: string,
    baseline: LanSyncSettingsPayload | undefined,
  ): Promise<void> => {
    if (!baseline) return;
    try {
      await writeMetaValue(
        internals.driver,
        settingsBaselineMetaKey(peerDeviceId),
        JSON.stringify(baseline),
      );
    } catch {
      // 非关键缓存写入失败不中断同步
    }
  };

  const readNoteMetaBaseline = async (
    peerDeviceId: string,
  ): Promise<Record<string, LanSyncNoteMeta>> => {
    try {
      const raw = await readMetaValue(internals.driver, noteMetaBaselineMetaKey(peerDeviceId));
      if (!raw) return {};
      return normalizeNoteMetaMap(JSON.parse(raw) as unknown);
    } catch {
      return {};
    }
  };

  const writeNoteMetaBaseline = async (
    peerDeviceId: string,
    meta: Record<string, LanSyncNoteMeta>,
  ): Promise<void> => {
    try {
      await writeMetaValue(
        internals.driver,
        noteMetaBaselineMetaKey(peerDeviceId),
        JSON.stringify(meta),
      );
    } catch {
      // 非关键缓存写入失败不中断同步
    }
  };

  const deleteMetaValue = async (key: string): Promise<void> => {
    try {
      await internals.driver.runAsync('DELETE FROM "meta" WHERE key = ?', [key]);
    } catch {
      // 非关键缓存清理失败不中断解绑
    }
  };

  const collectFullLocalDataset = async (): Promise<LanSyncDatasetPayload> => {
    const snapshot = await internals.collections.getSnapshot();
    const snapshotRecord = snapshot as unknown as Record<string, unknown>;
    const collections: LanSyncDatasetPayload['collections'] = {};
    for (const key of SYNCED_ARRAY_COLLECTION_KEYS) {
      const raw = snapshotRecord[key];
      if (Array.isArray(raw) && raw.length > 0) {
        collections[key] = raw as Array<Record<string, unknown>>;
      }
    }
    const aiSnap = await internals.aiMemory.exportAiV2Snapshot();
    return {
      collections,
      journals: snapshot.journals ?? {},
      settings: snapshot.settings,
      aiV2: toLanSyncAiV2Payload(aiSnap),
    };
  };

  const countDatasetEntities = (payload: LanSyncDatasetPayload): number => {
    let total = 0;
    for (const key of SYNCED_ARRAY_COLLECTION_KEYS) {
      total += payload.collections[key]?.length ?? 0;
    }
    total += Object.keys(payload.journals ?? {}).length;
    total += payload.aiV2?.userProfileFields?.length ?? 0;
    total += payload.aiV2?.profileRevisionProposals?.length ?? 0;
    total += payload.aiV2?.memoryItems?.length ?? 0;
    total += payload.aiV2?.agentPendingRuns?.length ?? 0;
    return total;
  };

  const applyChangedDatasetLocally = async (
    localFull: LanSyncDatasetPayload,
    merged: LanSyncDatasetPayload,
    changedJournalDates: readonly string[],
    hasRemoteAiV2: boolean,
    nowIso: string,
  ): Promise<void> => {
    for (const key of SYNCED_ARRAY_COLLECTION_KEYS) {
      const mergedItems = merged.collections[key];
      if (!mergedItems || mergedItems.length === 0) continue;
      const localMap = new Map<string, string>();
      for (const localItem of localFull.collections[key] ?? []) {
        const idKey = entityIdentityKey(key, localItem);
        if (idKey) {
          localMap.set(idKey, JSON.stringify(localItem));
        }
      }
      let collectionChanged = false;
      for (const item of mergedItems) {
        const idKey = entityIdentityKey(key, item);
        const prevSerialized = idKey ? localMap.get(idKey) : undefined;
        if (prevSerialized !== undefined && prevSerialized === JSON.stringify(item)) {
          continue;
        }
        await internals.collections.upsertEntity(
          key,
          item as unknown as ArrayCollectionItem<typeof key>,
        );
        collectionChanged = true;
      }
      if (collectionChanged) {
        internals.emitChange(
          key === 'aiAssistantProfiles' || key === 'aiExternalToolConfigs' ? 'all' : key,
        );
      }
    }

    if (merged.journals && changedJournalDates.length > 0) {
      for (const date of changedJournalDates) {
        const journal = merged.journals[date];
        if (!journal) continue;
        await internals.collections.upsertJournal(date, journal);
      }
      internals.emitChange('journals');
    }

    if (
      merged.settings
      && JSON.stringify(merged.settings) !== JSON.stringify(localFull.settings)
    ) {
      await internals.collections.updateSettings(merged.settings as AppSettings);
      internals.emitChange('settings');
    }

    if (
      merged.aiV2
      && hasRemoteAiV2
      && JSON.stringify(merged.aiV2) !== JSON.stringify(localFull.aiV2)
    ) {
      await internals.aiMemory.importOrMergeAiV2Snapshot(
        toAiV2Snapshot(merged.aiV2, nowIso),
        { nowIso },
      );
      internals.emitChange('memory');
    }
  };

  const runSyncWithPeer = async (
    hostUrl: string,
    peerDeviceId: string,
    sessionToken: string,
    sinceCursor: string | null,
    apiKeyImported: boolean,
  ): Promise<MobileLanSyncResult> => {
    const nowIso = getNowIso();
    const fetchFn = getFetch();
    const normalizedHost = normalizeLanHostUrl(hostUrl);

    // 始终加载本地全量快照：避免用远端游标过滤本地变更导致时钟偏移漏传或覆盖未改动本地记录
    const fullLocal = await collectFullLocalDataset();
    const storedSettingsBaseline = await readSettingsBaseline(peerDeviceId);
    const lastGlobalSettingsBaseline = storedSettingsBaseline
      ? null
      : await readLastGlobalSettingsBaseline();
    const demoSeedSettingsBaseline =
      storedSettingsBaseline || lastGlobalSettingsBaseline
        ? null
        : await readDemoSeedSettingsBaseline();
    const effectiveSettingsBaseline =
      storedSettingsBaseline
      ?? lastGlobalSettingsBaseline
      ?? demoSeedSettingsBaseline
      ?? extractSafeUserSettings(DEFAULT_SETTINGS);
    const settingsDiff = diffSafeUserSettings(
      effectiveSettingsBaseline,
      extractSafeUserSettings(fullLocal.settings),
    );
    const outboundPayload: LanSyncDatasetPayload = {
      collections: fullLocal.collections,
      journals: fullLocal.journals,
      ...(settingsDiff ? { settings: settingsDiff } : {}),
      aiV2: fullLocal.aiV2,
    };
    const pushedCount = countDatasetEntities(outboundPayload);

    const deltaReq: MobileLanSyncDeltaRequest = {
      sinceCursor,
      clientChanges: outboundPayload,
    };
    const deltaRes = await fetchWithTimeout(
      fetchFn,
      `${normalizedHost}/api/mobile-sync/delta`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify(deltaReq),
      },
      SYNC_TIMEOUT_MS,
    );
    if (!deltaRes.ok) {
      const errBody = (await deltaRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error ?? `增量同步失败（HTTP ${deltaRes.status}）`);
    }
    const deltaJson = (await deltaRes.json()) as MobileLanSyncDeltaResponse;
    if (!deltaJson.ok) {
      throw new Error(deltaJson.error ?? '桌面端拒绝了本次增量同步');
    }

    const serverChanges: LanSyncDatasetPayload = deltaJson.serverChanges ?? { collections: {} };
    const defaultGoal =
      (fullLocal.settings?.diet?.dailyWaterGoal as number | undefined) ?? 2000;
    const mergedOutcome = mergeDatasetPayloads(fullLocal, serverChanges, defaultGoal);
    const mergedSettings = serverChanges.settings
      ? mergeSettingsThreeWay(
          effectiveSettingsBaseline,
          fullLocal.settings,
          serverChanges.settings,
        )
      : fullLocal.settings;
    const mergedWithThreeWaySettings: LanSyncDatasetPayload = {
      ...mergedOutcome.merged,
      settings: mergedSettings,
    };
    const hasRemoteAiV2 = Boolean(
      serverChanges.aiV2
      && (
        (serverChanges.aiV2.userProfileFields?.length ?? 0) > 0
        || (serverChanges.aiV2.profileRevisionProposals?.length ?? 0) > 0
        || (serverChanges.aiV2.memoryItems?.length ?? 0) > 0
        || (serverChanges.aiV2.memoryProvenance?.length ?? 0) > 0
        || (serverChanges.aiV2.memoryAuditLog?.length ?? 0) > 0
        || (serverChanges.aiV2.agentPendingRuns?.length ?? 0) > 0
      ),
    );
    await applyChangedDatasetLocally(
      fullLocal,
      mergedWithThreeWaySettings,
      mergedOutcome.changedJournalDates,
      hasRemoteAiV2,
      nowIso,
    );
    const nextSettingsBaseline = extractSafeUserSettings(mergedSettings);
    await writeSettingsBaseline(peerDeviceId, nextSettingsBaseline);
    await writeLastGlobalSettingsBaseline(nextSettingsBaseline);
    if (!storedSettingsBaseline) {
      await deleteMetaValue(DEMO_SEED_SETTINGS_BASELINE_META_KEY);
    }

    const pulledCount =
      typeof deltaJson.pulledCount === 'number'
        ? deltaJson.pulledCount
        : countDatasetEntities(serverChanges);

    // 笔记 SHA-256 增量同步：仅上传较上次已同步摘要发生变化的合法笔记、本地删除清单与变更的元数据
    const allLocalNotes: LanSyncNoteFile[] = await internals.notesFs.readAllRawFiles();
    const localNotes: LanSyncNoteFile[] = allLocalNotes.flatMap((note) => {
      const normalizedPath = tryNormalizeSyncNotePath(note.path);
      if (!normalizedPath) return [];
      return [{ ...note, path: normalizedPath }];
    });
    const localNotePaths = new Set(localNotes.map((note) => note.path));
    const localMeta = normalizeNoteMetaMap(await internals.notesFs.readMeta());
    const noteMetaBaseline = await readNoteMetaBaseline(peerDeviceId);
    const {
      noteMeta: outboundNoteMeta,
      noteMetaRemovedTags: outboundRemovedTags,
    } = diffNoteMetaForPush(localMeta, noteMetaBaseline, localNotePaths);
    const prevSyncedManifest = await readSyncedNoteManifest(peerDeviceId);
    const pushFiles: LanSyncNoteFile[] = localNotes
      .filter((note) => prevSyncedManifest[note.path] !== note.sha256.toLowerCase())
      .map((note) => {
        const prevSha = Object.prototype.hasOwnProperty.call(prevSyncedManifest, note.path)
          ? prevSyncedManifest[note.path]
          : undefined;
        const metaForNote = Object.prototype.hasOwnProperty.call(localMeta, note.path)
          ? localMeta[note.path]
          : undefined;
        const hasResurrectMeta = Boolean(
          metaForNote && (metaForNote.tags.length > 0 || Boolean(metaForNote.starred)),
        );
        return {
          ...note,
          ...(prevSha ? { prevSha256: prevSha } : {}),
          ...(hasResurrectMeta ? { resurrectMeta: metaForNote } : {}),
        };
      });
    const deletedFiles: LanSyncDeletedNoteEntry[] = [];
    for (const [prevPath, prevSha] of Object.entries(prevSyncedManifest)) {
      if (tryNormalizeSyncNotePath(prevPath) === null) continue;
      if (!localNotePaths.has(prevPath)) {
        deletedFiles.push({
          path: prevPath,
          ...(prevSha ? { prevSha256: prevSha } : {}),
        });
      }
    }
    const notesReq: MobileLanSyncNotesRequest = {
      clientManifest: localNotes.map((f) => ({
        path: f.path,
        sha256: f.sha256,
        updatedAt: f.updatedAt,
      })),
      pushFiles,
      noteMeta: outboundNoteMeta,
      ...(Object.keys(outboundRemovedTags).length > 0
        ? { noteMetaRemovedTags: outboundRemovedTags }
        : {}),
      ...(deletedFiles.length > 0 ? { deletedFiles } : {}),
    };
    const notesRes = await fetchWithTimeout(
      fetchFn,
      `${normalizedHost}/api/mobile-sync/notes/sync`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify(notesReq),
      },
      SYNC_TIMEOUT_MS,
    );
    if (!notesRes.ok) {
      const errBody = (await notesRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error ?? `笔记同步失败（HTTP ${notesRes.status}）`);
    }
    const notesJson = (await notesRes.json()) as MobileLanSyncNotesResponse;
    if (!notesJson.ok) {
      throw new Error(notesJson.error ?? '笔记同步被桌面端拒绝');
    }

    const nextSyncedManifest: Record<string, string> = {};
    for (const note of localNotes) {
      nextSyncedManifest[note.path] = note.sha256.toLowerCase();
    }

    // 先完整校验所有拉取笔记的路径与 SHA-256 摘要，任一非法或不一致立即中止写入（绝不部分落盘）
    if (notesJson.pullFiles !== undefined && !Array.isArray(notesJson.pullFiles)) {
      throw new Error('拉取笔记列表格式无效');
    }
    const verifiedPullFiles: Array<{ path: string; content: string; sha256: string }> = [];
    for (const file of notesJson.pullFiles ?? []) {
      if (
        !isPlainRecord(file)
        || typeof file.path !== 'string'
        || typeof file.content !== 'string'
      ) {
        throw new Error('拉取笔记条目格式无效');
      }
      const safePath = tryNormalizeSyncNotePath(file.path);
      if (!safePath) {
        throw new Error(`拉取笔记路径非法：${file.path}`);
      }
      const expectedSha = typeof file.sha256 === 'string' ? file.sha256.trim().toLowerCase() : '';
      if (!/^[0-9a-f]{64}$/.test(expectedSha)) {
        throw new Error(`拉取笔记校验失败（摘要格式无效）：${safePath}`);
      }
      const actualSha = sha256Hex(file.content).toLowerCase();
      if (actualSha !== expectedSha) {
        throw new Error(`拉取笔记校验失败（摘要不匹配）：${safePath}`);
      }
      verifiedPullFiles.push({
        path: safePath,
        content: file.content,
        sha256: actualSha,
      });
    }

    let pulledNotes = 0;
    const pulledPathSet = new Set<string>();
    for (const file of verifiedPullFiles) {
      await internals.notesFs.writeNote(file.path, file.content);
      nextSyncedManifest[file.path] = file.sha256;
      pulledPathSet.add(file.path);
      pulledNotes += 1;
    }

    // 若服务端返回 surviving serverPaths，则仅删除上次已同步且本地未修改、现已被服务端删除的笔记
    let deletedNotes = 0;
    if (Array.isArray(notesJson.serverPaths)) {
      const serverPathSet = new Set<string>();
      for (const p of notesJson.serverPaths) {
        const safeServerPath = tryNormalizeSyncNotePath(p);
        if (safeServerPath) {
          serverPathSet.add(safeServerPath);
        }
      }
      for (const localNote of localNotes) {
        const prevSha = Object.prototype.hasOwnProperty.call(prevSyncedManifest, localNote.path)
          ? prevSyncedManifest[localNote.path]
          : undefined;
        if (
          prevSha !== undefined
          && localNote.sha256.toLowerCase() === prevSha
          && !serverPathSet.has(localNote.path)
          && !pulledPathSet.has(localNote.path)
        ) {
          await internals.notesFs.deleteNote(localNote.path);
          await internals.notesFs.writeMeta(localNote.path, null);
          delete nextSyncedManifest[localNote.path];
          deletedNotes += 1;
        }
      }
    }

    // 对于新拉取或“编辑优先于删除”复活的笔记，剔除旧基线条目，确保桌面端 mergedMeta 标签与星标完整生效
    const effectiveBaselineMeta: Record<string, LanSyncNoteMeta> = Object.create(null) as Record<
      string,
      LanSyncNoteMeta
    >;
    for (const [metaPath, metaVal] of Object.entries(noteMetaBaseline)) {
      if (pulledPathSet.has(metaPath) && !localNotePaths.has(metaPath)) {
        continue;
      }
      effectiveBaselineMeta[metaPath] = metaVal;
    }

    const survivingPaths = new Set(Object.keys(nextSyncedManifest));
    const hasRemoteMergedMeta = isPlainRecord(notesJson.mergedMeta);
    const normalizedRemoteMergedMeta = hasRemoteMergedMeta
      ? normalizeNoteMetaMap(notesJson.mergedMeta)
      : undefined;
    const mergedMeta = normalizedRemoteMergedMeta
      ? mergeNoteMetaThreeWay(
          effectiveBaselineMeta,
          localMeta,
          normalizedRemoteMergedMeta,
          survivingPaths,
        )
      : mergeNoteMetaThreeWay(localMeta, localMeta, localMeta, survivingPaths);

    let metaChanged = false;
    for (const path of survivingPaths) {
      const prevMeta = Object.prototype.hasOwnProperty.call(localMeta, path)
        ? localMeta[path]
        : undefined;
      const nextMeta = Object.prototype.hasOwnProperty.call(mergedMeta, path)
        ? mergedMeta[path]
        : undefined;
      if (!nextMeta || (nextMeta.tags.length === 0 && !nextMeta.starred)) {
        if (prevMeta !== undefined) {
          await internals.notesFs.writeMeta(path, null);
          metaChanged = true;
        }
      } else if (!prevMeta || JSON.stringify(prevMeta) !== JSON.stringify(nextMeta)) {
        await internals.notesFs.writeMeta(path, nextMeta);
        metaChanged = true;
      }
    }
    if (pulledNotes > 0 || deletedNotes > 0 || metaChanged) {
      internals.emitChange('notes');
    }
    await writeNoteMetaBaseline(peerDeviceId, mergedMeta);
    await writeSyncedNoteManifest(peerDeviceId, nextSyncedManifest);

    const notesSynced = typeof notesJson.notesSynced === 'number' ? notesJson.notesSynced : pulledNotes;
    const nextCursor = deltaJson.serverCursor ?? nowIso;
    await internals.aiMemory.updateSyncPeerCursor(peerDeviceId, nextCursor, nowIso);

    const message = `同步完成：拉取 ${pulledCount} 条、推送 ${pushedCount} 条、笔记同步 ${notesSynced} 篇${
      apiKeyImported ? '，已安全导入桌面 AI 密钥' : ''
    }`;
    const result: MobileLanSyncResult = {
      ok: true,
      at: nowIso,
      pulledCount,
      pushedCount,
      notesSynced,
      apiKeyImported,
      message,
    };
    lastResult = {
      ok: true,
      at: nowIso,
      pulledCount,
      pushedCount,
      notesSynced,
      message,
    };
    return result;
  };

  const pairWithCode = async (
    hostUrl: string,
    pairingCode: string,
    options?: { syncApiKey?: boolean },
  ): Promise<MobileLanSyncResult> => {
    const nowIso = getNowIso();
    if (syncing) {
      return {
        ok: false,
        at: nowIso,
        pulledCount: 0,
        pushedCount: 0,
        notesSynced: 0,
        apiKeyImported: false,
        message: '同步正在进行中，请稍候。',
        error: 'sync_in_progress',
      };
    }

    const code = pairingCode.trim();
    if (!isValidPairingCode(code)) {
      return {
        ok: false,
        at: nowIso,
        pulledCount: 0,
        pushedCount: 0,
        notesSynced: 0,
        apiKeyImported: false,
        message: '配对码必须是 6 位数字。',
        error: 'invalid_pairing_code',
      };
    }

    let normalizedHost: string;
    try {
      normalizedHost = normalizeLanHostUrl(hostUrl);
    } catch (error) {
      return {
        ok: false,
        at: nowIso,
        pulledCount: 0,
        pushedCount: 0,
        notesSynced: 0,
        apiKeyImported: false,
        message: error instanceof Error ? error.message : '桌面端地址无效',
        error: 'invalid_host',
      };
    }

    syncing = true;
    let apiKeyImported = false;
    try {
      const fetchFn = getFetch();
      const mobileDeviceId = await resolveDeviceId();
      const pairReq: MobileLanSyncPairRequest = {
        pairingCode: code,
        mobileDeviceId,
        mobileDeviceName,
        requestApiKey: options?.syncApiKey === true,
      };
      const pairRes = await fetchWithTimeout(
        fetchFn,
        `${normalizedHost}/api/mobile-sync/pair`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(pairReq),
        },
        PAIR_TIMEOUT_MS,
      );
      const pairJson = (await pairRes.json().catch(() => ({}))) as MobileLanSyncPairResponse;
      if (!pairRes.ok || !pairJson.ok || !pairJson.sessionToken || !pairJson.deviceId) {
        const msg = pairJson.error ?? `配对失败（HTTP ${pairRes.status}）`;
        lastResult = { ok: false, at: nowIso, pulledCount: 0, pushedCount: 0, notesSynced: 0, message: msg };
        return {
          ok: false,
          at: nowIso,
          pulledCount: 0,
          pushedCount: 0,
          notesSynced: 0,
          apiKeyImported: false,
          message: msg,
          error: msg,
        };
      }

      if (
        pairJson.protocolVersion !== undefined
        && pairJson.protocolVersion !== MOBILE_LAN_SYNC_PROTOCOL_VERSION
      ) {
        const msg = `桌面端协议版本不兼容（v${pairJson.protocolVersion}）`;
        return {
          ok: false,
          at: nowIso,
          pulledCount: 0,
          pushedCount: 0,
          notesSynced: 0,
          apiKeyImported: false,
          message: msg,
          error: 'protocol_mismatch',
        };
      }

      // 先在内存中校验并解密一次性密钥信封，避免信封损坏或被篡改时覆盖现有可用令牌。
      let pendingApiKey: string | null = null;
      if (options?.syncApiKey && pairJson.encryptedApiKeyEnvelope) {
        const decryptedKey = decryptApiKeyEnvelope(pairJson.encryptedApiKeyEnvelope, code).trim();
        if (decryptedKey) {
          pendingApiKey = decryptedKey;
        }
      }

      // 令牌仅写入安全密钥库，sync_peers 表只存非敏感设备元信息。
      await internals.secretStore.saveSyncToken(pairJson.deviceId, pairJson.sessionToken);

      if (pendingApiKey) {
        await internals.secretStore.saveApiKey(pendingApiKey);
        apiKeyImported = true;
      }

      const existingPeers = await internals.aiMemory.listSyncPeers();
      for (const existingPeer of existingPeers) {
        if (existingPeer.deviceId === pairJson.deviceId) continue;
        await internals.secretStore.clearSyncToken(existingPeer.deviceId);
        await internals.aiMemory.removeSyncPeer(existingPeer.deviceId);
        await deleteMetaValue(notesManifestMetaKey(existingPeer.deviceId));
        await deleteMetaValue(settingsBaselineMetaKey(existingPeer.deviceId));
        await deleteMetaValue(noteMetaBaselineMetaKey(existingPeer.deviceId));
      }

      await internals.aiMemory.upsertSyncPeer({
        deviceId: pairJson.deviceId,
        deviceName: pairJson.deviceName ?? '青竹桌面端',
        hostUrl: normalizedHost,
        pairedAt: nowIso,
        lastSyncedAt: null,
        syncCursor: null,
        deviceFingerprint: null,
      });

      return await runSyncWithPeer(
        normalizedHost,
        pairJson.deviceId,
        pairJson.sessionToken,
        null,
        apiKeyImported,
      );
    } catch (error) {
      const msg = error instanceof Error ? error.message : '局域网连接失败，请确认双机在同一 Wi-Fi 下。';
      lastResult = { ok: false, at: nowIso, pulledCount: 0, pushedCount: 0, notesSynced: 0, message: msg };
      return {
        ok: false,
        at: nowIso,
        pulledCount: 0,
        pushedCount: 0,
        notesSynced: 0,
        apiKeyImported,
        message: msg,
        error: msg,
      };
    } finally {
      syncing = false;
    }
  };

  return {
    async getStatus(): Promise<MobileSyncStatus> {
      const peer = await readPrimaryPeer();
      const info: MobileSyncPeerInfo | null = peer
        ? {
            deviceId: peer.deviceId,
            deviceName: peer.deviceName,
            hostUrl: peer.hostUrl,
            pairedAt: peer.pairedAt,
            ...(peer.lastSyncedAt ? { lastSyncedAt: peer.lastSyncedAt } : {}),
          }
        : null;
      return {
        paired: Boolean(info),
        peer: info,
        syncing,
        ...(lastResult ? { lastResult } : {}),
      };
    },

    async pairWithQrPayload(qrPayload, options) {
      const nowIso = getNowIso();
      try {
        const parsed = parsePairingQrPayload(qrPayload);
        return await pairWithCode(parsed.hostUrl, parsed.pairingCode, options);
      } catch (error) {
        const msg = error instanceof Error ? error.message : '二维码解析失败';
        return {
          ok: false,
          at: nowIso,
          pulledCount: 0,
          pushedCount: 0,
          notesSynced: 0,
          apiKeyImported: false,
          message: msg,
          error: msg,
        };
      }
    },

    pairWithCode,

    async syncNow() {
      const nowIso = getNowIso();
      if (syncing) {
        return {
          ok: false,
          at: nowIso,
          pulledCount: 0,
          pushedCount: 0,
          notesSynced: 0,
          apiKeyImported: false,
          message: '同步正在进行中，请稍候。',
          error: 'sync_in_progress',
        };
      }
      syncing = true;
      try {
        const peer = await readPrimaryPeer();
        if (!peer) {
          return {
            ok: false,
            at: nowIso,
            pulledCount: 0,
            pushedCount: 0,
            notesSynced: 0,
            apiKeyImported: false,
            message: '尚未配对桌面端，请先扫码或输入 6 位配对码。',
            error: 'not_paired',
          };
        }
        const token = await internals.secretStore.getSyncToken(peer.deviceId);
        if (!token) {
          return {
            ok: false,
            at: nowIso,
            pulledCount: 0,
            pushedCount: 0,
            notesSynced: 0,
            apiKeyImported: false,
            message: '同步授权令牌已失效，请重新配对。',
            error: 'missing_token',
          };
        }

        return await runSyncWithPeer(peer.hostUrl, peer.deviceId, token, peer.syncCursor, false);
      } catch (error) {
        const msg = error instanceof Error ? error.message : '同步失败，请稍后重试。';
        lastResult = { ok: false, at: nowIso, pulledCount: 0, pushedCount: 0, notesSynced: 0, message: msg };
        return {
          ok: false,
          at: nowIso,
          pulledCount: 0,
          pushedCount: 0,
          notesSynced: 0,
          apiKeyImported: false,
          message: msg,
          error: msg,
        };
      } finally {
        syncing = false;
      }
    },

    async unpair() {
      const peers = await internals.aiMemory.listSyncPeers();
      if (peers.length === 0) {
        return { ok: true, message: '当前没有已配对的桌面设备。' };
      }
      for (const peer of peers) {
        await internals.secretStore.clearSyncToken(peer.deviceId);
        await internals.aiMemory.removeSyncPeer(peer.deviceId);
        await deleteMetaValue(notesManifestMetaKey(peer.deviceId));
        await deleteMetaValue(settingsBaselineMetaKey(peer.deviceId));
        await deleteMetaValue(noteMetaBaselineMetaKey(peer.deviceId));
      }
      lastResult = undefined;
      return {
        ok: true,
        message:
          peers.length === 1
            ? `已解除与「${peers[0].deviceName}」的配对。`
            : `已解除全部 ${peers.length} 台桌面设备的配对。`,
      };
    },
  };
}

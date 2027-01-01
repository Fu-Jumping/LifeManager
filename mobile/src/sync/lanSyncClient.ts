import type {
  MobileLanSyncResult,
  MobilePlatformAdapter,
  MobileSyncPeerInfo,
  MobileSyncStatus,
} from '@/contracts/MobilePlatformAdapter';
import type { AiV2SyncSnapshot } from '@/storage/aiMemoryRepository';
import type { ArrayCollectionItem } from '@/storage/collectionRepository';
import type { SqlitePlatformAdapterInternals } from '@/storage/sqlitePlatformAdapter';
import {
  decryptApiKeyEnvelope,
  isValidPairingCode,
  MOBILE_LAN_SYNC_PROTOCOL_VERSION,
  normalizeLanHostUrl,
  parsePairingQrPayload,
  SYNCED_ARRAY_COLLECTION_KEYS,
  type LanSyncAiV2Payload,
  type LanSyncDatasetPayload,
  type LanSyncNoteFile,
  type MobileLanSyncDeltaRequest,
  type MobileLanSyncDeltaResponse,
  type MobileLanSyncNotesRequest,
  type MobileLanSyncNotesResponse,
  type MobileLanSyncPairRequest,
  type MobileLanSyncPairResponse,
} from './lanSyncProtocol';
import { mergeDatasetPayloads, mergeNoteMetaRecords } from './mergeEngine';

export interface CreateMobileLanSyncClientDeps {
  internals: SqlitePlatformAdapterInternals;
  anchorDate?: string;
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
  const memories = (payload.memoryItems ?? []).map((m) => ({
    ...m,
    provenance: m.provenance && m.provenance.length > 0 ? m.provenance : (provByMemory.get(m.id) ?? []),
  }));
  return {
    exportedAt,
    profileFields: payload.userProfileFields ?? [],
    profileProposals: payload.profileRevisionProposals ?? [],
    memories,
    pendingRuns: payload.agentPendingRuns ?? [],
    auditLogs: payload.memoryAuditLog ?? [],
  };
};

/**
 * 创建局域网扫码/6 位配对码同步客户端。
 * 令牌与解密后的 API 密钥一律存入 `secretStore`，`sync_peers` 表只记录非敏感设备信息。
 */
export function createMobileLanSyncClient(
  deps: CreateMobileLanSyncClientDeps,
): MobileLanSyncClient {
  const { internals } = deps;
  const anchorDate = deps.anchorDate ?? internals.anchorDate;
  const mobileDeviceId = deps.deviceId ?? 'mobile-qingzhu-android';
  const mobileDeviceName = deps.deviceName ?? '青竹移动端';
  let syncing = false;
  let lastResult: MobileSyncStatus['lastResult'] | undefined;

  const getNowIso = (): string => `${anchorDate}T12:00:00.000+08:00`;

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

  const collectLocalDataset = async (sinceCursor?: string | null): Promise<LanSyncDatasetPayload> => {
    const collections: LanSyncDatasetPayload['collections'] = {};
    for (const key of SYNCED_ARRAY_COLLECTION_KEYS) {
      const items = await internals.collections.listChangesSince(key, sinceCursor ?? undefined);
      if (items.length > 0) {
        collections[key] = items as unknown as Array<Record<string, unknown>>;
      }
    }
    const journalsList = await internals.collections.listJournalChangesSince(sinceCursor ?? undefined);
    const journals: Record<string, typeof journalsList[number]> = {};
    for (const entry of journalsList) {
      journals[entry.date] = entry;
    }
    const settings = await internals.collections.getSettings();
    const aiSnap = await internals.aiMemory.exportAiV2Snapshot();
    return {
      collections,
      journals,
      settings,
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

  const applyMergedDatasetLocally = async (
    merged: LanSyncDatasetPayload,
    nowIso: string,
  ): Promise<void> => {
    for (const key of SYNCED_ARRAY_COLLECTION_KEYS) {
      const items = merged.collections[key];
      if (!items || items.length === 0) continue;
      for (const item of items) {
        await internals.collections.upsertEntity(
          key,
          item as unknown as ArrayCollectionItem<typeof key>,
        );
      }
      internals.emitChange(
        key === 'aiAssistantProfiles' || key === 'aiExternalToolConfigs' ? 'all' : key,
      );
    }
    if (merged.journals) {
      for (const [date, journal] of Object.entries(merged.journals)) {
        await internals.collections.upsertJournal(date, journal);
      }
      if (Object.keys(merged.journals).length > 0) {
        internals.emitChange('journals');
      }
    }
    if (merged.settings) {
      await internals.collections.updateSettings(merged.settings);
      internals.emitChange('settings');
    }
    if (merged.aiV2) {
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

    const localDelta = await collectLocalDataset(sinceCursor);
    const pushedCount = countDatasetEntities(localDelta);

    const deltaReq: MobileLanSyncDeltaRequest = {
      sinceCursor,
      clientChanges: localDelta,
    };
    const deltaRes = await fetchFn(`${normalizedHost}/api/mobile-sync/delta`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify(deltaReq),
    });
    if (!deltaRes.ok) {
      const errBody = (await deltaRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error ?? `增量同步失败（HTTP ${deltaRes.status}）`);
    }
    const deltaJson = (await deltaRes.json()) as MobileLanSyncDeltaResponse;
    if (!deltaJson.ok) {
      throw new Error(deltaJson.error ?? '桌面端拒绝了本次增量同步');
    }

    const serverChanges: LanSyncDatasetPayload = deltaJson.serverChanges ?? { collections: {} };
    const defaultGoal = localDelta.settings?.diet?.dailyWaterGoal ?? 2000;
    const mergedOutcome = mergeDatasetPayloads(localDelta, serverChanges, defaultGoal);
    await applyMergedDatasetLocally(mergedOutcome.merged, nowIso);

    const pulledCount =
      typeof deltaJson.pulledCount === 'number'
        ? deltaJson.pulledCount
        : countDatasetEntities(serverChanges);

    // 笔记 SHA-256 增量同步
    const localNotes: LanSyncNoteFile[] = await internals.notesFs.readAllRawFiles();
    const localMeta = await internals.notesFs.readMeta();
    const notesReq: MobileLanSyncNotesRequest = {
      clientManifest: localNotes.map((f) => ({
        path: f.path,
        sha256: f.sha256,
        updatedAt: f.updatedAt,
      })),
      pushFiles: localNotes,
      noteMeta: localMeta,
    };
    const notesRes = await fetchFn(`${normalizedHost}/api/mobile-sync/notes/sync`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify(notesReq),
    });
    if (!notesRes.ok) {
      const errBody = (await notesRes.json().catch(() => ({}))) as { error?: string };
      throw new Error(errBody.error ?? `笔记同步失败（HTTP ${notesRes.status}）`);
    }
    const notesJson = (await notesRes.json()) as MobileLanSyncNotesResponse;
    if (!notesJson.ok) {
      throw new Error(notesJson.error ?? '笔记同步被桌面端拒绝');
    }

    let pulledNotes = 0;
    for (const file of notesJson.pullFiles ?? []) {
      await internals.notesFs.writeNote(file.path, file.content);
      pulledNotes += 1;
    }
    const mergedMeta = mergeNoteMetaRecords(localMeta, notesJson.mergedMeta);
    for (const [path, meta] of Object.entries(mergedMeta)) {
      await internals.notesFs.writeMeta(path, meta);
    }
    if (pulledNotes > 0) {
      internals.emitChange('notes');
    }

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
    try {
      const fetchFn = getFetch();
      const pairReq: MobileLanSyncPairRequest = {
        pairingCode: code,
        mobileDeviceId,
        mobileDeviceName,
        requestApiKey: options?.syncApiKey === true,
      };
      const pairRes = await fetchFn(`${normalizedHost}/api/mobile-sync/pair`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(pairReq),
      });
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

      // 令牌仅写入安全密钥库，sync_peers 表只存非敏感设备元信息。
      await internals.secretStore.saveSyncToken(pairJson.deviceId, pairJson.sessionToken);

      let apiKeyImported = false;
      if (options?.syncApiKey && pairJson.encryptedApiKeyEnvelope) {
        const decryptedKey = decryptApiKeyEnvelope(pairJson.encryptedApiKeyEnvelope, code);
        if (decryptedKey.trim()) {
          await internals.secretStore.saveApiKey(decryptedKey.trim());
          apiKeyImported = true;
        }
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
        apiKeyImported: false,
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

      syncing = true;
      try {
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
      const peer = await readPrimaryPeer();
      if (!peer) {
        return { ok: true, message: '当前没有已配对的桌面设备。' };
      }
      await internals.secretStore.clearSyncToken(peer.deviceId);
      await internals.aiMemory.removeSyncPeer(peer.deviceId);
      lastResult = undefined;
      return { ok: true, message: `已解除与「${peer.deviceName}」的配对。` };
    },
  };
}

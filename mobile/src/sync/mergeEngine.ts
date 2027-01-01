import { mergeWaterRecords } from '@desktop-core/commands/waterModel';
import {
  normalizeExpandedSyncCollections,
  type ExpandedSyncCollectionKey,
} from '@desktop-core/shared/expandedSyncNormalization';
import { normalizeSettings } from '@desktop-core/shared/settings';
import type {
  AppSettings,
  DailyJournal,
  DailyWater,
  DBData,
} from '@desktop-core/types/index';
import type {
  MemoryProvenanceView,
  ProfileRevisionProposalView,
  UserProfileFieldView,
} from '@desktop-core/types/aiMemory';
import { compareIsoTimestamps } from '@desktop-core/utils/syncFilters';
import type {
  AgentPendingRunRecord,
  AiV2SyncMemoryRecord,
  MemoryAuditLogRecord,
} from '@/storage/aiMemoryRepository';
import {
  SYNCED_ARRAY_COLLECTION_KEYS,
  type LanSyncAiV2Payload,
  type LanSyncDatasetPayload,
  type LanSyncNoteFile,
  type LanSyncNoteManifestEntry,
  type LanSyncNoteMeta,
  type SyncedArrayCollectionKey,
} from './lanSyncProtocol';

const EXPANDED_KEYS_SET = new Set<string>([
  'courses',
  'courseExceptions',
  'semesters',
  'weeklyReviews',
  'sleepRecords',
  'dietRecords',
  'dietFavorites',
  'waterRecords',
]);

const readEntityId = (item: Record<string, unknown>): string | null => {
  const raw = item.id;
  if (typeof raw === 'string' && raw.trim().length > 0) return raw.trim();
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return null;
};

const readEntityLwwTimestamp = (item: Record<string, unknown>): string | null => {
  const candidates: Array<unknown> = [
    item.updatedAt,
    item.deletedAt,
    item.executedAt,
    item.generatedAt,
    item.lastUsedAt,
    item.createdAt,
  ];
  let best: string | null = null;
  for (const raw of candidates) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    if (best === null || compareIsoTimestamps(raw, best) > 0) {
      best = raw;
    }
  }
  return best;
};

const cloneRecord = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * 单个数组集合的 LWW 双向合并（支持软删除墓碑；`waterRecords` 复用桌面端 `mergeWaterRecords`）。
 */
export const mergeArrayCollectionLww = (
  collection: SyncedArrayCollectionKey,
  localItems: readonly Record<string, unknown>[],
  remoteItems: readonly Record<string, unknown>[],
  defaultWaterGoal = 2000,
): { merged: Array<Record<string, unknown>>; appliedFromRemote: number } => {
  if (collection === 'waterRecords') {
    const byDate = new Map<string, DailyWater>();
    let appliedFromRemote = 0;

    for (const raw of localItems) {
      const rec = raw as unknown as DailyWater;
      if (!rec.date) continue;
      const existing = byDate.get(rec.date);
      byDate.set(
        rec.date,
        existing ? mergeWaterRecords(existing, rec, defaultWaterGoal) : cloneRecord(rec),
      );
    }

    for (const raw of remoteItems) {
      const rec = raw as unknown as DailyWater;
      if (!rec.date) continue;
      const existing = byDate.get(rec.date);
      if (!existing) {
        byDate.set(rec.date, cloneRecord(rec));
        appliedFromRemote += 1;
      } else {
        const merged = mergeWaterRecords(existing, rec, defaultWaterGoal);
        if (JSON.stringify(merged) !== JSON.stringify(existing)) {
          appliedFromRemote += 1;
        }
        byDate.set(rec.date, merged);
      }
    }

    const normalized = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    return {
      merged: normalized as unknown as Array<Record<string, unknown>>,
      appliedFromRemote,
    };
  }

  const byId = new Map<string, Record<string, unknown>>();
  const extras: Array<Record<string, unknown>> = [];
  let appliedFromRemote = 0;

  for (const item of localItems) {
    const id = readEntityId(item);
    if (!id) {
      extras.push(cloneRecord(item));
      continue;
    }
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, cloneRecord(item));
    } else if (compareIsoTimestamps(readEntityLwwTimestamp(item), readEntityLwwTimestamp(existing)) >= 0) {
      byId.set(id, cloneRecord(item));
    }
  }

  for (const item of remoteItems) {
    const id = readEntityId(item);
    if (!id) {
      extras.push(cloneRecord(item));
      continue;
    }
    const existing = byId.get(id);
    if (!existing) {
      byId.set(id, cloneRecord(item));
      appliedFromRemote += 1;
      continue;
    }
    const cmp = compareIsoTimestamps(readEntityLwwTimestamp(item), readEntityLwwTimestamp(existing));
    if (cmp > 0) {
      byId.set(id, cloneRecord(item));
      appliedFromRemote += 1;
    } else if (cmp === 0) {
      // 同时间戳冲突时优先保留删除墓碑，避免软删除在多端同步中“复活”。
      const remoteDeleted = typeof item.deletedAt === 'string' && item.deletedAt.trim().length > 0;
      const localDeleted = typeof existing.deletedAt === 'string' && existing.deletedAt.trim().length > 0;
      if (remoteDeleted && !localDeleted) {
        byId.set(id, cloneRecord(item));
        appliedFromRemote += 1;
      }
    }
  }

  const merged = [...byId.values(), ...extras];
  if (EXPANDED_KEYS_SET.has(collection)) {
    const partial = { [collection]: merged } as Partial<DBData>;
    const normalized = normalizeExpandedSyncCollections(partial, defaultWaterGoal);
    const key = collection as ExpandedSyncCollectionKey;
    return {
      merged: normalized[key] as unknown as Array<Record<string, unknown>>,
      appliedFromRemote,
    };
  }

  return { merged, appliedFromRemote };
};

/**
 * 日记 Map 按日期执行 LWW 合并。
 */
export const mergeJournalsLww = (
  localJournals: Record<string, DailyJournal> | undefined,
  remoteJournals: Record<string, DailyJournal> | undefined,
): { merged: Record<string, DailyJournal>; appliedFromRemote: number; changedDates: string[] } => {
  const merged: Record<string, DailyJournal> = {};
  const changedDates: string[] = [];
  for (const [date, item] of Object.entries(localJournals ?? {})) {
    merged[date] = cloneRecord(item);
  }
  for (const [date, remoteItem] of Object.entries(remoteJournals ?? {})) {
    const localItem = merged[date];
    if (!localItem) {
      merged[date] = cloneRecord(remoteItem);
      changedDates.push(date);
      continue;
    }
    const cmp = compareIsoTimestamps(remoteItem.updatedAt, localItem.updatedAt);
    if (cmp > 0) {
      merged[date] = cloneRecord(remoteItem);
      changedDates.push(date);
    }
  }
  return { merged, appliedFromRemote: changedDates.length, changedDates };
};

/**
 * 合并应用设置（保留本地非空 AI 端点设备配置，不传播任何密钥字段）。
 */
export const mergeSettingsSafe = (
  localSettings: AppSettings | undefined,
  remoteSettings: AppSettings | undefined,
): AppSettings | undefined => {
  if (!localSettings && !remoteSettings) return undefined;
  if (!remoteSettings) return normalizeSettings(localSettings).settings;
  if (!localSettings) return normalizeSettings(remoteSettings).settings;
  return normalizeSettings({
    ...localSettings,
    general: {
      ...localSettings.general,
      username: remoteSettings.general?.username || localSettings.general?.username,
      theme: remoteSettings.general?.theme || localSettings.general?.theme,
      signature: remoteSettings.general?.signature ?? localSettings.general?.signature,
    },
    schedule: {
      ...localSettings.schedule,
      ...remoteSettings.schedule,
    },
    diet: {
      ...localSettings.diet,
      ...remoteSettings.diet,
    },
    dailySummary: {
      sections: {
        ...localSettings.dailySummary?.sections,
        ...remoteSettings.dailySummary?.sections,
      },
      journalTemplates:
        remoteSettings.dailySummary?.journalTemplates ?? localSettings.dailySummary?.journalTemplates,
    },
    ai: {
      ...localSettings.ai,
      allowWellnessWrites:
        remoteSettings.ai?.allowWellnessWrites ?? localSettings.ai?.allowWellnessWrites,
      replyLength: remoteSettings.ai?.replyLength ?? localSettings.ai?.replyLength,
    },
  }).settings;
};

/**
 * 合并 6 张 AI v2 表：严格尊重本地 `user_locked` 画像字段不被远端非锁定推断覆写。
 */
export const mergeAiV2Payloads = (
  local: Partial<LanSyncAiV2Payload> | undefined,
  remote: Partial<LanSyncAiV2Payload> | undefined,
): {
  merged: LanSyncAiV2Payload;
  appliedFromRemote: number;
  skippedLockedProfileFields: string[];
} => {
  let appliedFromRemote = 0;
  const skippedLockedProfileFields: string[] = [];

  // 1. userProfileFields
  const profileMap = new Map<string, UserProfileFieldView>();
  for (const field of local?.userProfileFields ?? []) {
    profileMap.set(field.fieldKey, cloneRecord(field));
  }
  for (const remoteField of remote?.userProfileFields ?? []) {
    const existing = profileMap.get(remoteField.fieldKey);
    if (!existing) {
      profileMap.set(remoteField.fieldKey, cloneRecord(remoteField));
      appliedFromRemote += 1;
      continue;
    }
    if (existing.authority === 'user_locked' && remoteField.authority !== 'user_locked') {
      skippedLockedProfileFields.push(remoteField.fieldKey);
      continue;
    }
    if (compareIsoTimestamps(remoteField.updatedAt, existing.updatedAt) > 0) {
      profileMap.set(remoteField.fieldKey, cloneRecord(remoteField));
      appliedFromRemote += 1;
    }
  }

  // 2. profileRevisionProposals
  const proposalMap = new Map<string, ProfileRevisionProposalView>();
  for (const p of local?.profileRevisionProposals ?? []) {
    proposalMap.set(p.id, cloneRecord(p));
  }
  for (const rp of remote?.profileRevisionProposals ?? []) {
    const existing = proposalMap.get(rp.id);
    if (!existing) {
      proposalMap.set(rp.id, cloneRecord(rp));
      appliedFromRemote += 1;
      continue;
    }
    const rTs = rp.resolvedAt ?? rp.createdAt;
    const lTs = existing.resolvedAt ?? existing.createdAt;
    if (compareIsoTimestamps(rTs, lTs) > 0) {
      proposalMap.set(rp.id, cloneRecord(rp));
      appliedFromRemote += 1;
    }
  }

  // 3. memoryItems
  const memoryMap = new Map<string, AiV2SyncMemoryRecord>();
  for (const m of local?.memoryItems ?? []) {
    memoryMap.set(m.id, cloneRecord(m));
  }
  for (const rm of remote?.memoryItems ?? []) {
    const existing = memoryMap.get(rm.id);
    if (!existing) {
      memoryMap.set(rm.id, cloneRecord(rm));
      appliedFromRemote += 1;
      continue;
    }
    const rTs = rm.deletedAt ?? rm.lastConfirmedAt ?? rm.createdAt;
    const lTs = existing.deletedAt ?? existing.lastConfirmedAt ?? existing.createdAt;
    if (compareIsoTimestamps(rTs, lTs) > 0) {
      memoryMap.set(rm.id, cloneRecord(rm));
      appliedFromRemote += 1;
    }
  }

  // 4. memoryProvenance (dedup union)
  const provMap = new Map<string, MemoryProvenanceView>();
  const provKey = (p: MemoryProvenanceView): string =>
    `${p.memoryId}::${p.sourceType}::${p.sourceId}::${p.sourceDate}`;
  for (const p of local?.memoryProvenance ?? []) provMap.set(provKey(p), cloneRecord(p));
  for (const rp of remote?.memoryProvenance ?? []) {
    const k = provKey(rp);
    if (!provMap.has(k)) {
      provMap.set(k, cloneRecord(rp));
      appliedFromRemote += 1;
    }
  }

  // 5. memoryAuditLog (append-only dedup)
  const auditMap = new Map<string, MemoryAuditLogRecord>();
  const auditKey = (a: MemoryAuditLogRecord): string =>
    `${a.targetTable}::${a.targetId}::${a.action}::${a.createdAt}`;
  for (const a of local?.memoryAuditLog ?? []) auditMap.set(auditKey(a), cloneRecord(a));
  for (const ra of remote?.memoryAuditLog ?? []) {
    const k = auditKey(ra);
    if (!auditMap.has(k)) {
      auditMap.set(k, cloneRecord(ra));
      appliedFromRemote += 1;
    }
  }

  // 6. agentPendingRuns
  const runMap = new Map<string, AgentPendingRunRecord>();
  for (const r of local?.agentPendingRuns ?? []) runMap.set(r.runId, cloneRecord(r));
  for (const rr of remote?.agentPendingRuns ?? []) {
    const existing = runMap.get(rr.runId);
    if (!existing || compareIsoTimestamps(rr.updatedAt, existing.updatedAt) > 0) {
      runMap.set(rr.runId, cloneRecord(rr));
      appliedFromRemote += 1;
    }
  }

  return {
    merged: {
      userProfileFields: [...profileMap.values()],
      profileRevisionProposals: [...proposalMap.values()],
      memoryItems: [...memoryMap.values()],
      memoryProvenance: [...provMap.values()],
      memoryAuditLog: [...auditMap.values()],
      agentPendingRuns: [...runMap.values()],
    },
    appliedFromRemote,
    skippedLockedProfileFields,
  };
};

/**
 * 合并完整局域网同步数据包（严格排除 `dailyStats`）。
 */
export const mergeDatasetPayloads = (
  local: LanSyncDatasetPayload,
  remote: LanSyncDatasetPayload,
  defaultWaterGoal = 2000,
): {
  merged: LanSyncDatasetPayload;
  appliedCount: number;
  changedJournalDates: string[];
  skippedLockedProfileFields: string[];
} => {
  const mergedCollections: Partial<Record<SyncedArrayCollectionKey, Array<Record<string, unknown>>>> = {};
  let appliedCount = 0;

  for (const key of SYNCED_ARRAY_COLLECTION_KEYS) {
    const localItems = local.collections[key] ?? [];
    const remoteItems = remote.collections[key] ?? [];
    if (localItems.length === 0 && remoteItems.length === 0) continue;
    const res = mergeArrayCollectionLww(key, localItems, remoteItems, defaultWaterGoal);
    mergedCollections[key] = res.merged;
    appliedCount += res.appliedFromRemote;
  }

  const journalRes = mergeJournalsLww(local.journals, remote.journals);
  appliedCount += journalRes.appliedFromRemote;

  const aiRes = mergeAiV2Payloads(local.aiV2, remote.aiV2);
  appliedCount += aiRes.appliedFromRemote;

  return {
    merged: {
      collections: mergedCollections,
      journals: journalRes.merged,
      settings: mergeSettingsSafe(local.settings, remote.settings),
      aiV2: aiRes.merged,
    },
    appliedCount,
    changedJournalDates: journalRes.changedDates,
    skippedLockedProfileFields: aiRes.skippedLockedProfileFields,
  };
};

/**
 * 基于 SHA-256 摘要规划双向笔记增量同步差异。
 */
export const planNotesSha256Diff = (
  localFiles: readonly LanSyncNoteFile[],
  remoteManifest: readonly LanSyncNoteManifestEntry[],
): {
  pushFiles: LanSyncNoteFile[];
  needPullPaths: string[];
  unchangedPaths: string[];
} => {
  const localByPath = new Map<string, LanSyncNoteFile>();
  for (const file of localFiles) {
    localByPath.set(file.path, file);
  }
  const remoteByPath = new Map<string, LanSyncNoteManifestEntry>();
  for (const entry of remoteManifest) {
    remoteByPath.set(entry.path, entry);
  }

  const pushFiles: LanSyncNoteFile[] = [];
  const needPullPaths: string[] = [];
  const unchangedPaths: string[] = [];

  for (const localFile of localFiles) {
    const remote = remoteByPath.get(localFile.path);
    if (!remote) {
      pushFiles.push(localFile);
      continue;
    }
    if (remote.sha256 === localFile.sha256) {
      unchangedPaths.push(localFile.path);
      continue;
    }
    if (compareIsoTimestamps(localFile.updatedAt, remote.updatedAt) >= 0) {
      pushFiles.push(localFile);
    } else {
      needPullPaths.push(localFile.path);
    }
  }

  for (const remoteEntry of remoteManifest) {
    if (!localByPath.has(remoteEntry.path)) {
      needPullPaths.push(remoteEntry.path);
    }
  }

  return { pushFiles, needPullPaths, unchangedPaths };
};

export const mergeNoteMetaRecords = (
  localMeta: Record<string, LanSyncNoteMeta> | undefined,
  remoteMeta: Record<string, LanSyncNoteMeta> | undefined,
): Record<string, LanSyncNoteMeta> => {
  const merged: Record<string, LanSyncNoteMeta> = {};
  for (const [path, meta] of Object.entries(localMeta ?? {})) {
    merged[path] = { tags: [...meta.tags], starred: meta.starred };
  }
  for (const [path, meta] of Object.entries(remoteMeta ?? {})) {
    const existing = merged[path];
    if (!existing) {
      merged[path] = { tags: [...meta.tags], starred: meta.starred };
    } else {
      merged[path] = {
        tags: [...new Set([...existing.tags, ...meta.tags])],
        starred: existing.starred || meta.starred,
      };
    }
  }
  return merged;
};

import { mergeWaterRecords } from '@desktop-core/commands/waterModel';
import {
  normalizeExpandedSyncCollections,
  type ExpandedSyncCollectionKey,
} from '@desktop-core/shared/expandedSyncNormalization';
import { DEFAULT_SETTINGS, normalizeSettings } from '@desktop-core/shared/settings';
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
import { compareIsoTimestamps, isSoftDeleted } from '@desktop-core/utils/syncFilters';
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
  type LanSyncSettingsPayload,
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

const DANGEROUS_OBJECT_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const pickLatestIso = (...values: Array<unknown>): string | null => {
  let best: string | null = null;
  for (const raw of values) {
    if (typeof raw !== 'string' || !raw.trim()) continue;
    if (best === null || compareIsoTimestamps(raw, best) > 0) {
      best = raw;
    }
  }
  return best;
};

const readEntityId = (item: Record<string, unknown>): string | null => {
  const raw = item.id;
  if (typeof raw === 'string' && raw.trim().length > 0) return raw.trim();
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  return null;
};

const readEntityLwwTimestamp = (item: Record<string, unknown>): string | null =>
  pickLatestIso(
    item.updatedAt,
    item.deletedAt,
    item.executedAt,
    item.generatedAt,
    item.lastUsedAt,
    item.createdAt,
  );

const cloneRecord = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/**
 * 仅提取可跨设备同步的 `UserSettings` 安全字段，绝不包含任何 `DeviceSettings`。
 */
export const extractSafeUserSettings = (
  settings: AppSettings | LanSyncSettingsPayload | undefined | null,
): LanSyncSettingsPayload | undefined => {
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)) return undefined;
  const general = settings.general;
  const focus = settings.focus;
  const notifications = settings.notifications;
  const dailySummary = settings.dailySummary;
  const iface = settings.interface;
  const ai = settings.ai;

  const out: LanSyncSettingsPayload = {};

  if (general) {
    out.general = {
      ...(general.username !== undefined ? { username: general.username } : {}),
      ...(general.avatar !== undefined ? { avatar: general.avatar } : {}),
      ...(general.theme !== undefined ? { theme: general.theme } : {}),
      ...(general.signature !== undefined ? { signature: general.signature } : {}),
      ...(general.greetings !== undefined ? { greetings: cloneRecord(general.greetings) } : {}),
    };
  }
  if (settings.companion) {
    out.companion = cloneRecord(settings.companion);
  }
  if (settings.schedule) {
    out.schedule = cloneRecord(settings.schedule);
  }
  if (focus) {
    out.focus = {
      ...(focus.defaultDuration !== undefined ? { defaultDuration: focus.defaultDuration } : {}),
      ...(focus.allowManualEntry !== undefined ? { allowManualEntry: focus.allowManualEntry } : {}),
      ...(focus.pomodoro !== undefined ? { pomodoro: cloneRecord(focus.pomodoro) } : {}),
      ...(focus.display !== undefined ? { display: cloneRecord(focus.display) } : {}),
    };
  }
  if (notifications) {
    out.notifications = {
      ...(notifications.dailySummary !== undefined
        ? { dailySummary: cloneRecord(notifications.dailySummary) }
        : {}),
      ...(notifications.focusReminder !== undefined
        ? { focusReminder: cloneRecord(notifications.focusReminder) }
        : {}),
    };
  }
  if (settings.diet) {
    out.diet = cloneRecord(settings.diet);
  }
  if (dailySummary) {
    out.dailySummary = {
      ...(dailySummary.sections !== undefined
        ? { sections: cloneRecord(dailySummary.sections) }
        : {}),
      ...(dailySummary.journalTemplates !== undefined
        ? { journalTemplates: cloneRecord(dailySummary.journalTemplates) }
        : {}),
    };
  }
  if (iface && (iface.themeAccent !== undefined || iface.colorModePref !== undefined)) {
    out.interface = {
      ...(iface.themeAccent !== undefined ? { themeAccent: iface.themeAccent } : {}),
      ...(iface.colorModePref !== undefined ? { colorModePref: iface.colorModePref } : {}),
    };
  }
  if (ai && (ai.allowWellnessWrites !== undefined || ai.replyLength !== undefined)) {
    out.ai = {
      ...(ai.allowWellnessWrites !== undefined
        ? { allowWellnessWrites: ai.allowWellnessWrites }
        : {}),
      ...(ai.replyLength !== undefined ? { replyLength: ai.replyLength } : {}),
    };
  }

  return out;
};

/**
 * 单个数组集合的 LWW 双向合并（支持软删除墓碑；`waterRecords` 复用桌面端 `mergeWaterRecords`；丢弃远端无 ID 记录）。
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
      if (!isPlainObject(raw)) continue;
      const rec = raw as unknown as DailyWater;
      if (!rec.date || typeof rec.date !== 'string') continue;
      const key = rec.date.trim();
      if (!key) continue;
      const existing = byDate.get(key);
      byDate.set(
        key,
        existing ? mergeWaterRecords(existing, rec, defaultWaterGoal) : cloneRecord(rec),
      );
    }

    for (const raw of remoteItems) {
      if (!isPlainObject(raw)) continue;
      const rec = raw as unknown as DailyWater;
      if (!rec.date || typeof rec.date !== 'string') continue;
      const key = rec.date.trim();
      if (!key) continue;
      const existing = byDate.get(key);
      if (!existing) {
        byDate.set(key, cloneRecord(rec));
        appliedFromRemote += 1;
      } else {
        const merged = mergeWaterRecords(existing, rec, defaultWaterGoal);
        if (JSON.stringify(merged) !== JSON.stringify(existing)) {
          appliedFromRemote += 1;
        }
        byDate.set(key, merged);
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
    if (!isPlainObject(item)) continue;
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
    if (!isPlainObject(item)) continue;
    const id = readEntityId(item);
    // 丢弃远端缺少唯一标识的记录，避免每次同步产生重复副本
    if (!id) {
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
      const remoteDeleted = isSoftDeleted(
        typeof item.deletedAt === 'string' ? item.deletedAt : null,
      );
      const localDeleted = isSoftDeleted(
        typeof existing.deletedAt === 'string' ? existing.deletedAt : null,
      );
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
 * 日记 Map 按日期执行 LWW 合并（严格过滤原型污染保留键名）。
 */
export const mergeJournalsLww = (
  localJournals: Record<string, DailyJournal> | undefined,
  remoteJournals: Record<string, DailyJournal> | undefined,
): { merged: Record<string, DailyJournal>; appliedFromRemote: number; changedDates: string[] } => {
  const merged: Record<string, DailyJournal> = {};
  const changedDates: string[] = [];
  for (const [date, item] of Object.entries(localJournals ?? {})) {
    if (DANGEROUS_OBJECT_KEYS.has(date) || !isPlainObject(item)) continue;
    merged[date] = cloneRecord(item);
  }
  for (const [date, remoteItem] of Object.entries(remoteJournals ?? {})) {
    if (DANGEROUS_OBJECT_KEYS.has(date) || !isPlainObject(remoteItem)) continue;
    const hasLocal = Object.prototype.hasOwnProperty.call(merged, date);
    if (!hasLocal) {
      merged[date] = cloneRecord(remoteItem);
      changedDates.push(date);
      continue;
    }
    const localItem = merged[date];
    const cmp = compareIsoTimestamps(remoteItem.updatedAt, localItem.updatedAt);
    if (cmp > 0) {
      merged[date] = cloneRecord(remoteItem);
      changedDates.push(date);
    }
  }
  return { merged, appliedFromRemote: changedDates.length, changedDates };
};

/**
 * 安全合并应用设置：仅合并 `UserSettings` 安全字段（含 `interface.{themeAccent,colorModePref}` 与 `ai.{allowWellnessWrites,replyLength}`），
 * 严禁覆盖本机 `DeviceSettings`（导出路径、音量、锁机、桌面窗口 Flags、AI 端点/模型/校验态）。
 */
export const mergeSettingsSafe = (
  localSettings: AppSettings | LanSyncSettingsPayload | undefined,
  remoteSettings: AppSettings | LanSyncSettingsPayload | undefined,
): AppSettings | undefined => {
  if (!localSettings && !remoteSettings) return undefined;
  const base = normalizeSettings(localSettings ?? DEFAULT_SETTINGS).settings;
  if (!remoteSettings) return base;

  const safeRemote = extractSafeUserSettings(remoteSettings);
  if (!safeRemote) return base;

  return normalizeSettings({
    ...base,
    general: {
      ...base.general,
      ...(safeRemote.general?.username ? { username: safeRemote.general.username } : {}),
      ...(safeRemote.general?.avatar !== undefined ? { avatar: safeRemote.general.avatar } : {}),
      ...(safeRemote.general?.theme ? { theme: safeRemote.general.theme } : {}),
      ...(safeRemote.general?.signature !== undefined
        ? { signature: safeRemote.general.signature }
        : {}),
      ...(safeRemote.general?.greetings !== undefined
        ? { greetings: { ...base.general.greetings, ...safeRemote.general.greetings } }
        : {}),
    },
    companion: {
      ...base.companion,
      ...safeRemote.companion,
    },
    schedule: {
      ...base.schedule,
      ...safeRemote.schedule,
    },
    focus: {
      ...base.focus,
      ...(safeRemote.focus?.defaultDuration !== undefined
        ? { defaultDuration: safeRemote.focus.defaultDuration }
        : {}),
      ...(safeRemote.focus?.allowManualEntry !== undefined
        ? { allowManualEntry: safeRemote.focus.allowManualEntry }
        : {}),
      pomodoro: {
        ...base.focus.pomodoro,
        ...safeRemote.focus?.pomodoro,
      },
      display: {
        ...base.focus.display,
        ...safeRemote.focus?.display,
      },
    },
    notifications: {
      dailySummary: {
        ...base.notifications.dailySummary,
        ...safeRemote.notifications?.dailySummary,
      },
      focusReminder: {
        ...base.notifications.focusReminder,
        ...safeRemote.notifications?.focusReminder,
      },
    },
    interface: {
      ...base.interface,
      ...(safeRemote.interface?.themeAccent !== undefined
        ? { themeAccent: safeRemote.interface.themeAccent }
        : {}),
      ...(safeRemote.interface?.colorModePref !== undefined
        ? { colorModePref: safeRemote.interface.colorModePref }
        : {}),
    },
    diet: {
      ...base.diet,
      ...safeRemote.diet,
    },
    dailySummary: {
      sections: {
        ...base.dailySummary.sections,
        ...safeRemote.dailySummary?.sections,
      },
      journalTemplates:
        safeRemote.dailySummary?.journalTemplates ?? base.dailySummary.journalTemplates,
    },
    ai: {
      ...base.ai,
      ...(safeRemote.ai?.allowWellnessWrites !== undefined
        ? { allowWellnessWrites: safeRemote.ai.allowWellnessWrites }
        : {}),
      ...(safeRemote.ai?.replyLength !== undefined
        ? { replyLength: safeRemote.ai.replyLength }
        : {}),
    },
  }).settings;
};

/**
 * 合并 6 张 AI v2 表：严格保护 `user_locked`、`user_edited`（防 `ai_inferred` 覆写）、已决议提议及软删除墓碑。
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
    if (existing.authority === 'user_edited' && remoteField.authority === 'ai_inferred') {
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
    if (existing.status !== 'pending' && rp.status === 'pending') {
      continue;
    }
    const rTs = pickLatestIso(rp.resolvedAt, rp.createdAt);
    const lTs = pickLatestIso(existing.resolvedAt, existing.createdAt);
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
    const rTs = pickLatestIso(rm.deletedAt, rm.invalidAt, rm.lastConfirmedAt, rm.createdAt);
    const lTs = pickLatestIso(
      existing.deletedAt,
      existing.invalidAt,
      existing.lastConfirmedAt,
      existing.createdAt,
    );
    const cmp = compareIsoTimestamps(rTs, lTs);
    if (
      cmp > 0
      || (cmp === 0 && isSoftDeleted(rm.deletedAt) && !isSoftDeleted(existing.deletedAt))
    ) {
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

  // 5. memoryAuditLog (append-only dedup including actor)
  const auditMap = new Map<string, MemoryAuditLogRecord>();
  const auditKey = (a: MemoryAuditLogRecord): string =>
    `${a.targetTable}::${a.targetId}::${a.action}::${a.actor}::${a.createdAt}`;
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

/**
 * 与桌面端 `mergeNoteMetaMaps` 语义保持一致：标签去重并集，`starred` 若远端显式给出则以远端为准（支持双端取消星标）。
 */
export const mergeNoteMetaRecords = (
  localMeta: Record<string, LanSyncNoteMeta> | undefined,
  remoteMeta: Record<string, LanSyncNoteMeta> | undefined,
): Record<string, LanSyncNoteMeta> => {
  const merged: Record<string, LanSyncNoteMeta> = Object.create(null) as Record<string, LanSyncNoteMeta>;
  for (const [path, meta] of Object.entries(localMeta ?? {})) {
    if (DANGEROUS_OBJECT_KEYS.has(path) || !isPlainObject(meta)) continue;
    const tags = Array.isArray(meta.tags)
      ? Array.from(new Set(meta.tags.filter((tag): tag is string => typeof tag === 'string')))
      : [];
    merged[path] = {
      tags,
      ...(meta.starred !== undefined ? { starred: Boolean(meta.starred) } : {}),
    };
  }
  for (const [path, meta] of Object.entries(remoteMeta ?? {})) {
    if (DANGEROUS_OBJECT_KEYS.has(path) || !isPlainObject(meta)) continue;
    const incomingTags = Array.isArray(meta.tags)
      ? meta.tags.filter((tag): tag is string => typeof tag === 'string')
      : [];
    const hasExisting = Object.prototype.hasOwnProperty.call(merged, path);
    if (!hasExisting) {
      merged[path] = {
        tags: Array.from(new Set(incomingTags)),
        ...(meta.starred !== undefined ? { starred: Boolean(meta.starred) } : {}),
      };
    } else {
      const existing = merged[path];
      const nextStarred = meta.starred !== undefined ? Boolean(meta.starred) : existing.starred;
      merged[path] = {
        tags: Array.from(new Set([...existing.tags, ...incomingTags])),
        ...(nextStarred !== undefined ? { starred: nextStarred } : {}),
      };
    }
  }
  return merged;
};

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
    item.undoneAt,
    item.clearedAt,
    item.executedAt,
    item.generatedAt,
    item.lastUsedAt,
    item.createdAt,
  );

const cloneRecord = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

const sanitizeWaterRecord = (raw: Record<string, unknown>): DailyWater => {
  const cloned = cloneRecord(raw);
  for (const field of WATER_RECORD_STRING_FIELDS) {
    const val = cloned[field];
    if (val !== undefined && val !== null && typeof val !== 'string') {
      delete cloned[field];
    }
  }
  if (cloned.intakes !== undefined) {
    if (Array.isArray(cloned.intakes)) {
      cloned.intakes = cloned.intakes
        .filter((item): item is Record<string, unknown> => isPlainObject(item))
        .map((intake) => {
          const cleanIntake = { ...intake };
          for (const field of WATER_INTAKE_STRING_FIELDS) {
            const val = cleanIntake[field];
            if (val !== undefined && val !== null && typeof val !== 'string') {
              delete cleanIntake[field];
            }
          }
          return cleanIntake;
        });
    } else {
      delete cloned.intakes;
    }
  }
  return cloned as unknown as DailyWater;
};

/**
 * 仅提取可跨设备同步的 `UserSettings` 安全字段，绝不包含任何 `DeviceSettings`。
 */
export const extractSafeUserSettings = (
  settings: AppSettings | LanSyncSettingsPayload | undefined | null,
): LanSyncSettingsPayload | undefined => {
  if (!isPlainObject(settings)) return undefined;
  const rawRecord = settings as unknown as Record<string, unknown>;
  const general = isPlainObject(rawRecord.general) ? rawRecord.general : undefined;
  const companion = isPlainObject(rawRecord.companion) ? rawRecord.companion : undefined;
  const schedule = isPlainObject(rawRecord.schedule) ? rawRecord.schedule : undefined;
  const focus = isPlainObject(rawRecord.focus) ? rawRecord.focus : undefined;
  const notifications = isPlainObject(rawRecord.notifications) ? rawRecord.notifications : undefined;
  const diet = isPlainObject(rawRecord.diet) ? rawRecord.diet : undefined;
  const dailySummary = isPlainObject(rawRecord.dailySummary) ? rawRecord.dailySummary : undefined;
  const iface = isPlainObject(rawRecord.interface) ? rawRecord.interface : undefined;
  const ai = isPlainObject(rawRecord.ai) ? rawRecord.ai : undefined;

  const out: LanSyncSettingsPayload = {};

  if (general) {
    out.general = {
      ...(general.username !== undefined ? { username: general.username as AppSettings['general']['username'] } : {}),
      ...(general.avatar !== undefined ? { avatar: general.avatar as AppSettings['general']['avatar'] } : {}),
      ...(typeof general.theme === 'string' && ALLOWED_THEME_MODES.has(general.theme)
        ? { theme: general.theme as AppSettings['general']['theme'] }
        : {}),
      ...(general.signature !== undefined ? { signature: general.signature as AppSettings['general']['signature'] } : {}),
      ...(isPlainObject(general.greetings)
        ? { greetings: cloneRecord(general.greetings) as AppSettings['general']['greetings'] }
        : {}),
    };
  }
  if (companion) {
    out.companion = cloneRecord(companion) as Partial<AppSettings['companion']>;
  }
  if (schedule) {
    out.schedule = cloneRecord(schedule) as Partial<AppSettings['schedule']>;
  }
  if (focus) {
    out.focus = {
      ...(focus.defaultDuration !== undefined
        ? { defaultDuration: focus.defaultDuration as AppSettings['focus']['defaultDuration'] }
        : {}),
      ...(focus.allowManualEntry !== undefined
        ? { allowManualEntry: focus.allowManualEntry as AppSettings['focus']['allowManualEntry'] }
        : {}),
      ...(isPlainObject(focus.pomodoro)
        ? { pomodoro: cloneRecord(focus.pomodoro) as Partial<AppSettings['focus']['pomodoro']> }
        : {}),
      ...(isPlainObject(focus.display)
        ? { display: cloneRecord(focus.display) as Partial<AppSettings['focus']['display']> }
        : {}),
    };
  }
  if (notifications) {
    out.notifications = {
      ...(isPlainObject(notifications.dailySummary)
        ? { dailySummary: cloneRecord(notifications.dailySummary) as Partial<AppSettings['notifications']['dailySummary']> }
        : {}),
      ...(isPlainObject(notifications.focusReminder)
        ? { focusReminder: cloneRecord(notifications.focusReminder) as Partial<AppSettings['notifications']['focusReminder']> }
        : {}),
    };
  }
  if (diet) {
    out.diet = cloneRecord(diet) as Partial<AppSettings['diet']>;
  }
  if (dailySummary) {
    out.dailySummary = {
      ...(isPlainObject(dailySummary.sections)
        ? { sections: cloneRecord(dailySummary.sections) as Partial<AppSettings['dailySummary']['sections']> }
        : {}),
      ...(isPlainObject(dailySummary.journalTemplates)
        ? { journalTemplates: cloneRecord(dailySummary.journalTemplates) as Partial<AppSettings['dailySummary']['journalTemplates']> }
        : {}),
    };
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
      const rec = sanitizeWaterRecord(raw);
      if (!rec.date || typeof rec.date !== 'string') continue;
      const key = rec.date.trim();
      if (!key) continue;
      const existing = byDate.get(key);
      byDate.set(
        key,
        mergeWaterRecords(existing ?? null, rec, defaultWaterGoal),
      );
    }

    for (const raw of remoteItems) {
      if (!isPlainObject(raw)) continue;
      const rec = sanitizeWaterRecord(raw);
      if (!rec.date || typeof rec.date !== 'string') continue;
      const key = rec.date.trim();
      if (!key) continue;
      const existing = byDate.get(key);
      if (!existing) {
        byDate.set(key, mergeWaterRecords(null, rec, defaultWaterGoal));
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
  const base = normalizeSettings(
    (localSettings ?? DEFAULT_SETTINGS) as Parameters<typeof normalizeSettings>[0],
  ).settings;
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
      ...(safeRemote.dailySummary?.journalTemplates !== undefined
        ? {
            journalTemplates: {
              ...base.dailySummary.journalTemplates,
              ...safeRemote.dailySummary.journalTemplates,
            } as AppSettings['dailySummary']['journalTemplates'],
          }
        : base.dailySummary.journalTemplates !== undefined
          ? { journalTemplates: base.dailySummary.journalTemplates }
          : {}),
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

const isEqualValue = (a: unknown, b: unknown): boolean => {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, idx) => isEqualValue(item, b[idx]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a).filter((k) => !DANGEROUS_OBJECT_KEYS.has(k) && a[k] !== undefined);
    const keysB = Object.keys(b).filter((k) => !DANGEROUS_OBJECT_KEYS.has(k) && b[k] !== undefined);
    if (keysA.length !== keysB.length) return false;
    return keysA.every((k) => Object.prototype.hasOwnProperty.call(b, k) && isEqualValue(a[k], b[k]));
  }
  return false;
};

const diffSafeObjects = (
  base: Record<string, unknown> | undefined,
  curr: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined => {
  if (!curr) return undefined;
  const out: Record<string, unknown> = {};
  for (const [key, currVal] of Object.entries(curr)) {
    if (DANGEROUS_OBJECT_KEYS.has(key) || currVal === undefined) continue;
    const baseVal = base && Object.prototype.hasOwnProperty.call(base, key) ? base[key] : undefined;
    if (isPlainObject(currVal)) {
      if (isPlainObject(baseVal)) {
        const nestedDiff = diffSafeObjects(baseVal, currVal);
        if (nestedDiff && Object.keys(nestedDiff).length > 0) {
          out[key] = nestedDiff;
        }
      } else if (!isEqualValue(baseVal, currVal)) {
        out[key] = cloneRecord(currVal);
      }
    } else if (!isEqualValue(baseVal, currVal)) {
      out[key] = cloneRecord(currVal);
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
};

const mergeThreeWayObjects = (
  baseObj: Record<string, unknown>,
  localObj: Record<string, unknown>,
  remoteObj: Record<string, unknown>,
): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  const keys = new Set([
    ...Object.keys(baseObj),
    ...Object.keys(localObj),
    ...Object.keys(remoteObj),
  ]);
  for (const key of keys) {
    if (DANGEROUS_OBJECT_KEYS.has(key)) continue;
    const hasBase = Object.prototype.hasOwnProperty.call(baseObj, key) && baseObj[key] !== undefined;
    const hasLocal = Object.prototype.hasOwnProperty.call(localObj, key) && localObj[key] !== undefined;
    const hasRemote = Object.prototype.hasOwnProperty.call(remoteObj, key) && remoteObj[key] !== undefined;
    const baseVal = hasBase ? baseObj[key] : undefined;
    const localVal = hasLocal ? localObj[key] : undefined;
    const remoteVal = hasRemote ? remoteObj[key] : undefined;

    if (!hasRemote) {
      if (hasLocal) {
        out[key] = cloneRecord(localVal);
      }
      continue;
    }
    if (!hasLocal) {
      out[key] = cloneRecord(remoteVal);
      continue;
    }
    if (isPlainObject(localVal) && isPlainObject(remoteVal)) {
      out[key] = mergeThreeWayObjects(
        isPlainObject(baseVal) ? baseVal : {},
        localVal,
        remoteVal,
      );
      continue;
    }
    if (hasBase) {
      const localChanged = !isEqualValue(localVal, baseVal);
      const remoteChanged = !isEqualValue(remoteVal, baseVal);
      if (remoteChanged && !localChanged) {
        out[key] = cloneRecord(remoteVal);
      } else if (localChanged && !remoteChanged) {
        out[key] = cloneRecord(localVal);
      } else if (!localChanged && !remoteChanged) {
        out[key] = cloneRecord(localVal);
      } else {
        out[key] = cloneRecord(remoteVal);
      }
    } else {
      out[key] = cloneRecord(remoteVal);
    }
  }
  return out;
};

/**
 * 对比 `current` 与 `baseline` 的安全 `UserSettings` 叶子字段差异；若完全一致返回 `undefined`。
 */
export const diffSafeUserSettings = (
  baseline: AppSettings | LanSyncSettingsPayload | undefined | null,
  current: AppSettings | LanSyncSettingsPayload | undefined | null,
): LanSyncSettingsPayload | undefined => {
  const safeCurrent = extractSafeUserSettings(current);
  if (!safeCurrent) return undefined;
  const safeBaseline = extractSafeUserSettings(baseline);
  const diff = diffSafeObjects(
    safeBaseline as Record<string, unknown> | undefined,
    safeCurrent as Record<string, unknown>,
  );
  return diff as LanSyncSettingsPayload | undefined;
};

/**
 * 三路合并安全 `UserSettings` 叶子字段，保留本机 `DeviceSettings` 及双方非冲突修改。
 */
export const mergeSettingsThreeWay = (
  baseline: AppSettings | LanSyncSettingsPayload | undefined | null,
  local: AppSettings | LanSyncSettingsPayload | undefined,
  remote: AppSettings | LanSyncSettingsPayload | undefined,
): AppSettings | undefined => {
  if (!local && !remote) return undefined;
  const baseLocal = normalizeSettings(
    (local ?? DEFAULT_SETTINGS) as Parameters<typeof normalizeSettings>[0],
  ).settings;
  if (!remote) return baseLocal;
  const safeRemote = extractSafeUserSettings(remote);
  if (!safeRemote) return baseLocal;
  const safeLocal = extractSafeUserSettings(baseLocal) ?? {};
  const safeBaseline = extractSafeUserSettings(baseline ?? DEFAULT_SETTINGS) ?? {};
  const mergedSafe = mergeThreeWayObjects(
    safeBaseline as Record<string, unknown>,
    safeLocal as Record<string, unknown>,
    safeRemote as Record<string, unknown>,
  ) as LanSyncSettingsPayload;

  return normalizeSettings({
    ...baseLocal,
    general: {
      ...baseLocal.general,
      ...(mergedSafe.general?.username ? { username: mergedSafe.general.username } : {}),
      ...(mergedSafe.general?.avatar !== undefined ? { avatar: mergedSafe.general.avatar } : {}),
      ...(mergedSafe.general?.theme ? { theme: mergedSafe.general.theme } : {}),
      ...(mergedSafe.general?.signature !== undefined
        ? { signature: mergedSafe.general.signature }
        : {}),
      ...(mergedSafe.general?.greetings !== undefined
        ? { greetings: mergedSafe.general.greetings }
        : {}),
    },
    companion: {
      ...baseLocal.companion,
      ...mergedSafe.companion,
    },
    schedule: {
      ...baseLocal.schedule,
      ...mergedSafe.schedule,
    },
    focus: {
      ...baseLocal.focus,
      ...(mergedSafe.focus?.defaultDuration !== undefined
        ? { defaultDuration: mergedSafe.focus.defaultDuration }
        : {}),
      ...(mergedSafe.focus?.allowManualEntry !== undefined
        ? { allowManualEntry: mergedSafe.focus.allowManualEntry }
        : {}),
      pomodoro: {
        ...baseLocal.focus.pomodoro,
        ...mergedSafe.focus?.pomodoro,
      },
      display: {
        ...baseLocal.focus.display,
        ...mergedSafe.focus?.display,
      },
    },
    notifications: {
      dailySummary: {
        ...baseLocal.notifications.dailySummary,
        ...mergedSafe.notifications?.dailySummary,
      },
      focusReminder: {
        ...baseLocal.notifications.focusReminder,
        ...mergedSafe.notifications?.focusReminder,
      },
    },
    interface: {
      ...baseLocal.interface,
      ...(mergedSafe.interface?.themeAccent !== undefined
        ? { themeAccent: mergedSafe.interface.themeAccent }
        : {}),
      ...(mergedSafe.interface?.colorModePref !== undefined
        ? { colorModePref: mergedSafe.interface.colorModePref }
        : {}),
    },
    diet: {
      ...baseLocal.diet,
      ...mergedSafe.diet,
    },
    dailySummary: {
      sections: {
        ...baseLocal.dailySummary.sections,
        ...mergedSafe.dailySummary?.sections,
      },
      ...(mergedSafe.dailySummary?.journalTemplates !== undefined
        ? {
            journalTemplates: {
              ...baseLocal.dailySummary.journalTemplates,
              ...mergedSafe.dailySummary.journalTemplates,
            } as AppSettings['dailySummary']['journalTemplates'],
          }
        : baseLocal.dailySummary.journalTemplates !== undefined
          ? { journalTemplates: baseLocal.dailySummary.journalTemplates }
          : {}),
    },
    ai: {
      ...baseLocal.ai,
      ...(mergedSafe.ai?.allowWellnessWrites !== undefined
        ? { allowWellnessWrites: mergedSafe.ai.allowWellnessWrites }
        : {}),
      ...(mergedSafe.ai?.replyLength !== undefined
        ? { replyLength: mergedSafe.ai.replyLength }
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
    const cmp = compareIsoTimestamps(rTs, lTs);
    if (cmp > 0 || (cmp === 0 && existing.status === 'pending' && rp.status !== 'pending')) {
      proposalMap.set(rp.id, cloneRecord(rp));
      appliedFromRemote += 1;
    }
  }

  // 3. memoryItems（同时间戳单调优先：deleted > invalidated > active）
  const memoryLifecycleRank = (mem: {
    deletedAt?: string | null;
    invalidAt?: string | null;
    status?: string | null;
  }): number => {
    if (isSoftDeleted(mem.deletedAt)) return 2;
    if (mem.status === 'invalidated' || isSoftDeleted(mem.invalidAt)) return 1;
    return 0;
  };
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
    if (cmp > 0 || (cmp === 0 && memoryLifecycleRank(rm) > memoryLifecycleRank(existing))) {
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

  // 6. agentPendingRuns（终态单调保护：禁止将非 awaiting_approval 回退为 awaiting_approval，并跳过同时间戳同状态）
  const runMap = new Map<string, AgentPendingRunRecord>();
  for (const r of local?.agentPendingRuns ?? []) runMap.set(r.runId, cloneRecord(r));
  for (const rr of remote?.agentPendingRuns ?? []) {
    const existing = runMap.get(rr.runId);
    if (!existing) {
      runMap.set(rr.runId, cloneRecord(rr));
      appliedFromRemote += 1;
      continue;
    }
    if (existing.status !== 'awaiting_approval' && rr.status === 'awaiting_approval') {
      continue;
    }
    const cmp = compareIsoTimestamps(rr.updatedAt, existing.updatedAt);
    if (cmp > 0) {
      runMap.set(rr.runId, cloneRecord(rr));
      appliedFromRemote += 1;
    } else if (
      cmp === 0
      && existing.status === 'awaiting_approval'
      && rr.status !== 'awaiting_approval'
    ) {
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

const dedupStringTags = (raw: unknown): string[] =>
  Array.isArray(raw)
    ? Array.from(new Set(raw.filter((tag): tag is string => typeof tag === 'string')))
    : [];

/**
 * 三路合并笔记元数据（支持双端删除标签以及桌面端通过省略/删除键表达取消星标）。
 * 若传入 `survivingPaths`，结果严格收敛到存活笔记路径集合。
 * 标签为空且未星标的条目会从结果中省略，由调用方执行 `writeMeta(path, null)` 清理。
 */
export const mergeNoteMetaThreeWay = (
  baselineMeta: Record<string, LanSyncNoteMeta> | undefined,
  localMeta: Record<string, LanSyncNoteMeta> | undefined,
  remoteMergedMeta: Record<string, LanSyncNoteMeta> | undefined,
  survivingPaths?: ReadonlySet<string>,
): Record<string, LanSyncNoteMeta> => {
  const out: Record<string, LanSyncNoteMeta> = Object.create(null) as Record<
    string,
    LanSyncNoteMeta
  >;
  const candidates = survivingPaths
    ? survivingPaths
    : new Set([
        ...Object.keys(baselineMeta ?? {}),
        ...Object.keys(localMeta ?? {}),
        ...Object.keys(remoteMergedMeta ?? {}),
      ]);

  for (const path of candidates) {
    if (DANGEROUS_OBJECT_KEYS.has(path)) continue;
    const baseEntry =
      baselineMeta && Object.prototype.hasOwnProperty.call(baselineMeta, path) && isPlainObject(baselineMeta[path])
        ? baselineMeta[path]
        : undefined;
    const localEntry =
      localMeta && Object.prototype.hasOwnProperty.call(localMeta, path) && isPlainObject(localMeta[path])
        ? localMeta[path]
        : undefined;
    const remoteEntry =
      remoteMergedMeta && Object.prototype.hasOwnProperty.call(remoteMergedMeta, path) && isPlainObject(remoteMergedMeta[path])
        ? remoteMergedMeta[path]
        : undefined;

    if (!localEntry && !remoteEntry) {
      continue;
    }

    const baseTags = new Set(dedupStringTags(baseEntry?.tags));
    const localTags = new Set(dedupStringTags(localEntry?.tags));
    const remoteTags = new Set(dedupStringTags(remoteEntry?.tags));
    const allTags = new Set([...baseTags, ...localTags, ...remoteTags]);
    const nextTags: string[] = [];
    for (const tag of allTags) {
      const inBase = baseTags.has(tag);
      const inLocal = localTags.has(tag);
      const inRemote = remoteTags.has(tag);
      if (inBase ? inLocal && inRemote : inLocal || inRemote) {
        nextTags.push(tag);
      }
    }

    const baseStarred = Boolean(baseEntry?.starred);
    const localStarred = Boolean(localEntry?.starred);
    const remoteStarred = Boolean(remoteEntry?.starred);
    const localStarChanged = localStarred !== baseStarred;
    const remoteStarChanged = remoteStarred !== baseStarred;

    let nextStarred: boolean;
    if (remoteStarChanged && !localStarChanged) {
      nextStarred = remoteStarred;
    } else if (localStarChanged && !remoteStarChanged) {
      nextStarred = localStarred;
    } else {
      nextStarred = remoteStarred;
    }

    if (nextTags.length === 0 && !nextStarred) {
      continue;
    }

    const includeExplicitFalse =
      !nextStarred
      && (localEntry?.starred === false || remoteEntry?.starred === false || baseStarred);
    out[path] = {
      tags: nextTags,
      ...(nextStarred ? { starred: true } : includeExplicitFalse ? { starred: false } : {}),
    };
  }

  return out;
};

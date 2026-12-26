import { v4 as uuidv4 } from 'uuid';
import {
  addWaterIntakeToRecords,
  buildSetDailyWaterAmountRecords,
  clampWaterGoal,
  DEFAULT_WATER_GOAL_ML,
  MAX_WATER_GOAL_ML,
  MIN_WATER_GOAL_ML,
  normalizeWaterAmount,
  restoreWaterIntakeToRecords,
  softDeleteWaterIntakeFromRecords,
  setWaterGoalOnRecords,
} from './waterModel';
import type {
  DailyWater,
  DietFavorite,
  DietRecord,
  SleepImportBatchResult,
  SleepImportConflict,
  SleepImportRowDraft,
  SleepNapSession,
  SleepQuality,
  SleepRecord,
  WaterIntake,
} from '../types';
import {
  wellnessRepository,
  type WellnessRepository,
} from '../repositories/wellnessRepository';
import { enqueueCollectionOp } from '../utils/commandQueue';
import {
  formatLogicalDate,
  isValidCalendarDate,
  parseHourMinute,
} from '../utils/logicalDate';
import {
  compareSleepRecordPriority,
  hasMainNightSleepRecord,
} from '../services/wellnessTrends';
import { isSoftDeleted } from '../utils/syncFilters';
import {
  normalizeDietCalories,
  normalizeDietCost,
} from '../shared/expandedSyncNormalization';

export { DEFAULT_WATER_GOAL_ML, MAX_WATER_GOAL_ML, MIN_WATER_GOAL_ML };
export const MAX_SLEEP_NIGHT_AWAKENINGS = 20;

export const roundWaterMl = (value: number): number => normalizeWaterAmount(value, 0);

export const clampWaterGoalMl = (
  goal: unknown,
  fallback = DEFAULT_WATER_GOAL_ML,
): number => clampWaterGoal(goal, fallback);

export interface SaveSleepRecordResult {
  record: SleepRecord;
  records: SleepRecord[];
  created: boolean;
}

export interface SaveSleepRecordsBatchResult {
  savedRecords: SleepRecord[];
  records: SleepRecord[];
}

export interface SaveDietRecordResult {
  record: DietRecord;
  records: DietRecord[];
  created: boolean;
}

export interface SaveDietFavoriteResult {
  record: DietFavorite;
  records: DietFavorite[];
  created: boolean;
}

export interface SoftDeleteResult<TRecord> {
  changed: boolean;
  record?: TRecord;
  records?: TRecord[];
}

export interface AddWaterIntakeResult {
  intake: WaterIntake;
  record: DailyWater;
  records: DailyWater[];
}

export interface SetWaterGoalResult {
  record: DailyWater;
  records: DailyWater[];
}

export interface SetDailyWaterAmountOptions {
  defaultGoal?: number;
  nowIso?: string;
  time?: string;
  intakeId?: string;
}

export interface SetDailyWaterAmountResult {
  changed: boolean;
  record: DailyWater;
  records: DailyWater[];
  deletedIntakes: WaterIntake[];
  addedIntake?: WaterIntake;
}

export interface ImportSleepCsvBatchResult {
  savedRecords: SleepRecord[];
  records: SleepRecord[];
  result: SleepImportBatchResult;
}

export interface SoftDeleteWaterIntakeResult {
  changed: boolean;
  intake?: WaterIntake;
  record: DailyWater;
  records: DailyWater[];
}

export interface WellnessCommands {
  saveSleepRecord: (
    record: SleepRecord,
    nowIso?: string,
    options?: { rejectIfDeleted?: boolean },
  ) => Promise<SaveSleepRecordResult>;
  saveSleepRecordsBatch: (
    records: SleepRecord[],
    nowIso?: string,
  ) => Promise<SaveSleepRecordsBatchResult>;
  importSleepCsvBatch: (
    drafts: SleepImportRowDraft[],
    nowIso?: string,
  ) => Promise<ImportSleepCsvBatchResult>;
  softDeleteSleepRecord: (
    recordId: string,
    nowIso?: string,
  ) => Promise<SoftDeleteResult<SleepRecord>>;
  saveDietRecord: (
    record: DietRecord,
    nowIso?: string,
    options?: { rejectIfDeleted?: boolean },
  ) => Promise<SaveDietRecordResult>;
  saveDietFavorite: (
    favorite: DietFavorite,
    nowIso?: string,
    options?: { rejectIfDeleted?: boolean; rejectIfDuplicateName?: boolean },
  ) => Promise<SaveDietFavoriteResult>;
  softDeleteDietFavorite: (
    favoriteId: string,
    nowIso?: string,
  ) => Promise<SoftDeleteResult<DietFavorite>>;
  markDietFavoriteUsed: (
    favoriteId: string,
    nowIso?: string,
  ) => Promise<SoftDeleteResult<DietFavorite>>;
  softDeleteDietRecord: (
    recordId: string,
    nowIso?: string,
  ) => Promise<SoftDeleteResult<DietRecord>>;
  addWaterIntake: (
    input: { date: string; amount: number; time?: string; intakeId?: string },
    options?: { defaultGoal?: number; nowIso?: string },
  ) => Promise<AddWaterIntakeResult>;
  setWaterGoal: (
    input: { date: string; goal: number },
    options?: { defaultGoal?: number; nowIso?: string },
  ) => Promise<SetWaterGoalResult>;
  setDailyWaterAmount: (
    date: string,
    targetAmountMl: number,
    options?: SetDailyWaterAmountOptions,
  ) => Promise<SetDailyWaterAmountResult>;
  softDeleteWaterIntake: (
    input: { date: string; intakeId: string },
    options?: { defaultGoal?: number; nowIso?: string },
  ) => Promise<SoftDeleteWaterIntakeResult>;
  restoreWaterIntake: (
    input: { date: string; intake: WaterIntake },
    options?: { defaultGoal?: number; nowIso?: string },
  ) => Promise<SoftDeleteWaterIntakeResult>;
}

export const findPreferredSleepIndexByDate = (
  records: readonly SleepRecord[],
  date: string,
): number => {
  if (!date) {
    return -1;
  }
  let bestIndex = -1;
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    if (!record || isSoftDeleted(record.deletedAt) || record.date !== date) {
      continue;
    }
    if (bestIndex < 0 || compareSleepRecordPriority(record, records[bestIndex]!) > 0) {
      bestIndex = i;
    }
  }
  return bestIndex;
};

const resolveExistingSleepIndex = (records: SleepRecord[], draft: SleepRecord): number => {
  const byId = records.findIndex((record) => record.id === draft.id);
  if (byId >= 0) {
    return byId;
  }

  return findPreferredSleepIndexByDate(records, draft.date);
};

const resolveExistingDietIndex = (records: DietRecord[], draft: DietRecord): number =>
  records.findIndex((record) => record.id === draft.id);

export const DIET_FAVORITE_DUPLICATE_NAME_MESSAGE = '这道菜已经在常吃列表里了';

export class DietFavoriteDuplicateNameError extends Error {
  readonly code = 'DUPLICATE_DIET_FAVORITE_NAME';

  constructor(message = DIET_FAVORITE_DUPLICATE_NAME_MESSAGE) {
    super(message);
    this.name = 'DietFavoriteDuplicateNameError';
  }
}

export const isDietFavoriteDuplicateNameError = (error: unknown): boolean =>
  error instanceof DietFavoriteDuplicateNameError
  || (typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'DUPLICATE_DIET_FAVORITE_NAME');

export const normalizeFavoriteNameKey = (name: string): string =>
  name.trim().replace(/\s+/g, ' ').toLowerCase();

const clampNightAwakenings = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  return Math.min(MAX_SLEEP_NIGHT_AWAKENINGS, Math.round(value));
};

const sanitizeScaleInt = (value: unknown): 1 | 2 | 3 | 4 | 5 | undefined => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 5) {
    return undefined;
  }
  return value as 1 | 2 | 3 | 4 | 5;
};

const sanitizeSleepLatencyForDuration = (
  value: unknown,
  durationMinutes: number,
): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return undefined;
  }
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0) {
    return undefined;
  }
  const rounded = Math.round(value);
  return rounded < durationMinutes ? rounded : Math.max(0, Math.round(durationMinutes) - 1);
};

const resolveSleepClockDurationMinutes = (bedTime: string, wakeTime: string): number => {
  const bedParsed = parseHourMinute(bedTime, { allow24: false });
  const wakeParsed = parseHourMinute(wakeTime, { allow24: false });
  if (!bedParsed || !wakeParsed) {
    return Number.NaN;
  }
  const diff = wakeParsed.totalMinutes - bedParsed.totalMinutes;
  return diff < 0 ? diff + 24 * 60 : diff;
};

const isDaytimeNapDraft = (draft: SleepImportRowDraft, durationMinutes: number): boolean => {
  if (!Number.isFinite(durationMinutes) || durationMinutes <= 0 || durationMinutes >= 240) {
    return false;
  }
  const bedParsed = parseHourMinute(draft.bedTime, { allow24: false });
  const wakeParsed = parseHourMinute(draft.wakeTime, { allow24: false });
  if (!bedParsed || !wakeParsed) {
    return false;
  }
  return (
    bedParsed.totalMinutes >= 9 * 60
    && bedParsed.totalMinutes <= 20 * 60
    && wakeParsed.totalMinutes > bedParsed.totalMinutes
    && wakeParsed.totalMinutes <= 21 * 60
  );
};

const buildNapDedupKey = (
  nap: Pick<SleepNapSession, 'startTime' | 'endTime' | 'duration'>,
): string => `${nap.startTime}|${nap.endTime}|${nap.duration}`;

const mergeDeduplicatedNaps = (
  existingNaps: readonly SleepNapSession[] | undefined,
  draftNaps: readonly SleepNapSession[],
): { naps: SleepNapSession[] | undefined; changed: boolean } => {
  if (draftNaps.length === 0) {
    return { naps: existingNaps as SleepNapSession[] | undefined, changed: false };
  }
  const baseNaps = Array.isArray(existingNaps) ? existingNaps : [];
  const seen = new Set(baseNaps.map(buildNapDedupKey));
  const added: SleepNapSession[] = [];
  for (const nap of draftNaps) {
    const key = buildNapDedupKey(nap);
    if (!seen.has(key)) {
      seen.add(key);
      added.push(nap);
    }
  }
  if (added.length === 0) {
    return { naps: existingNaps as SleepNapSession[] | undefined, changed: false };
  }
  return {
    naps: [...baseNaps, ...added],
    changed: true,
  };
};

const reuseExistingNapsForReimport = (
  existingNaps: readonly SleepNapSession[] | undefined,
  draftNaps: readonly SleepNapSession[],
): SleepNapSession[] => {
  const baseNaps = Array.isArray(existingNaps) ? existingNaps : [];
  const usedIndices = new Set<number>();
  return draftNaps.map((nap) => {
    const matchIndex = baseNaps.findIndex(
      (exNap, index) =>
        !usedIndices.has(index)
        && exNap.startTime === nap.startTime
        && exNap.endTime === nap.endTime
        && exNap.duration === nap.duration
        && (exNap.note ?? '') === (nap.note ?? ''),
    );
    if (matchIndex >= 0) {
      usedIndices.add(matchIndex);
      const matched = baseNaps[matchIndex]!;
      return {
        ...nap,
        id: matched.id,
        source: nap.source ?? matched.source,
      };
    }
    return nap;
  });
};

const areSleepNapsEqual = (
  left: readonly SleepNapSession[] | undefined,
  right: readonly SleepNapSession[] | undefined,
): boolean => {
  const a = Array.isArray(left) ? left : [];
  const b = Array.isArray(right) ? right : [];
  if (a.length !== b.length) {
    return false;
  }
  return a.every((item, index) => {
    const other = b[index]!;
    return (
      item.id === other.id
      && item.startTime === other.startTime
      && item.endTime === other.endTime
      && item.duration === other.duration
      && (item.note ?? '') === (other.note ?? '')
      && (item.source ?? '') === (other.source ?? '')
    );
  });
};

const normalizeSleepRecord = (
  record: SleepRecord,
  nowIso: string,
  existing?: SleepRecord,
): SleepRecord => {
  const rawAwakenings = 'nightAwakenings' in record
    ? record.nightAwakenings
    : existing?.nightAwakenings;
  const normalized: SleepRecord = {
    ...(existing ?? {}),
    ...record,
    id: existing?.id ?? record.id,
    quality: record.quality ?? existing?.quality ?? 3,
    tags: record.tags ?? existing?.tags ?? [],
    naps: record.naps ?? existing?.naps ?? [],
    source: record.source ?? existing?.source ?? 'manual',
    sourceUpdatedAt: record.sourceUpdatedAt ?? existing?.sourceUpdatedAt ?? nowIso,
    sleepLatencyMinutes: 'sleepLatencyMinutes' in record
      ? (record.sleepLatencyMinutes ?? undefined)
      : existing?.sleepLatencyMinutes,
    nightAwakenings: rawAwakenings === undefined
      ? undefined
      : clampNightAwakenings(rawAwakenings),
    wakeEnergy: 'wakeEnergy' in record
      ? (record.wakeEnergy ?? undefined)
      : existing?.wakeEnergy,
    createdAt: record.createdAt ?? existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  if (record.deletedAt !== undefined) {
    normalized.deletedAt = record.deletedAt;
  } else if (existing?.deletedAt !== undefined) {
    normalized.deletedAt = existing.deletedAt;
  }

  return normalized;
};

const normalizeDietRecord = (
  record: DietRecord,
  nowIso: string,
  existing?: DietRecord,
): DietRecord => {
  const normalized: DietRecord = {
    ...(existing ?? {}),
    ...record,
    createdAt: record.createdAt ?? existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
  };

  const calories = normalizeDietCalories(normalized.calories);
  if (calories !== undefined) {
    normalized.calories = calories;
  } else {
    delete normalized.calories;
  }

  const cost = normalizeDietCost(normalized.cost);
  if (cost !== undefined) {
    normalized.cost = cost;
  } else {
    delete normalized.cost;
  }

  const healthScore = sanitizeScaleInt(normalized.healthScore);
  if (healthScore !== undefined) {
    normalized.healthScore = healthScore;
  } else {
    delete normalized.healthScore;
  }

  if (record.deletedAt !== undefined) {
    normalized.deletedAt = record.deletedAt;
  } else if (existing?.deletedAt !== undefined) {
    normalized.deletedAt = existing.deletedAt;
  }

  return normalized;
};

const normalizeDietFavorite = (
  favorite: DietFavorite,
  nowIso: string,
  existing?: DietFavorite,
): DietFavorite => {
  const isNameMatchedUpsert = Boolean(existing && existing.id !== favorite.id);
  const resolvedIcons = isNameMatchedUpsert
    ? (favorite.icons && favorite.icons.length > 0 ? favorite.icons : (existing?.icons ?? []))
    : (favorite.icons ?? existing?.icons ?? []);
  const resolvedTags = isNameMatchedUpsert
    ? (favorite.tags && favorite.tags.length > 0 ? favorite.tags : (existing?.tags ?? []))
    : (favorite.tags ?? existing?.tags ?? []);
  const resolvedFeeling = isNameMatchedUpsert
    ? (favorite.feeling !== undefined ? favorite.feeling : existing?.feeling)
    : favorite.feeling;

  const normalized: DietFavorite = {
    ...(existing ?? {}),
    ...favorite,
    id: existing?.id ?? favorite.id,
    icons: resolvedIcons,
    tags: resolvedTags,
    feeling: resolvedFeeling,
    createdAt: favorite.createdAt ?? existing?.createdAt ?? nowIso,
    updatedAt: nowIso,
    lastUsedAt:
      favorite.lastUsedAt !== undefined
        ? favorite.lastUsedAt
        : (existing?.lastUsedAt ?? null),
  };

  if (favorite.deletedAt !== undefined) {
    normalized.deletedAt = favorite.deletedAt;
  } else if (existing?.deletedAt !== undefined) {
    normalized.deletedAt = existing.deletedAt;
  }

  return normalized;
};

const sortDietFavorites = (favorites: DietFavorite[]): DietFavorite[] =>
  [...favorites].sort((left, right) => {
    const leftUsedAt = left.lastUsedAt ?? '';
    const rightUsedAt = right.lastUsedAt ?? '';

    if (leftUsedAt !== rightUsedAt) {
      return rightUsedAt.localeCompare(leftUsedAt);
    }

    if (left.updatedAt !== right.updatedAt) {
      return right.updatedAt.localeCompare(left.updatedAt);
    }

    return left.name.localeCompare(right.name, 'zh-CN');
  });

export const createWellnessCommands = (
  deps: { wellnessRepo?: WellnessRepository } = {},
): WellnessCommands => {
  const wellnessRepo = deps.wellnessRepo ?? wellnessRepository;

  const saveSleepRecord = (
    record: SleepRecord,
    nowIso = new Date().toISOString(),
    options?: { rejectIfDeleted?: boolean },
  ): Promise<SaveSleepRecordResult> => enqueueCollectionOp('sleepRecords', async () => {
    const records = await wellnessRepo.readSleepRecords();
    const existingIndex = resolveExistingSleepIndex(records, record);
    const existingRecord = existingIndex >= 0 ? records[existingIndex] : undefined;
    if (options?.rejectIfDeleted && isSoftDeleted(existingRecord?.deletedAt)) {
      throw new Error('该睡眠记录已被删除');
    }
    const normalizedRecord = normalizeSleepRecord(record, nowIso, existingRecord);
    const created = existingIndex < 0;
    const nextRecords = created
      ? [...records, normalizedRecord]
      : records.map((item, index) => (index === existingIndex ? normalizedRecord : item));

    await wellnessRepo.writeSleepRecords(nextRecords);

    return {
      record: normalizedRecord,
      records: nextRecords,
      created,
    };
  });

  const saveSleepRecordsBatch = (
    recordsToSave: SleepRecord[],
    nowIso = new Date().toISOString(),
  ): Promise<SaveSleepRecordsBatchResult> => enqueueCollectionOp('sleepRecords', async () => {
    const existingRecords = await wellnessRepo.readSleepRecords();
    if (recordsToSave.length === 0) {
      return {
        savedRecords: [],
        records: existingRecords,
      };
    }

    const nextRecords = [...existingRecords];
    const savedRecords: SleepRecord[] = [];
    let mutated = false;

    recordsToSave.forEach((record) => {
      const byIdIndex = nextRecords.findIndex((item) => item.id === record.id);
      if (byIdIndex >= 0 && isSoftDeleted(nextRecords[byIdIndex].deletedAt) && !isSoftDeleted(record.deletedAt)) {
        // 严禁通过批量保存复活并发软删除的睡眠记录。
        return;
      }

      const existingIndex = byIdIndex >= 0
        ? byIdIndex
        : findPreferredSleepIndexByDate(nextRecords, record.date);
      const existingRecord = existingIndex >= 0 ? nextRecords[existingIndex] : undefined;
      const normalizedRecord = normalizeSleepRecord(record, nowIso, existingRecord);
      savedRecords.push(normalizedRecord);
      mutated = true;

      if (existingIndex >= 0) {
        nextRecords[existingIndex] = normalizedRecord;
      } else {
        nextRecords.push(normalizedRecord);
      }
    });

    if (mutated) {
      await wellnessRepo.writeSleepRecords(nextRecords);
    }

    return {
      savedRecords,
      records: nextRecords,
    };
  });

  const importSleepCsvBatch = (
    drafts: SleepImportRowDraft[],
    nowIso = new Date().toISOString(),
  ): Promise<ImportSleepCsvBatchResult> => enqueueCollectionOp('sleepRecords', async () => {
    const existingRecords = await wellnessRepo.readSleepRecords();
    const nextRecords = [...existingRecords];
    const savedRecords: SleepRecord[] = [];
    const conflicts: SleepImportConflict[] = [];
    let created = 0;
    let updated = 0;
    let skipped = 0;

    if (drafts.length === 0) {
      return {
        savedRecords,
        records: nextRecords,
        result: { created, updated, skipped: 1, conflicts },
      };
    }

    const parsedNowMs = Date.parse(nowIso);
    const maxImportDate = formatLogicalDate(
      Number.isFinite(parsedNowMs) ? parsedNowMs : undefined,
      0,
    );

    interface GroupedCsvDay {
      primary: SleepImportRowDraft | null;
      duration: number;
      naps: SleepNapSession[];
    }

    const byDate = new Map<string, GroupedCsvDay>();

    drafts.forEach((rawDraft) => {
      if (
        !rawDraft
        || !isValidCalendarDate(rawDraft.date)
        || rawDraft.date < '2000-01-01'
        || rawDraft.date > maxImportDate
      ) {
        skipped += 1;
        return;
      }
      const duration = resolveSleepClockDurationMinutes(rawDraft.bedTime, rawDraft.wakeTime);
      if (
        !Number.isFinite(duration)
        || rawDraft.bedTime === rawDraft.wakeTime
        || duration <= 0
      ) {
        skipped += 1;
        return;
      }

      const sanitizedDraft: SleepImportRowDraft = {
        ...rawDraft,
        memo: rawDraft.memo?.trim() || undefined,
        quality: sanitizeScaleInt(rawDraft.quality) as SleepQuality | undefined,
        sleepLatencyMinutes: sanitizeSleepLatencyForDuration(rawDraft.sleepLatencyMinutes, duration),
        nightAwakenings: clampNightAwakenings(rawDraft.nightAwakenings),
        wakeEnergy: sanitizeScaleInt(rawDraft.wakeEnergy),
      };

      const existingGroup = byDate.get(sanitizedDraft.date);

      if (isDaytimeNapDraft(sanitizedDraft, duration)) {
        const napSession: SleepNapSession = {
          id: uuidv4(),
          startTime: sanitizedDraft.bedTime,
          endTime: sanitizedDraft.wakeTime,
          duration,
          note: sanitizedDraft.memo,
          source: sanitizedDraft.source,
        };
        if (!existingGroup) {
          byDate.set(sanitizedDraft.date, {
            primary: null,
            duration: 0,
            naps: [napSession],
          });
          return;
        }
        const napKey = buildNapDedupKey(napSession);
        const dupNap = existingGroup.naps.find((item) => buildNapDedupKey(item) === napKey);
        if (dupNap) {
          if (!dupNap.note && napSession.note) {
            dupNap.note = napSession.note;
          }
          skipped += 1;
          return;
        }
        existingGroup.naps.push(napSession);
        return;
      }

      if (!existingGroup) {
        byDate.set(sanitizedDraft.date, {
          primary: sanitizedDraft,
          duration,
          naps: [],
        });
        return;
      }

      if (existingGroup.primary === null) {
        existingGroup.primary = sanitizedDraft;
        existingGroup.duration = duration;
        return;
      }

      skipped += 1;
      if (duration >= existingGroup.duration) {
        existingGroup.primary = {
          ...existingGroup.primary,
          ...sanitizedDraft,
          quality: sanitizedDraft.quality ?? existingGroup.primary.quality,
          memo: sanitizedDraft.memo ?? existingGroup.primary.memo,
          sleepLatencyMinutes: sanitizeSleepLatencyForDuration(
            sanitizedDraft.sleepLatencyMinutes ?? existingGroup.primary.sleepLatencyMinutes,
            duration,
          ),
          nightAwakenings: sanitizedDraft.nightAwakenings ?? existingGroup.primary.nightAwakenings,
          wakeEnergy: sanitizedDraft.wakeEnergy ?? existingGroup.primary.wakeEnergy,
          source: sanitizedDraft.source ?? existingGroup.primary.source,
        };
        existingGroup.duration = duration;
      } else {
        existingGroup.primary = {
          ...sanitizedDraft,
          ...existingGroup.primary,
          quality: existingGroup.primary.quality ?? sanitizedDraft.quality,
          memo: existingGroup.primary.memo ?? sanitizedDraft.memo,
          sleepLatencyMinutes: sanitizeSleepLatencyForDuration(
            existingGroup.primary.sleepLatencyMinutes ?? sanitizedDraft.sleepLatencyMinutes,
            existingGroup.duration,
          ),
          nightAwakenings: existingGroup.primary.nightAwakenings ?? sanitizedDraft.nightAwakenings,
          wakeEnergy: existingGroup.primary.wakeEnergy ?? sanitizedDraft.wakeEnergy,
          source: existingGroup.primary.source ?? sanitizedDraft.source,
        };
      }
    });

    byDate.forEach(({ primary: draft, duration, naps: draftNaps }, dateKey) => {
      if (draft === null && draftNaps.length === 0) {
        return;
      }

      // 锁内仅基于活跃记录匹配，绝不匹配或复活已软删除（deletedAt）记录。
      const activeIndex = findPreferredSleepIndexByDate(nextRecords, dateKey);

      if (activeIndex < 0) {
        const createdRecord: SleepRecord = draft === null
          ? {
              id: uuidv4(),
              date: dateKey,
              bedTime: '',
              wakeTime: '',
              duration: 0,
              quality: 3,
              tags: [],
              naps: draftNaps,
              source: draftNaps[0]?.source ?? 'import-mapped',
              sourceUpdatedAt: nowIso,
              createdAt: nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            }
          : {
              id: uuidv4(),
              date: dateKey,
              bedTime: draft.bedTime,
              wakeTime: draft.wakeTime,
              duration,
              quality: draft.quality ?? 3,
              tags: [],
              memo: draft.memo,
              sleepLatencyMinutes: draft.sleepLatencyMinutes,
              nightAwakenings: draft.nightAwakenings,
              wakeEnergy: draft.wakeEnergy,
              naps: draftNaps,
              source: draft.source ?? 'import-mapped',
              sourceUpdatedAt: nowIso,
              createdAt: nowIso,
              updatedAt: nowIso,
              deletedAt: null,
            };
        nextRecords.push(createdRecord);
        savedRecords.push(createdRecord);
        created += 1;
        return;
      }

      const existing = nextRecords[activeIndex];
      const isManual = (existing.source ?? 'manual') === 'manual';
      if (isManual) {
        const shouldSupplementNightSleep = draft !== null && !hasMainNightSleepRecord(existing);
        const existingDuration = shouldSupplementNightSleep
          ? duration
          : (Number.isFinite(existing.duration) && existing.duration > 0
            ? existing.duration
            : resolveSleepClockDurationMinutes(existing.bedTime, existing.wakeTime));
        const existingLatency = existing.sleepLatencyMinutes;
        const nextLatency = (existingLatency !== undefined && existingLatency !== null)
          ? existingLatency
          : (draft !== null && draft.sleepLatencyMinutes !== undefined
            ? sanitizeSleepLatencyForDuration(draft.sleepLatencyMinutes, existingDuration)
            : existingLatency);
        const existingAwakenings = existing.nightAwakenings;
        const nextAwakenings = (existingAwakenings !== undefined && existingAwakenings !== null)
          ? existingAwakenings
          : (draft !== null && draft.nightAwakenings !== undefined
            ? draft.nightAwakenings
            : existingAwakenings);
        const existingWakeEnergy = existing.wakeEnergy;
        const nextWakeEnergy = (existingWakeEnergy !== undefined && existingWakeEnergy !== null)
          ? existingWakeEnergy
          : (draft !== null && draft.wakeEnergy !== undefined
            ? draft.wakeEnergy
            : existingWakeEnergy);
        const existingMemo = existing.memo;
        const nextMemo = (existingMemo && existingMemo.trim().length > 0)
          ? existingMemo
          : (draft !== null && draft.memo !== undefined ? draft.memo : existingMemo);
        const { naps: nextNaps, changed: napsChanged } = mergeDeduplicatedNaps(
          existing.naps,
          draftNaps,
        );

        const hasFieldChange = shouldSupplementNightSleep
          || nextLatency !== existingLatency
          || nextAwakenings !== existingAwakenings
          || nextWakeEnergy !== existingWakeEnergy
          || nextMemo !== existingMemo
          || napsChanged;

        if (!hasFieldChange) {
          // 已有手动记录无实质字段补齐或变化时，不改写且不虚报冲突。
          skipped += 1;
          return;
        }

        const mergedManual: SleepRecord = {
          ...existing,
          ...(shouldSupplementNightSleep && draft !== null
            ? {
                bedTime: draft.bedTime,
                wakeTime: draft.wakeTime,
                duration,
                quality: draft.quality ?? existing.quality ?? 3,
              }
            : {}),
          sleepLatencyMinutes: nextLatency,
          nightAwakenings: nextAwakenings,
          wakeEnergy: nextWakeEnergy,
          memo: nextMemo,
          naps: nextNaps,
          source: 'manual',
          sourceUpdatedAt: existing.sourceUpdatedAt ?? existing.updatedAt,
          updatedAt: nowIso,
        };
        nextRecords[activeIndex] = mergedManual;
        savedRecords.push(mergedManual);
        conflicts.push({
          date: dateKey,
          existingRecordId: existing.id,
          reason: 'manual-priority-merge',
        });
        updated += 1;
        return;
      }

      if (draft === null) {
        const { naps: mergedNaps, changed: napsChanged } = mergeDeduplicatedNaps(
          existing.naps,
          draftNaps,
        );
        if (!napsChanged) {
          skipped += 1;
          return;
        }
        const updatedNapOnly: SleepRecord = {
          ...existing,
          naps: mergedNaps,
          source: existing.source ?? draftNaps[0]?.source ?? 'import-mapped',
          sourceUpdatedAt: nowIso,
          updatedAt: nowIso,
        };
        nextRecords[activeIndex] = updatedNapOnly;
        savedRecords.push(updatedNapOnly);
        updated += 1;
        return;
      }

      const nextNaps = (existing.naps && existing.naps.length > 0 && draftNaps.length === 0)
        ? existing.naps
        : (draftNaps.length > 0
          ? reuseExistingNapsForReimport(existing.naps, draftNaps)
          : (existing.naps ?? []));
      const nextBedTime = draft.bedTime;
      const nextWakeTime = draft.wakeTime;
      const nextDuration = duration;
      const nextQuality = draft.quality ?? existing.quality;
      const nextMemo = draft.memo ?? existing.memo;
      const nextLatency = draft.sleepLatencyMinutes !== undefined
        ? sanitizeSleepLatencyForDuration(draft.sleepLatencyMinutes, duration)
        : (existing.sleepLatencyMinutes !== undefined && existing.sleepLatencyMinutes >= duration
          ? Math.max(0, duration - 1)
          : existing.sleepLatencyMinutes);
      const nextAwakenings = draft.nightAwakenings !== undefined
        ? draft.nightAwakenings
        : existing.nightAwakenings;
      const nextWakeEnergy = draft.wakeEnergy ?? existing.wakeEnergy;
      const nextSource = draft.source ?? existing.source ?? 'import-mapped';

      const hasSemanticChange =
        nextBedTime !== existing.bedTime
        || nextWakeTime !== existing.wakeTime
        || nextDuration !== existing.duration
        || nextQuality !== existing.quality
        || (nextMemo ?? undefined) !== (existing.memo ?? undefined)
        || (nextLatency ?? undefined) !== (existing.sleepLatencyMinutes ?? undefined)
        || (nextAwakenings ?? undefined) !== (existing.nightAwakenings ?? undefined)
        || (nextWakeEnergy ?? undefined) !== (existing.wakeEnergy ?? undefined)
        || nextSource !== existing.source
        || !areSleepNapsEqual(existing.naps, nextNaps);

      if (!hasSemanticChange) {
        skipped += 1;
        return;
      }

      const updatedRecord: SleepRecord = {
        ...existing,
        bedTime: nextBedTime,
        wakeTime: nextWakeTime,
        duration: nextDuration,
        quality: nextQuality,
        memo: nextMemo,
        sleepLatencyMinutes: nextLatency,
        nightAwakenings: nextAwakenings,
        wakeEnergy: nextWakeEnergy,
        naps: nextNaps,
        source: nextSource,
        sourceUpdatedAt: nowIso,
        updatedAt: nowIso,
      };
      nextRecords[activeIndex] = updatedRecord;
      savedRecords.push(updatedRecord);
      updated += 1;
    });

    if (savedRecords.length > 0) {
      await wellnessRepo.writeSleepRecords(nextRecords);
    }

    return {
      savedRecords,
      records: nextRecords,
      result: {
        created,
        updated,
        skipped,
        conflicts,
      },
    };
  });

  const softDeleteSleepRecord = (
    recordId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteResult<SleepRecord>> => enqueueCollectionOp('sleepRecords', async () => {
    const records = await wellnessRepo.readSleepRecords();
    let changed = false;
    let updatedRecord: SleepRecord | undefined;

    const nextRecords = records.map((record) => {
      if (record.id !== recordId) {
        return record;
      }

      updatedRecord = isSoftDeleted(record.deletedAt)
        ? record
        : {
            ...record,
            updatedAt: nowIso,
            deletedAt: nowIso,
          };
      changed = !isSoftDeleted(record.deletedAt);
      return updatedRecord;
    });

    if (changed) {
      await wellnessRepo.writeSleepRecords(nextRecords);
    }

    return {
      changed,
      record: updatedRecord,
      records: changed ? nextRecords : records,
    };
  });

  const saveDietRecord = (
    record: DietRecord,
    nowIso = new Date().toISOString(),
    options?: { rejectIfDeleted?: boolean },
  ): Promise<SaveDietRecordResult> => enqueueCollectionOp('dietRecords', async () => {
    const records = await wellnessRepo.readDietRecords();
    const existingIndex = resolveExistingDietIndex(records, record);
    const existingRecord = existingIndex >= 0 ? records[existingIndex] : undefined;
    if (options?.rejectIfDeleted && isSoftDeleted(existingRecord?.deletedAt)) {
      throw new Error('该饮食记录已被删除');
    }
    const normalizedRecord = normalizeDietRecord(record, nowIso, existingRecord);
    const created = existingIndex < 0;
    const nextRecords = created
      ? [...records, normalizedRecord]
      : records.map((item, index) => (index === existingIndex ? normalizedRecord : item));

    await wellnessRepo.writeDietRecords(nextRecords);

    return {
      record: normalizedRecord,
      records: nextRecords,
      created,
    };
  });

  const saveDietFavorite = (
    favorite: DietFavorite,
    nowIso = new Date().toISOString(),
    options?: { rejectIfDeleted?: boolean; rejectIfDuplicateName?: boolean },
  ): Promise<SaveDietFavoriteResult> => enqueueCollectionOp('dietFavorites', async () => {
    const favorites = await wellnessRepo.readDietFavorites();
    const byIdIndex = favorites.findIndex((item) => item.id === favorite.id);
    const existingById = byIdIndex >= 0 ? favorites[byIdIndex] : undefined;
    if (options?.rejectIfDeleted && isSoftDeleted(existingById?.deletedAt)) {
      throw new Error('该常吃项已被删除');
    }

    const nameKey = !isSoftDeleted(favorite.deletedAt) ? normalizeFavoriteNameKey(favorite.name) : '';
    const conflictingByNameIndex = nameKey
      ? favorites.findIndex(
        (item) => !isSoftDeleted(item.deletedAt)
          && item.id !== favorite.id
          && normalizeFavoriteNameKey(item.name) === nameKey,
      )
      : -1;

    if (byIdIndex >= 0 && conflictingByNameIndex >= 0) {
      throw new DietFavoriteDuplicateNameError();
    }

    if (byIdIndex < 0 && conflictingByNameIndex >= 0 && options?.rejectIfDuplicateName) {
      throw new DietFavoriteDuplicateNameError();
    }

    const existingIndex = byIdIndex >= 0 ? byIdIndex : conflictingByNameIndex;
    const existingFavorite = existingIndex >= 0 ? favorites[existingIndex] : undefined;
    const normalizedFavorite = normalizeDietFavorite(favorite, nowIso, existingFavorite);
    const created = existingIndex < 0;
    const nextFavorites = sortDietFavorites(
      created
        ? [...favorites, normalizedFavorite]
        : favorites.map((item, index) => (
            index === existingIndex ? normalizedFavorite : item
          )),
    );

    await wellnessRepo.writeDietFavorites(nextFavorites);

    return {
      record: normalizedFavorite,
      records: nextFavorites,
      created,
    };
  });

  const softDeleteDietRecord = (
    recordId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteResult<DietRecord>> => enqueueCollectionOp('dietRecords', async () => {
    const records = await wellnessRepo.readDietRecords();
    let changed = false;
    let updatedRecord: DietRecord | undefined;

    const nextRecords = records.map((record) => {
      if (record.id !== recordId) {
        return record;
      }

      updatedRecord = isSoftDeleted(record.deletedAt)
        ? record
        : {
            ...record,
            updatedAt: nowIso,
            deletedAt: nowIso,
          };
      changed = !isSoftDeleted(record.deletedAt);
      return updatedRecord;
    });

    if (changed) {
      await wellnessRepo.writeDietRecords(nextRecords);
    }

    return {
      changed,
      record: updatedRecord,
      records: changed ? nextRecords : records,
    };
  });

  const softDeleteDietFavorite = (
    favoriteId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteResult<DietFavorite>> => enqueueCollectionOp('dietFavorites', async () => {
    const favorites = await wellnessRepo.readDietFavorites();
    let changed = false;
    let updatedFavorite: DietFavorite | undefined;

    const nextFavorites = favorites.map((favorite) => {
      if (favorite.id !== favoriteId) {
        return favorite;
      }

      updatedFavorite = isSoftDeleted(favorite.deletedAt)
        ? favorite
        : {
            ...favorite,
            updatedAt: nowIso,
            deletedAt: nowIso,
          };
      changed = !isSoftDeleted(favorite.deletedAt);
      return updatedFavorite;
    });

    if (changed) {
      await wellnessRepo.writeDietFavorites(sortDietFavorites(nextFavorites));
    }

    return {
      changed,
      record: updatedFavorite,
      records: changed ? sortDietFavorites(nextFavorites) : favorites,
    };
  });

  const markDietFavoriteUsed = (
    favoriteId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteResult<DietFavorite>> => enqueueCollectionOp('dietFavorites', async () => {
    const favorites = await wellnessRepo.readDietFavorites();
    let changed = false;
    let updatedFavorite: DietFavorite | undefined;

    const nextFavorites = favorites.map((favorite) => {
      if (favorite.id !== favoriteId || isSoftDeleted(favorite.deletedAt)) {
        return favorite;
      }

      updatedFavorite = {
        ...favorite,
        lastUsedAt: nowIso,
        updatedAt: nowIso,
      };
      changed = true;
      return updatedFavorite;
    });

    if (changed) {
      const sortedFavorites = sortDietFavorites(nextFavorites);
      await wellnessRepo.writeDietFavorites(sortedFavorites);
      return {
        changed: true,
        record: updatedFavorite,
        records: sortedFavorites,
      };
    }

    return {
      changed: false,
      record: undefined,
      records: favorites,
    };
  });

  const addWaterIntake = (
    input: { date: string; amount: number; time?: string; intakeId?: string },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<AddWaterIntakeResult> => enqueueCollectionOp('waterRecords', async () => {
    if (typeof input.amount !== 'number' || !Number.isFinite(input.amount) || input.amount <= 0) {
      throw new Error('饮水量必须大于 0');
    }
    const safeDefaultGoal = clampWaterGoal(options?.defaultGoal);
    const safeAmount = normalizeWaterAmount(input.amount, 0);
    const records = await wellnessRepo.readWaterRecords();
    const result = addWaterIntakeToRecords(
      records,
      { ...input, amount: safeAmount },
      { ...options, defaultGoal: safeDefaultGoal },
    );
    await wellnessRepo.writeWaterRecords(result.records);
    return result;
  });

  const setWaterGoal = (
    input: { date: string; goal: number },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<SetWaterGoalResult> => enqueueCollectionOp('waterRecords', async () => {
    if (!Number.isFinite(input.goal) || input.goal <= 0) {
      throw new Error('饮水目标需在 500 ~ 5000 mL 之间');
    }
    const safeGoal = clampWaterGoal(input.goal);
    const safeDefaultGoal = clampWaterGoal(options?.defaultGoal, safeGoal);
    const records = await wellnessRepo.readWaterRecords();
    const result = setWaterGoalOnRecords(
      records,
      { ...input, goal: safeGoal },
      { ...options, defaultGoal: safeDefaultGoal },
    );
    await wellnessRepo.writeWaterRecords(result.records);
    return result;
  });

  const setDailyWaterAmount = (
    date: string,
    targetAmountMl: number,
    options?: SetDailyWaterAmountOptions,
  ): Promise<SetDailyWaterAmountResult> => enqueueCollectionOp('waterRecords', async () => {
    if (!Number.isFinite(targetAmountMl)) {
      throw new Error('饮水量必须为有效数字');
    }
    if (targetAmountMl < 0) {
      throw new Error('饮水量不能为负数');
    }
    const safeDefaultGoal = clampWaterGoal(options?.defaultGoal);
    const safeTarget = normalizeWaterAmount(targetAmountMl, 0);
    const records = await wellnessRepo.readWaterRecords();
    const result = buildSetDailyWaterAmountRecords(
      records,
      {
        date,
        targetAmount: safeTarget,
        time: options?.time,
        intakeId: options?.intakeId,
      },
      {
        defaultGoal: safeDefaultGoal,
        nowIso: options?.nowIso,
      },
    );
    if (result.changed) {
      await wellnessRepo.writeWaterRecords(result.records);
    }
    return result;
  });

  const softDeleteWaterIntake = (
    input: { date: string; intakeId: string },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<SoftDeleteWaterIntakeResult> => enqueueCollectionOp('waterRecords', async () => {
    const safeDefaultGoal = clampWaterGoal(options?.defaultGoal);
    const records = await wellnessRepo.readWaterRecords();
    const result = softDeleteWaterIntakeFromRecords(
      records,
      input,
      { ...options, defaultGoal: safeDefaultGoal },
    );
    if (result.changed) {
      await wellnessRepo.writeWaterRecords(result.records);
    }

    return result;
  });

  const restoreWaterIntake = (
    input: { date: string; intake: WaterIntake },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<SoftDeleteWaterIntakeResult> => enqueueCollectionOp('waterRecords', async () => {
    const safeDefaultGoal = clampWaterGoal(options?.defaultGoal);
    const safeIntake: WaterIntake = {
      ...input.intake,
      amount: normalizeWaterAmount(input.intake.amount, 0),
    };
    const records = await wellnessRepo.readWaterRecords();
    const result = restoreWaterIntakeToRecords(
      records,
      { ...input, intake: safeIntake },
      { ...options, defaultGoal: safeDefaultGoal },
    );
    if (result.changed) {
      await wellnessRepo.writeWaterRecords(result.records);
    }

    return result;
  });

  return {
    saveSleepRecord,
    saveSleepRecordsBatch,
    importSleepCsvBatch,
    softDeleteSleepRecord,
    saveDietRecord,
    saveDietFavorite,
    softDeleteDietFavorite,
    markDietFavoriteUsed,
    softDeleteDietRecord,
    addWaterIntake,
    setWaterGoal,
    setDailyWaterAmount,
    softDeleteWaterIntake,
    restoreWaterIntake,
  };
};

const defaultWellnessCommands = createWellnessCommands();

export const saveSleepRecord = defaultWellnessCommands.saveSleepRecord;
export const saveSleepRecordsBatch = defaultWellnessCommands.saveSleepRecordsBatch;
export const importSleepCsvBatch = defaultWellnessCommands.importSleepCsvBatch;
export const softDeleteSleepRecord = defaultWellnessCommands.softDeleteSleepRecord;
export const saveDietRecord = defaultWellnessCommands.saveDietRecord;
export const saveDietFavorite = defaultWellnessCommands.saveDietFavorite;
export const softDeleteDietFavorite = defaultWellnessCommands.softDeleteDietFavorite;
export const markDietFavoriteUsed = defaultWellnessCommands.markDietFavoriteUsed;
export const softDeleteDietRecord = defaultWellnessCommands.softDeleteDietRecord;
export const addWaterIntake = defaultWellnessCommands.addWaterIntake;
export const setWaterGoal = defaultWellnessCommands.setWaterGoal;
export const setDailyWaterAmount = defaultWellnessCommands.setDailyWaterAmount;
export const softDeleteWaterIntake = defaultWellnessCommands.softDeleteWaterIntake;
export const restoreWaterIntake = defaultWellnessCommands.restoreWaterIntake;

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
  SleepImportRowDraft,
  SleepRecord,
  WaterIntake,
} from '../types';
import { isDBGenerationConflictError } from '../services/db';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { readCollectionGeneration } from '../repositories/appRepository';
import {
  wellnessRepository,
  type WellnessRepository,
} from '../repositories/wellnessRepository';
import { enqueueCollectionOp } from '../utils/commandQueue';
import {
  applySleepImportBatch,
  MAX_SLEEP_NAPS_PER_DAY,
  MAX_SLEEP_NIGHT_AWAKENINGS,
  sanitizeNightAwakenings,
  sanitizeScaleValue,
} from '../services/sleepImport';
import { compareSleepRecordPriority } from '../services/wellnessTrends';
import { isSoftDeleted } from '../utils/syncFilters';
import {
  sanitizeScale1To5Int,
  sanitizeSleepDurationMinutes,
  sanitizeSleepLatencyForDuration,
  sanitizeSleepMemo,
} from '../shared/sleepSanitize';
import {
  normalizeDietCalories,
  normalizeDietCost,
} from '../shared/expandedSyncNormalization';

export {
  DEFAULT_WATER_GOAL_ML,
  MAX_SLEEP_NIGHT_AWAKENINGS,
  MAX_WATER_GOAL_ML,
  MIN_WATER_GOAL_ML,
};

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
    options?: { dayStartHour?: number },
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

const normalizeSleepRecord = (
  record: SleepRecord,
  nowIso: string,
  existing?: SleepRecord,
): SleepRecord => {
  const rawAwakenings = 'nightAwakenings' in record
    ? record.nightAwakenings
    : existing?.nightAwakenings;
  const rawDuration = 'duration' in record ? record.duration : existing?.duration;
  const duration = sanitizeSleepDurationMinutes(rawDuration);
  const rawLatency = 'sleepLatencyMinutes' in record
    ? record.sleepLatencyMinutes
    : existing?.sleepLatencyMinutes;
  const rawQuality = 'quality' in record ? record.quality : existing?.quality;
  const rawWakeEnergy = 'wakeEnergy' in record ? record.wakeEnergy : existing?.wakeEnergy;
  const rawMemo = 'memo' in record ? record.memo : existing?.memo;
  const normalized: SleepRecord = {
    ...(existing ?? {}),
    ...record,
    id: existing?.id ?? record.id,
    duration,
    quality: sanitizeScale1To5Int(rawQuality) ?? sanitizeScale1To5Int(existing?.quality) ?? 3,
    tags: record.tags ?? existing?.tags ?? [],
    memo: sanitizeSleepMemo(rawMemo),
    naps: record.naps ?? existing?.naps ?? [],
    source: record.source ?? existing?.source ?? 'manual',
    sourceUpdatedAt: record.sourceUpdatedAt ?? existing?.sourceUpdatedAt ?? nowIso,
    sleepLatencyMinutes: sanitizeSleepLatencyForDuration(rawLatency, duration),
    nightAwakenings: rawAwakenings === undefined
      ? undefined
      : sanitizeNightAwakenings(rawAwakenings),
    wakeEnergy: sanitizeScale1To5Int(rawWakeEnergy),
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

  const healthScore = sanitizeScaleValue(normalized.healthScore);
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

export const sortDietFavorites = (favorites: DietFavorite[]): DietFavorite[] =>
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

  const runGuardedWellnessOp = async <K extends 'sleepRecords' | 'dietRecords' | 'dietFavorites' | 'waterRecords', T>(
    key: K,
    op: (write: (records: NonNullable<import('../types').DBData[K]>) => Promise<unknown>) => Promise<T>,
  ): Promise<T> => {
    const canGuardGen = !deps.wellnessRepo;
    for (let attempt = 0; attempt < (canGuardGen ? 3 : 1); attempt += 1) {
      // G2-C-01: 第 0 次读取也必须失效旧快照缓存，避免绕过乐观锁版本号检查。
      if (canGuardGen) invalidateRawDbSnapshot();
      const expectedGen = canGuardGen ? await readCollectionGeneration(key) : undefined;
      const opts = expectedGen !== undefined ? { expectedGeneration: expectedGen, conflictMode: 'reject' as const } : undefined;
      const write = (records: NonNullable<import('../types').DBData[K]>) => {
        if (key === 'sleepRecords') {
          return opts !== undefined
            ? wellnessRepo.writeSleepRecords(records as SleepRecord[], opts)
            : wellnessRepo.writeSleepRecords(records as SleepRecord[]);
        }
        if (key === 'dietRecords') {
          return opts !== undefined
            ? wellnessRepo.writeDietRecords(records as DietRecord[], opts)
            : wellnessRepo.writeDietRecords(records as DietRecord[]);
        }
        if (key === 'dietFavorites') {
          return opts !== undefined
            ? wellnessRepo.writeDietFavorites(records as DietFavorite[], opts)
            : wellnessRepo.writeDietFavorites(records as DietFavorite[]);
        }
        return opts !== undefined
          ? wellnessRepo.writeWaterRecords(records as DailyWater[], opts)
          : wellnessRepo.writeWaterRecords(records as DailyWater[]);
      };
      try {
        return await op(write);
      } catch (error) {
        if (canGuardGen && isDBGenerationConflictError(error) && attempt + 1 < 3) {
          continue;
        }
        throw error;
      }
    }
    throw new Error(`更新 ${key} 冲突次数过多，请重试`);
  };

  const saveSleepRecord = (
    record: SleepRecord,
    nowIso = new Date().toISOString(),
    options?: { rejectIfDeleted?: boolean },
  ): Promise<SaveSleepRecordResult> => enqueueCollectionOp('sleepRecords', () =>
    runGuardedWellnessOp('sleepRecords', async (write) => {
      const records = await wellnessRepo.readSleepRecords();
      const existingIndex = resolveExistingSleepIndex(records, record);
      const existingRecord = existingIndex >= 0 ? records[existingIndex] : undefined;
      if (options?.rejectIfDeleted && isSoftDeleted(existingRecord?.deletedAt)) {
        throw new Error('该睡眠记录已被删除');
      }
      const normalizedRecord = normalizeSleepRecord(record, nowIso, existingRecord);
      const created = existingIndex < 0;
      const isActiveSave = !isSoftDeleted(normalizedRecord.deletedAt) && Boolean(normalizedRecord.date);
      const mapped = created
        ? [...records, normalizedRecord]
        : records.map((item, index) => (index === existingIndex ? normalizedRecord : item));
      const nextRecords = isActiveSave
        ? mapped.map((item) => (
            item.id !== normalizedRecord.id
            && item.date === normalizedRecord.date
            && !isSoftDeleted(item.deletedAt)
              ? {
                  ...item,
                  updatedAt: nowIso,
                  deletedAt: nowIso,
                }
              : item
          ))
        : mapped;

      await write(nextRecords);

      return {
        record: normalizedRecord,
        records: nextRecords,
        created,
      };
    }));

  const saveSleepRecordsBatch = (
    recordsToSave: SleepRecord[],
    nowIso = new Date().toISOString(),
  ): Promise<SaveSleepRecordsBatchResult> => enqueueCollectionOp('sleepRecords', () =>
    runGuardedWellnessOp('sleepRecords', async (write) => {
      const existingRecords = await wellnessRepo.readSleepRecords();
      if (recordsToSave.length === 0) {
        return {
          savedRecords: [],
          records: existingRecords,
        };
      }

      const nextRecords = [...existingRecords];
      const originallyDeletedIds = new Set(
        existingRecords
          .filter((item) => isSoftDeleted(item.deletedAt))
          .map((item) => item.id),
      );
      const savedRecords: SleepRecord[] = [];
      let mutated = false;

      recordsToSave.forEach((record) => {
        const byIdIndex = nextRecords.findIndex((item) => item.id === record.id);
        if (byIdIndex >= 0 && originallyDeletedIds.has(record.id) && !isSoftDeleted(record.deletedAt)) {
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

      // 与 saveSleepRecord 保持一致：写入活跃记录后退役同日其余活跃影子副本，防止后续删除/读取时复活旧副本。
      if (mutated && savedRecords.length > 0) {
        const winnerByDate = new Map<string, string>();
        savedRecords.forEach((saved) => {
          if (!isSoftDeleted(saved.deletedAt) && saved.date) {
            winnerByDate.set(saved.date, saved.id);
          }
        });
        if (winnerByDate.size > 0) {
          for (let idx = 0; idx < nextRecords.length; idx += 1) {
            const candidate = nextRecords[idx];
            const winnerId = candidate.date ? winnerByDate.get(candidate.date) : undefined;
            if (
              winnerId
              && candidate.id !== winnerId
              && !isSoftDeleted(candidate.deletedAt)
            ) {
              nextRecords[idx] = {
                ...candidate,
                updatedAt: nowIso,
                deletedAt: nowIso,
              };
            }
          }
        }
      }

      if (mutated) {
        await write(nextRecords);
      }

      return {
        savedRecords,
        records: nextRecords,
      };
    }));

  const importSleepCsvBatch = (
    drafts: SleepImportRowDraft[],
    nowIso = new Date().toISOString(),
    options?: { dayStartHour?: number },
  ): Promise<ImportSleepCsvBatchResult> => enqueueCollectionOp('sleepRecords', () =>
    runGuardedWellnessOp('sleepRecords', async (write) => {
      const existingRecords = await wellnessRepo.readSleepRecords();
      const originalById = new Map<string, SleepRecord>();
      // G2-S-03: 切换厂商写回 next.source 前，先为旧无 source 午睡回填所属记录原 source。
      const preparedRecords = existingRecords.map((record) => {
        originalById.set(record.id, record);
        const naps = Array.isArray(record.naps) ? record.naps : [];
        if (naps.length === 0 || naps.every((nap) => Boolean(nap.source))) {
          return record;
        }
        const fallbackSource = record.source ?? 'manual';
        return {
          ...record,
          naps: naps.map((nap) => (nap.source ? nap : { ...nap, source: fallbackSource })),
        };
      });
      const { savedRecords, nextRecords, result } = applySleepImportBatch(
        preparedRecords,
        drafts,
        nowIso,
        options,
      );

      let finalRecords = nextRecords;
      let finalSavedRecords = savedRecords;
      if (savedRecords.length > 0) {
        const savedIdSet = new Set(savedRecords.map((saved) => saved.id));
        const winnerByDate = new Map<string, string>();
        savedRecords.forEach((saved) => {
          if (!isSoftDeleted(saved.deletedAt) && saved.date) {
            winnerByDate.set(saved.date, saved.id);
          }
        });
        const retiredNapsByDate = new Map<string, NonNullable<SleepRecord['naps']>>();
        if (winnerByDate.size > 0) {
          finalRecords = nextRecords.map((candidate) => {
            const winnerId = candidate.date ? winnerByDate.get(candidate.date) : undefined;
            if (
              winnerId
              && candidate.id !== winnerId
              && !isSoftDeleted(candidate.deletedAt)
            ) {
              const candidateNaps = Array.isArray(candidate.naps) ? candidate.naps : [];
              if (candidateNaps.length > 0 && candidate.date) {
                const bucket = retiredNapsByDate.get(candidate.date) ?? [];
                const fallbackSource = candidate.source ?? 'manual';
                candidateNaps.forEach((nap) => {
                  bucket.push(nap.source ? nap : { ...nap, source: fallbackSource });
                });
                retiredNapsByDate.set(candidate.date, bucket);
              }
              return {
                ...candidate,
                updatedAt: nowIso,
                deletedAt: nowIso,
              };
            }
            if (!savedIdSet.has(candidate.id)) {
              return originalById.get(candidate.id) ?? candidate;
            }
            return candidate;
          });

          if (retiredNapsByDate.size > 0) {
            const updatedWinnerById = new Map<string, SleepRecord>();
            finalRecords = finalRecords.map((candidate) => {
              if (!candidate.date) return candidate;
              const winnerId = winnerByDate.get(candidate.date);
              if (!winnerId || candidate.id !== winnerId) return candidate;
              const retiredNaps = retiredNapsByDate.get(candidate.date);
              if (!retiredNaps || retiredNaps.length === 0) return candidate;
              const existingNaps = Array.isArray(candidate.naps) ? candidate.naps : [];
              const seenKeys = new Set(
                existingNaps.map((nap) => `${nap.startTime}|${nap.endTime}|${nap.duration}`),
              );
              const mergedNaps = [...existingNaps];
              for (const nap of retiredNaps) {
                const key = `${nap.startTime}|${nap.endTime}|${nap.duration}`;
                if (seenKeys.has(key)) continue;
                seenKeys.add(key);
                mergedNaps.push(nap);
                if (mergedNaps.length >= MAX_SLEEP_NAPS_PER_DAY) break;
              }
              if (mergedNaps.length === existingNaps.length) return candidate;
              const mergedWinner: SleepRecord = { ...candidate, naps: mergedNaps };
              updatedWinnerById.set(mergedWinner.id, mergedWinner);
              return mergedWinner;
            });
            if (updatedWinnerById.size > 0) {
              finalSavedRecords = savedRecords.map(
                (saved) => updatedWinnerById.get(saved.id) ?? saved,
              );
            }
          }
        } else {
          finalRecords = nextRecords.map((candidate) => (
            savedIdSet.has(candidate.id) ? candidate : (originalById.get(candidate.id) ?? candidate)
          ));
        }
        await write(finalRecords);
      } else {
        finalRecords = existingRecords;
      }

      return {
        savedRecords: finalSavedRecords,
        records: finalRecords,
        result,
      };
    }));

  const softDeleteSleepRecord = (
    recordId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteResult<SleepRecord>> => enqueueCollectionOp('sleepRecords', () =>
    runGuardedWellnessOp('sleepRecords', async (write) => {
      const records = await wellnessRepo.readSleepRecords();
      const target = records.find((record) => record.id === recordId);
      if (!target || isSoftDeleted(target.deletedAt)) {
        return {
          changed: false,
          record: target,
          records,
        };
      }

      const targetDate = target.date;
      let changed = false;
      let updatedRecord: SleepRecord | undefined;

      const nextRecords = records.map((record) => {
        const isTarget = record.id === recordId;
        const isShadowDuplicate = Boolean(targetDate) && record.date === targetDate && !isSoftDeleted(record.deletedAt);
        if (!isTarget && !isShadowDuplicate) {
          return record;
        }

        const nextRecord = isSoftDeleted(record.deletedAt)
          ? record
          : {
              ...record,
              updatedAt: nowIso,
              deletedAt: nowIso,
            };
        if (!isSoftDeleted(record.deletedAt)) {
          changed = true;
        }
        if (isTarget) {
          updatedRecord = nextRecord;
        }
        return nextRecord;
      });

      if (changed) {
        await write(nextRecords);
      }

      return {
        changed,
        record: updatedRecord,
        records: changed ? nextRecords : records,
      };
    }));

  const saveDietRecord = (
    record: DietRecord,
    nowIso = new Date().toISOString(),
    options?: { rejectIfDeleted?: boolean },
  ): Promise<SaveDietRecordResult> => enqueueCollectionOp('dietRecords', () =>
    runGuardedWellnessOp('dietRecords', async (write) => {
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

      await write(nextRecords);

      return {
        record: normalizedRecord,
        records: nextRecords,
        created,
      };
    }));

  const saveDietFavorite = (
    favorite: DietFavorite,
    nowIso = new Date().toISOString(),
    options?: { rejectIfDeleted?: boolean; rejectIfDuplicateName?: boolean },
  ): Promise<SaveDietFavoriteResult> => enqueueCollectionOp('dietFavorites', () =>
    runGuardedWellnessOp('dietFavorites', async (write) => {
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

      await write(nextFavorites);

      return {
        record: normalizedFavorite,
        records: nextFavorites,
        created,
      };
    }));

  const softDeleteDietRecord = (
    recordId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteResult<DietRecord>> => enqueueCollectionOp('dietRecords', () =>
    runGuardedWellnessOp('dietRecords', async (write) => {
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
        await write(nextRecords);
      }

      return {
        changed,
        record: updatedRecord,
        records: changed ? nextRecords : records,
      };
    }));

  const softDeleteDietFavorite = (
    favoriteId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteResult<DietFavorite>> => enqueueCollectionOp('dietFavorites', () =>
    runGuardedWellnessOp('dietFavorites', async (write) => {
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
        await write(sortDietFavorites(nextFavorites));
      }

      return {
        changed,
        record: updatedFavorite,
        records: changed ? sortDietFavorites(nextFavorites) : favorites,
      };
    }));

  const markDietFavoriteUsed = (
    favoriteId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteResult<DietFavorite>> => enqueueCollectionOp('dietFavorites', () =>
    runGuardedWellnessOp('dietFavorites', async (write) => {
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
        await write(sortedFavorites);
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
    }));

  const addWaterIntake = (
    input: { date: string; amount: number; time?: string; intakeId?: string },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<AddWaterIntakeResult> => enqueueCollectionOp('waterRecords', () =>
    runGuardedWellnessOp('waterRecords', async (write) => {
      if (typeof input.amount !== 'number' || !Number.isFinite(input.amount) || input.amount <= 0) {
        throw new Error('饮水量必须大于 0');
      }
      const safeDefaultGoal = clampWaterGoal(options?.defaultGoal);
      const safeAmount = normalizeWaterAmount(input.amount, 0);
      if (safeAmount <= 0) {
        throw new Error('饮水量必须大于 0');
      }
      const records = await wellnessRepo.readWaterRecords();
      const result = addWaterIntakeToRecords(
        records,
        { ...input, amount: safeAmount },
        { ...options, defaultGoal: safeDefaultGoal },
      );
      await write(result.records);
      return result;
    }));

  const setWaterGoal = (
    input: { date: string; goal: number },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<SetWaterGoalResult> => enqueueCollectionOp('waterRecords', () =>
    runGuardedWellnessOp('waterRecords', async (write) => {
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
      await write(result.records);
      return result;
    }));

  const setDailyWaterAmount = (
    date: string,
    targetAmountMl: number,
    options?: SetDailyWaterAmountOptions,
  ): Promise<SetDailyWaterAmountResult> => enqueueCollectionOp('waterRecords', () =>
    runGuardedWellnessOp('waterRecords', async (write) => {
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
        await write(result.records);
      }
      return result;
    }));

  const softDeleteWaterIntake = (
    input: { date: string; intakeId: string },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<SoftDeleteWaterIntakeResult> => enqueueCollectionOp('waterRecords', () =>
    runGuardedWellnessOp('waterRecords', async (write) => {
      const safeDefaultGoal = clampWaterGoal(options?.defaultGoal);
      const records = await wellnessRepo.readWaterRecords();
      const result = softDeleteWaterIntakeFromRecords(
        records,
        input,
        { ...options, defaultGoal: safeDefaultGoal },
      );
      if (result.changed) {
        await write(result.records);
      }

      return result;
    }));

  const restoreWaterIntake = (
    input: { date: string; intake: WaterIntake },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<SoftDeleteWaterIntakeResult> => enqueueCollectionOp('waterRecords', () =>
    runGuardedWellnessOp('waterRecords', async (write) => {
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
        await write(result.records);
      }

      return result;
    }));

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

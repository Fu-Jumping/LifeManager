import {
  addWaterIntakeToRecords,
  restoreWaterIntakeToRecords,
  softDeleteWaterIntakeFromRecords,
  setWaterGoalOnRecords,
} from './waterModel';
import type { DailyWater, DietRecord, SleepRecord, WaterIntake } from '../types';
import {
  wellnessRepository,
  type WellnessRepository,
} from '../repositories/wellnessRepository';
import type { DietFavorite } from '../types';
import { enqueueCollectionOp } from '../utils/commandQueue';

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
  softDeleteWaterIntake: (
    input: { date: string; intakeId: string },
    options?: { defaultGoal?: number; nowIso?: string },
  ) => Promise<SoftDeleteWaterIntakeResult>;
  restoreWaterIntake: (
    input: { date: string; intake: WaterIntake },
    options?: { defaultGoal?: number; nowIso?: string },
  ) => Promise<SoftDeleteWaterIntakeResult>;
}

const resolveExistingSleepIndex = (records: SleepRecord[], draft: SleepRecord): number => {
  const byId = records.findIndex((record) => record.id === draft.id);
  if (byId >= 0) {
    return byId;
  }

  return records.findIndex((record) => record.date === draft.date && !record.deletedAt);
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
    nightAwakenings: 'nightAwakenings' in record
      ? (record.nightAwakenings ?? undefined)
      : existing?.nightAwakenings,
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
    if (options?.rejectIfDeleted && existingRecord?.deletedAt) {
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

    recordsToSave.forEach((record) => {
      const existingIndex = resolveExistingSleepIndex(nextRecords, record);
      const existingRecord = existingIndex >= 0 ? nextRecords[existingIndex] : undefined;
      const normalizedRecord = normalizeSleepRecord(record, nowIso, existingRecord);
      savedRecords.push(normalizedRecord);

      if (existingIndex >= 0) {
        nextRecords[existingIndex] = normalizedRecord;
      } else {
        nextRecords.push(normalizedRecord);
      }
    });

    await wellnessRepo.writeSleepRecords(nextRecords);

    return {
      savedRecords,
      records: nextRecords,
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

      updatedRecord = record.deletedAt
        ? record
        : {
            ...record,
            updatedAt: nowIso,
            deletedAt: nowIso,
          };
      changed = !record.deletedAt;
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
    if (options?.rejectIfDeleted && existingRecord?.deletedAt) {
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
    if (options?.rejectIfDeleted && existingById?.deletedAt) {
      throw new Error('该常吃项已被删除');
    }

    const nameKey = !favorite.deletedAt ? normalizeFavoriteNameKey(favorite.name) : '';
    const conflictingByNameIndex = nameKey
      ? favorites.findIndex(
        (item) => !item.deletedAt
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

      updatedRecord = record.deletedAt
        ? record
        : {
            ...record,
            updatedAt: nowIso,
            deletedAt: nowIso,
          };
      changed = !record.deletedAt;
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

      updatedFavorite = favorite.deletedAt
        ? favorite
        : {
            ...favorite,
            updatedAt: nowIso,
            deletedAt: nowIso,
          };
      changed = !favorite.deletedAt;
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
      if (favorite.id !== favoriteId || favorite.deletedAt) {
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
    const records = await wellnessRepo.readWaterRecords();
    const result = addWaterIntakeToRecords(records, input, options);
    await wellnessRepo.writeWaterRecords(result.records);
    return result;
  });

  const setWaterGoal = (
    input: { date: string; goal: number },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<SetWaterGoalResult> => enqueueCollectionOp('waterRecords', async () => {
    const records = await wellnessRepo.readWaterRecords();
    const result = setWaterGoalOnRecords(records, input, options);
    await wellnessRepo.writeWaterRecords(result.records);
    return result;
  });

  const softDeleteWaterIntake = (
    input: { date: string; intakeId: string },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<SoftDeleteWaterIntakeResult> => enqueueCollectionOp('waterRecords', async () => {
    const records = await wellnessRepo.readWaterRecords();
    const result = softDeleteWaterIntakeFromRecords(records, input, options);
    if (result.changed) {
      await wellnessRepo.writeWaterRecords(result.records);
    }

    return result;
  });

  const restoreWaterIntake = (
    input: { date: string; intake: WaterIntake },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<SoftDeleteWaterIntakeResult> => enqueueCollectionOp('waterRecords', async () => {
    const records = await wellnessRepo.readWaterRecords();
    const result = restoreWaterIntakeToRecords(records, input, options);
    if (result.changed) {
      await wellnessRepo.writeWaterRecords(result.records);
    }

    return result;
  });

  return {
    saveSleepRecord,
    saveSleepRecordsBatch,
    softDeleteSleepRecord,
    saveDietRecord,
    saveDietFavorite,
    softDeleteDietFavorite,
    markDietFavoriteUsed,
    softDeleteDietRecord,
    addWaterIntake,
    setWaterGoal,
    softDeleteWaterIntake,
    restoreWaterIntake,
  };
};

const defaultWellnessCommands = createWellnessCommands();

export const saveSleepRecord = defaultWellnessCommands.saveSleepRecord;
export const saveSleepRecordsBatch = defaultWellnessCommands.saveSleepRecordsBatch;
export const softDeleteSleepRecord = defaultWellnessCommands.softDeleteSleepRecord;
export const saveDietRecord = defaultWellnessCommands.saveDietRecord;
export const saveDietFavorite = defaultWellnessCommands.saveDietFavorite;
export const softDeleteDietFavorite = defaultWellnessCommands.softDeleteDietFavorite;
export const markDietFavoriteUsed = defaultWellnessCommands.markDietFavoriteUsed;
export const softDeleteDietRecord = defaultWellnessCommands.softDeleteDietRecord;
export const addWaterIntake = defaultWellnessCommands.addWaterIntake;
export const setWaterGoal = defaultWellnessCommands.setWaterGoal;
export const softDeleteWaterIntake = defaultWellnessCommands.softDeleteWaterIntake;
export const restoreWaterIntake = defaultWellnessCommands.restoreWaterIntake;

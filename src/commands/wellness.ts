import {
  addWaterIntakeToRecords,
  softDeleteWaterIntakeFromRecords,
  setWaterGoalOnRecords,
} from './waterModel';
import type { DailyWater, DietRecord, SleepRecord, WaterIntake } from '../types';
import {
  wellnessRepository,
  type WellnessRepository,
} from '../repositories/wellnessRepository';

export interface SaveSleepRecordResult {
  record: SleepRecord;
  records: SleepRecord[];
  created: boolean;
}

export interface SaveDietRecordResult {
  record: DietRecord;
  records: DietRecord[];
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
  ) => Promise<SaveSleepRecordResult>;
  softDeleteSleepRecord: (
    recordId: string,
    nowIso?: string,
  ) => Promise<SoftDeleteResult<SleepRecord>>;
  saveDietRecord: (
    record: DietRecord,
    nowIso?: string,
  ) => Promise<SaveDietRecordResult>;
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
}

const resolveExistingSleepIndex = (records: SleepRecord[], draft: SleepRecord): number => {
  const byId = records.findIndex((record) => record.id === draft.id);
  if (byId >= 0) {
    return byId;
  }

  return records.findIndex((record) => record.date === draft.date && !record.deletedAt);
};

const resolveExistingDietIndex = (records: DietRecord[], draft: DietRecord): number => {
  const byId = records.findIndex((record) => record.id === draft.id);
  if (byId >= 0) {
    return byId;
  }

  return records.findIndex((record) => record.date === draft.date && record.time === draft.time && !record.deletedAt);
};

const normalizeSleepRecord = (
  record: SleepRecord,
  nowIso: string,
  existing?: SleepRecord,
): SleepRecord => {
  const normalized: SleepRecord = {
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

export const createWellnessCommands = (
  deps: { wellnessRepo?: WellnessRepository } = {},
): WellnessCommands => {
  const wellnessRepo = deps.wellnessRepo ?? wellnessRepository;

  const saveSleepRecord = async (
    record: SleepRecord,
    nowIso = new Date().toISOString(),
  ): Promise<SaveSleepRecordResult> => {
    const records = await wellnessRepo.readSleepRecords();
    const existingIndex = resolveExistingSleepIndex(records, record);
    const existingRecord = existingIndex >= 0 ? records[existingIndex] : undefined;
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
  };

  const softDeleteSleepRecord = async (
    recordId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteResult<SleepRecord>> => {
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
  };

  const saveDietRecord = async (
    record: DietRecord,
    nowIso = new Date().toISOString(),
  ): Promise<SaveDietRecordResult> => {
    const records = await wellnessRepo.readDietRecords();
    const existingIndex = resolveExistingDietIndex(records, record);
    const existingRecord = existingIndex >= 0 ? records[existingIndex] : undefined;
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
  };

  const softDeleteDietRecord = async (
    recordId: string,
    nowIso = new Date().toISOString(),
  ): Promise<SoftDeleteResult<DietRecord>> => {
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
  };

  const addWaterIntake = async (
    input: { date: string; amount: number; time?: string; intakeId?: string },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<AddWaterIntakeResult> => {
    const records = await wellnessRepo.readWaterRecords();
    const result = addWaterIntakeToRecords(records, input, options);
    await wellnessRepo.writeWaterRecords(result.records);
    return result;
  };

  const setWaterGoal = async (
    input: { date: string; goal: number },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<SetWaterGoalResult> => {
    const records = await wellnessRepo.readWaterRecords();
    const result = setWaterGoalOnRecords(records, input, options);
    await wellnessRepo.writeWaterRecords(result.records);
    return result;
  };

  const softDeleteWaterIntake = async (
    input: { date: string; intakeId: string },
    options?: { defaultGoal?: number; nowIso?: string },
  ): Promise<SoftDeleteWaterIntakeResult> => {
    const records = await wellnessRepo.readWaterRecords();
    const result = softDeleteWaterIntakeFromRecords(records, input, options);
    if (result.changed) {
      await wellnessRepo.writeWaterRecords(result.records);
    }

    return result;
  };

  return {
    saveSleepRecord,
    softDeleteSleepRecord,
    saveDietRecord,
    softDeleteDietRecord,
    addWaterIntake,
    setWaterGoal,
    softDeleteWaterIntake,
  };
};

const defaultWellnessCommands = createWellnessCommands();

export const saveSleepRecord = defaultWellnessCommands.saveSleepRecord;
export const softDeleteSleepRecord = defaultWellnessCommands.softDeleteSleepRecord;
export const saveDietRecord = defaultWellnessCommands.saveDietRecord;
export const softDeleteDietRecord = defaultWellnessCommands.softDeleteDietRecord;
export const addWaterIntake = defaultWellnessCommands.addWaterIntake;
export const setWaterGoal = defaultWellnessCommands.setWaterGoal;
export const softDeleteWaterIntake = defaultWellnessCommands.softDeleteWaterIntake;

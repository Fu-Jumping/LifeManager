import type { DailyWater, DietFavorite, DietRecord, SleepRecord } from '../types';
import { appRepository, type AppRepository } from './appRepository';

import type { DBUpdateOptions } from '../types/electronApi';

export interface WellnessRepository {
  readSleepRecords: () => Promise<SleepRecord[]>;
  writeSleepRecords: (records: SleepRecord[], options?: DBUpdateOptions) => Promise<SleepRecord[]>;
  readDietRecords: () => Promise<DietRecord[]>;
  writeDietRecords: (records: DietRecord[], options?: DBUpdateOptions) => Promise<DietRecord[]>;
  readDietFavorites: () => Promise<DietFavorite[]>;
  writeDietFavorites: (records: DietFavorite[], options?: DBUpdateOptions) => Promise<DietFavorite[]>;
  readWaterRecords: () => Promise<DailyWater[]>;
  writeWaterRecords: (records: DailyWater[], options?: DBUpdateOptions) => Promise<DailyWater[]>;
}

export const createWellnessRepository = (
  deps: { appRepo?: AppRepository } = {},
): WellnessRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readSleepRecords: async () => appRepo.readCollection('sleepRecords'),
    writeSleepRecords: async (records, options) => {
      await (options !== undefined
        ? appRepo.writeCollection('sleepRecords', records, options)
        : appRepo.writeCollection('sleepRecords', records));
      return records;
    },
    readDietRecords: async () => appRepo.readCollection('dietRecords'),
    writeDietRecords: async (records, options) => {
      await (options !== undefined
        ? appRepo.writeCollection('dietRecords', records, options)
        : appRepo.writeCollection('dietRecords', records));
      return records;
    },
    readDietFavorites: async () => (await appRepo.readCollection('dietFavorites')) ?? [],
    writeDietFavorites: async (records, options) => {
      await (options !== undefined
        ? appRepo.writeCollection('dietFavorites', records, options)
        : appRepo.writeCollection('dietFavorites', records));
      return records;
    },
    readWaterRecords: async () => appRepo.readCollection('waterRecords'),
    writeWaterRecords: async (records, options) => {
      await (options !== undefined
        ? appRepo.writeCollection('waterRecords', records, options)
        : appRepo.writeCollection('waterRecords', records));
      return records;
    },
  };
};

export const wellnessRepository = createWellnessRepository();

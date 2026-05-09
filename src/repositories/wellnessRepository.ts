import type { DailyWater, DietFavorite, DietRecord, SleepRecord } from '../types';
import { appRepository, type AppRepository } from './appRepository';

export interface WellnessRepository {
  readSleepRecords: () => Promise<SleepRecord[]>;
  writeSleepRecords: (records: SleepRecord[]) => Promise<SleepRecord[]>;
  readDietRecords: () => Promise<DietRecord[]>;
  writeDietRecords: (records: DietRecord[]) => Promise<DietRecord[]>;
  readDietFavorites: () => Promise<DietFavorite[]>;
  writeDietFavorites: (records: DietFavorite[]) => Promise<DietFavorite[]>;
  readWaterRecords: () => Promise<DailyWater[]>;
  writeWaterRecords: (records: DailyWater[]) => Promise<DailyWater[]>;
}

export const createWellnessRepository = (
  deps: { appRepo?: AppRepository } = {},
): WellnessRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readSleepRecords: async () => appRepo.readCollection('sleepRecords'),
    writeSleepRecords: async (records) => {
      await appRepo.writeCollection('sleepRecords', records);
      return records;
    },
    readDietRecords: async () => appRepo.readCollection('dietRecords'),
    writeDietRecords: async (records) => {
      await appRepo.writeCollection('dietRecords', records);
      return records;
    },
    readDietFavorites: async () => (await appRepo.readCollection('dietFavorites')) ?? [],
    writeDietFavorites: async (records) => {
      await appRepo.writeCollection('dietFavorites', records);
      return records;
    },
    readWaterRecords: async () => appRepo.readCollection('waterRecords'),
    writeWaterRecords: async (records) => {
      await appRepo.writeCollection('waterRecords', records);
      return records;
    },
  };
};

export const wellnessRepository = createWellnessRepository();

import type { Habit, HabitRecord } from '../types';
import { appRepository, type AppRepository } from './appRepository';

export interface HabitRepository {
  readHabits: () => Promise<Habit[]>;
  writeHabits: (habits: Habit[]) => Promise<Habit[]>;
  readHabitRecords: () => Promise<HabitRecord[]>;
  writeHabitRecords: (records: HabitRecord[]) => Promise<HabitRecord[]>;
}

export const createHabitRepository = (
  deps: { appRepo?: AppRepository } = {},
): HabitRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readHabits: async () => appRepo.readCollection('habits'),
    writeHabits: async (habits) => {
      await appRepo.writeCollection('habits', habits);
      return habits;
    },
    readHabitRecords: async () => appRepo.readCollection('habitRecords'),
    writeHabitRecords: async (records) => {
      await appRepo.writeCollection('habitRecords', records);
      return records;
    },
  };
};

export const habitRepository = createHabitRepository();

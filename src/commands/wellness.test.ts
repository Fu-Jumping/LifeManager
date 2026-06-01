import { describe, expect, it, vi } from 'vitest';
import type { DailyWater, DietFavorite, DietRecord, SleepRecord } from '../types';
import { createWellnessCommands } from './wellness';

const createSleepRecord = (overrides: Partial<SleepRecord> = {}): SleepRecord => ({
  id: 'sleep-1',
  date: '2026-03-01',
  bedTime: '23:00',
  wakeTime: '07:00',
  duration: 480,
  quality: 3,
  tags: [],
  createdAt: '2026-03-01T00:00:00.000Z',
  updatedAt: '2026-03-01T00:00:00.000Z',
  ...overrides,
});

const createDietRecord = (overrides: Partial<DietRecord> = {}): DietRecord => ({
  id: 'diet-1',
  date: '2026-03-01',
  time: '12:00',
  type: 'lunch',
  name: 'Lunch',
  tags: [],
  createdAt: '2026-03-01T00:00:00.000Z',
  updatedAt: '2026-03-01T00:00:00.000Z',
  ...overrides,
});

const createWaterRecord = (overrides: Partial<DailyWater> = {}): DailyWater => ({
  id: 'water:2026-03-01',
  date: '2026-03-01',
  amount: 200,
  goal: 2000,
  goalUpdatedAt: '2026-03-01T08:00:00.000Z',
  intakes: [
    {
      intakeId: 'intake-1',
      time: '08:00',
      amount: 200,
      createdAt: '2026-03-01T08:00:00.000Z',
      updatedAt: '2026-03-01T08:00:00.000Z',
      deletedAt: null,
    },
  ],
  createdAt: '2026-03-01T00:00:00.000Z',
  updatedAt: '2026-03-01T08:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

const createDietFavorite = (overrides: Partial<DietFavorite> = {}): DietFavorite => ({
  id: 'favorite-1',
  name: 'Lunch Combo',
  icons: ['FaBowlRice', 'FaDrumstickBite'],
  tags: ['canteen'],
  feeling: 'perfect',
  createdAt: '2026-03-01T00:00:00.000Z',
  updatedAt: '2026-03-01T00:00:00.000Z',
  deletedAt: null,
  lastUsedAt: null,
  ...overrides,
});

describe('wellness commands', () => {
  it('saves sleep records through wellness repository and refreshes updatedAt', async () => {
    const existing = createSleepRecord();
    const writeSleepRecords = vi.fn(async (records: SleepRecord[]) => records);
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [existing],
        writeSleepRecords,
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    const result = await commands.saveSleepRecord(
      {
        ...existing,
        quality: 5,
      },
      '2026-03-01T10:00:00.000Z',
    );

    expect(result.created).toBe(false);
    expect(result.record.quality).toBe(5);
    expect(result.record.updatedAt).toBe('2026-03-01T10:00:00.000Z');
    expect(writeSleepRecords).toHaveBeenCalledWith([
      expect.objectContaining({
        id: 'sleep-1',
        quality: 5,
        updatedAt: '2026-03-01T10:00:00.000Z',
      }),
    ]);
  });

  it('soft deletes diet records via tombstone metadata', async () => {
    const existing = createDietRecord();
    const writeDietRecords = vi.fn(async (records: DietRecord[]) => records);
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => [existing],
        writeDietRecords,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    const result = await commands.softDeleteDietRecord(
      existing.id,
      '2026-03-01T10:00:00.000Z',
    );

    expect(result.changed).toBe(true);
    expect(result.record).toEqual({
      ...existing,
      deletedAt: '2026-03-01T10:00:00.000Z',
      updatedAt: '2026-03-01T10:00:00.000Z',
    });
    expect(writeDietRecords).toHaveBeenCalledWith([
      expect.objectContaining({
        id: existing.id,
        deletedAt: '2026-03-01T10:00:00.000Z',
      }),
    ]);
  });

  it('saves new diet records and returns the same collection that was persisted', async () => {
    const existing = createDietRecord({
      id: 'diet-existing',
      time: '08:00',
      type: 'breakfast',
      name: 'Breakfast',
    });
    const draft = createDietRecord({
      id: 'diet-new',
      time: '12:30',
      type: 'lunch',
      name: 'Saved Lunch',
      createdAt: undefined,
      updatedAt: undefined,
      deletedAt: undefined,
    } as Partial<DietRecord>);
    const writeDietRecords = vi.fn(async (records: DietRecord[]) => records);
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => [existing],
        writeDietRecords,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    const result = await commands.saveDietRecord(
      draft,
      '2026-03-01T12:30:00.000Z',
    );

    const persistedRecords = writeDietRecords.mock.calls[0]?.[0];
    expect(result.created).toBe(true);
    expect(result.record).toEqual(
      expect.objectContaining({
        id: 'diet-new',
        name: 'Saved Lunch',
        createdAt: '2026-03-01T12:30:00.000Z',
        updatedAt: '2026-03-01T12:30:00.000Z',
      }),
    );
    expect(result.records).toEqual(persistedRecords);
    expect(result.records).toEqual([
      existing,
      expect.objectContaining({
        id: 'diet-new',
        name: 'Saved Lunch',
      }),
    ]);
  });

  it('adds water intake with waterModel merge semantics and persists records', async () => {
    const writeWaterRecords = vi.fn(async (records: DailyWater[]) => records);
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords,
      },
    });

    const result = await commands.addWaterIntake(
      {
        date: '2026-03-01',
        amount: 300,
        time: '09:30',
      },
      {
        defaultGoal: 1800,
        nowIso: '2026-03-01T09:30:00.000Z',
      },
    );

    expect(result.record.date).toBe('2026-03-01');
    expect(result.record.goal).toBe(1800);
    expect(result.record.amount).toBe(300);
    expect(result.intake.amount).toBe(300);
    expect(writeWaterRecords).toHaveBeenCalledWith([
      expect.objectContaining({
        date: '2026-03-01',
        goal: 1800,
        amount: 300,
      }),
    ]);
  });

  it('updates water goal without dropping intake history', async () => {
    const existing = createWaterRecord();
    const writeWaterRecords = vi.fn(async (records: DailyWater[]) => records);
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [existing],
        writeWaterRecords,
      },
    });

    const result = await commands.setWaterGoal(
      {
        date: '2026-03-01',
        goal: 2600,
      },
      {
        defaultGoal: 2000,
        nowIso: '2026-03-01T10:00:00.000Z',
      },
    );

    expect(result.record.goal).toBe(2600);
    expect(result.record.goalUpdatedAt).toBe('2026-03-01T10:00:00.000Z');
    expect(result.record.amount).toBe(200);
    expect(result.record.intakes).toHaveLength(1);
    expect(writeWaterRecords).toHaveBeenCalledWith([
      expect.objectContaining({
        date: '2026-03-01',
        goal: 2600,
        amount: 200,
      }),
    ]);
  });

  it('soft deletes a single water intake and keeps the day record in sync', async () => {
    const existing = createWaterRecord({
      amount: 700,
      intakes: [
        {
          intakeId: 'intake-1',
          time: '08:00',
          amount: 200,
          createdAt: '2026-03-01T08:00:00.000Z',
          updatedAt: '2026-03-01T08:00:00.000Z',
          deletedAt: null,
        },
        {
          intakeId: 'intake-2',
          time: '10:00',
          amount: 500,
          createdAt: '2026-03-01T10:00:00.000Z',
          updatedAt: '2026-03-01T10:00:00.000Z',
          deletedAt: null,
        },
      ],
      updatedAt: '2026-03-01T10:00:00.000Z',
    });
    const writeWaterRecords = vi.fn(async (records: DailyWater[]) => records);
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [existing],
        writeWaterRecords,
      },
    });

    const result = await commands.softDeleteWaterIntake(
      {
        date: '2026-03-01',
        intakeId: 'intake-1',
      },
      {
        nowIso: '2026-03-01T10:30:00.000Z',
      },
    );

    expect(result.changed).toBe(true);
    expect(result.record.amount).toBe(500);
    expect(result.intake).toEqual(
      expect.objectContaining({
        intakeId: 'intake-1',
        deletedAt: '2026-03-01T10:30:00.000Z',
      }),
    );
    expect(writeWaterRecords).toHaveBeenCalledWith([
      expect.objectContaining({
        date: '2026-03-01',
        amount: 500,
      }),
    ]);
  });

  it('saves and sorts diet favorites by lastUsedAt then updatedAt', async () => {
    const existing = createDietFavorite({
      id: 'favorite-older',
      name: 'Older Favorite',
      updatedAt: '2026-03-01T08:00:00.000Z',
      createdAt: '2026-03-01T08:00:00.000Z',
      lastUsedAt: '2026-03-01T08:00:00.000Z',
    });
    const writeDietFavorites = vi.fn(async (records: DietFavorite[]) => records);
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [existing],
        writeDietFavorites,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    const result = await commands.saveDietFavorite(
      createDietFavorite({
        id: 'favorite-1',
        name: 'New Favorite',
      }),
      '2026-03-01T10:00:00.000Z',
    );

    expect(result.created).toBe(true);
    expect(result.records.map((item) => item.id)).toEqual(['favorite-older', 'favorite-1']);
    expect(writeDietFavorites).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'favorite-older' }),
      expect.objectContaining({ id: 'favorite-1', updatedAt: '2026-03-01T10:00:00.000Z' }),
    ]);
  });

  it('marks diet favorites as used and resorts them to the top', async () => {
    const existing = createDietFavorite({
      id: 'favorite-1',
      lastUsedAt: null,
      updatedAt: '2026-03-01T08:00:00.000Z',
      createdAt: '2026-03-01T08:00:00.000Z',
    });
    const other = createDietFavorite({
      id: 'favorite-2',
      name: 'Other',
      updatedAt: '2026-03-01T09:00:00.000Z',
      createdAt: '2026-03-01T09:00:00.000Z',
      lastUsedAt: '2026-03-01T09:00:00.000Z',
    });
    const writeDietFavorites = vi.fn(async (records: DietFavorite[]) => records);
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [existing, other],
        writeDietFavorites,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    const result = await commands.markDietFavoriteUsed(
      'favorite-1',
      '2026-03-01T11:00:00.000Z',
    );

    expect(result.changed).toBe(true);
    expect(result.record).toEqual(
      expect.objectContaining({
        id: 'favorite-1',
        lastUsedAt: '2026-03-01T11:00:00.000Z',
        updatedAt: '2026-03-01T11:00:00.000Z',
      }),
    );
    expect(result.records?.map((item) => item.id)).toEqual(['favorite-1', 'favorite-2']);
    expect(writeDietFavorites).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'favorite-1' }),
      expect.objectContaining({ id: 'favorite-2' }),
    ]);
  });
});

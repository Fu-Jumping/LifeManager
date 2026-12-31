import { describe, expect, it, vi } from 'vitest';
import type { DailyWater, DietFavorite, DietRecord, SleepRecord } from '../types';
import {
  createWellnessCommands,
  DietFavoriteDuplicateNameError,
  normalizeFavoriteNameKey,
} from './wellness';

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

  it('saves a batch of sleep records in a single read-merge-write cycle', async () => {
    const existing = createSleepRecord({ id: 'sleep-1', date: '2026-03-01', quality: 2 });
    let store = [existing];
    const readSleepRecords = vi.fn(async () => store);
    const writeSleepRecords = vi.fn(async (records: SleepRecord[]) => {
      store = records;
      return records;
    });
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords,
        writeSleepRecords,
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    const result = await commands.saveSleepRecordsBatch(
      [
        createSleepRecord({ id: 'sleep-1', date: '2026-03-01', quality: 5 }),
        createSleepRecord({ id: 'sleep-2', date: '2026-03-02', quality: 4 }),
      ],
      '2026-03-03T08:00:00.000Z',
    );

    expect(readSleepRecords).toHaveBeenCalledTimes(1);
    expect(writeSleepRecords).toHaveBeenCalledTimes(1);
    expect(result.savedRecords).toHaveLength(2);
    expect(result.records).toHaveLength(2);
    expect(result.records[0].quality).toBe(5);
    expect(result.records[1].id).toBe('sleep-2');
  });

  it('clears optional sleep metrics when explicitly passed as undefined while preserving omitted ones', async () => {
    const existing = createSleepRecord({
      id: 'sleep-1',
      sleepLatencyMinutes: 20,
      nightAwakenings: 2,
      wakeEnergy: 4,
    });
    let store = [existing];
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => store,
        writeSleepRecords: async (records) => {
          store = records;
          return records;
        },
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    const cleared = await commands.saveSleepRecord(
      {
        ...existing,
        sleepLatencyMinutes: undefined,
        nightAwakenings: undefined,
        wakeEnergy: undefined,
      },
      '2026-03-02T08:00:00.000Z',
    );

    expect(cleared.record.sleepLatencyMinutes).toBeUndefined();
    expect(cleared.record.nightAwakenings).toBeUndefined();
    expect(cleared.record.wakeEnergy).toBeUndefined();

    const withMetrics = await commands.saveSleepRecord(
      {
        ...cleared.record,
        sleepLatencyMinutes: 15,
        wakeEnergy: 5,
      },
      '2026-03-02T09:00:00.000Z',
    );

    const partialPatch = {
      id: withMetrics.record.id,
      date: withMetrics.record.date,
      bedTime: withMetrics.record.bedTime,
      wakeTime: withMetrics.record.wakeTime,
      duration: withMetrics.record.duration,
      quality: 4 as const,
      tags: withMetrics.record.tags,
      createdAt: withMetrics.record.createdAt,
      updatedAt: withMetrics.record.updatedAt,
    };
    const patched = await commands.saveSleepRecord(partialPatch, '2026-03-02T10:00:00.000Z');
    expect(patched.record.sleepLatencyMinutes).toBe(15);
    expect(patched.record.wakeEnergy).toBe(5);
  });

  it('keeps separate diet records with the same date and time when their ids differ', async () => {
    const existing = createDietRecord({
      id: 'diet-1',
      date: '2026-03-01',
      time: '12:00',
      name: 'Meal A',
    });
    let store = [existing];
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => store,
        writeDietRecords: async (records) => {
          store = records;
          return records;
        },
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    const result = await commands.saveDietRecord(
      createDietRecord({
        id: 'diet-2',
        date: '2026-03-01',
        time: '12:00',
        name: 'Meal B',
      }),
      '2026-03-01T12:05:00.000Z',
    );

    expect(result.created).toBe(true);
    expect(result.records.map((item) => item.id)).toEqual(['diet-1', 'diet-2']);
  });

  it('HLTHSTAT-7: enforces case-insensitive trimmed diet favorite uniqueness on create and rename without wiping metadata', async () => {
    expect(normalizeFavoriteNameKey('  Coffee   Latte ')).toBe('coffee latte');

    const coffee = createDietFavorite({
      id: 'fav-coffee',
      name: 'Coffee',
      icons: ['FaMugHot'],
      tags: ['homemade'],
      feeling: 'light',
    });
    const tea = createDietFavorite({
      id: 'fav-tea',
      name: 'Tea',
      icons: ['FaLeaf'],
      tags: ['homemade'],
      feeling: 'perfect',
    });
    let store: DietFavorite[] = [coffee, tea];
    const writeDietFavorites = vi.fn(async (records: DietFavorite[]) => {
      store = records;
      return records;
    });
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => store,
        writeDietFavorites,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    // 新增时 rejectIfDuplicateName 拒绝大小写/空白变体，不覆写原有 icons/tags/feeling
    await expect(
      commands.saveDietFavorite(
        createDietFavorite({
          id: 'fav-new',
          name: '  coffee  ',
          icons: [],
          tags: [],
          feeling: undefined,
        }),
        '2026-03-02T08:00:00.000Z',
        { rejectIfDuplicateName: true },
      ),
    ).rejects.toBeInstanceOf(DietFavoriteDuplicateNameError);
    expect(writeDietFavorites).not.toHaveBeenCalled();
    expect(store[0]).toMatchObject({
      id: 'fav-coffee',
      name: 'Coffee',
      icons: ['FaMugHot'],
      tags: ['homemade'],
      feeling: 'light',
    });

    // 重命名另一条常吃到大小写冲突名称时必须拒绝
    await expect(
      commands.saveDietFavorite(
        { ...tea, name: 'coffee' },
        '2026-03-02T08:05:00.000Z',
      ),
    ).rejects.toBeInstanceOf(DietFavoriteDuplicateNameError);
    expect(writeDietFavorites).not.toHaveBeenCalled();

    // 默认按名合并写入（无 rejectIfDuplicateName）传入空图标/空标签时，也不应抹掉已有元数据
    const merged = await commands.saveDietFavorite(
      createDietFavorite({
        id: 'fav-upsert-from-timeline',
        name: 'coffee',
        icons: [],
        tags: [],
        feeling: undefined,
      }),
      '2026-03-02T08:10:00.000Z',
    );
    expect(merged.created).toBe(false);
    expect(merged.record).toMatchObject({
      id: 'fav-coffee',
      icons: ['FaMugHot'],
      tags: ['homemade'],
      feeling: 'light',
    });

    // 同一常吃自身仅调整大小写允许通过
    const selfRenamed = await commands.saveDietFavorite(
      { ...merged.record, name: 'Coffee' },
      '2026-03-02T08:15:00.000Z',
    );
    expect(selfRenamed.record.name).toBe('Coffee');
  });

  it('AUD-065: importSleepCsvBatch supports nap-only days, night supplementation onto manual naps, legacy awakenings=25 without false conflict, and idempotent re-import', async () => {
    let store: SleepRecord[] = [
      // 手动纯午睡记录（无夜间睡眠），后续应可补全导入的夜间睡眠
      createSleepRecord({
        id: 'sleep-manual-nap',
        date: '2026-03-02',
        bedTime: '',
        wakeTime: '',
        duration: 0,
        source: 'manual',
        naps: [
          {
            id: 'manual-nap-1',
            startTime: '13:00',
            endTime: '13:30',
            duration: 30,
            source: 'manual',
          },
        ],
      }),
      // 历史旧记录夜醒次数为 25，而新导入行不携带夜醒次数 -> 不应触发 manual-priority-merge 冲突
      createSleepRecord({
        id: 'sleep-legacy-awakenings',
        date: '2026-03-03',
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 480,
        nightAwakenings: 25,
        source: 'manual',
      }),
    ];

    const writeSleepRecords = vi.fn(async (records: SleepRecord[]) => {
      store = records;
      return records;
    });
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => store,
        writeSleepRecords,
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    const firstImport = await commands.importSleepCsvBatch(
      [
        // 纯午睡两段（03-01 无记录）
        { date: '2026-03-01', bedTime: '13:10', wakeTime: '13:45', source: 'import-huawei' },
        { date: '2026-03-01', bedTime: '16:00', wakeTime: '16:25', source: 'import-huawei' },
        // 补全 03-02 手动纯午睡记录的夜间睡眠
        { date: '2026-03-02', bedTime: '23:20', wakeTime: '06:50', source: 'import-huawei' },
        // 03-03 不含 nightAwakenings
        { date: '2026-03-03', bedTime: '23:10', wakeTime: '07:10', source: 'import-huawei' },
      ],
      '2026-03-04T09:00:00.000Z',
    );

    expect(firstImport.result.created).toBe(1);
    expect(firstImport.result.updated).toBe(1);
    expect(firstImport.result.skipped).toBe(1);
    expect(firstImport.result.conflicts.map((c) => c.date)).toEqual(['2026-03-02']);

    const napOnlyDay = store.find((r) => r.date === '2026-03-01')!;
    expect(napOnlyDay.bedTime).toBe('');
    expect(napOnlyDay.wakeTime).toBe('');
    expect(napOnlyDay.duration).toBe(0);
    expect(napOnlyDay.naps).toHaveLength(2);
    const savedNapIds = napOnlyDay.naps!.map((n) => n.id);
    const savedUpdatedAt = napOnlyDay.updatedAt;

    const supplementedManual = store.find((r) => r.date === '2026-03-02')!;
    expect(supplementedManual.source).toBe('manual');
    expect(supplementedManual.bedTime).toBe('23:20');
    expect(supplementedManual.wakeTime).toBe('06:50');
    expect(supplementedManual.duration).toBe(450);
    expect(supplementedManual.naps).toHaveLength(1);

    // 重复导入同一份非手动纯午睡数据 -> skipped，且不改写 updatedAt 与 nap.id
    writeSleepRecords.mockClear();
    const repeatImport = await commands.importSleepCsvBatch(
      [
        { date: '2026-03-01', bedTime: '13:10', wakeTime: '13:45', source: 'import-huawei' },
        { date: '2026-03-01', bedTime: '16:00', wakeTime: '16:25', source: 'import-huawei' },
      ],
      '2026-03-04T10:00:00.000Z',
    );
    expect(repeatImport.result.skipped).toBe(1);
    expect(repeatImport.result.updated).toBe(0);
    expect(writeSleepRecords).not.toHaveBeenCalled();
    const napOnlyAfter = store.find((r) => r.date === '2026-03-01')!;
    expect(napOnlyAfter.updatedAt).toBe(savedUpdatedAt);
    expect(napOnlyAfter.naps!.map((n) => n.id)).toEqual(savedNapIds);
  });

  it('LM-077: clamps and sanitizes sleep duration, latency, quality, wakeEnergy, and memo on saveSleepRecord', async () => {
    let store: SleepRecord[] = [];
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => store,
        writeSleepRecords: async (records) => {
          store = records;
          return records;
        },
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    const saved = await commands.saveSleepRecord(
      {
        id: 'sleep-sanitize',
        date: '2026-05-15',
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 9999,
        quality: 4.8 as SleepRecord['quality'],
        wakeEnergy: 9 as SleepRecord['wakeEnergy'],
        sleepLatencyMinutes: 2000,
        memo: `晚安\u0000\u202E${'B'.repeat(240)}`,
        tags: [],
        createdAt: '2026-05-15T08:00:00.000Z',
        updatedAt: '2026-05-15T08:00:00.000Z',
      },
      '2026-05-15T09:00:00.000Z',
    );

    expect(saved.record.duration).toBe(1440);
    expect(saved.record.sleepLatencyMinutes).toBeLessThan(1440);
    expect(saved.record.quality).toBe(3);
    expect(saved.record.wakeEnergy).toBeUndefined();
    expect(saved.record.memo).toHaveLength(200);
    expect(saved.record.memo?.includes('\u0000')).toBe(false);
    expect(saved.record.memo?.includes('\u202E')).toBe(false);
  });

  it('retires shadowed same-date duplicate sleep records on both softDeleteSleepRecord and saveSleepRecord', async () => {
    const olderDup = createSleepRecord({
      id: 'sleep-dup-old',
      date: '2026-05-20',
      bedTime: '23:30',
      wakeTime: '06:30',
      duration: 420,
      updatedAt: '2026-05-20T06:35:00.000Z',
    });
    const newerDup = createSleepRecord({
      id: 'sleep-dup-new',
      date: '2026-05-20',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      updatedAt: '2026-05-20T07:10:00.000Z',
    });
    const otherDate = createSleepRecord({
      id: 'sleep-other-day',
      date: '2026-05-21',
      bedTime: '23:10',
      wakeTime: '07:10',
      duration: 480,
    });
    let store: SleepRecord[] = [olderDup, newerDup, otherDate];
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => store,
        writeSleepRecords: async (records) => {
          store = records;
          return records;
        },
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    // 1) softDeleteSleepRecord on newerDup must also tombstone shadowed olderDup on the same date
    const deleted = await commands.softDeleteSleepRecord('sleep-dup-new', '2026-05-20T08:00:00.000Z');
    expect(deleted.changed).toBe(true);
    expect(store.find((r) => r.id === 'sleep-dup-new')?.deletedAt).toBe('2026-05-20T08:00:00.000Z');
    expect(store.find((r) => r.id === 'sleep-dup-old')?.deletedAt).toBe('2026-05-20T08:00:00.000Z');
    expect(store.find((r) => r.id === 'sleep-other-day')?.deletedAt).toBeUndefined();

    // 2) saveSleepRecord when two active duplicates exist on the same date must retire the shadowed duplicate
    store = [olderDup, newerDup, otherDate];
    await commands.saveSleepRecord(
      { ...newerDup, bedTime: '22:45', wakeTime: '06:45' },
      '2026-05-20T09:00:00.000Z',
    );
    expect(store.find((r) => r.id === 'sleep-dup-new')?.deletedAt ?? null).toBeNull();
    expect(store.find((r) => r.id === 'sleep-dup-old')?.deletedAt).toBe('2026-05-20T09:00:00.000Z');
    expect(store.find((r) => r.id === 'sleep-other-day')?.deletedAt).toBeUndefined();
  });

  it('Round 4: softDeleteSleepRecord on an already-deleted record does not wipe an active same-date record, and batch/CSV saves retire shadowed duplicates', async () => {
    const alreadyDeleted = createSleepRecord({
      id: 'sleep-tombstone',
      date: '2026-06-01',
      bedTime: '23:30',
      wakeTime: '06:30',
      duration: 420,
      deletedAt: '2026-06-01T07:00:00.000Z',
      updatedAt: '2026-06-01T07:00:00.000Z',
    });
    const liveActive = createSleepRecord({
      id: 'sleep-live',
      date: '2026-06-01',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      deletedAt: null,
      updatedAt: '2026-06-01T08:00:00.000Z',
    });
    let store: SleepRecord[] = [alreadyDeleted, liveActive];
    const writeSleepRecords = vi.fn(async (records: SleepRecord[]) => {
      store = records;
      return records;
    });
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => store,
        writeSleepRecords,
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => [],
        writeWaterRecords: async (records) => records,
      },
    });

    // 1) Calling softDeleteSleepRecord on an already soft-deleted ID must be a no-op and keep liveActive intact
    const staleDelete = await commands.softDeleteSleepRecord('sleep-tombstone', '2026-06-01T09:00:00.000Z');
    expect(staleDelete.changed).toBe(false);
    expect(writeSleepRecords).not.toHaveBeenCalled();
    expect(store.find((r) => r.id === 'sleep-live')?.deletedAt).toBeNull();

    // 2) saveSleepRecordsBatch retires shadowed same-date active duplicates
    const dupA = createSleepRecord({ id: 'batch-dup-a', date: '2026-06-02', updatedAt: '2026-06-02T07:00:00.000Z' });
    const dupB = createSleepRecord({ id: 'batch-dup-b', date: '2026-06-02', updatedAt: '2026-06-02T08:00:00.000Z' });
    store = [dupA, dupB];
    await commands.saveSleepRecordsBatch(
      [{ ...dupB, quality: 5 }],
      '2026-06-02T09:00:00.000Z',
    );
    expect(store.find((r) => r.id === 'batch-dup-b')?.deletedAt ?? null).toBeNull();
    expect(store.find((r) => r.id === 'batch-dup-a')?.deletedAt).toBe('2026-06-02T09:00:00.000Z');

    // 3) importSleepCsvBatch retires shadowed same-date active duplicates on updated dates
    const csvDupOld = createSleepRecord({
      id: 'csv-dup-old',
      date: '2026-06-03',
      source: 'import-huawei',
      bedTime: '23:40',
      wakeTime: '06:40',
      duration: 420,
      updatedAt: '2026-06-03T07:00:00.000Z',
    });
    const csvDupNew = createSleepRecord({
      id: 'csv-dup-new',
      date: '2026-06-03',
      source: 'import-huawei',
      bedTime: '23:20',
      wakeTime: '06:50',
      duration: 450,
      updatedAt: '2026-06-03T08:00:00.000Z',
    });
    store = [csvDupOld, csvDupNew];
    await commands.importSleepCsvBatch(
      [{ date: '2026-06-03', bedTime: '23:00', wakeTime: '07:00', source: 'import-huawei' }],
      '2026-06-03T10:00:00.000Z',
    );
    const activeOnJun3 = store.filter((r) => r.date === '2026-06-03' && !r.deletedAt);
    expect(activeOnJun3).toHaveLength(1);
    expect(activeOnJun3[0].bedTime).toBe('23:00');
  });
});

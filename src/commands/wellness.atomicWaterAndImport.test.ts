// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { DailyWater, SleepImportRowDraft, SleepRecord, WaterIntake } from '../types';
import {
  clampWaterGoalMl,
  createWellnessCommands,
  MAX_SLEEP_NIGHT_AWAKENINGS,
  MAX_WATER_GOAL_ML,
  MIN_WATER_GOAL_ML,
  roundWaterMl,
} from './wellness';

const makeIntake = (
  index: number,
  amount: number,
  date = '2026-05-10',
): WaterIntake => {
  const minute = String(index % 60).padStart(2, '0');
  const hour = String(8 + Math.floor(index / 60)).padStart(2, '0');
  const ts = `${date}T${hour}:${minute}:00.000Z`;
  return {
    intakeId: `intake-${String(index).padStart(3, '0')}`,
    time: `${hour}:${minute}`,
    amount,
    createdAt: ts,
    updatedAt: ts,
    deletedAt: null,
  };
};

const makeSleep = (overrides: Partial<SleepRecord> = {}): SleepRecord => ({
  id: 'sleep-1',
  date: '2026-05-10',
  bedTime: '23:00',
  wakeTime: '07:00',
  duration: 480,
  quality: 4,
  tags: [],
  naps: [],
  source: 'manual',
  createdAt: '2026-05-10T08:00:00.000Z',
  updatedAt: '2026-05-10T08:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

describe('T11-07: atomic setDailyWaterAmount, float precision & unified goal range', () => {
  it('reduces >50 water intakes in a SINGLE read/write transaction without 50-item truncation', async () => {
    const intakes = Array.from({ length: 80 }, (_, index) => makeIntake(index, 30));
    let store: DailyWater[] = [
      {
        id: 'water:2026-05-10',
        date: '2026-05-10',
        amount: 2400,
        goal: 2000,
        goalUpdatedAt: '2026-05-10T00:00:00.000Z',
        intakes,
        createdAt: '2026-05-10T00:00:00.000Z',
        updatedAt: '2026-05-10T10:00:00.000Z',
        deletedAt: null,
      },
    ];
    const readWaterRecords = vi.fn(async () => store);
    const writeWaterRecords = vi.fn(async (records: DailyWater[]) => {
      store = records;
      return records;
    });
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords,
        writeWaterRecords,
      },
    });

    // 2400 mL (80 笔 × 30 mL) 一次回退到 500 mL（需要软删 64 笔并补 1 笔 20 mL）
    const result = await commands.setDailyWaterAmount('2026-05-10', 500, {
      nowIso: '2026-05-10T12:00:00.000Z',
      time: '12:00',
    });

    expect(readWaterRecords).toHaveBeenCalledTimes(1);
    expect(writeWaterRecords).toHaveBeenCalledTimes(1);
    expect(result.changed).toBe(true);
    expect(result.record.amount).toBe(500);
    const activeIntakes = result.record.intakes.filter((item) => !item.deletedAt);
    expect(activeIntakes.reduce((sum, item) => sum + item.amount, 0)).toBe(500);
    expect(result.record.intakes.filter((item) => Boolean(item.deletedAt))).toHaveLength(64);

    // 再次一键归零（剩余 17 笔全删）也只读写一次
    const cleared = await commands.setDailyWaterAmount('2026-05-10', 0, {
      nowIso: '2026-05-10T13:00:00.000Z',
    });
    expect(readWaterRecords).toHaveBeenCalledTimes(2);
    expect(writeWaterRecords).toHaveBeenCalledTimes(2);
    expect(cleared.record.amount).toBe(0);
    expect(cleared.record.intakes.filter((item) => !item.deletedAt)).toHaveLength(0);
  });

  it('prevents JS float tail drift (e.g. 0.1 + 0.2) and enforces 500..5000 mL water goal range', async () => {
    expect(roundWaterMl(0.1 + 0.2)).toBe(0);
    expect(roundWaterMl(100.1 + 200.2)).toBe(300);
    expect(clampWaterGoalMl(200)).toBe(MIN_WATER_GOAL_ML);
    expect(clampWaterGoalMl(9000)).toBe(MAX_WATER_GOAL_ML);
    expect(clampWaterGoalMl(Number.NaN)).toBe(2000);

    let store: DailyWater[] = [];
    const writeWaterRecords = vi.fn(async (records: DailyWater[]) => {
      store = records;
      return records;
    });
    const commands = createWellnessCommands({
      wellnessRepo: {
        readSleepRecords: async () => [],
        writeSleepRecords: async (records) => records,
        readDietRecords: async () => [],
        writeDietRecords: async (records) => records,
        readDietFavorites: async () => [],
        writeDietFavorites: async (records) => records,
        readWaterRecords: async () => store,
        writeWaterRecords,
      },
    });

    await commands.addWaterIntake(
      { date: '2026-05-10', amount: 100.1 + 200.2, time: '08:00' },
      { defaultGoal: 100, nowIso: '2026-05-10T08:00:00.000Z' },
    );
    const added = await commands.addWaterIntake(
      { date: '2026-05-10', amount: 199.7 + 0.3, time: '09:00' },
      { defaultGoal: 100, nowIso: '2026-05-10T09:00:00.000Z' },
    );
    expect(added.record.amount).toBe(500);
    expect(added.record.goal).toBe(500);

    const increased = await commands.setDailyWaterAmount('2026-05-10', 500.1 + 500.2, {
      nowIso: '2026-05-10T10:00:00.000Z',
    });
    expect(increased.changed).toBe(true);
    expect(increased.record.amount).toBe(1000);

    const noOp = await commands.setDailyWaterAmount('2026-05-10', 1000, {
      nowIso: '2026-05-10T10:05:00.000Z',
    });
    expect(noOp.changed).toBe(false);
    expect(writeWaterRecords).toHaveBeenCalledTimes(3);

    const lowGoal = await commands.setWaterGoal({ date: '2026-05-10', goal: 120 });
    expect(lowGoal.record.goal).toBe(500);

    const highGoal = await commands.setWaterGoal({ date: '2026-05-10', goal: 15000 });
    expect(highGoal.record.goal).toBe(5000);

    await expect(commands.setWaterGoal({ date: '2026-05-10', goal: 0 })).rejects.toThrow();
    await expect(commands.setWaterGoal({ date: '2026-05-10', goal: Number.NaN })).rejects.toThrow();
  });
});

describe('T11-03: locked CSV sleep batch import & tombstone safety', () => {
  it('merges inside sleepRecords lock using fresh snapshot, never resurrects soft-deleted records, and clamps nightAwakenings', async () => {
    const softDeleted = makeSleep({
      id: 'sleep-deleted',
      date: '2026-05-09',
      deletedAt: '2026-05-09T09:00:00.000Z',
      updatedAt: '2026-05-09T09:00:00.000Z',
    });
    let store: SleepRecord[] = [softDeleted];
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

    // 1) saveSleepRecordsBatch 即使收到旧快照残留的已删除 id，也绝不复活软删除记录
    const staleBatchResult = await commands.saveSleepRecordsBatch(
      [{ ...softDeleted, deletedAt: null, quality: 5 }],
      '2026-05-10T10:00:00.000Z',
    );
    expect(staleBatchResult.savedRecords).toHaveLength(0);
    expect(writeSleepRecords).not.toHaveBeenCalled();
    expect(store[0].deletedAt).toBe('2026-05-09T09:00:00.000Z');

    // 2) importSleepCsvBatch 锁内读取最新快照，不复活 tombstone，对 nightAwakenings 钳位到 20，且保留同日午睡
    const drafts: SleepImportRowDraft[] = [
      {
        date: '2026-05-09',
        bedTime: '23:00',
        wakeTime: '07:00',
        quality: 4,
        nightAwakenings: 99,
        source: 'import-huawei',
      },
      {
        date: '2026-05-09',
        bedTime: '13:00',
        wakeTime: '13:40',
        memo: '午间小睡',
        source: 'import-huawei',
      },
    ];
    const importResult = await commands.importSleepCsvBatch(
      drafts,
      '2026-05-10T11:00:00.000Z',
    );

    expect(importResult.result).toEqual({
      created: 1,
      updated: 0,
      skipped: 0,
      conflicts: [],
    });
    // 原 tombstone 保持已删除状态未被复活
    const oldTombstone = store.find((item) => item.id === 'sleep-deleted');
    expect(oldTombstone?.deletedAt).toBe('2026-05-09T09:00:00.000Z');

    const importedRecord = store.find((item) => !item.deletedAt && item.date === '2026-05-09');
    expect(importedRecord).toBeDefined();
    expect(importedRecord?.id).not.toBe('sleep-deleted');
    expect(importedRecord?.nightAwakenings).toBe(MAX_SLEEP_NIGHT_AWAKENINGS);
    expect(importedRecord?.naps).toHaveLength(1);
    expect(importedRecord?.naps?.[0]).toMatchObject({
      startTime: '13:00',
      endTime: '13:40',
      duration: 40,
      note: '午间小睡',
    });
  });

  it('does not falsely update or mark unchanged manual sleep records as conflicted during CSV import', async () => {
    const manualComplete = makeSleep({
      id: 'manual-1',
      date: '2026-05-08',
      bedTime: '23:10',
      wakeTime: '06:50',
      duration: 460,
      quality: 5,
      memo: '手动记录',
      sleepLatencyMinutes: 10,
      nightAwakenings: 1,
      wakeEnergy: 4,
      source: 'manual',
    });
    const manualPartial = makeSleep({
      id: 'manual-2',
      date: '2026-05-09',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 4,
      memo: undefined,
      sleepLatencyMinutes: undefined,
      nightAwakenings: undefined,
      wakeEnergy: undefined,
      source: 'manual',
    });

    let store: SleepRecord[] = [manualComplete, manualPartial];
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

    // 仅导入与 manualComplete 冲突的记录（manualComplete 字段完整，无任何补齐）→ 应跳过且 conflicts 为空、不写盘
    const noOpImport = await commands.importSleepCsvBatch(
      [
        {
          date: '2026-05-08',
          bedTime: '22:40',
          wakeTime: '07:20',
          quality: 3,
          memo: '手表备注',
          sleepLatencyMinutes: 25,
          nightAwakenings: 3,
          wakeEnergy: 2,
          source: 'import-xiaomi',
        },
      ],
      '2026-05-10T08:00:00.000Z',
    );

    expect(noOpImport.result).toEqual({
      created: 0,
      updated: 0,
      skipped: 1,
      conflicts: [],
    });
    expect(noOpImport.savedRecords).toHaveLength(0);
    expect(writeSleepRecords).not.toHaveBeenCalled();

    // 对缺字段的 manualPartial 真正补齐字段时，才更新并记录冲突
    const mergedImport = await commands.importSleepCsvBatch(
      [
        {
          date: '2026-05-09',
          bedTime: '23:15',
          wakeTime: '07:15',
          memo: '补齐手表备注',
          sleepLatencyMinutes: 15,
          nightAwakenings: 2,
          wakeEnergy: 5,
          source: 'import-xiaomi',
        },
      ],
      '2026-05-10T09:00:00.000Z',
    );

    expect(mergedImport.result).toEqual({
      created: 0,
      updated: 1,
      skipped: 0,
      conflicts: [
        {
          date: '2026-05-09',
          existingRecordId: 'manual-2',
          reason: 'manual-priority-merge',
        },
      ],
    });
    expect(writeSleepRecords).toHaveBeenCalledTimes(1);
    const updatedManual = store.find((item) => item.id === 'manual-2');
    expect(updatedManual).toMatchObject({
      bedTime: '23:00',
      wakeTime: '07:00',
      memo: '补齐手表备注',
      sleepLatencyMinutes: 15,
      nightAwakenings: 2,
      wakeEnergy: 5,
      source: 'manual',
    });
  });
});

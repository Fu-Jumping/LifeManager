// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { DBData } from '../types';
import {
  DEFAULT_RECORD_DENSITY_LOOKBACK_DAYS,
  describeRecordDensity,
  summarizeRecordDensity,
} from './recordDensity';

type DensitySnapshot = Pick<
  DBData,
  'habitRecords' | 'sleepRecords' | 'dietRecords' | 'waterRecords' | 'focusLogs' | 'journals'
>;

const createSnapshot = (overrides: Partial<DensitySnapshot> = {}): DensitySnapshot => ({
  habitRecords: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  focusLogs: [],
  journals: {},
  ...overrides,
});

const ACTIVE_DATE = '2026-05-24';

const sleepRecord = (date: string, id = `sleep-${date}`, deletedAt: string | null = null) => ({
  id,
  date,
  bedTime: '23:00',
  wakeTime: '07:00',
  duration: 480,
  quality: 4 as const,
  tags: [],
  createdAt: '2026-05-24T08:00:00.000Z',
  updatedAt: '2026-05-24T08:00:00.000Z',
  deletedAt,
});

const dietRecord = (date: string, id = `diet-${date}`, deletedAt: string | null = null) => ({
  id,
  date,
  time: '12:00',
  type: 'lunch' as const,
  name: '鸡胸肉沙拉',
  tags: [],
  createdAt: '2026-05-24T08:00:00.000Z',
  updatedAt: '2026-05-24T08:00:00.000Z',
  deletedAt,
});

const waterRecord = (date: string, amount: number, intakeCount = 0) => ({
  id: `water-${date}`,
  date,
  amount,
  goal: 2000,
  goalUpdatedAt: '2026-05-24T08:00:00.000Z',
  intakes: Array.from({ length: intakeCount }, (_, index) => ({
    intakeId: `intake-${date}-${index}`,
    time: '09:00',
    amount: 300,
    createdAt: '2026-05-24T08:00:00.000Z',
    updatedAt: '2026-05-24T08:00:00.000Z',
    deletedAt: null,
  })),
  createdAt: '2026-05-24T08:00:00.000Z',
  updatedAt: '2026-05-24T08:00:00.000Z',
  deletedAt: null,
});

describe('recordDensity：按日期聚合记录条数', () => {
  it('跨来源同日累加，并按条数降序、同分按日期降序排序', () => {
    const snapshot = createSnapshot({
      dietRecords: [dietRecord('2026-05-24', 'diet-a'), dietRecord('2026-05-24', 'diet-b'), dietRecord('2026-05-23')],
      sleepRecords: [sleepRecord('2026-05-24')],
      waterRecords: [waterRecord('2026-05-24', 800, 2)],
      journals: {
        // 同一天的两条日记只算一条（日记按天存对象，已是单条）
        '2026-05-24': { date: '2026-05-24', lifeLog: '今天很充实' },
        '2026-05-22': { date: '2026-05-22', lifeLog: '补记' },
      },
    });

    const result = summarizeRecordDensity(snapshot, { activeDate: ACTIVE_DATE });

    expect(result.topDays[0]).toEqual({
      date: '2026-05-24',
      total: 5,
      bySource: { journal: 1, sleep: 1, diet: 2, water: 1 },
    });
    expect(result.topDays.map((day) => day.date)).toEqual(['2026-05-24', '2026-05-23', '2026-05-22']);
    expect(result.daysWithRecords).toBe(3);
    expect(result.totalRecords).toBe(7);
    expect(result.sourceTotals).toEqual([
      { source: 'journal', label: '日记', count: 2 },
      { source: 'sleep', label: '睡眠', count: 1 },
      { source: 'diet', label: '饮食', count: 3 },
      { source: 'water', label: '饮水', count: 1 },
    ]);
  });

  it('软删除记录一律不计', () => {
    const snapshot = createSnapshot({
      dietRecords: [
        dietRecord('2026-05-24', 'diet-live'),
        dietRecord('2026-05-24', 'diet-deleted', '2026-05-24T09:00:00.000Z'),
      ],
      sleepRecords: [sleepRecord('2026-05-24', 'sleep-deleted', '2026-05-24T09:00:00.000Z')],
    });

    const result = summarizeRecordDensity(snapshot, { activeDate: ACTIVE_DATE });
    expect(result.totalRecords).toBe(1);
    expect(result.topDays[0].bySource).toEqual({ diet: 1 });
  });

  it('窗口外的未来日期与过老日期都不计入', () => {
    const snapshot = createSnapshot({
      dietRecords: [dietRecord('2026-05-25'), dietRecord('2026-02-01'), dietRecord(ACTIVE_DATE)],
    });

    const result = summarizeRecordDensity(snapshot, { activeDate: ACTIVE_DATE, lookbackDays: 7 });
    expect(result.from).toBe('2026-05-18');
    expect(result.to).toBe(ACTIVE_DATE);
    expect(result.totalRecords).toBe(1);
    expect(result.topDays.map((day) => day.date)).toEqual([ACTIVE_DATE]);
  });

  it('空日记正文与空饮水记录不算记录', () => {
    const snapshot = createSnapshot({
      journals: {
        '2026-05-24': { date: '2026-05-24', lifeLog: '   ' },
        '2026-05-23': { date: '2026-05-23', lifeLog: '有内容' },
      },
      waterRecords: [waterRecord('2026-05-24', 0, 0)],
    });

    const result = summarizeRecordDensity(snapshot, { activeDate: ACTIVE_DATE });
    expect(result.totalRecords).toBe(1);
    expect(result.topDays[0]).toEqual({
      date: '2026-05-23',
      total: 1,
      bySource: { journal: 1 },
    });
  });

  it('topN 截断但 daysWithRecords 保留真实天数', () => {
    const snapshot = createSnapshot({
      dietRecords: ['2026-05-20', '2026-05-21', '2026-05-22'].map((date) => dietRecord(date)),
    });

    const result = summarizeRecordDensity(snapshot, { activeDate: ACTIVE_DATE, topN: 2 });
    expect(result.topDays).toHaveLength(2);
    expect(result.daysWithRecords).toBe(3);
  });

  it('默认窗口为 90 天', () => {
    const result = summarizeRecordDensity(createSnapshot(), { activeDate: ACTIVE_DATE });
    expect(result.from).toBe('2026-02-24');
    expect(DEFAULT_RECORD_DENSITY_LOOKBACK_DAYS).toBe(90);
  });
});

describe('recordDensity：摘要文案', () => {
  it('空窗口如实说明没有记录', () => {
    const result = summarizeRecordDensity(createSnapshot(), { activeDate: ACTIVE_DATE });
    expect(describeRecordDensity(result))
      .toBe('最近 90 天（2026-02-24 至 2026-05-24）没有找到任何本地记录。');
  });

  it('给出最高日期、条数、来源明细与次高日期', () => {
    const snapshot = createSnapshot({
      dietRecords: [dietRecord('2026-05-24', 'diet-a'), dietRecord('2026-05-24', 'diet-b'), dietRecord('2026-05-23')],
      journals: { '2026-05-24': { date: '2026-05-24', lifeLog: '正文' } },
    });

    const text = describeRecordDensity(summarizeRecordDensity(snapshot, { activeDate: ACTIVE_DATE }));
    expect(text).toContain('最近 90 天里有 2 天留下记录，共 4 条。');
    expect(text).toContain('记录最多的是 5 月 24 日（2026-05-24）：3 条（日记 1、饮食 2）。');
    expect(text).toContain('其次是 5 月 23 日 1 条。');
    expect(text).toContain('期间各来源合计：日记 1 条、饮食 3 条。');
  });
});

describe('recordDensity：显式窗口与来源过滤（2026-11-12 D10）', () => {
  it('window 显式窗口覆盖 lookback 推导', () => {
    const snapshot = createSnapshot({
      journals: { '2026-04-15': { date: '2026-04-15', lifeLog: '正文' } },
    });
    const result = summarizeRecordDensity(snapshot, {
      activeDate: ACTIVE_DATE,
      window: { from: '2026-04-01', to: '2026-04-30' },
    });
    expect(result.from).toBe('2026-04-01');
    expect(result.to).toBe('2026-04-30');
    expect(result.topDays[0]?.date).toBe('2026-04-15');
  });

  it('sources 限定日记源时其它来源不计入', () => {
    const snapshot = createSnapshot({
      dietRecords: [dietRecord('2026-05-24', 'diet-a')],
      journals: { '2026-05-24': { date: '2026-05-24', lifeLog: '正文' } },
    });
    const result = summarizeRecordDensity(snapshot, {
      activeDate: ACTIVE_DATE,
      sources: ['journal'],
    });
    expect(result.sourceTotals).toEqual([{ source: 'journal', label: '日记', count: 1 }]);
    expect(result.totalRecords).toBe(1);
  });

  it('describeRecordDensity topicLabel 替换口径词（日记专项问法）', () => {
    const snapshot = createSnapshot({
      journals: { '2026-05-24': { date: '2026-05-24', lifeLog: '正文' } },
    });
    const result = summarizeRecordDensity(snapshot, { activeDate: ACTIVE_DATE, sources: ['journal'] });
    const text = describeRecordDensity(result, { topicLabel: '日记' });
    expect(text).toContain('留下日记');
    expect(text).toContain('日记最多的是 5 月 24 日（2026-05-24）：1 条（日记 1）。');
  });

  it('falls back to lookback window when window is invalid or inverted and avoids NaN days', () => {
    const invalidWindow = summarizeRecordDensity(createSnapshot(), {
      activeDate: ACTIVE_DATE,
      lookbackDays: 7,
      window: { from: 'invalid', to: '2026-05-24' },
    });
    expect(invalidWindow.from).toBe('2026-05-18');
    expect(invalidWindow.to).toBe('2026-05-24');

    const invertedWindow = summarizeRecordDensity(createSnapshot(), {
      activeDate: ACTIVE_DATE,
      lookbackDays: 7,
      window: { from: '2026-05-30', to: '2026-05-01' },
    });
    expect(invertedWindow.from).toBe('2026-05-18');
    expect(invertedWindow.to).toBe('2026-05-24');

    expect(describeRecordDensity({
      from: 'invalid',
      to: '2026-05-24',
      daysWithRecords: 0,
      topDays: [],
      sourceTotals: [],
      totalRecords: 0,
    })).not.toContain('NaN');
  });
});

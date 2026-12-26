import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, DailyWater, DietFavorite, DietRecord, SleepRecord } from './types';
import { DEFAULT_SETTINGS, mergeSettings } from './shared/settings';
import {
  isActiveFocusLog,
  isActiveHabit,
  isActiveHabitRecord,
  isActiveSyncEntity,
} from './utils/syncFilters';
import {
  MAX_WATER_GOAL_ML,
  MIN_WATER_GOAL_ML,
  normalizeWaterGoal,
} from './commands/waterModel';
import {
  MAX_DIET_CALORIES,
  MAX_DIET_COST,
  normalizeDietCalories,
  normalizeDietCost,
  normalizeExpandedSyncCollections,
} from './shared/expandedSyncNormalization';
import {
  compareSleepRecordPriority,
  dedupeSleepRecordsByDate,
  summarizeWaterTrend,
} from './services/wellnessTrends';
import { createWellnessCommands } from './commands/wellness';
import {
  hasMainNightSleep,
  resolveSleepWindow,
} from './pages/HealthRecord/components/healthMetrics';
import { saveManagedMealImage } from './services/mediaStorage';
import { parseCsvTable, parseVendorSleepCsvWithStats } from './services/sleepImport';

const ANCHOR_DATE = '2026-12-26';
const ANCHOR_PREV_DATE = '2026-12-25';

const mockGetDB = vi.fn<() => Promise<DBData>>();
const mockUpdateUserSettings = vi.fn();
const mockAddWaterIntake = vi.fn();
const mockSetWaterGoal = vi.fn();
const mockSetDailyWaterAmount = vi.fn();
const mockSoftDeleteWaterIntake = vi.fn();
const mockSaveSleepRecord = vi.fn();
const mockSoftDeleteSleepRecord = vi.fn();
const mockSaveDietRecord = vi.fn();
const mockSaveDietFavorite = vi.fn();
const mockSoftDeleteDietFavorite = vi.fn();
const mockMarkDietFavoriteUsed = vi.fn();
const mockShowToast = vi.fn();
const mockSelectMedia = vi.fn();
const mockMessageError = vi.fn();
const mockMessageSuccess = vi.fn();
const mockMessageWarning = vi.fn();

vi.mock('./services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: () => mockGetDB(),
  updateDB: vi.fn(),
}));

vi.mock('./commands/settings', () => ({
  updateUserSettings: (...args: unknown[]) => mockUpdateUserSettings(...args),
}));

vi.mock('./commands/wellness', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./commands/wellness')>();
  return {
    ...actual,
    addWaterIntake: (...args: unknown[]) => mockAddWaterIntake(...args),
    setWaterGoal: (...args: unknown[]) => mockSetWaterGoal(...args),
    setDailyWaterAmount: (...args: unknown[]) => mockSetDailyWaterAmount(...args),
    softDeleteWaterIntake: (...args: unknown[]) => mockSoftDeleteWaterIntake(...args),
    saveSleepRecord: (...args: unknown[]) => mockSaveSleepRecord(...args),
    softDeleteSleepRecord: (...args: unknown[]) => mockSoftDeleteSleepRecord(...args),
    saveDietRecord: (...args: unknown[]) => mockSaveDietRecord(...args),
    saveDietFavorite: (...args: unknown[]) => mockSaveDietFavorite(...args),
    softDeleteDietFavorite: (...args: unknown[]) => mockSoftDeleteDietFavorite(...args),
    markDietFavoriteUsed: (...args: unknown[]) => mockMarkDietFavoriteUsed(...args),
  };
});

vi.mock('./hooks/useLogicalToday', () => ({
  useLogicalToday: () => ANCHOR_DATE,
}));

vi.mock('./pages/HealthRecord/components/HealthToastContext', async () => {
  const ReactActual = await vi.importActual<typeof import('react')>('react');
  const ctx = ReactActual.createContext({ showToast: (...args: unknown[]) => mockShowToast(...args) });
  return {
    HealthToastContext: ctx,
    useHealthToast: () => ({ showToast: (...args: unknown[]) => mockShowToast(...args) }),
  };
});

vi.mock('./pages/HealthRecord/components/HealthCsvContext', () => ({
  useHealthCsvImport: () => ({ openCsvImport: vi.fn() }),
}));

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  const MockApp = Object.assign(
    (props: React.ComponentProps<typeof actual.App>) => React.createElement(actual.App, props),
    actual.App,
    {
      useApp: () => ({
        message: {
          error: mockMessageError,
          success: mockMessageSuccess,
          warning: mockMessageWarning,
          info: vi.fn(),
        },
        modal: {
          confirm: vi.fn(),
        },
      }),
    },
  );
  return {
    ...actual,
    App: MockApp,
  };
});

import HealthRecentRail from './pages/HealthRecord/components/HealthRecentRail';
import SleepHealthSection from './pages/HealthRecord/components/SleepHealthSection';
import DietHealthSection from './pages/HealthRecord/components/DietHealthSection';
import WaterTracker from './pages/DietRecord/components/WaterTracker';
import DietQuickEntryCard from './pages/DietRecord/components/DietQuickEntryCard';
import SleepCsvImportModal from './pages/HealthRecord/components/SleepCsvImportModal';
import SleepRecordModal from './components/Sleep/SleepRecordModal';

const buildEmptyDb = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  settings: mergeSettings(DEFAULT_SETTINGS),
  ...overrides,
});

const makeSleepRecord = (overrides: Partial<SleepRecord> = {}): SleepRecord => ({
  id: 'sleep-main',
  date: ANCHOR_DATE,
  bedTime: '23:00',
  wakeTime: '07:00',
  duration: 480,
  quality: 4,
  tags: [],
  naps: [],
  source: 'manual',
  createdAt: `${ANCHOR_DATE}T08:00:00.000Z`,
  updatedAt: `${ANCHOR_DATE}T08:00:00.000Z`,
  deletedAt: null,
  ...overrides,
});

const makeWaterRecord = (overrides: Partial<DailyWater> = {}): DailyWater => ({
  id: `water:${ANCHOR_DATE}`,
  date: ANCHOR_DATE,
  amount: 400,
  goal: 2000,
  goalUpdatedAt: `${ANCHOR_DATE}T09:00:00.000Z`,
  intakes: [
    {
      intakeId: 'intake-1',
      time: '09:00',
      amount: 400,
      createdAt: `${ANCHOR_DATE}T09:00:00.000Z`,
      updatedAt: `${ANCHOR_DATE}T09:00:00.000Z`,
      deletedAt: null,
    },
  ],
  createdAt: `${ANCHOR_DATE}T09:00:00.000Z`,
  updatedAt: `${ANCHOR_DATE}T09:00:00.000Z`,
  deletedAt: null,
  ...overrides,
});

describe('Wave 2 Batch 2E — Health Core & UI Acceptance/Regression', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetDB.mockResolvedValue(buildEmptyDb());
    mockUpdateUserSettings.mockResolvedValue({ settings: mergeSettings(DEFAULT_SETTINGS) });
    mockSetWaterGoal.mockImplementation(async ({ date, goal }: { date: string; goal: number }) => ({
      record: makeWaterRecord({ date, goal }),
      records: [makeWaterRecord({ date, goal })],
    }));
    mockSoftDeleteWaterIntake.mockResolvedValue({
      changed: true,
      record: makeWaterRecord({ amount: 0, intakes: [] }),
      records: [],
    });
    mockSaveSleepRecord.mockResolvedValue({ record: makeSleepRecord(), records: [], created: false });
    mockSaveDietRecord.mockImplementation(async (rec: DietRecord) => ({
      record: rec,
      records: [rec],
      created: true,
    }));
    mockSaveDietFavorite.mockImplementation(async (fav: DietFavorite) => ({
      record: fav,
      records: [fav],
      created: true,
    }));
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      writable: true,
      value: {
        selectMedia: mockSelectMedia,
      },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('AUD-078: Sleep deduplication priority, non-destructive nap merge, commands & HealthRecentRail', () => {
    it('keeps main-night record over newer nap-only record and merges unique naps without mutating inputs', () => {
      const mainNight = makeSleepRecord({
        id: 'sleep-night',
        date: ANCHOR_DATE,
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 480,
        naps: [{ id: 'nap-1', startTime: '13:00', endTime: '13:20', duration: 20 }],
        updatedAt: `${ANCHOR_DATE}T08:00:00.000Z`,
      });
      const newerNapOnly = makeSleepRecord({
        id: 'sleep-nap-only',
        date: ANCHOR_DATE,
        bedTime: '',
        wakeTime: '',
        duration: 0,
        naps: [
          { id: 'nap-1-dup', startTime: '13:00', endTime: '13:20', duration: 20 },
          { id: 'nap-2', startTime: '16:00', endTime: '16:30', duration: 30 },
        ],
        updatedAt: `${ANCHOR_DATE}T17:00:00.000Z`,
      });

      expect(compareSleepRecordPriority(mainNight, newerNapOnly)).toBeGreaterThan(0);
      expect(compareSleepRecordPriority(newerNapOnly, mainNight)).toBeLessThan(0);

      const deduped = dedupeSleepRecordsByDate([newerNapOnly, mainNight]);
      expect(deduped).toHaveLength(1);
      expect(deduped[0].id).toBe('sleep-night');
      expect(deduped[0].naps).toHaveLength(2);
      expect(mainNight.naps).toHaveLength(1);
    });

    it('routes saveSleepRecord, saveSleepRecordsBatch and importSleepCsvBatch through canonical sleep priority', async () => {
      const napOnlyFirst = makeSleepRecord({
        id: 'sleep-nap-first',
        date: ANCHOR_DATE,
        bedTime: '',
        wakeTime: '',
        duration: 0,
        naps: [{ id: 'n1', startTime: '13:00', endTime: '13:30', duration: 30 }],
        updatedAt: `${ANCHOR_DATE}T14:00:00.000Z`,
      });
      const mainNightSecond = makeSleepRecord({
        id: 'sleep-night-second',
        date: ANCHOR_DATE,
        bedTime: '23:15',
        wakeTime: '07:15',
        duration: 480,
        source: 'manual',
        updatedAt: `${ANCHOR_DATE}T08:00:00.000Z`,
      });

      let stored = [napOnlyFirst, mainNightSecond];
      const commands = createWellnessCommands({
        wellnessRepo: {
          readSleepRecords: async () => stored,
          writeSleepRecords: async (next) => {
            stored = next;
            return next;
          },
          readDietRecords: async () => [],
          writeDietRecords: async (next) => next,
          readDietFavorites: async () => [],
          writeDietFavorites: async (next) => next,
          readWaterRecords: async () => [],
          writeWaterRecords: async (next) => next,
        },
      });

      const savedSingle = await commands.saveSleepRecord(
        makeSleepRecord({ id: 'new-id-date-fallback', date: ANCHOR_DATE, quality: 5 }),
        `${ANCHOR_DATE}T20:00:00.000Z`,
      );
      expect(savedSingle.record.id).toBe('sleep-night-second');

      stored = [napOnlyFirst, mainNightSecond];
      const savedBatch = await commands.saveSleepRecordsBatch(
        [makeSleepRecord({ id: 'batch-fallback', date: ANCHOR_DATE, quality: 5 })],
        `${ANCHOR_DATE}T20:00:00.000Z`,
      );
      expect(savedBatch.savedRecords[0].id).toBe('sleep-night-second');

      stored = [napOnlyFirst, mainNightSecond];
      const imported = await commands.importSleepCsvBatch(
        [{ date: ANCHOR_DATE, bedTime: '23:00', wakeTime: '07:00', memo: 'CSV补录备注', source: 'import-huawei' }],
        `${ANCHOR_DATE}T21:00:00.000Z`,
      );
      expect(imported.result.conflicts[0]?.existingRecordId).toBe('sleep-night-second');
    });

    it('renders one deduped row per date and accurate night count in HealthRecentRail', async () => {
      const olderMain = makeSleepRecord({
        id: 'rail-main',
        date: ANCHOR_DATE,
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 480,
        updatedAt: `${ANCHOR_DATE}T08:00:00.000Z`,
      });
      const newerNap = makeSleepRecord({
        id: 'rail-nap',
        date: ANCHOR_DATE,
        bedTime: '',
        wakeTime: '',
        duration: 0,
        naps: [{ id: 'nap-rail', startTime: '13:00', endTime: '13:30', duration: 30 }],
        updatedAt: `${ANCHOR_DATE}T14:00:00.000Z`,
      });
      mockGetDB.mockResolvedValue(buildEmptyDb({ sleepRecords: [newerNap, olderMain] }));

      render(
        <HealthRecentRail
          activeSection="sleep"
          selectedDateText={ANCHOR_DATE}
          todayText={ANCHOR_DATE}
          onSelectDate={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getAllByTestId('health-side-row')).toHaveLength(1);
      });
      const rows = screen.getAllByTestId('health-side-row');
      expect(rows.filter((el) => el.getAttribute('aria-current') === 'date')).toHaveLength(1);
      expect(rows[0]).toHaveTextContent('23:00 → 07:00');

      fireEvent.click(screen.getByRole('radio', { name: '全部' }));
      expect(screen.getByText('1 晚')).toBeInTheDocument();
    });
  });

  describe('AUD-079: WaterTracker rapid cycle sequence, historical isolation, rollback & delete defaultGoal', () => {
    it('prevents Task 1 completion & DB_UPDATED_EVENT from reverting Task 2 goal to 2500 mL', async () => {
      let resolveTask1!: (v: unknown) => void;
      const task1Promise = new Promise((resolve) => {
        resolveTask1 = resolve;
      });
      let currentSettingGoal = 2000;
      const todayWater = makeWaterRecord({ date: ANCHOR_DATE, goal: 2000, amount: 0, intakes: [] });

      mockGetDB.mockImplementation(async () =>
        buildEmptyDb({
          waterRecords: [{ ...todayWater, goal: currentSettingGoal }],
          settings: mergeSettings({
            ...DEFAULT_SETTINGS,
            diet: { dailyWaterGoal: currentSettingGoal },
          }),
        }),
      );

      mockUpdateUserSettings.mockImplementationOnce(async () => {
        await task1Promise;
        currentSettingGoal = 2500;
        window.dispatchEvent(new CustomEvent('lifemanager:db-updated', { detail: { key: 'settings' } }));
        return { settings: mergeSettings({ ...DEFAULT_SETTINGS, diet: { dailyWaterGoal: 2500 } }) };
      });
      mockUpdateUserSettings.mockImplementationOnce(async () => {
        currentSettingGoal = 3000;
        return { settings: mergeSettings({ ...DEFAULT_SETTINGS, diet: { dailyWaterGoal: 3000 } }) };
      });

      render(
        <AntdApp>
          <WaterTracker date={ANCHOR_DATE} todayText={ANCHOR_DATE} dayStartHour={0} />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-water-hydrated', 'true');
      });

      const cycleBtn = screen.getByTestId('water-goal-cycle');
      expect(cycleBtn).toHaveTextContent('目标 2000 mL');

      fireEvent.click(cycleBtn);
      expect(cycleBtn).toHaveTextContent('目标 2500 mL');

      fireEvent.click(cycleBtn);
      expect(cycleBtn).toHaveTextContent('目标 3000 mL');

      await act(async () => {
        resolveTask1(undefined);
        await Promise.resolve();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(mockUpdateUserSettings).toHaveBeenCalledTimes(2);
      });
      expect(screen.getByTestId('water-goal-cycle')).toHaveTextContent('目标 3000 mL');
    });

    it('isolates historical date goal edits from global settings and rolls back today record if settings update fails', async () => {
      const histRecord = makeWaterRecord({ id: `water:${ANCHOR_PREV_DATE}`, date: ANCHOR_PREV_DATE, goal: 2000 });
      mockGetDB.mockResolvedValue(buildEmptyDb({ waterRecords: [histRecord] }));

      const { rerender } = render(
        <AntdApp>
          <WaterTracker date={ANCHOR_PREV_DATE} todayText={ANCHOR_DATE} dayStartHour={0} />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-water-hydrated', 'true');
      });

      fireEvent.click(screen.getByTestId('water-goal-cycle'));
      await waitFor(() => {
        expect(mockSetWaterGoal).toHaveBeenCalledWith(
          { date: ANCHOR_PREV_DATE, goal: 2500 },
          { defaultGoal: 2500 },
        );
      });
      expect(mockUpdateUserSettings).not.toHaveBeenCalled();

      // Switch to today where record exists and updateUserSettings fails -> rollback setWaterGoal to 2000 (not 2500)
      mockGetDB.mockResolvedValue(buildEmptyDb({ waterRecords: [makeWaterRecord({ date: ANCHOR_DATE, goal: 2000 })] }));
      mockUpdateUserSettings.mockRejectedValueOnce(new Error('settings write failed'));

      rerender(
        <AntdApp>
          <WaterTracker date={ANCHOR_DATE} todayText={ANCHOR_DATE} dayStartHour={0} />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-water-hydrated', 'true');
      });

      fireEvent.click(screen.getByTestId('water-goal-cycle'));
      await waitFor(() => {
        expect(mockSetWaterGoal).toHaveBeenCalledWith(
          { date: ANCHOR_DATE, goal: 2000 },
          { defaultGoal: 2000 },
        );
      });
      await waitFor(() => {
        expect(screen.getByTestId('water-goal-cycle')).toHaveTextContent('目标 2000 mL');
      });
    });

    it('rolls back cycleWaterGoal to previous 2000 mL on today when updateUserSettings rejects', async () => {
      const todayWater = makeWaterRecord({ date: ANCHOR_DATE, goal: 2000 });
      mockGetDB.mockResolvedValue(
        buildEmptyDb({
          waterRecords: [todayWater],
          settings: mergeSettings({ ...DEFAULT_SETTINGS, diet: { dailyWaterGoal: 2000 } }),
        }),
      );
      mockUpdateUserSettings.mockRejectedValueOnce(new Error('settings failed'));

      render(
        <AntdApp>
          <WaterTracker date={ANCHOR_DATE} todayText={ANCHOR_DATE} dayStartHour={0} />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-water-hydrated', 'true');
      });

      fireEvent.click(screen.getByTestId('water-goal-cycle'));

      await waitFor(() => {
        expect(mockSetWaterGoal).toHaveBeenLastCalledWith(
          { date: ANCHOR_DATE, goal: 2000 },
          { defaultGoal: 2000 },
        );
      });
      expect(mockSetWaterGoal).not.toHaveBeenLastCalledWith(
        { date: ANCHOR_DATE, goal: 2500 },
        expect.anything(),
      );
      await waitFor(() => {
        expect(screen.getByTestId('water-goal-cycle')).toHaveTextContent('目标 2000 mL');
      });
    });

    it('passes resolved defaultGoal on undoLatestIntake and single-intake delete', async () => {
      const customGoalRecord = makeWaterRecord({
        date: ANCHOR_DATE,
        goal: 2800,
        amount: 600,
        intakes: [
          {
            intakeId: 'i-1',
            time: '09:00',
            amount: 200,
            createdAt: `${ANCHOR_DATE}T09:00:00.000Z`,
            updatedAt: `${ANCHOR_DATE}T09:00:00.000Z`,
            deletedAt: null,
          },
          {
            intakeId: 'i-2',
            time: '10:00',
            amount: 400,
            createdAt: `${ANCHOR_DATE}T10:00:00.000Z`,
            updatedAt: `${ANCHOR_DATE}T10:00:00.000Z`,
            deletedAt: null,
          },
        ],
      });
      mockGetDB.mockResolvedValue(buildEmptyDb({ waterRecords: [customGoalRecord] }));
      mockSoftDeleteWaterIntake
        .mockResolvedValueOnce({
          changed: true,
          record: makeWaterRecord({
            date: ANCHOR_DATE,
            goal: 2800,
            amount: 200,
            intakes: [customGoalRecord.intakes[0]],
          }),
          records: [],
        })
        .mockResolvedValueOnce({
          changed: true,
          record: makeWaterRecord({
            date: ANCHOR_DATE,
            goal: 2800,
            amount: 0,
            intakes: [],
          }),
          records: [],
        });

      render(
        <AntdApp>
          <WaterTracker date={ANCHOR_DATE} todayText={ANCHOR_DATE} dayStartHour={0} />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-water-hydrated', 'true');
      });

      fireEvent.click(screen.getByTestId('water-undo'));
      await waitFor(() => {
        expect(mockSoftDeleteWaterIntake).toHaveBeenCalledWith(
          { date: ANCHOR_DATE, intakeId: 'i-2' },
          { defaultGoal: 2800 },
        );
      });

      fireEvent.click(screen.getByTestId('water-intake-delete-i-1'));
      await waitFor(() => {
        expect(mockSoftDeleteWaterIntake).toHaveBeenCalledWith(
          { date: ANCHOR_DATE, intakeId: 'i-1' },
          { defaultGoal: 2800 },
        );
      });
    });
  });

  describe('AUD-099: resolveSleepWindow single source of truth & SleepHealthSection error recovery', () => {
    it('aligns resolveSleepWindow with stored duration (including 0) unless preferClock is true', () => {
      const shortened = makeSleepRecord({
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 420,
        sleepLatencyMinutes: 15,
      });
      expect(resolveSleepWindow(shortened).inBed).toBe(420);
      expect(resolveSleepWindow(shortened).net).toBe(405);
      expect(
        (resolveSleepWindow as (r: SleepRecord, opts?: { preferClock?: boolean }) => ReturnType<typeof resolveSleepWindow>)(
          shortened,
          { preferClock: true },
        ).net,
      ).toBe(465);

      const zeroDuration = makeSleepRecord({
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 0,
        sleepLatencyMinutes: 15,
      });
      expect(resolveSleepWindow(zeroDuration).inBed).toBe(0);
      expect(resolveSleepWindow(zeroDuration).net).toBe(0);
      expect(hasMainNightSleep(zeroDuration)).toBe(true);
    });

    it('clears failed dirty pendingRecordRef in catch so subsequent clicks before refetch completes do not carry stale failed edits', async () => {
      const baseRecord = makeSleepRecord({
        id: 'sleep-err-recovery',
        date: ANCHOR_DATE,
        quality: 3,
        tags: [],
      });
      let resolveRefetch!: (db: DBData) => void;
      const refetchPromise = new Promise<DBData>((resolve) => {
        resolveRefetch = resolve;
      });
      mockGetDB
        .mockResolvedValueOnce(buildEmptyDb({ sleepRecords: [baseRecord] }))
        .mockReturnValueOnce(refetchPromise);
      mockSaveSleepRecord
        .mockRejectedValueOnce(new Error('save failed'))
        .mockImplementationOnce(async (rec: SleepRecord) => ({ record: rec, records: [rec], created: false }));

      render(
        <AntdApp>
          <SleepHealthSection selectedDate={dayjs(ANCHOR_DATE)} todayText={ANCHOR_DATE} />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('health-sleep-workspace')).toBeInTheDocument();
      });

      // 1st click fails (sets quality=5); refetch stays pending across 2nd click
      fireEvent.click(screen.getByTestId('sleep-quality-seg-5'));
      await waitFor(() => {
        expect(mockMessageError).toHaveBeenCalledWith('保存失败');
      });

      // 2nd click (adds tag) while refetch is still pending must base on last persisted record (quality=3), NOT failed quality=5
      fireEvent.click(screen.getByTestId('sleep-factor-caffeine'));
      await waitFor(() => {
        expect(mockSaveSleepRecord).toHaveBeenCalledTimes(2);
      });
      const secondSaved = mockSaveSleepRecord.mock.calls[1][0] as SleepRecord;
      expect(secondSaved.quality).toBe(3);
      expect(secondSaved.tags).toEqual(['caffeine']);

      await act(async () => {
        resolveRefetch(buildEmptyDb({ sleepRecords: [baseRecord] }));
        await Promise.resolve();
      });
    });
  });

  describe('AUD-158 & AUD-188: Sleep CSV linear unclosed-quote parsing, 10MB cap, loadingFile lock & vendor empty-draft diagnostics', () => {
    it('parses 500+ unclosed quotes linearly with warnings without hanging', () => {
      const lines = ['日期,入睡时间,起床时间'];
      for (let i = 0; i < 600; i += 1) {
        lines.push(`${ANCHOR_DATE},23:00,"07:00`);
      }
      const startMs = performance.now();
      const table = parseCsvTable(lines.join('\n'));
      const elapsedMs = performance.now() - startMs;

      expect(table.headers).toEqual(['日期', '入睡时间', '起床时间']);
      expect(table.rows.length).toBeGreaterThan(500);
      expect(table.warnings && table.warnings.length).toBeGreaterThan(0);
      expect(elapsedMs).toBeLessThan(1500);
    });

    it('rejects oversized (>10MB) CSV files before reading buffer and disables input while loadingFile', async () => {
      render(
        <AntdApp>
          <SleepCsvImportModal open onClose={vi.fn()} />
        </AntdApp>,
      );

      const input = document.getElementById('sleep-csv-file-input') as HTMLInputElement;
      const hugeArrayBuffer = vi.fn();
      const hugeFile = {
        name: 'huge.csv',
        size: 11 * 1024 * 1024,
        arrayBuffer: hugeArrayBuffer,
        text: vi.fn(),
      } as unknown as File;

      Object.defineProperty(input, 'files', { configurable: true, value: [hugeFile] });
      fireEvent.change(input);

      await waitFor(() => {
        expect(mockMessageError).toHaveBeenCalledWith(expect.stringContaining('10 MB'));
      });
      expect(hugeArrayBuffer).not.toHaveBeenCalled();

      let resolveBuffer!: (buf: ArrayBuffer) => void;
      const slowFile = {
        name: 'slow.csv',
        size: 128,
        arrayBuffer: () =>
          new Promise<ArrayBuffer>((resolve) => {
            resolveBuffer = resolve;
          }),
      } as unknown as File;
      Object.defineProperty(input, 'files', { configurable: true, value: [slowFile] });
      fireEvent.change(input);

      expect(input).toBeDisabled();
      await act(async () => {
        resolveBuffer(new TextEncoder().encode('日期,入睡时间,起床时间\n2026-12-26,23:00,07:00').buffer);
        await Promise.resolve();
      });
      await waitFor(() => {
        expect(input).not.toBeDisabled();
      });
    });

    it('preserves vendor stats & warnings when headers match but all rows are filtered out (AUD-188)', async () => {
      const csv = '日期,入睡时间,起床时间\n2099-01-01,23:00,07:00\n2026-12-26,07:00,07:00';
      const table = parseCsvTable(csv);
      const parsed = parseVendorSleepCsvWithStats('huawei', table);

      expect(parsed).not.toBeNull();
      expect(parsed?.drafts).toEqual([]);
      expect(parsed?.skippedCount).toBe(2);
      expect(parsed?.futureRowCount).toBe(1);
      expect(parsed?.zeroDurationCount).toBe(1);

      render(
        <AntdApp>
          <SleepCsvImportModal open onClose={vi.fn()} />
        </AntdApp>,
      );
      const input = document.getElementById('sleep-csv-file-input') as HTMLInputElement;
      const file = {
        name: 'future-huawei.csv',
        size: csv.length,
        arrayBuffer: async () => new TextEncoder().encode(csv).buffer,
      } as unknown as File;
      Object.defineProperty(input, 'files', { configurable: true, value: [file] });
      fireEvent.change(input);

      await waitFor(() => {
        expect(screen.getByTestId('sleep-csv-parse-warning')).toBeInTheDocument();
      });
      expect(screen.queryByText(/未能自动识别格式/)).not.toBeInTheDocument();
      expect(screen.getByText(/已识别为华为格式/)).toBeInTheDocument();
    });
  });

  describe('AUD-159 & AUD-162: Bounds, syncFilters whitespace deletedAt, numeric ID preservation & diet caps', () => {
    it('treats whitespace deletedAt as active across syncFilters', () => {
      expect(isActiveSyncEntity({ deletedAt: '   ' })).toBe(true);
      expect(isActiveSyncEntity({ deletedAt: `${ANCHOR_DATE}T00:00:00.000Z` })).toBe(false);
      expect(
        isActiveHabit({
          id: 'h1',
          title: 'H',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: ANCHOR_DATE,
          deletedAt: '   ',
        }),
      ).toBe(true);
      expect(
        isActiveHabitRecord({
          id: 'hr1',
          habitId: 'h1',
          date: ANCHOR_DATE,
          value: 1,
          completed: true,
          deletedAt: '  ',
        }),
      ).toBe(true);
      expect(
        isActiveFocusLog({
          id: 'f1',
          date: ANCHOR_DATE,
          startTime: '09:00',
          endTime: '09:30',
          duration: 30,
          tag: '学习',
          deletedAt: '   ',
        }),
      ).toBe(true);
    });

    it('clamps water goal to [500, 5000] consistently and rejects invalid addWaterIntake', async () => {
      expect(MIN_WATER_GOAL_ML).toBe(500);
      expect(MAX_WATER_GOAL_ML).toBe(5000);
      expect(normalizeWaterGoal(300, 2000)).toBe(500);
      expect(normalizeWaterGoal(8000, 2000)).toBe(5000);

      const lowSettings = mergeSettings({ ...DEFAULT_SETTINGS, diet: { dailyWaterGoal: 300 } });
      const highSettings = mergeSettings({ ...DEFAULT_SETTINGS, diet: { dailyWaterGoal: 8000 } });
      expect(lowSettings.diet.dailyWaterGoal).toBe(500);
      expect(highSettings.diet.dailyWaterGoal).toBe(5000);

      const trend = summarizeWaterTrend(
        [makeWaterRecord({ date: ANCHOR_DATE, amount: 550, goal: 300 })],
        ANCHOR_DATE,
        ANCHOR_DATE,
      );
      expect(trend.goalMetCount).toBe(1);

      const commands = createWellnessCommands({
        wellnessRepo: {
          readSleepRecords: async () => [],
          writeSleepRecords: async (next) => next,
          readDietRecords: async () => [],
          writeDietRecords: async (next) => next,
          readDietFavorites: async () => [],
          writeDietFavorites: async (next) => next,
          readWaterRecords: async () => [],
          writeWaterRecords: async (next) => next,
        },
      });
      await expect(commands.addWaterIntake({ date: ANCHOR_DATE, amount: 0 })).rejects.toThrow();
      await expect(commands.addWaterIntake({ date: ANCHOR_DATE, amount: -100 })).rejects.toThrow();
      await expect(commands.addWaterIntake({ date: ANCHOR_DATE, amount: Number.NaN })).rejects.toThrow();
    });

    it('preserves numeric IDs, sanitizes sleep/diet bounds, and enforces diet cost/calorie caps (AUD-159, AUD-162)', async () => {
      const normalized = normalizeExpandedSyncCollections({
        courses: [
          {
            id: 123 as unknown as string,
            name: 'Course',
            color: '#000000',
            schedule: [],
            semesterId: 456 as unknown as string,
            linkedTaskIds: [789 as unknown as string],
            createdAt: ANCHOR_DATE,
            updatedAt: ANCHOR_DATE,
          },
        ],
        courseExceptions: [
          {
            id: 321 as unknown as string,
            courseId: 123 as unknown as string,
            originalDate: ANCHOR_DATE,
            type: 'note',
            createdAt: ANCHOR_DATE,
            updatedAt: ANCHOR_DATE,
          },
        ],
        sleepRecords: [
          {
            id: 101 as unknown as string,
            date: ANCHOR_DATE,
            duration: -50,
            quality: 9 as unknown as 3,
            naps: [{ id: 'n', startTime: '13:00', endTime: '13:10', duration: -15 }],
          } as unknown as SleepRecord,
        ],
        dietRecords: [
          {
            id: 202 as unknown as string,
            date: ANCHOR_DATE,
            time: '12:00',
            type: 'lunch',
            name: 'Lunch',
            calories: 999999,
            cost: 500000,
            healthScore: 9 as unknown as 5,
            tags: [],
          } as unknown as DietRecord,
        ],
      });

      expect(normalized.courses[0].id).toBe('123');
      expect(normalized.courses[0].semesterId).toBe('456');
      expect(normalized.courses[0].linkedTaskIds).toEqual(['789']);
      expect(normalized.courseExceptions[0].id).toBe('321');
      expect(normalized.courseExceptions[0].courseId).toBe('123');
      expect(normalized.sleepRecords[0].id).toBe('101');
      expect(normalized.sleepRecords[0].duration).toBe(0);
      expect(normalized.sleepRecords[0].quality).toBe(3);
      expect(normalized.sleepRecords[0].naps?.[0].duration).toBe(0);

      expect(normalizeDietCalories(999999)).toBe(MAX_DIET_CALORIES);
      expect(normalizeDietCost(500000)).toBe(MAX_DIET_COST);
      expect(normalized.dietRecords[0].id).toBe('202');
      expect(normalized.dietRecords[0].calories).toBe(20000);
      expect(normalized.dietRecords[0].cost).toBe(100000);
      expect(normalized.dietRecords[0].healthScore).toBeUndefined();

      let savedDiet: DietRecord[] = [];
      const commands = createWellnessCommands({
        wellnessRepo: {
          readSleepRecords: async () => [],
          writeSleepRecords: async (next) => next,
          readDietRecords: async () => savedDiet,
          writeDietRecords: async (next) => {
            savedDiet = next;
            return next;
          },
          readDietFavorites: async () => [],
          writeDietFavorites: async (next) => next,
          readWaterRecords: async () => [],
          writeWaterRecords: async (next) => next,
        },
      });
      const res = await commands.saveDietRecord({
        id: 'd1',
        date: ANCHOR_DATE,
        time: '12:00',
        type: 'lunch',
        name: 'Bento',
        calories: 999999,
        cost: 500000,
        healthScore: 9 as unknown as 5,
        tags: [],
        createdAt: ANCHOR_DATE,
        updatedAt: ANCHOR_DATE,
      });
      expect(res.record.calories).toBe(20000);
      expect(res.record.cost).toBe(100000);
      expect(res.record.healthScore).toBeUndefined();

      render(
        <AntdApp>
          <DietQuickEntryCard date={ANCHOR_DATE} />
        </AntdApp>,
      );
      const costInput = screen.getByLabelText('花费') as HTMLInputElement;
      expect(costInput.getAttribute('aria-valuemax')).toBe('100000');
    });
  });

  describe('AUD-160: Managed meal image failure, error surfacing, submit guard & reset cancellation', () => {
    it('throws when mounted saveManagedMediaFile returns invalid result instead of falling back to raw file URL', async () => {
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        writable: true,
        value: {
          saveManagedMediaFile: vi.fn().mockResolvedValue({}),
        },
      });
      await expect(saveManagedMealImage('C:\\photos\\meal.png')).rejects.toThrow();

      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        writable: true,
        value: {
          saveManagedMediaFile: vi.fn().mockResolvedValue(null),
        },
      });
      await expect(saveManagedMealImage('C:\\photos\\meal.png')).rejects.toThrow();
    });

    it('surfaces selectMedia error.message, disables submit while selectingImage, and ignores stale callback after reset', async () => {
      mockSelectMedia.mockRejectedValueOnce(new Error('磁盘权限不足'));
      render(
        <AntdApp>
          <DietQuickEntryCard date={ANCHOR_DATE} />
        </AntdApp>,
      );

      fireEvent.focus(screen.getByTestId('diet-quick-entry-card'));
      fireEvent.click(screen.getByTestId('diet-photo-select'));
      await waitFor(() => {
        expect(mockMessageError).toHaveBeenCalledWith('磁盘权限不足');
      });

      let resolveMedia!: (val: { canceled: boolean; filePaths: string[] }) => void;
      mockSelectMedia.mockReturnValueOnce(
        new Promise((resolve) => {
          resolveMedia = resolve;
        }),
      );
      fireEvent.change(screen.getByLabelText('这一餐吃了什么'), { target: { value: '番茄炒蛋' } });
      fireEvent.click(screen.getByTestId('diet-photo-select'));

      expect(screen.getByTestId('diet-submit-btn')).toBeDisabled();

      // Clear/reset form while selection is in-flight
      fireEvent.click(screen.getByRole('button', { name: '清空' }));

      await act(async () => {
        resolveMedia({ canceled: false, filePaths: ['C:\\photos\\late.png'] });
        await Promise.resolve();
      });

      expect(screen.queryByAltText('餐食照片预览')).not.toBeInTheDocument();
    });
  });

  describe('AUD-161: DietHealthSection water alignment & rejectIfDeleted on favorite update', () => {
    it('aligns water KPI with findWaterRecordForDate and passes rejectIfDeleted on handleFavoriteRecord', async () => {
      const olderWater = makeWaterRecord({
        id: 'w-old',
        date: ANCHOR_DATE,
        amount: 200,
        goal: 2000,
        updatedAt: `${ANCHOR_DATE}T08:00:00.000Z`,
      });
      const newerWater = makeWaterRecord({
        id: 'w-new',
        date: ANCHOR_DATE,
        amount: 1600,
        goal: 2000,
        updatedAt: `${ANCHOR_DATE}T15:00:00.000Z`,
      });
      const meal: DietRecord = {
        id: 'meal-1',
        date: ANCHOR_DATE,
        time: '12:00',
        type: 'lunch',
        name: '牛肉面',
        tags: [],
        createdAt: `${ANCHOR_DATE}T12:00:00.000Z`,
        updatedAt: `${ANCHOR_DATE}T12:00:00.000Z`,
        deletedAt: null,
      };
      const existingFav: DietFavorite = {
        id: 'fav-1',
        name: '牛肉面',
        icons: [],
        tags: [],
        createdAt: `${ANCHOR_PREV_DATE}T12:00:00.000Z`,
        updatedAt: `${ANCHOR_PREV_DATE}T12:00:00.000Z`,
        deletedAt: null,
      };
      mockGetDB.mockResolvedValue(
        buildEmptyDb({
          waterRecords: [olderWater, newerWater],
          dietRecords: [meal],
          dietFavorites: [existingFav],
        }),
      );

      render(
        <AntdApp>
          <DietHealthSection selectedDate={dayjs(ANCHOR_DATE)} todayText={ANCHOR_DATE} dayStartHour={0} />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('health-kpi-strip')).toHaveTextContent('1600');
      });

      const favBtns = screen.getAllByRole('button', { name: /常吃|收藏/ });
      const timelineFavBtn = favBtns.find((btn) => btn.getAttribute('aria-label')?.includes('牛肉面') || btn.closest('[data-testid="health-diet-timeline"]'));
      expect(timelineFavBtn).toBeTruthy();
      fireEvent.click(timelineFavBtn!);

      await waitFor(() => {
        expect(mockSaveDietFavorite).toHaveBeenCalled();
      });
      expect(mockSaveDietFavorite.mock.calls[0][2]).toEqual(
        expect.objectContaining({ rejectIfDeleted: true }),
      );
    });
  });

  describe('AUD-189: SleepRecordModal reversed nap error & sleepLatencyMinutes revalidation on naps change', () => {
    it('flags 14:00 -> 13:00 nap as reversed time rather than >8h limit, previews 23:30 -> 00:30 as 1h 0m, and revalidates latency on naps change', async () => {
      mockGetDB.mockResolvedValue(
        buildEmptyDb({
          sleepRecords: [
            makeSleepRecord({
              id: 'sleep-modal-test',
              date: ANCHOR_DATE,
              bedTime: '',
              wakeTime: '',
              duration: 0,
              sleepLatencyMinutes: 20,
              naps: [
                { id: 'nap-reversed', startTime: '14:00', endTime: '13:00', duration: 0 },
              ],
            }),
          ],
        }),
      );

      render(
        <AntdApp>
          <SleepRecordModal
            visible
            onCancel={vi.fn()}
            onSuccess={vi.fn()}
            currentDate={ANCHOR_DATE}
          />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('sleep-record-paper-modal')).toBeInTheDocument();
      });

      // Reversed nap 14:00 -> 13:00 should preview reversed-time message, not "超过 8 小时上限"
      await waitFor(() => {
        expect(screen.getByText(/时间无效（结束须晚于开始）/)).toBeInTheDocument();
      });
      expect(screen.queryByText(/超过 8 小时上限/)).not.toBeInTheDocument();

      // Re-open with valid cross-midnight nap 23:30 -> 00:30 and latency=20
      mockGetDB.mockResolvedValue(
        buildEmptyDb({
          sleepRecords: [
            makeSleepRecord({
              id: 'sleep-modal-cross',
              date: ANCHOR_DATE,
              bedTime: '',
              wakeTime: '',
              duration: 0,
              sleepLatencyMinutes: 20,
              naps: [
                { id: 'nap-cross', startTime: '23:30', endTime: '00:30', duration: 60 },
              ],
            }),
          ],
        }),
      );

      render(
        <AntdApp>
          <SleepRecordModal
            visible
            onCancel={vi.fn()}
            onSuccess={vi.fn()}
            currentDate={ANCHOR_DATE}
          />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByText(/午睡时长 1h 0m/)).toBeInTheDocument();
      });

      // Delete nap -> sleepLatencyMinutes should revalidate when naps becomes empty
      const delButtons = screen.getAllByRole('button', { name: '删除第 1 条午睡记录' });
      fireEvent.click(delButtons[delButtons.length - 1]);
      await waitFor(() => {
        expect(screen.queryByText(/未填写夜间睡眠时，请清空入睡耗时/)).not.toBeInTheDocument();
      });
    });
  });
});

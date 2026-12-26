import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, DailyWater, DietFavorite, DietRecord, SleepImportRowDraft, SleepRecord } from '../../../types';
import { createWellnessCommands, sortDietFavorites as sortDietFavoritesFromCommands } from '../../../commands/wellness';
import { wellnessRepository } from '../../../repositories/wellnessRepository';
import { mergeSleepImportBatch } from '../../../services/sleepImport';
import { useAuthorizedLocalMediaUrls } from '../../../services/mediaAuthorization';
import { useDietFavorites, sortDietFavorites as sortDietFavoritesFromHook } from '../../DietRecord/components/useDietFavorites';
import DietQuickEntryCard from '../../DietRecord/components/DietQuickEntryCard';
import WaterTracker from '../../DietRecord/components/WaterTracker';
import SleepRecordModal from '../../../components/Sleep/SleepRecordModal';
import HealthRecordPage from '../index';
import DietHealthSection from '../components/DietHealthSection';
import SleepQuickAdjust from '../components/SleepQuickAdjust';
import HealthRecentRail from '../components/HealthRecentRail';
import { HealthToastProvider } from '../components/HealthToast';

const ANCHOR_DATE = '2026-12-02';
const ANCHOR_NOW_ISO = '2026-12-02T10:00:00.000Z';

const { mockDbState, getDBMock, updateDBMock } = vi.hoisted(() => {
  const createEmptyDb = (): DBData => ({
    tasks: [],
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
    settings: {
      general: {},
      schedule: { dayStartHour: 0, startOfWeek: 1 },
      focus: {},
      notifications: {},
      interface: {},
      diet: { dailyWaterGoal: 2000 },
    } as unknown as DBData['settings'],
  });

  const state: { current: DBData } = { current: createEmptyDb() };
  const getDB = vi.fn(async () => state.current);
  const updateDB = vi.fn(async (key: keyof DBData, value: unknown) => {
    state.current = { ...state.current, [key]: value };
    return state.current;
  });

  return { mockDbState: state, getDBMock: getDB, updateDBMock: updateDB };
});

vi.mock('../../../services/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../services/db')>();
  return {
    ...actual,
    getDB: getDBMock,
    updateDB: updateDBMock,
  };
});

const readWorkspaceText = (filePath: string): string => {
  const nodeProcess = process as NodeJS.Process & {
    getBuiltinModule?: (name: 'fs') => typeof import('node:fs');
  };
  return nodeProcess.getBuiltinModule?.('fs').readFileSync(filePath, 'utf8') ?? '';
};

const resetDb = (overrides: Partial<DBData> = {}) => {
  mockDbState.current = {
    tasks: [],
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
    settings: {
      general: {},
      schedule: { dayStartHour: 0, startOfWeek: 1 },
      focus: {},
      notifications: {},
      interface: {},
      diet: { dailyWaterGoal: 2000 },
    } as unknown as DBData['settings'],
    ...overrides,
  };
};

const HealthWrapper = ({ children }: { children: ReactNode }) => (
  <AntdApp>
    <HealthToastProvider>{children}</HealthToastProvider>
  </AntdApp>
);

const makeFavorite = (overrides: Partial<DietFavorite> = {}): DietFavorite => ({
  id: 'fav-1',
  name: '番茄炒蛋盖饭',
  icons: [],
  tags: ['homemade'],
  feeling: 'perfect',
  createdAt: '2026-12-01T08:00:00.000Z',
  updatedAt: '2026-12-01T08:00:00.000Z',
  deletedAt: null,
  lastUsedAt: null,
  ...overrides,
});

const makeSleepRecord = (overrides: Partial<SleepRecord> = {}): SleepRecord => ({
  id: 'sleep-1',
  date: ANCHOR_DATE,
  bedTime: '23:00',
  wakeTime: '07:00',
  duration: 480,
  quality: 4,
  tags: [],
  naps: [],
  sleepLatencyMinutes: 15,
  nightAwakenings: 0,
  source: 'manual',
  sourceUpdatedAt: ANCHOR_NOW_ISO,
  createdAt: ANCHOR_NOW_ISO,
  updatedAt: ANCHOR_NOW_ISO,
  deletedAt: null,
  ...overrides,
});

describe('Batch 3D M1: Health & Wellness regressions', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(ANCHOR_NOW_ISO));
    resetDb();
    getDBMock.mockClear();
    updateDBMock.mockClear();
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe('AUD-209: atomic favorite quick-log, deferred lastUsedAt, and shared wellness logic', () => {
    it('does not update lastUsedAt on applyFavorite and keeps quickLogFavorite successful if markDietFavoriteUsed fails', async () => {
      const fav = makeFavorite();
      resetDb({ dietFavorites: [fav] });
      const showToast = vi.fn();
      const onApplyFavorite = vi.fn();
      const writeFavoritesSpy = vi.spyOn(wellnessRepository, 'writeDietFavorites');

      const { result } = renderHook(
        () => useDietFavorites({ quickLogDate: ANCHOR_DATE, onApplyFavorite, showToast }),
        { wrapper: HealthWrapper },
      );

      await waitFor(() => {
        expect(result.current.favorites).toHaveLength(1);
      });

      act(() => {
        result.current.applyFavorite(fav);
      });
      expect(onApplyFavorite).toHaveBeenCalledWith(fav);
      expect(writeFavoritesSpy).not.toHaveBeenCalled();

      writeFavoritesSpy.mockRejectedValueOnce(new Error('favorite write failed'));
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await act(async () => {
        await result.current.quickLogFavorite(fav);
      });

      expect(mockDbState.current.dietRecords).toHaveLength(1);
      expect(showToast).toHaveBeenCalledWith(expect.stringMatching(/^已记入一餐 · /));
      expect(screen.queryByText('记入失败')).not.toBeInTheDocument();
      expect(consoleErrorSpy).toHaveBeenCalled();
    });

    it('updates favorite lastUsedAt in DietQuickEntryCard only after saveDietRecord succeeds', async () => {
      const fav = makeFavorite();
      resetDb({ dietFavorites: [fav] });
      const writeFavoritesSpy = vi.spyOn(wellnessRepository, 'writeDietFavorites');

      render(
        <HealthWrapper>
          <DietQuickEntryCard date={ANCHOR_DATE} activeFavorite={fav} />
        </HealthWrapper>,
      );

      await waitFor(() => {
        expect(screen.getByDisplayValue('番茄炒蛋盖饭')).toBeInTheDocument();
      });
      expect(writeFavoritesSpy).not.toHaveBeenCalled();

      const submitBtn = screen.getByRole('button', { name: /记入/ });
      await act(async () => {
        fireEvent.click(submitBtn);
      });

      await waitFor(() => {
        expect(mockDbState.current.dietRecords).toHaveLength(1);
        expect(writeFavoritesSpy).toHaveBeenCalledTimes(1);
      });
      expect(mockDbState.current.dietFavorites?.[0]?.lastUsedAt).toBeTruthy();
    });

    it('shares sortDietFavorites and sleep import nap/conflict merge semantics between wellness commands and sleepImport', async () => {
      expect(sortDietFavoritesFromHook).toBe(sortDietFavoritesFromCommands);

      const existingRecords: SleepRecord[] = [
        makeSleepRecord({
          id: 'sleep-manual',
          date: '2026-12-01',
          bedTime: '23:15',
          wakeTime: '07:15',
          duration: 480,
          source: 'manual',
          naps: [],
        }),
      ];
      const drafts: SleepImportRowDraft[] = [
        { date: '2026-12-01', bedTime: '13:00', wakeTime: '13:45', memo: '午休', source: 'import-huawei' },
        { date: '2026-12-01', bedTime: '23:00', wakeTime: '07:30', quality: 5, source: 'import-huawei' },
        { date: '2026-11-30', bedTime: '14:00', wakeTime: '14:30', source: 'import-huawei' },
      ];

      const mergedDirect = mergeSleepImportBatch(existingRecords, drafts, ANCHOR_NOW_ISO);

      let storedSleep = [...existingRecords];
      const cmds = createWellnessCommands({
        wellnessRepo: {
          readSleepRecords: async () => storedSleep,
          writeSleepRecords: async (next) => {
            storedSleep = next;
            return next;
          },
          readDietRecords: async () => [],
          writeDietRecords: async () => [],
          readDietFavorites: async () => [],
          writeDietFavorites: async () => [],
          readWaterRecords: async () => [],
          writeWaterRecords: async () => [],
        },
      });
      const commandBatch = await cmds.importSleepCsvBatch(drafts, ANCHOR_NOW_ISO);

      expect(commandBatch.result.created).toBe(mergedDirect.result.created);
      expect(commandBatch.result.updated).toBe(mergedDirect.result.updated);
      expect(commandBatch.result.conflicts).toHaveLength(mergedDirect.result.conflicts.length);
      expect(commandBatch.savedRecords.map((r) => ({
        date: r.date,
        bedTime: r.bedTime,
        wakeTime: r.wakeTime,
        naps: (r.naps ?? []).map((n) => `${n.startTime}-${n.endTime}`),
      }))).toEqual(
        mergedDirect.records.map((r) => ({
          date: r.date,
          bedTime: r.bedTime,
          wakeTime: r.wakeTime,
          naps: (r.naps ?? []).map((n) => `${n.startTime}-${n.endTime}`),
        })),
      );
    });
  });

  describe('AUD-226: useAuthorizedLocalMediaUrls skips full data URL JSON serialization', () => {
    it('does not call JSON.stringify/JSON.parse on 1.5MB data URLs and updates on middle/tail change', () => {
      const largePayloadA = 'A'.repeat(1_500_000);
      const largePayloadB = `${'A'.repeat(750_000)}B${'A'.repeat(749_999)}`;
      const urlA = `data:image/jpeg;base64,${largePayloadA}`;
      const urlB = `data:image/jpeg;base64,${largePayloadB}`;

      const stringifySpy = vi.spyOn(JSON, 'stringify');
      const parseSpy = vi.spyOn(JSON, 'parse');

      const { result, rerender } = renderHook(
        ({ sources }) => useAuthorizedLocalMediaUrls(sources),
        { initialProps: { sources: [urlA] } },
      );

      expect(result.current[0]).toBe(urlA);
      for (const call of stringifySpy.mock.calls) {
        expect(String(call[0])).not.toContain(largePayloadA.slice(0, 500));
      }
      expect(parseSpy).not.toHaveBeenCalled();

      rerender({ sources: [urlB] });
      expect(result.current[0]).toBe(urlB);
    });
  });

  describe('AUD-253: health robustness & edit focus polish', () => {
    it('falls back to sleep section when localStorage.getItem throws in HealthRecordPage', async () => {
      vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => {
        throw new Error('SecurityError');
      });

      render(
        <AntdApp>
          <HealthRecordPage />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('health-record-figma-scene')).toBeInTheDocument();
      });
      expect(screen.getByTestId('health-tab-sleep')).toHaveAttribute('aria-pressed', 'true');
    });

    it('surfaces deleted-record error message in SleepRecordModal instead of generic save error', async () => {
      const activeRecord = makeSleepRecord({ id: 'sleep-del-1', date: ANCHOR_DATE });
      resetDb({ sleepRecords: [activeRecord] });

      render(
        <AntdApp>
          <SleepRecordModal
            visible
            currentDate={ANCHOR_DATE}
            onCancel={vi.fn()}
            onSuccess={vi.fn()}
          />
        </AntdApp>,
      );

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /保\s*存|更新记录/ })).toBeInTheDocument();
      });

      vi.spyOn(wellnessRepository, 'readSleepRecords').mockResolvedValueOnce([
        { ...activeRecord, deletedAt: '2026-12-02T09:59:00.000Z' },
      ]);
      const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /保\s*存|更新记录/ }));
      });

      await waitFor(() => {
        expect(screen.getByText('该睡眠记录已被删除')).toBeInTheDocument();
      });
      expect(screen.queryByText('保存失败')).not.toBeInTheDocument();
      expect(consoleErrorSpy).toHaveBeenCalled();
    });

    it('focuses meal name input on editing timeline record and applies consecutive skeleton prefills within same millisecond', async () => {
      const meal: DietRecord = {
        id: 'meal-edit-1',
        date: ANCHOR_DATE,
        time: '08:15',
        type: 'breakfast',
        name: '豆浆油条',
        tags: [],
        createdAt: ANCHOR_NOW_ISO,
        updatedAt: ANCHOR_NOW_ISO,
        deletedAt: null,
      };
      resetDb({ dietRecords: [meal] });

      render(
        <HealthWrapper>
          <DietHealthSection selectedDate={dayjs(ANCHOR_DATE)} todayText={ANCHOR_DATE} />
        </HealthWrapper>,
      );

      await waitFor(() => {
        expect(screen.getByText('豆浆油条')).toBeInTheDocument();
      });

      const editBtn = screen.getByRole('button', { name: /编辑.*豆浆油条|编辑/ });
      fireEvent.click(editBtn);

      const nameInput = screen.getByDisplayValue('豆浆油条');
      expect(document.activeElement).toBe(nameInput);

      // Cancel edit and click two different skeleton meal slots within the exact same frozen Date.now() ms
      const cancelBtn = screen.queryByRole('button', { name: /取消编辑/ });
      if (cancelBtn) {
        fireEvent.click(cancelBtn);
      }

      const lunchSkeleton = screen.getByTestId('diet-timeline-skeleton-lunch');
      fireEvent.click(lunchSkeleton);
      await waitFor(() => {
        expect(screen.getByTestId('diet-type-chip-lunch')).toHaveAttribute('aria-pressed', 'true');
      });

      const dinnerSkeleton = screen.getByTestId('diet-timeline-skeleton-dinner');
      fireEvent.click(dinnerSkeleton);
      await waitFor(() => {
        expect(screen.getByTestId('diet-type-chip-dinner')).toHaveAttribute('aria-pressed', 'true');
      });
    });
  });

  describe('AUD-267: SleepQuickAdjust preserves high sleepLatencyMinutes & nightAwakenings', () => {
    it('does not clamp latency=180 down to 120 on blur and blocks single-click reset of awakenings > 4', () => {
      const onCommit = vi.fn();
      const record = makeSleepRecord({
        bedTime: '22:00',
        wakeTime: '07:00',
        duration: 540,
        sleepLatencyMinutes: 180,
        nightAwakenings: 10,
      });

      render(
        <HealthWrapper>
          <SleepQuickAdjust record={record} previousNet={null} onCommit={onCommit} />
        </HealthWrapper>,
      );

      // Open latency editor and blur without modifying: should not commit or clamp to 120
      fireEvent.click(screen.getByTestId('sleep-latency-chip'));
      const latencyInput = screen.getByLabelText('入睡耗时（分钟）');
      expect(latencyInput).toHaveAttribute('max', '360');
      fireEvent.blur(latencyInput);
      expect(onCommit).not.toHaveBeenCalled();

      // Re-open and enter 240 (within 360): commits 240
      fireEvent.click(screen.getByTestId('sleep-latency-chip'));
      const latencyInput2 = screen.getByLabelText('入睡耗时（分钟）');
      fireEvent.change(latencyInput2, { target: { value: '240' } });
      fireEvent.keyDown(latencyInput2, { key: 'Enter' });
      expect(onCommit).toHaveBeenCalledWith(expect.objectContaining({ sleepLatencyMinutes: 240 }));

      // Clicking nightAwakenings > 4 does not reset to 0 and shows toast guidance
      onCommit.mockClear();
      fireEvent.click(screen.getByTestId('sleep-awakenings-chip'));
      expect(onCommit).not.toHaveBeenCalled();
      expect(screen.getByTestId('sleep-awakenings-chip')).toHaveTextContent('夜醒 10 次');
      expect(screen.getByTestId('health-toast')).toHaveTextContent('夜醒次数超过 4 次，请点击「完整编辑」调整');
    });
  });

  describe('AUD-278: HealthRecentRail narrow-width horizontal scroll usability & cues', () => {
    it('maps vertical wheel deltaY to scrollLeft and provides narrow-width scroll buttons', async () => {
      resetDb({
        sleepRecords: Array.from({ length: 6 }, (_, i) =>
          makeSleepRecord({
            id: `sleep-rail-${i}`,
            date: dayjs(ANCHOR_DATE).subtract(i, 'day').format('YYYY-MM-DD'),
          }),
        ),
      });

      render(
        <HealthRecentRail
          activeSection="sleep"
          selectedDateText={ANCHOR_DATE}
          todayText={ANCHOR_DATE}
          onSelectDate={vi.fn()}
        />,
      );

      await waitFor(() => {
        expect(screen.getAllByTestId('health-side-row').length).toBeGreaterThan(0);
      });

      const listEl = screen.getByTestId('health-rail-list');
      Object.defineProperty(listEl, 'scrollWidth', { configurable: true, value: 900 });
      Object.defineProperty(listEl, 'clientWidth', { configurable: true, value: 320 });
      Object.defineProperty(listEl, 'scrollHeight', { configurable: true, value: 64 });
      Object.defineProperty(listEl, 'clientHeight', { configurable: true, value: 64 });
      listEl.scrollLeft = 0;

      fireEvent(window, new Event('resize'));
      fireEvent.wheel(listEl, { deltaY: 120, deltaX: 0 });
      expect(listEl.scrollLeft).toBe(120);

      expect(screen.getByRole('button', { name: '向左滚动最近记录' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '向右滚动最近记录' })).toBeInTheDocument();

      const healthCss = readWorkspaceText('src/pages/HealthRecord/health-prototype.css');
      expect(healthCss).toContain('.health-rail__list-wrap');
      expect(healthCss).toContain('.health-rail__scroll-btn');
    });
  });

  describe('AUD-279: WaterTracker cup click rollback at non-200mL multiples', () => {
    it('rolls back from 350 mL to 200 mL when clicking the top lit cup (cup 2 = 400 mL)', async () => {
      const water: DailyWater = {
        id: 'water-1',
        date: ANCHOR_DATE,
        amount: 350,
        goal: 2000,
        goalUpdatedAt: ANCHOR_NOW_ISO,
        intakes: [
          {
            intakeId: 'in-1',
            time: '09:00',
            amount: 350,
            createdAt: ANCHOR_NOW_ISO,
            updatedAt: ANCHOR_NOW_ISO,
            deletedAt: null,
          },
        ],
        createdAt: ANCHOR_NOW_ISO,
        updatedAt: ANCHOR_NOW_ISO,
        deletedAt: null,
      };
      resetDb({ waterRecords: [water] });
      const writeWaterSpy = vi.spyOn(wellnessRepository, 'writeWaterRecords');

      render(
        <HealthWrapper>
          <WaterTracker date={ANCHOR_DATE} todayText={ANCHOR_DATE} />
        </HealthWrapper>,
      );

      await waitFor(() => {
        expect(screen.getByTestId('water-tracker')).toHaveAttribute('data-water-hydrated', 'true');
      });

      const cup2 = screen.getByRole('button', { name: /第 2 杯/ });
      expect(cup2).toHaveClass('is-filled');

      await act(async () => {
        fireEvent.click(cup2);
      });

      await waitFor(() => {
        expect(writeWaterSpy).toHaveBeenCalled();
      });

      const writtenRecords = writeWaterSpy.mock.calls[writeWaterSpy.mock.calls.length - 1]?.[0];
      const updated = writtenRecords?.find((r) => r.date === ANCHOR_DATE);
      expect(updated?.amount).toBe(200);
    });
  });
});

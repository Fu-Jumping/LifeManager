import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Countdown, DBData, FocusLog, Habit } from './types';
import { createFocusSessionElectronApiMock, createFocusSessionSnapshot } from './test/focusSession.test-utils';

// 锚定测试基准时间（GUARDRAILS §2.9）
const ANCHOR_DATE = '2026-12-26';
const ANCHOR_NOW_ISO = '2026-12-26T10:00:00.000Z';

const mockUpdateDeviceSettings = vi.fn();

vi.mock('./commands/settings', async () => {
  const actual = await vi.importActual<typeof import('./commands/settings')>('./commands/settings');
  return {
    ...actual,
    updateDeviceSettings: (...args: unknown[]) => mockUpdateDeviceSettings(...args),
  };
});

import { createFocusCommands } from './commands/focus';
import {
  parsePureCalendarDateParts,
  parseStrictDateInput,
  resolveLogicalDateTime,
} from './utils/logicalDate';
import {
  buildFocusLogDraftFromForm,
  resolveFocusFormTimeRange,
} from './utils/focusLogForm';
import { isHabitDueOnDate } from './utils/habitSchedule';
import {
  getCountdownMetrics,
  getCountdownProgressSummary,
  parseCountdownTarget,
  resolveCountdownNextTarget,
} from './services/countdownMetrics';
import CountdownFormModal from './components/countdown/CountdownFormModal';
import FocusTimerAudioPanel from './pages/focus-timer/FocusTimerAudioPanel';
import { useFocusTimerMedia } from './pages/focus-timer/useFocusTimerMedia';
import { useFocusTimerController } from './pages/focus-timer/useFocusTimerController';
import FocusTimer from './pages/FocusTimer';

describe('Wave 2 Batch 2D - Focus Timer, Audio/Stop Guard & Dates/DST', () => {
  let originalElectronApi: Window['electronAPI'];
  let originalTz: string | undefined;

  beforeEach(() => {
    originalElectronApi = window.electronAPI;
    originalTz = process.env.TZ;
    localStorage.clear();
    mockUpdateDeviceSettings.mockReset();
    mockUpdateDeviceSettings.mockResolvedValue({
      settings: { focus: { sounds: { volume: 60 } } },
    });
  });

  afterEach(() => {
    window.electronAPI = originalElectronApi;
    if (originalTz === undefined) {
      delete process.env.TZ;
    } else {
      process.env.TZ = originalTz;
    }
    vi.restoreAllMocks();
  });

  describe('AUD-096: Renderer createFocusCommands restoreFocusSessions idempotency', () => {
    it.each([
      { label: 'undefined deletedAt', staleDeletedAt: undefined },
      { label: 'deleted timestamp string', staleDeletedAt: '2026-12-26T08:00:00.000Z' },
    ])('preserves active focusLog when snapshot has $label', async ({ staleDeletedAt }) => {
      const activeEditedLog: FocusLog = {
        id: 'log-1',
        date: ANCHOR_DATE,
        startTime: '09:00',
        endTime: '09:50',
        duration: 50,
        tag: '编程',
        content: '用户编辑后的内容',
        taskId: 'task-2',
        updatedAt: '2026-12-26T09:55:00.000Z',
        deletedAt: null,
      };
      const deletedLog: FocusLog = {
        id: 'log-2',
        date: ANCHOR_DATE,
        startTime: '10:00',
        endTime: '10:30',
        duration: 30,
        tag: '阅读',
        updatedAt: '2026-12-26T10:35:00.000Z',
        deletedAt: '2026-12-26T10:40:00.000Z',
      };

      const state: DBData = {
        tasks: [],
        habits: [],
        habitRecords: [],
        focusLogs: [activeEditedLog, deletedLog],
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
        waterRecords: [],
      };

      const writeAllFocus = vi.fn(async (logs: FocusLog[]) => {
        state.focusLogs = logs;
        return logs;
      });

      const commands = createFocusCommands({
        appRepo: {
          readSnapshot: async () => structuredClone(state),
          writeCollection: vi.fn(async (key, val) => {
            (state as unknown as Record<string, unknown>)[key] = val;
          }),
          writeCollections: vi.fn(async (patch) => {
            Object.assign(state, patch);
          }),
        } as unknown as NonNullable<Parameters<typeof createFocusCommands>[0]>['appRepo'],
        focusRepo: { writeAll: writeAllFocus },
        taskRepo: { writeAll: vi.fn(async (t) => t) },
        progressRepo: { writeAll: vi.fn(async (p) => p) },
        habitRepo: { writeHabitRecords: vi.fn(async (r) => r) },
        now: () => ANCHOR_NOW_ISO,
      });

      await commands.restoreFocusSessions([
        {
          ...activeEditedLog,
          duration: 15,
          content: '陈旧快照内容',
          taskId: 'task-1',
          deletedAt: staleDeletedAt,
        },
        { ...deletedLog },
      ]);

      const activeAfter = state.focusLogs.find((item) => item.id === 'log-1');
      expect(activeAfter?.duration).toBe(50);
      expect(activeAfter?.content).toBe('用户编辑后的内容');
      expect(activeAfter?.taskId).toBe('task-2');

      const restoredAfter = state.focusLogs.find((item) => item.id === 'log-2');
      expect(restoredAfter?.deletedAt).toBeNull();
    });
  });

  describe('AUD-157: Fall-back DST 01:30+60m & Spring-forward DST gap rejection', () => {
    it('allows 01:30 + 60m during fall-back DST transition without throwing same-time error', () => {
      process.env.TZ = 'America/New_York';
      const draft = buildFocusLogDraftFromForm({
        date: '2026-11-01',
        startTime: '01:30',
        duration: 60,
        tag: '夜间复习',
      });

      expect(draft.date).toBe('2026-11-01');
      expect(draft.startTime).toBe('01:30');
      expect(draft.endTime).toBe('01:30');
      expect(draft.duration).toBe(60);
    });

    it('rejects non-existent spring-forward DST gap times explicitly instead of shifting to 03:xx', () => {
      process.env.TZ = 'America/New_York';
      const gapStrict = resolveLogicalDateTime('2026-03-08', '02:30', 0, 'physical', {
        rejectDstGap: true,
      });
      expect(gapStrict.isValid()).toBe(false);

      const rangeResult = resolveFocusFormTimeRange({
        date: '2026-03-08',
        startTime: '02:10',
        endTime: '02:50',
        dayStartHour: 0,
        dateKind: 'physical',
      });
      expect(rangeResult.ok).toBe(false);
      if (!rangeResult.ok) {
        expect(rangeResult.reason).toBe('invalid');
        expect(rangeResult.message).toContain('夏令时');
      }

      expect(() =>
        buildFocusLogDraftFromForm({
          date: '2026-03-08',
          startTime: '02:30',
          endTime: '03:30',
          duration: 30,
          tag: '测试',
        }),
      ).toThrow(/夏令时/);
    });
  });

  describe('AUD-168: Years 0..99 (no 1900 shift) and 9999+ overflow bounds', () => {
    it('preserves year 0050 (not 1950) across logicalDate, habitSchedule, and countdownMetrics', () => {
      const parts = parsePureCalendarDateParts('0050-01-01');
      expect(parts).toEqual({ year: 50, month: 1, day: 1 });

      const strict = parseStrictDateInput('0050-01-01');
      expect(strict).not.toBeNull();
      expect(strict?.year()).toBe(50);

      const logicalDt = resolveLogicalDateTime('0050-01-01', '08:30');
      expect(logicalDt.isValid()).toBe(true);
      expect(logicalDt.year()).toBe(50);

      const countdownParsed = parseCountdownTarget('0050-01-01');
      expect(countdownParsed.isValid()).toBe(true);
      expect(countdownParsed.year()).toBe(50);

      const habit: Habit = {
        id: 'h-50',
        title: '古历测试',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: '0050-01-01',
      };
      expect(isHabitDueOnDate(habit, '0050-01-05')).toBe(true);
    });

    it('caps year 9999 rollover cleanly at year 9999 as valid past instead of overflowing to 10000/10001 (AUD-168, LM-143d)', () => {
      const nextTarget = resolveCountdownNextTarget('9999-12-31', {
        now: '9999-12-31T12:00:00',
        isAllDay: true,
        repeatYearly: true,
      });
      // 9999-12-31 当天尚未过期仍有效；跨年超过 9999 上限时停留在原 9999 年并按已过期显示，避免溢出为 10000/10001 或报错无效
      expect(nextTarget.year()).toBe(9999);

      const overflowMetrics = getCountdownMetrics(
        '9999-12-31',
        '9999-12-31T00:00:00Z',
        false,
        0,
        true,
      );
      if (overflowMetrics.isValid) {
        expect(overflowMetrics.isToday).toBe(false);
      }

      // 明确已过 9999-12-31（如 timed 9999-12-31 08:00 在 9999-12-31 12:00 之后）无法再滚到 10000 年，停留在原 9999 年已过期态
      const rolledPast9999 = resolveCountdownNextTarget('9999-12-31 08:00:00', {
        now: '9999-12-31 12:00:00',
        isAllDay: false,
        repeatYearly: true,
      });
      expect(rolledPast9999.isValid()).toBe(true);
      expect(rolledPast9999.year()).toBe(9999);

      const rolledMetrics = getCountdownMetrics(
        '9999-12-31 08:00:00',
        '9999-12-31 12:00:00',
        false,
        0,
        true,
      );
      expect(rolledMetrics.isValid).toBe(true);
      expect(rolledMetrics.isPast).toBe(true);
      expect(rolledMetrics.isToday).toBe(true);
    });
  });

  describe('AUD-180: Explicit isAllDay=false and createdAt UTC vs pure-date parsing', () => {
    it('parses T00:00:00.000Z targetDate & createdAt as exact UTC instant when isAllDay=false in UTC+8', () => {
      process.env.TZ = 'Asia/Shanghai';

      const target = parseCountdownTarget('2026-12-26T00:00:00.000Z', false);
      expect(target.isValid()).toBe(true);
      expect(target.valueOf()).toBe(Date.parse('2026-12-26T00:00:00.000Z'));
      expect(target.hour()).toBe(8);

      // 2026-12-25T20:00:00.000Z 距离 2026-12-26T00:00:00.000Z 为 4 小时
      const metrics = getCountdownMetrics(
        '2026-12-26T00:00:00.000Z',
        '2026-12-25T20:00:00.000Z',
        false,
      );
      expect(metrics.isAllDay).toBe(false);
      expect(metrics.hours).toBe(4);
      expect(metrics.isPast).toBe(false);

      // createdAt 为 ISO T00:00:00.000Z，即使 target 是定时 00:00Z 也保持精确时间戳
      const timedSummary = getCountdownProgressSummary(
        '2026-12-20T00:00:00.000Z',
        '2026-12-26T00:00:00.000Z',
        { now: '2026-12-23T00:00:00.000Z', isAllDay: false },
        false,
      );
      expect(timedSummary.progress).toBe(50);

      // 纯日期 createdAt 在 dayStartHour > 0 时仍作为全天起点，不向前回退一天
      const allDaySummary = getCountdownProgressSummary(
        '2026-12-20',
        '2026-12-26',
        { now: '2026-12-23T10:00:00+08:00', isAllDay: true, dayStartHour: 4 },
        true,
      );
      expect(allDaySummary.totalDays).toBe(6);
      expect(allDaySummary.elapsedDays).toBe(3);
    });

    it('CountdownFormModal passes countdown.isAllDay so timed T00:00:00.000Z displays 08:00 in UTC+8', () => {
      process.env.TZ = 'Asia/Shanghai';
      const timedCountdown: Countdown = {
        id: 'cd-utc',
        title: '早八发车',
        targetDate: '2026-12-26T00:00:00.000Z',
        isAllDay: false,
        category: 'Trip',
        createdAt: '2026-12-20T00:00:00.000Z',
      };

      render(
        <AntdApp>
          <CountdownFormModal
            open={true}
            countdown={timedCountdown}
            onClose={vi.fn()}
            onSave={vi.fn()}
          />
        </AntdApp>,
      );

      const timeInput = screen.getByPlaceholderText('选择时间') as HTMLInputElement;
      expect(timeInput.value).toBe('08:00');
    });
  });

  describe('AUD-186: Volume drag lock, latest-seq concurrency & failure rollback', () => {
    it('ignores incoming initialVolume during drag, keeps latest request on out-of-order settle, and rolls back on failure', async () => {
      const onError = vi.fn();
      const { result, rerender } = renderHook(
        ({ initialVolume }: { initialVolume: number }) =>
          useFocusTimerMedia({
            initialVolume,
            onError,
            onImportFeedback: vi.fn(),
          }),
        { initialProps: { initialVolume: 50 } },
      );

      // 拖动期间外部 settings 更新到达，不得把滑块弹回旧值
      act(() => {
        result.current.setVolume(72, { dragging: true } as unknown as never);
      });
      rerender({ initialVolume: 50 });
      expect(result.current.volume).toBe(72);

      // 连续提交 20 与 90，若 20 先返回不得覆盖本地最新 90
      let resolveA!: (val: unknown) => void;
      let resolveB!: (val: unknown) => void;
      mockUpdateDeviceSettings.mockReset();
      mockUpdateDeviceSettings
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveA = resolve;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              resolveB = resolve;
            }),
        );

      act(() => {
        result.current.commitVolume(20);
        result.current.commitVolume(90);
      });
      expect(result.current.volume).toBe(90);

      await act(async () => {
        resolveA({ settings: { focus: { sounds: { volume: 20 } } } });
      });
      expect(result.current.volume).toBe(90);

      await act(async () => {
        resolveB({ settings: { focus: { sounds: { volume: 90 } } } });
      });
      expect(result.current.volume).toBe(90);

      // 单次提交失败：回滚至上一次已确认音量 90 并提示错误
      mockUpdateDeviceSettings.mockRejectedValueOnce(new Error('save failed'));
      await act(async () => {
        result.current.commitVolume(35);
      });
      await waitFor(() => {
        expect(onError).toHaveBeenCalled();
      });
      expect(result.current.volume).toBe(90);
    });

    it('FocusTimerAudioPanel deduplicates slider drag + pointerup/blur so onVolumeCommit fires once with 51 and never 50', () => {
      const onVolumeChange = vi.fn();
      const onVolumeCommit = vi.fn();

      render(
        <AntdApp>
          <FocusTimerAudioPanel
            isPlayingNoise={false}
            audioMode="sequence"
            volume={50}
            noises={[]}
            currentNoise={null}
            onTogglePlayback={vi.fn()}
            onImportFiles={vi.fn()}
            onImportFolder={vi.fn()}
            onAudioModeChange={vi.fn()}
            onVolumeChange={onVolumeChange}
            onVolumeCommit={onVolumeCommit}
            onSelectNoise={vi.fn()}
            onRemoveNoise={vi.fn()}
          />
        </AntdApp>,
      );

      const sliderHandle = screen.getByRole('slider');
      // 模拟键盘触发滑块拖动变化（keyCode=39 供 @rc-component/slider 识别），随后连续触发 keyUp / pointerUp / blur
      fireEvent.keyDown(sliderHandle, { key: 'ArrowRight', keyCode: 39, which: 39 });
      expect(onVolumeChange).toHaveBeenCalledWith(51, { dragging: true });

      fireEvent.keyUp(sliderHandle, { key: 'ArrowRight', keyCode: 39, which: 39 });
      fireEvent.pointerUp(sliderHandle);
      fireEvent.blur(sliderHandle);

      expect(onVolumeCommit).toHaveBeenCalledTimes(1);
      expect(onVolumeCommit).toHaveBeenCalledWith(51);
      expect(onVolumeCommit).not.toHaveBeenCalledWith(50);
    });
  });

  describe('AUD-187: Stop confirmation modal auto-dismiss and stale onOk protection', () => {
    it('keeps stop confirm alive across pause, auto-dismisses on phase transition or completion, and blocks stale onOk', async () => {
      const runningSnap = createFocusSessionSnapshot({
        status: 'running',
        mode: 'pomodoro',
        customMinutes: 25,
        selection: { type: 'custom', label: '番茄学习' },
        hasStarted: true,
        isActive: true,
        timeSeconds: 1500,
        initialTimeSeconds: 1500,
        startedAtMs: 1_766_740_800_000,
        startedDate: ANCHOR_DATE,
        startedTime: '09:00',
        displayTime: '25:00',
        statusLabel: '专注中',
        modeStatusLabel: '番茄钟 · 专注中',
        cycle: {
          phase: 'focus',
          roundInSet: 1,
          setIndex: 1,
          roundsPerSet: 4,
          totalSets: 1,
          completedFocusRounds: 0,
          plannedFocusRounds: 4,
        },
        lastEvent: 'started',
      });

      const mockApi = createFocusSessionElectronApiMock(runningSnap);
      const dbData: DBData = {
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
        waterRecords: [],
      };
      window.electronAPI = {
        ...mockApi.api,
        dbRead: vi.fn(async () => structuredClone(dbData)),
        dbSubscribeUpdated: vi.fn(() => () => undefined),
        focusFloatingGetDisplaySettings: vi.fn(async () => ({
          layoutPreset: 'standard',
          showTargetName: true,
          width: 260,
          height: 128,
        })),
        focusFloatingSubscribeDisplaySettings: vi.fn(() => () => undefined),
        focusSessionOnPhaseChanged: vi.fn(() => () => undefined),
        onFocusPersistError: vi.fn(() => () => undefined),
      } as unknown as Window['electronAPI'];

      // 1) UI 集成测试：打开确认弹窗 -> 暂停仍保留 -> 自动进入短休息/结束时自动销毁
      render(
        <AntdApp>
          <FocusTimer />
        </AntdApp>,
      );

      const stopBtn = await screen.findByRole('button', { name: '结束并记录' });
      await waitFor(() => {
        expect(stopBtn).not.toBeDisabled();
      });

      fireEvent.click(stopBtn);
      expect((await screen.findAllByText('结束本次专注？')).length).toBeGreaterThan(0);

      // 暂停但同一会话 startedAtMs 不变：弹窗继续保留
      act(() => {
        mockApi.emit({
          ...runningSnap,
          status: 'paused',
          isActive: false,
          statusLabel: '暂停中',
          lastEvent: 'paused',
        });
      });
      expect(screen.getAllByText('结束本次专注？').length).toBeGreaterThan(0);
      expect(document.querySelector('.ant-modal-confirm')?.className ?? '').not.toMatch(/ant-zoom-leave|ant-modal-hidden/);

      // 自动切到 shortBreak 相位：弹窗自动销毁（进入离开关闭态或从 DOM 卸载）
      act(() => {
        mockApi.emit({
          ...runningSnap,
          status: 'paused',
          isActive: false,
          timeSeconds: 300,
          initialTimeSeconds: 300,
          displayTime: '05:00',
          statusLabel: '休息中',
          cycle: {
            ...runningSnap.cycle!,
            phase: 'shortBreak',
          },
          lastEvent: 'phase-changed',
        });
      });
      await waitFor(() => {
        const modalEl = document.querySelector('.ant-modal-confirm');
        const wrapEl = modalEl?.closest('.ant-modal-wrap') as HTMLElement | null;
        const isDismissed =
          !modalEl
          || /ant-zoom-leave|ant-modal-hidden/.test(modalEl.className)
          || wrapEl?.style.display === 'none';
        expect(isDismissed).toBe(true);
      }, { timeout: 4000 });

      // 2) Hook 级测试：若弹窗回调在会话切换/完成后才被触发，不调用 stop 且不提示"时间太短，不保存记录"
      const hookMock = createFocusSessionElectronApiMock(runningSnap);
      window.electronAPI = {
        ...hookMock.api,
        focusSessionOnPhaseChanged: vi.fn(() => () => undefined),
        onFocusPersistError: vi.fn(() => () => undefined),
      } as unknown as Window['electronAPI'];

      let capturedOnOk: (() => Promise<void>) | null = null;
      const onInfo = vi.fn();
      const { result: controllerResult } = renderHook(() =>
        useFocusTimerController({
          defaultDurationMinutes: 25,
          pomodoroSettings: {
            enabled: true,
            rounds: 4,
            shortBreakMinutes: 5,
            longBreakMinutes: 15,
            sets: 1,
            autoStartNext: false,
          },
          volume: 50,
          soundsEnabled: false,
          selection: { type: 'custom', label: '番茄学习' },
          onSelectionChange: vi.fn(),
          onInfo,
          onWarning: vi.fn(),
          onSuccess: vi.fn(),
          onError: vi.fn(),
          confirmStop: ({ onOk }) => {
            capturedOnOk = onOk;
          },
          playSfx: vi.fn(),
        }),
      );

      await waitFor(() => {
        expect(controllerResult.current.hydrated).toBe(true);
      });

      act(() => {
        controllerResult.current.requestStop();
      });
      expect(capturedOnOk).not.toBeNull();

      // 外部先进入了 idle/completed
      act(() => {
        hookMock.emit(
          createFocusSessionSnapshot({
            status: 'completed',
            mode: 'pomodoro',
            hasStarted: false,
            isActive: false,
            startedAtMs: null,
            lastEvent: 'completed',
          }),
        );
      });

      await act(async () => {
        await capturedOnOk!();
      });

      expect(hookMock.api.focusSessionStop).not.toHaveBeenCalled();
      expect(onInfo).not.toHaveBeenCalledWith('时间太短，不保存记录');
    });
  });
});

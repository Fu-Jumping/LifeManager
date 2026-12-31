import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReflectionLetter } from '../../types';
import CalendarPage from './index';

vi.mock('./components/WeekView', () => ({
  default: () => <div data-testid="calendar-week-view" />,
}));

vi.mock('../../components/TaskEditModal', () => ({ default: () => null }));
vi.mock('../../components/TaskInfoModal', () => ({ default: () => null }));
vi.mock('../../components/ProgressTaskInfoModal', () => ({ default: () => null }));
vi.mock('./components/CourseEditModal', () => ({ default: () => null }));
vi.mock('./components/CourseDetailModal', () => ({ default: () => null }));
vi.mock('./components/SemesterConfigModal', () => ({ default: () => null }));
vi.mock('./components/WeeklyReviewModal', () => ({
  default: ({ visible }: { visible: boolean }) =>
    visible ? <div data-testid="weekly-review-props" /> : null,
}));


vi.mock('../../commands/reflectionLetters', () => ({
  listActiveReflectionLetters: listActiveReflectionLettersMock,
  updateReflectionLetterAction: updateReflectionLetterActionMock,
  saveReflectionLetter: vi.fn(),
  getReflectionLetterByWeek: vi.fn(async () => undefined),
  softDeleteReflectionLetter: vi.fn(),
}));

vi.mock('../../commands/tasks', () => ({
  saveTask: saveTaskMock,
  softDeleteTask: softDeleteTaskMock,
  patchTask: vi.fn(),
  setTaskCompleted: vi.fn(),
  updateTaskFields: vi.fn(),
}));

vi.mock('../../commands/settings', () => ({
  updateDeviceSettings: updateDeviceSettingsMock,
  saveSettings: vi.fn(),
  updateUserSettings: vi.fn(),
}));

const {
  listActiveReflectionLettersMock,
  updateReflectionLetterActionMock,
  saveTaskMock,
  softDeleteTaskMock,
  updateDeviceSettingsMock,
} = vi.hoisted(() => ({
  listActiveReflectionLettersMock: vi.fn<() => Promise<ReflectionLetter[]>>(async () => []),
  updateReflectionLetterActionMock: vi.fn(async () => ({ changed: true })),
  saveTaskMock: vi.fn(),
  softDeleteTaskMock: vi.fn(async () => ({ changed: true })),
  updateDeviceSettingsMock: vi.fn<(patch: { ai?: { weeklyReflectionSchedule?: { enabled?: boolean; weekday?: string; lastPromptedDate?: string } } }) => Promise<Record<string, unknown>>>(async () => ({})),
}));

const RealDate = Date;

const buildCalendarDb = (overrides: Record<string, unknown> = {}) => ({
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
  aiMemoryCards: [],
  settings: {
    general: { username: 'Tester' },
    schedule: {
      startHour: 8,
      endHour: 22,
      startOfWeek: 1,
      dayStartHour: 4,
      timeFormat: '24h',
      dateFormat: 'YYYY-MM-DD',
      dateSeparator: '-',
    },
  },
  ...overrides,
});

const createLetter = (overrides: Partial<ReflectionLetter> = {}): ReflectionLetter => ({
  id: 'letter-1',
  weekStart: '2026-03-02',
  weekEnd: '2026-03-08',
  generatedAt: '2026-03-08T20:00:00.000Z',
  observations: [
    {
      dimension: 'task',
      text: '上周任务完成率稳定。',
      dataStatus: 'sufficient',
      evidence: ['任务记录：完成 4/5 项'],
    },
  ],
  suggestedAction: { title: '上周建议的行动', status: 'suggested' },
  encouragement: '继续保持。',
  privacyLevel: 'S1-local',
  derivedFrom: ['tasks'],
  createdAt: '2026-03-08T20:00:00.000Z',
  updatedAt: '2026-03-08T20:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

const openWeeklyReflection = async () => {
  fireEvent.click(await screen.findByRole('button', { name: '本周概览' }));
  fireEvent.click(await screen.findByRole('button', { name: '打开本周总结' }));
};

describe('CalendarPage weekly reflection launcher', () => {
  beforeEach(() => {
    class MockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super('2026-03-16T10:00:00.000Z');
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }

      static now() {
        return new RealDate('2026-03-16T10:00:00.000Z').getTime();
      }
    }

    globalThis.Date = MockDate as unknown as DateConstructor;

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => buildCalendarDb()),
      dbUpdate: vi.fn(async (_key: string, value: any) => value),
    };
  });

  afterEach(() => {
    globalThis.Date = RealDate;
    vi.clearAllMocks();
  });

  it('shows the rolling window for the current week (anchor = today)', async () => {
    render(
      <AntdApp>
        <CalendarPage onOpenAIAssistant={vi.fn()} />
      </AntdApp>,
    );

    await openWeeklyReflection();

    const launcher = await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });
    // 周首日（周一 03-16）查看本周时，与手写周回顾统一对齐上一自然周 03-09 ~ 03-15。
    expect(launcher.textContent).toContain('2026-03-09 至 2026-03-15');
    await waitFor(() => {
      expect(screen.getByTestId('weekly-reflection-launch-conversation')).toBeEnabled();
    });
    const footer = launcher.querySelector<HTMLElement>('.paper-modal__footer');
    expect(footer).not.toBeNull();
    expect(within(footer!).getByTestId('weekly-reflection-launch-conversation')).toBeEnabled();
    expect(within(footer!).getByTestId('weekly-reflection-open-handwritten')).toBeInTheDocument();
  });

  it('aligns a past viewed week to its natural week window and launches with the anchor', async () => {
    const onOpenAIAssistant = vi.fn();
    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: '2026-03-05' }} onOpenAIAssistant={onOpenAIAssistant} />
      </AntdApp>,
    );

    await openWeeklyReflection();

    const launcher = await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });
    // 查看过去周 03-02~03-08：锚点 = min(03-08, 03-16) = 03-08 → 窗口恰为该自然周。
    expect(launcher.textContent).toContain('2026-03-02 至 2026-03-08');

    fireEvent.click(screen.getByTestId('weekly-reflection-launch-conversation'));

    await waitFor(() => {
      expect(onOpenAIAssistant).toHaveBeenCalledTimes(1);
    });
    const request = onOpenAIAssistant.mock.calls[0][0];
    expect(request).toMatchObject({
      source: 'calendar',
      initialIntent: 'weekly-reflection',
      activeDate: '2026-03-08',
      suggestedInput: '帮我做本周复盘',
    });
    expect(request.sourceState).toMatchObject({ viewedDate: '2026-03-05' });
  });

  it('lists history letters, opens one, and confirms its action directly via task commands', async () => {
    listActiveReflectionLettersMock.mockResolvedValue([createLetter()]);
    saveTaskMock.mockImplementation(async (task: Record<string, unknown>) => ({
      task: { ...task, id: 'task-1' },
      tasks: [{ ...task, id: 'task-1' }],
      created: true,
    }));

    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    await openWeeklyReflection();
    await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });

    fireEvent.click(await screen.findByTestId('weekly-reflection-letter-view-letter-1'));

    const detail = await screen.findByTestId('weekly-reflection-letter-detail-letter-1');
    expect(detail.textContent).toContain('上周任务完成率稳定');

    fireEvent.click(screen.getByTestId('weekly-reflection-letter-confirm-letter-1'));

    const actionModal = await screen.findByTestId('weekly-reflection-launcher-action-modal');
    const actionFooter = actionModal.querySelector<HTMLElement>('.paper-modal__footer');
    expect(actionFooter).not.toBeNull();
    expect(within(actionFooter!).getByTestId('weekly-reflection-launcher-reject-action')).toBeInTheDocument();
    expect(within(actionFooter!).getByTestId('weekly-reflection-launcher-confirm-action')).toBeInTheDocument();

    fireEvent.click(within(actionFooter!).getByTestId('weekly-reflection-launcher-confirm-action'));

    await waitFor(() => {
      expect(saveTaskMock).toHaveBeenCalledTimes(1);
    });
    expect(saveTaskMock).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '上周建议的行动',
        planDate: '2026-03-09',
        status: 'todo',
      }),
      expect.any(String),
    );
    await waitFor(() => {
      expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
        'letter-1',
        expect.objectContaining({ status: 'confirmed', confirmedTaskId: 'task-1' }),
        expect.any(String),
        expect.objectContaining({
          status: 'suggested',
          generatedAt: '2026-03-08T20:00:00.000Z',
          updatedAt: '2026-03-08T20:00:00.000Z',
        }),
      );
    });
  });

  it('persists the schedule switch through device settings', async () => {
    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    await openWeeklyReflection();
    await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });

    fireEvent.click(screen.getByTestId('weekly-reflection-schedule-switch'));

    await waitFor(() => {
      expect(updateDeviceSettingsMock).toHaveBeenCalledWith({
        ai: {
          weeklyReflectionSchedule: {
            enabled: true,
            weekday: 'sunday',
          },
        },
      });
    });
  });

  it('CAL-06: uses logical date with dayStartHour instead of UTC slice in WeeklyReflectionLauncherModal', async () => {
    class EarlyMorningDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super(2026, 2, 16, 2, 30, 0); // 本地 2026-03-16 02:30 -> dayStartHour=4 时逻辑今天为 2026-03-15
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }

      static now() {
        return new RealDate(2026, 2, 16, 2, 30, 0).getTime();
      }
    }

    globalThis.Date = EarlyMorningDate as unknown as DateConstructor;

    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    await openWeeklyReflection();

    const launcher = await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });
    // 逻辑今天是 2026-03-15（周日）-> 最近 7 天滚动窗口为 2026-03-09 至 2026-03-15
    expect(launcher.textContent).toContain('2026-03-09 至 2026-03-15');
  });

  it('uses DSTextarea, disables confirm on empty draft, uses semantic status tag color, and exposes single visible confirm CTA', async () => {
    listActiveReflectionLettersMock.mockResolvedValue([createLetter()]);
    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    await openWeeklyReflection();
    await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });

    const statusTag = await screen.findByTestId('weekly-reflection-letter-status-letter-1');
    expect(statusTag).toHaveClass('lm-ds-tag--yellow');

    fireEvent.click(screen.getByTestId('weekly-reflection-letter-view-letter-1'));
    // 展开态使用顶部唯一确认按钮，CSS 隐藏信件内重复 CTA 且保留两者 data-testid
    expect(screen.getByTestId('weekly-reflection-letter-confirm-letter-1')).toBeInTheDocument();
    expect(document.querySelector('[data-testid="weekly-reflection-open-action-modal"]')).toBeInTheDocument();
    const nodeFs = (
      process as unknown as {
        getBuiltinModule: (moduleName: 'fs') => { readFileSync: (path: string, encoding: 'utf8') => string };
      }
    ).getBuiltinModule('fs');
    const launcherCss = nodeFs.readFileSync('src/pages/Calendar/components/WeeklyReflectionLauncherModal.css', 'utf8');
    expect(launcherCss).toMatch(/\.calendar-reflection-launcher__letter-detail\s+\[data-testid='weekly-reflection-open-action-modal'\]\s*\{[^}]*display:\s*none;/s);

    fireEvent.click(screen.getByTestId('weekly-reflection-letter-confirm-letter-1'));
    const input = await screen.findByTestId('weekly-reflection-launcher-action-title-input');
    expect(input).toHaveClass('lm-ds-textarea-el');

    const submitBtn = screen.getByTestId('weekly-reflection-launcher-confirm-action');
    expect(submitBtn).toBeEnabled();
    fireEvent.change(input, { target: { value: '   ' } });
    expect(submitBtn).toBeDisabled();
  });

  it('CAL-02 & CAL-04 & CAL-9: omits lastPromptedDate when toggling schedule so command layer preserves newer value, and renders generatedAt in local date', async () => {
    const localMorningIso = new Date(2026, 2, 16, 7, 30, 0).toISOString();
    listActiveReflectionLettersMock.mockResolvedValue([
      createLetter({ generatedAt: localMorningIso }),
    ]);
    (window as any).electronAPI.dbRead.mockResolvedValue(
      buildCalendarDb({
        settings: {
          general: { username: 'Tester' },
          schedule: {
            startHour: 8,
            endHour: 22,
            startOfWeek: 1,
            dayStartHour: 4,
            timeFormat: '24h',
            dateFormat: 'YYYY-MM-DD',
            dateSeparator: '-',
          },
          ai: {
            weeklyReflectionSchedule: {
              enabled: true,
              weekday: 'sunday',
              lastPromptedDate: '2026-03-15',
            },
          },
        },
      }),
    );

    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    await openWeeklyReflection();
    const launcher = await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });
    expect(await screen.findByText(/2026-03-16 生成/)).toBeInTheDocument();
    expect(launcher.textContent).not.toContain('2026-03-15 生成');

    fireEvent.click(screen.getByTestId('weekly-reflection-schedule-switch'));
    await waitFor(() => {
      expect(updateDeviceSettingsMock).toHaveBeenCalledWith({
        ai: {
          weeklyReflectionSchedule: {
            enabled: false,
            weekday: 'sunday',
          },
        },
      });
    });
    const patchArg = updateDeviceSettingsMock.mock.calls[0]?.[0];
    expect(patchArg).toBeDefined();
    expect('lastPromptedDate' in (patchArg?.ai?.weeklyReflectionSchedule ?? {})).toBe(false);
  });

  it('CAL-4: ignores stale rewrittenTitle when opening confirm modal for a suggested letter', async () => {
    listActiveReflectionLettersMock.mockResolvedValue([
      createLetter({
        suggestedAction: {
          title: '原始行动建议',
          rewrittenTitle: '已撤销的改写草稿',
          status: 'suggested',
        },
      }),
    ]);

    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    await openWeeklyReflection();
    await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });
    fireEvent.click(await screen.findByTestId('weekly-reflection-letter-view-letter-1'));
    fireEvent.click(screen.getByTestId('weekly-reflection-letter-confirm-letter-1'));

    const input = await screen.findByTestId('weekly-reflection-launcher-action-title-input');
    expect(input).toHaveValue('原始行动建议');
  });

  it('CAL-05: uses logical today rather than selected weekday when opening weekly reflection', async () => {
    class WednesdayDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super(2026, 2, 18, 12, 0, 0); // 周三
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }

      static now() {
        return new RealDate(2026, 2, 18, 12, 0, 0).getTime();
      }
    }
    globalThis.Date = WednesdayDate as unknown as DateConstructor;

    render(
      <AntdApp>
        <CalendarPage restoreState={{ viewedDate: '2026-03-16' }} />
      </AntdApp>,
    );

    await openWeeklyReflection();
    const launcher = await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });
    // 即使选中周一 03-16，真实今天为周三 03-18 -> 滚动窗口 03-12 至 03-18
    expect(launcher.textContent).toContain('2026-03-12 至 2026-03-18');
  });

  it('AIFE-7: rejects confirming a soft-deleted letter in WeeklyReflectionLauncherModal and refreshes live on DB_UPDATED_EVENT', async () => {
    const initialLetter = createLetter();
    let currentLetters: ReflectionLetter[] = [initialLetter];
    listActiveReflectionLettersMock.mockImplementation(async () => currentLetters);

    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    await openWeeklyReflection();
    await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });

    fireEvent.click(await screen.findByTestId('weekly-reflection-letter-view-letter-1'));
    fireEvent.click(screen.getByTestId('weekly-reflection-letter-confirm-letter-1'));
    const actionModal = await screen.findByTestId('weekly-reflection-launcher-action-modal');
    const actionFooter = actionModal.querySelector<HTMLElement>('.paper-modal__footer')!;

    // 模拟在弹窗打开期间后台软删该复盘信
    currentLetters = [];
    fireEvent.click(within(actionFooter).getByTestId('weekly-reflection-launcher-confirm-action'));

    const errBanner = await screen.findByTestId('weekly-reflection-launcher-action-error-in-modal');
    expect(errBanner.textContent).toContain('删除');
    expect(saveTaskMock).not.toHaveBeenCalled();
    expect(updateReflectionLetterActionMock).not.toHaveBeenCalled();
  });

  it('AIFE-7: rejects undoing a regenerated same-week letter and syncs live when reflectionLetters DB_UPDATED_EVENT arrives', async () => {
    const confirmedLetter = createLetter({
      suggestedAction: {
        title: '旧版行动',
        status: 'confirmed',
        confirmedTaskId: 'task-old-1',
        actionExecutionId: 'exec-old-1',
      },
    });
    const regeneratedLetter = createLetter({
      generatedAt: '2026-03-08T23:00:00.000Z',
      updatedAt: '2026-03-08T23:00:00.000Z',
      suggestedAction: {
        title: '新版重生成行动',
        status: 'suggested',
      },
    });
    let currentLetters: ReflectionLetter[] = [confirmedLetter];
    listActiveReflectionLettersMock.mockImplementation(async () => currentLetters);

    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    await openWeeklyReflection();
    await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });

    fireEvent.click(await screen.findByTestId('weekly-reflection-letter-view-letter-1'));
    const undoBtn = await screen.findByTestId('weekly-reflection-undo-action');

    // 同周复盘在后台被重新生成（保留 id 但重置状态与生成时间）
    currentLetters = [regeneratedLetter];
    fireEvent.click(undoBtn);

    const errBanner = await screen.findByTestId('weekly-reflection-launcher-action-error');
    expect(errBanner.textContent).toContain('重新生成');
    expect(softDeleteTaskMock).not.toHaveBeenCalled();
    expect(updateReflectionLetterActionMock).not.toHaveBeenCalled();

    // 列表已被刷新到最新状态（待确认）
    await waitFor(() => {
      expect(screen.getByTestId('weekly-reflection-letter-status-letter-1').textContent).toBe('待确认');
    });

    // 外部删除广播触发 DB_UPDATED_EVENT -> 弹窗即时刷新移除已删信件
    currentLetters = [];
    window.dispatchEvent(new CustomEvent('lifemanager:db-updated', { detail: { key: 'reflectionLetters' } }));
    await waitFor(() => {
      expect(screen.queryByTestId('weekly-reflection-letter-view-letter-1')).not.toBeInTheDocument();
    });
  });

  it('AI-138: warns on overlapping rolling-window letter and keeps actionBusy locked while conflict modal is open', async () => {
    class TuesdayDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super('2026-03-17T10:00:00.000Z');
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }

      static now() {
        return new RealDate('2026-03-17T10:00:00.000Z').getTime();
      }
    }
    globalThis.Date = TuesdayDate as unknown as DateConstructor;

    const overlappingLetter = createLetter({
      id: 'letter-overlap',
      weekStart: '2026-03-09',
      weekEnd: '2026-03-15',
      generatedAt: '2026-03-15T12:00:00.000Z',
      suggestedAction: {
        title: '早睡打卡',
        status: 'confirmed',
        confirmedTaskId: 'task-modified',
      },
    });
    listActiveReflectionLettersMock.mockResolvedValue([overlappingLetter]);
    (window as any).electronAPI.dbRead.mockResolvedValue(
      buildCalendarDb({
        tasks: [
          {
            id: 'task-modified',
            title: '用户已改名的任务',
            status: 'todo',
            planDate: '2026-03-16',
            startDate: '2026-03-16',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-03-15T12:00:00.000Z',
            updatedAt: '2026-03-15T13:00:00.000Z',
          },
        ],
      }),
    );

    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    await openWeeklyReflection();
    const launcher = await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });
    expect(await within(launcher).findByText(/当前窗口与近期复盘有重叠/)).toBeInTheDocument();

    fireEvent.click(await screen.findByTestId('weekly-reflection-letter-view-letter-overlap'));
    fireEvent.click(await screen.findByTestId('weekly-reflection-undo-action'));

    expect((await screen.findAllByText('任务已被手动修改，确认强制撤销？')).length).toBeGreaterThan(0);
    expect(screen.getByTestId('weekly-reflection-undo-action')).toBeDisabled();

    const confirmEl = document.querySelector<HTMLElement>('.calendar-paper-confirm');
    expect(confirmEl).not.toBeNull();
    fireEvent.click(within(confirmEl!).getByRole('button', { name: /取\s*消/ }));
    await waitFor(() => {
      expect(screen.getByTestId('weekly-reflection-undo-action')).toBeEnabled();
    });
  });

  it('disables footer launch/review buttons during actionBusy and blocks conflict-cancel from releasing busy while force-undo is in flight', async () => {
    const letter = createLetter({
      id: 'letter-force-undo',
      weekStart: '2026-03-09',
      weekEnd: '2026-03-15',
      generatedAt: '2026-03-15T12:00:00.000Z',
      suggestedAction: {
        title: '早睡打卡',
        status: 'confirmed',
        confirmedTaskId: 'task-modified-2',
      },
    });
    listActiveReflectionLettersMock.mockResolvedValue([letter]);
    (window as any).electronAPI.dbRead.mockResolvedValue(
      buildCalendarDb({
        tasks: [
          {
            id: 'task-modified-2',
            title: '手动改名后的任务',
            status: 'todo',
            planDate: '2026-03-16',
            startDate: '2026-03-16',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-03-15T12:00:00.000Z',
            updatedAt: '2026-03-15T13:00:00.000Z',
          },
        ],
      }),
    );

    let resolveSoftDelete!: (val: { changed: boolean }) => void;
    softDeleteTaskMock.mockImplementationOnce(
      () => new Promise<{ changed: boolean }>((resolve) => {
        resolveSoftDelete = resolve;
      }),
    );

    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    await openWeeklyReflection();
    await screen.findByTestId('weekly-reflection-launcher-modal', {}, { timeout: 15000 });

    fireEvent.click(await screen.findByTestId('weekly-reflection-letter-view-letter-force-undo'));
    fireEvent.click(await screen.findByTestId('weekly-reflection-undo-action'));

    expect((await screen.findAllByText('任务已被手动修改，确认强制撤销？')).length).toBeGreaterThan(0);
    // Footer buttons are disabled while conflict confirm holds actionBusy
    expect(screen.getByTestId('weekly-reflection-launch-conversation')).toBeDisabled();
    expect(screen.getByRole('button', { name: '打开手写周回顾' })).toBeDisabled();

    // Start force-undo, then verify confirm cancel is disabled and dialog stays open while softDeleteTask is pending
    const confirmEl = document.querySelector<HTMLElement>('.calendar-paper-confirm')!;
    fireEvent.click(within(confirmEl).getByRole('button', { name: '仍要撤销' }));
    await waitFor(() => {
      expect(softDeleteTaskMock).toHaveBeenCalledWith('task-modified-2', expect.any(String));
    });

    const cancelBtn = within(confirmEl).getByRole('button', { name: /取\s*消/ });
    expect(cancelBtn).toBeDisabled();
    fireEvent.click(cancelBtn);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.querySelector('.calendar-paper-confirm')).toBeInTheDocument();
    expect(screen.getByTestId('weekly-reflection-undo-action')).toBeDisabled();
    expect(screen.getByTestId('weekly-reflection-launch-conversation')).toBeDisabled();

    resolveSoftDelete({ changed: true });
    await waitFor(() => {
      expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
        'letter-force-undo',
        expect.objectContaining({ status: 'suggested' }),
        expect.any(String),
        expect.any(Object),
      );
    });
  });
});

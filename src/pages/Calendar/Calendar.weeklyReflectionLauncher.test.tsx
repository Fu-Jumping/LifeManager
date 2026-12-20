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

vi.mock('../../services/aiActionExecutor', () => ({
  executeAIActionProposal: executeAIActionProposalMock,
  undoAIActionExecution: undoAIActionExecutionMock,
  // M7（2026-10-28）：风险裁决调用点改消费真实撤销信号；测试按「工具可撤销」放行。
  isAIActionToolUndoable: vi.fn(() => true),
}));

vi.mock('../../repositories/aiChatRepository', () => ({
  aiChatRepository: {
    saveProposals: saveProposalsMock,
    saveExecution: saveExecutionMock,
    readAllExecutions: readAllExecutionsMock,
    updateProposalStatus: updateProposalStatusMock,
  },
}));

vi.mock('../../commands/settings', () => ({
  updateDeviceSettings: updateDeviceSettingsMock,
  saveSettings: vi.fn(),
  updateUserSettings: vi.fn(),
}));

const {
  listActiveReflectionLettersMock,
  updateReflectionLetterActionMock,
  saveReflectionLetterMock,
  executeAIActionProposalMock,
  undoAIActionExecutionMock,
  saveProposalsMock,
  saveExecutionMock,
  readAllExecutionsMock,
  updateProposalStatusMock,
  updateDeviceSettingsMock,
} = vi.hoisted(() => ({
  listActiveReflectionLettersMock: vi.fn(async () => []),
  updateReflectionLetterActionMock: vi.fn(async () => ({ changed: true })),
  saveReflectionLetterMock: vi.fn(async () => ({ letter: undefined, letters: [], created: false })),
  executeAIActionProposalMock: vi.fn(),
  undoAIActionExecutionMock: vi.fn(),
  saveProposalsMock: vi.fn(async () => []),
  saveExecutionMock: vi.fn(async () => []),
  readAllExecutionsMock: vi.fn(async () => []),
  updateProposalStatusMock: vi.fn(async () => []),
  updateDeviceSettingsMock: vi.fn(async () => ({})),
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
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) {
          return new RealDate('2026-03-16T10:00:00.000Z');
        }
        return new RealDate(...args);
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
    // 查看周为 03-16~03-22，锚点 = min(03-22, 今天03-16) = 03-16 → 窗口 03-10 ~ 03-16。
    expect(launcher.textContent).toContain('2026-03-10 至 2026-03-16');
    expect(screen.getByTestId('weekly-reflection-launch-conversation')).toBeEnabled();
    const footer = launcher.querySelector('.paper-modal__footer');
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

  it('lists history letters, opens one, and confirms its action through the action bus', async () => {
    listActiveReflectionLettersMock.mockResolvedValue([createLetter()]);
    executeAIActionProposalMock.mockResolvedValue({
      proposal: { id: 'reflection-action:letter-1', status: 'executed' },
      execution: {
        id: 'execution-1',
        proposalId: 'reflection-action:letter-1',
        executedAt: '2026-03-09T09:00:00.000Z',
        executor: 'user-confirmed',
        commandName: 'task.create',
        resultSummary: '已创建任务「上周建议的行动」',
        undoAvailable: true,
        undoPayload: { kind: 'create-rollback', domain: 'task', recordId: 'task-1' },
      },
    });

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
    const actionFooter = actionModal.querySelector('.paper-modal__footer');
    expect(actionFooter).not.toBeNull();
    expect(within(actionFooter!).getByTestId('weekly-reflection-launcher-reject-action')).toBeInTheDocument();
    expect(within(actionFooter!).getByTestId('weekly-reflection-launcher-confirm-action')).toBeInTheDocument();

    fireEvent.click(within(actionFooter!).getByTestId('weekly-reflection-launcher-confirm-action'));

    await waitFor(() => {
      expect(executeAIActionProposalMock).toHaveBeenCalledTimes(1);
    });
    const input = executeAIActionProposalMock.mock.calls[0][0];
    expect(input.proposal.toolName).toBe('task.create');
    expect(input.executor).toBe('user-confirmed');
    await waitFor(() => {
      expect(updateReflectionLetterActionMock).toHaveBeenCalledWith(
        'letter-1',
        expect.objectContaining({ status: 'confirmed', actionExecutionId: 'execution-1' }),
        expect.any(String),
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
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) {
          return new RealDate(2026, 2, 16, 2, 30, 0); // 本地 2026-03-16 02:30 -> dayStartHour=4 时逻辑今天为 2026-03-15
        }
        return new RealDate(...args);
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

  it('CAL-02 & CAL-04: preserves lastPromptedDate when toggling schedule and renders generatedAt in local date', async () => {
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
            lastPromptedDate: '2026-03-15',
          },
        },
      });
    });
  });

  it('CAL-05: uses logical today rather than selected weekday when opening weekly reflection', async () => {
    class WednesdayDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) {
          return new RealDate(2026, 2, 18, 12, 0, 0); // 周三
        }
        return new RealDate(...args);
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
});

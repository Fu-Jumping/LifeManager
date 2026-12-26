import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, DietRecord, Task } from '../types';

const fs = process.getBuiltinModule('fs')!;
const path = process.getBuiltinModule('path')!;

const mocks = vi.hoisted(() => ({
  getDB: vi.fn(),
}));

vi.mock('../services/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/db')>();
  return {
    ...actual,
    getDB: mocks.getDB,
  };
});

vi.mock('./Statistics/StatisticsScene', () => ({
  default: ({ data }: { data: DBData | null }) => (
    <div data-testid="mock-statistics-scene">{data ? 'loaded' : 'empty'}</div>
  ),
}));

vi.mock('./Statistics/components/StatExportModal', () => ({
  default: () => null,
}));

vi.mock('../hooks/useAphorism', () => ({
  useDailyQuote: () => '保持专注',
}));

vi.mock('../services/mediaAuthorization', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/mediaAuthorization')>();
  return {
    ...actual,
    authorizeLocalMarkdownMedia: vi.fn(async (text: string) => text),
    ensureLocalMediaAuthorized: vi.fn(async () => undefined),
    useAuthorizedLocalMediaUrls: (urls: Array<string | undefined>) => urls.map(() => undefined),
    useAuthorizedLocalMediaUrl: () => undefined,
  };
});

import { formatLogicalDate } from '../utils/logicalDate';
import { DB_UPDATED_EVENT } from '../services/dbEvents';
import DailySummary from './DailySummary';
import DietTimeline from './DietRecord/components/DietTimeline';
import Statistics from './Statistics';
import HomeDailySummaryPage from './home/HomeDailySummaryPage';
import HomeDietCard from './home/HomeDietCard';
import HomeFocusCard from './home/HomeFocusCard';
import HomeGoalsCard from './home/HomeGoalsCard';
import HomeHabitsCard from './home/HomeHabitsCard';
import HomeHero from './home/HomeHero';
import HomeJournalCard from './home/HomeJournalCard';
import HomeProjectProgressCard from './home/HomeProjectProgressCard';
import HomeSleepCard from './home/HomeSleepCard';
import TaskManagerGanttView from './task-manager/components/TaskManagerGanttView';
import TaskManagerKanbanView from './task-manager/components/TaskManagerKanbanView';

const buildMinimalDB = (overrides: Partial<DBData> = {}): DBData => ({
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
  reflectionLetters: [],
  aiMemoryCards: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  settings: {
    general: { username: '测试用户', theme: 'emerald' },
    companion: {
      useCustomName: false,
      tone: 'gentle',
      nameUsage: 'balanced',
      lateNightCare: true,
      focusCare: true,
    },
    schedule: {
      startHour: 8,
      endHour: 22,
      startOfWeek: 1,
      dayStartHour: 0,
      timeFormat: '24h',
      dateFormat: 'YYYY-MM-DD',
      dateSeparator: '-',
    },
    focus: {
      defaultDuration: 25,
      allowManualEntry: true,
      pomodoro: {
        enabled: true,
        rounds: 4,
        shortBreakMinutes: 5,
        longBreakMinutes: 15,
        sets: 1,
        autoStartNext: false,
      },
      sounds: { enabled: true, volume: 50 },
      display: {
        clockMode: 'timer',
        clockHourCycle: '24h',
        showClockSeconds: false,
        fontFamily: 'system',
        timeSize: 'normal',
      },
    },
    notifications: {
      dailySummary: { enabled: false, time: '21:00' },
      focusReminder: { enabled: false, interval: 60 },
    },
    interface: { showSplashScreen: false, closeAction: 'tray' },
    diet: { dailyWaterGoal: 2000 },
    dailySummary: {
      sections: {
        sleep: true,
        focus: true,
        diet: true,
        journal: true,
        tasks: true,
        projectProgress: true,
        habits: true,
        tomorrowTasks: true,
      },
    },
    ai: {
      providerPreset: 'openai',
      enableStreaming: true,
      allowWellnessWrites: true,
    },
  },
  ...overrides,
});

const makeTask = (idx: number, overrides: Partial<Task> = {}): Task => ({
  id: `task-${idx}`,
  title: `任务 ${idx}`,
  status: 'todo',
  planDate: '2026-05-10',
  startDate: '2026-05-10',
  endDate: '2026-05-12',
  dateMode: 'single',
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-05-10T08:00:00.000Z',
  updatedAt: '2026-05-10T08:00:00.000Z',
  ...overrides,
});

const makeDietRecord = (idx: number): DietRecord => ({
  id: `diet-${idx}`,
  date: '2026-05-10',
  time: `${String(Math.floor(idx / 4) % 24).padStart(2, '0')}:${String((idx * 5) % 60).padStart(2, '0')}`,
  type: 'snack',
  name: `餐食记录 ${idx}`,
  tags: ['homemade'],
  createdAt: '2026-05-10T08:00:00.000Z',
  updatedAt: '2026-05-10T08:00:00.000Z',
});

describe('Batch 2F AUD-125 (DailySummary), AUD-127, AUD-128 & AUD-130', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getDB.mockResolvedValue(buildMinimalDB());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('AUD-125: DailySummary does not statically import heavy export capture/render modules', () => {
    const src = fs.readFileSync(path.resolve(process.cwd(), 'src/pages/DailySummary.tsx'), 'utf8');
    expect(src).not.toMatch(/^import\s+[\s\S]*from\s+['"]\.\.\/utils\/exportCapture['"]/m);
    expect(src).not.toMatch(/^import\s+[\s\S]*from\s+['"]\.\.\/utils\/exportRender['"]/m);
    expect(src).not.toMatch(/^import\s+[\s\S]*from\s+['"]\.\.\/utils\/defaultExportPathFlow['"]/m);
  });

  it('AUD-127: Statistics ignores unrelated DB_UPDATED_EVENT keys and debounces relevant reloads by 250ms', async () => {
    render(<Statistics />);
    await waitFor(() => expect(mocks.getDB).toHaveBeenCalledTimes(1));

    vi.useFakeTimers();
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'aiChatMessages' } }));
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'aiChatSessions' } }));
    });
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
    expect(mocks.getDB).toHaveBeenCalledTimes(1);

    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'tasks' } }));
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { key: 'habits' } }));
    });
    // Debounced at 250ms: still 1 before 250ms.
    expect(mocks.getDB).toHaveBeenCalledTimes(1);
    await act(async () => {
      vi.advanceTimersByTime(260);
    });
    expect(mocks.getDB).toHaveBeenCalledTimes(2);
  });

  it('AUD-127: DailySummary debounces journal content AI context updates and Home cards are React.memo-wrapped', async () => {
    const memoSymbol = Symbol.for('react.memo');
    for (const Component of [
      HomeDailySummaryPage,
      HomeHero,
      HomeGoalsCard,
      HomeHabitsCard,
      HomeFocusCard,
      HomeDietCard,
      HomeSleepCard,
      HomeJournalCard,
      HomeProjectProgressCard,
    ]) {
      expect((Component as unknown as { $$typeof?: symbol }).$$typeof).toBe(memoSymbol);
    }

    const today = formatLogicalDate(new Date(), 0);
    const onAIContextStateChange = vi.fn();
    const db = buildMinimalDB({
      journals: {
        [today]: {
          date: today,
          lifeLog: '初始日志',
          updatedAt: '2026-05-10T08:00:00.000Z',
        },
      },
    });
    mocks.getDB.mockResolvedValue(db);

    render(<DailySummary onAIContextStateChange={onAIContextStateChange} />);
    await waitFor(() =>
      expect(onAIContextStateChange).toHaveBeenCalledWith(
        expect.objectContaining({ summary: expect.stringContaining('已写 4 字') }),
      ),
    );
    const countAfterReady = onAIContextStateChange.mock.calls.length;

    const editable = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('.block-editor-content [contenteditable="true"]');
      expect(node).not.toBeNull();
      return node!;
    });

    vi.useFakeTimers();
    act(() => {
      editable.innerHTML = '键入第一';
      fireEvent.input(editable);
      editable.innerHTML = '键入第二字';
      fireEvent.input(editable);
    });

    // Content-only edits must NOT fire synchronously on each keystroke.
    expect(onAIContextStateChange).toHaveBeenCalledTimes(countAfterReady);

    await act(async () => {
      vi.advanceTimersByTime(420);
    });
    expect(onAIContextStateChange.mock.calls.length).toBeGreaterThan(countAfterReady);
    expect(onAIContextStateChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ summary: expect.stringContaining('已写 5 字') }),
    );
  });

  it('AUD-128: uses lightweight paper-noise-tile.png instead of SVG feTurbulence / mix-blend-mode and removes SplashScreen will-change', () => {
    const root = process.cwd();
    const tilePath = path.join(root, 'src/assets/paper-noise-tile.png');
    expect(fs.existsSync(tilePath)).toBe(true);
    expect(fs.statSync(tilePath).size).toBeLessThan(6 * 1024);

    const indexCss = fs.readFileSync(path.join(root, 'src/index.css'), 'utf8');
    expect(indexCss).toContain('paper-noise-tile.png');
    expect(indexCss).not.toContain('feTurbulence');
    expect(indexCss).not.toContain('mix-blend-mode: overlay');

    const splashCss = fs.readFileSync(path.join(root, 'src/components/SplashScreen.css'), 'utf8');
    expect(splashCss).not.toContain('will-change');
    expect(splashCss).not.toContain('blur(');
  });

  it('AUD-130: TaskManagerKanbanView, TaskManagerGanttView, and DietTimeline window large lists cleanly', async () => {
    // 1. TaskManagerKanbanView: 100 todo tasks -> badge 100, 40 rendered + load more, selectedTaskId #85 auto-expands.
    const tasks100 = Array.from({ length: 100 }, (_, idx) => makeTask(idx + 1));
    const { rerender } = render(
      <TaskManagerKanbanView
        tasks={tasks100}
        groupBy="status"
        logicalDate="2026-05-10"
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDragEnd={vi.fn()}
        onAddTask={vi.fn()}
      />,
    );

    expect(screen.getByTestId('task-manager-kanban-count-todo')).toHaveTextContent('100');
    const todoCol = screen.getByTestId('task-kanban-column-todo');
    expect(todoCol.querySelectorAll('[data-testid^="task-card-"], .task-manager-kanban__card, [data-rbd-draggable-id], [data-rfd-draggable-id]').length).toBeLessThanOrEqual(40);
    const kanbanLoadMore = screen.getByTestId('task-kanban-load-more-todo');
    expect(kanbanLoadMore).toHaveTextContent('60');

    fireEvent.click(kanbanLoadMore);
    expect(screen.getByTestId('task-kanban-load-more-todo')).toHaveTextContent('20');

    rerender(
      <TaskManagerKanbanView
        tasks={tasks100}
        groupBy="status"
        logicalDate="2026-05-10"
        selectedTaskId="task-95"
        onEdit={vi.fn()}
        onView={vi.fn()}
        onDragEnd={vi.fn()}
        onAddTask={vi.fn()}
      />,
    );
    expect(todoCol).toHaveTextContent('任务 95');

    // 2. TaskManagerGanttView: horizontal column windowing reduces rendered header day cells when viewportWidth > 0.
    const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('task-manager-gantt__scroll')) {
          return 380;
        }
        return originalClientWidth?.get ? originalClientWidth.get.call(this) : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get(this: HTMLElement) {
        if (this.classList.contains('task-manager-gantt__scroll')) {
          return 400;
        }
        return originalClientHeight?.get ? originalClientHeight.get.call(this) : 0;
      },
    });
    try {
      const { container } = render(
        <TaskManagerGanttView
          tasks={[makeTask(1)]}
          logicalDate="2026-05-10"
          onView={vi.fn()}
        />,
      );
      const headerDays = container.querySelectorAll('.task-manager-gantt__header-day');
      expect(headerDays.length).toBeGreaterThan(0);
      expect(headerDays.length).toBeLessThan(32);
    } finally {
      if (originalClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
      } else {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientWidth;
      }
      if (originalClientHeight) {
        Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
      } else {
        delete (HTMLElement.prototype as unknown as Record<string, unknown>).clientHeight;
      }
    }

    // 3. DietTimeline: 60 same-day records -> 40 rows initially + load more reveals all 60.
    const records60 = Array.from({ length: 60 }, (_, idx) => makeDietRecord(idx + 1));
    mocks.getDB.mockResolvedValue(buildMinimalDB({ dietRecords: records60 }));

    render(<DietTimeline date="2026-05-10" />);
    await waitFor(() => expect(screen.getAllByTestId('diet-timeline-row')).toHaveLength(40));
    const dietLoadMore = screen.getByTestId('diet-timeline-load-more');
    expect(dietLoadMore).toHaveTextContent('20');

    fireEvent.click(dietLoadMore);
    await waitFor(() => expect(screen.getAllByTestId('diet-timeline-row')).toHaveLength(60));
  });
});

import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, ProgressRecord, Task } from '../../types';
import ProjectCompanion from './index';

const getDB = vi.fn();
const updateDB = vi.fn();
let database: Partial<DBData>;

vi.mock('../../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: (...args: unknown[]) => getDB(...args),
  updateDB: (...args: unknown[]) => updateDB(...args),
  replaceAllData: vi.fn(),
}));

vi.mock('../HabitTracker', () => ({
  default: ({ embedded }: { embedded?: boolean }) => (
    <div data-testid="project-companion-habit-panel" data-embedded={String(embedded)}>HabitTracker</div>
  ),
}));

vi.mock('../CountdownTimer', () => ({
  default: ({ embedded, active }: { embedded?: boolean; active?: boolean }) => (
    <div
      data-testid="project-companion-countdown-panel"
      data-embedded={String(embedded)}
      data-active={String(active)}
    >
      CountdownTimer
    </div>
  ),
}));

vi.mock('../../components/TaskEditModal', () => ({
  default: () => <div data-testid="project-companion-task-edit-modal">TaskEditModal</div>,
}));

vi.mock('../../components/ProgressTaskInfoModal', () => ({
  default: () => <div data-testid="project-companion-task-info-modal">ProgressTaskInfoModal</div>,
}));

const projectTask = (title: string): Task => ({
  id: title,
  title,
  status: 'todo',
  dateMode: 'progress',
  startDate: '2026-08-01',
  endDate: '2026-08-31',
  projectMeta: { kind: 'stage', status: 'in_progress' },
  progressConfig: { type: 'count', total: 10, unit: '次', currentCount: 2 },
  isDailyPlan: false,
  timeSpent: 0,
  createdAt: '2026-08-01T00:00:00.000Z',
  updatedAt: '2026-08-01T00:00:00.000Z',
});

describe('ProjectCompanion', () => {
  beforeEach(() => {
    database = {
      tasks: [projectTask('整理作品集')],
      progressRecords: [],
      habits: [],
      habitRecords: [],
      countdowns: [],
    };
    getDB.mockReset().mockImplementation(async () => database);
    updateDB.mockReset().mockImplementation(async (key: keyof DBData, value: unknown) => {
      database = { ...database, [key]: value };
      return database;
    });
  });

  it('defaults to progress and switches the three embedded panels', async () => {
    render(
      <AntdApp>
        <ProjectCompanion />
      </AntdApp>,
    );

    // 原型顶栏 tm-tablist：三段 tm-tab 以 aria-pressed 单选（原型行 24434-24438）。
    expect(screen.getByTestId('project-companion-tab-progress')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('project-companion-tab-habits')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByTestId('project-companion-tab-countdowns')).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('group', { name: '项目陪跑板块' })).toBeInTheDocument();
    expect((await screen.findAllByText('整理作品集', {}, { timeout: 5000 })).length).toBeGreaterThan(0);
    expect(screen.getByTestId('project-companion-habit-panel')).toHaveAttribute('data-embedded', 'true');
    expect(screen.getByTestId('project-companion-countdown-panel')).toHaveAttribute('data-embedded', 'true');
    expect(screen.getByTestId('project-companion-countdown-panel')).toHaveAttribute('data-active', 'false');

    fireEvent.click(screen.getByTestId('project-companion-tab-habits'));
    expect(screen.getByTestId('project-companion-tab-habits')).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByTestId('project-companion-habit-panel')).toHaveAttribute('data-embedded', 'true');

    fireEvent.click(screen.getByTestId('project-companion-tab-countdowns'));
    expect(await screen.findByTestId('project-companion-countdown-panel')).toHaveAttribute('data-embedded', 'true');
    expect(screen.getByTestId('project-companion-countdown-panel')).toHaveAttribute('data-active', 'true');
  });

  it.each([
    ['habits', 'project-companion-habit-panel'],
    ['countdowns', 'project-companion-countdown-panel'],
  ] as const)('supports the %s visual QA entry without changing the default flow', async (initialSection, testId) => {
    render(
      <AntdApp>
        <ProjectCompanion initialSection={initialSection} />
      </AntdApp>,
    );

    expect(await screen.findByTestId(testId)).toHaveAttribute('data-embedded', 'true');
  });

  it('refreshes project tasks from DB_UPDATED_EVENT without copying another data model', async () => {
    render(
      <AntdApp>
        <ProjectCompanion />
      </AntdApp>,
    );

    expect((await screen.findAllByText('整理作品集')).length).toBeGreaterThan(0);
    database = { ...database, tasks: [projectTask('完成毕业设计')] };

    act(() => {
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
        detail: { key: 'tasks', value: database.tasks },
      }));
    });

    await waitFor(() => {
      expect(screen.queryAllByText('完成毕业设计').length).toBeGreaterThan(0);
      expect(screen.queryAllByText('整理作品集')).toHaveLength(0);
    });
  });

  it('keeps non-project progress records out of the companion record flow', async () => {
    const nonProjectTask: Task = {
      ...projectTask('普通任务'),
      id: 'ordinary-task',
      dateMode: 'single',
      projectMeta: undefined,
      progressConfig: undefined,
    };
    const nonProjectRecord: ProgressRecord = {
      id: 'ordinary-record',
      taskId: nonProjectTask.id,
      date: '2026-08-05',
      unitType: 'count',
      delta: 1,
      source: 'manual',
      createdAt: '2026-08-05T00:00:00.000Z',
    };
    database = {
      ...database,
      tasks: [projectTask('整理作品集'), nonProjectTask],
      progressRecords: [nonProjectRecord],
    };

    render(
      <AntdApp>
        <ProjectCompanion />
      </AntdApp>,
    );

    expect((await screen.findAllByText('整理作品集')).length).toBeGreaterThan(0);
    expect(screen.queryByText('普通任务')).not.toBeInTheDocument();
    expect(screen.queryByText('未知项目')).not.toBeInTheDocument();
  });

  it('PRJ-01: syncs rail backdrop and auto-collapse with .pc-shell container width < 980 via ResizeObserver', async () => {
    const OriginalResizeObserver = globalThis.ResizeObserver;
    const observers: Array<{ callback: ResizeObserverCallback }> = [];
    globalThis.ResizeObserver = class {
      private callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        observers.push({ callback });
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 1440, configurable: true, writable: true });

    try {
      render(
        <AntdApp>
          <ProjectCompanion />
        </AntdApp>,
      );

      await screen.findByTestId('project-companion-pc-shell');
      const backdrop = screen.getByTestId('project-companion-rail-backdrop');
      const toggle = screen.getByTestId('project-companion-left-toggle');

      // 宽容器：左栏展开、遮罩隐藏
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(toggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');
      expect(backdrop).toHaveAttribute('hidden');

      // 容器缩小到 < 980（即使 window.innerWidth 仍是 1440）：左栏收起、遮罩保持隐藏
      act(() => {
        observers.forEach(({ callback }) => {
          callback(
            [{ contentRect: { width: 960 } } as ResizeObserverEntry],
            {} as ResizeObserver,
          );
        });
      });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left');
      expect(backdrop).toHaveAttribute('hidden');

      // 窄容器下手动展开左栏：浮层抽屉打开，遮罩立即同步显示；点击遮罩关闭
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(toggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');
      expect(backdrop).not.toHaveAttribute('hidden');

      fireEvent.click(backdrop);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(toggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left');
      expect(backdrop).toHaveAttribute('hidden');

      // 容器恢复 >= 980：左栏自动展开、遮罩隐藏
      act(() => {
        observers.forEach(({ callback }) => {
          callback(
            [{ contentRect: { width: 1024 } } as ResizeObserverEntry],
            {} as ResizeObserver,
          );
        });
      });
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(backdrop).toHaveAttribute('hidden');

      // 宽屏手动收起 -> 缩窄 -> 窄屏手动打开 -> 再拉回宽屏：必须尊重宽屏原本收起偏好
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      act(() => {
        observers.forEach(({ callback }) => {
          callback(
            [{ contentRect: { width: 900 } } as ResizeObserverEntry],
            {} as ResizeObserver,
          );
        });
      });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      expect(backdrop).not.toHaveAttribute('hidden');
      act(() => {
        observers.forEach(({ callback }) => {
          callback(
            [{ contentRect: { width: 1080 } } as ResizeObserverEntry],
            {} as ResizeObserver,
          );
        });
      });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
      expect(backdrop).toHaveAttribute('hidden');
    } finally {
      globalThis.ResizeObserver = OriginalResizeObserver;
      Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true, writable: true });
    }
  });

  it('PRJ-01: falls back cleanly when ResizeObserver is unavailable', async () => {
    const OriginalResizeObserver = globalThis.ResizeObserver;
    const originalInnerWidth = window.innerWidth;
    (globalThis as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver = undefined;
    Object.defineProperty(window, 'innerWidth', { value: 900, configurable: true, writable: true });

    try {
      render(
        <AntdApp>
          <ProjectCompanion />
        </AntdApp>,
      );

      await screen.findByTestId('project-companion-pc-shell');
      expect(screen.getByTestId('project-companion-left-toggle')).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('project-companion-rail-backdrop')).toHaveAttribute('hidden');
    } finally {
      globalThis.ResizeObserver = OriginalResizeObserver;
      Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true, writable: true });
    }
  });

  it('supports keyboard ArrowLeft/ArrowRight navigation on tablist and closes narrow rail on Escape', async () => {
    const OriginalResizeObserver = globalThis.ResizeObserver;
    (globalThis as unknown as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver = undefined;
    const originalInnerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', { value: 900, configurable: true, writable: true });

    try {
      render(
        <AntdApp>
          <ProjectCompanion />
        </AntdApp>,
      );

      await screen.findByTestId('project-companion-pc-shell');
      const tablist = screen.getByRole('group', { name: '项目陪跑板块' });
      const progressTab = screen.getByTestId('project-companion-tab-progress');
      progressTab.focus();

      fireEvent.keyDown(tablist, { key: 'ArrowRight' });
      expect(screen.getByTestId('project-companion-tab-habits')).toHaveAttribute('aria-pressed', 'true');
      expect(document.activeElement).toBe(screen.getByTestId('project-companion-tab-habits'));

      fireEvent.keyDown(tablist, { key: 'ArrowLeft' });
      expect(progressTab).toHaveAttribute('aria-pressed', 'true');
      expect(document.activeElement).toBe(progressTab);

      // 窄屏打开抽屉后按 Escape 自动收起
      const toggle = screen.getByTestId('project-companion-left-toggle');
      fireEvent.click(toggle);
      expect(toggle).toHaveAttribute('aria-expanded', 'true');
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(toggle).toHaveAttribute('aria-expanded', 'false');
    } finally {
      globalThis.ResizeObserver = OriginalResizeObserver;
      Object.defineProperty(window, 'innerWidth', { value: originalInnerWidth, configurable: true, writable: true });
    }
  });

  it('shows interactive undo toast after one-click +1 advance and reverts progress on click', async () => {
    database = {
      tasks: [projectTask('整理作品集')],
      progressRecords: [
        {
          id: 'seed-rec-1',
          taskId: '整理作品集',
          date: '2026-08-01',
          unitType: 'count',
          delta: 2,
          source: 'manager',
          createdAt: '2026-08-01T08:00:00.000Z',
        },
      ],
      habits: [],
      habitRecords: [],
      countdowns: [],
    };

    render(
      <AntdApp>
        <ProjectCompanion />
      </AntdApp>,
    );

    const quickBtn = await screen.findByTestId('project-companion-quick-advance-整理作品集');
    expect(quickBtn).toHaveTextContent('+1 次');
    fireEvent.click(quickBtn);

    const undoBtn = await screen.findByTestId('project-companion-toast-action');
    expect(undoBtn).toHaveTextContent('撤销');
    expect(screen.getByTestId('project-companion-toast')).toHaveClass('is-interactive');
    expect(database.tasks?.[0]?.progressConfig?.currentCount).toBe(3);

    fireEvent.click(undoBtn);
    await waitFor(() => {
      expect(database.tasks?.[0]?.progressConfig?.currentCount).toBe(2);
      expect(screen.getByTestId('project-companion-toast')).toHaveTextContent('已撤销「整理作品集」的本次推进');
    });
  });

  it('PC-10: dismisses interactive undo toast instead of freezing on screen when undo fails or returns changed=false', async () => {
    database = {
      tasks: [projectTask('整理作品集')],
      progressRecords: [],
      habits: [],
      habitRecords: [],
      countdowns: [],
    };

    render(
      <AntdApp>
        <ProjectCompanion />
      </AntdApp>,
    );

    const quickBtn = await screen.findByTestId('project-companion-quick-advance-整理作品集');
    fireEvent.click(quickBtn);

    const undoBtn = await screen.findByTestId('project-companion-toast-action');
    const toast = screen.getByTestId('project-companion-toast');
    expect(toast).toHaveClass('is-show', 'is-interactive');

    // 模拟待撤销的记录已被提前软删除，使撤销操作变成 no-op（不触发新 showPcToast）
    database = {
      ...database,
      progressRecords: (database.progressRecords ?? []).map((record) => ({
        ...record,
        deletedAt: '2026-08-01T09:00:00.000Z',
      })),
    };

    fireEvent.click(undoBtn);
    await waitFor(() => {
      expect(toast).not.toHaveClass('is-show');
      expect(toast).not.toHaveClass('is-interactive');
    });

    // 再次推进，模拟撤销写入失败（updateDB reject）同样正常收起轻提示，不永久卡死
    fireEvent.click(quickBtn);
    const undoBtn2 = await screen.findByTestId('project-companion-toast-action');
    expect(toast).toHaveClass('is-show');

    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    updateDB.mockRejectedValueOnce(new Error('sqlite busy'));
    try {
      fireEvent.click(undoBtn2);
      await waitFor(() => {
        expect(toast).not.toHaveClass('is-show');
      });
    } finally {
      consoleSpy.mockRestore();
    }
  });
});

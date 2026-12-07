import '@testing-library/jest-dom';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DBData, ProgressRecord, Task } from '../../types';
import ProjectCompanion from './index';

const getDB = vi.fn();
let database: Partial<DBData>;

vi.mock('../../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: (...args: unknown[]) => getDB(...args),
  updateDB: vi.fn(),
  replaceAllData: vi.fn(),
  applySyncRecords: vi.fn(),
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
});

import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { setTaskPlanDateMock, getDBMock } = vi.hoisted(() => ({
  setTaskPlanDateMock: vi.fn(),
  getDBMock: vi.fn(),
}));

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: getDBMock,
}));

vi.mock('../commands/tasks', () => ({
  saveTask: vi.fn(),
  patchTask: vi.fn(),
  setTaskPlanDate: setTaskPlanDateMock,
}));

import TomorrowPlanningModal from './TomorrowPlanningModal';

if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
}

describe('TomorrowPlanningModal Wave 1 (A-04)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('carries over today unfinished regular tasks to tomorrow and opens task manager', async () => {
    const todayTask = {
      id: 't-today-1',
      title: '整理周报草稿',
      status: 'todo' as const,
      scene: 'work' as const,
      quadrant: 'q1' as const,
      dateMode: 'single' as const,
      planDate: '2026-12-27',
      isDailyPlan: true,
      createdAt: '2026-12-27T01:00:00.000Z',
    };
    const db = {
      tasks: [todayTask],
      taskOccurrences: [],
      settings: {
        schedule: {
          dayStartHour: 0,
          startOfWeek: 1,
        },
      },
    };
    getDBMock.mockResolvedValue(db);
    setTaskPlanDateMock.mockResolvedValue({
      tasks: [{ ...todayTask, planDate: '2026-12-28' }],
    });

    const onCancel = vi.fn();
    const onOpenTaskManager = vi.fn();

    render(
      <AntdApp>
        <TomorrowPlanningModal
          visible
          targetDate="2026-12-28"
          onCancel={onCancel}
          onSuccess={vi.fn()}
          onOpenTaskManager={onOpenTaskManager}
        />
      </AntdApp>,
    );

    const carryBtn = await screen.findByTestId('tomorrow-plan-carry-btn');
    await waitFor(() => expect(carryBtn).not.toBeDisabled());
    expect(carryBtn).toHaveTextContent('顺延今日未完成 (1)');

    fireEvent.click(carryBtn);
    await waitFor(() => {
      expect(setTaskPlanDateMock).toHaveBeenCalledWith('t-today-1', '2026-12-28');
    });

    fireEvent.click(screen.getByTestId('tomorrow-plan-go-tm'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onOpenTaskManager).toHaveBeenCalledTimes(1);
  });

  it('ignores rapid double-click on carry-over button via synchronous in-flight guard', async () => {
    const todayTask = {
      id: 't-today-dbl',
      title: '防重复顺延任务',
      status: 'todo' as const,
      scene: 'work' as const,
      quadrant: 'q1' as const,
      dateMode: 'single' as const,
      planDate: '2026-12-27',
      isDailyPlan: true,
      createdAt: '2026-12-27T01:00:00.000Z',
    };
    getDBMock.mockResolvedValue({
      tasks: [todayTask],
      taskOccurrences: [],
      settings: { schedule: { dayStartHour: 0, startOfWeek: 1 } },
    });

    let resolveCarry!: (val: { tasks: unknown[] }) => void;
    setTaskPlanDateMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveCarry = resolve;
      }),
    );

    render(
      <AntdApp>
        <TomorrowPlanningModal
          visible
          targetDate="2026-12-28"
          onCancel={vi.fn()}
          onSuccess={vi.fn()}
        />
      </AntdApp>,
    );

    const carryBtn = await screen.findByTestId('tomorrow-plan-carry-btn');
    await waitFor(() => expect(carryBtn).not.toBeDisabled());

    fireEvent.click(carryBtn);
    fireEvent.click(carryBtn);
    expect(setTaskPlanDateMock).toHaveBeenCalledTimes(1);

    resolveCarry({ tasks: [{ ...todayTask, planDate: '2026-12-28' }] });
    await waitFor(() => expect(setTaskPlanDateMock).toHaveBeenCalledTimes(1));
  });
});

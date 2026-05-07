import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TaskManager from './TaskManager';
import { getDB } from '../services/db';

vi.mock('../services/db', () => ({
  getDB: vi.fn(),
  updateDB: vi.fn(async (_key: string, value: unknown) => value),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

global.ResizeObserver = class ResizeObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
};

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

const buildDB = (overrides: Record<string, unknown> = {}) => ({
  tasks: [
    {
      id: 'task-1',
      title: '复习高数第一章',
      status: 'todo',
      createdAt: '2026-04-19T08:00:00.000Z',
      updatedAt: '2026-04-19T08:00:00.000Z',
      isDailyPlan: false,
      timeSpent: 0,
      startDate: '2026-04-19',
      planDate: '2026-04-19',
      scene: 'study',
    },
  ],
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
    general: {},
    schedule: { startOfWeek: 1 },
    focus: {},
    notifications: {},
    interface: {},
    diet: {},
  },
  ...overrides,
});

describe('TaskManager legacy AI entry cleanup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('does not render pending-memory reminder in task manager when pending memory cards exist', async () => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildDB({
        aiMemoryCards: [
          {
            id: 'memory-1',
            status: 'pending',
            title: '每天晚间先做轻任务热身',
            summary: '先做轻任务降低启动阻力',
            kind: 'effective_method',
            confidence: 0.76,
            riskLevel: 'low',
            sourceRefs: [],
            createdAt: '2026-04-19T08:00:00.000Z',
            updatedAt: '2026-04-19T08:00:00.000Z',
            deletedAt: null,
            lastConfirmedAt: null,
            lastUsedAt: null,
          },
        ],
      }),
    );

    render(
      <AntdApp>
        <TaskManager />
      </AntdApp>,
    );

    await screen.findByRole('button', { name: /新建任务/ });

    expect(screen.queryByTestId('task-manager-pending-memory-reminder')).not.toBeInTheDocument();
    expect(screen.queryByTestId('task-manager-pending-memory-ai-button')).not.toBeInTheDocument();
  });

  it('does not render legacy AI toolbar entries even when study tasks exist', async () => {
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildDB({
        tasks: [
          {
            id: 'task-study-1',
            title: '复习高数第一章',
            status: 'todo',
            createdAt: '2026-04-19T08:00:00.000Z',
            updatedAt: '2026-04-19T08:00:00.000Z',
            isDailyPlan: false,
            timeSpent: 0,
            startDate: '2026-04-21',
            planDate: '2026-04-21',
            scene: 'study',
          },
          {
            id: 'task-study-2',
            title: '提交数据库作业',
            status: 'todo',
            createdAt: '2026-04-19T08:00:00.000Z',
            updatedAt: '2026-04-19T08:00:00.000Z',
            isDailyPlan: false,
            timeSpent: 0,
            startDate: '2026-04-22',
            planDate: '2026-04-22',
            scene: 'study',
          },
        ],
      }),
    );

    render(
      <AntdApp>
        <TaskManager />
      </AntdApp>,
    );

    await screen.findByRole('button', { name: /新建任务/ });

    expect(screen.queryByTestId('task-manager-ai-entry')).not.toBeInTheDocument();
    expect(screen.queryByTestId('task-manager-ai-overdue-entry')).not.toBeInTheDocument();
    expect(screen.queryByTestId('task-manager-ai-study-entry')).not.toBeInTheDocument();
  });
});

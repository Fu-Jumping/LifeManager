import '@testing-library/jest-dom';
import { fireEvent, render, screen } from '@testing-library/react';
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

describe('TaskManager pending-memory reminder', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders pending-memory reminder in task manager when pending memory cards exist', async () => {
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

    expect(await screen.findByTestId('task-manager-pending-memory-reminder')).toBeInTheDocument();
    expect(screen.getByTestId('task-manager-pending-memory-ai-button')).toBeInTheDocument();
  });

  it('opens AI with pending-memory context from task manager reminder', async () => {
    const onOpenAIAssistant = vi.fn();
    (getDB as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(
      buildDB({
        aiMemoryCards: [
          {
            id: 'memory-2',
            status: 'pending',
            title: '早课前至少预留20分钟',
            summary: '避免卡着时间出门',
            kind: 'routine',
            confidence: 0.72,
            riskLevel: 'medium',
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
        <TaskManager onOpenAIAssistant={onOpenAIAssistant} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('task-manager-pending-memory-ai-button'));

    expect(onOpenAIAssistant).toHaveBeenCalledTimes(1);
    const firstRequest = onOpenAIAssistant.mock.calls[0][0];
    expect(firstRequest).toEqual(expect.objectContaining({
      source: 'task-manager',
      currentPage: 'task-manager',
      sourceState: expect.objectContaining({
        activeView: 'table',
        activeDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      }),
    }));
    expect(firstRequest.suggestedInput).toContain('待确认记忆');
    expect(firstRequest.contextSummary).toContain('当前入口：待确认记忆补全');
    expect(firstRequest.contextSummary).toContain('待确认记忆');
  });

  it('opens AI study entry with academic coaching-oriented context and prompt', async () => {
    const onOpenAIAssistant = vi.fn();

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
        <TaskManager onOpenAIAssistant={onOpenAIAssistant} />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('task-manager-ai-study-entry'));

    expect(onOpenAIAssistant).toHaveBeenCalledTimes(1);
    const request = onOpenAIAssistant.mock.calls[0][0];
    expect(request).toEqual(expect.objectContaining({
      source: 'task-manager',
      currentPage: 'task-manager',
      sourceState: expect.objectContaining({
        activeView: 'table',
        activeDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      }),
    }));
    expect(request.contextSummary).toContain('学习任务');
    expect(request.contextSummary).toContain('当前入口：学习推进');
    expect(request.suggestedInput).toContain('课程推进建议');
    expect(request.suggestedInput).toContain('复习拆解候选');
    expect(request.suggestedInput).toContain('考试/作业提醒草稿');
  });
});

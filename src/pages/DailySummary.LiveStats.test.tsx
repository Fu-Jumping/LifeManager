import { render, screen, waitFor, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import DailySummary from './DailySummary';

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation(query => ({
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

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('DailySummary 今日统计随数据更新', () => {
  // 首页统计已迁移为 Hero 指标卡（专注时长/完成计划），这里按指标卡读取数值。
  const getMetricValue = (label: string): string | null => {
    const metrics = screen.getByTestId('home-summary-metrics');
    const metric = Array.from(metrics.querySelectorAll('.lm-home-metric')).find(
      (item) => item.querySelector('.lm-home-metric__label')?.textContent === label,
    );
    return metric?.querySelector('.lm-home-metric__value')?.textContent ?? null;
  };
  beforeEach(() => {
    const today = dayjs().format('YYYY-MM-DD');
    const nowIso = new Date().toISOString();

    const db: any = {
      tasks: [
        {
          id: 't1',
          title: '任务A',
          status: 'todo',
          isDailyPlan: true,
          planDate: today,
          timeSpent: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
        {
          id: 't2',
          title: '任务B',
          status: 'completed',
          isDailyPlan: true,
          planDate: today,
          timeSpent: 0,
          createdAt: nowIso,
          updatedAt: nowIso,
        },
      ],
      habits: [],
      habitRecords: [],
      focusLogs: [
        { id: 'f1', date: today, startTime: '09:00', endTime: '09:30', duration: 30, tag: '专注' },
        { id: 'f2', date: today, startTime: '10:00', endTime: '10:20', duration: 20, tag: '专注' },
      ],
      countdowns: [],
      journals: {},
      dailyStats: [],
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };
  });

  it('专注时长与任务完成数随 focusLogs/tasks 更新', async () => {
    render(<DailySummary />);

    await screen.findByTestId('home-summary-metrics');
    expect(getMetricValue('专注时长')).toBe('50min');
    expect(getMetricValue('完成计划')).toBe('1/2');

    const today = dayjs().format('YYYY-MM-DD');

    act(() => {
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', { detail: { key: 'focusLogs', value: [
        { id: 'f1', date: today, startTime: '09:00', endTime: '09:30', duration: 30, tag: '专注' },
      ] } }));

      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', { detail: { key: 'tasks', value: [
        {
          id: 't1',
          title: '任务A',
          status: 'todo',
          isDailyPlan: true,
          planDate: today,
          timeSpent: 0,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          deletedAt: new Date().toISOString(),
        },
        {
          id: 't2',
          title: '任务B',
          status: 'completed',
          isDailyPlan: true,
          planDate: today,
          timeSpent: 0,
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ] } }));
    });

    await waitFor(() => {
      expect(getMetricValue('专注时长')).toBe('30min');
      expect(getMetricValue('完成计划')).toBe('1/1');
    });
  });
});

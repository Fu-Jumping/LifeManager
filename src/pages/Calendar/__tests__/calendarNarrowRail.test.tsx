import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CalendarPage from '../index';

vi.mock('../components/WeekView', () => ({
  default: () => <div data-testid="calendar-week-view" />,
}));
vi.mock('../../../components/TaskEditModal', () => ({ default: () => null }));
vi.mock('../../../components/TaskInfoModal', () => ({ default: () => null }));
vi.mock('../../../components/ProgressTaskInfoModal', () => ({ default: () => null }));
vi.mock('../components/CourseEditModal', () => ({ default: () => null }));
vi.mock('../components/CourseDetailModal', () => ({ default: () => null }));
vi.mock('../components/SemesterConfigModal', () => ({ default: () => null }));
vi.mock('../components/WeeklyReviewModal', () => ({ default: () => null }));

describe('CalendarPage narrow (<980px) left rail auto-collapse and wide restore', () => {
  const OriginalRO = globalThis.ResizeObserver;
  const origRect = HTMLElement.prototype.getBoundingClientRect;
  let currentWidth = 1280;
  let observers: Array<{ callback: ResizeObserverCallback }> = [];

  const resizeShell = (width: number) => {
    currentWidth = width;
    act(() => {
      observers.forEach(({ callback }) => {
        callback([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver);
      });
    });
  };

  beforeEach(() => {
    localStorage.clear();
    currentWidth = 1280;
    observers = [];

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => ({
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
          companion: { useCustomName: false, tone: 'gentle', nameUsage: 'balanced', lateNightCare: true, focusCare: true },
          schedule: { startHour: 8, endHour: 22, startOfWeek: 1, dayStartHour: 4, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
          focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
          notifications: { dailySummary: { enabled: false, time: '20:00' }, focusReminder: { enabled: false, interval: 30 } },
          interface: { showSplashScreen: false, closeAction: 'ask' },
          diet: { dailyWaterGoal: 2000 },
        },
      })),
    } as unknown as Window['electronAPI'];

    HTMLElement.prototype.getBoundingClientRect = function mockCalRect() {
      if (this.id === 'page-calendar') {
        return {
          x: 0, y: 0, top: 0, bottom: 800, left: 0, right: currentWidth, width: currentWidth, height: 800, toJSON: () => ({}),
        } as DOMRect;
      }
      return origRect.call(this);
    };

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
  });

  afterEach(() => {
    globalThis.ResizeObserver = OriginalRO;
    HTMLElement.prototype.getBoundingClientRect = origRect;
  });

  it('auto-collapses below 980px and preserves wide open/collapsed preference when widening back', async () => {
    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    const toggle = await screen.findByRole('button', { name: '切换侧边日期与待排栏' });
    const backdrop = document.getElementById('cal-rail-backdrop') as HTMLElement;

    // 宽屏默认展开 -> 缩窄自动折叠 -> 拉宽恢复展开
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    resizeShell(880);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(backdrop).toHaveAttribute('hidden');

    // 窄屏临时展开再点遮罩关闭
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(backdrop).not.toHaveAttribute('hidden');
    fireEvent.click(backdrop);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');

    resizeShell(1280);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');

    // 宽屏主动收起 -> 缩窄 -> 窄屏手动打开 -> 拉回宽屏保持收起
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    resizeShell(880);
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    resizeShell(1280);
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
});

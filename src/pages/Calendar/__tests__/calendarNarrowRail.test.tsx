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

  it('auto-collapses right inspector when shrinking below 980px, restores on widen, and does not reopen if explicitly closed', async () => {
    render(
      <AntdApp>
        <CalendarPage />
      </AntdApp>,
    );

    const overviewBtn = await screen.findByRole('button', { name: '本周概览' });
    const inspector = document.getElementById('cal-inspector') as HTMLElement;
    const scrim = document.getElementById('cal-scrim') as HTMLElement;

    // 宽屏打开右检查器 -> 缩窄到 < 980px 自动收起并隐藏遮罩 -> 拉回宽屏自动恢复
    fireEvent.click(overviewBtn);
    expect(inspector).toHaveClass('is-open');
    expect(scrim).toHaveClass('is-on');

    resizeShell(880);
    expect(inspector).not.toHaveClass('is-open');
    expect(scrim).not.toHaveClass('is-on');

    resizeShell(1280);
    expect(inspector).toHaveClass('is-open');
    expect(scrim).toHaveClass('is-on');

    // 缩窄自动收起后，在窄窗手动打开再主动关闭 -> 拉回宽屏不得误弹
    resizeShell(880);
    expect(inspector).not.toHaveClass('is-open');
    fireEvent.click(overviewBtn);
    expect(inspector).toHaveClass('is-open');
    fireEvent.click(scrim);
    expect(inspector).not.toHaveClass('is-open');
    resizeShell(1280);
    expect(inspector).not.toHaveClass('is-open');

    // 宽屏主动关闭 -> 缩窄 -> 拉宽，仍保持关闭
    fireEvent.click(overviewBtn);
    expect(inspector).toHaveClass('is-open');
    fireEvent.click(overviewBtn);
    expect(inspector).not.toHaveClass('is-open');
    resizeShell(880);
    resizeShell(1280);
    expect(inspector).not.toHaveClass('is-open');
  });

  it('auto-collapses right inspector opened inside <980px on smooth >=80px shrink without reopening on widen, and ignores small jitter', async () => {
    const origInnerWidth = window.innerWidth;
    try {
      currentWidth = 960;
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1200 });

      render(
        <AntdApp>
          <CalendarPage />
        </AntdApp>,
      );

      const overviewBtn = await screen.findByRole('button', { name: '本周概览' });
      const inspector = document.getElementById('cal-inspector') as HTMLElement;

      fireEvent.click(overviewBtn);
      expect(inspector).toHaveClass('is-open');

      resizeShell(920);
      expect(inspector).toHaveClass('is-open');
      resizeShell(880);
      expect(inspector).not.toHaveClass('is-open');
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 872 });
      resizeShell(788);
      expect(inspector).not.toHaveClass('is-open');

      // 拉宽到 1280px 不得误自动弹回（窄窗内临时打开被缩窗收起）
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1400 });
      resizeShell(1280);
      expect(inspector).not.toHaveClass('is-open');

      // 回到 788px 重新打开后，小幅缩至 772px（16px < 80px）不误关
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 872 });
      resizeShell(788);
      fireEvent.click(overviewBtn);
      expect(inspector).toHaveClass('is-open');
      resizeShell(772);
      expect(inspector).toHaveClass('is-open');
    } finally {
      Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: origInnerWidth });
    }
  });
});

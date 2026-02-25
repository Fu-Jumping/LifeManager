import { render, screen, fireEvent, within, act } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import '@testing-library/jest-dom';
import HabitTracker from './HabitTracker';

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

describe('HabitTracker 跨界面同步', () => {
  beforeEach(() => {
    const db: any = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
    };

    (window as any).__test_db__ = db;
    (window as any).electronAPI = {
      dbRead: vi.fn(async () => (window as any).__test_db__),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        (window as any).__test_db__[key] = value;
        return (window as any).__test_db__;
      }),
    };
  });

  it('接收 habits 更新事件后界面立即展示', async () => {
    render(<HabitTracker />);

    const manageTab = await screen.findByRole('tab', { name: /习惯管理/ });
    const managePanelId = manageTab.getAttribute('aria-controls') as string;
    act(() => {
      fireEvent.click(manageTab);
    });

    expect(screen.queryByText('跑步')).not.toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new CustomEvent('lifemanager:db-updated', {
        detail: {
          key: 'habits',
          value: [{
            id: 'h1',
            title: '跑步',
            type: 'time',
            goal: 30,
            unit: '分钟',
            color: '#1677ff',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: new Date().toISOString(),
          }],
        },
      }));
    });

    const managePanel = document.getElementById(managePanelId) as HTMLElement;
    expect(managePanel).toBeTruthy();
    expect(await within(managePanel).findByText('跑步')).toBeInTheDocument();
  });
});

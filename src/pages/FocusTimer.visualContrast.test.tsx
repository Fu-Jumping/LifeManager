import React from 'react';
import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import FocusTimer from './FocusTimer';
import FocusTimerDisplayPanel from './focus-timer/FocusTimerDisplayPanel';

vi.mock('../components/FocusQuote', () => ({
  default: ({ color }: { color?: string }) => <div data-testid="focus-quote-probe" style={{ color }}>格言</div>,
}));

vi.mock('../components/SupplementaryFocusModal', () => ({
  default: () => null,
}));

vi.mock('../components/TaskEditModal', () => ({
  default: () => null,
}));

vi.mock('../components/TaskInfoModal', () => ({
  default: () => null,
}));

vi.mock('../components/ProgressTaskInfoModal', () => ({
  default: () => null,
}));

vi.mock('../components/MarkdownEditor', () => ({
  default: () => null,
}));

vi.mock('../components/media/LocalMediaThumbnail', () => ({
  default: () => null,
}));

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

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as {
    ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void };
  }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('FocusTimer visual contrast and display copy', () => {
  beforeEach(() => {
    localStorage.clear();

    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => void 0);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => void 0);

    const db = {
      tasks: [
        {
          id: 't1',
          title: '任务一',
          status: 'todo',
          startDate: '2026-05-08',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      habits: [
        {
          id: 'h1',
          title: '习惯一',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'daily' },
          archived: false,
          createdAt: new Date().toISOString(),
        },
      ],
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
      settings: {
        focus: {
          defaultDuration: 25,
          allowManualEntry: true,
          sounds: { enabled: true, volume: 50 },
        },
      },
    };

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        (db as Record<string, unknown>)[key] = value;
        return db;
      }),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses white foreground styling for non-fullscreen focus surfaces over the background image', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    const title = await screen.findByText('专注时刻');
    expect(title).toHaveStyle({ color: '#fff' });

    const subtitle = screen.getByText('保持专注，成就更好的自己');
    expect(subtitle).toHaveStyle({ color: '#fff' });

    const taskTitle = await screen.findByText('任务一');
    expect(taskTitle).toHaveStyle({ color: '#fff' });

    const habitTabLabel = screen.getByText('习惯打卡');
    expect(habitTabLabel).toHaveStyle({ color: '#fff' });

    const quote = screen.getByTestId('focus-quote-probe');
    expect(quote).toHaveStyle({ color: '#fff' });
  });

  it('uses Chinese labels in the display settings panel', () => {
    const { rerender } = render(
      <FocusTimerDisplayPanel
        clockMode="timer"
        clockFormat="HH:mm:ss"
        fontFamily="'JetBrains Mono', 'Roboto Mono', monospace"
        onClockModeChange={() => void 0}
        onClockFormatChange={() => void 0}
        onFontFamilyChange={() => void 0}
      />,
    );

    expect(screen.getByText('计时器')).toBeInTheDocument();
    expect(screen.getByText('等宽字体')).toBeInTheDocument();

    rerender(
      <FocusTimerDisplayPanel
        clockMode="clock"
        clockFormat="HH:mm:ss"
        fontFamily="'Inter', 'Helvetica Neue', Arial, sans-serif"
        onClockModeChange={() => void 0}
        onClockFormatChange={() => void 0}
        onFontFamilyChange={() => void 0}
      />,
    );

    expect(screen.getByText('时钟')).toBeInTheDocument();
    expect(screen.getByText('现代无衬线')).toBeInTheDocument();

    rerender(
      <FocusTimerDisplayPanel
        clockMode="both"
        clockFormat="HH:mm:ss"
        fontFamily="'Georgia', 'Times New Roman', serif"
        onClockModeChange={() => void 0}
        onClockFormatChange={() => void 0}
        onFontFamilyChange={() => void 0}
      />,
    );

    expect(screen.getByText('经典衬线')).toBeInTheDocument();
  });
});

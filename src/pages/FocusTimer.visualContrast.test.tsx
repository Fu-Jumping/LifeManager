import React from 'react';
import { App as AntdApp } from 'antd';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';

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

    const today = dayjs().format('YYYY-MM-DD');

    const db = {
      tasks: [
        {
          id: 't1',
          title: '任务一',
          status: 'todo',
          startDate: today,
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
        {
          id: 'h2',
          title: '计次习惯',
          type: 'count',
          goal: 3,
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

  it('renders the greenhouse focus workbench with truthful growth copy', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    const scene = await screen.findByTestId('focus-garden-scene');
    expect(scene).toBeInTheDocument();

    expect(screen.getByText('今日目标')).toBeInTheDocument();
    expect(screen.getByText('最近专注')).toBeInTheDocument();
    expect(screen.getByText('成长预览')).toBeInTheDocument();
    expect(screen.getByText('专注成就')).toBeInTheDocument();
    expect(screen.queryByText('小贴士：')).not.toBeInTheDocument();
    expect(screen.queryByText('Lv.2')).not.toBeInTheDocument();

    const startButton = screen.getByRole('button', { name: /开始专注/ });
    expect(startButton).toBeDisabled();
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

  it('keeps quick action controls on focus surfaces readable in light mode', async () => {
    const { container } = render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('tab', { name: /习惯打卡/ }));
    await screen.findByText('习惯一');
    await screen.findByText('计次习惯');

    const booleanHabitRow = screen.getByText('习惯一').closest('div')?.parentElement?.parentElement;
    const countHabitRow = screen.getByText('计次习惯').closest('div')?.parentElement?.parentElement;
    const booleanHabitButton = booleanHabitRow?.querySelector('[data-icon="check-circle"]')?.closest('button');
    const countHabitButton = countHabitRow?.querySelector('[data-icon="plus-circle"]')?.closest('button');
    const nextTrackButton = container.querySelector('[data-icon="step-forward"]')?.closest('button');

    expect(booleanHabitButton).toHaveStyle({
      background: 'transparent',
      color: '#fff',
    });
    expect(countHabitButton).toHaveStyle({
      background: 'transparent',
      color: '#fff',
    });
    expect(nextTrackButton).toHaveStyle({
      background: 'rgba(0,0,0,0.22)',
      color: '#fff',
    });

    expect(booleanHabitButton?.querySelector('[role="img"]')).toHaveStyle({
      filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.65))',
    });
    expect(countHabitButton?.querySelector('[role="img"]')).toHaveStyle({
      filter: 'drop-shadow(0 1px 2px rgba(0,0,0,0.65))',
    });
  });
});

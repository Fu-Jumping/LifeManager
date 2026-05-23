import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DailySummary from './DailySummary';
import dailySummarySource from './DailySummary.tsx?raw';
import gardenSceneSource from './daily-summary/DailySummaryGardenScene.tsx?raw';
import { ThemeContext } from '../context/ThemeContext';
import { getDB, updateDB } from '../services/db';

const GARDEN_TONE_ATTRIBUTE = ['data', 'garden', 'tone'].join('-');
const GARDEN_TONE_RESOLVER = ['resolveDailySummaryGarden', 'Tone'].join('');

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: vi.fn(),
  updateDB: vi.fn(),
}));

vi.mock('../hooks/useAphorism', () => ({ useDailyQuote: () => 'Test Quote' }));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

vi.mock('../components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
  }: {
    value: string;
    onChange: (value?: string) => void;
  }) => (
    <textarea
      aria-label="今日记录编辑器"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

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

const RealDate = Date;

const buildDB = (sections: Record<string, boolean>) => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-05-13': {
      date: '2026-05-13',
      lifeLog: '今日记录内容',
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
  settings: {
    general: { username: 'Tester', theme: 'emerald' },
    companion: {
      useCustomName: false,
      customName: '',
      tone: 'gentle',
      nameUsage: 'balanced',
      lateNightCare: true,
      focusCare: true,
    },
    schedule: {
      startHour: 8,
      endHour: 22,
      startOfWeek: 1,
      dayStartHour: 0,
      timeFormat: '24h',
      dateFormat: 'YYYY-MM-DD',
      dateSeparator: '-',
    },
    focus: {
      defaultDuration: 25,
      allowManualEntry: true,
      sounds: { enabled: true, volume: 50 },
    },
    notifications: {
      dailySummary: { enabled: false, time: '21:00' },
      focusReminder: { enabled: false, interval: 120 },
    },
    interface: { showSplashScreen: false, buttonSfxEnabled: true, closeAction: 'ask' },
    diet: { dailyWaterGoal: 2000 },
    dailySummary: { sections },
  },
});

describe('DailySummary garden stage', () => {
  beforeEach(() => {
    vi.clearAllMocks();

    const fixed = new RealDate('2026-05-13T12:00:00');
    class MockDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) return fixed;
        return new RealDate(...args);
      }
      static now() {
        return fixed.getTime();
      }
    }

    globalThis.Date = MockDate as unknown as DateConstructor;
    (updateDB as any).mockResolvedValue({});
  });

  afterEach(() => {
    globalThis.Date = RealDate;
  });

  it('renders the six-card stage semantic layout without garden tone switching', async () => {
    (getDB as any).mockResolvedValue(
      buildDB({
        sleep: true,
        focus: true,
        diet: true,
        journal: true,
        tasks: true,
        projectProgress: false,
        habits: false,
        tomorrowTasks: true,
      }),
    );

    render(
      <ThemeContext.Provider value={{ currentTheme: 'emerald', isDarkMode: false }}>
        <AntdApp>
          <DailySummary />
        </AntdApp>
      </ThemeContext.Provider>,
    );

    const gardenRoot = await screen.findByTestId('daily-summary-garden');
    const stageBoard = within(gardenRoot).getByTestId('daily-summary-stage-board');

    expect(gardenRoot).not.toHaveAttribute(GARDEN_TONE_ATTRIBUTE);
    expect(stageBoard).toHaveAttribute('data-stage-column-count', '4');
    expect(within(stageBoard).getAllByTestId('daily-summary-stage-card').map((node) => node.getAttribute('data-slot-key'))).toEqual([
      'sleep',
      'focus',
      'diet',
      'journal',
      'goals',
      'tomorrow',
    ]);
    expect(screen.queryByTestId('daily-summary-primary-stage')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-secondary-stage')).not.toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-sleep-chip')).not.toBeInTheDocument();
    expect(screen.getByTestId('daily-summary-sleep-panel')).toBeInTheDocument();
    expect(screen.getByTestId('daily-summary-diet-panel')).toBeInTheDocument();
  });

  it('does not keep garden tone plumbing in DailySummary sources', () => {
    expect(dailySummarySource).not.toContain(GARDEN_TONE_RESOLVER);
    expect(gardenSceneSource).not.toContain(GARDEN_TONE_ATTRIBUTE);
  });
});

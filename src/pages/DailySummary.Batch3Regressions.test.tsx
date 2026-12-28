import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DailySummary from './DailySummary';
import { buildHomeV1FixtureDb } from '../test/homeV1Fixture';
import {
  createInitialExternalAgentLeaseState,
  resetExternalAgentLeaseStateForTests,
  setExternalAgentLeaseState,
} from '../services/externalAgentLeaseState';
import type { DBData } from '../types';

const getDbMock = vi.fn();
const upsertEntryMock = vi.fn();
const powerResumeCallbacks = new Set<() => void>();

vi.mock('../services/db', () => ({
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
  getDB: (...args: unknown[]) => getDbMock(...args),
  updateDB: vi.fn(),
}));

vi.mock('../services/journalLibrary', () => ({
  getJournalLibraryAPI: () => ({
    readDir: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    search: vi.fn(),
    getRoot: vi.fn(),
    openRoot: vi.fn(),
    openPath: vi.fn(),
    reveal: vi.fn(),
    upsertEntry: upsertEntryMock,
  }),
}));

vi.mock('../hooks/useAphorism', () => ({
  useDailyQuote: () => '保持稳步推进。',
}));

vi.mock('../components/TomorrowPlanningModal', () => ({
  default: ({ visible, targetDate }: { visible: boolean; targetDate?: string }) => (
    visible ? (
      <div
        data-testid="tomorrow-planning-modal-mock"
        data-target-date={targetDate ?? ''}
      />
    ) : null
  ),
}));

vi.mock('../components/SupplementaryFocusModal', () => ({
  default: ({ visible, defaultDate }: { visible: boolean; defaultDate?: string }) => (
    visible ? (
      <div
        data-testid="supplementary-focus-modal-mock"
        data-default-date={defaultDate ?? ''}
      />
    ) : null
  ),
}));

vi.mock('../components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
    readOnly,
  }: {
    value: string;
    onChange: (value?: string) => void;
    readOnly?: boolean;
  }) => (
    <textarea
      aria-label="今日记录编辑器"
      value={value}
      readOnly={Boolean(readOnly)}
      data-readonly={readOnly ? 'true' : 'false'}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));

vi.mock('html2canvas', () => ({
  default: vi.fn(() => Promise.resolve({ toDataURL: () => 'data:image/png;base64,mock' })),
}));

const RealDate = Date;

const setMockNow = (date: Date) => {
  class FixedDate extends RealDate {
    constructor(...args: unknown[]) {
      if (args.length === 0) {
        super(date.getTime());
      } else if (args.length === 1) {
        super(args[0] as string | number | Date);
      } else {
        super(...(args as [number, number, number?, number?, number?, number?, number?]));
      }
    }

    static now() {
      return date.getTime();
    }
  }
  globalThis.Date = FixedDate as unknown as DateConstructor;
};

describe('DailySummary Batch 3 regressions (T05-03, T05-05, T05-06, T05-09)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    powerResumeCallbacks.clear();
    resetExternalAgentLeaseStateForTests();
    setMockNow(new RealDate(2026, 2, 18, 12, 0, 0));
    upsertEntryMock.mockResolvedValue({ success: true, journals: {} });
    window.electronAPI = {
      onPowerResume: vi.fn((cb: () => void) => {
        powerResumeCallbacks.add(cb);
        return () => {
          powerResumeCallbacks.delete(cb);
        };
      }),
    } as unknown as Window['electronAPI'];
  });

  afterEach(() => {
    resetExternalAgentLeaseStateForTests();
    cleanup();
    globalThis.Date = RealDate;
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it('T05-03: syncs live currentDate and buildDailySummaryAIContextSummary via onAIContextStateChange across date switches', async () => {
    const base = buildHomeV1FixtureDb();
    const db: DBData = {
      ...base,
      journals: {
        '2026-03-18': { date: '2026-03-18', lifeLog: '今天的总结内容' },
        '2026-03-17': { date: '2026-03-17', lifeLog: '昨天的复盘记录正文' },
      },
    };
    getDbMock.mockResolvedValue(db);

    const onAIContextStateChange = vi.fn();
    render(
      <AntdApp>
        <DailySummary onAIContextStateChange={onAIContextStateChange} />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(onAIContextStateChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          date: '2026-03-18',
          summary: expect.stringContaining('当前日期：2026-03-18'),
        }),
      );
    });
    expect(onAIContextStateChange.mock.calls.at(-1)?.[0]?.summary).toContain('专注：5 次，共 228 分钟');

    // Switch to yesterday -> AI context updates to 2026-03-17 with yesterday's summary
    fireEvent.click(screen.getByTestId('home-summary-date-button'));
    fireEvent.click(await screen.findByTestId('home-summary-view-yesterday'));

    await waitFor(() => {
      expect(onAIContextStateChange).toHaveBeenLastCalledWith(
        expect.objectContaining({
          date: '2026-03-17',
          summary: expect.stringContaining('当前日期：2026-03-17'),
        }),
      );
    });
    expect(onAIContextStateChange.mock.calls.at(-1)?.[0]?.summary).toContain('今日记录已写 9 字');
  });

  it('T05-05: flushes pending journal draft on powerResume rollover via useLogicalToday', async () => {
    const base = buildHomeV1FixtureDb();
    const db: DBData = {
      ...base,
      journals: {
        '2026-03-18': { date: '2026-03-18', lifeLog: '初始记录' },
        '2026-03-19': { date: '2026-03-19', lifeLog: '次日记录' },
      },
    };
    getDbMock.mockResolvedValue(db);

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await screen.findByRole('textbox', { name: '今日记录编辑器' });
    fireEvent.change(editor, { target: { value: '休眠前没来得及自动保存的文字' } });
    expect(upsertEntryMock).not.toHaveBeenCalled();

    // Advance system clock across midnight and trigger Electron powerResume event
    setMockNow(new RealDate(2026, 2, 19, 8, 30, 0));
    expect(powerResumeCallbacks.size).toBeGreaterThan(0);
    act(() => {
      powerResumeCallbacks.forEach((cb) => cb());
    });

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-03-18',
        lifeLog: '休眠前没来得及自动保存的文字',
      }));
    });
    await waitFor(() => {
      expect(screen.getByTestId('home-summary-date-button')).toHaveTextContent('2026 年 3 月 19 日');
    });
  });

  it('T05-06: anchors TomorrowPlanningModal to real logical tomorrow (logicalToday + 1) even when viewing yesterday', async () => {
    const base = buildHomeV1FixtureDb();
    const db: DBData = {
      ...base,
      journals: {
        '2026-03-18': { date: '2026-03-18', lifeLog: '' },
        '2026-03-17': { date: '2026-03-17', lifeLog: '' },
      },
      settings: {
        ...base.settings!,
        dailySummary: {
          ...base.settings!.dailySummary!,
          sections: {
            ...base.settings!.dailySummary!.sections,
            tomorrowTasks: true,
          },
        },
      },
    };
    getDbMock.mockResolvedValue(db);

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    await screen.findByTestId('home-summary-page');
    fireEvent.click(screen.getByTestId('home-summary-date-button'));
    fireEvent.click(await screen.findByTestId('home-summary-view-yesterday'));

    await waitFor(() => {
      expect(screen.getByTestId('home-summary-date-button')).toHaveTextContent('2026 年 3 月 17 日');
    });

    fireEvent.click(screen.getByTestId('home-goals-tomorrow-plan'));
    const planningModal = await screen.findByTestId('tomorrow-planning-modal-mock');
    // Real logical today is 2026-03-18, so tomorrow plan targets 2026-03-19 (NOT 2026-03-18)
    expect(planningModal).toHaveAttribute('data-target-date', '2026-03-19');
  });

  it('T05-09: locks journal editor readOnly during externalLeaseBlocked and passes currentDate as defaultDate to SupplementaryFocusModal', async () => {
    const base = buildHomeV1FixtureDb();
    const db: DBData = {
      ...base,
      journals: {
        '2026-03-18': { date: '2026-03-18', lifeLog: '今日内容' },
        '2026-03-17': { date: '2026-03-17', lifeLog: '昨日内容' },
      },
    };
    getDbMock.mockResolvedValue(db);

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await screen.findByRole('textbox', { name: '今日记录编辑器' });
    expect(editor).toHaveAttribute('data-readonly', 'false');

    // External agent acquires write lease -> editor switches to readOnly
    act(() => {
      setExternalAgentLeaseState({
        ...createInitialExternalAgentLeaseState(),
        mode: 'active_write_lease',
        leaseId: 'lease-1',
      });
    });
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: '今日记录编辑器' })).toHaveAttribute('data-readonly', 'true');
    });

    act(() => {
      setExternalAgentLeaseState(createInitialExternalAgentLeaseState());
    });
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: '今日记录编辑器' })).toHaveAttribute('data-readonly', 'false');
    });

    // Switch to yesterday and open SupplementaryFocusModal -> receives defaultDate = 2026-03-17
    fireEvent.click(screen.getByTestId('home-summary-date-button'));
    fireEvent.click(await screen.findByTestId('home-summary-view-yesterday'));

    await waitFor(() => {
      expect(screen.getByTestId('home-summary-date-button')).toHaveTextContent('2026 年 3 月 17 日');
    });

    fireEvent.click(screen.getByRole('button', { name: /补录/ }));
    const suppModal = await screen.findByTestId('supplementary-focus-modal-mock');
    expect(suppModal).toHaveAttribute('data-default-date', '2026-03-17');
  });
});

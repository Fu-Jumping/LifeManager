import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DB_UPDATED_EVENT } from '../services/db';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { getDailyQuoteForDate } from '../shared/summaryAggregation';
import type { DBData } from '../types';
import DailySummary from './DailySummary';

const {
  authorizeLocalMarkdownMediaMock,
  captureElementToPngDataUrlMock,
  capturedExportProps,
  upsertJournalEntryMock,
} = vi.hoisted(() => ({
  authorizeLocalMarkdownMediaMock: vi.fn(async () => []),
  captureElementToPngDataUrlMock: vi.fn(async () => 'data:image/png;base64,mock'),
  capturedExportProps: [] as Record<string, unknown>[],
  upsertJournalEntryMock: vi.fn(async (input: { date: string; lifeLog: string }) => ({
    success: true,
    journal: {
      date: input.date,
      lifeLog: input.lifeLog,
      updatedAt: '2026-04-14T12:00:00.000Z',
    },
  })),
}));

vi.mock('../commands/journals', () => ({
  upsertJournalEntry: upsertJournalEntryMock,
}));

vi.mock('../services/mediaAuthorization', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/mediaAuthorization')>();
  return {
    ...actual,
    authorizeLocalMarkdownMedia: authorizeLocalMarkdownMediaMock,
    ensureLocalMediaAuthorized: vi.fn(async () => []),
  };
});

vi.mock('../components/DailySummaryExport', () => ({
  default: (props: Record<string, unknown>) => {
    capturedExportProps.push(props);
    return <div data-testid="daily-summary-export" />;
  },
}));

vi.mock('../utils/exportCapture', () => ({
  captureElementToPngDataUrl: captureElementToPngDataUrlMock,
  buildExportHtml2CanvasOptions: vi.fn(() => ({
    useCORS: true,
    scale: 2,
    backgroundColor: null,
    width: 1080,
    height: 1600,
    windowWidth: 1080,
    windowHeight: 1600,
    scrollX: 0,
    scrollY: 0,
  })),
  ExportTooLargeError: class ExportTooLargeErrorMock extends Error {
    constructor(msg: string) {
      super(msg);
      this.name = 'ExportTooLargeError';
    }
  },
}));

if (!(globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query: string) => ({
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

const buildDailyDb = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {
    '2026-04-14': {
      date: '2026-04-14',
      lifeLog: '初始今日日记',
      updatedAt: '2026-04-14T08:00:00.000Z',
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  reflectionLetters: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  settings: {
    general: { username: 'Tester', theme: 'emerald', exportPath: 'C:\\Exports' },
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
      defaultDuration: 30,
      allowManualEntry: true,
      sounds: { enabled: true, volume: 50 },
    },
    notifications: {
      dailySummary: { enabled: false, time: '21:00' },
      focusReminder: { enabled: false, interval: 30 },
    },
    interface: { showSplashScreen: false, closeAction: 'ask' },
    diet: { dailyWaterGoal: 2000 },
    dailySummary: {
      sections: {
        sleep: true,
        focus: true,
        diet: true,
        journal: true,
        tasks: true,
        projectProgress: true,
        habits: true,
        tomorrowTasks: true,
      },
    },
  } as unknown as DBData['settings'],
  ...overrides,
});

describe('DailySummary export lifecycle, refresh, quote parity, and unmount guards', () => {
  let currentDb: DBData;
  let dbReadMock: ReturnType<typeof vi.fn>;
  let saveImageMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-04-14T12:00:00'));

    localStorage.clear();
    sessionStorage.clear();
    invalidateRawDbSnapshot();
    authorizeLocalMarkdownMediaMock.mockReset().mockResolvedValue([]);
    captureElementToPngDataUrlMock.mockReset().mockResolvedValue('data:image/png;base64,mock');
    capturedExportProps.length = 0;
    upsertJournalEntryMock.mockClear();

    currentDb = buildDailyDb();
    dbReadMock = vi.fn(async () => currentDb);
    saveImageMock = vi.fn(async () => ({
      canceled: false,
      success: true,
      filePath: 'C:\\Exports\\daily.png',
    }));

    (window as unknown as { electronAPI: unknown }).electronAPI = {
      dbRead: dbReadMock,
      dbUpdate: vi.fn(async (key: keyof DBData, value: unknown) => {
        (currentDb as unknown as Record<string, unknown>)[key] = value;
        return currentDb;
      }),
      saveImage: saveImageMock,
      selectDirectory: vi.fn(async () => ({ canceled: true, filePaths: [], baseDir: null })),
      selectMedia: vi.fn(async () => ({ canceled: true, filePaths: [], baseDir: null })),
    };
  });

  afterEach(() => {
    invalidateRawDbSnapshot();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('DC-14: aligns displayed daily quote with viewed historical date and export payload', async () => {
    const yesterdayQuote = getDailyQuoteForDate('2026-04-13');
    const todayQuote = getDailyQuoteForDate('2026-04-14');

    render(
      <AntdApp>
        <DailySummary restoreState={{ activeDate: '2026-04-13' }} />
      </AntdApp>,
    );

    expect(await screen.findByTestId('home-summary-quote')).toHaveTextContent(yesterdayQuote);
    if (yesterdayQuote !== todayQuote) {
      expect(screen.getByTestId('home-summary-quote')).not.toHaveTextContent(todayQuote);
    }

    fireEvent.click(await screen.findByTestId('home-journal-more'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '导出图片' }));
    fireEvent.click(await screen.findByTestId('home-export-confirm-save'));

    await waitFor(() => {
      expect(saveImageMock).toHaveBeenCalledTimes(1);
    });
    expect(capturedExportProps.at(-1)?.date).toBe('2026-04-13');
    expect(capturedExportProps.at(-1)?.dailyQuote).toBe(yesterdayQuote);
  });

  it('XV-01 + RC-03: listens to progressRecords and all broadcasts, force-refreshes DB before export, and tolerates media auth errors', async () => {
    authorizeLocalMarkdownMediaMock.mockRejectedValueOnce(new Error('UNC blocked'));

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    await screen.findByTestId('home-journal-more');
    const initialReads = dbReadMock.mock.calls.length;

    // Dispatch progressRecords update event
    const nextProgressRecords = [
      {
        id: 'pr-1',
        taskId: 'proj-1',
        date: '2026-04-14',
        delta: 30,
        unitType: 'minute' as const,
        source: 'manual' as const,
        createdAt: '2026-04-14T10:00:00Z',
        updatedAt: '2026-04-14T10:00:00Z',
      },
    ];
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: { key: 'progressRecords', value: nextProgressRecords },
      }));
    });

    // Dispatch 'all' full refresh event -> triggers getDB()
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: { key: 'all', value: null },
      }));
    });
    await waitFor(() => {
      expect(dbReadMock.mock.calls.length).toBeGreaterThan(initialReads);
    });

    // Update backing DB without firing any event -> export must force-refresh getDB()
    currentDb = buildDailyDb({
      focusLogs: [
        {
          id: 'f-fresh-daily',
          date: '2026-04-14',
          startTime: '09:00',
          endTime: '10:30',
          duration: 90,
          tag: '深度学习',
          createdAt: '',
          updatedAt: '',
        },
      ],
      journals: {
        '2026-04-14': {
          date: '2026-04-14',
          lifeLog: '![bad](\\\\server\\share\\x.png)\n来自主进程最新日记',
          updatedAt: '2026-04-14T11:55:00.000Z',
        },
      },
    });

    fireEvent.click(await screen.findByTestId('home-journal-more'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '导出图片' }));
    fireEvent.click(await screen.findByTestId('home-export-confirm-save'));

    await waitFor(() => {
      expect(saveImageMock).toHaveBeenCalledTimes(1);
    });

    const exported = capturedExportProps.at(-1)!;
    expect(exported.journal).toContain('来自主进程最新日记');
    expect((exported.stats as { focus: string }).focus).toBe('1h 30min');
    expect(authorizeLocalMarkdownMediaMock).toHaveBeenCalledTimes(1);
  });

  it('XV-01: preserves unsaved hand-written journal draft during pre-export getDB() force refresh', async () => {
    const prevUpsertImpl = upsertJournalEntryMock.getMockImplementation();
    // 若测试在高负载下超过 400ms 防抖触发自动落盘，mock 必须同步写回 currentDb，模拟主库真实契约
    upsertJournalEntryMock.mockImplementation(async (input: { date: string; lifeLog: string }) => {
      const savedJournal = {
        date: input.date,
        lifeLog: input.lifeLog,
        updatedAt: '2026-04-14T12:00:00.000Z',
      };
      currentDb = {
        ...currentDb,
        journals: {
          ...currentDb.journals,
          [input.date]: savedJournal,
        },
      };
      return {
        success: true,
        journal: savedJournal,
      };
    });

    try {
      render(
        <AntdApp>
          <DailySummary />
        </AntdApp>,
      );

      const editable = (await screen.findByTestId('home-journal-editor'))
        .querySelector<HTMLElement>('[data-block-id]');
      expect(editable).not.toBeNull();

      editable!.innerHTML = '手写尚未落库的草稿正文';
      fireEvent.input(editable!);

      // Meanwhile another collection (focusLogs) is updated in main DB without touching journals
      currentDb = buildDailyDb({
        focusLogs: [
          {
            id: 'f-ai-focus',
            date: '2026-04-14',
            startTime: '14:00',
            endTime: '15:00',
            duration: 60,
            tag: '复盘',
            createdAt: '',
            updatedAt: '',
          },
        ],
      });

      fireEvent.click(await screen.findByTestId('home-journal-more'));
      fireEvent.click(await screen.findByRole('menuitem', { name: '导出图片' }));
      fireEvent.click(await screen.findByTestId('home-export-confirm-save'));

      await waitFor(() => {
        expect(saveImageMock).toHaveBeenCalledTimes(1);
      });

      const exported = capturedExportProps.at(-1)!;
      // Both the fresh focus log from getDB() AND the user's draft are preserved!
      expect((exported.stats as { focus: string }).focus).toBe('1h');
      expect(exported.journal).toContain('手写尚未落库的草稿正文');
    } finally {
      if (prevUpsertImpl) {
        upsertJournalEntryMock.mockImplementation(prevUpsertImpl);
      }
    }
  });

  it('RC-05: keeps HomeExportPreviewModal open and locked during capture and closes only after export settles', async () => {
    let resolveCapture!: (value: string) => void;
    captureElementToPngDataUrlMock.mockImplementationOnce(
      () => new Promise<string>((resolve) => {
        resolveCapture = resolve;
      }),
    );

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('home-journal-more'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '导出图片' }));

    const confirmBtn = await screen.findByTestId('home-export-confirm-save');
    fireEvent.click(confirmBtn);

    // Preview modal MUST remain visible and locked while capture is in flight
    await waitFor(() => {
      expect(captureElementToPngDataUrlMock).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('home-export-dialog')).toBeInTheDocument();
      expect(screen.getByTestId('home-export-confirm-save')).toHaveAttribute('data-exporting', 'true');
      expect(screen.getByTestId('home-export-confirm-save')).toBeDisabled();
    });

    await act(async () => {
      resolveCapture('data:image/png;base64,finished');
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(saveImageMock).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('home-export-dialog')).not.toBeInTheDocument();
    });
  });

  it('RC-05: unmounting mid-export destroys open confirm modal and suppresses post-unmount error toasts', async () => {
    currentDb = buildDailyDb({
      settings: {
        ...buildDailyDb().settings,
        general: { username: 'Tester', theme: 'emerald', exportPath: '' },
      } as unknown as DBData['settings'],
    });

    // Case 1: unmount while default-path confirm modal is open
    const view1 = render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('home-journal-more'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '导出图片' }));
    fireEvent.click(await screen.findByTestId('home-export-confirm-save'));

    expect(await screen.findByRole('button', { name: '设置路径' }, { timeout: 4000 })).toBeInTheDocument();
    view1.unmount();

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '设置路径' })).not.toBeInTheDocument();
    });
    expect(saveImageMock).not.toHaveBeenCalled();

    // Case 2: unmount while capture is in flight and later rejects -> silent, no toast
    let rejectCapture!: (err: Error) => void;
    captureElementToPngDataUrlMock.mockImplementationOnce(
      () => new Promise<string>((_resolve, reject) => {
        rejectCapture = reject;
      }),
    );

    const view2 = render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('home-journal-more'));
    fireEvent.click(await screen.findByRole('menuitem', { name: '导出图片' }));
    fireEvent.click(await screen.findByTestId('home-export-confirm-save'));

    await waitFor(() => {
      expect(captureElementToPngDataUrlMock).toHaveBeenCalledTimes(2);
    });

    view2.unmount();

    await act(async () => {
      rejectCapture(new Error('daily capture boom'));
      await Promise.resolve();
    });

    expect(screen.queryByText(/导出失败|daily capture boom/)).not.toBeInTheDocument();
    expect(saveImageMock).not.toHaveBeenCalled();
  });
});

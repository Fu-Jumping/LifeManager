import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import dayjs from 'dayjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DB_UPDATED_EVENT } from '../../../services/db';
import { invalidateRawDbSnapshot } from '../../../services/dbSnapshot';
import type { DBData } from '../../../types';
import WeeklyReviewModal from './WeeklyReviewModal';

const {
  authorizeLocalMarkdownMediaMock,
  captureElementToPngDataUrlMock,
  capturedExportProps,
} = vi.hoisted(() => ({
  authorizeLocalMarkdownMediaMock: vi.fn(async () => []),
  captureElementToPngDataUrlMock: vi.fn(async () => 'data:image/png;base64,mock'),
  capturedExportProps: [] as Record<string, unknown>[],
}));

vi.mock('../../../services/mediaAuthorization', () => ({
  authorizeLocalMarkdownMedia: authorizeLocalMarkdownMediaMock,
}));

vi.mock('../../../components/MarkdownEditor', () => ({
  default: ({
    value,
    onChange,
    readOnly,
  }: {
    value?: string;
    onChange?: (val?: string) => void;
    readOnly?: boolean;
  }) => (
    <textarea
      data-testid="weekly-review-editor"
      value={value}
      readOnly={readOnly}
      onChange={(event) => onChange?.(event.target.value)}
    />
  ),
}));

vi.mock('../../../components/WeeklySummaryExport', () => ({
  default: (props: Record<string, unknown>) => {
    capturedExportProps.push(props);
    return <div data-testid="weekly-summary-export" />;
  },
}));

vi.mock('../../../utils/exportCapture', () => ({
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

const buildDb = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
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
  reflectionLetters: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  settings: {
    general: { username: 'Tester', theme: 'emerald', exportPath: 'C:\\Exports' },
    schedule: { startOfWeek: 1, dayStartHour: 0 },
    focus: {},
    notifications: {},
    interface: {},
    diet: { dailyWaterGoal: 2000 },
  } as unknown as DBData['settings'],
  ...overrides,
});

describe('WeeklyReviewModal export lifecycle, broadcasts, future-week guard, and unmount cleanup', () => {
  let currentDb: DBData;
  let dbReadMock: ReturnType<typeof vi.fn>;
  let saveImageMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // Sunday 2026-04-12 -> real current week is 2026-04-06..2026-04-12
    vi.setSystemTime(new Date('2026-04-12T12:00:00'));

    invalidateRawDbSnapshot();
    authorizeLocalMarkdownMediaMock.mockReset().mockResolvedValue([]);
    captureElementToPngDataUrlMock.mockReset().mockResolvedValue('data:image/png;base64,mock');
    capturedExportProps.length = 0;

    currentDb = buildDb();
    dbReadMock = vi.fn(async () => currentDb);
    saveImageMock = vi.fn(async () => ({
      canceled: false,
      success: true,
      filePath: 'C:\\Exports\\weekly.png',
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

  it('XV-01: refreshes live stats on business collection broadcasts (focusLogs/progressRecords/all) while preserving unsaved draft', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-04-06')}
          endDate={dayjs('2026-04-12')}
        />
      </AntdApp>,
    );

    const editor = await screen.findByTestId('weekly-review-editor');
    fireEvent.change(editor, { target: { value: '手写未保存复盘草稿' } });
    expect(editor).toHaveValue('手写未保存复盘草稿');

    // Broadcast focusLogs -> sidebar updates from 0min to 2h without clobbering draft
    const nextFocusLogs = [
      {
        id: 'f-live-1',
        date: '2026-04-08',
        startTime: '09:00',
        endTime: '11:00',
        duration: 120,
        tag: '开发',
        createdAt: '',
        updatedAt: '',
      },
    ];
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: { key: 'focusLogs', value: nextFocusLogs },
      }));
    });

    expect(await screen.findByText('2h')).toBeInTheDocument();
    expect(screen.getByTestId('weekly-review-editor')).toHaveValue('手写未保存复盘草稿');

    // Broadcast 'all' (full restore / undoBatch) -> reloads DB via getDB() while preserving draft
    currentDb = buildDb({
      focusLogs: [
        {
          id: 'f-restored-1',
          date: '2026-04-09',
          startTime: '14:00',
          endTime: '17:00',
          duration: 180,
          tag: '复盘',
          createdAt: '',
          updatedAt: '',
        },
      ],
    });
    const readsBeforeAll = dbReadMock.mock.calls.length;
    act(() => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: { key: 'all', value: null },
      }));
    });

    await waitFor(() => {
      expect(dbReadMock.mock.calls.length).toBeGreaterThan(readsBeforeAll);
      expect(screen.getByText('3h')).toBeInTheDocument();
    });
    expect(screen.getByTestId('weekly-review-editor')).toHaveValue('手写未保存复盘草稿');
  });

  it('XV-01 + RC-03 + RC-14: force-refreshes getDB() before export while keeping unsaved draft, tolerates media auth failure, and mounts fixed host outside PaperModal body', async () => {
    authorizeLocalMarkdownMediaMock.mockRejectedValueOnce(new Error('UNC rejected'));
    let hostSnapshot: {
      position: string;
      top: string;
      left: string;
      zIndex: string;
      insidePaperModalBody: boolean;
    } | null = null;

    captureElementToPngDataUrlMock.mockImplementationOnce(async () => {
      const host = document.querySelector<HTMLElement>('[data-export-capture-host="true"]');
      const paperModalBody = document.querySelector('.paper-modal__body');
      if (host) {
        hostSnapshot = {
          position: host.style.position,
          top: host.style.top,
          left: host.style.left,
          zIndex: host.style.zIndex,
          insidePaperModalBody: Boolean(paperModalBody && paperModalBody.contains(host)),
        };
      }
      return 'data:image/png;base64,mock';
    });

    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-04-06')}
          endDate={dayjs('2026-04-12')}
        />
      </AntdApp>,
    );

    const editor = await screen.findByTestId('weekly-review-editor');
    fireEvent.change(editor, { target: { value: '![bad](\\\\server\\share\\a.png)\n未保存草稿内容' } });

    // Mutate DB silently without broadcast -> export must pick up new focusLogs AND preserve draft
    currentDb = buildDb({
      focusLogs: [
        {
          id: 'f-silent-ai',
          date: '2026-04-11',
          startTime: '10:00',
          endTime: '12:30',
          duration: 150,
          tag: '写作',
          createdAt: '',
          updatedAt: '',
        },
      ],
    });

    fireEvent.click(screen.getByTestId('weekly-review-export-button'));

    await waitFor(() => {
      expect(saveImageMock).toHaveBeenCalledTimes(1);
    });

    const exported = capturedExportProps.at(-1)!;
    expect(exported.reviewContent).toContain('未保存草稿内容');
    expect((exported.stats as { totalFocus: number }).totalFocus).toBe(150);
    expect(authorizeLocalMarkdownMediaMock).toHaveBeenCalledTimes(1);
    expect(hostSnapshot).toEqual({
      position: 'fixed',
      top: '0px',
      left: '-9999px',
      zIndex: '-1',
      insidePaperModalBody: false,
    });
  });

  it('DC-03: disables export button on future weeks with unified warning', async () => {
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-04-13')}
          endDate={dayjs('2026-04-19')}
        />
      </AntdApp>,
    );

    const exportBtn = await screen.findByTestId('weekly-review-export-button');
    await waitFor(() => {
      expect(exportBtn).toBeDisabled();
    });
    expect(saveImageMock).not.toHaveBeenCalled();
  });

  it('DC-13: anchors isLastWeekReadOnly to realCurrentWeekStart even when modal initially opened on an earlier week', async () => {
    // Wednesday 2026-04-15 -> real current week is 2026-04-13..2026-04-19; last week is 2026-04-06..2026-04-12
    vi.setSystemTime(new Date('2026-04-15T12:00:00'));

    currentDb = buildDb({
      weeklyReviews: [
        {
          id: 'wr-last',
          startDate: '2026-04-06',
          endDate: '2026-04-12',
          content: '上周快照总结',
          statsSnapshot: {
            totalFocusMinutes: 420,
            completedTasks: 6,
            completionRate: 75,
          },
          createdAt: '2026-04-12T20:00:00Z',
          updatedAt: '2026-04-12T20:00:00Z',
        },
      ],
    });

    // Open modal starting on 2026-03-30 (earlier than last week!) then navigate forward to real current week
    render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-03-30')}
          endDate={dayjs('2026-04-05')}
        />
      </AntdApp>,
    );

    await screen.findByText('2026-03-30 - 2026-04-05');
    fireEvent.click(screen.getByRole('button', { name: /查看下一周/ }));
    await screen.findByText('2026-04-06 - 2026-04-12');
    fireEvent.click(screen.getByRole('button', { name: /查看下一周/ }));
    await screen.findByText('2026-04-13 - 2026-04-19');

    const exportBtn = screen.getByTestId('weekly-review-export-button');
    expect(exportBtn).toHaveTextContent('导出上周总结');
    fireEvent.click(exportBtn);

    await waitFor(() => {
      expect(saveImageMock).toHaveBeenCalledTimes(1);
    });

    const exported = capturedExportProps.at(-1)!;
    expect(exported.startDate).toBe('2026-04-06');
    expect(exported.endDate).toBe('2026-04-12');
    expect(exported.usedSnapshotFallback).toBe(true);
    expect((exported.stats as { totalFocus: number; completionRate: string }).totalFocus).toBe(420);
    expect((exported.stats as { completionRate: string }).completionRate).toBe('75%');
  });

  it('RC-05: unmounting mid-export destroys open confirm modal and suppresses post-unmount error toast', async () => {
    currentDb = buildDb({
      settings: {
        general: { username: 'Tester', theme: 'emerald', exportPath: '' },
        schedule: { startOfWeek: 1, dayStartHour: 0 },
        focus: {},
        notifications: {},
        interface: {},
        diet: { dailyWaterGoal: 2000 },
      } as unknown as DBData['settings'],
    });

    // Case 1: unmount while default-path confirm modal is open
    const view1 = render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-04-06')}
          endDate={dayjs('2026-04-12')}
        />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('weekly-review-export-button'));
    expect(await screen.findByRole('button', { name: '设置路径' }, { timeout: 4000 })).toBeInTheDocument();

    view1.unmount();

    await waitFor(() => {
      expect(screen.queryByRole('button', { name: '设置路径' })).not.toBeInTheDocument();
    });
    expect(saveImageMock).not.toHaveBeenCalled();

    // Case 2: unmount while capture is in flight and rejects later -> silent
    let rejectCapture!: (err: Error) => void;
    captureElementToPngDataUrlMock.mockImplementationOnce(
      () => new Promise<string>((_resolve, reject) => {
        rejectCapture = reject;
      }),
    );

    const view2 = render(
      <AntdApp>
        <WeeklyReviewModal
          visible
          onCancel={() => undefined}
          startDate={dayjs('2026-04-06')}
          endDate={dayjs('2026-04-12')}
        />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTestId('weekly-review-export-button'));
    await waitFor(() => {
      expect(captureElementToPngDataUrlMock).toHaveBeenCalledTimes(2);
    });

    view2.unmount();

    await act(async () => {
      rejectCapture(new Error('weekly capture boom'));
      await Promise.resolve();
    });

    expect(screen.queryByText(/导出失败|weekly capture boom/)).not.toBeInTheDocument();
    expect(saveImageMock).not.toHaveBeenCalled();
  });
});

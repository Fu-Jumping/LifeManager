import '@testing-library/jest-dom';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import DailySummary from './DailySummary';
import { buildHomeV1FixtureDb } from '../test/homeV1Fixture';
import {
  createInitialExternalAgentLeaseState,
  getDirtyRendererState,
  getInflightRendererFlushCount,
  resetExternalAgentLeaseStateForTests,
  setExternalAgentLeaseState,
  waitForInflightRendererFlushes,
} from '../services/externalAgentLeaseState';
import type { DBData } from '../types';

const UNSAVED_DRAFTS_KEY = 'lifemanager:daily-summary-unsaved-journal-drafts';
const CONFLICT_DRAFTS_KEY = 'lifemanager:daily-summary-conflict-journal-drafts';

const getDbMock = vi.fn();
const upsertEntryMock = vi.fn();
const beforeQuitFlushHandlers = new Set<() => Promise<void> | void>();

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
  default: () => null,
}));

vi.mock('../components/SupplementaryFocusModal', () => ({
  default: () => null,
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

describe('DailySummary Batch 1C black-box regressions (AUD-060 & AUD-061)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    beforeQuitFlushHandlers.clear();
    resetExternalAgentLeaseStateForTests();
    setMockNow(new RealDate(2026, 2, 18, 12, 0, 0));
    upsertEntryMock.mockResolvedValue({ success: true, journals: {} });
    window.electronAPI = {
      onPowerResume: vi.fn(() => () => undefined),
      onBeforeQuitFlush: vi.fn((cb: () => Promise<void> | void) => {
        beforeQuitFlushHandlers.add(cb);
        return () => {
          beforeQuitFlushHandlers.delete(cb);
        };
      }),
      externalAgentReportDirtyState: vi.fn(async () => undefined),
    } as unknown as Window['electronAPI'];
  });

  afterEach(() => {
    vi.useRealTimers();
    resetExternalAgentLeaseStateForTests();
    cleanup();
    globalThis.Date = RealDate;
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it('AUD-060: persists unsaved journal drafts immediately before debounce and tracks unmount flush via trackInflightRendererFlush', async () => {
    const base = buildHomeV1FixtureDb();
    const db: DBData = {
      ...base,
      journals: {
        '2026-03-18': { date: '2026-03-18', lifeLog: '初始内容' },
      },
    };
    getDbMock.mockResolvedValue(db);

    let resolveFlush!: (val: { success: boolean; journals: Record<string, unknown> }) => void;
    upsertEntryMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveFlush = resolve;
      }),
    );

    const view = render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await screen.findByRole('textbox', { name: '今日记录编辑器' });
    fireEvent.change(editor, { target: { value: '未经过 400ms 防抖的草稿内容' } });

    // 1) 未等防抖定时器触发，立即写入本地草稿备份并标记 dirty
    const rawDrafts = localStorage.getItem(UNSAVED_DRAFTS_KEY);
    expect(rawDrafts).toBeTruthy();
    const parsedDrafts = JSON.parse(rawDrafts!) as Record<string, { lifeLog: string }>;
    expect(parsedDrafts['2026-03-18']?.lifeLog).toBe('未经过 400ms 防抖的草稿内容');
    expect(getDirtyRendererState().dirtySourceIds).toContain('daily-summary-journal');
    expect(upsertEntryMock).not.toHaveBeenCalled();

    // 2) 卸载组件时立即触发落盘，并登记到 trackInflightRendererFlush & onBeforeQuitFlush
    view.unmount();

    expect(getInflightRendererFlushCount()).toBeGreaterThan(0);
    expect(beforeQuitFlushHandlers.size).toBe(1);
    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-03-18',
        lifeLog: '未经过 400ms 防抖的草稿内容',
      }));
    });

    resolveFlush({
      success: true,
      journals: {
        '2026-03-18': { date: '2026-03-18', lifeLog: '未经过 400ms 防抖的草稿内容' },
      },
    });
    await waitForInflightRendererFlushes();

    expect(getInflightRendererFlushCount()).toBe(0);
    expect(localStorage.getItem(UNSAVED_DRAFTS_KEY)).toBeNull();
    expect(getDirtyRendererState().dirtySourceIds).not.toContain('daily-summary-journal');
  });

  it('AUD-061: stashes conflicting draft when entering spectator lease during pending save, clears dirty flag, and prompts to restore when writable', async () => {
    const base = buildHomeV1FixtureDb();
    const db: DBData = {
      ...base,
      journals: {
        '2026-03-18': { date: '2026-03-18', lifeLog: '服务端已保存版本' },
      },
    };
    getDbMock.mockResolvedValue(db);

    upsertEntryMock.mockRejectedValueOnce({
      code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      message: '当前处于只读观战模式',
    });

    render(
      <AntdApp>
        <DailySummary />
      </AntdApp>,
    );

    const editor = await screen.findByRole('textbox', { name: '今日记录编辑器' });
    fireEvent.change(editor, { target: { value: '租约切入前未及落盘的用户草稿' } });
    expect(getDirtyRendererState().dirtySourceIds).toContain('daily-summary-journal');

    // 外部代理抢占写租约，变为只读观战模式，且服务端返回租约冲突错误
    act(() => {
      setExternalAgentLeaseState({
        ...createInitialExternalAgentLeaseState(),
        mode: 'active_write_lease',
        leaseId: 'lease-conflict-1',
      });
    });

    // 等待 400ms 防抖触发写入失败，草稿应被暂存到冲突备份，并清除 dirty，避免阻塞退出/恢复
    await waitFor(() => {
      const stashedRaw = localStorage.getItem(CONFLICT_DRAFTS_KEY);
      expect(stashedRaw).toBeTruthy();
      const stashed = JSON.parse(stashedRaw!) as Record<string, { lifeLog: string }>;
      expect(stashed['2026-03-18']?.lifeLog).toBe('租约切入前未及落盘的用户草稿');
    }, { timeout: 3000 });

    expect(localStorage.getItem(UNSAVED_DRAFTS_KEY)).toBeNull();
    expect(getDirtyRendererState().dirtySourceIds).not.toContain('daily-summary-journal');
    expect(
      await screen.findByText('当前处于只读观战模式，未能保存的日记草稿已暂存，恢复可写后可在「每日总结」恢复'),
    ).toBeInTheDocument();

    // 退出只读观战模式并恢复可写后，自动弹窗提示用户选择恢复或放弃暂存草稿
    upsertEntryMock.mockResolvedValueOnce({
      success: true,
      journals: {
        '2026-03-18': { date: '2026-03-18', lifeLog: '租约切入前未及落盘的用户草稿' },
      },
    });

    act(() => {
      setExternalAgentLeaseState(createInitialExternalAgentLeaseState());
    });

    expect((await screen.findAllByText('发现 2026-03-18 未保存的暂存草稿')).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '恢复暂存草稿' }));

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: '今日记录编辑器' })).toHaveValue('租约切入前未及落盘的用户草稿');
    });
    expect(localStorage.getItem(CONFLICT_DRAFTS_KEY)).toBeNull();
  });
});

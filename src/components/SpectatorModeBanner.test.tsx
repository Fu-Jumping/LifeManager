import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import leaseStateSource from '../services/externalAgentLeaseState.ts?raw';
import bannerTsxSource from './SpectatorModeBanner.tsx?raw';
import bannerCssSource from './SpectatorModeBanner.css?raw';
import {
  EXTERNAL_CLIENT_META,
  type ExternalAgentLeaseState,
} from '../shared/externalAgentTypes';
import { registerGlobalToastHandler, type GlobalToastPayload } from '../services/globalToast';
import {
  clearRendererDirty,
  getDirtyRendererState,
  getExternalAgentLeaseState,
  getExternalAgentWriteBlockedMessage,
  isExternalAgentWriteBlocked,
  markRendererDirty,
  resetExternalAgentLeaseStateForTests,
  resolveDirtySourceLabel,
  setExternalAgentLeaseState,
  subscribeExternalAgentLeaseState,
} from '../services/externalAgentLeaseState';
import { clearAllData, getDB, replaceAllData, updateDB } from '../services/db';
import { resetRawDbSnapshotForTests } from '../services/dbSnapshot';
import {
  dispatchNotesChanged,
  getNotesAPI,
  subscribeNotesChanged,
} from '../services/notes';
import {
  dispatchJournalLibraryChanged,
  getJournalLibraryAPI,
  subscribeJournalLibraryChanged,
} from '../services/journalLibrary';
import { EXTERNAL_AGENT_BATCH_UNDONE_EVENT, SpectatorModeBanner } from './SpectatorModeBanner';

const buildLeaseState = (
  overrides: Partial<ExternalAgentLeaseState> = {},
): ExternalAgentLeaseState => ({
  mode: 'idle',
  leaseId: null,
  batchId: null,
  clientId: null,
  clientDisplayName: null,
  currentActionSummary: null,
  startedAt: null,
  lastHeartbeatAt: null,
  expiresAt: null,
  readCountActive: 0,
  deferredFocusCount: 0,
  deferredFocusItems: [],
  dirtySourceIds: [],
  lastError: null,
  ...overrides,
});

describe('Wave 3 Track E1: externalAgentLeaseState & write guards & SpectatorModeBanner', () => {
  let toastHandler: ReturnType<typeof vi.fn<(payload: GlobalToastPayload) => void>>;
  let disposeToast: (() => void) | null = null;

  beforeEach(() => {
    resetExternalAgentLeaseStateForTests();
    resetRawDbSnapshotForTests();
    delete window.__lmRawDbSnapshotPromise;
    toastHandler = vi.fn<(payload: GlobalToastPayload) => void>();
    disposeToast = registerGlobalToastHandler(toastHandler);
    (window as unknown as { electronAPI?: unknown }).electronAPI = undefined;
    delete (window as unknown as { notesAPI?: unknown }).notesAPI;
    delete (window as unknown as { journalLibraryAPI?: unknown }).journalLibraryAPI;
  });

  afterEach(() => {
    disposeToast?.();
    disposeToast = null;
    resetExternalAgentLeaseStateForTests();
    resetRawDbSnapshotForTests();
    vi.restoreAllMocks();
    (window as unknown as { electronAPI?: unknown }).electronAPI = undefined;
    delete (window as unknown as { notesAPI?: unknown }).notesAPI;
    delete (window as unknown as { journalLibraryAPI?: unknown }).journalLibraryAPI;
  });

  describe('externalAgentLeaseState mirror & dirty draft tracker', () => {
    it('starts idle and notifies subscribers on lease updates', () => {
      expect(getExternalAgentLeaseState().mode).toBe('idle');
      expect(isExternalAgentWriteBlocked()).toBe(false);

      const listener = vi.fn();
      const unsubscribe = subscribeExternalAgentLeaseState(listener);

      const activeState = buildLeaseState({
        mode: 'active_write_lease',
        leaseId: 'lease-1',
        batchId: 'batch-1',
        clientId: 'codex',
        currentActionSummary: '更新任务状态',
      });
      setExternalAgentLeaseState(activeState);

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith(expect.objectContaining({ mode: 'active_write_lease' }));
      expect(isExternalAgentWriteBlocked()).toBe(true);
      expect(getExternalAgentWriteBlockedMessage()).toContain('只读观战模式');

      setExternalAgentLeaseState(buildLeaseState({ mode: 'rolling_back', batchId: 'batch-1' }));
      expect(isExternalAgentWriteBlocked()).toBe(true);

      setExternalAgentLeaseState(buildLeaseState({ mode: 'deferred_focus_active', clientId: 'claude' }));
      expect(isExternalAgentWriteBlocked()).toBe(false);

      unsubscribe();
      setExternalAgentLeaseState(buildLeaseState({ mode: 'idle' }));
      expect(listener).toHaveBeenCalledTimes(3);
    });

    it('tracks dirty renderer sources and reports to window.electronAPI.externalAgentReportDirtyState', () => {
      const reportSpy = vi.fn(async () => undefined);
      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        externalAgentReportDirtyState: reportSpy,
      };

      const afterMark = markRendererDirty('notes-editor', '笔记草稿');
      expect(afterMark.isDirty).toBe(true);
      expect(afterMark.dirtySourceIds).toEqual(['notes-editor']);
      expect(getDirtyRendererState().dirtySourceIds).toEqual(['notes-editor']);
      expect(reportSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          isDirty: true,
          dirtySourceIds: ['notes-editor'],
        }),
      );

      const afterClear = clearRendererDirty('notes-editor');
      expect(afterClear.isDirty).toBe(false);
      expect(afterClear.dirtySourceIds).toEqual([]);
      expect(reportSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          isDirty: false,
          dirtySourceIds: [],
        }),
      );
    });

    it('never statically imports src/services/db.ts', () => {
      expect(leaseStateSource).not.toMatch(/from\s+['"]\.\/db['"]/);
      expect(leaseStateSource).not.toMatch(/import\s*\(\s*['"]\.\/db['"]\s*\)/);
    });
  });

  describe('renderer write guards (db, notes, journalLibrary)', () => {
    it('blocks updateDB, replaceAllData, and clearAllData with toast + Chinese error during active_write_lease', async () => {
      const dbUpdate = vi.fn(async () => ({}));
      const dbReplaceAll = vi.fn(async () => ({}));
      const dbClearAll = vi.fn(async () => ({}));
      const dbRead = vi.fn(async () => ({
        tasks: [],
        habits: [],
        habitRecords: [],
        focusLogs: [],
        countdowns: [],
        journals: {},
        dailyStats: [],
        courses: [],
        courseExceptions: [],
        semesters: [],
        weeklyReviews: [],
      }));

      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        dbRead,
        dbUpdate,
        dbReplaceAll,
        dbClearAll,
      };

      setExternalAgentLeaseState(
        buildLeaseState({
          mode: 'active_write_lease',
          leaseId: 'lease-db-1',
          batchId: 'batch-db-1',
          clientId: 'antigravity',
        }),
      );

      await expect(updateDB('tasks', [])).rejects.toThrow(/只读观战模式/);
      await expect(replaceAllData({ tasks: [] })).rejects.toThrow(/只读观战模式/);
      await expect(clearAllData()).rejects.toThrow(/只读观战模式/);

      expect(dbUpdate).not.toHaveBeenCalled();
      expect(dbReplaceAll).not.toHaveBeenCalled();
      expect(dbClearAll).not.toHaveBeenCalled();
      expect(toastHandler).toHaveBeenCalledTimes(3);
      expect(toastHandler).toHaveBeenCalledWith(
        expect.objectContaining({
          content: expect.stringMatching(/只读观战模式/),
        }),
      );

      // Reading via getDB remains available during spectator mode without firing migration dbUpdate
      await expect(getDB()).resolves.toMatchObject({ tasks: [] });
      expect(dbRead).toHaveBeenCalledTimes(1);
      expect(dbUpdate).not.toHaveBeenCalled();
    });

    it('blocks notes write APIs during active_write_lease and wires onChanged refresh', async () => {
      const notesChangedHolder: { fn: (() => void) | null } = { fn: null };
      const underlyingNotesAPI = {
        readDir: vi.fn(async () => ({ success: true, data: [] })),
        readFile: vi.fn(async () => ({ success: true, content: '# Note' })),
        writeFile: vi.fn(async () => ({ success: true })),
        create: vi.fn(async () => ({ success: true })),
        rename: vi.fn(async () => ({ success: true })),
        delete: vi.fn(async () => ({ success: true })),
        move: vi.fn(async () => ({ success: true })),
        reveal: vi.fn(async () => ({ success: true })),
        openPath: vi.fn(async () => ({ success: true })),
        importMarkdown: vi.fn(async () => ({ success: true })),
        getRoot: vi.fn(async () => 'D:/notes'),
        setRoot: vi.fn(async () => ({ success: true })),
        exportPDF: vi.fn(async () => ({ success: true })),
        search: vi.fn(async () => ({ success: true, results: [] })),
        readMeta: vi.fn(async () => ({ success: true, meta: { version: 1 as const, docs: {} } })),
        writeMeta: vi.fn(async () => ({ success: true })),
        onChanged: vi.fn((cb: () => void) => {
          notesChangedHolder.fn = cb;
          return () => {
            notesChangedHolder.fn = null;
          };
        }),
      };
      (window as unknown as { notesAPI?: unknown }).notesAPI = underlyingNotesAPI;

      setExternalAgentLeaseState(
        buildLeaseState({
          mode: 'active_write_lease',
          leaseId: 'lease-notes',
          batchId: 'batch-notes',
          clientId: 'claude',
        }),
      );

      const api = getNotesAPI();
      await expect(api.writeFile('a.md', 'hello')).resolves.toMatchObject({
        success: false,
        code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });
      await expect(api.create('b.md', 'file')).resolves.toMatchObject({
        success: false,
        code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });
      await expect(api.rename('a.md', 'b.md')).resolves.toMatchObject({
        success: false,
        code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });
      await expect(api.delete('a.md')).resolves.toMatchObject({
        success: false,
        code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });
      await expect(api.move('a.md', 'dir/a.md')).resolves.toMatchObject({
        success: false,
        code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });
      await expect(api.importMarkdown('ext.md')).resolves.toMatchObject({
        success: false,
        code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });
      await expect(api.setRoot('D:/other')).resolves.toMatchObject({
        success: false,
        code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });
      await expect(api.writeMeta({ version: 1, docs: {} })).resolves.toMatchObject({
        success: false,
        code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });

      expect(underlyingNotesAPI.writeFile).not.toHaveBeenCalled();
      expect(underlyingNotesAPI.create).not.toHaveBeenCalled();
      expect(underlyingNotesAPI.rename).not.toHaveBeenCalled();
      expect(underlyingNotesAPI.delete).not.toHaveBeenCalled();
      expect(underlyingNotesAPI.move).not.toHaveBeenCalled();
      expect(underlyingNotesAPI.importMarkdown).not.toHaveBeenCalled();
      expect(underlyingNotesAPI.setRoot).not.toHaveBeenCalled();
      expect(underlyingNotesAPI.writeMeta).not.toHaveBeenCalled();
      expect(toastHandler).toHaveBeenCalled();

      // Reading still works
      await expect(api.readFile('a.md')).resolves.toEqual({ success: true, content: '# Note' });

      const onChangedSpy = vi.fn();
      const unsub = subscribeNotesChanged(onChangedSpy);
      notesChangedHolder.fn?.();
      dispatchNotesChanged();
      expect(onChangedSpy).toHaveBeenCalledTimes(2);
      unsub();
    });

    it('blocks journalLibrary write APIs during rolling_back and wires onChanged refresh', async () => {
      const journalChangedHolder: { fn: (() => void) | null } = { fn: null };
      const underlyingJournalAPI = {
        readDir: vi.fn(async () => ({ success: true, data: [] })),
        readFile: vi.fn(async () => ({ success: true, content: '# 2026-12-18' })),
        writeFile: vi.fn(async () => ({ success: true })),
        search: vi.fn(async () => ({ success: true, results: [] })),
        getRoot: vi.fn(async () => 'D:/journals'),
        openRoot: vi.fn(async () => ({ success: true })),
        openPath: vi.fn(async () => ({ success: true })),
        reveal: vi.fn(async () => ({ success: true })),
        upsertEntry: vi.fn(async () => ({ success: true })),
        getMeta: vi.fn(async () => ({ success: true, meta: {} })),
        updateMeta: vi.fn(async () => ({ success: true })),
        onChanged: vi.fn((cb: () => void) => {
          journalChangedHolder.fn = cb;
          return () => {
            journalChangedHolder.fn = null;
          };
        }),
      };
      (window as unknown as { journalLibraryAPI?: unknown }).journalLibraryAPI = underlyingJournalAPI;

      setExternalAgentLeaseState(
        buildLeaseState({
          mode: 'rolling_back',
          leaseId: 'lease-journal',
          batchId: 'batch-journal',
          clientId: 'zcode',
        }),
      );

      const api = getJournalLibraryAPI();
      await expect(api.writeFile('2026-12-18.md', 'text')).resolves.toMatchObject({
        success: false,
        code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });
      await expect(
        api.upsertEntry({ date: '2026-12-18', lifeLog: 'updated' }),
      ).resolves.toMatchObject({
        success: false,
        code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });
      await expect(
        api.updateMeta({ date: '2026-12-18', starred: true }),
      ).resolves.toMatchObject({
        success: false,
        code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });

      expect(underlyingJournalAPI.writeFile).not.toHaveBeenCalled();
      expect(underlyingJournalAPI.upsertEntry).not.toHaveBeenCalled();
      expect(underlyingJournalAPI.updateMeta).not.toHaveBeenCalled();
      expect(toastHandler).toHaveBeenCalled();

      // Reading still works
      await expect(api.readFile('2026-12-18.md')).resolves.toEqual({
        success: true,
        content: '# 2026-12-18',
      });

      const onChangedSpy = vi.fn();
      const unsub = subscribeJournalLibraryChanged(onChangedSpy);
      journalChangedHolder.fn?.();
      dispatchJournalLibraryChanged();
      expect(onChangedSpy).toHaveBeenCalledTimes(2);
      unsub();
    });
  });

  describe('SpectatorModeBanner UI', () => {
    it('renders nothing when mode === idle', () => {
      const { container } = render(
        <SpectatorModeBanner leaseState={buildLeaseState({ mode: 'idle' })} />,
      );
      expect(container.firstChild).toBeNull();
    });

    it('renders spectator banner in active_write_lease with client name, summary, mutated count, Pending Tray badge, and force-abort DSButton', async () => {
      const onForceAbort = vi.fn();
      render(
        <SpectatorModeBanner
          leaseState={buildLeaseState({
            mode: 'active_write_lease',
            leaseId: 'lease-wb',
            batchId: 'batch-wb',
            clientId: 'workbuddy',
            currentActionSummary: '批量整理今日任务与日记',
            deferredFocusCount: 2,
          })}
          mutatedCount={3}
          onForceAbort={onForceAbort}
        />,
      );

      const banner = screen.getByRole('status');
      expect(banner).toBeInTheDocument();
      expect(banner).toHaveTextContent('只读观战');
      expect(banner).toHaveTextContent(EXTERNAL_CLIENT_META.workbuddy.displayName);
      expect(banner).toHaveTextContent('批量整理今日任务与日记');
      expect(banner).toHaveTextContent('已改 3 条');
      expect(banner).toHaveTextContent('专注暂存 2 条');

      const abortButton = screen.getByRole('button', { name: '一键强制收回并还原' });
      expect(abortButton).toHaveClass('lm-ds-btn');
      fireEvent.click(abortButton);
      await waitFor(() => {
        expect(onForceAbort).toHaveBeenCalledTimes(1);
      });
    });

    it('renders rolling_back state and disables duplicate abort action', () => {
      const onForceAbort = vi.fn();
      render(
        <SpectatorModeBanner
          leaseState={buildLeaseState({
            mode: 'rolling_back',
            leaseId: 'lease-rb',
            batchId: 'batch-rb',
            clientId: 'codex',
            currentActionSummary: '还原操作前快照',
            deferredFocusCount: 1,
          })}
          mutatedCount={2}
          onForceAbort={onForceAbort}
        />,
      );

      const banner = screen.getByRole('status');
      expect(banner).toHaveTextContent('正在回退还原');
      expect(banner).toHaveTextContent(EXTERNAL_CLIENT_META.codex.displayName);
      expect(banner).toHaveTextContent('专注暂存 1 条');

      const abortButton = screen.getByRole('button', { name: '一键强制收回并还原' });
      expect(abortButton).toBeDisabled();
    });

    it('renders deferred_focus_active prompt and dispatches approve/defer callbacks', async () => {
      const onApproveDeferred = vi.fn();
      render(
        <SpectatorModeBanner
          leaseState={buildLeaseState({
            mode: 'deferred_focus_active',
            clientId: 'antigravity',
            currentActionSummary: '请求写入专注计划',
          })}
          onApproveDeferred={onApproveDeferred}
        />,
      );

      const banner = screen.getByRole('status');
      expect(banner).toHaveTextContent('专注进行中');
      expect(banner).toHaveTextContent(EXTERNAL_CLIENT_META.antigravity.displayName);
      expect(banner).toHaveTextContent('请求写入专注计划');

      const approveButton = screen.getByRole('button', { name: '放行写入' });
      const deferButton = screen.getByRole('button', { name: '暂缓' });
      expect(approveButton).toHaveClass('lm-ds-btn');
      expect(deferButton).toHaveClass('lm-ds-btn');

      fireEvent.click(approveButton);
      await waitFor(() => {
        expect(onApproveDeferred).toHaveBeenCalledWith(true);
      });

      fireEvent.click(deferButton);
      await waitFor(() => {
        expect(onApproveDeferred).toHaveBeenCalledWith(false);
      });
    });

    it('reacts to store updates when leaseState prop is omitted', () => {
      const { container } = render(<SpectatorModeBanner />);
      expect(container.firstChild).toBeNull();

      act(() => {
        setExternalAgentLeaseState(
          buildLeaseState({
            mode: 'active_write_lease',
            clientId: 'zcode',
            currentActionSummary: '补充日程安排',
            deferredFocusCount: 0,
          }),
        );
      });

      expect(screen.getByRole('status')).toHaveTextContent(EXTERNAL_CLIENT_META.zcode.displayName);
      expect(screen.getByRole('status')).toHaveTextContent('专注暂存 0 条');
    });

    it('complies with GUARDRAILS §2.7 Chinese rendering and §2.10 anti-regression rules', () => {
      expect(bannerTsxSource).not.toMatch(/\uFFFD/);
      expect(bannerTsxSource).not.toContain('@ant-design/icons');
      expect(bannerTsxSource).not.toContain('lucide-react');
      expect(bannerTsxSource).not.toMatch(/<Modal\b|<Drawer\b/);
      expect(bannerTsxSource).not.toContain('.paper-btn');
      expect(bannerCssSource).not.toContain('.paper-btn');
      expect(bannerCssSource).not.toContain('var(--color-');
    });

    it('separates approve/defer busy states, omits empty meta in deferred_focus_active, and catches standalone errors', async () => {
      let resolveDefer: ((val: { ok: boolean; batchId: string }) => void) | undefined;
      const approveMock = vi.fn(
        () =>
          new Promise<{ ok: boolean; batchId: string }>((resolve) => {
            resolveDefer = resolve;
          }),
      );
      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        externalAgentApproveDeferredWrite: approveMock,
      };

      const { container } = render(
        <SpectatorModeBanner
          leaseState={buildLeaseState({
            mode: 'deferred_focus_active',
            clientId: 'claude',
            currentActionSummary: '等待延后保存',
          })}
        />,
      );

      expect(container.querySelector('.spectator-mode-banner__meta')).toBeNull();
      const summary = screen.getByTestId('spectator-banner-summary');
      expect(summary).toHaveTextContent('写入期间专注完成将延后保存');
      expect(summary).toHaveAttribute('title', expect.stringContaining('延后保存'));

      const approveButton = screen.getByTestId('spectator-banner-approve');
      const deferButton = screen.getByTestId('spectator-banner-defer');
      fireEvent.click(deferButton);

      expect(deferButton).toHaveAttribute('aria-busy', 'true');
      expect(approveButton).not.toHaveAttribute('aria-busy', 'true');
      expect(approveButton).toBeDisabled();
      expect(deferButton).toBeDisabled();

      resolveDefer?.({ ok: false, batchId: 'b-defer' });
      await waitFor(() => {
        expect(approveButton).not.toBeDisabled();
        expect(deferButton).not.toBeDisabled();
      });
    });

    it('renders non-blocking recent write receipt when idle with undo and dismiss actions', async () => {
      const undoSpy = vi.fn(async () => undefined);
      const dismissSpy = vi.fn();
      render(
        <SpectatorModeBanner
          leaseState={buildLeaseState({ mode: 'idle' })}
          recentReceipt={{
            batchId: 'batch-recent-1',
            clientId: 'workbuddy',
            clientDisplayName: '腾讯 WorkBuddy',
            actionSummary: '新增 1 个任务与 1 段日记',
            mutatedCount: 2,
            completedAt: '2026-12-19T05:00:00.000Z',
          }}
          onUndoRecentReceipt={undoSpy}
          onDismissRecentReceipt={dismissSpy}
        />,
      );

      expect(isExternalAgentWriteBlocked()).toBe(false);
      const banner = screen.getByTestId('spectator-mode-banner');
      expect(banner).toHaveAttribute('data-lease-mode', 'recent_receipt');
      expect(banner).toHaveTextContent('协同完成');
      expect(banner).toHaveTextContent('腾讯 WorkBuddy');
      expect(banner).toHaveTextContent('已改 2 条');

      fireEvent.click(screen.getByTestId('spectator-banner-undo-receipt'));
      await waitFor(() => {
        expect(undoSpy).toHaveBeenCalledWith('batch-recent-1');
      });

      fireEvent.click(screen.getByTestId('spectator-banner-dismiss-receipt'));
      expect(dismissSpy).toHaveBeenCalledTimes(1);
    });

    it('shows error toast and keeps receipt on failure, then dismisses on success in default undo handler', async () => {
      const undoBatchSpy = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          batchId: 'b-1',
          errorMessage: '快照已过期',
        })
        .mockResolvedValueOnce({
          ok: true,
          batchId: 'b-1',
        });
      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        externalAgentUndoBatch: undoBatchSpy,
      };
      const dismissSpy = vi.fn();

      render(
        <SpectatorModeBanner
          leaseState={buildLeaseState({ mode: 'idle' })}
          recentReceipt={{
            batchId: 'b-1',
            clientId: 'codex',
            clientDisplayName: 'OpenAI Codex',
            actionSummary: '更新任务',
            mutatedCount: 1,
            completedAt: '2026-12-19T05:00:00.000Z',
          }}
          onDismissRecentReceipt={dismissSpy}
        />,
      );

      fireEvent.click(screen.getByTestId('spectator-banner-undo-receipt'));
      await waitFor(() => {
        expect(undoBatchSpy).toHaveBeenCalledTimes(1);
        expect(toastHandler).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'error',
            content: expect.stringContaining('快照已过期'),
          }),
        );
      });
      expect(dismissSpy).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('spectator-banner-undo-receipt'));
      await waitFor(() => {
        expect(undoBatchSpy).toHaveBeenCalledTimes(2);
        expect(dismissSpy).toHaveBeenCalledTimes(1);
      });
    });

    it('SHELL-7: surfaces stranded deferred focus items even when lease mode is idle and flushes them via button', async () => {
      const flushSpy = vi
        .fn()
        .mockResolvedValueOnce({
          flushedCount: 0,
          failedCount: 1,
          remainingItems: [{ id: 'f-1', enqueuedAt: '2026-12-24T08:00:00.000Z', focusLog: {} }],
          errors: [{ itemId: 'f-1', error: '数据库暂时繁忙' }],
        })
        .mockResolvedValueOnce({
          flushedCount: 1,
          failedCount: 0,
          remainingItems: [],
          errors: [],
        });
      const getLeaseSpy = vi
        .fn()
        .mockResolvedValueOnce(buildLeaseState({ mode: 'idle', deferredFocusCount: 1 }))
        .mockResolvedValueOnce(buildLeaseState({ mode: 'idle', deferredFocusCount: 0 }));

      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        externalAgentFlushFocusTray: flushSpy,
        externalAgentGetLeaseState: getLeaseSpy,
      };

      setExternalAgentLeaseState(
        buildLeaseState({
          mode: 'idle',
          deferredFocusCount: 1,
        }),
      );

      const { container } = render(<SpectatorModeBanner />);

      const banner = screen.getByTestId('spectator-mode-banner');
      expect(banner).toHaveAttribute('data-lease-mode', 'deferred_focus_pending');
      expect(banner).toHaveTextContent('待入库专注');
      expect(banner).toHaveTextContent('专注暂存 1 条');

      const flushBtn = screen.getByTestId('spectator-banner-flush-focus');
      expect(flushBtn).toHaveClass('lm-ds-btn');

      // First click fails -> shows error toast and keeps banner visible
      fireEvent.click(flushBtn);
      await waitFor(() => {
        expect(flushSpy).toHaveBeenCalledTimes(1);
        expect(toastHandler).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'error',
            content: expect.stringContaining('暂时繁忙'),
          }),
        );
      });
      expect(screen.getByTestId('spectator-mode-banner')).toBeInTheDocument();

      // Second click succeeds -> shows success toast and refreshes idle lease state to hide banner
      fireEvent.click(screen.getByTestId('spectator-banner-flush-focus'));
      await waitFor(() => {
        expect(flushSpy).toHaveBeenCalledTimes(2);
        expect(toastHandler).toHaveBeenCalledWith(
          expect.objectContaining({
            type: 'success',
            content: expect.stringContaining('1 条'),
          }),
        );
        expect(container.firstChild).toBeNull();
      });
    });

    it('SHELL-7: preserves deferred focus badge and flush action alongside recent write receipt when idle', async () => {
      const onFlushDeferredFocus = vi.fn(async () => undefined);
      render(
        <SpectatorModeBanner
          leaseState={buildLeaseState({
            mode: 'idle',
            deferredFocusCount: 2,
          })}
          recentReceipt={{
            batchId: 'batch-r1',
            clientId: 'codex',
            clientDisplayName: 'OpenAI Codex',
            actionSummary: '批量整理任务',
            mutatedCount: 3,
            completedAt: '2026-12-24T08:00:00.000Z',
          }}
          onFlushDeferredFocus={onFlushDeferredFocus}
        />,
      );

      const banner = screen.getByTestId('spectator-mode-banner');
      expect(banner).toHaveAttribute('data-lease-mode', 'recent_receipt');
      expect(banner).toHaveTextContent('专注暂存 2 条');

      fireEvent.click(screen.getByTestId('spectator-banner-flush-focus'));
      await waitFor(() => {
        expect(onFlushDeferredFocus).toHaveBeenCalledTimes(1);
      });
    });

    it('EXT-4: opens PaperModal confirmation on POST_BATCH_CONFLICT without leaking force: true and retries with { force: true } on confirm', async () => {
      const undoBatchSpy = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          batchId: 'b-conflict',
          conflict: true,
          errorCode: 'POST_BATCH_CONFLICT',
          errorMessage: '检测到后续修改，如确认覆盖，请传入 force: true 重试。',
        })
        .mockResolvedValueOnce({
          ok: true,
          batchId: 'b-conflict',
        });
      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        externalAgentUndoBatch: undoBatchSpy,
      };
      const dismissSpy = vi.fn();

      render(
        <SpectatorModeBanner
          leaseState={buildLeaseState({ mode: 'idle' })}
          recentReceipt={{
            batchId: 'b-conflict',
            clientId: 'codex',
            clientDisplayName: 'OpenAI Codex',
            actionSummary: '更新任务',
            mutatedCount: 1,
            completedAt: '2026-12-20T05:00:00.000Z',
          }}
          onDismissRecentReceipt={dismissSpy}
        />,
      );

      fireEvent.click(screen.getByTestId('spectator-banner-undo-receipt'));
      const modal = await screen.findByTestId('spectator-banner-force-undo-modal');
      expect(modal).toHaveTextContent('检测到后续新修改');
      expect(document.body.textContent).not.toContain('force: true');
      expect(toastHandler).not.toHaveBeenCalled();
      expect(dismissSpy).not.toHaveBeenCalled();

      fireEvent.click(screen.getByTestId('spectator-banner-force-undo-confirm'));
      await waitFor(() => {
        expect(undoBatchSpy).toHaveBeenCalledWith('b-conflict', { force: true });
        expect(dismissSpy).toHaveBeenCalledTimes(1);
      });
    });

    it('T14-12: unifies busy lock across banner buttons, resumes 5s auto-collapse on force-undo cancel, and dismisses on EXTERNAL_AGENT_BATCH_UNDONE_EVENT', async () => {
      // 1) 统一忙锁：立即入库进行中时，点击一键撤销不可并发触发
      let resolveFlush: (() => void) | null = null;
      const flushSpy = vi.fn(
        () => new Promise<void>((resolve) => {
          resolveFlush = resolve;
        }),
      );
      const undoSpy = vi.fn(async () => undefined);
      const dismissSpy = vi.fn();

      const { rerender } = render(
        <SpectatorModeBanner
          leaseState={buildLeaseState({ mode: 'idle', deferredFocusCount: 1 })}
          recentReceipt={{
            batchId: 'batch-lock-1',
            clientId: 'codex',
            clientDisplayName: 'OpenAI Codex',
            actionSummary: '协同更新任务',
            mutatedCount: 1,
            completedAt: '2026-12-25T05:00:00.000Z',
          }}
          onFlushDeferredFocus={flushSpy}
          onUndoRecentReceipt={undoSpy}
          onDismissRecentReceipt={dismissSpy}
        />,
      );

      fireEvent.click(screen.getByTestId('spectator-banner-flush-focus'));
      fireEvent.click(screen.getByTestId('spectator-banner-undo-receipt'));
      expect(flushSpy).toHaveBeenCalledTimes(1);
      expect(undoSpy).not.toHaveBeenCalled();

      await act(async () => {
        resolveFlush?.();
      });

      // 2) 取消强制撤销冲突弹窗后，恢复 5 秒自动收起计时器
      vi.useFakeTimers();
      try {
        const conflictUndoSpy = vi.fn(async () => ({
          ok: false,
          batchId: 'batch-cancel-timer',
          conflict: true,
          errorCode: 'POST_BATCH_CONFLICT',
        }));

        rerender(
          <SpectatorModeBanner
            leaseState={buildLeaseState({ mode: 'idle' })}
            recentReceipt={{
              batchId: 'batch-cancel-timer',
              clientId: 'codex',
              clientDisplayName: 'OpenAI Codex',
              actionSummary: '冲突回执',
              mutatedCount: 1,
              completedAt: '2026-12-25T05:00:00.000Z',
            }}
            onUndoRecentReceipt={conflictUndoSpy}
            onDismissRecentReceipt={dismissSpy}
          />,
        );

        await act(async () => {
          fireEvent.click(screen.getByTestId('spectator-banner-undo-receipt'));
        });
        const modal = screen.getByTestId('spectator-banner-force-undo-modal');
        expect(modal).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: '取消' }));
        expect(screen.getByTestId('spectator-banner-force-undo-modal')).toHaveClass('paper-modal__shell--closing');
        expect(dismissSpy).not.toHaveBeenCalled();

        await act(async () => {
          vi.advanceTimersByTime(600);
        });
        expect(screen.queryByTestId('spectator-banner-force-undo-modal')).toBeNull();
        expect(dismissSpy).not.toHaveBeenCalled();

        await act(async () => {
          vi.advanceTimersByTime(4399);
        });
        expect(dismissSpy).not.toHaveBeenCalled();

        await act(async () => {
          vi.advanceTimersByTime(1);
        });
        expect(dismissSpy).toHaveBeenCalledTimes(1);
      } finally {
        vi.useRealTimers();
      }

      // 3) 控制中心广播撤销事件后，同批次横幅立即自动收起
      const broadcastDismissSpy = vi.fn();
      rerender(
        <SpectatorModeBanner
          leaseState={buildLeaseState({ mode: 'idle' })}
          recentReceipt={{
            batchId: 'batch-sync-hub',
            clientId: 'claude',
            clientDisplayName: 'Claude',
            actionSummary: '控制中心同步测试',
            mutatedCount: 2,
            completedAt: '2026-12-25T05:05:00.000Z',
          }}
          onDismissRecentReceipt={broadcastDismissSpy}
        />,
      );

      expect(screen.getByTestId('spectator-mode-banner')).toBeInTheDocument();
      act(() => {
        window.dispatchEvent(
          new CustomEvent(EXTERNAL_AGENT_BATCH_UNDONE_EVENT, {
            detail: { batchId: 'batch-sync-hub' },
          }),
        );
      });
      expect(broadcastDismissSpy).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('spectator-mode-banner')).toBeNull();
    });

    it('UI-01: keeps force-undo PaperModal mounted during same-batch rolling_back even if recentReceipt becomes null, and clears on different batch rollback', async () => {
      const undoBatchSpy = vi.fn().mockResolvedValueOnce({
        ok: false,
        batchId: 'b-hoist',
        conflict: true,
        errorCode: 'POST_BATCH_CONFLICT',
      });
      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        externalAgentUndoBatch: undoBatchSpy,
      };

      const { rerender } = render(
        <SpectatorModeBanner
          leaseState={buildLeaseState({ mode: 'idle' })}
          recentReceipt={{
            batchId: 'b-hoist',
            clientId: 'codex',
            clientDisplayName: 'OpenAI Codex',
            actionSummary: '更新任务',
            mutatedCount: 1,
            completedAt: '2026-12-30T05:00:00.000Z',
          }}
        />,
      );

      fireEvent.click(screen.getByTestId('spectator-banner-undo-receipt'));
      expect(await screen.findByTestId('spectator-banner-force-undo-modal')).toBeInTheDocument();

      // Same-batch rolling_back with recentReceipt transiently null must keep the modal mounted
      rerender(
        <SpectatorModeBanner
          leaseState={buildLeaseState({ mode: 'rolling_back', batchId: 'b-hoist', clientId: 'codex' })}
          recentReceipt={null}
        />,
      );
      expect(screen.getByTestId('spectator-banner-force-undo-modal')).toBeInTheDocument();

      // Different-batch rolling_back clears pendingForceUndoBatchId and starts closing the modal
      rerender(
        <SpectatorModeBanner
          leaseState={buildLeaseState({ mode: 'rolling_back', batchId: 'b-other', clientId: 'claude' })}
          recentReceipt={null}
        />,
      );
      await waitFor(() => {
        const modal = screen.queryByTestId('spectator-banner-force-undo-modal');
        expect(!modal || modal.classList.contains('paper-modal__shell--closing')).toBe(true);
      });
    });

    it('UI-02 & UI-06: isolates dirty claims by ownerToken and resolves Chinese labels with fallback', () => {
      markRendererDirty('notes-editor', '自定义笔记标签', 'inst-a');
      markRendererDirty('notes-editor', '本地笔记', 'inst-b');
      expect(getDirtyRendererState().dirtySourceIds).toEqual(['notes-editor']);
      expect(resolveDirtySourceLabel('notes-editor')).toBe('自定义笔记标签');

      clearRendererDirty('notes-editor', 'inst-a');
      expect(getDirtyRendererState().isDirty).toBe(true);
      expect(getDirtyRendererState().dirtySourceIds).toEqual(['notes-editor']);
      expect(resolveDirtySourceLabel('notes-editor')).toBe('本地笔记');

      // Default omitted ownerToken remains backward compatible
      markRendererDirty('settings-center');
      expect(getDirtyRendererState().dirtySourceIds).toContain('settings-center');
      expect(resolveDirtySourceLabel('settings-center')).toBe('设置中心');
      expect(resolveDirtySourceLabel('journal-library-editor')).toBe('日记库');
      expect(resolveDirtySourceLabel('daily-summary-journal')).toBe('今日记录');
      expect(resolveDirtySourceLabel('weekly-review')).toBe('每周回顾');
      expect(resolveDirtySourceLabel('sleep-health')).toBe('睡眠记录');
      expect(resolveDirtySourceLabel('unknown-custom-source')).toBe('unknown-custom-source');

      clearRendererDirty('notes-editor', 'inst-b');
      expect(getDirtyRendererState().dirtySourceIds).toEqual(['settings-center']);
      clearRendererDirty('settings-center');
      expect(getDirtyRendererState().isDirty).toBe(false);
    });

    it('syncs dirty state before non-forced undo, displays conflict errorMessage, and supports cancel vs forced undo transaction', async () => {
      const reportDirtySpy = vi.fn(async () => undefined);
      const undoBatchSpy = vi
        .fn()
        .mockResolvedValueOnce({
          ok: false,
          batchId: 'b-dirty',
          conflict: true,
          errorCode: 'POST_BATCH_CONFLICT',
          errorMessage: '检测到「本地笔记」存在尚未保存的本地修改，继续撤销将覆盖这些未保存草稿。',
        })
        .mockResolvedValueOnce({
          ok: false,
          batchId: 'b-dirty',
          conflict: true,
          errorCode: 'POST_BATCH_CONFLICT',
          errorMessage: '检测到「本地笔记」存在尚未保存的本地修改，继续撤销将覆盖这些未保存草稿。',
        })
        .mockResolvedValueOnce({
          ok: true,
          batchId: 'b-dirty',
        });
      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        externalAgentReportDirtyState: reportDirtySpy,
        externalAgentUndoBatch: undoBatchSpy,
      };

      markRendererDirty('notes-editor', '本地笔记', 'inst-dirty');
      reportDirtySpy.mockClear();

      render(
        <SpectatorModeBanner
          leaseState={buildLeaseState({ mode: 'idle' })}
          recentReceipt={{
            batchId: 'b-dirty',
            clientId: 'codex',
            clientDisplayName: 'OpenAI Codex',
            actionSummary: '追加笔记',
            mutatedCount: 1,
            completedAt: '2026-12-30T05:00:00.000Z',
          }}
        />,
      );

      fireEvent.click(screen.getByTestId('spectator-banner-undo-receipt'));
      const modal = await screen.findByTestId('spectator-banner-force-undo-modal');
      expect(reportDirtySpy).toHaveBeenCalledWith(
        expect.objectContaining({ isDirty: true, dirtySourceIds: ['notes-editor'] }),
      );
      expect(modal).toHaveTextContent('检测到「本地笔记」存在尚未保存的本地修改');

      // 取消不触发强制撤销
      fireEvent.click(screen.getByRole('button', { name: '取消' }));
      await waitFor(() => {
        const closedOrClosing = screen.queryByTestId('spectator-banner-force-undo-modal');
        expect(!closedOrClosing || closedOrClosing.classList.contains('paper-modal__shell--closing')).toBe(true);
      });
      expect(undoBatchSpy).toHaveBeenCalledTimes(1);

      // 再次点击并选择覆盖并强制撤销
      fireEvent.click(screen.getByTestId('spectator-banner-undo-receipt'));
      await waitFor(() => {
        expect(undoBatchSpy).toHaveBeenCalledTimes(2);
        const reopenedModal = screen.getByTestId('spectator-banner-force-undo-modal');
        expect(reopenedModal).not.toHaveClass('paper-modal__shell--closing');
        expect(screen.getByTestId('spectator-banner-force-undo-confirm')).not.toBeDisabled();
      });
      fireEvent.click(screen.getByTestId('spectator-banner-force-undo-confirm'));
      await waitFor(() => {
        expect(undoBatchSpy).toHaveBeenLastCalledWith('b-dirty', { force: true });
      });

      clearRendererDirty('notes-editor', 'inst-dirty');
    });
  });
});

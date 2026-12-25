import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  addFocusSession,
  createFocusCommands,
  deleteFocusSession,
  replaceFocusSession,
  restoreFocusSessions,
} from './focus';
import * as dbSnapshot from '../services/dbSnapshot';
import {
  createInitialExternalAgentLeaseState,
  resetExternalAgentLeaseStateForTests,
  setExternalAgentLeaseState,
} from '../services/externalAgentLeaseState';
import type { FocusLog } from '../types';

describe('T08-01: focus commands atomic IPC path', () => {
  const originalElectronApi = (window as { electronAPI?: unknown }).electronAPI;

  beforeEach(() => {
    vi.restoreAllMocks();
    resetExternalAgentLeaseStateForTests();
  });

  afterEach(() => {
    resetExternalAgentLeaseStateForTests();
    if (originalElectronApi === undefined) {
      delete (window as { electronAPI?: unknown }).electronAPI;
    } else {
      (window as { electronAPI?: unknown }).electronAPI = originalElectronApi;
    }
  });

  it('routes add/replace/delete/restore through single atomic window.electronAPI.focusLogMutate and invalidates rawDbSnapshot', async () => {
    const focusLogMutate = vi.fn(async (req: { action: string }) => {
      if (req.action === 'replace') {
        return { action: 'replace' as const, ok: true as const, changed: true };
      }
      return { action: req.action as 'add' | 'delete' | 'restore', ok: true as const };
    });
    const dbRead = vi.fn();
    const dbUpdate = vi.fn();

    (window as { electronAPI?: unknown }).electronAPI = {
      focusLogMutate,
      dbRead,
      dbUpdate,
    };

    const invalidateSpy = vi.spyOn(dbSnapshot, 'invalidateRawDbSnapshot');

    const logInput: Omit<FocusLog, 'id'> = {
      date: '2026-12-25',
      startTime: '09:00',
      endTime: '09:25',
      duration: 25,
      tag: '原子专注测试',
      taskId: 'task-1',
    };

    await addFocusSession(logInput, { dateKind: 'logical' });
    expect(focusLogMutate).toHaveBeenLastCalledWith({
      action: 'add',
      log: logInput,
      options: { dateKind: 'logical' },
    });

    const replaceResult = await replaceFocusSession('focus-1', logInput, { dateKind: 'logical' });
    expect(replaceResult).toEqual({ changed: true });
    expect(focusLogMutate).toHaveBeenLastCalledWith({
      action: 'replace',
      recordId: 'focus-1',
      log: logInput,
      options: { dateKind: 'logical' },
    });

    await deleteFocusSession('focus-1');
    expect(focusLogMutate).toHaveBeenLastCalledWith({
      action: 'delete',
      recordId: 'focus-1',
    });

    const restoreList: FocusLog[] = [
      {
        id: 'focus-1',
        ...logInput,
        deletedAt: '2026-12-25T10:00:00.000Z',
      },
    ];
    await restoreFocusSessions(restoreList);
    expect(focusLogMutate).toHaveBeenLastCalledWith({
      action: 'restore',
      logs: restoreList,
    });

    // Empty restore array is a no-op
    focusLogMutate.mockClear();
    await restoreFocusSessions([]);
    expect(focusLogMutate).not.toHaveBeenCalled();

    // Must not perform fragmented dbRead/dbUpdate calls when focusLogMutate is used
    expect(dbRead).not.toHaveBeenCalled();
    expect(dbUpdate).not.toHaveBeenCalled();
    // 4 mutations x (before + after invalidation) = 8 calls
    expect(invalidateSpy).toHaveBeenCalledTimes(8);
  });

  it('blocks desktop focusLogMutate calls when external agent write lease is active', async () => {
    const focusLogMutate = vi.fn(async () => ({ action: 'add' as const, ok: true as const }));
    (window as { electronAPI?: unknown }).electronAPI = { focusLogMutate };

    setExternalAgentLeaseState({
      ...createInitialExternalAgentLeaseState(),
      mode: 'active_write_lease',
      clientId: 'codex',
      clientDisplayName: 'Codex',
    });

    await expect(
      addFocusSession({
        date: '2026-12-25',
        startTime: '10:00',
        endTime: '10:25',
        duration: 25,
        tag: '观战模式测试',
      }),
    ).rejects.toMatchObject({ code: 'EXTERNAL_WRITE_LEASE_ACTIVE' });
    expect(focusLogMutate).not.toHaveBeenCalled();
  });

  it('falls back to repository path when focusLogMutate is absent', async () => {
    const snapshot = {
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
      settings: undefined as never,
    };

    const appRepo = {
      readSnapshot: vi.fn(async () => snapshot),
      writeCollection: vi.fn(async () => snapshot),
    };
    const focusRepo = {
      writeAll: vi.fn(async (logs: FocusLog[]) => logs),
    };

    // Even if window.electronAPI.focusLogMutate exists, injected custom repos stay on repository path;
    // and without focusLogMutate on window, default commands also use repository path.
    (window as { electronAPI?: unknown }).electronAPI = {};
    const commands = createFocusCommands({
      appRepo: appRepo as never,
      focusRepo,
      createId: () => 'fallback-focus-1',
      now: () => '2026-12-25T10:00:00.000Z',
    });

    await commands.addFocusSession({
      date: '2026-12-25',
      startTime: '10:00',
      endTime: '10:15',
      duration: 15,
      tag: 'Mock Fallback',
    });

    expect(focusRepo.writeAll).toHaveBeenCalledWith([
      expect.objectContaining({ id: 'fallback-focus-1', duration: 15 }),
    ]);
  });
});

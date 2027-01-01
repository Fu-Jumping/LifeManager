import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  attachRunSubscriber,
  cancelActiveRun,
  completeActiveRun,
  detachRunSubscriber,
  getActiveRun,
  hasActiveRunSubscribers,
  listActiveSessionIds,
  registerActiveRun,
  resetActiveRunRegistryForTests,
  transferActiveRunOwner,
  updateActiveRunSnapshot,
  type ActiveAgentRunEntry,
  type ActiveRunEventType,
} from './aiActiveRunRegistry';

describe('aiActiveRunRegistry', () => {
  afterEach(() => {
    resetActiveRunRegistryForTests();
  });

  it('registers, updates, lists, and completes an active run with snapshot isolation', () => {
    const cancelFn = vi.fn();
    const registered = registerActiveRun({
      sessionId: 'sess-1',
      runId: 'run-1',
      assistantMessageId: 'msg-1',
      ownerSurfaceId: 'surface-a',
      startedAtMs: 1000,
      isIncognito: false,
      cancelFn,
    });

    expect(registered.snapshot.text).toBe('');
    expect(listActiveSessionIds()).toEqual(['sess-1']);

    const updated = updateActiveRunSnapshot('sess-1', {
      text: '你好',
      thinking: '先想一下',
      statusText: '正在思考…',
      steps: [{
        id: 'tc-1',
        toolName: 'tasks.list',
        status: 'succeeded',
        startedAt: '2027-01-01T00:00:00.000Z',
      }],
      blocks: [{ kind: 'text', text: '你好' }],
      updatedAtMs: 2000,
    }, 'run-1');

    expect(updated?.snapshot.text).toBe('你好');
    expect(updated?.snapshot.steps).toHaveLength(1);
    expect(getActiveRun('sess-1')?.snapshot.updatedAtMs).toBe(2000);

    // 外部改动返回副本不影响注册表内部状态
    updated!.snapshot.text = 'MUTATED';
    updated!.snapshot.steps.pop();
    expect(getActiveRun('sess-1')?.snapshot.text).toBe('你好');
    expect(getActiveRun('sess-1')?.snapshot.steps).toHaveLength(1);

    // 旧 runId 写入与完成均被忽略
    expect(updateActiveRunSnapshot('sess-1', { text: 'STALE' }, 'old-run')).toBeUndefined();
    expect(completeActiveRun('sess-1', 'old-run')).toBe(false);
    expect(getActiveRun('sess-1')?.runId).toBe('run-1');

    expect(completeActiveRun('sess-1', 'run-1')).toBe(true);
    expect(getActiveRun('sess-1')).toBeUndefined();
    expect(listActiveSessionIds()).toEqual([]);
  });

  it('supports detaching on unmount, keeping stream alive, and reattaching with replay + owner takeover', () => {
    const eventsA: Array<[ActiveRunEventType, string]> = [];
    const eventsB: Array<[ActiveRunEventType, string]> = [];

    const listenerA = (entry: ActiveAgentRunEntry, event: ActiveRunEventType) => {
      eventsA.push([event, entry.snapshot.text]);
    };
    const unsubscribeA = attachRunSubscriber('sess-2', listenerA);

    registerActiveRun({
      sessionId: 'sess-2',
      runId: 'run-2',
      ownerSurfaceId: 'drawer-1',
      isIncognito: false,
      cancelFn: vi.fn(),
    });
    updateActiveRunSnapshot('sess-2', { text: '第一段' }, 'run-2');

    // 模拟切页或关闭抽屉卸载表面 A
    unsubscribeA();
    updateActiveRunSnapshot('sess-2', { text: '第一段，后台继续输出' }, 'run-2');

    // 新表面 B 挂载并重连，带即时重放与接管
    const listenerB = (entry: ActiveAgentRunEntry, event: ActiveRunEventType) => {
      eventsB.push([event, entry.snapshot.text]);
    };
    attachRunSubscriber('sess-2', listenerB, { replayCurrent: true });
    const takenOver = transferActiveRunOwner('sess-2', 'workbench-2', 'run-2');
    expect(takenOver?.ownerSurfaceId).toBe('workbench-2');

    updateActiveRunSnapshot('sess-2', { text: '第一段，后台继续输出，已接管' }, 'run-2');
    completeActiveRun('sess-2', 'run-2');
    detachRunSubscriber('sess-2', listenerB);

    expect(eventsA).toEqual([
      ['registered', ''],
      ['updated', '第一段'],
    ]);
    expect(eventsB).toEqual([
      ['updated', '第一段，后台继续输出'],
      ['updated', '第一段，后台继续输出'],
      ['updated', '第一段，后台继续输出，已接管'],
      ['completed', '第一段，后台继续输出，已接管'],
    ]);
  });

  it('marks isCancelling and awaits cancelFn when cancelling active run', async () => {
    const cancelSpy = vi.fn(async () => undefined);
    const updates: boolean[] = [];
    attachRunSubscriber('sess-3', (entry) => {
      updates.push(entry.isCancelling);
    });

    registerActiveRun({
      sessionId: 'sess-3',
      runId: 'run-3',
      ownerSurfaceId: 'surface-1',
      isIncognito: true,
      cancelFn: cancelSpy,
    });

    expect(await cancelActiveRun('sess-3', 'wrong-run')).toBe(false);
    expect(cancelSpy).not.toHaveBeenCalled();

    expect(await cancelActiveRun('sess-3', 'run-3')).toBe(true);
    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(getActiveRun('sess-3')?.isCancelling).toBe(true);
    expect(updates).toEqual([false, true]);
  });

  it('tracks subscriber presence, replacedFinalReply, and completion payload delivery', () => {
    expect(hasActiveRunSubscribers('sess-4')).toBe(false);
    const completedEntries: ActiveAgentRunEntry[] = [];
    let seenReplaced: boolean | undefined;
    const unsubscribe = attachRunSubscriber('sess-4', (entry, event) => {
      if (event === 'updated') {
        seenReplaced = entry.snapshot.replacedFinalReply;
      }
      if (event === 'completed') {
        completedEntries.push(entry);
      }
    });
    expect(hasActiveRunSubscribers('sess-4')).toBe(true);

    registerActiveRun({
      sessionId: 'sess-4',
      runId: 'run-4',
      assistantMessageId: 'msg-4',
      ownerSurfaceId: 'surface-1',
      isIncognito: true,
      cancelFn: vi.fn(),
    });
    updateActiveRunSnapshot('sess-4', { text: '重写后', replacedFinalReply: true }, 'run-4');
    expect(seenReplaced).toBe(true);

    updateActiveRunSnapshot('sess-4', { text: '重写后继续', replacedFinalReply: undefined }, 'run-4');
    expect(seenReplaced).toBeUndefined();

    expect(completeActiveRun('sess-4', 'run-4', {
      status: 'failed',
      errorMessage: '超时',
      clearPendingRunId: 'run-4',
    })).toBe(true);
    expect(completedEntries).toHaveLength(1);
    expect(completedEntries[0]?.completion).toMatchObject({
      status: 'failed',
      errorMessage: '超时',
      clearPendingRunId: 'run-4',
    });

    unsubscribe();
    expect(hasActiveRunSubscribers('sess-4')).toBe(false);
  });
});

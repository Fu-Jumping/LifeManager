import { describe, expect, it } from 'vitest';
import {
  enqueueCollectionOp,
  enqueueCollectionOps,
  enqueueCollectionsOp,
  isAnyCollectionLockActive,
  isCollectionLockActive,
} from './commandQueue';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('commandQueue', () => {
  it('serializes operations with the same collectionKey strictly in order', async () => {
    const events: string[] = [];

    const first = enqueueCollectionOp('tasks-test', async () => {
      events.push('first:start');
      await delay(20);
      events.push('first:end');
      return 1;
    });

    const second = enqueueCollectionOp('tasks-test', async () => {
      events.push('second:start');
      events.push('second:end');
      return 2;
    });

    const results = await Promise.all([first, second]);

    expect(results).toEqual([1, 2]);
    expect(events).toEqual([
      'first:start',
      'first:end',
      'second:start',
      'second:end',
    ]);
  });

  it('does not break the queue when a previous operation rejects', async () => {
    const first = enqueueCollectionOp('habits-test', async () => {
      throw new Error('boom');
    });
    const second = enqueueCollectionOp('habits-test', async () => 'recovered');

    await expect(first).rejects.toThrow('boom');
    await expect(second).resolves.toBe('recovered');
  });

  it('runs operations on different collectionKeys independently', async () => {
    const events: string[] = [];

    const slow = enqueueCollectionOp('collection-a', async () => {
      events.push('a:start');
      await delay(25);
      events.push('a:end');
    });

    const fast = enqueueCollectionOp('collection-b', async () => {
      events.push('b:run');
    });

    await Promise.all([slow, fast]);

    expect(events.indexOf('b:run')).toBeLessThan(events.indexOf('a:end'));
  });

  it('acquires multiple collection locks in deterministic order without deadlocking', async () => {
    const events: string[] = [];

    const first = enqueueCollectionOps(['tasks', 'focusLogs', 'tasks'], async () => {
      events.push('multi1:start');
      await delay(20);
      events.push('multi1:end');
      return 'one';
    });

    const second = enqueueCollectionOps(['progressRecords', 'tasks', 'focusLogs'], async () => {
      events.push('multi2:start');
      events.push('multi2:end');
      return 'two';
    });

    const third = enqueueCollectionOp('focusLogs', async () => {
      events.push('single:run');
      return 'three';
    });

    const results = await Promise.all([first, second, third]);
    expect(results).toEqual(['one', 'two', 'three']);
    expect(events.indexOf('multi1:end')).toBeLessThan(events.indexOf('multi2:start'));
    expect(events.indexOf('multi1:end')).toBeLessThan(events.indexOf('single:run'));
  });

  it('STOR-3: marks collection locks active synchronously on enqueue and clears them after completion or rejection', async () => {
    expect(isCollectionLockActive('sync-tasks')).toBe(false);
    expect(isAnyCollectionLockActive(['sync-tasks', 'sync-focus'])).toBe(false);

    const pending = enqueueCollectionsOp(['sync-tasks', 'sync-focus'], async () => {
      await delay(10);
      return 'ok';
    });

    // 同步可见：即使微任务尚未执行，锁状态也已立即生效
    expect(isCollectionLockActive('sync-tasks')).toBe(true);
    expect(isCollectionLockActive('sync-focus')).toBe(true);
    expect(isAnyCollectionLockActive(['other', 'sync-focus'])).toBe(true);

    await expect(pending).resolves.toBe('ok');
    expect(isCollectionLockActive('sync-tasks')).toBe(false);
    expect(isCollectionLockActive('sync-focus')).toBe(false);

    const failing = enqueueCollectionsOp(['sync-tasks', 'sync-focus'], async () => {
      throw new Error('multi-fail');
    });
    expect(isCollectionLockActive('sync-tasks')).toBe(true);

    await expect(failing).rejects.toThrow('multi-fail');
    expect(isCollectionLockActive('sync-tasks')).toBe(false);
    expect(isCollectionLockActive('sync-focus')).toBe(false);
  });

  it('STOR-3: enqueueCollectionsOp serializes cyclic overlapping multi-key sets and single-key writers in FIFO order without deadlocks', async () => {
    const events: string[] = [];

    // 构造三元环形重叠锁 (A,B) -> (B,C) -> (C,A)，并在首项后立即插入单集合写 B
    const op1 = enqueueCollectionsOp(['tasks', 'focusLogs'], async () => {
      events.push('op1:start');
      await delay(20);
      events.push('op1:end');
      return 1;
    });

    const singleTask = enqueueCollectionOp('tasks', async () => {
      events.push('single-tasks:start');
      await delay(10);
      events.push('single-tasks:end');
      return 2;
    });

    const op2 = enqueueCollectionsOp(['focusLogs', 'dailyStats'], async () => {
      events.push('op2:start');
      await delay(10);
      events.push('op2:end');
      return 3;
    });

    const op3 = enqueueCollectionsOp(['dailyStats', 'tasks'], async () => {
      events.push('op3:start');
      events.push('op3:end');
      return 4;
    });

    // 互不重叠的独立多集合应可并行完成，不被上述链条阻塞
    const disjoint = enqueueCollectionsOp(['habits', 'countdowns'], async () => {
      events.push('disjoint:run');
      return 5;
    });

    const results = await Promise.all([op1, singleTask, op2, op3, disjoint]);

    expect(results).toEqual([1, 2, 3, 4, 5]);
    // 严格 FIFO：单集合写不能插队到已入队的 op1 之前，且 op3 必须等待 singleTask 与 op2 都结束
    expect(events.indexOf('op1:end')).toBeLessThan(events.indexOf('single-tasks:start'));
    expect(events.indexOf('op1:end')).toBeLessThan(events.indexOf('op2:start'));
    expect(events.indexOf('single-tasks:end')).toBeLessThan(events.indexOf('op3:start'));
    expect(events.indexOf('op2:end')).toBeLessThan(events.indexOf('op3:start'));
    expect(events.indexOf('disjoint:run')).toBeLessThan(events.indexOf('op1:end'));
  });
});

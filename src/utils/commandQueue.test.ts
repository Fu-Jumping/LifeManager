import { describe, expect, it } from 'vitest';
import { enqueueCollectionOp, enqueueCollectionOps } from './commandQueue';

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
});

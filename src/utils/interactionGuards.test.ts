import { describe, expect, it } from 'vitest';
import { createActionLock, isImeComposingEvent } from './interactionGuards';

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('interactionGuards', () => {
  it('blocks re-entrant async execution synchronously in createActionLock', async () => {
    const lock = createActionLock();
    let runs = 0;

    const first = lock.run(async () => {
      runs += 1;
      await delay(20);
      return 'ok';
    });
    const second = lock.run(async () => {
      runs += 1;
      return 'duplicate';
    });

    const [res1, res2] = await Promise.all([first, second]);
    expect(runs).toBe(1);
    expect(res1).toEqual({ skipped: false, value: 'ok' });
    expect(res2).toEqual({ skipped: true });
    expect(lock.isLocked()).toBe(false);
  });

  it('releases the lock even when the guarded task throws', async () => {
    const lock = createActionLock();
    await expect(lock.run(async () => {
      throw new Error('fail');
    })).rejects.toThrow('fail');

    expect(lock.isLocked()).toBe(false);
    const next = await lock.run(async () => 42);
    expect(next).toEqual({ skipped: false, value: 42 });
  });

  it('detects IME composing events across native and React isComposing, keyCode 229, and Process key (AIFE-12)', () => {
    expect(isImeComposingEvent({ nativeEvent: { isComposing: true } })).toBe(true);
    expect(isImeComposingEvent({ isComposing: true, key: 'Escape', keyCode: 27 })).toBe(true);
    expect(isImeComposingEvent({ nativeEvent: { keyCode: 229 } })).toBe(true);
    expect(isImeComposingEvent({ keyCode: 229 })).toBe(true);
    expect(isImeComposingEvent({ key: 'Process', isComposing: false })).toBe(true);
    expect(isImeComposingEvent({ isComposing: false, key: 'Escape', keyCode: 27 })).toBe(false);
    expect(isImeComposingEvent({ nativeEvent: { isComposing: false, keyCode: 13 } })).toBe(false);
  });
});

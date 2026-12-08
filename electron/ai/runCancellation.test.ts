// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { ipcMainHandleMock, ipcMainRemoveHandlerMock } = vi.hoisted(() => ({
  ipcMainHandleMock: vi.fn(),
  ipcMainRemoveHandlerMock: vi.fn(),
}));

vi.mock('electron', () => ({
  ipcMain: {
    handle: ipcMainHandleMock,
    removeHandler: ipcMainRemoveHandlerMock,
  },
}));

import {
  AI_CANCEL_RUN_CHANNEL,
  AI_RUN_CANCEL_TOMBSTONE_TTL_MS,
  cancelAIRun,
  createAIRunCancellationRegistry,
  registerAIRun,
  resetAIRunCancellationForTests,
  setupAIRunCancellation,
  withRunCancellation,
} from './runCancellation';

describe('AI runCancellation registry', () => {
  beforeEach(() => {
    resetAIRunCancellationForTests();
    vi.clearAllMocks();
  });

  it('aborts an active registered run when cancelAIRun is called', () => {
    const registration = registerAIRun('run-active-1');
    expect(registration.signal).toBeDefined();
    expect(registration.signal?.aborted).toBe(false);

    const cancelled = cancelAIRun('run-active-1');
    expect(cancelled).toBe(true);
    expect(registration.signal?.aborted).toBe(true);

    // 幂等清理：重复调用 cleanup 不抛错。
    expect(() => {
      registration.cleanup();
      registration.cleanup();
    }).not.toThrow();
  });

  it('aborts immediately on registerAIRun when cancelAIRun arrived before registration (tombstone)', () => {
    let currentTime = 1_000;
    const registry = createAIRunCancellationRegistry({
      tombstoneTtlMs: AI_RUN_CANCEL_TOMBSTONE_TTL_MS,
      now: () => currentTime,
    });

    expect(registry.cancelAIRun('run-early')).toBe(true);

    const withinTtl = registry.registerAIRun('run-early');
    expect(withinTtl.signal?.aborted).toBe(true);
    withinTtl.cleanup();

    // 超过 30 秒 TTL 后墓碑过期，同名 runId 不再被误伤。
    currentTime += AI_RUN_CANCEL_TOMBSTONE_TTL_MS + 1;
    const afterTtl = registry.registerAIRun('run-early');
    expect(afterTtl.signal?.aborted).toBe(false);
    afterTtl.cleanup();
  });

  it('ignores blank runIds cleanly without registering controllers', () => {
    const emptyReg = registerAIRun('   ');
    expect(emptyReg.signal).toBeUndefined();
    expect(() => emptyReg.cleanup()).not.toThrow();
    expect(cancelAIRun('')).toBe(false);
    expect(cancelAIRun(null)).toBe(false);
  });

  it('cleans up via withRunCancellation on both resolve and reject', async () => {
    let capturedSignal: AbortSignal | undefined;
    const value = await withRunCancellation('run-with-ok', async (signal) => {
      capturedSignal = signal;
      expect(signal?.aborted).toBe(false);
      return 'done';
    });
    expect(value).toBe('done');
    expect(capturedSignal?.aborted).toBe(false);

    await expect(withRunCancellation('run-with-err', async (signal) => {
      expect(signal?.aborted).toBe(false);
      throw new Error('boom');
    })).rejects.toThrow('boom');
  });

  it('registers the ai:cancel-run IPC handler via setupAIRunCancellation', async () => {
    setupAIRunCancellation();

    expect(ipcMainRemoveHandlerMock).toHaveBeenCalledWith(AI_CANCEL_RUN_CHANNEL);
    expect(ipcMainHandleMock).toHaveBeenCalledWith(
      AI_CANCEL_RUN_CHANNEL,
      expect.any(Function),
    );

    const handler = ipcMainHandleMock.mock.calls[0]?.[1] as (
      event: unknown,
      runId: string,
    ) => boolean;
    const reg = registerAIRun('run-ipc-1');
    expect(reg.signal?.aborted).toBe(false);

    expect(handler({}, 'run-ipc-1')).toBe(true);
    expect(reg.signal?.aborted).toBe(true);
    reg.cleanup();
  });
});

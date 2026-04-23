// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

type FakeConsole = Pick<Console, 'log' | 'info' | 'warn' | 'error' | 'debug'>;

const createFakeConsole = (impl: (...args: unknown[]) => unknown): FakeConsole => ({
  log: impl,
  info: impl,
  warn: impl,
  error: impl,
  debug: impl,
});

describe('electron safe main-process logging', () => {
  it('swallows broken-pipe console writes after patching the console object', async () => {
    const mod = await import('./safeMainProcessLogging');
    const brokenPipeError = Object.assign(new Error('broken pipe'), { code: 'EPIPE' });
    const fakeConsole = createFakeConsole(
      vi.fn(() => {
        throw brokenPipeError;
      }),
    );

    mod.patchConsoleWithSafeWrites(fakeConsole);

    expect(() => fakeConsole.log('[DB Update]')).not.toThrow();
    expect(() => fakeConsole.error('[DB Update]')).not.toThrow();
  });

  it('rethrows unrelated console write failures after patching the console object', async () => {
    const mod = await import('./safeMainProcessLogging');
    const unexpectedError = Object.assign(new Error('unexpected failure'), { code: 'EINVAL' });
    const fakeConsole = createFakeConsole(
      vi.fn(() => {
        throw unexpectedError;
      }),
    );

    mod.patchConsoleWithSafeWrites(fakeConsole);

    expect(() => fakeConsole.log('[DB Update]')).toThrow(unexpectedError);
  });

  it('swallows broken-pipe console writes even when the thrown value is not an Error instance', async () => {
    const mod = await import('./safeMainProcessLogging');
    const fakeConsole = createFakeConsole(
      vi.fn(() => {
        throw {
          code: 'EPIPE',
          message: 'EPIPE: broken pipe, write',
        };
      }),
    );

    mod.patchConsoleWithSafeWrites(fakeConsole);

    expect(() => fakeConsole.log('[DB Update]')).not.toThrow();
    expect(() => fakeConsole.warn('[DB Update]')).not.toThrow();
  });

  it('patches a console object only once', async () => {
    const mod = await import('./safeMainProcessLogging');
    const fakeConsole = createFakeConsole(vi.fn(() => undefined));

    mod.patchConsoleWithSafeWrites(fakeConsole);
    const firstLog = fakeConsole.log;

    mod.patchConsoleWithSafeWrites(fakeConsole);

    expect(fakeConsole.log).toBe(firstLog);
  });
});

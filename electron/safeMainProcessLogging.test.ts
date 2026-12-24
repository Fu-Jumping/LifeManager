// @vitest-environment node
import { EventEmitter } from 'node:events';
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

  it('CORE-9: attaches idempotent stream error listeners that swallow async EPIPE/ERR_STREAM_DESTROYED and rethrow unexpected errors', async () => {
    const mod = await import('./safeMainProcessLogging');
    const stream = new EventEmitter();

    mod.attachSafeStreamErrorListener(stream);
    mod.attachSafeStreamErrorListener(stream);
    expect(stream.listenerCount('error')).toBe(1);

    expect(() =>
      stream.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })),
    ).not.toThrow();
    expect(() =>
      stream.emit('error', Object.assign(new Error('stream destroyed'), { code: 'ERR_STREAM_DESTROYED' })),
    ).not.toThrow();
    expect(() =>
      stream.emit('error', new Error('write failed: broken pipe')),
    ).not.toThrow();

    const unexpected = Object.assign(new Error('unexpected stream failure'), { code: 'EINVAL' });
    expect(() => stream.emit('error', unexpected)).toThrow(unexpected);
  });

  it('CORE-9: installSafeMainProcessLogging guards process.stdout and process.stderr against async EPIPE idempotently', async () => {
    const mod = await import('./safeMainProcessLogging');

    mod.installSafeMainProcessLogging();
    const stdoutCountAfterFirst = process.stdout.listenerCount('error');
    const stderrCountAfterFirst = process.stderr.listenerCount('error');

    mod.installSafeMainProcessLogging();
    expect(process.stdout.listenerCount('error')).toBe(stdoutCountAfterFirst);
    expect(process.stderr.listenerCount('error')).toBe(stderrCountAfterFirst);
    expect(stdoutCountAfterFirst).toBeGreaterThanOrEqual(1);
    expect(stderrCountAfterFirst).toBeGreaterThanOrEqual(1);

    expect(() =>
      process.stdout.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })),
    ).not.toThrow();
    expect(() =>
      process.stderr.emit('error', Object.assign(new Error('write EPIPE'), { code: 'EPIPE' })),
    ).not.toThrow();
  });
});

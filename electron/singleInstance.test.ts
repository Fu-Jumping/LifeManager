import { describe, expect, it, vi } from 'vitest';
import { registerSingleInstanceGuard, type SingleInstanceListener } from './singleInstance';
import { createHeadlessBridgeLifecycle } from './external/headlessLifecycle';

describe('single instance guard', () => {
  it('quits immediately when another instance already owns the lock', () => {
    const app = {
      requestSingleInstanceLock: vi.fn(() => false),
      quit: vi.fn(),
      on: vi.fn(),
    };

    const restoreMainWindow = vi.fn();

    const result = registerSingleInstanceGuard(app, restoreMainWindow);

    expect(result).toBe(false);
    expect(app.quit).toHaveBeenCalledTimes(1);
    expect(app.on).not.toHaveBeenCalled();
    expect(restoreMainWindow).not.toHaveBeenCalled();
  });

  it('restores the existing main window when a second instance is launched (zero-arg compatibility)', () => {
    const listenerRef: { current: SingleInstanceListener | null } = { current: null };
    const app = {
      requestSingleInstanceLock: vi.fn(() => true),
      quit: vi.fn(),
      on: vi.fn((event: 'second-instance', listener: SingleInstanceListener) => {
        if (event === 'second-instance') {
          listenerRef.current = listener;
        }
      }),
    };

    const restoreMainWindow = vi.fn();

    const result = registerSingleInstanceGuard(app, restoreMainWindow);

    expect(result).toBe(true);
    expect(app.quit).not.toHaveBeenCalled();
    expect(app.on).toHaveBeenCalledWith('second-instance', expect.any(Function));

    listenerRef.current?.({});

    expect(restoreMainWindow).toHaveBeenCalledTimes(1);
  });

  it('forwards commandLine and workingDirectory to the second-instance callback', () => {
    const listenerRef: { current: SingleInstanceListener | null } = { current: null };
    const app = {
      requestSingleInstanceLock: vi.fn(() => true),
      quit: vi.fn(),
      on: vi.fn((event: 'second-instance', listener: SingleInstanceListener) => {
        if (event === 'second-instance') {
          listenerRef.current = listener;
        }
      }),
    };

    const onSecondInstance = vi.fn();

    const result = registerSingleInstanceGuard(app, onSecondInstance);

    expect(result).toBe(true);

    listenerRef.current?.({}, ['LifeManager.exe', '--headless-bridge'], 'D:\\work');
    expect(onSecondInstance).toHaveBeenCalledWith(
      ['LifeManager.exe', '--headless-bridge'],
      'D:\\work',
    );

    listenerRef.current?.({});
    expect(onSecondInstance).toHaveBeenLastCalledWith([], '');
  });

  it('promotes headless mode to GUI on normal second-instance launch, and keeps GUI without downgrading on --headless-bridge launch', async () => {
    const headlessListenerRef: { current: SingleInstanceListener | null } = { current: null };
    const headlessApp = {
      requestSingleInstanceLock: vi.fn(() => true),
      quit: vi.fn(),
      on: vi.fn((event: 'second-instance', listener: SingleInstanceListener) => {
        if (event === 'second-instance') {
          headlessListenerRef.current = listener;
        }
      }),
    };

    const onPromoteToGui = vi.fn(async () => undefined);
    const onRevealGui = vi.fn(async () => undefined);
    const headlessLifecycle = createHeadlessBridgeLifecycle({
      argv: ['LifeManager.exe', '--headless-bridge'],
      onPromoteToGui,
      onRevealGui,
    });

    expect(headlessLifecycle.getMode()).toBe('headless');

    registerSingleInstanceGuard(headlessApp, (commandLine) => {
      void headlessLifecycle.handleSecondInstance(commandLine);
    });

    // Another headless probe should not promote to GUI
    headlessListenerRef.current?.({}, ['LifeManager.exe', '--headless-bridge'], 'D:\\work');
    await Promise.resolve();
    expect(headlessLifecycle.getMode()).toBe('headless');
    expect(onPromoteToGui).not.toHaveBeenCalled();

    // Normal GUI launch promotes headless -> gui (BA-02 defers onPromoteToGui past microtasks)
    headlessListenerRef.current?.({}, ['LifeManager.exe'], 'D:\\work');
    await vi.waitFor(() => {
      expect(onPromoteToGui).toHaveBeenCalledTimes(1);
      expect(headlessLifecycle.getMode()).toBe('gui');
    });

    // GUI mode receiving --headless-bridge stays silent without downgrading or stealing focus
    const guiListenerRef: { current: SingleInstanceListener | null } = { current: null };
    const guiApp = {
      requestSingleInstanceLock: vi.fn(() => true),
      quit: vi.fn(),
      on: vi.fn((event: 'second-instance', listener: SingleInstanceListener) => {
        if (event === 'second-instance') {
          guiListenerRef.current = listener;
        }
      }),
    };

    const guiReveal = vi.fn(async () => undefined);
    const guiPromote = vi.fn(async () => undefined);
    const guiLifecycle = createHeadlessBridgeLifecycle({
      argv: ['LifeManager.exe'],
      onPromoteToGui: guiPromote,
      onRevealGui: guiReveal,
    });

    expect(guiLifecycle.getMode()).toBe('gui');
    registerSingleInstanceGuard(guiApp, (commandLine) => {
      void guiLifecycle.handleSecondInstance(commandLine);
    });

    guiListenerRef.current?.({}, ['LifeManager.exe', '--headless-bridge'], 'D:\\work');
    await Promise.resolve();
    expect(guiLifecycle.getMode()).toBe('gui');
    expect(guiPromote).not.toHaveBeenCalled();
    expect(guiReveal).not.toHaveBeenCalled();

    // Normal GUI second-instance launch still reveals existing GUI window
    guiListenerRef.current?.({}, ['LifeManager.exe'], 'D:\\work');
    await Promise.resolve();
    expect(guiLifecycle.getMode()).toBe('gui');
    expect(guiPromote).not.toHaveBeenCalled();
    expect(guiReveal).toHaveBeenCalledTimes(1);
  });
});

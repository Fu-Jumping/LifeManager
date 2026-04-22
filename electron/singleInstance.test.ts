import { describe, expect, it, vi } from 'vitest';
import { registerSingleInstanceGuard } from './singleInstance';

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

  it('restores the existing main window when a second instance is launched', () => {
    let secondInstanceListener: (() => void) | null = null;
    const app = {
      requestSingleInstanceLock: vi.fn(() => true),
      quit: vi.fn(),
      on: vi.fn((event: 'second-instance', listener: () => void) => {
        if (event === 'second-instance') {
          secondInstanceListener = listener;
        }
      }),
    };

    const restoreMainWindow = vi.fn();

    const result = registerSingleInstanceGuard(app, restoreMainWindow);

    expect(result).toBe(true);
    expect(app.quit).not.toHaveBeenCalled();
    expect(app.on).toHaveBeenCalledWith('second-instance', expect.any(Function));

    secondInstanceListener?.();

    expect(restoreMainWindow).toHaveBeenCalledTimes(1);
  });
});

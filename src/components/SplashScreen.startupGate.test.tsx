import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import SplashScreen from './SplashScreen';

const readiness = vi.hoisted(() => {
  let current: Promise<void> = Promise.resolve();
  let resolveCurrent: (() => void) | undefined;
  return {
    resolve: () => {
      resolveCurrent?.();
      resolveCurrent = undefined;
      current = Promise.resolve();
    },
    pend: () => {
      current = new Promise<void>((resolve) => {
        resolveCurrent = resolve;
      });
    },
    get: () => current,
  };
});

vi.mock('../startup/startupReadiness', () => ({
  getStartupReadiness: () => readiness.get(),
}));

vi.mock('../startup/bootSplashBridge', () => ({
  releaseBootSplash: vi.fn(),
}));

describe('SplashScreen startup readiness gate', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    readiness.resolve();
  });

  afterEach(() => {
    cleanup();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  it('does not exit before the minimum splash duration even when readiness is already resolved', () => {
    const onFinish = vi.fn();
    render(<SplashScreen onFinish={onFinish} />);

    act(() => {
      vi.advanceTimersByTime(399);
    });

    expect(onFinish).not.toHaveBeenCalled();
  });

  it('exits at the minimum duration when readiness resolved early', async () => {
    const onFinish = vi.fn();
    render(<SplashScreen onFinish={onFinish} />);

    await act(async () => {
      vi.advanceTimersByTime(400);
      await Promise.resolve();
    });
    expect(onFinish).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(240);
      await Promise.resolve();
    });

    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('waits for pending readiness up to the maximum duration, then force exits once', () => {
    readiness.pend();
    const onFinish = vi.fn();
    render(<SplashScreen onFinish={onFinish} />);

    act(() => {
      vi.advanceTimersByTime(2499);
    });
    expect(onFinish).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onFinish).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(240);
    });

    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('does not reset timers when App re-renders with a new onFinish callback and calls the latest callback once', async () => {
    const firstOnFinish = vi.fn();
    const latestOnFinish = vi.fn();
    const { rerender } = render(<SplashScreen onFinish={firstOnFinish} />);

    await act(async () => {
      vi.advanceTimersByTime(200);
      await Promise.resolve();
    });

    rerender(<SplashScreen onFinish={latestOnFinish} />);

    await act(async () => {
      vi.advanceTimersByTime(200);
      await Promise.resolve();
    });
    expect(firstOnFinish).not.toHaveBeenCalled();
    expect(latestOnFinish).not.toHaveBeenCalled();

    rerender(<SplashScreen onFinish={latestOnFinish} />);

    await act(async () => {
      vi.advanceTimersByTime(240);
      await Promise.resolve();
    });

    expect(firstOnFinish).not.toHaveBeenCalled();
    expect(latestOnFinish).toHaveBeenCalledTimes(1);
  });

  it('skips immediately when clicked after readiness has settled without waiting for min duration', async () => {
    const onFinish = vi.fn();
    render(<SplashScreen onFinish={onFinish} />);

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      fireEvent.click(screen.getByTestId('lm-splash-screen'));
    });

    expect(onFinish).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(149);
    });
    expect(onFinish).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('skips when Escape is pressed and respects pending readiness before exiting', async () => {
    readiness.pend();
    const onFinish = vi.fn();
    render(<SplashScreen onFinish={onFinish} />);

    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onFinish).not.toHaveBeenCalled();
    expect(screen.getByTestId('lm-splash-skip-button')).toBeDisabled();

    await act(async () => {
      readiness.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    act(() => {
      vi.advanceTimersByTime(150);
    });
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('handles repeated click and Escape skip attempts idempotently', async () => {
    const onFinish = vi.fn();
    render(<SplashScreen onFinish={onFinish} />);

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      fireEvent.click(screen.getByTestId('lm-splash-skip-button'));
      fireEvent.keyDown(window, { key: 'Escape' });
      fireEvent.click(screen.getByTestId('lm-splash-screen'));
    });

    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('renders CORE_SPIRIT without importing framer-motion (AUD-033)', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const splashSource = readFileSync('src/components/SplashScreen.tsx', 'utf8');
    expect(splashSource).not.toContain('framer-motion');
    expect(splashSource).not.toContain('useAphorism');

    render(<SplashScreen onFinish={vi.fn()} />);
    expect(screen.getByText(/种一棵树最好的时间是十年前，其次是现在。/)).toBeInTheDocument();
  });

  it('exposes dialog overlay semantics, marks decorative artwork hidden, and intercepts Escape in capture phase without firing on repeat or IME composition', async () => {
    const { hasVisibleOverlay } = await import('../utils/overlayVisibility');
    const onFinish = vi.fn();
    const bubbleEscSpy = vi.fn();
    window.addEventListener('keydown', bubbleEscSpy);

    try {
      render(<SplashScreen onFinish={onFinish} />);

      const splash = screen.getByTestId('lm-splash-screen');
      expect(splash).toHaveAttribute('role', 'dialog');
      expect(splash).toHaveAttribute('aria-modal', 'true');
      expect(hasVisibleOverlay()).toBe(true);

      const logoSvg = splash.querySelector('.lm-splash-screen__logo-svg');
      expect(logoSvg).not.toBeNull();
      expect(logoSvg).toHaveAttribute('aria-hidden', 'true');
      expect(splash.querySelectorAll('.lm-qingzhu-logo__pillar')).toHaveLength(3);
      expect(splash.querySelector('.lm-qingzhu-logo__leaf')).not.toBeNull();
      expect(splash.querySelector('img')).toBeNull();

      await act(async () => {
        await Promise.resolve();
      });

      // Repeat and IME Escape must not skip splash
      act(() => {
        fireEvent.keyDown(window, { key: 'Escape', repeat: true });
        fireEvent.keyDown(window, { key: 'Escape', isComposing: true });
      });
      expect(splash).not.toHaveClass('lm-splash-screen--skip-exiting');

      // Normal Escape skips splash and stops propagation before bubble listeners
      bubbleEscSpy.mockClear();
      act(() => {
        fireEvent.keyDown(window, { key: 'Escape' });
      });
      expect(bubbleEscSpy).not.toHaveBeenCalled();
      expect(splash).toHaveClass('lm-splash-screen--skip-exiting');
      expect(splash).toHaveAttribute('aria-hidden', 'true');
      expect(hasVisibleOverlay()).toBe(false);
    } finally {
      window.removeEventListener('keydown', bubbleEscSpy);
    }
  });
});

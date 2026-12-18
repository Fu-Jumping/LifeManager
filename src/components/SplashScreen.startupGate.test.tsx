import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import SplashScreen from './SplashScreen';

const readiness = vi.hoisted(() => {
  let current: Promise<void> = Promise.resolve();
  return {
    resolve: () => {
      current = Promise.resolve();
    },
    pend: () => {
      current = new Promise<void>(() => undefined);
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

vi.mock('framer-motion', async () => {
  const react = await import('react');
  const createMotionComponent = (tag: string) => react.forwardRef<unknown, Record<string, unknown>>(
    ({ children, ...props }, ref) => react.createElement(tag, { ...props, ref }, children),
  );

  return {
    motion: {
      div: createMotionComponent('div'),
      svg: createMotionComponent('svg'),
      path: createMotionComponent('path'),
      circle: createMotionComponent('circle'),
      g: createMotionComponent('g'),
    },
  };
});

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
      vi.advanceTimersByTime(4499);
    });

    expect(onFinish).not.toHaveBeenCalled();
  });

  it('exits at the minimum duration when readiness resolved early', async () => {
    const onFinish = vi.fn();
    render(<SplashScreen onFinish={onFinish} />);

    await act(async () => {
      vi.advanceTimersByTime(4500);
      await Promise.resolve();
    });
    expect(onFinish).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(1200);
      await Promise.resolve();
    });

    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('waits for pending readiness up to the maximum duration, then force exits once', () => {
    readiness.pend();
    const onFinish = vi.fn();
    render(<SplashScreen onFinish={onFinish} />);

    act(() => {
      vi.advanceTimersByTime(7999);
    });
    expect(onFinish).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onFinish).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(1200);
    });

    expect(onFinish).toHaveBeenCalledTimes(1);
  });

  it('does not reset timers when App re-renders with a new onFinish callback and calls the latest callback once', async () => {
    const firstOnFinish = vi.fn();
    const latestOnFinish = vi.fn();
    const { rerender } = render(<SplashScreen onFinish={firstOnFinish} />);

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
    });

    rerender(<SplashScreen onFinish={latestOnFinish} />);

    await act(async () => {
      vi.advanceTimersByTime(2500);
      await Promise.resolve();
    });
    expect(firstOnFinish).not.toHaveBeenCalled();
    expect(latestOnFinish).not.toHaveBeenCalled();

    rerender(<SplashScreen onFinish={latestOnFinish} />);

    await act(async () => {
      vi.advanceTimersByTime(1200);
      await Promise.resolve();
    });

    expect(firstOnFinish).not.toHaveBeenCalled();
    expect(latestOnFinish).toHaveBeenCalledTimes(1);
  });
});

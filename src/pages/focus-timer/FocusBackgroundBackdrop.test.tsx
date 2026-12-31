import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusBackgroundBackdrop } from './FocusBackgroundBackdrop';

type Deferred = {
  promise: Promise<void>;
  resolve: () => void;
  reject: (reason?: unknown) => void;
};

const createDeferred = (): Deferred => {
  let resolve!: () => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

describe('FocusBackgroundBackdrop (BUG-02)', () => {
  const originalImage = globalThis.Image;
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCaf = globalThis.cancelAnimationFrame;
  let decodeMap: Map<string, Deferred>;
  let imageInstances: Array<{ src: string; complete: boolean; naturalWidth: number }>;

  beforeEach(() => {
    vi.useFakeTimers();
    decodeMap = new Map();
    imageInstances = [];

    class MockImage {
      src = '';
      complete = false;
      naturalWidth = 0;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;

      constructor() {
        imageInstances.push(this);
      }

      decode() {
        const entry = decodeMap.get(this.src);
        if (!entry) {
          this.complete = true;
          this.naturalWidth = 100;
          return Promise.resolve();
        }
        return entry.promise.then(() => {
          this.complete = true;
          this.naturalWidth = 100;
        });
      }
    }

    globalThis.Image = MockImage as unknown as typeof Image;
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) =>
      setTimeout(() => cb(performance.now()), 16) as unknown as number) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = ((id: number) => clearTimeout(id)) as typeof cancelAnimationFrame;
  });

  afterEach(() => {
    vi.useRealTimers();
    globalThis.Image = originalImage;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCaf;
  });

  it('keeps the previous base image visible until the incoming image finishes pre-decoding', async () => {
    const decodeB = createDeferred();
    decodeMap.set('/bg-b.webp', decodeB);

    const { rerender } = render(<FocusBackgroundBackdrop url="/bg-a.webp" />);
    expect(screen.getByTestId('focus-bg-backdrop-base')).toHaveAttribute('data-bg-url', '/bg-a.webp');
    expect(screen.getByTestId('focus-bg-backdrop')).toHaveClass('is-active');

    rerender(<FocusBackgroundBackdrop url="/bg-b.webp" />);

    // Before B finishes decoding, A stays locked as base and no incoming layer mounts
    expect(screen.getByTestId('focus-bg-backdrop-base')).toHaveAttribute('data-bg-url', '/bg-a.webp');
    expect(screen.queryByTestId('focus-bg-backdrop-incoming')).not.toBeInTheDocument();

    // Finish decoding B -> mounts incoming layer, fades in, then settles into base
    await act(async () => {
      decodeB.resolve();
      await Promise.resolve();
    });

    const incoming = screen.getByTestId('focus-bg-backdrop-incoming');
    expect(incoming).toHaveAttribute('data-bg-url', '/bg-b.webp');
    expect(incoming).not.toHaveClass('is-visible');

    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(incoming).toHaveClass('is-visible');

    fireEvent.transitionEnd(incoming, { propertyName: 'opacity' });
    expect(screen.getByTestId('focus-bg-backdrop-base')).toHaveAttribute('data-bg-url', '/bg-b.webp');
    expect(screen.queryByTestId('focus-bg-backdrop-incoming')).not.toBeInTheDocument();
  });

  it('cancels stale pre-decode results when rapidly switching A -> B -> C', async () => {
    const decodeB = createDeferred();
    const decodeC = createDeferred();
    decodeMap.set('/bg-b.webp', decodeB);
    decodeMap.set('/bg-c.webp', decodeC);

    const { rerender } = render(<FocusBackgroundBackdrop url="/bg-a.webp" />);
    rerender(<FocusBackgroundBackdrop url="/bg-b.webp" />);
    rerender(<FocusBackgroundBackdrop url="/bg-c.webp" />);

    // Resolve stale B first: must be ignored
    await act(async () => {
      decodeB.resolve();
      await Promise.resolve();
    });
    expect(screen.queryByTestId('focus-bg-backdrop-incoming')).not.toBeInTheDocument();
    expect(screen.getByTestId('focus-bg-backdrop-base')).toHaveAttribute('data-bg-url', '/bg-a.webp');

    // Resolve latest C: mounts C as incoming layer
    await act(async () => {
      decodeC.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('focus-bg-backdrop-incoming')).toHaveAttribute('data-bg-url', '/bg-c.webp');

    act(() => {
      vi.advanceTimersByTime(900);
    });
    expect(screen.getByTestId('focus-bg-backdrop-base')).toHaveAttribute('data-bg-url', '/bg-c.webp');
    expect(screen.queryByTestId('focus-bg-backdrop-incoming')).not.toBeInTheDocument();
  });

  it('fades out the current photo cleanly when returning to pure paper background', () => {
    const { rerender } = render(<FocusBackgroundBackdrop url="/bg-a.webp" />);
    expect(screen.getByTestId('focus-bg-backdrop-base')).toHaveAttribute('data-bg-url', '/bg-a.webp');

    rerender(<FocusBackgroundBackdrop url={null} />);
    expect(screen.queryByTestId('focus-bg-backdrop-base')).not.toBeInTheDocument();
    const exiting = screen.getByTestId('focus-bg-backdrop-exiting');
    expect(exiting).toHaveAttribute('data-bg-url', '/bg-a.webp');
    expect(exiting).not.toHaveClass('is-exit-active');

    act(() => {
      vi.advanceTimersByTime(60);
    });
    expect(exiting).toHaveClass('is-exit-active');

    act(() => {
      vi.advanceTimersByTime(600);
    });
    expect(screen.queryByTestId('focus-bg-backdrop-exiting')).not.toBeInTheDocument();
    expect(screen.getByTestId('focus-bg-backdrop')).not.toHaveClass('is-active');
  });

  it('falls back safely without mounting a stuck layer when decoding fails', async () => {
    const decodeBroken = createDeferred();
    decodeMap.set('/bg-broken.webp', decodeBroken);

    const { rerender } = render(<FocusBackgroundBackdrop url="/bg-a.webp" />);
    rerender(<FocusBackgroundBackdrop url="/bg-broken.webp" />);

    await act(async () => {
      decodeBroken.reject(new Error('decode failed'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.queryByTestId('focus-bg-backdrop-incoming')).not.toBeInTheDocument();
    expect(screen.getByTestId('focus-bg-backdrop-base')).toHaveAttribute('data-bg-url', '/bg-a.webp');
    expect(imageInstances.some((img) => img.src === '/bg-broken.webp')).toBe(true);
  });

  it('keeps base image A instead of flashing unseen B when switching A -> B -> C before B fades in', async () => {
    const decodeB = createDeferred();
    const decodeC = createDeferred();
    decodeMap.set('/bg-b.webp', decodeB);
    decodeMap.set('/bg-c.webp', decodeC);

    const { rerender } = render(<FocusBackgroundBackdrop url="/bg-a.webp" />);
    rerender(<FocusBackgroundBackdrop url="/bg-b.webp" />);

    // B 解码完成但尚未进入 is-visible（opacity 仍为 0）
    await act(async () => {
      decodeB.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId('focus-bg-backdrop-incoming')).toHaveAttribute('data-bg-url', '/bg-b.webp');
    expect(screen.getByTestId('focus-bg-backdrop-incoming')).not.toHaveClass('is-visible');

    // 在 B 尚未显现前立即切到 C：底层必须保持 A，绝不可把未显现的 B 瞬间抬升为 100% 底层造成闪烁
    rerender(<FocusBackgroundBackdrop url="/bg-c.webp" />);
    expect(screen.getByTestId('focus-bg-backdrop-base')).toHaveAttribute('data-bg-url', '/bg-a.webp');
    expect(screen.queryByTestId('focus-bg-backdrop-incoming')).not.toBeInTheDocument();

    // 若改为退回纯纸面，退场层也必须展示当前可见的 A 而非未显现的 B
    rerender(<FocusBackgroundBackdrop url="/bg-b.webp" />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getByTestId('focus-bg-backdrop-incoming')).toHaveAttribute('data-bg-url', '/bg-b.webp');
    expect(screen.getByTestId('focus-bg-backdrop-incoming')).not.toHaveClass('is-visible');
    rerender(<FocusBackgroundBackdrop url={null} />);
    expect(screen.getByTestId('focus-bg-backdrop-exiting')).toHaveAttribute('data-bg-url', '/bg-a.webp');
  });
});

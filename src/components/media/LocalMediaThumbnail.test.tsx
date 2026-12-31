import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('LocalMediaThumbnail', () => {
  beforeEach(() => {
    vi.resetModules();
    (window as any).electronAPI = {
      authorizeMediaPaths: vi.fn(async (paths: string[]) => paths),
    };
  });

  afterEach(() => {
    vi.clearAllMocks();
    delete (window as any).electronAPI;
  });

  it('authorizes legacy local media, uses canonical thumbnail urls, and keeps a stable placeholder before load', async () => {
    const { default: LocalMediaThumbnail } = await import('./LocalMediaThumbnail');

    render(
      <LocalMediaThumbnail
        source="file:///D:/Focus/bg.png"
        alt="Legacy BG"
        width={96}
        height={48}
        size={128}
        testId="background-thumb"
      />,
    );

    await waitFor(() => {
      expect((window as any).electronAPI.authorizeMediaPaths).toHaveBeenCalledWith(['D:/Focus/bg.png']);
    });

    const root = screen.getByTestId('background-thumb');
    expect(root).toHaveStyle({ width: '96px', height: '48px' });
    expect(root.firstElementChild).toBeInTheDocument();
    expect(root.querySelector('[data-figma-icon="image"]')).toBeInTheDocument();
    expect(screen.queryByTestId('background-thumb-fallback')).not.toBeInTheDocument();

    const image = await screen.findByRole('img', { name: 'Legacy BG' });
    expect(image).toHaveAttribute('src', 'lifemanager-file://D/Focus/bg.png?thumb=1&size=128');

    fireEvent.error(image);
    await waitFor(() => {
      expect(screen.getByTestId('background-thumb-fallback')).toBeInTheDocument();
    });
  });

  it('shows cached images immediately when img.complete and naturalWidth > 0', async () => {
    const completeDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'complete');
    const naturalWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'naturalWidth');
    Object.defineProperty(HTMLImageElement.prototype, 'complete', { configurable: true, get: () => true });
    Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', { configurable: true, get: () => 128 });

    try {
      const { default: LocalMediaThumbnail } = await import('./LocalMediaThumbnail');
      render(
        <LocalMediaThumbnail
          source="https://example.com/cached.png"
          alt="Cached Image"
          width={96}
          height={48}
        />,
      );

      const image = await screen.findByRole('img', { name: 'Cached Image' });
      await waitFor(() => {
        expect(image).toHaveStyle({ opacity: '1' });
      });
    } finally {
      if (completeDescriptor) {
        Object.defineProperty(HTMLImageElement.prototype, 'complete', completeDescriptor);
      }
      if (naturalWidthDescriptor) {
        Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', naturalWidthDescriptor);
      }
    }
  });

  it('recovers immediately when switching from a broken image to a cached image, and clears loaded state immediately when switching to an uncached image', async () => {
    const completeDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'complete');
    const naturalWidthDescriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'naturalWidth');
    let cachedComplete = false;
    let cachedNaturalWidth = 0;
    Object.defineProperty(HTMLImageElement.prototype, 'complete', {
      configurable: true,
      get: () => cachedComplete,
    });
    Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', {
      configurable: true,
      get: () => cachedNaturalWidth,
    });

    try {
      const { default: LocalMediaThumbnail } = await import('./LocalMediaThumbnail');
      const { rerender } = render(
        <LocalMediaThumbnail
          source="https://example.com/broken.png"
          alt="Dynamic Thumb"
          width={96}
          height={48}
          testId="dyn-thumb"
        />,
      );

      const brokenImg = await screen.findByRole('img', { name: 'Dynamic Thumb' });
      fireEvent.error(brokenImg);
      await waitFor(() => {
        expect(screen.getByTestId('dyn-thumb-fallback')).toBeInTheDocument();
      });

      // Switch to an already-cached image -> must mount immediately and display with opacity 1
      cachedComplete = true;
      cachedNaturalWidth = 128;
      rerender(
        <LocalMediaThumbnail
          source="https://example.com/cached-next.png"
          alt="Dynamic Thumb"
          width={96}
          height={48}
          testId="dyn-thumb"
        />,
      );

      const cachedImg = await screen.findByRole('img', { name: 'Dynamic Thumb' });
      await waitFor(() => {
        expect(cachedImg).toHaveStyle({ opacity: '1' });
      });
      expect(screen.queryByTestId('dyn-thumb-fallback')).not.toBeInTheDocument();

      // Switch to an uncached image -> must immediately reset to opacity 0 instead of flashing stale loaded state
      cachedComplete = false;
      cachedNaturalWidth = 0;
      rerender(
        <LocalMediaThumbnail
          source="https://example.com/slow-next.png"
          alt="Dynamic Thumb"
          width={96}
          height={48}
          testId="dyn-thumb"
        />,
      );

      const slowImg = await screen.findByRole('img', { name: 'Dynamic Thumb' });
      expect(slowImg).toHaveStyle({ opacity: '0' });
    } finally {
      if (completeDescriptor) {
        Object.defineProperty(HTMLImageElement.prototype, 'complete', completeDescriptor);
      }
      if (naturalWidthDescriptor) {
        Object.defineProperty(HTMLImageElement.prototype, 'naturalWidth', naturalWidthDescriptor);
      }
    }
  });
});

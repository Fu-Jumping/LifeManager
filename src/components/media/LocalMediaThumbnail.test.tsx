import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('LocalMediaThumbnail', () => {
  beforeEach(() => {
    vi.resetModules();
    (window as any).electronAPI = {
      authorizeMediaPaths: vi.fn(async () => []),
    };
  });

  afterEach(() => {
    vi.clearAllMocks();
    delete (window as any).electronAPI;
  });

  it('authorizes legacy local media, uses canonical thumbnail urls, and keeps a stable placeholder before load', async () => {
    let thumbnailModule: Awaited<typeof import('./LocalMediaThumbnail')> | null = null;
    const modulePath = './LocalMediaThumbnail';

    try {
      thumbnailModule = await import(/* @vite-ignore */ modulePath);
    } catch {
      thumbnailModule = null;
    }

    expect(typeof thumbnailModule?.default).toBe('function');
    if (typeof thumbnailModule?.default !== 'function') return;

    const LocalMediaThumbnail = thumbnailModule.default;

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

    const image = screen.getByRole('img', { name: 'Legacy BG' });
    expect(image).toHaveAttribute('src', 'lifemanager-file://D/Focus/bg.png?thumb=1&size=128');
  });
});

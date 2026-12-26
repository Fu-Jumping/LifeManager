import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

describe('media authorization service', () => {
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

  it('normalizes mixed legacy local media sources and suppresses repeat authorization', async () => {
    let mediaAuthorization: Awaited<typeof import('./mediaAuthorization')> | null = null;
    const modulePath = './mediaAuthorization';

    try {
      mediaAuthorization = await import(/* @vite-ignore */ modulePath);
    } catch {
      mediaAuthorization = null;
    }

    expect(typeof mediaAuthorization?.ensureLocalMediaAuthorized).toBe('function');
    if (typeof mediaAuthorization?.ensureLocalMediaAuthorized !== 'function') return;

    await mediaAuthorization.ensureLocalMediaAuthorized([
      'D:\\Focus\\bg.png',
      'file:///D:/Focus/bg.png',
      'lifemanager-file:///E:/Audio/rain.mp3',
      'lifemanager-file://E/Audio/rain.mp3',
      'https://example.com/remote.png',
    ]);

    expect((window as any).electronAPI.authorizeMediaPaths).toHaveBeenCalledTimes(1);
    expect((window as any).electronAPI.authorizeMediaPaths).toHaveBeenCalledWith([
      'D:/Focus/bg.png',
      'E:/Audio/rain.mp3',
    ]);

    await mediaAuthorization.ensureLocalMediaAuthorized([
      'file:///D:/Focus/bg.png',
      'lifemanager-file:///E:/Audio/rain.mp3',
    ]);

    expect((window as any).electronAPI.authorizeMediaPaths).toHaveBeenCalledTimes(1);
  });

  it('authorizeLocalMarkdownMedia extracts local sources from markdown and authorizes once', async () => {
    const mediaAuthorization = await import('./mediaAuthorization');

    await mediaAuthorization.authorizeLocalMarkdownMedia(
      '![a](D:\\Focus\\bg.png) 文本 ![b](https://example.com/remote.png)\n![c](lifemanager-file:///E:/Audio/rain.mp3)',
    );

    expect((window as any).electronAPI.authorizeMediaPaths).toHaveBeenCalledTimes(1);
    expect((window as any).electronAPI.authorizeMediaPaths).toHaveBeenCalledWith([
      'D:/Focus/bg.png',
      'E:/Audio/rain.mp3',
    ]);
  });

  it('authorizeLocalMarkdownMedia skips authorization for empty or remote-only markdown', async () => {
    const mediaAuthorization = await import('./mediaAuthorization');

    await mediaAuthorization.authorizeLocalMarkdownMedia('');
    await mediaAuthorization.authorizeLocalMarkdownMedia('![x](https://example.com/remote.png)');

    expect((window as any).electronAPI.authorizeMediaPaths).not.toHaveBeenCalled();
  });
});

import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../constants/features', () => ({
  UPDATES_ENABLED: true,
}));

import UpdateNotification from './UpdateNotification';

describe('UpdateNotification', () => {
  afterEach(() => {
    vi.clearAllMocks();
    delete (window as { electronAPI?: unknown }).electronAPI;
  });

  it('subscribes to onDownloadProgress, avoids AI float button overlap, uses paper tokens, and cleans up listeners', () => {
    let availableCb: ((info: { version?: string }) => void) | undefined;
    let progressCb: ((progress: { percent: number; bytesPerSecond: number; total: number; transferred: number }) => void) | undefined;
    let downloadedCb: ((info: { version?: string }) => void) | undefined;

    const cleanupAvailable = vi.fn();
    const cleanupProgress = vi.fn();
    const cleanupDownloaded = vi.fn();
    const cleanupError = vi.fn();
    const quitAndInstall = vi.fn();

    (window as { electronAPI?: unknown }).electronAPI = {
      onUpdateAvailable: vi.fn((cb) => {
        availableCb = cb;
        return cleanupAvailable;
      }),
      onDownloadProgress: vi.fn((cb) => {
        progressCb = cb;
        return cleanupProgress;
      }),
      onUpdateDownloaded: vi.fn((cb) => {
        downloadedCb = cb;
        return cleanupDownloaded;
      }),
      onUpdateError: vi.fn(() => cleanupError),
      quitAndInstall,
    };

    const { unmount } = render(
      <AntdApp>
        <UpdateNotification />
      </AntdApp>,
    );

    act(() => {
      availableCb?.({ version: '2.4.0' });
      progressCb?.({ percent: 42.4, bytesPerSecond: 1024, total: 1000, transferred: 424 });
    });

    const pill = screen.getByTestId('update-notification-pill');
    expect(pill).toHaveTextContent('正在下载新版本 v2.4.0');
    expect(pill).toHaveTextContent('下载进度 42%');
    expect(pill).toHaveStyle({
      bottom: '24px',
      left: 'calc(var(--lm-sidebar-width, 232px) + 24px)',
    });
    expect(pill.style.animation).toBe('');
    expect(pill.style.background).toBe('var(--lm-paper-surface-elevated)');

    act(() => {
      downloadedCb?.({ version: '2.4.0' });
    });

    expect(screen.getByText('新版本 v2.4.0 已就绪')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '立即重启' }));
    expect(quitAndInstall).toHaveBeenCalledTimes(1);

    unmount();
    expect(cleanupAvailable).toHaveBeenCalledTimes(1);
    expect(cleanupProgress).toHaveBeenCalledTimes(1);
    expect(cleanupDownloaded).toHaveBeenCalledTimes(1);
    expect(cleanupError).toHaveBeenCalledTimes(1);
  });

  it('normalizes version prefixes and allows dismissing the pill until next update event', () => {
    let availableCb: ((info: { version?: string }) => void) | undefined;
    let progressCb: ((progress: { percent: number }) => void) | undefined;
    let downloadedCb: ((info: { version?: string }) => void) | undefined;

    (window as { electronAPI?: unknown }).electronAPI = {
      onUpdateAvailable: vi.fn((cb) => {
        availableCb = cb;
        return () => undefined;
      }),
      onDownloadProgress: vi.fn((cb) => {
        progressCb = cb;
        return () => undefined;
      }),
      onUpdateDownloaded: vi.fn((cb) => {
        downloadedCb = cb;
        return () => undefined;
      }),
      onUpdateError: vi.fn(() => () => undefined),
      quitAndInstall: vi.fn(),
    };

    render(
      <AntdApp>
        <UpdateNotification />
      </AntdApp>,
    );

    act(() => {
      availableCb?.({ version: 'v2.5.0' });
      progressCb?.({ percent: 50 });
    });

    const pill = screen.getByTestId('update-notification-pill');
    expect(pill).toHaveTextContent('正在下载新版本 v2.5.0');
    expect(pill).not.toHaveTextContent('vv2.5.0');

    fireEvent.click(screen.getByRole('button', { name: '关闭更新提示' }));
    expect(screen.queryByTestId('update-notification-pill')).not.toBeInTheDocument();

    act(() => {
      downloadedCb?.({ version: 'v2.5.0' });
    });
    expect(screen.getByTestId('update-notification-pill')).toHaveTextContent('新版本 v2.5.0 已就绪');
  });

  it('updates the ready notification action loading state live with fixed key, clears stale downloaded state on error, and hides during fullscreen focus', async () => {
    let availableCb: ((info: { version?: string }) => void) | undefined;
    let downloadedCb: ((info: { version?: string }) => void) | undefined;
    let errorCb: ((err: string) => void) | undefined;
    let resolveRestart: ((res: { ok?: boolean }) => void) | undefined;

    const quitAndInstall = vi.fn(
      () => new Promise<{ ok?: boolean }>((resolve) => {
        resolveRestart = resolve;
      }),
    );

    (window as { electronAPI?: unknown }).electronAPI = {
      onUpdateAvailable: vi.fn((cb) => {
        availableCb = cb;
        return () => undefined;
      }),
      onDownloadProgress: vi.fn(() => () => undefined),
      onUpdateDownloaded: vi.fn((cb) => {
        downloadedCb = cb;
        return () => undefined;
      }),
      onUpdateError: vi.fn((cb) => {
        errorCb = cb;
        return () => undefined;
      }),
      quitAndInstall,
    };

    const { rerender } = render(
      <AntdApp>
        <UpdateNotification isFocusFullscreen={false} />
      </AntdApp>,
    );

    act(() => {
      availableCb?.({ version: '2.6.0' });
      downloadedCb?.({ version: '2.6.0' });
    });

    const notificationRestartBtn = await screen.findByRole('button', { name: '立即重启更新' });
    expect(notificationRestartBtn).not.toBeDisabled();

    fireEvent.click(notificationRestartBtn);
    expect(quitAndInstall).toHaveBeenCalledTimes(1);

    // Fixed notification key re-renders action button in place with loading/disabled immediately
    const liveBtn = screen.getByRole('button', { name: '立即重启更新' });
    expect(liveBtn).toBeDisabled();
    expect(liveBtn).toHaveAttribute('aria-busy', 'true');

    await act(async () => {
      resolveRestart?.({ ok: false });
      await Promise.resolve();
    });

    expect(screen.getByRole('button', { name: '立即重启更新' })).not.toBeDisabled();

    // Hide pill during fullscreen focus, restore when leaving fullscreen
    rerender(
      <AntdApp>
        <UpdateNotification isFocusFullscreen={true} />
      </AntdApp>,
    );
    expect(screen.queryByTestId('update-notification-pill')).not.toBeInTheDocument();

    rerender(
      <AntdApp>
        <UpdateNotification isFocusFullscreen={false} />
      </AntdApp>,
    );
    expect(screen.getByTestId('update-notification-pill')).toHaveTextContent('新版本 v2.6.0 已就绪');

    // Clear stale downloaded flag when update:error arrives
    act(() => {
      errorCb?.('network failed');
    });
    expect(screen.queryByTestId('update-notification-pill')).not.toBeInTheDocument();
  });

  it('IPC-02 & IPC-05: displays specific quitAndInstall failure reason and classified update error messages', async () => {
    let downloadedCb: ((info: { version?: string }) => void) | undefined;
    let errorCb: ((err: string) => void) | undefined;
    const quitAndInstall = vi.fn().mockResolvedValueOnce({
      ok: false,
      blockedByFocusLock: true,
      reason: 'blockedByFocusLock',
      error: '当前处于专注锁定中，请先解锁再重启更新',
    });

    (window as { electronAPI?: unknown }).electronAPI = {
      onUpdateAvailable: vi.fn(() => () => undefined),
      onDownloadProgress: vi.fn(() => () => undefined),
      onUpdateDownloaded: vi.fn((cb) => {
        downloadedCb = cb;
        return () => undefined;
      }),
      onUpdateError: vi.fn((cb) => {
        errorCb = cb;
        return () => undefined;
      }),
      quitAndInstall,
    };

    render(
      <AntdApp>
        <UpdateNotification />
      </AntdApp>,
    );

    act(() => {
      downloadedCb?.({ version: '2.7.0' });
    });

    fireEvent.click(await screen.findByRole('button', { name: '立即重启' }));
    expect(await screen.findByText('当前处于专注锁定中，请先解锁再重启更新')).toBeInTheDocument();

    act(() => {
      errorCb?.('HTTP 403 rate limit exceeded');
    });
    expect(await screen.findByText('检查或下载更新过于频繁（服务器限流），请稍后重试。')).toBeInTheDocument();
  });
});

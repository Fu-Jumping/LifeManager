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
    expect(pill).toHaveStyle({ bottom: '88px', right: '32px' });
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
});

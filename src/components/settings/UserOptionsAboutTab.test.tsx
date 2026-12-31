import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { computeSettingsSearchState } from './settingsSearch';

const featuresState = vi.hoisted(() => ({ enabled: true }));

vi.mock('../../constants/features', () => ({
  get UPDATES_ENABLED() {
    return featuresState.enabled;
  },
}));

import UserOptionsAboutTab from './UserOptionsAboutTab';

const originalPlatformDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'platform');
const originalUserAgentDataDescriptor = Object.getOwnPropertyDescriptor(Navigator.prototype, 'userAgentData');

const stubNavigatorPlatform = (platform: string) => {
  Object.defineProperty(Navigator.prototype, 'platform', {
    configurable: true,
    get: () => platform,
  });
  Object.defineProperty(Navigator.prototype, 'userAgentData', {
    configurable: true,
    get: () => undefined,
  });
};

describe('UserOptionsAboutTab', () => {
  afterEach(() => {
    vi.clearAllMocks();
    featuresState.enabled = true;
    delete (window as { electronAPI?: unknown }).electronAPI;
    if (originalPlatformDescriptor) {
      Object.defineProperty(Navigator.prototype, 'platform', originalPlatformDescriptor);
    }
    if (originalUserAgentDataDescriptor) {
      Object.defineProperty(Navigator.prototype, 'userAgentData', originalUserAgentDataDescriptor);
    }
  });

  it('renders Qingzhu brand, v1.0.0 version, Fu-Jumping author credit, official website link, and GitHub repository link', () => {
    render(
      <UserOptionsAboutTab
        appIconUrl="/logo.ico"
        appVersion="1.0.0"
        coreSpirit="测试精神"
        search={computeSettingsSearchState('')}
      />,
    );

    expect(screen.getByText('青竹')).toBeInTheDocument();
    expect(screen.getByText(/版本 v1\.0\.0/)).toBeInTheDocument();
    expect(screen.getByText(/© 2026 Fu-Jumping/)).toBeInTheDocument();
    const websiteLink = screen.getByTestId('about-official-website-link');
    expect(websiteLink).toHaveAttribute('href', 'https://qingzhuapp.cn');
    expect(websiteLink).toHaveAttribute('target', '_blank');
    expect(websiteLink).toHaveAttribute('rel', 'noopener noreferrer');
    const repoLink = screen.getByTestId('about-github-repo-link');
    expect(repoLink).toHaveAttribute('href', 'https://github.com/Fu-Jumping/LifeManager');
    expect(repoLink).toHaveAttribute('target', '_blank');
    expect(repoLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('renders Cmd shortcuts on macOS and Ctrl shortcuts on Windows, including K / Shift+N / F / Space', () => {
    stubNavigatorPlatform('MacIntel');
    const search = computeSettingsSearchState('');
    const { rerender } = render(
      <UserOptionsAboutTab
        appIconUrl="/logo.ico"
        appVersion="2.3.0"
        coreSpirit="测试精神"
        search={search}
      />,
    );

    const kbdTextsMac = Array.from(document.querySelectorAll('.shortcut-row kbd')).map((el) => el.textContent);
    expect(kbdTextsMac).toContain('Cmd');
    expect(kbdTextsMac).not.toContain('Ctrl');
    expect(screen.getByText('搜索历史对话（AI 助手）')).toBeInTheDocument();
    expect(screen.getByText('新建对话（AI 助手）')).toBeInTheDocument();
    expect(screen.getByText('搜索笔记或日记（笔记 / 日记库）')).toBeInTheDocument();
    expect(screen.getByText('开始 / 暂停专注（专注页面）')).toBeInTheDocument();

    stubNavigatorPlatform('Win32');
    rerender(
      <UserOptionsAboutTab
        appIconUrl="/logo.ico"
        appVersion="2.3.0"
        coreSpirit="测试精神"
        search={search}
      />,
    );
    // Re-mount cleanly so useMemo recomputes for Windows platform
    const { unmount } = render(
      <UserOptionsAboutTab
        appIconUrl="/logo.ico"
        appVersion="2.3.0"
        coreSpirit="测试精神"
        search={search}
      />,
    );
    const kbdTextsWin = Array.from(document.querySelectorAll('.shortcut-row kbd')).map((el) => el.textContent);
    expect(kbdTextsWin).toContain('Ctrl');
    unmount();
  });

  it('wires manual 检查更新 button to checkForUpdates with loading and status feedback when enabled', async () => {
    let notAvailableCb: ((info: { version?: string }) => void) | undefined;
    let resolveCheck: ((value: unknown) => void) | undefined;

    const checkForUpdates = vi.fn(
      () => new Promise((resolve) => {
        resolveCheck = resolve;
      }),
    );

    (window as { electronAPI?: unknown }).electronAPI = {
      checkForUpdates,
      onUpdateNotAvailable: vi.fn((cb) => {
        notAvailableCb = cb;
        return () => undefined;
      }),
    };

    render(
      <UserOptionsAboutTab
        appIconUrl="/logo.ico"
        appVersion="2.3.0"
        coreSpirit="测试精神"
        search={computeSettingsSearchState('')}
      />,
    );

    const checkBtn = screen.getByTestId('about-check-updates-btn');
    fireEvent.click(checkBtn);

    expect(checkForUpdates).toHaveBeenCalledTimes(1);
    expect(checkBtn).toBeDisabled();
    expect(screen.getByTestId('about-update-feedback')).toHaveTextContent('正在检查更新...');

    await act(async () => {
      notAvailableCb?.({ version: '2.3.0' });
      resolveCheck?.({ updateInfo: { version: '2.3.0' } });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(checkBtn).not.toBeDisabled();
      expect(screen.getByTestId('about-update-feedback')).toHaveTextContent('当前已是最新版本');
    });
  });

  it('shows error feedback when checkForUpdates rejects and hides button when UPDATES_ENABLED is false', async () => {
    const checkForUpdates = vi.fn().mockRejectedValueOnce(new Error('offline'));
    (window as { electronAPI?: unknown }).electronAPI = {
      checkForUpdates,
    };

    const { rerender } = render(
      <UserOptionsAboutTab
        appIconUrl="/logo.ico"
        appVersion="2.3.0"
        coreSpirit="测试精神"
        search={computeSettingsSearchState('')}
      />,
    );

    fireEvent.click(screen.getByTestId('about-check-updates-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('about-update-feedback')).toHaveTextContent('检查更新失败，请检查网络连接后重试');
    });

    featuresState.enabled = false;
    rerender(
      <UserOptionsAboutTab
        appIconUrl="/logo.ico"
        appVersion="2.3.0"
        coreSpirit="测试精神"
        search={computeSettingsSearchState('')}
      />,
    );
    expect(screen.queryByTestId('about-check-updates-btn')).not.toBeInTheDocument();
  });

  it('IPC-04 & IPC-05: shows classified errorCode text and manual download guidance for unsigned macOS', async () => {
    const checkForUpdates = vi.fn()
      .mockResolvedValueOnce({ ok: false, errorCode: 'rate-limit', error: '403' })
      .mockResolvedValueOnce({
        ok: true,
        manualDownloadRequired: true,
        downloadUrl: 'https://github.com/Fu-Jumping/LifeManager/releases/latest',
        updateInfo: { version: '2.8.0' },
      });
    (window as { electronAPI?: unknown }).electronAPI = { checkForUpdates };

    render(
      <UserOptionsAboutTab
        appIconUrl="/logo.ico"
        appVersion="2.3.0"
        coreSpirit="测试精神"
        search={computeSettingsSearchState('')}
      />,
    );

    fireEvent.click(screen.getByTestId('about-check-updates-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('about-update-feedback')).toHaveTextContent('服务器限流');
    });

    fireEvent.click(screen.getByTestId('about-check-updates-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('about-update-feedback')).toHaveTextContent('手动下载安装');
    });
  });

  it('prevents duplicate concurrent checkForUpdates calls on rapid double-click and shows live download progress', async () => {
    let availableCb: ((info: { version?: string }) => void) | undefined;
    let progressCb: ((progress: { percent?: number }) => void) | undefined;
    let resolveCheck: ((value: unknown) => void) | undefined;

    const checkForUpdates = vi.fn(
      () => new Promise((resolve) => {
        resolveCheck = resolve;
      }),
    );

    (window as { electronAPI?: unknown }).electronAPI = {
      checkForUpdates,
      onUpdateAvailable: vi.fn((cb) => {
        availableCb = cb;
        return () => undefined;
      }),
      onDownloadProgress: vi.fn((cb) => {
        progressCb = cb;
        return () => undefined;
      }),
    };

    render(
      <UserOptionsAboutTab
        appIconUrl="/logo.ico"
        appVersion="2.3.0"
        coreSpirit="测试精神"
        search={computeSettingsSearchState('')}
      />,
    );

    const checkBtn = screen.getByTestId('about-check-updates-btn');
    fireEvent.click(checkBtn);
    fireEvent.click(checkBtn);
    expect(checkForUpdates).toHaveBeenCalledTimes(1);

    await act(async () => {
      availableCb?.({ version: '2.9.0' });
      progressCb?.({ percent: 64.4 });
      resolveCheck?.({ ok: true, updateInfo: { version: '2.9.0' } });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(screen.getByTestId('about-update-feedback')).toHaveTextContent('v2.9.0');
      expect(screen.getByTestId('about-update-feedback')).toHaveTextContent('64%');
    });
  });
});

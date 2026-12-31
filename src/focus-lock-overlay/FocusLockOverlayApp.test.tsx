import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createInactiveFocusLockSnapshot,
  type FocusLockSnapshot,
} from '../shared/focusLockTypes';
import {
  createFocusSessionElectronApiMock,
  createFocusSessionSnapshot,
} from '../test/focusSession.test-utils';
import FocusLockOverlayApp from './FocusLockOverlayApp';
import FocusFloatingWindowApp from '../focus-floating/FocusFloatingWindowApp';

describe('FocusLockOverlayApp', () => {
  const originalLocation = window.location.search;

  afterEach(() => {
    cleanup();
    window.history.replaceState({}, '', originalLocation || '/');
    document.documentElement.removeAttribute('data-color-mode');
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.colorScheme = '';
    document.body.removeAttribute('data-color-mode');
    document.body.removeAttribute('data-theme');
    document.body.style.colorScheme = '';
    delete (window as { electronAPI?: unknown }).electronAPI;
    vi.restoreAllMocks();
  });

  it('同步主题与颜色模式、安全捕获初始快照拒绝，且区分“回到专注”与“前往主界面紧急解锁”动作', async () => {
    window.history.replaceState({}, '', '/?focusLockOverlay=1&overlayKind=nudge');

    let lockCb: ((snap: FocusLockSnapshot) => void) | null = null;
    let themeCb: ((snap: { theme?: string; colorMode?: 'light' | 'dark'; colorScheme?: 'light' | 'dark' }) => void) | null = null;
    const dismissBlockedPrompt = vi.fn(async () => createInactiveFocusLockSnapshot());
    const revealMain = vi.fn(async () => true);

    (window as { electronAPI?: unknown }).electronAPI = {
      getStartupThemeSnapshot: vi.fn(() => ({
        userTheme: 'sky',
        theme: 'sky',
        backgroundColor: '#161513',
        colorScheme: 'dark',
      })),
      subscribeStartupThemeSnapshot: vi.fn((cb: (snap: { theme?: string; colorMode?: 'light' | 'dark'; colorScheme?: 'light' | 'dark' }) => void) => {
        themeCb = cb;
        return () => {
          themeCb = null;
        };
      }),
      focusSessionSubscribe: vi.fn(() => () => undefined),
      focusLockSubscribe: vi.fn((cb: (snap: FocusLockSnapshot) => void) => {
        lockCb = cb;
        return () => {
          lockCb = null;
        };
      }),
      // 模拟初始读取被拒绝时不能抛出未处理 Promise 拒绝
      focusSessionGetSnapshot: vi.fn(async () => {
        throw new Error('unauthorized');
      }),
      focusLockGetSnapshot: vi.fn(async () => {
        throw new Error('unauthorized');
      }),
      focusLockDismissBlockedPrompt: dismissBlockedPrompt,
      focusLockRevealMain: revealMain,
    };

    render(<FocusLockOverlayApp />);

    expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');
    expect(document.documentElement).toHaveAttribute('data-theme', 'sky');
    expect(document.body).toHaveAttribute('data-color-mode', 'dark');
    expect(document.body).toHaveAttribute('data-theme', 'sky');

    // 实时切换深浅色与主题时同步更新 document.body，避免被 body[data-color-mode='dark'] 钉死
    act(() => {
      themeCb?.({ theme: 'emerald', colorMode: 'light' });
    });
    expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');
    expect(document.documentElement).toHaveAttribute('data-theme', 'emerald');
    expect(document.body).toHaveAttribute('data-color-mode', 'light');
    expect(document.body).toHaveAttribute('data-theme', 'emerald');

    act(() => {
      lockCb?.({
        ...createInactiveFocusLockSnapshot(),
        active: true,
        enforcing: true,
        mode: 'work-focus',
        phase: 'locked',
        blockedAppPrompt: {
          appName: '微信',
          processName: 'WeChat.exe',
          detectedAtMs: Date.now(),
          minimized: true,
        },
        seq: 3,
      });
    });

    expect(screen.getByText(/已为你暂时挡住受限软件「微信」/)).toBeInTheDocument();

    // 1. 点击“回到专注”仅关闭遮罩（不调用 focusLockRevealMain 抢焦点）
    fireEvent.click(screen.getByTestId('focus-lock-overlay-return'));
    expect(dismissBlockedPrompt).toHaveBeenCalledTimes(1);
    expect(revealMain).not.toHaveBeenCalled();

    // 2. 点击“前往主界面紧急解锁”先唤起主窗打开解锁弹窗，再关闭遮罩
    await act(async () => {
      fireEvent.click(screen.getByTestId('focus-lock-overlay-unlock'));
      await Promise.resolve();
    });
    expect(revealMain).toHaveBeenCalledWith({ openUnlockModal: true });
    expect(dismissBlockedPrompt).toHaveBeenCalledTimes(2);
  });

  it('副屏遮罩模式不显示劝退按钮并展示主屏幕提示', async () => {
    window.history.replaceState({}, '', '/?focusLockOverlay=1&overlayKind=secondary');
    (window as { electronAPI?: unknown }).electronAPI = {
      focusSessionGetSnapshot: vi.fn(async () => createFocusSessionSnapshot({
        status: 'running',
        displayTime: '18:24',
        selection: { type: 'custom', label: '深度学习' },
      })),
      focusLockGetSnapshot: vi.fn(async () => ({
        ...createInactiveFocusLockSnapshot(),
        active: true,
        enforcing: true,
        mode: 'offscreen',
        phase: 'locked',
        seq: 1,
      })),
    };

    render(<FocusLockOverlayApp />);

    expect(await screen.findByText('18:24')).toBeInTheDocument();
    expect(screen.getByText('深度学习')).toBeInTheDocument();
    expect(screen.getByText(/离屏锁屏专注进行中/)).toBeInTheDocument();
    expect(screen.queryByTestId('focus-lock-overlay-return')).not.toBeInTheDocument();
  });
});

describe('FocusFloatingWindowApp 专注锁定态联动（P1-11）', () => {
  afterEach(() => {
    cleanup();
    delete (window as { electronAPI?: unknown }).electronAPI;
    vi.restoreAllMocks();
  });

  it('锁定生效时主按钮切换为锁图标与解锁提示，点击唤起主窗解锁而非静默暂停报错', async () => {
    const focusSession = createFocusSessionElectronApiMock(
      createFocusSessionSnapshot({
        status: 'running',
        hasStarted: true,
        isActive: true,
        displayTime: '22:10',
        selection: { type: 'custom', label: '写周报' },
      }),
    );
    const revealMain = vi.fn(async () => true);

    Object.assign(focusSession.api, {
      dbRead: vi.fn(async () => ({})),
      dbSubscribeUpdated: vi.fn(() => () => undefined),
      focusFloatingGetDisplaySettings: vi.fn(async () => ({
        layoutPreset: 'standard',
        showTargetName: true,
        width: 248,
        height: 112,
      })),
      focusFloatingSubscribeDisplaySettings: vi.fn(() => () => undefined),
      focusLockGetSnapshot: vi.fn(async () => ({
        ...createInactiveFocusLockSnapshot(),
        active: true,
        enforcing: true,
        mode: 'work-focus',
        phase: 'locked',
        seq: 1,
      })),
      focusLockSubscribe: vi.fn(() => () => undefined),
      focusLockRevealMain: revealMain,
    });
    (window as { electronAPI?: unknown }).electronAPI = focusSession.api;

    render(<FocusFloatingWindowApp />);

    const lockBtn = await screen.findByRole('button', { name: '专注锁定中，点击前往主界面紧急解锁' });
    expect(screen.getByTestId('focus-floating-window')).toHaveAttribute('data-lock-enforcing', 'true');

    fireEvent.click(lockBtn);
    await waitFor(() => {
      expect(revealMain).toHaveBeenCalledWith({ openUnlockModal: true });
    });
    expect(focusSession.api.focusSessionPause).not.toHaveBeenCalled();
  });
});

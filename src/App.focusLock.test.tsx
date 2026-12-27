import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createInactiveFocusLockSnapshot,
  type FocusLockRecoveryNotice,
  type FocusLockSnapshot,
} from './shared/focusLockTypes';
import { resetRawDbSnapshotForTests } from './services/dbSnapshot';
import { resetExternalAgentLeaseStateForTests } from './services/externalAgentLeaseState';

let shouldCrashFocusPage = false;

vi.mock('./pages/DailySummary', () => ({
  default: () => <div data-testid="daily-summary-page">DailySummary</div>,
}));
vi.mock('./pages/TaskManager', () => ({ default: () => <div data-testid="task-manager-page">TaskManager</div> }));
vi.mock('./pages/FocusTimer', () => ({
  default: ({
    onFullscreenChange,
    onOpenEmergencyUnlock,
  }: {
    onFullscreenChange?: (enabled: boolean) => void;
    onOpenEmergencyUnlock?: () => void;
  }) => {
    if (shouldCrashFocusPage) {
      throw new Error('模拟 FocusTimer 渲染崩溃');
    }
    return (
      <div data-testid="focus-page">
        FocusTimer
        <button type="button" data-testid="mock-enter-fullscreen" onClick={() => onFullscreenChange?.(true)}>
          进全屏
        </button>
        <button type="button" data-testid="mock-open-unlock" onClick={() => onOpenEmergencyUnlock?.()}>
          打开解锁
        </button>
      </div>
    );
  },
}));
vi.mock('./pages/Statistics', () => ({ default: () => <div>Statistics</div> }));
vi.mock('./pages/Calendar', () => ({ default: () => <div>Calendar</div> }));
vi.mock('./pages/DietRecord', () => ({ default: () => <div>DietRecord</div> }));
vi.mock('./pages/Notes', () => ({ default: () => <div>Notes</div> }));
vi.mock('./pages/ProjectCompanion', () => ({ default: () => <div>ProjectCompanion</div> }));
vi.mock('./pages/AIAssistant', () => ({ default: () => <div data-testid="ai-assistant-page">AIAssistant</div> }));
vi.mock('./components/SplashScreen', () => ({ default: () => null }));
vi.mock('./components/UserOptionsModal', () => ({
  default: ({ visible }: { visible?: boolean }) =>
    visible ? <div data-testid="mock-user-options-modal">Settings</div> : null,
}));
vi.mock('./components/AppMemoryCenterHost', () => ({
  default: ({ open }: { open?: boolean }) =>
    open ? <div data-testid="mock-memory-center">MemoryCenter</div> : null,
}));
vi.mock('./components/UpdateNotification', () => ({ default: () => null }));
vi.mock('./startup/startupPreload', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./startup/startupPreload')>()),
  scheduleStartupPreload: vi.fn(() => () => undefined),
}));
vi.mock('./components/SidebarMenuStatic', () => ({
  default: ({ items, onNavigate }: { items: Array<{ key: string; label: React.ReactNode }>; onNavigate: (k: string) => void }) => (
    <div>
      {items.map((item) => (
        <button key={item.key} data-testid={`sidebar-nav-${item.key}`} type="button" onClick={() => onNavigate(item.key)}>
          {item.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('./components/SidebarMenuDnd', () => ({
  default: ({ items, onNavigate }: { items: Array<{ key: string; label: React.ReactNode }>; onNavigate: (k: string) => void }) => (
    <div>
      {items.map((item) => (
        <button key={item.key} data-testid={`sidebar-nav-${item.key}`} type="button" onClick={() => onNavigate(item.key)}>
          {item.label}
        </button>
      ))}
    </div>
  ),
}));

import App from './App';

describe('App 壳层专注锁定守卫、崩溃防死锁与重启恢复轻提示', () => {
  let lockListener: ((snap: FocusLockSnapshot) => void) | null = null;
  let openUnlockListener: (() => void) | null = null;
  let requestUnlockMock: ReturnType<typeof vi.fn>;
  let setWindowFullscreenMock: ReturnType<typeof vi.fn>;

  const installMockElectronAPI = (recoveryNotice: FocusLockRecoveryNotice | null = null) => {
    lockListener = null;
    openUnlockListener = null;
    requestUnlockMock = vi.fn(async () => ({
      ok: true,
      snapshot: { ...createInactiveFocusLockSnapshot(), seq: 99 },
    }));
    setWindowFullscreenMock = vi.fn(async () => true);

    (window as { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => ({
        settings: {
          general: { username: 'User', theme: 'emerald' },
          schedule: { dayStartHour: 0 },
          interface: { showSplashScreen: false, closeAction: 'ask', buttonSfxEnabled: false },
          focus: { sounds: { volume: 50 } },
          ai: { weeklyReflectionSchedule: { enabled: false, weekday: 'sunday', lastPromptedDate: null } },
        },
      })),
      dbSubscribeUpdated: vi.fn(() => () => undefined),
      minimize: vi.fn(),
      toggleMaximize: vi.fn(),
      close: vi.fn(),
      setWindowFullscreen: setWindowFullscreenMock,
      onUpdateAvailable: vi.fn(() => () => undefined),
      onUpdateDownloaded: vi.fn(() => () => undefined),
      onUpdateError: vi.fn(() => () => undefined),
      onMaximizedChange: vi.fn(() => () => undefined),
      onZoomChanged: vi.fn(() => () => undefined),
      onOpenPage: vi.fn(() => () => undefined),
      focusLockGetSnapshot: vi.fn(async () => createInactiveFocusLockSnapshot()),
      focusLockSubscribe: vi.fn((cb: (snap: FocusLockSnapshot) => void) => {
        lockListener = cb;
        return () => {
          lockListener = null;
        };
      }),
      focusLockRequestUnlock: requestUnlockMock,
      focusLockOnOpenUnlockModal: vi.fn((cb: () => void) => {
        openUnlockListener = cb;
        return () => {
          openUnlockListener = null;
        };
      }),
      focusLockConsumeRecoveryNotice: vi.fn(async () => recoveryNotice),
      getStartupSnapshot: vi.fn(() => ({
        userTheme: 'emerald',
        theme: 'emerald',
        backgroundColor: '#FBF9F6',
        colorScheme: 'light',
        showSplashScreen: false,
      })),
    };
  };

  beforeEach(() => {
    shouldCrashFocusPage = false;
    resetRawDbSnapshotForTests();
    resetExternalAgentLeaseStateForTests();
    sessionStorage.setItem('splashShown', 'true');
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    resetExternalAgentLeaseStateForTests();
    document.body.innerHTML = '';
    sessionStorage.clear();
    localStorage.clear();
  });

  it('锁定生效时拦截 Ctrl+, 与设置入口、拦截离屏切页并忽略乱序旧 seq 快照', async () => {
    installMockElectronAPI();
    render(<App />);
    await screen.findByTestId('daily-summary-page');

    // 未锁定时 Ctrl+, 可打开设置
    fireEvent.keyDown(window, { key: ',', code: 'Comma', ctrlKey: true });
    expect(await screen.findByTestId('mock-user-options-modal')).toBeInTheDocument();

    // 推送 seq=5 的离屏锁屏快照 -> 自动关闭设置、切到专注页、隐藏 AI 浮球
    act(() => {
      lockListener?.({
        ...createInactiveFocusLockSnapshot(),
        active: true,
        enforcing: true,
        mode: 'offscreen',
        phase: 'locked',
        seq: 5,
      });
    });

    await waitFor(() => {
      expect(screen.queryByTestId('mock-user-options-modal')).not.toBeInTheDocument();
      expect(screen.getByTestId('focus-page')).toBeInTheDocument();
    });
    expect(screen.queryByTestId('global-ai-float-button')).not.toBeInTheDocument();

    // 乱序旧快照 seq=2 (enforcing=false) 必须被丢弃，不能误解除前端守卫
    act(() => {
      lockListener?.({
        ...createInactiveFocusLockSnapshot(),
        active: false,
        enforcing: false,
        seq: 2,
      });
    });

    // 锁定依然生效：按 Ctrl+, 不得打开设置，点侧栏切页不得离开专注页
    fireEvent.keyDown(window, { key: ',', code: 'Comma', ctrlKey: true });
    expect(screen.queryByTestId('mock-user-options-modal')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('sidebar-nav-1'));
    expect(screen.getByTestId('focus-page')).toBeInTheDocument();
    expect(screen.queryByTestId('daily-summary-page')).not.toBeInTheDocument();

    // 收到主进程 focusLockOnOpenUnlockModal 事件 -> 直接打开壳层紧急解锁弹窗
    act(() => {
      openUnlockListener?.();
    });
    expect(await screen.findByTestId('focus-lock-unlock-modal')).toBeInTheDocument();
  });

  it('离屏锁屏期间 FocusTimer 渲染崩溃时，PageErrorBoundary 直接提供“紧急解锁”出口防死锁', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    installMockElectronAPI();
    shouldCrashFocusPage = true;

    render(<App />);
    await screen.findByTestId('daily-summary-page');

    // 离屏锁屏强制跳专注页并触发 FocusTimer 崩溃
    act(() => {
      lockListener?.({
        ...createInactiveFocusLockSnapshot(),
        active: true,
        enforcing: true,
        mode: 'offscreen',
        phase: 'grace',
        graceRemainingSeconds: 45,
        seq: 10,
      });
    });

    const fallback = await screen.findByTestId('lm-error-boundary-fallback');
    expect(fallback).toBeInTheDocument();

    // 降级页不提供会被拦截的“返回每日总结”，而是直接提供“紧急解锁”按钮
    const emergencyBtn = screen.getByRole('button', { name: '紧急解锁' });
    fireEvent.click(emergencyBtn);

    expect(await screen.findByTestId('focus-lock-unlock-modal')).toBeInTheDocument();

    // 在壳层弹窗完成无责取消解锁 -> 解除锁定并退出全屏
    await act(async () => {
      fireEvent.click(screen.getByTestId('focus-unlock-grace-stop'));
    });

    expect(requestUnlockMock).toHaveBeenCalledTimes(1);
    expect(setWindowFullscreenMock).toHaveBeenCalledWith(false);
    consoleErrorSpy.mockRestore();
  });

  it('启动时消费未完成专注恢复通知并展示轻提示，支持一键前往专注页重新开始（蓝图体验 3）', async () => {
    installMockElectronAPI({
      selectionLabel: '完成系统设计初稿',
      focusedMinutes: 18,
      recoveredAtIso: '2026-12-27T09:00:00.000Z',
    });

    render(<App />);
    await screen.findByTestId('daily-summary-page');

    const banner = await screen.findByTestId('focus-lock-recovery-banner');
    expect(banner.textContent).toContain('上次异常退出前的专注已自动结算且未重新锁屏');
    expect(banner.textContent).toContain('完成系统设计初稿');
    expect(banner.textContent).toContain('18 分钟');

    fireEvent.click(screen.getByTestId('focus-lock-recovery-go-focus'));

    await waitFor(() => {
      expect(screen.queryByTestId('focus-lock-recovery-banner')).not.toBeInTheDocument();
      expect(screen.getByTestId('focus-page')).toBeInTheDocument();
    });
  });
});

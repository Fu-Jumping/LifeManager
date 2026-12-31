import { render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ThemeProvider } from './ThemeProvider';
import { useTheme } from './ThemeContext';

const ThemeProbe = () => {
  const { currentTheme, resolvedColorMode, colorModePref, toggleTempColorMode } = useTheme();
  return (
    <div>
      <div data-testid="theme-probe">{currentTheme}</div>
      <div data-testid="color-mode-probe">{resolvedColorMode}</div>
      <div data-testid="color-pref-probe">{colorModePref}</div>
      <button type="button" data-testid="temp-toggle-btn" onClick={() => void toggleTempColorMode()}>
        toggle
      </button>
    </div>
  );
};

describe('ThemeProvider startup theme bootstrap', () => {
  beforeEach(() => {
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.backgroundColor = '';
    document.documentElement.style.colorScheme = '';
    document.body.removeAttribute('data-theme');
    document.body.style.backgroundColor = '';
    document.body.style.colorScheme = '';

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(() => new Promise(() => {})),
      dbWrite: vi.fn(),
      dbUpdate: vi.fn(),
      getPathForFile: vi.fn(),
      minimize: vi.fn(),
      toggleMaximize: vi.fn(),
      close: vi.fn(),
      checkForUpdates: vi.fn(),
      quitAndInstall: vi.fn(),
      onUpdateAvailable: vi.fn(() => () => {}),
      onUpdateDownloaded: vi.fn(() => () => {}),
      onUpdateError: vi.fn(() => () => {}),
      onMaximizedChange: vi.fn(() => () => {}),
      getStartupThemeSnapshot: vi.fn(() => ({
        userTheme: 'sky',
        theme: 'sky',
        backgroundColor: '#FBF9F6',
        colorScheme: 'light',
      })),
    };
  });

  afterEach(() => {
    vi.clearAllMocks();
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.backgroundColor = '';
    document.documentElement.style.colorScheme = '';
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it('syncs the startup theme snapshot onto documentElement and body', async () => {
    const view = render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute('data-theme', 'sky');
    });

    expect(document.body).toHaveAttribute('data-theme', 'sky');
    expect(document.documentElement.style.backgroundColor).toBe('rgb(251, 249, 246)');
    expect(document.body.style.backgroundColor).toBe('rgb(251, 249, 246)');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.body.style.colorScheme).toBe('light');
    expect(view.getByTestId('theme-probe')).toHaveTextContent('sky');
    expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');
  });

  it('syncs dark warm charcoal startup snapshot (#161513) onto documentElement and body', async () => {
    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      ...window.electronAPI!,
      getStartupSnapshot: vi.fn(() => ({
        userTheme: 'soil',
        theme: 'soil',
        backgroundColor: '#161513',
        colorScheme: 'dark',
        colorMode: 'dark',
        colorModePref: 'dark',
        themePref: 'manual',
        showSplashScreen: true,
      })),
    };

    const view = render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    await waitFor(() => {
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');
    });

    expect(document.documentElement).toHaveAttribute('data-theme', 'soil');
    expect(document.body).toHaveAttribute('data-color-mode', 'dark');
    expect(document.documentElement.style.backgroundColor).toBe('rgb(22, 21, 19)');
    expect(document.body.style.backgroundColor).toBe('rgb(22, 21, 19)');
    expect(document.documentElement.style.colorScheme).toBe('dark');
    expect(view.getByTestId('theme-probe')).toHaveTextContent('soil');
    expect(view.getByTestId('color-mode-probe')).toHaveTextContent('dark');
  });

  it('supports temporary dark/light override under schedule and system modes and restores on second toggle', async () => {
    const { fireEvent } = await import('@testing-library/react');
    const originalMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: true,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));

    try {
      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        ...window.electronAPI!,
        getStartupSnapshot: vi.fn(() => ({
          userTheme: 'emerald',
          theme: 'emerald',
          backgroundColor: '#161513',
          colorScheme: 'dark',
          colorMode: 'dark',
          colorModePref: 'system',
          themePref: 'manual',
          showSplashScreen: true,
        })),
      };

      const systemView = render(
        <ThemeProvider>
          <ThemeProbe />
        </ThemeProvider>,
      );

      await waitFor(() => {
        expect(systemView.getByTestId('color-pref-probe')).toHaveTextContent('system');
      });
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');

      fireEvent.click(systemView.getByTestId('temp-toggle-btn'));
      await waitFor(() => {
        expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');
      });
      expect(systemView.getByTestId('color-pref-probe')).toHaveTextContent('system');

      fireEvent.click(systemView.getByTestId('temp-toggle-btn'));
      await waitFor(() => {
        expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');
      });
      systemView.unmount();

      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-04-23T12:00:00'));
      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        ...window.electronAPI!,
        getStartupSnapshot: vi.fn(() => ({
          userTheme: 'emerald',
          theme: 'emerald',
          backgroundColor: '#FBF9F6',
          colorScheme: 'light',
          colorMode: 'light',
          colorModePref: 'schedule',
          themePref: 'manual',
          showSplashScreen: true,
        })),
      };

      const scheduleView = render(
        <ThemeProvider>
          <ThemeProbe />
        </ThemeProvider>,
      );
      expect(scheduleView.getByTestId('color-pref-probe')).toHaveTextContent('schedule');
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');

      fireEvent.click(scheduleView.getByTestId('temp-toggle-btn'));
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');

      fireEvent.click(scheduleView.getByTestId('temp-toggle-btn'));
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');
      expect(window.electronAPI.dbUpdate).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      window.matchMedia = originalMatchMedia;
    }
  });

  it('exposes Figma sizing and semantic status tokens in AntD ConfigProvider', async () => {
    const { theme } = await import('antd');
    const TokenProbe = () => {
      const { token } = theme.useToken();
      return (
        <div
          data-testid="antd-figma-tokens"
          data-ctrl-sm={token.controlHeightSM}
          data-ctrl-md={token.controlHeight}
          data-ctrl-lg={token.controlHeightLG}
          data-warning={token.colorWarning}
          data-success={token.colorSuccess}
        />
      );
    };

    const view = render(
      <ThemeProvider>
        <TokenProbe />
      </ThemeProvider>
    );

    const probe = await view.findByTestId('antd-figma-tokens');
    expect(probe).toHaveAttribute('data-ctrl-sm', '24');
    expect(probe).toHaveAttribute('data-ctrl-md', '32');
    expect(probe).toHaveAttribute('data-ctrl-lg', '40');
    expect(probe).toHaveAttribute('data-warning', '#9d5600');
    expect(probe).toHaveAttribute('data-success', '#70b450');
  });

  it('expires schedule temporary override when waking up on the next day even in the same half-day slot', async () => {
    const { act, fireEvent } = await import('@testing-library/react');
    vi.useFakeTimers();

    try {
      vi.setSystemTime(new Date('2026-04-23T12:00:00'));
      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        ...window.electronAPI!,
        getStartupSnapshot: vi.fn(() => ({
          userTheme: 'emerald',
          theme: 'emerald',
          backgroundColor: '#FBF9F6',
          colorScheme: 'light',
          colorMode: 'light',
          colorModePref: 'schedule',
          themePref: 'manual',
          showSplashScreen: true,
        })),
      };

      const view = render(
        <ThemeProvider>
          <ThemeProbe />
        </ThemeProvider>,
      );

      expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');
      fireEvent.click(view.getByTestId('temp-toggle-btn'));
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');

      // 跨夜次日同半天（12:00 day）唤醒：cycleKey 已变更，应自动失效并恢复浅色昼夜规则
      vi.setSystemTime(new Date('2026-04-24T12:00:00'));
      act(() => {
        window.dispatchEvent(new Event('focus'));
      });
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');

      // 同一晚跨午夜（22:00 -> 次日 01:00）仍属于同一夜间周期，临时覆盖保持到 07:00
      vi.setSystemTime(new Date('2026-04-24T22:00:00'));
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');
      fireEvent.click(view.getByTestId('temp-toggle-btn'));
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');

      vi.setSystemTime(new Date('2026-04-25T01:00:00'));
      act(() => {
        vi.advanceTimersByTime(60_000);
      });
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');

      // 到次日夜间（2026-04-25T22:00:00）恢复正常深色
      vi.setSystemTime(new Date('2026-04-25T22:00:00'));
      act(() => {
        window.dispatchEvent(new Event('focus'));
      });
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');
    } finally {
      vi.useRealTimers();
    }
  });

  it('provides zhCN AntD locale, zh-cn dayjs locale, and says 今早 07:00 between 00:00 and 06:59', async () => {
    const { Empty } = await import('antd');
    const dayjs = (await import('dayjs')).default;
    vi.useFakeTimers();

    try {
      vi.setSystemTime(new Date('2026-04-23T02:30:00'));
      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        ...window.electronAPI!,
        getStartupSnapshot: vi.fn(() => ({
          userTheme: 'emerald',
          theme: 'emerald',
          backgroundColor: '#161513',
          colorScheme: 'dark',
          colorMode: 'dark',
          colorModePref: 'schedule',
          themePref: 'manual',
          showSplashScreen: true,
        })),
      };

      let lastToggleMsg = '';
      const Probe = () => {
        const { toggleTempColorMode } = useTheme();
        return (
          <div>
            <Empty />
            <button
              type="button"
              data-testid="early-morning-toggle"
              onClick={() => void toggleTempColorMode().then((res) => { lastToggleMsg = res.message; })}
            >
              toggle
            </button>
          </div>
        );
      };

      const view = render(
        <ThemeProvider>
          <Probe />
        </ThemeProvider>,
      );

      expect(dayjs.locale()).toBe('zh-cn');
      expect(view.getAllByText('暂无数据').length).toBeGreaterThan(0);

      const { act, fireEvent } = await import('@testing-library/react');
      await act(async () => {
        fireEvent.click(view.getByTestId('early-morning-toggle'));
        await Promise.resolve();
      });
      expect(lastToggleMsg).toContain('今早 07:00');
      expect(lastToggleMsg).not.toContain('明早 07:00');
    } finally {
      vi.useRealTimers();
    }
  });

  it('CORE-08: syncs settings.schedule.startOfWeek to dayjs zh-cn locale weekStart', async () => {
    const { act } = await import('@testing-library/react');
    const dayjs = (await import('dayjs')).default;
    const { syncDayjsStartOfWeek } = await import('./ThemeProvider');
    const { dispatchDBUpdated } = await import('../services/dbEvents');

    render(
      <ThemeProvider>
        <ThemeProbe />
      </ThemeProvider>,
    );

    act(() => {
      dispatchDBUpdated('settings', {
        schedule: { startOfWeek: 0 },
      } as unknown as import('../types').AppSettings);
    });

    await waitFor(() => {
      expect((dayjs.Ls['zh-cn'] as { weekStart?: number }).weekStart).toBe(0);
    });
    expect(dayjs('2026-05-10').startOf('week').format('YYYY-MM-DD')).toBe('2026-05-10');

    expect(syncDayjsStartOfWeek(1)).toBe(1);
    expect((dayjs.Ls['zh-cn'] as { weekStart?: number }).weekStart).toBe(1);
    expect(dayjs('2026-05-10').startOf('week').format('YYYY-MM-DD')).toBe('2026-05-04');
  });

  it('PR1-5 & HS-13: allows persist:false local rollback during external write lease and marks blocked toggleTempColorMode', async () => {
    const { act, fireEvent } = await import('@testing-library/react');
    const {
      resetExternalAgentLeaseStateForTests,
      setExternalAgentLeaseState,
    } = await import('../services/externalAgentLeaseState');
    const { registerGlobalToastHandler } = await import('../services/globalToast');

    const toastSpy = vi.fn();
    const unregisterToast = registerGlobalToastHandler(toastSpy);
    let lastToggleResult: { mode: string; message: string; isTempOverride: boolean; blocked?: boolean } | null = null;

    const RollbackProbe = () => {
      const {
        colorModePref,
        themeAccent,
        themeTimeAuto,
        setAppearanceMode,
        setThemeAccent,
        setThemeTimeAuto,
        toggleTempColorMode,
      } = useTheme();
      return (
        <div>
          <div data-testid="probe-mode">{colorModePref}</div>
          <div data-testid="probe-accent">{themeAccent}</div>
          <div data-testid="probe-auto">{String(themeTimeAuto)}</div>
          <button
            type="button"
            data-testid="rollback-preview-btn"
            onClick={() => {
              void setAppearanceMode('dark', { persist: false });
              void setThemeAccent('soil', { persist: false });
              void setThemeTimeAuto(true, { persist: false });
            }}
          >
            rollback
          </button>
          <button
            type="button"
            data-testid="persisted-write-btn"
            onClick={() => void setAppearanceMode('dark')}
          >
            persist-write
          </button>
          <button
            type="button"
            data-testid="quick-toggle-btn"
            onClick={() => void toggleTempColorMode().then((res) => { lastToggleResult = res; })}
          >
            toggle
          </button>
        </div>
      );
    };

    try {
      setExternalAgentLeaseState({
        mode: 'active_write_lease',
        leaseId: 'lease-1',
        batchId: 'batch-1',
        clientId: 'claude',
        clientDisplayName: 'Claude',
        currentActionSummary: '整理任务',
        startedAt: '2026-12-24T10:00:00.000Z',
        lastHeartbeatAt: '2026-12-24T10:00:00.000Z',
        expiresAt: '2026-12-24T10:05:00.000Z',
        readCountActive: 0,
        deferredFocusCount: 0,
        deferredFocusItems: [],
        dirtySourceIds: [],
        lastError: null,
      });

      const view = render(
        <ThemeProvider>
          <RollbackProbe />
        </ThemeProvider>,
      );

      // 1. Persisted write is blocked by lease and emits a warning toast.
      fireEvent.click(view.getByTestId('persisted-write-btn'));
      expect(view.getByTestId('probe-mode')).toHaveTextContent('light');
      expect(toastSpy).toHaveBeenCalledTimes(1);

      // 2. persist: false preview/rollback is NOT blocked and emits no toast.
      toastSpy.mockClear();
      fireEvent.click(view.getByTestId('rollback-preview-btn'));
      expect(view.getByTestId('probe-mode')).toHaveTextContent('dark');
      expect(view.getByTestId('probe-accent')).toHaveTextContent('soil');
      expect(view.getByTestId('probe-auto')).toHaveTextContent('true');
      expect(toastSpy).not.toHaveBeenCalled();
      expect(window.electronAPI?.dbUpdate).not.toHaveBeenCalled();

      // 3. HS-13: toggleTempColorMode returns blocked: true in light/dark mode during lease.
      await act(async () => {
        fireEvent.click(view.getByTestId('quick-toggle-btn'));
        await Promise.resolve();
      });
      expect(lastToggleResult).toMatchObject({
        blocked: true,
        message: expect.stringContaining('只读观战模式'),
      });
      expect(toastSpy).toHaveBeenCalledTimes(1);
    } finally {
      unregisterToast();
      resetExternalAgentLeaseStateForTests();
    }
  });

  it('resets startOfWeek when settings DB update payload is cleared and refreshes schedule override on power resume (TM-36)', async () => {
    const { act, fireEvent } = await import('@testing-library/react');
    const dayjs = (await import('dayjs')).default;
    const { dispatchDBUpdated } = await import('../services/dbEvents');
    let powerResumeHandler: (() => void) | undefined;
    vi.useFakeTimers();

    try {
      vi.setSystemTime(new Date('2026-04-23T12:00:00'));
      (window as unknown as { electronAPI?: unknown }).electronAPI = {
        ...window.electronAPI!,
        onPowerResume: vi.fn((cb: () => void) => {
          powerResumeHandler = cb;
          return () => undefined;
        }),
        getStartupSnapshot: vi.fn(() => ({
          userTheme: 'emerald',
          theme: 'emerald',
          backgroundColor: '#FBF9F6',
          colorScheme: 'light',
          colorMode: 'light',
          colorModePref: 'schedule',
          themePref: 'manual',
          showSplashScreen: true,
        })),
      };

      const view = render(
        <ThemeProvider>
          <ThemeProbe />
        </ThemeProvider>,
      );

      act(() => {
        dispatchDBUpdated('settings', {
          schedule: { startOfWeek: 0 },
          interface: { colorModePref: 'schedule' },
          general: { theme: 'emerald' },
        } as unknown as import('../types').AppSettings);
      });
      expect((dayjs.Ls['zh-cn'] as { weekStart?: number }).weekStart).toBe(0);

      // Simulate dbClearAll({ keepSettings: false }) emitting settings with undefined value
      act(() => {
        dispatchDBUpdated('settings', undefined);
      });
      expect((dayjs.Ls['zh-cn'] as { weekStart?: number }).weekStart).toBe(1);

      // Switch to schedule mode temporary override, then wake on next day via power:resume
      act(() => {
        dispatchDBUpdated('settings', {
          schedule: { startOfWeek: 1 },
          interface: { colorModePref: 'schedule' },
          general: { theme: 'emerald' },
        } as unknown as import('../types').AppSettings);
      });
      expect(view.getByTestId('color-pref-probe')).toHaveTextContent('schedule');
      fireEvent.click(view.getByTestId('temp-toggle-btn'));
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');

      vi.setSystemTime(new Date('2026-04-24T12:00:00'));
      act(() => {
        powerResumeHandler?.();
      });
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');
    } finally {
      vi.useRealTimers();
    }
  });

  it('releases appearancePersistInFlightRef when persist:false cancels during an in-flight save so subsequent DB updates still sync', async () => {
    const { act, fireEvent } = await import('@testing-library/react');
    const settingsCommands = await import('../commands/settings');
    const { dispatchDBUpdated } = await import('../services/dbEvents');

    let resolveSave: (() => void) | null = null;
    const saveSettingsSpy = vi.spyOn(settingsCommands, 'saveSettings').mockImplementationOnce(
      () => new Promise<Awaited<ReturnType<typeof settingsCommands.saveSettings>>>((resolve) => {
        resolveSave = () => resolve({} as Awaited<ReturnType<typeof settingsCommands.saveSettings>>);
      }),
    );

    const CancelRaceProbe = () => {
      const { setAppearanceMode } = useTheme();
      return (
        <div>
          <button
            type="button"
            data-testid="persist-dark-btn"
            onClick={() => void setAppearanceMode('dark')}
          >
            persist-dark
          </button>
          <button
            type="button"
            data-testid="preview-light-btn"
            onClick={() => void setAppearanceMode('light', { persist: false })}
          >
            preview-light
          </button>
        </div>
      );
    };

    vi.useFakeTimers();
    try {
      const view = render(
        <ThemeProvider>
          <CancelRaceProbe />
        </ThemeProvider>,
      );

      // Trigger persisted save and advance past 200ms debounce so saveSettings is in-flight
      fireEvent.click(view.getByTestId('persist-dark-btn'));
      await act(async () => {
        vi.advanceTimersByTime(250);
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(saveSettingsSpy).toHaveBeenCalledTimes(1);

      // Simulate Settings modal preview (persist: false) cancelling pending patch while save is in-flight
      fireEvent.click(view.getByTestId('preview-light-btn'));
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'light');

      // Settle the in-flight save; appearancePersistInFlightRef must reset to false
      await act(async () => {
        resolveSave?.();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });

      // Subsequent external DB settings updates must NOT be ignored
      act(() => {
        dispatchDBUpdated('settings', {
          general: { theme: 'sunset' },
          interface: { colorModePref: 'dark', themeAccent: 'sunset', themeTimeAuto: false },
          schedule: { startOfWeek: 1 },
        } as unknown as import('../types').AppSettings);
      });

      expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');
      expect(document.documentElement).toHaveAttribute('data-theme', 'sunset');
    } finally {
      saveSettingsSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('retains persisted keys from an earlier succeeded batch when a subsequent queued batch fails, and skips rollback toast after unmount', async () => {
    const { act, fireEvent } = await import('@testing-library/react');
    const settingsCommands = await import('../commands/settings');
    const { registerGlobalToastHandler } = await import('../services/globalToast');

    let resolveFirstSave: (() => void) | null = null;
    let rejectSecondSave: ((err: Error) => void) | null = null;
    const saveSettingsSpy = vi.spyOn(settingsCommands, 'saveSettings')
      .mockImplementationOnce(
        () => new Promise<Awaited<ReturnType<typeof settingsCommands.saveSettings>>>((resolve) => {
          resolveFirstSave = () => resolve({} as Awaited<ReturnType<typeof settingsCommands.saveSettings>>);
        }),
      )
      .mockImplementationOnce(
        () => new Promise<Awaited<ReturnType<typeof settingsCommands.saveSettings>>>((_, reject) => {
          rejectSecondSave = reject;
        }),
      );

    const toastSpy = vi.fn();
    const unregisterToast = registerGlobalToastHandler(toastSpy);

    const MultiBatchProbe = () => {
      const { setAppearanceMode, setThemeAccent } = useTheme();
      return (
        <div>
          <button type="button" data-testid="batch-mode-dark" onClick={() => void setAppearanceMode('dark')}>
            dark
          </button>
          <button type="button" data-testid="batch-accent-soil" onClick={() => void setThemeAccent('soil')}>
            soil
          </button>
        </div>
      );
    };

    vi.useFakeTimers();
    try {
      const view = render(
        <ThemeProvider>
          <MultiBatchProbe />
        </ThemeProvider>,
      );

      // Batch 1: colorModePref -> dark starts persisting
      fireEvent.click(view.getByTestId('batch-mode-dark'));
      await act(async () => {
        vi.advanceTimersByTime(250);
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(saveSettingsSpy).toHaveBeenCalledTimes(1);

      // While batch 1 is in-flight, queue batch 2 (themeAccent -> soil)
      fireEvent.click(view.getByTestId('batch-accent-soil'));
      await act(async () => {
        vi.advanceTimersByTime(250);
        await Promise.resolve();
      });

      // Settle batch 1 (succeeded) -> triggers batch 2 immediately
      await act(async () => {
        resolveFirstSave?.();
        await Promise.resolve();
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(saveSettingsSpy).toHaveBeenCalledTimes(2);

      // Fail batch 2 -> themeAccent rolls back to initial ('sky'), while already-persisted colorModePref stays 'dark'
      await act(async () => {
        rejectSecondSave?.(new Error('disk full'));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(document.documentElement).toHaveAttribute('data-color-mode', 'dark');
      expect(document.documentElement).toHaveAttribute('data-theme', 'sky');
      expect(toastSpy).toHaveBeenCalledTimes(1);

      // Unmounting while a save is in-flight must not emit post-unmount rollback toasts
      toastSpy.mockClear();
      let rejectAfterUnmount: ((err: Error) => void) | null = null;
      saveSettingsSpy.mockImplementationOnce(
        () => new Promise<Awaited<ReturnType<typeof settingsCommands.saveSettings>>>((_, reject) => {
          rejectAfterUnmount = reject;
        }),
      );
      fireEvent.click(view.getByTestId('batch-accent-soil'));
      await act(async () => {
        vi.advanceTimersByTime(250);
        await Promise.resolve();
        await Promise.resolve();
      });
      view.unmount();
      await act(async () => {
        rejectAfterUnmount?.(new Error('late error after unmount'));
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(toastSpy).not.toHaveBeenCalled();
    } finally {
      unregisterToast();
      saveSettingsSpy.mockRestore();
      vi.useRealTimers();
    }
  });
});

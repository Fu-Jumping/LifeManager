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

    window.electronAPI = {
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
    delete (window as Window & { electronAPI?: Window['electronAPI'] }).electronAPI;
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
    window.electronAPI = {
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
      window.electronAPI = {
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
      window.electronAPI = {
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
    expect(probe).toHaveAttribute('data-warning', '#ec8b09');
    expect(probe).toHaveAttribute('data-success', '#70b450');
  });
});

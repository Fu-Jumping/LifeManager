import { render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ThemeProvider } from './ThemeProvider';
import { useTheme } from './ThemeContext';

const ThemeProbe = () => {
  const { currentTheme } = useTheme();
  return <div data-testid="theme-probe">{currentTheme}</div>;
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
        userTheme: 'sunset',
        theme: 'sunset',
        backgroundColor: '#F5F3FF',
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
      expect(document.documentElement).toHaveAttribute('data-theme', 'sunset');
    });

    expect(document.body).toHaveAttribute('data-theme', 'sunset');
    expect(document.documentElement.style.backgroundColor).toBe('rgb(245, 243, 255)');
    expect(document.body.style.backgroundColor).toBe('rgb(245, 243, 255)');
    expect(document.documentElement.style.colorScheme).toBe('light');
    expect(document.body.style.colorScheme).toBe('light');
    expect(view.getByTestId('theme-probe')).toHaveTextContent('sunset');
  });
});

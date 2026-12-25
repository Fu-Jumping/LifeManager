import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../services/db';
import { computeSettingsSearchState } from '../settingsSearch';
import UserOptionsDisplayTab from '../UserOptionsDisplayTab';

const {
  setAppearanceModeMock,
  setThemeAccentMock,
  setThemeTimeAutoMock,
} = vi.hoisted(() => ({
  setAppearanceModeMock: vi.fn(),
  setThemeAccentMock: vi.fn(),
  setThemeTimeAutoMock: vi.fn(),
}));

vi.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colorModePref: 'light',
    resolvedColorMode: 'light',
    resolvedTheme: 'emerald',
    themeAccent: 'emerald',
    themeTimeAuto: false,
    setAppearanceMode: setAppearanceModeMock,
    setThemeAccent: setThemeAccentMock,
    setThemeTimeAuto: setThemeTimeAutoMock,
  }),
}));

const Harness: React.FC<{ initialZoomFactor?: number }> = ({ initialZoomFactor = 1.1 }) => {
  const [settings, setSettings] = React.useState({
    ...DEFAULT_SETTINGS,
    interface: {
      ...DEFAULT_SETTINGS.interface,
      uiZoomFactor: initialZoomFactor,
    },
  });
  return (
    <UserOptionsDisplayTab
      settings={settings}
      search={computeSettingsSearchState('')}
      onCommit={(patch) => {
        if (patch?.interface) {
          setSettings((prev) => ({
            ...prev,
            interface: {
              ...prev.interface,
              ...patch.interface,
            },
          }));
        }
      }}
      onExternalZoomChange={(factor) => setSettings((prev) => ({
        ...prev,
        interface: { ...prev.interface, uiZoomFactor: factor },
      }))}
    />
  );
};

describe('UserOptionsDisplayTab - uiZoomFactor stepper controls', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('uses left-minus / right-plus stepper defaulting to 110% and hides reset button at default', async () => {
    const getZoomFactor = vi.fn(async () => 1.1);
    const setZoomFactor = vi.fn(async (factor: number) => factor);
    const onZoomChanged = vi.fn(() => () => {});
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: { getZoomFactor, setZoomFactor, onZoomChanged },
    });

    render(<Harness />);

    await waitFor(() => {
      expect(getZoomFactor).toHaveBeenCalledTimes(1);
    });

    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('110%');
    expect(screen.queryByRole('button', { name: '恢复默认' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '缩小界面' }));
    expect(setZoomFactor).toHaveBeenCalledWith(1, { silent: true });
    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('100%');
    expect(screen.getByRole('button', { name: '恢复默认' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '放大界面' }));
    expect(setZoomFactor).toHaveBeenLastCalledWith(1.1, { silent: true });
    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('110%');
    expect(screen.queryByRole('button', { name: '恢复默认' })).not.toBeInTheDocument();
  });

  it('syncs shortcut zoom changes and resets back to 110% with 恢复默认', async () => {
    let listener: ((payload: { factor: number; percent: number; silent?: boolean }) => void) | null = null;
    const setZoomFactor = vi.fn(async (factor: number) => factor);
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        getZoomFactor: vi.fn(async () => 1.1),
        setZoomFactor,
        onZoomChanged: vi.fn((cb) => {
          listener = cb;
          return () => {
            listener = null;
          };
        }),
      },
    });

    render(<Harness />);

    await waitFor(() => {
      expect(listener).not.toBeNull();
    });

    act(() => {
      listener?.({ factor: 1.3, percent: 130 });
    });

    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('130%');
    const resetBtn = screen.getByRole('button', { name: '恢复默认' });
    fireEvent.click(resetBtn);
    expect(setZoomFactor).toHaveBeenCalledWith(1.1, { silent: true });
    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('110%');
    expect(screen.queryByRole('button', { name: '恢复默认' })).not.toBeInTheDocument();
  });

  it('disables minus at 50% and plus at 200%', async () => {
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        getZoomFactor: vi.fn(async () => 0.5),
        setZoomFactor: vi.fn(async (f: number) => f),
        onZoomChanged: vi.fn(() => () => {}),
      },
    });
    const { rerender } = render(<Harness initialZoomFactor={0.5} />);
    await waitFor(() => expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('50%'));
    expect(screen.getByRole('button', { name: '缩小界面' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '放大界面' })).toBeEnabled();

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        getZoomFactor: vi.fn(async () => 2.0),
        setZoomFactor: vi.fn(async (f: number) => f),
        onZoomChanged: vi.fn(() => () => {}),
      },
    });
    rerender(<Harness key="max" initialZoomFactor={2.0} />);
    await waitFor(() => expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('200%'));
    expect(screen.getByRole('button', { name: '放大界面' })).toBeDisabled();
  });

  it('PR1-11: catches setZoomFactor rejection and reverts liveZoomFactor without unhandled rejection', async () => {
    const setZoomFactor = vi.fn(async () => {
      throw new Error('ipc zoom failed');
    });
    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        getZoomFactor: vi.fn(async () => 1.1),
        setZoomFactor,
        onZoomChanged: vi.fn(() => () => {}),
      },
    });

    render(<Harness initialZoomFactor={1.1} />);
    await waitFor(() => expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('110%'));

    fireEvent.click(screen.getByRole('button', { name: '放大界面' }));
    await waitFor(() => {
      expect(setZoomFactor).toHaveBeenCalledWith(1.2, { silent: true });
      expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('110%');
    });
  });

  it('PR1-5: appearance onError callbacks revert ThemeProvider to revertedSettings snapshot instead of stale closures', async () => {
    setAppearanceModeMock.mockReset();
    setThemeAccentMock.mockReset();
    setThemeTimeAutoMock.mockReset();

    const committedSettings = {
      ...DEFAULT_SETTINGS,
      interface: {
        ...DEFAULT_SETTINGS.interface,
        colorModePref: 'light' as const,
        themeAccent: 'emerald' as const,
        themeTimeAuto: true,
      },
    };
    const errorCallbacks: Array<(reverted: typeof committedSettings) => void> = [];
    const onCommit = vi.fn((_patch, options?: { onError?: (reverted: typeof committedSettings) => void }) => {
      if (options?.onError) {
        errorCallbacks.push(options.onError);
      }
    });

    Object.defineProperty(window, 'electronAPI', {
      configurable: true,
      value: {
        getZoomFactor: vi.fn(async () => 1.1),
        setZoomFactor: vi.fn(async (f: number) => f),
        onZoomChanged: vi.fn(() => () => {}),
      },
    });

    const { rerender } = render(
      <UserOptionsDisplayTab
        settings={committedSettings}
        search={computeSettingsSearchState('')}
        onCommit={onCommit}
      />,
    );

    // Click dark, then simulate optimistic prop update to dark and rapid second click to schedule.
    fireEvent.click(screen.getByRole('button', { name: /深色暖炭/ }));
    rerender(
      <UserOptionsDisplayTab
        settings={{
          ...committedSettings,
          interface: { ...committedSettings.interface, colorModePref: 'dark' },
        }}
        search={computeSettingsSearchState('')}
        onCommit={onCommit}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /昼夜自动/ }));
    fireEvent.click(screen.getByRole('radio', { name: /沃土/ }));

    setAppearanceModeMock.mockClear();
    setThemeAccentMock.mockClear();
    setThemeTimeAutoMock.mockClear();

    for (const cb of errorCallbacks) {
      cb(committedSettings);
    }

    // Even the second rapid click callback rolls back to committed 'light', not intermediate 'dark'.
    expect(setAppearanceModeMock).toHaveBeenLastCalledWith('light', { persist: false });
    expect(setThemeAccentMock).toHaveBeenLastCalledWith('emerald', { persist: false });
    expect(setThemeTimeAutoMock).toHaveBeenLastCalledWith(true, { persist: false });
  });
});

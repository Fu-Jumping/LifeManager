import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../../services/db';
import { computeSettingsSearchState } from '../settingsSearch';
import UserOptionsDisplayTab from '../UserOptionsDisplayTab';

vi.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({
    colorModePref: 'light',
    resolvedColorMode: 'light',
    resolvedTheme: 'emerald',
    themeAccent: 'emerald',
    themeTimeAuto: false,
    setAppearanceMode: vi.fn(),
    setThemeAccent: vi.fn(),
    setThemeTimeAuto: vi.fn(),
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
      onCommit={(mutate) => setSettings((prev) => mutate(prev))}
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
});

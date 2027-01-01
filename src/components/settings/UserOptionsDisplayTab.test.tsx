import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../services/db';
import { computeSettingsSearchState } from './settingsSearch';
import UserOptionsDisplayTab from './UserOptionsDisplayTab';

vi.mock('../../context/ThemeContext', () => ({
  useTheme: () => ({
    colorModePref: 'light',
    resolvedColorMode: 'light',
    resolvedTheme: 'emerald',
    themeAccent: 'emerald',
    themeTimeAuto: false,
    setAppearanceMode: vi.fn(async () => undefined),
    setThemeAccent: vi.fn(async () => undefined),
    setThemeTimeAuto: vi.fn(async () => undefined),
  }),
}));

describe('UserOptionsDisplayTab zoom race and rollback', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete (window as unknown as { electronAPI?: unknown }).electronAPI;
  });

  it('ignores stale initial getZoomFactor after user zoom change and rolls back rapid failures to last confirmed factor even when parent echoes optimistic factor', async () => {
    let resolveInitialZoom!: (factor: number) => void;
    let rejectFirstSet!: (err: Error) => void;
    let rejectSecondSet!: (err: Error) => void;

    const getZoomFactorMock = vi.fn(
      () => new Promise<number>((resolve) => {
        resolveInitialZoom = resolve;
      }),
    );
    const setZoomFactorMock = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise<number>((_, reject) => {
          rejectFirstSet = reject;
        }),
      )
      .mockImplementationOnce(
        () => new Promise<number>((_, reject) => {
          rejectSecondSet = reject;
        }),
      );

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      getZoomFactor: getZoomFactorMock,
      setZoomFactor: setZoomFactorMock,
    };

    const onExternalZoomChange = vi.fn();
    const EchoHarness: React.FC = () => {
      const [uiZoomFactor, setUiZoomFactor] = React.useState(1.0);
      const settings = React.useMemo(() => ({
        ...DEFAULT_SETTINGS,
        interface: {
          ...DEFAULT_SETTINGS.interface,
          uiZoomFactor,
        },
      }), [uiZoomFactor]);
      return (
        <UserOptionsDisplayTab
          settings={settings}
          search={computeSettingsSearchState('')}
          onCommit={vi.fn()}
          onExternalZoomChange={(factor) => {
            onExternalZoomChange(factor);
            setUiZoomFactor(factor);
          }}
        />
      );
    };

    render(<EchoHarness />);

    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('100%');

    // User clicks Zoom In twice rapidly (1.0 -> 1.1 -> 1.2) before initial getZoomFactor resolves
    const zoomInBtn = screen.getByRole('button', { name: '放大界面' });
    fireEvent.click(zoomInBtn);
    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('110%');

    // Stale initial getZoomFactor resolves with 0.9 -> MUST NOT overwrite user's newer zoom action
    await act(async () => {
      resolveInitialZoom(0.9);
      await Promise.resolve();
    });
    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('110%');

    // Click Zoom In a second time -> 120%
    fireEvent.click(zoomInBtn);
    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('120%');

    // Both setZoomFactor calls reject -> must roll back all the way to confirmed 100%, NOT unconfirmed 110%
    await act(async () => {
      rejectFirstSet(new Error('ipc fail 1'));
      rejectSecondSet(new Error('ipc fail 2'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('100%');
    expect(onExternalZoomChange).toHaveBeenLastCalledWith(1.0);
  });

  it('R4-03: ignores delayed intermediate optimistic prop echoes while zoom IPC is in-flight and rolls back to latest confirmed resolved factor', async () => {
    let resolveFirstSet!: (factor: number) => void;
    let rejectSecondSet!: (err: Error) => void;

    const setZoomFactorMock = vi
      .fn()
      .mockImplementationOnce(
        () => new Promise<number>((resolve) => {
          resolveFirstSet = resolve;
        }),
      )
      .mockImplementationOnce(
        () => new Promise<number>((_, reject) => {
          rejectSecondSet = reject;
        }),
      );

    (window as unknown as { electronAPI?: unknown }).electronAPI = {
      setZoomFactor: setZoomFactorMock,
    };

    const onExternalZoomChange = vi.fn();
    const makeSettings = (uiZoomFactor: number) => ({
      ...DEFAULT_SETTINGS,
      interface: {
        ...DEFAULT_SETTINGS.interface,
        uiZoomFactor,
      },
    });

    const { rerender } = render(
      <UserOptionsDisplayTab
        settings={makeSettings(1.0)}
        search={computeSettingsSearchState('')}
        onCommit={vi.fn()}
        onExternalZoomChange={onExternalZoomChange}
      />,
    );

    const zoomInBtn = screen.getByRole('button', { name: '放大界面' });
    fireEvent.click(zoomInBtn); // 1.1 (seq 1)
    fireEvent.click(zoomInBtn); // 1.2 (seq 2)
    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('120%');

    // Delayed intermediate prop echo (1.1) arrives while seq 1 & seq 2 are still pending
    rerender(
      <UserOptionsDisplayTab
        settings={makeSettings(1.1)}
        search={computeSettingsSearchState('')}
        onCommit={vi.fn()}
        onExternalZoomChange={onExternalZoomChange}
      />,
    );
    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('120%');

    // seq 1 (1.1) resolves, then seq 2 (1.2) rejects -> must roll back to confirmed 110% (NOT 100%)
    await act(async () => {
      resolveFirstSet(1.1);
      await Promise.resolve();
      rejectSecondSet(new Error('ipc fail 2'));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('110%');
    expect(onExternalZoomChange).toHaveBeenLastCalledWith(1.1);
  });

  it('SH-017: uses compact single-line schedule mode description without orphan wrap', () => {
    render(
      <UserOptionsDisplayTab
        settings={DEFAULT_SETTINGS}
        search={computeSettingsSearchState('')}
        onCommit={vi.fn()}
      />,
    );
    expect(screen.getByText('07:00 浅 · 19:00 深')).toBeInTheDocument();
  });
});

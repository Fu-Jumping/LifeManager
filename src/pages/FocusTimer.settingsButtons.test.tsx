import React from 'react';
import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import FocusTimer from './FocusTimer';

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  return {
    ...actual,
  };
});

vi.mock('../components/FocusQuote', () => ({
  default: () => null,
}));

vi.mock('../components/SupplementaryFocusModal', () => ({
  default: () => null,
}));

vi.mock('../components/TaskEditModal', () => ({
  default: () => null,
}));

vi.mock('../components/TaskInfoModal', () => ({
  default: () => null,
}));

vi.mock('../components/ProgressTaskInfoModal', () => ({
  default: () => null,
}));

vi.mock('../components/MarkdownEditor', () => ({
  default: () => null,
}));

vi.mock('../components/media/LocalMediaThumbnail', () => ({
  default: () => null,
}));

vi.mock('./focus-timer/FocusTimerDisplayPanel', () => ({
  default: (props: {
    floatingLayoutPreset: string;
    floatingShowTargetName: boolean;
    floatingWidth: number;
    floatingHeight: number;
    onFloatingLayoutPresetChange: (value: 'bar') => void;
    onFloatingShowTargetNameChange: (value: boolean) => void;
    onFloatingWidthChange: (value: number) => void;
    onFloatingHeightChange: (value: number) => void;
  }) => (
    <div>
      <div>focus-display-panel</div>
      <div data-testid="mock-floating-layout">{props.floatingLayoutPreset}</div>
      <div data-testid="mock-floating-width">{props.floatingWidth}</div>
      <div data-testid="mock-floating-height">{props.floatingHeight}</div>
      <div data-testid="mock-floating-target-visible">
        {props.floatingShowTargetName ? 'visible' : 'hidden'}
      </div>
      <button type="button" onClick={() => props.onFloatingLayoutPresetChange('bar')}>
        mock-set-floating-bar
      </button>
      <button type="button" onClick={() => props.onFloatingShowTargetNameChange(false)}>
        mock-hide-floating-target
      </button>
      <button type="button" onClick={() => props.onFloatingWidthChange(300)}>
        mock-set-floating-width
      </button>
      <button
        type="button"
        onClick={() => {
          props.onFloatingWidthChange(420);
          props.onFloatingWidthChange(260);
        }}
      >
        mock-set-floating-width-down
      </button>
      <button type="button" onClick={() => props.onFloatingHeightChange(160)}>
        mock-set-floating-height
      </button>
    </div>
  ),
}));

vi.mock('./focus-timer/FocusTimerAudioPanel', () => ({
  default: () => <div>focus-audio-panel</div>,
}));

vi.mock('./focus-timer/FocusTimerBackgroundPanel', () => ({
  default: () => <div>focus-background-panel</div>,
}));

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as {
    ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void };
  }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('FocusTimer settings buttons', () => {
  beforeEach(() => {
    localStorage.clear();

    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => void 0);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => void 0);

    const db = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      settings: {
        focus: {
          defaultDuration: 25,
          allowManualEntry: true,
          sounds: { enabled: true, volume: 50 },
        },
      },
    };

    (window as typeof window & { electronAPI?: unknown }).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: unknown) => {
        (db as Record<string, unknown>)[key] = value;
        return db;
      }),
      focusFloatingGetDisplaySettings: vi.fn(async () => ({
        layoutPreset: 'compact',
        showTargetName: true,
        width: 220,
        height: 96,
      })),
      focusFloatingUpdateDisplaySettings: vi.fn(async (patch) => ({
        layoutPreset: patch.layoutPreset ?? 'compact',
        showTargetName: patch.showTargetName ?? true,
        width: patch.width ?? 220,
        height: patch.height ?? 96,
      })),
      focusFloatingSubscribeDisplaySettings: vi.fn(() => () => undefined),
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('opens one anchored settings panel at a time and closes it by toggle, Escape, or outside click', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTitle('显示设置'));
    expect(await screen.findByText('focus-display-panel')).toBeInTheDocument();
    expect(screen.getByTestId('focus-settings-popover')).toHaveAttribute('data-active-panel', 'display');

    fireEvent.click(screen.getByTitle('背景音设置'));
    expect(await screen.findByText('focus-audio-panel')).toBeInTheDocument();
    expect(screen.queryByText('focus-display-panel')).not.toBeInTheDocument();
    expect(screen.getByTestId('focus-settings-popover')).toHaveAttribute('data-active-panel', 'audio');
    expect(screen.getByTestId('focus-settings-popover')).toHaveAttribute('data-state', 'open');

    fireEvent.click(screen.getByTitle('背景音设置'));
    expect(screen.getByTestId('focus-settings-popover')).toHaveAttribute('data-state', 'closing');
    await waitFor(() => {
      expect(screen.queryByText('focus-audio-panel')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByTitle('背景图设置'));
    expect(await screen.findByText('focus-background-panel')).toBeInTheDocument();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.getByTestId('focus-settings-popover')).toHaveAttribute('data-state', 'closing');
    await waitFor(() => {
      expect(screen.queryByText('focus-background-panel')).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByTitle('背景图设置'));
    expect(await screen.findByText('focus-background-panel')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    expect(screen.getByTestId('focus-settings-popover')).toHaveAttribute('data-state', 'closing');
    await waitFor(() => {
      expect(screen.queryByText('focus-background-panel')).not.toBeInTheDocument();
    });
  });

  it('keeps the settings panel open when interacting with AntD portal dropdowns inside it', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTitle('背景图设置'));
    expect(await screen.findByText('focus-background-panel')).toBeInTheDocument();

    const selectDropdown = document.createElement('div');
    selectDropdown.className = 'ant-select-dropdown';
    document.body.appendChild(selectDropdown);

    try {
      fireEvent.pointerDown(selectDropdown);

      expect(screen.getByTestId('focus-settings-popover')).toHaveAttribute('data-state', 'open');
      expect(screen.getByText('focus-background-panel')).toBeInTheDocument();
    } finally {
      selectDropdown.remove();
    }
  });

  it('wires display panel floating window controls to device-local floating settings IPC', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTitle('显示设置'));

    expect(await screen.findByText('focus-display-panel')).toBeInTheDocument();
    await waitFor(() => {
      expect(screen.getByTestId('mock-floating-layout')).toHaveTextContent('compact');
      expect(screen.getByTestId('mock-floating-width')).toHaveTextContent('220');
      expect(screen.getByTestId('mock-floating-height')).toHaveTextContent('96');
    });

    fireEvent.click(screen.getByText('mock-set-floating-bar'));
    await waitFor(() => {
      expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
        layoutPreset: 'bar',
        width: 320,
        height: 72,
      });
    });

    fireEvent.click(screen.getByText('mock-hide-floating-target'));
    await waitFor(() => {
      expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
        showTargetName: false,
      });
    });

    fireEvent.click(screen.getByText('mock-set-floating-width'));
    await waitFor(() => {
      expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
        width: 300,
      });
    });

    fireEvent.click(screen.getByText('mock-set-floating-height'));
    await waitFor(() => {
      expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenCalledWith({
        height: 160,
      });
    });

    fireEvent.click(screen.getByText('mock-set-floating-width-down'));
    await waitFor(() => {
      expect(window.electronAPI?.focusFloatingUpdateDisplaySettings).toHaveBeenLastCalledWith({
        width: 260,
      });
    });
  });
});

import React from 'react';
import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FocusTimer from './FocusTimer';

const { updateDeviceSettingsMock } = vi.hoisted(() => ({
  updateDeviceSettingsMock: vi.fn(async () => ({
    settings: {
      focus: { sounds: { volume: 35 } },
    },
  })),
}));

vi.mock('../commands/settings', () => ({
  updateDeviceSettings: updateDeviceSettingsMock,
}));

vi.mock('antd', async (importOriginal) => {
  const actual = await importOriginal<typeof import('antd')>();
  return {
    ...actual,
    Popover: ({
      children,
      content,
      onOpenChange,
    }: {
      children: React.ReactNode;
      content: React.ReactNode;
      onOpenChange?: (open: boolean) => void;
    }) => {
      React.useEffect(() => {
        onOpenChange?.(true);
      }, [onOpenChange]);

      return (
        <div>
          {children}
          {content}
        </div>
      );
    },
    Slider: ({
      value,
      onChange,
      onChangeComplete,
      onAfterChange,
      ...props
    }: {
      value: number;
      onChange?: (value: number) => void;
      onChangeComplete?: (value: number) => void;
      onAfterChange?: (value: number) => void;
      [key: string]: unknown;
    }) => (
      <input
        {...props}
        type="range"
        role="slider"
        value={value}
        onChange={(event) => onChange?.(Number((event.target as HTMLInputElement).value))}
        onMouseUp={(event) => (onChangeComplete ?? onAfterChange)?.(Number((event.target as HTMLInputElement).value))}
      />
    ),
  };
});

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

vi.mock('../components/media/LocalMediaThumbnail', () => ({
  default: () => null,
}));

vi.mock('../components/MarkdownEditor', () => ({
  default: () => null,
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

if (!(globalThis as any).ResizeObserver) {
  (globalThis as any).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

const openAudioSettings = async () => {
  fireEvent.click(await screen.findByTitle('背景音设置'));
  await waitFor(() => {
    expect(screen.getByTestId('focus-settings-popover')).toHaveAttribute('data-active-panel', 'audio');
  }, { timeout: 15000 });
  return screen.findByTestId('focus-volume-slider', undefined, { timeout: 15000 });
};

describe('FocusTimer volume settings persistence', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => void 0);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => void 0);

    const db: any = {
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
        notifications: {
          dailySummary: { enabled: true, time: '21:00' },
          focusReminder: { enabled: true, interval: 120 },
        },
        interface: {
          showSplashScreen: false,
          buttonSfxEnabled: true,
          closeAction: 'ask',
        },
      },
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => db),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        db[key] = value;
        return db;
      }),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('persists volume changes through settings command on release without committing mid-drag', async () => {
    updateDeviceSettingsMock.mockClear();
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    const slider = await openAudioSettings();
    fireEvent.change(slider, { target: { value: '35' } });
    expect(updateDeviceSettingsMock).not.toHaveBeenCalled();

    fireEvent.mouseUp(slider, { target: { value: '35' } });

    await waitFor(() => {
      expect(updateDeviceSettingsMock).toHaveBeenCalledWith({
        focus: {
          sounds: {
            volume: 35,
          },
        },
      });
    });
  });

  it('prefers device settings volume over legacy local focusSettings cache', async () => {
    localStorage.setItem(
      'focusSettings',
      JSON.stringify({
        volume: 90,
        audioMode: 'single',
      }),
    );

    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    const slider = await openAudioSettings();
    expect(slider).toHaveValue('50');
  });

  it('does not keep volume in the legacy focusSettings local cache anymore', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    await openAudioSettings();

    const cachedFocusSettings = JSON.parse(localStorage.getItem('focusSettings') ?? '{}') as Record<string, unknown>;
    expect(cachedFocusSettings).not.toHaveProperty('volume');
  });
});

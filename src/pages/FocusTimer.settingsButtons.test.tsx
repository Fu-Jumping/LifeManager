import React from 'react';
import { App as AntdApp } from 'antd';
import { fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import FocusTimer from './FocusTimer';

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
      const [open, setOpen] = React.useState(false);

      return (
        <div>
          <div
            onClick={() => {
              const next = !open;
              setOpen(next);
              onOpenChange?.(next);
            }}
          >
            {children}
          </div>
          {open ? content : null}
        </div>
      );
    },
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
  default: () => <div>focus-display-panel</div>,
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
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('opens the display, audio, and background settings panels when their buttons are clicked', async () => {
    render(
      <AntdApp>
        <FocusTimer />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByTitle('显示设置'));
    expect(await screen.findByText('focus-display-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('背景音设置'));
    expect(await screen.findByText('focus-audio-panel')).toBeInTheDocument();

    fireEvent.click(screen.getByTitle('背景图设置'));
    expect(await screen.findByText('focus-background-panel')).toBeInTheDocument();
  });
});

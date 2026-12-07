import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

vi.mock('../components/FocusQuote', () => ({
  default: () => null,
}));

vi.mock('../components/media/LocalMediaThumbnail', () => ({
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

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as { ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void } }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('FocusTimer lazy modal loading', () => {
  beforeEach(() => {
    localStorage.clear();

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
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders without importing low-frequency focus dialogs before they are requested', async () => {
    vi.doMock('../components/MarkdownEditor', () => {
      throw new Error(
        'MarkdownEditor should not be imported during initial render',
      );
    });
    vi.doMock('../components/SupplementaryFocusModal', () => {
      throw new Error(
        'SupplementaryFocusModal should not be imported during initial render',
      );
    });
    vi.doMock('../components/TaskEditModal', () => {
      throw new Error(
        'TaskEditModal should not be imported during initial render',
      );
    });
    vi.doMock('../components/TaskInfoModal', () => {
      throw new Error(
        'TaskInfoModal should not be imported during initial render',
      );
    });
    vi.doMock('../components/ProgressTaskInfoModal', () => {
      throw new Error(
        'ProgressTaskInfoModal should not be imported during initial render',
      );
    });

    const { default: FocusTimer } = await import('./FocusTimer');

    render(<FocusTimer />);

    expect(await screen.findByTestId('focus-dock-bar')).toBeInTheDocument();
  });
});

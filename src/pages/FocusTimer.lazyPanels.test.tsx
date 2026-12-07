import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

vi.mock('../components/FocusQuote', () => ({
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
  (globalThis as { ResizeObserver: new () => { observe: () => void; unobserve: () => void; disconnect: () => void } }).ResizeObserver =
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    };
}

describe('FocusTimer lazy settings panels', () => {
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
    vi.resetModules();
    vi.clearAllMocks();
    document.body.innerHTML = '';
  });

  it('renders the main timer shell without importing low-frequency settings panels', async () => {
    vi.doMock('antd', async () => {
      const actual = await vi.importActual<typeof import('antd')>('antd');

      return {
        ...actual,
        get Slider() {
          throw new Error('Slider should not be imported during FocusTimer bootstrap');
        },
        get Switch() {
          throw new Error('Switch should not be imported during FocusTimer bootstrap');
        },
      };
    });

    vi.doMock('../components/media/LocalMediaThumbnail', () => {
      throw new Error('LocalMediaThumbnail should not be imported during FocusTimer bootstrap');
    });

    const { default: FocusTimer } = await import('./FocusTimer');

    render(<FocusTimer />);

    expect(await screen.findByTestId('focus-dock-bar')).toBeInTheDocument();
  });
});

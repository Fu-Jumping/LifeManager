import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';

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

vi.mock('./focus-timer/FocusTimerBackgroundPanel', () => ({
  default: ({
    backgrounds,
    onImportFiles,
    onImportFolder,
    onClearBackground,
    onSelectBackground,
    makeThumbUrl,
  }: any) => (
    <div>
      <button type="button" onClick={onImportFiles}>
        导入文件
      </button>
      <button type="button" onClick={onImportFolder}>
        导入文件夹
      </button>
      <button type="button" onClick={onClearBackground}>
        清除背景
      </button>
      {backgrounds.map((background: any) => (
        <img
          key={background.id}
          alt={background.name}
          title={background.name}
          src={makeThumbUrl(background.path, 128)}
          onClick={() => onSelectBackground(background.id)}
        />
      ))}
    </div>
  ),
}));

vi.mock('./focus-timer/FocusTimerAudioPanel', () => ({
  default: ({
    noises,
    onImportFiles,
    onImportFolder,
    onSelectNoise,
  }: any) => (
    <div>
      <button type="button" onClick={onImportFiles}>
        导入文件
      </button>
      <button type="button" onClick={onImportFolder}>
        导入文件夹
      </button>
      {noises.map((noise: any) => (
        <button key={noise.id} type="button" onClick={() => onSelectNoise(noise.id)}>
          {noise.name}
        </button>
      ))}
    </div>
  ),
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

const renderFocusTimer = () => render(
  <AntdApp>
    <FocusTimer />
  </AntdApp>,
);

const PANEL_TIMEOUT_MS = 15000;
const DEFAULT_BG_ID = 'default-focus-background';

describe('FocusTimer local media compatibility', () => {
  beforeEach(() => {
    localStorage.clear();

    vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(async () => void 0);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => void 0);

    (window as any).__test_db__ = {
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      settings: {},
    };

    (window as any).electronAPI = {
      dbRead: vi.fn(async () => (window as any).__test_db__),
      dbUpdate: vi.fn(async (key: string, value: any) => {
        (window as any).__test_db__[key] = value;
        return (window as any).__test_db__;
      }),
      authorizeMediaPaths: vi.fn(async () => []),
      selectMedia: vi.fn(async () => ({
        canceled: true,
        filePaths: [],
        baseDir: null,
      })),
    };
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('authorizes legacy stored custom background and noise paths before reuse', async () => {
    localStorage.setItem(
      'customBackgrounds',
      JSON.stringify([
        { id: 'bg-legacy', name: 'Legacy BG', path: 'file:///D:/Focus/bg.png', isCustom: true },
      ]),
    );
    localStorage.setItem(
      'customNoises',
      JSON.stringify([
        { id: 'noise-legacy', name: 'Legacy Noise', path: 'lifemanager-file:///E:/Audio/rain.mp3', isCustom: true },
      ]),
    );
    localStorage.setItem(
      'focusSettings',
      JSON.stringify({
        lastBgId: 'bg-legacy',
        lastAudioId: 'noise-legacy',
      }),
    );

    renderFocusTimer();

    await waitFor(() => {
      expect((window as any).electronAPI.authorizeMediaPaths).toHaveBeenCalledWith([
        'D:/Focus/bg.png',
        'E:/Audio/rain.mp3',
      ]);
    });
  });

  it('uses the bundled default background on first launch before any custom upload', async () => {
    const { container } = renderFocusTimer();

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /picture/i }));
    });

    const thumbnail = await screen.findByRole('img', { name: '默认背景' }, { timeout: PANEL_TIMEOUT_MS });
    expect(thumbnail).toHaveAttribute('src', expect.stringContaining('Defaultpicture.jpg'));

    await waitFor(() => {
      const backgroundLayers = Array.from(container.querySelectorAll('div')).filter((element) =>
        (element as HTMLDivElement).style.backgroundImage.includes('Defaultpicture.jpg'),
      );
      expect(backgroundLayers.length).toBeGreaterThan(0);
    });

    const cachedFocusSettings = JSON.parse(localStorage.getItem('focusSettings') ?? '{}') as Record<string, unknown>;
    expect(cachedFocusSettings.lastBgId).toBe(DEFAULT_BG_ID);
  });

  it('keeps a manually cleared background empty instead of restoring the bundled default', async () => {
    localStorage.setItem(
      'focusSettings',
      JSON.stringify({
        lastBgId: null,
        backgroundCleared: true,
      }),
    );

    const { container } = renderFocusTimer();

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /picture/i }));
    });

    const thumbnail = await screen.findByRole('img', { name: '默认背景' }, { timeout: PANEL_TIMEOUT_MS });
    expect(thumbnail).toHaveAttribute('src', expect.stringContaining('Defaultpicture.jpg'));

    await waitFor(() => {
      const backgroundLayers = Array.from(container.querySelectorAll('div')).filter((element) =>
        (element as HTMLDivElement).style.backgroundImage.includes('Defaultpicture.jpg'),
      );
      expect(backgroundLayers).toHaveLength(0);
    });

    const cachedFocusSettings = JSON.parse(localStorage.getItem('focusSettings') ?? '{}') as Record<string, unknown>;
    expect(cachedFocusSettings.lastBgId).toBeNull();
  });

  it('migrates legacy null background selection to the bundled default when the old cache has no explicit cleared flag', async () => {
    localStorage.setItem(
      'focusSettings',
      JSON.stringify({
        lastBgId: null,
      }),
    );

    const { container } = renderFocusTimer();

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /picture/i }));
    });

    const thumbnail = await screen.findByRole('img', { name: '默认背景' }, { timeout: PANEL_TIMEOUT_MS });
    expect(thumbnail).toHaveAttribute('src', expect.stringContaining('Defaultpicture.jpg'));

    await waitFor(() => {
      const backgroundLayers = Array.from(container.querySelectorAll('div')).filter((element) =>
        (element as HTMLDivElement).style.backgroundImage.includes('Defaultpicture.jpg'),
      );
      expect(backgroundLayers.length).toBeGreaterThan(0);
    });

    const cachedFocusSettings = JSON.parse(localStorage.getItem('focusSettings') ?? '{}') as Record<string, unknown>;
    expect(cachedFocusSettings.lastBgId).toBe(DEFAULT_BG_ID);
  });

  it('imports a new background, shows its thumbnail, and applies the canonical full background url when selected', async () => {
    const selectMedia = (window as any).electronAPI.selectMedia as ReturnType<typeof vi.fn>;
    selectMedia.mockResolvedValueOnce({
      canceled: false,
      filePaths: ['D:\\Focus\\bg.png'],
      baseDir: null,
    });

    const { container } = renderFocusTimer();

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /picture/i }));
    });

    fireEvent.click(await screen.findByRole('button', { name: '导入文件' }, { timeout: PANEL_TIMEOUT_MS }));

    await waitFor(() => {
      expect(selectMedia).toHaveBeenCalledWith(expect.objectContaining({ kind: 'background', mode: 'files' }));
    });

    const thumbnail = await screen.findByRole('img', { name: 'bg.png' }, { timeout: PANEL_TIMEOUT_MS });
    expect(thumbnail).toHaveAttribute('src', 'lifemanager-file://D/Focus/bg.png?thumb=1&size=128');

    act(() => {
      fireEvent.click(screen.getByTitle('bg.png'));
    });

    await waitFor(() => {
      const backgroundLayers = Array.from(container.querySelectorAll('div')).filter((element) =>
        (element as HTMLDivElement).style.backgroundImage.includes('lifemanager-file://D/Focus/bg.png'),
      );
      expect(backgroundLayers.length).toBeGreaterThan(0);
    });
  });

  it('shows a readable duplicate reason when re-importing an existing custom background', async () => {
    localStorage.setItem(
      'customBackgrounds',
      JSON.stringify([
        { id: 'bg-existing', name: 'bg.png', path: 'file:///D:/Focus/bg.png', isCustom: true },
      ]),
    );

    const selectMedia = (window as any).electronAPI.selectMedia as ReturnType<typeof vi.fn>;
    selectMedia.mockResolvedValueOnce({
      canceled: false,
      filePaths: ['D:\\Focus\\bg.png'],
      baseDir: null,
    });

    renderFocusTimer();

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /picture/i }));
    });

    await screen.findByRole('img', { name: 'bg.png' }, { timeout: PANEL_TIMEOUT_MS });

    fireEvent.click(await screen.findByRole('button', { name: '导入文件' }, { timeout: PANEL_TIMEOUT_MS }));

    await waitFor(() => {
      expect(selectMedia).toHaveBeenCalledWith(expect.objectContaining({ kind: 'background', mode: 'files' }));
    });

    expect(await screen.findByText('已在素材库中', {}, { timeout: PANEL_TIMEOUT_MS })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem('customBackgrounds') ?? '[]')).toHaveLength(1);
  });

  it('imports a new background audio item and feeds the canonical url into the audio playback element', async () => {
    const selectMedia = (window as any).electronAPI.selectMedia as ReturnType<typeof vi.fn>;
    selectMedia.mockResolvedValueOnce({
      canceled: false,
      filePaths: ['E:\\Audio\\rain.mp3'],
      baseDir: null,
    });

    const { container } = renderFocusTimer();

    act(() => {
      fireEvent.click(screen.getByRole('button', { name: /sound/i }));
    });

    fireEvent.click(await screen.findByRole('button', { name: '导入文件' }, { timeout: PANEL_TIMEOUT_MS }));

    await waitFor(() => {
      expect(selectMedia).toHaveBeenCalledWith(expect.objectContaining({ kind: 'audio', mode: 'files' }));
    });

    act(() => {
      fireEvent.click(screen.getByText('rain.mp3'));
    });

    await waitFor(() => {
      expect(HTMLMediaElement.prototype.play).toHaveBeenCalled();
    });

    const audio = container.querySelector('audio') as HTMLAudioElement | null;
    expect(audio).toBeTruthy();
    expect(audio?.src).toContain('lifemanager-file://E/Audio/rain.mp3');
  });

  it('disables native looping when audio mode is sequence so track advancement can work', async () => {
    localStorage.setItem(
      'focusSettings',
      JSON.stringify({
        audioMode: 'sequence',
      }),
    );

    const { container } = renderFocusTimer();

    await waitFor(() => {
      const audio = container.querySelector('audio') as HTMLAudioElement | null;
      expect(audio).toBeTruthy();
      expect(audio?.loop).toBe(false);
    });
  });
});

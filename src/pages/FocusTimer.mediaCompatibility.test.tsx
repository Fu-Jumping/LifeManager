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
const HOURGLASS_BG_ID = 'default-focus-hourglass-background';
const LEGACY_DEFAULT_BG_ID = 'default-focus-background';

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

  const openBackgroundPanel = () => {
    fireEvent.click(screen.getByTitle('背景图设置'));
  };

  const openAudioPanel = () => {
    fireEvent.click(screen.getByTitle('背景音设置'));
  };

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

  it('defaults to paper while keeping bundled background presets available for selection', async () => {
    const { container } = renderFocusTimer();

    act(() => {
      openBackgroundPanel();
    });

    const hourglassThumbnail = await screen.findByRole('img', { name: '纸面光影' }, { timeout: PANEL_TIMEOUT_MS });
    expect(hourglassThumbnail).toHaveAttribute('src', expect.stringContaining('focus-paper-background.webp'));
    expect(screen.queryByRole('img', { name: '植物温室' })).not.toBeInTheDocument();

    await waitFor(() => {
      const focusMainCard = container.querySelector('[data-testid="focus-canvas"]') as HTMLElement | null;
      expect(focusMainCard?.style.backgroundImage).toBe('');
      expect(focusMainCard).toHaveAttribute('data-focus-background-asset', 'none');
    });

    const cachedFocusSettings = JSON.parse(localStorage.getItem('focusSettings') ?? '{}') as Record<string, unknown>;
    expect(cachedFocusSettings.lastBgId).toBeNull();
    expect(cachedFocusSettings.backgroundCleared).toBe(true);
  });

  it('clearing background returns to paper without removing either bundled preset', async () => {
    const { container } = renderFocusTimer();

    act(() => {
      openBackgroundPanel();
    });

    const hourglassThumbnail = await screen.findByRole('img', { name: '纸面光影' }, { timeout: PANEL_TIMEOUT_MS });

    act(() => {
      fireEvent.click(hourglassThumbnail);
    });

    await waitFor(() => {
      const focusMainCard = container.querySelector('[data-testid="focus-canvas"]') as HTMLElement | null;
      expect(focusMainCard?.style.backgroundImage).toContain('focus-paper-background.webp');
    });

    fireEvent.click(await screen.findByRole('button', { name: '清除背景' }, { timeout: PANEL_TIMEOUT_MS }));

    await waitFor(() => {
      const focusMainCard = container.querySelector('[data-testid="focus-canvas"]') as HTMLElement | null;
      expect(focusMainCard?.style.backgroundImage).toBe('');
      expect(focusMainCard).toHaveAttribute('data-focus-background-asset', 'none');
      expect(screen.queryByRole('img', { name: '植物温室' })).not.toBeInTheDocument();
      expect(screen.getByRole('img', { name: '纸面光影' })).toBeInTheDocument();
    });

    const cachedFocusSettings = JSON.parse(localStorage.getItem('focusSettings') ?? '{}') as Record<string, unknown>;
    expect(cachedFocusSettings.lastBgId).toBeNull();
    expect(cachedFocusSettings.backgroundCleared).toBe(true);
  });

  it('migrates a cleared or empty background cache to the paper default', async () => {
    localStorage.setItem(
      'focusSettings',
      JSON.stringify({
        lastBgId: null,
        backgroundCleared: true,
      }),
    );

    const { container } = renderFocusTimer();

    act(() => {
      openBackgroundPanel();
    });

    await waitFor(() => {
      const focusMainCard = container.querySelector('[data-testid="focus-canvas"]') as HTMLElement | null;
      expect(focusMainCard?.style.backgroundImage).toBe('');
      expect(focusMainCard).toHaveAttribute('data-focus-background-asset', 'none');
    });

    fireEvent.click(screen.getByTitle('进入全屏专注'));

    await waitFor(() => {
      const fullscreenScene = screen.getByTestId('focus-fullscreen-scene') as HTMLElement;
      expect(fullscreenScene.style.backgroundImage).toBe('');
    });

    const cachedFocusSettings = JSON.parse(localStorage.getItem('focusSettings') ?? '{}') as Record<string, unknown>;
    expect(cachedFocusSettings.lastBgId).toBeNull();
    expect(cachedFocusSettings.backgroundCleared).toBe(true);
  });

  it('migrates the legacy bundled default selection to the paper default', async () => {
    localStorage.setItem(
      'focusSettings',
      JSON.stringify({
        lastBgId: LEGACY_DEFAULT_BG_ID,
      }),
    );

    const { container } = renderFocusTimer();

    act(() => {
      openBackgroundPanel();
    });

    await screen.findByRole('img', { name: '纸面光影' }, { timeout: PANEL_TIMEOUT_MS });

    await waitFor(() => {
      const focusMainCard = container.querySelector('[data-testid="focus-canvas"]') as HTMLElement | null;
      expect(focusMainCard?.style.backgroundImage).toBe('');
      expect(focusMainCard).toHaveAttribute('data-focus-background-asset', 'none');
    });

    const cachedFocusSettings = JSON.parse(localStorage.getItem('focusSettings') ?? '{}') as Record<string, unknown>;
    expect(cachedFocusSettings.lastBgId).toBeNull();
  });

  it('uses the same actively selected custom background in ordinary mode and fullscreen', async () => {
    localStorage.setItem(
      'customBackgrounds',
      JSON.stringify([
        { id: 'qa-custom-bg', name: '自定义背景', path: 'file:///D:/Focus/bg.png', isCustom: true },
      ]),
    );

    const { container } = renderFocusTimer();

    act(() => {
      openBackgroundPanel();
    });
    const customThumbnail = await screen.findByRole('img', { name: '自定义背景' }, { timeout: PANEL_TIMEOUT_MS });
    act(() => {
      fireEvent.click(customThumbnail);
    });

    await waitFor(() => {
      const focusMainCard = container.querySelector('[data-testid="focus-canvas"]') as HTMLElement | null;
      expect(focusMainCard?.style.backgroundImage).toContain('bg.png');
    });

    fireEvent.click(await screen.findByTitle('进入全屏专注'));

    await waitFor(() => {
      const fullscreenScene = screen.getByTestId('focus-fullscreen-scene') as HTMLElement;
      expect(fullscreenScene.style.backgroundImage).toContain('bg.png');
    });
  });

  it('applies the bundled paper preset to both ordinary and fullscreen atmosphere windows when selected', async () => {
    const { container } = renderFocusTimer();

    act(() => {
      openBackgroundPanel();
    });

    const hourglassThumbnail = await screen.findByRole('img', { name: '纸面光影' }, { timeout: PANEL_TIMEOUT_MS });

    act(() => {
      fireEvent.click(hourglassThumbnail);
    });

    await waitFor(() => {
      const focusMainCard = container.querySelector('[data-testid="focus-canvas"]') as HTMLElement | null;
      expect(focusMainCard?.style.backgroundImage).toContain('focus-paper-background.webp');
      expect(focusMainCard).toHaveAttribute('data-focus-background-asset', 'focus-paper-background.webp');
    });

    fireEvent.click(screen.getByTitle('进入全屏专注'));

    await waitFor(() => {
      const fullscreenScene = screen.getByTestId('focus-fullscreen-scene') as HTMLElement;
      expect(fullscreenScene.style.backgroundImage).toContain('focus-paper-background.webp');
    });

    const cachedFocusSettings = JSON.parse(localStorage.getItem('focusSettings') ?? '{}') as Record<string, unknown>;
    expect(cachedFocusSettings.lastBgId).toBe(HOURGLASS_BG_ID);
  });

  it('migrates legacy null background selection to the paper default when the old cache has no explicit cleared flag', async () => {
    localStorage.setItem(
      'focusSettings',
      JSON.stringify({
        lastBgId: null,
      }),
    );

    const { container } = renderFocusTimer();

    act(() => {
      openBackgroundPanel();
    });

    const thumbnail = await screen.findByRole('img', { name: '纸面光影' }, { timeout: PANEL_TIMEOUT_MS });
    expect(thumbnail).toHaveAttribute('src', expect.stringContaining('focus-paper-background.webp'));

    await waitFor(() => {
      const focusMainCard = container.querySelector('[data-testid="focus-canvas"]') as HTMLElement | null;
      expect(focusMainCard?.style.backgroundImage).toBe('');
      expect(focusMainCard).toHaveAttribute('data-focus-background-asset', 'none');
    });

    const cachedFocusSettings = JSON.parse(localStorage.getItem('focusSettings') ?? '{}') as Record<string, unknown>;
    expect(cachedFocusSettings.lastBgId).toBeNull();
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
      openBackgroundPanel();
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
      const focusMainCard = container.querySelector('[data-testid="focus-canvas"]') as HTMLElement | null;
      expect(focusMainCard?.style.backgroundImage).toContain('lifemanager-file://D/Focus/bg.png');
    });
  });

  it('skips duplicate custom background imports without adding a second item', async () => {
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
      openBackgroundPanel();
    });

    await screen.findByRole('img', { name: 'bg.png' }, { timeout: PANEL_TIMEOUT_MS });

    fireEvent.click(await screen.findByRole('button', { name: '导入文件' }, { timeout: PANEL_TIMEOUT_MS }));

    await waitFor(() => {
      expect(selectMedia).toHaveBeenCalledWith(expect.objectContaining({ kind: 'background', mode: 'files' }));
    });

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
      openAudioPanel();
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

  it('CALFOC-11: falls back to paper mode, clears dark scrim and dock label, and emits toast once when custom background fails to load', async () => {
    const OriginalImage = globalThis.Image;
    const probedUrls: string[] = [];

    class FailingProbeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      get src() {
        return this._src;
      }
      set src(value: string) {
        this._src = value;
        probedUrls.push(value);
        queueMicrotask(() => {
          if (value.includes('missing.png')) {
            this.onerror?.();
          } else {
            this.onload?.();
          }
        });
      }
    }

    (globalThis as unknown as { Image: typeof Image }).Image = FailingProbeImage as unknown as typeof Image;

    try {
      localStorage.setItem(
        'customBackgrounds',
        JSON.stringify([
          { id: 'bg-missing', name: 'missing.png', path: 'file:///D:/Focus/missing.png', isCustom: true },
        ]),
      );
      localStorage.setItem(
        'focusSettings',
        JSON.stringify({
          lastBgId: 'bg-missing',
        }),
      );

      const { container } = renderFocusTimer();

      await waitFor(() => {
        expect(probedUrls.some((url) => url.includes('missing.png'))).toBe(true);
      });

      await waitFor(() => {
        const focusCanvas = container.querySelector('[data-testid="focus-canvas"]') as HTMLElement | null;
        expect(focusCanvas).toBeTruthy();
        expect(focusCanvas).not.toHaveClass('has-photo-bg');
        expect(focusCanvas).not.toHaveClass('is-dark-surface');
        expect(focusCanvas?.style.backgroundImage).toBe('');
        expect(focusCanvas).toHaveAttribute('data-focus-background-asset', 'none');
        expect(focusCanvas).toHaveAttribute('data-focus-background-source', '');
        expect(container.querySelector('#focus-dock-bg-text')?.textContent).toBe('纸面');
      });

      const toastNodes = await screen.findAllByText('背景图片加载失败，已回退到默认纸面');
      expect(toastNodes).toHaveLength(1);

      fireEvent.click(screen.getByTitle('进入全屏专注'));

      await waitFor(() => {
        const fullscreenScene = screen.getByTestId('focus-fullscreen-scene') as HTMLElement;
        expect(fullscreenScene).not.toHaveClass('has-photo-bg');
        expect(fullscreenScene).not.toHaveClass('is-dark-surface');
        expect(fullscreenScene.style.backgroundImage).toBe('');
        expect(fullscreenScene.querySelector('#focus-dock-bg-text')?.textContent).toBe('纸面');
      });
    } finally {
      (globalThis as unknown as { Image: typeof Image }).Image = OriginalImage;
    }
  });

  it('CALFOC-11: skips known broken custom backgrounds during random_timer rotation without repeating error toasts', async () => {
    const OriginalImage = globalThis.Image;
    const probedUrls: string[] = [];

    class SelectiveProbeImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      private _src = '';
      get src() {
        return this._src;
      }
      set src(value: string) {
        this._src = value;
        probedUrls.push(value);
        queueMicrotask(() => {
          if (value.includes('broken.png')) {
            this.onerror?.();
          } else {
            this.onload?.();
          }
        });
      }
    }

    (globalThis as unknown as { Image: typeof Image }).Image = SelectiveProbeImage as unknown as typeof Image;
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0.99);

    try {
      localStorage.setItem(
        'customBackgrounds',
        JSON.stringify([
          { id: 'bg-valid', name: 'valid.png', path: 'file:///D:/Focus/valid.png', isCustom: true },
          { id: 'bg-broken', name: 'broken.png', path: 'file:///D:/Focus/broken.png', isCustom: true },
        ]),
      );
      localStorage.setItem(
        'focusSettings',
        JSON.stringify({
          bgMode: 'random_timer',
          bgTimerInterval: 0.5,
          lastBgId: 'bg-broken',
        }),
      );

      const { container } = renderFocusTimer();

      await waitFor(() => {
        const focusCanvas = container.querySelector('[data-testid="focus-canvas"]') as HTMLElement | null;
        expect(focusCanvas).toBeTruthy();
        expect(probedUrls.some((url) => url.includes('broken.png'))).toBe(true);
        expect(focusCanvas).not.toHaveClass('has-photo-bg');
      });

      const brokenProbeCountAfterInitialFailure = probedUrls.filter((url) => url.includes('broken.png')).length;
      expect(brokenProbeCountAfterInitialFailure).toBe(1);

      // Advance across 4 rotation ticks; broken.png (last item, which Math.random=0.99 would pick) must be skipped
      for (let tick = 0; tick < 4; tick += 1) {
        act(() => {
          vi.advanceTimersByTime(30_000);
        });
        await waitFor(() => {
          const focusCanvas = container.querySelector('[data-testid="focus-canvas"]') as HTMLElement | null;
          expect(focusCanvas?.style.backgroundImage).not.toContain('broken.png');
          expect(focusCanvas).toHaveClass('has-photo-bg');
          expect(focusCanvas).toHaveClass('is-dark-surface');
        });
      }

      expect(probedUrls.filter((url) => url.includes('broken.png'))).toHaveLength(1);
      expect(screen.getAllByText('背景图片加载失败，已回退到默认纸面')).toHaveLength(1);
    } finally {
      randomSpy.mockRestore();
      vi.useRealTimers();
      (globalThis as unknown as { Image: typeof Image }).Image = OriginalImage;
    }
  });
});

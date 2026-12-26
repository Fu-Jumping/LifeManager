import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const fs = process.getBuiltinModule('fs')!;
const path = process.getBuiltinModule('path')!;

const appMocks = vi.hoisted(() => ({
  scheduleStartupPreload: vi.fn(
    (_loader: () => Promise<unknown>, _options?: { delayMs?: number; concurrency?: number }) => () => undefined,
  ),
  readSettingsSnapshot: vi.fn(),
  subscribeFocusCompletionReminder: vi.fn(() => () => undefined),
  taskManagerLoaded: vi.fn(),
}));

vi.mock('./startup/startupPreload', () => ({
  scheduleStartupPreload: appMocks.scheduleStartupPreload,
}));

vi.mock('./services/settingsSnapshot', () => ({
  readSettingsSnapshot: appMocks.readSettingsSnapshot,
  invalidateSettingsSnapshot: vi.fn(),
}));

vi.mock('./services/focusCompletionReminder', () => ({
  subscribeFocusCompletionReminder: appMocks.subscribeFocusCompletionReminder,
}));

vi.mock('./pages/DailySummary', () => ({
  default: () => React.createElement('div', { 'data-testid': 'mock-daily-summary' }, 'DailySummary'),
}));

vi.mock('./pages/TaskManager', () => {
  appMocks.taskManagerLoaded();
  return {
    default: () => React.createElement('div', { 'data-testid': 'mock-task-manager' }, 'TaskManager'),
  };
});

vi.mock('./components/SplashScreen', () => ({
  default: ({ onFinish }: { onFinish: () => void }) =>
    React.createElement(
      'div',
      { 'data-testid': 'mock-splash-screen' },
      React.createElement(
        'button',
        { type: 'button', 'data-testid': 'mock-splash-finish', onClick: onFinish },
        'finish',
      ),
    ),
}));

import App from './App';

describe('Batch 2F AUD-124, AUD-125 (App/Sidebar) & AUD-129: startup bundle split, deferred preload & asset optimization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    appMocks.readSettingsSnapshot.mockResolvedValue({
      general: { username: '测试用户', theme: 'emerald' },
      interface: { showSplashScreen: true, buttonSfxEnabled: true, closeAction: 'tray' },
      focus: { sounds: { enabled: true, volume: 50 } },
      schedule: { dayStartHour: 0, startOfWeek: 1 },
      ai: { providerPreset: 'openai', enableStreaming: true, allowWellnessWrites: true },
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('AUD-124: vite.config isolates iconRegistry before non-node_modules guard & FocusFloatingWindowApp avoids design-system barrel', () => {
    const viteConfig = fs.readFileSync(path.resolve(process.cwd(), 'vite.config.ts'), 'utf8');
    const iconRegistryIdx = viteConfig.indexOf('iconRegistry');
    const nonNodeModulesIdx = viteConfig.indexOf("if (!normalizedId.includes('/node_modules/'))");
    expect(iconRegistryIdx).toBeGreaterThan(-1);
    expect(nonNodeModulesIdx).toBeGreaterThan(-1);
    expect(iconRegistryIdx).toBeLessThan(nonNodeModulesIdx);
    expect(viteConfig).toContain("'figma-icons'");

    const iconEntriesPath = path.resolve(process.cwd(), 'src/assets/figma-icons/iconEntries.ts');
    expect(fs.existsSync(iconEntriesPath)).toBe(true);
    const iconEntriesSrc = fs.readFileSync(iconEntriesPath, 'utf8');
    expect(iconEntriesSrc).toContain('figmaIcon_pause');
    expect(iconEntriesSrc).toContain('figmaIcon_play');
    expect(iconEntriesSrc).toContain('figmaIcon_close');
    expect(iconEntriesSrc).toContain('figmaIcon_external_link');

    const floatingAppSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/focus-floating/FocusFloatingWindowApp.tsx'),
      'utf8',
    );
    expect(floatingAppSrc).not.toMatch(/from\s+['"]\.\.\/components\/design-system/);
    expect(floatingAppSrc).toContain('iconEntries');

    const floatingCssSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/focus-floating/FocusFloatingWindowApp.css'),
      'utf8',
    );
    expect(floatingCssSrc).toContain('.lm-ds-icon');
  });

  it('AUD-125: App defers preloadAppPages until splash exits, uses staggered single-concurrency delays, and prefetches on sidebar hover', async () => {
    const appSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/App.tsx'), 'utf8');
    expect(appSrc).not.toMatch(/^import\s+.*from\s+['"]\.\/services\/db['"]/m);

    render(React.createElement(App));

    // While splash screen is visible, background page preload must NOT start.
    expect(await screen.findByTestId('mock-splash-screen')).toBeInTheDocument();
    expect(appMocks.scheduleStartupPreload).not.toHaveBeenCalled();

    // Finish splash -> preload schedules with >= 1500ms delay & concurrency: 1.
    await act(async () => {
      fireEvent.click(screen.getByTestId('mock-splash-finish'));
    });

    await waitFor(() => {
      const pagePreloadCalls = (
        appMocks.scheduleStartupPreload.mock.calls as Array<
          [unknown, { delayMs?: number; concurrency?: number } | undefined]
        >
      ).filter(([, options]) => (options?.delayMs ?? 0) >= 1500);
      expect(pagePreloadCalls).toHaveLength(5);
      for (const [, options] of pagePreloadCalls) {
        expect(options?.concurrency).toBe(1);
        expect(options?.delayMs ?? 0).toBeGreaterThanOrEqual(1500);
      }
    });

    // Hovering a sidebar nav item triggers immediate preload for that page.
    const taskNav = screen.getByTestId('sidebar-nav-2');
    fireEvent.mouseOver(taskNav);
    await waitFor(() => expect(appMocks.taskManagerLoaded).toHaveBeenCalled());
  });

  it('AUD-129: legacy heavy assets are replaced by WebP/OGG, generated icons are all WebP, and buttonSfxPoolRef releases Audio on unmount', async () => {
    const root = process.cwd();

    // Removed heavy legacy assets:
    expect(fs.existsSync(path.join(root, 'src/assets/logo.ico'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'src/assets/loading.ico'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'src/assets/default-avatar.jpg'))).toBe(false);
    expect(fs.existsSync(path.join(root, 'public/focus-paper-background.png'))).toBe(false);
    for (const sound of ['start', 'end', 'break', 'delete']) {
      expect(fs.existsSync(path.join(root, `public/sounds/${sound}.wav`))).toBe(false);
      expect(fs.existsSync(path.join(root, `public/sounds/${sound}.ogg`))).toBe(true);
    }

    // Preserved & optimized assets:
    expect(fs.existsSync(path.join(root, 'public/logo.ico'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'build/icon.ico'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'src/assets/logo-128.webp'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'public/logo-128.webp'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'src/assets/default-avatar.webp'))).toBe(true);
    expect(fs.existsSync(path.join(root, 'public/focus-paper-background.webp'))).toBe(true);

    const emojiDir = path.join(root, 'src/assets/generated-icons/emoji-replacements');
    const emojiFiles = fs.readdirSync(emojiDir);
    expect(emojiFiles.filter((f) => f.endsWith('.png'))).toHaveLength(0);
    expect(emojiFiles.filter((f) => f.endsWith('.webp'))).toHaveLength(63);

    // Button SFX Audio cleanup on App unmount:
    const createdAudioInstances: Array<{
      srcUrl: string;
      pause: ReturnType<typeof vi.fn>;
      removeAttribute: ReturnType<typeof vi.fn>;
      load: ReturnType<typeof vi.fn>;
      play: ReturnType<typeof vi.fn>;
      currentTime: number;
      volume: number;
    }> = [];

    const originalAudio = window.Audio;
    class MockAudio {
      srcUrl: string;
      pause = vi.fn();
      removeAttribute = vi.fn();
      load = vi.fn();
      play = vi.fn(async () => undefined);
      currentTime = 0;
      volume = 1;
      constructor(src?: string) {
        this.srcUrl = src ?? '';
        createdAudioInstances.push(this);
      }
    }
    window.Audio = MockAudio as unknown as typeof Audio;

    try {
      const { unmount } = render(React.createElement(App));
      const splashFinishBtn = await screen.findByTestId('mock-splash-finish');
      await act(async () => {
        fireEvent.click(splashFinishBtn);
      });

      const deleteBtn = document.createElement('button');
      deleteBtn.className = 'lm-ds-btn lm-ds-btn--danger';
      deleteBtn.textContent = '删除';
      document.body.appendChild(deleteBtn);
      fireEvent.click(deleteBtn);
      document.body.removeChild(deleteBtn);

      expect(createdAudioInstances.length).toBeGreaterThanOrEqual(1);
      expect(createdAudioInstances.some((item) => item.srcUrl.includes('sounds/delete.ogg'))).toBe(true);

      unmount();
      for (const instance of createdAudioInstances) {
        expect(instance.pause).toHaveBeenCalled();
        expect(instance.removeAttribute).toHaveBeenCalledWith('src');
        expect(instance.load).toHaveBeenCalled();
      }
    } finally {
      window.Audio = originalAudio;
    }
  });
});

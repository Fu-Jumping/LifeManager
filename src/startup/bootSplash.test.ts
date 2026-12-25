import { afterEach, describe, expect, it, vi } from 'vitest';
import { releaseBootSplash } from './bootSplashBridge';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (path: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');
const indexHtml = nodeFs.readFileSync('index.html', 'utf8');

const extractHeadInlineScript = (): string => {
  const match = indexHtml.match(/<head>[\s\S]*?<script>([\s\S]*?)<\/script>/);
  if (!match?.[1]) {
    throw new Error('Failed to extract inline boot script from index.html');
  }
  return match[1];
};

describe('native boot splash', () => {
  afterEach(() => {
    const win = window as unknown as Record<string, unknown> & {
      __lmMarkRendererMounted?: () => void;
    };
    win.__lmMarkRendererMounted?.();
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.history.pushState({}, '', '/');
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-lm-boot-hidden');
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.removeAttribute('data-color-mode');
    delete win.__lmRawDbSnapshotPromise;
    delete win.__lmRawDbSnapshotError;
    delete win.__lmRendererMounted;
    delete win.__lmMarkRendererMounted;
  });

  it('keeps a static boot splash node as the first body content', () => {
    expect(indexHtml).toContain('<div id="lm-boot-splash"');
    expect(indexHtml).toContain('LifeManager');
    expect(indexHtml).toContain('lm-boot-splash__dots');
    expect(indexHtml.indexOf('id="lm-boot-splash"')).toBeLessThan(indexHtml.indexOf('id="root"'));
  });

  it('bootstraps theme and splash visibility from the startup snapshot with theme fallback', () => {
    expect(indexHtml).toContain('window.electronAPI?.getStartupSnapshot?.()');
    expect(indexHtml).toContain('window.electronAPI?.getStartupThemeSnapshot?.()');
    expect(indexHtml).toContain("snapshot.showSplashScreen === false");
    expect(indexHtml).toContain("setAttribute('data-lm-boot-hidden', 'true')");
  });

  it('hides the native boot splash on reloads after the session splash already finished', () => {
    expect(indexHtml).toContain("sessionStorage.getItem('splashShown') === 'true'");
    expect(indexHtml).toMatch(/snapshot\.showSplashScreen === false[\s\S]*sessionStorage\.getItem\('splashShown'\) === 'true'/);
  });

  it('starts the raw dbRead only for the normal app entry', () => {
    expect(indexHtml).toContain("params.get('notes-export') === '1'");
    expect(indexHtml).toContain("params.get('focusFloating') === '1'");
    expect(indexHtml).toContain('window.__lmRawDbSnapshotPromise = window.electronAPI.dbRead()');
    expect(indexHtml).toContain('!isStandaloneRendererEntry');
  });

  it('fades out and removes the boot splash after the React splash is mounted', () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="lm-boot-splash"></div>';
    const node = document.getElementById('lm-boot-splash');

    releaseBootSplash();

    expect(node?.classList.contains('lm-boot-splash--hiding')).toBe(true);
    expect(node?.isConnected).toBe(true);

    vi.advanceTimersByTime(250);

    expect(document.getElementById('lm-boot-splash')).toBeNull();
  });

  it('catches early dbRead rejection cleanly and records __lmRawDbSnapshotError without unhandled rejection', async () => {
    document.body.innerHTML = '<div id="lm-boot-splash"></div><div id="root"></div>';
    const bootError = new Error('early-db-read-boom');
    vi.stubGlobal('electronAPI', {
      getStartupSnapshot: () => ({
        theme: 'forest',
        colorMode: 'light',
        colorScheme: 'light',
        backgroundColor: '#FBF9F6',
        showSplashScreen: true,
      }),
      dbRead: () => Promise.reject(bootError),
    });

    const inlineScript = extractHeadInlineScript();
    new Function(inlineScript)();

    const win = window as unknown as {
      __lmRawDbSnapshotPromise?: Promise<unknown>;
      __lmRawDbSnapshotError?: unknown;
      __lmMarkRendererMounted?: () => void;
    };
    win.__lmMarkRendererMounted?.();

    const resolved = await win.__lmRawDbSnapshotPromise;
    expect(resolved).toBeUndefined();
    expect(win.__lmRawDbSnapshotError).toBe(bootError);
  });

  it('removes #lm-boot-splash and renders error fallback after fail-safe timeout if renderer never mounts', () => {
    vi.useFakeTimers();
    document.body.innerHTML = '<div id="lm-boot-splash"></div><div id="root"></div>';
    vi.stubGlobal('electronAPI', {
      getStartupSnapshot: () => ({
        theme: 'forest',
        colorMode: 'light',
        colorScheme: 'light',
        backgroundColor: '#FBF9F6',
        showSplashScreen: true,
      }),
    });

    const inlineScript = extractHeadInlineScript();
    new Function(inlineScript)();

    expect(document.getElementById('lm-boot-splash')).not.toBeNull();

    vi.advanceTimersByTime(12000);

    expect(document.getElementById('lm-boot-splash')).toBeNull();
    expect(document.documentElement.getAttribute('data-lm-boot-hidden')).toBe('true');
    expect(document.getElementById('lm-boot-fallback')).not.toBeNull();
  });

  it('dismisses #lm-boot-splash immediately on early fatal error before mount', () => {
    document.body.innerHTML = '<div id="lm-boot-splash"></div><div id="root"></div>';
    vi.stubGlobal('electronAPI', {
      getStartupSnapshot: () => ({
        theme: 'forest',
        colorMode: 'light',
        colorScheme: 'light',
        backgroundColor: '#FBF9F6',
        showSplashScreen: true,
      }),
    });

    const inlineScript = extractHeadInlineScript();
    new Function(inlineScript)();

    window.dispatchEvent(new ErrorEvent('error', { message: 'chunk load failed' }));

    expect(document.getElementById('lm-boot-splash')).toBeNull();
    expect(document.getElementById('lm-boot-fallback')).not.toBeNull();
  });
});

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
const bootScript = nodeFs.readFileSync('public/lm-boot.js', 'utf8');

const extractHeadInlineScript = (): string => {
  expect(indexHtml).toContain('<script src="./lm-boot.js"></script>');
  return bootScript;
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
    expect(indexHtml).toContain('青竹');
    expect(indexHtml).toContain('lm-boot-splash__dots');
    expect(indexHtml.indexOf('id="lm-boot-splash"')).toBeLessThan(indexHtml.indexOf('id="root"'));
  });

  it('bootstraps theme and splash visibility from the startup snapshot with theme fallback', () => {
    expect(indexHtml).toContain('<script src="./lm-boot.js"></script>');
    expect(bootScript).toContain('window.electronAPI?.getStartupSnapshot?.()');
    expect(bootScript).toContain('window.electronAPI?.getStartupThemeSnapshot?.()');
    expect(bootScript).toContain("snapshot.showSplashScreen === false");
    expect(bootScript).toContain("setAttribute('data-lm-boot-hidden', 'true')");
  });

  it('hides the native boot splash on reloads after the session splash already finished', () => {
    expect(bootScript).toContain("sessionStorage.getItem('splashShown') === 'true'");
    expect(bootScript).toMatch(/snapshot\.showSplashScreen === false[\s\S]*sessionStorage\.getItem\('splashShown'\) === 'true'/);
  });

  it('starts the raw dbRead only for the normal app entry', () => {
    expect(bootScript).toContain("params.get('notes-export') === '1'");
    expect(bootScript).toContain("params.get('summary-export') === '1'");
    expect(bootScript).toContain("params.get('focusFloating') === '1'");
    expect(bootScript).toContain('window.__lmRawDbSnapshotPromise = window.electronAPI.dbRead()');
    expect(bootScript).toContain('!isStandaloneRendererEntry');

    // Execute boot script in summary-export=1 mode and verify splash hidden + dbRead skipped
    const dbReadMock = vi.fn();
    document.body.innerHTML = '<div id="lm-boot-splash"></div><div id="root"></div>';
    window.history.pushState({}, '', '/?summary-export=1&jobId=sumexp_1');
    vi.stubGlobal('electronAPI', {
      dbRead: dbReadMock,
    });
    const inlineScript = extractHeadInlineScript();
    new Function(inlineScript)();
    expect(document.documentElement.getAttribute('data-lm-boot-hidden')).toBe('true');
    expect(dbReadMock).not.toHaveBeenCalled();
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

  it('applies dark pre-paint theme and class for focusFloating=1 from focusFloatingTheme, localStorage, and prefers-color-scheme', () => {
    const win = window as unknown as {
      focusFloatingTheme?: unknown;
      __lmMarkRendererMounted?: () => void;
    };

    const runCase = (setup: () => void) => {
      document.documentElement.removeAttribute('data-color-mode');
      document.documentElement.removeAttribute('data-theme');
      document.documentElement.classList.remove('lm-focus-floating-dark');
      document.documentElement.style.backgroundColor = '';
      document.documentElement.style.colorScheme = '';
      document.body.innerHTML = '<div id="lm-boot-splash"></div><div id="root"></div>';
      window.history.pushState({}, '', '/?focusFloating=1');
      setup();

      const inlineScript = extractHeadInlineScript();
      new Function(inlineScript)();
      win.__lmMarkRendererMounted?.();

      expect(document.documentElement.getAttribute('data-lm-boot-hidden')).toBe('true');
      expect(document.documentElement.getAttribute('data-color-mode')).toBe('dark');
      expect(document.documentElement.classList.contains('lm-focus-floating-dark')).toBe(true);
      expect(document.documentElement.style.colorScheme).toBe('dark');
      expect(document.documentElement.style.backgroundColor).toBe('rgb(22, 21, 19)');
    };

    runCase(() => {
      win.focusFloatingTheme = 'dark';
    });
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark');
    delete win.focusFloatingTheme;

    runCase(() => {
      localStorage.setItem('lm-color-mode', 'dark');
    });
    localStorage.removeItem('lm-color-mode');

    runCase(() => {
      vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })));
    });
  });

  it('does not stamp stale __lmRawDbSnapshotError when __lmRawDbSnapshotPromise was already cleared before rejection', async () => {
    document.body.innerHTML = '<div id="lm-boot-splash"></div><div id="root"></div>';
    let rejectBoot!: (err: Error) => void;
    const rawPromise = new Promise<unknown>((_, reject) => {
      rejectBoot = reject;
    });

    vi.stubGlobal('electronAPI', {
      getStartupSnapshot: () => ({
        theme: 'emerald',
        colorMode: 'light',
        colorScheme: 'light',
        backgroundColor: '#FBF9F6',
        showSplashScreen: true,
      }),
      dbRead: () => rawPromise,
    });

    const inlineScript = extractHeadInlineScript();
    new Function(inlineScript)();

    const win = window as unknown as {
      __lmRawDbSnapshotPromise?: Promise<unknown>;
      __lmRawDbSnapshotError?: unknown;
      __lmMarkRendererMounted?: () => void;
    };
    win.__lmMarkRendererMounted?.();

    const capturedBootPromise = win.__lmRawDbSnapshotPromise;
    expect(capturedBootPromise).toBeDefined();

    // Simulate invalidateRawDbSnapshot() clearing the boot promise before it rejects
    delete win.__lmRawDbSnapshotPromise;
    delete win.__lmRawDbSnapshotError;

    rejectBoot(new Error('stale-boot-rejection'));
    await capturedBootPromise;

    expect(win.__lmRawDbSnapshotError).toBeUndefined();
  });

  it('mirrors live documentElement theme on deferred DOMContentLoaded and never overwrites renderer-set body attributes', () => {
    const win = window as unknown as { __lmMarkRendererMounted?: () => void };
    const originalBodyDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'body');
    const deferredBody = document.createElement('body');
    let bodyAvailable = false;

    Object.defineProperty(document, 'body', {
      configurable: true,
      get: () => (bodyAvailable ? deferredBody : null),
    });

    try {
      vi.stubGlobal('electronAPI', {
        getStartupSnapshot: () => ({
          theme: 'soil',
          colorMode: 'dark',
          colorScheme: 'dark',
          backgroundColor: '#161513',
          showSplashScreen: false,
        }),
      });

      const inlineScript = extractHeadInlineScript();
      new Function(inlineScript)();
      win.__lmMarkRendererMounted?.();

      // Simulate renderer module updating documentElement & body to light before DOMContentLoaded fires
      bodyAvailable = true;
      document.documentElement.setAttribute('data-color-mode', 'light');
      document.documentElement.setAttribute('data-theme', 'emerald');
      deferredBody.setAttribute('data-color-mode', 'light');
      deferredBody.setAttribute('data-theme', 'emerald');

      document.dispatchEvent(new Event('DOMContentLoaded'));

      expect(deferredBody.getAttribute('data-color-mode')).toBe('light');
      expect(deferredBody.getAttribute('data-theme')).toBe('emerald');
    } finally {
      if (originalBodyDescriptor) {
        Object.defineProperty(document, 'body', originalBodyDescriptor);
      } else {
        delete (document as unknown as { body?: unknown }).body;
      }
    }
  });

  it('does not paint stale snapshot backgroundColor or colorScheme onto body when live colorMode changed before DOMContentLoaded', () => {
    const win = window as unknown as { __lmMarkRendererMounted?: () => void };
    const originalBodyDescriptor = Object.getOwnPropertyDescriptor(Document.prototype, 'body');
    const deferredBody = document.createElement('body');
    let bodyAvailable = false;

    Object.defineProperty(document, 'body', {
      configurable: true,
      get: () => (bodyAvailable ? deferredBody : null),
    });

    try {
      vi.stubGlobal('electronAPI', {
        getStartupSnapshot: () => ({
          theme: 'soil',
          colorMode: 'dark',
          colorScheme: 'dark',
          backgroundColor: '#161513',
          showSplashScreen: false,
        }),
      });

      const inlineScript = extractHeadInlineScript();
      new Function(inlineScript)();
      win.__lmMarkRendererMounted?.();

      // Simulate renderer changing documentElement to light mode and clearing inline background/colorScheme
      // before body had data-color-mode stamped.
      bodyAvailable = true;
      document.documentElement.setAttribute('data-color-mode', 'light');
      document.documentElement.setAttribute('data-theme', 'emerald');
      document.documentElement.style.backgroundColor = '';
      document.documentElement.style.colorScheme = '';

      document.dispatchEvent(new Event('DOMContentLoaded'));

      expect(deferredBody.getAttribute('data-color-mode')).toBe('light');
      expect(deferredBody.getAttribute('data-theme')).toBe('emerald');
      expect(deferredBody.style.backgroundColor).toBe('');
      expect(deferredBody.style.colorScheme).toBe('light');
    } finally {
      if (originalBodyDescriptor) {
        Object.defineProperty(document, 'body', originalBodyDescriptor);
      } else {
        delete (document as unknown as { body?: unknown }).body;
      }
    }
  });
});

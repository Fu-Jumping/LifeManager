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

describe('native boot splash', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
    document.documentElement.removeAttribute('data-lm-boot-hidden');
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
});

// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

const openExternalMock = vi.fn(async () => undefined);
let mockIsPackaged = false;

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return mockIsPackaged;
    },
    getAppPath: () => process.cwd(),
  },
  shell: {
    openExternal: openExternalMock,
  },
}));

describe('windowNavigationGuard (AUD-103)', () => {
  afterEach(() => {
    mockIsPackaged = false;
    openExternalMock.mockClear();
    vi.useRealTimers();
  });

  it('blocks main-window auxiliary query params, deduplicates external opens, caps burst opens, and suppresses openExternal on will-redirect', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-26T10:00:00.000Z'));

    const { attachWindowNavigationGuards } = await import('./windowNavigationGuard');

    const handlers: {
      windowOpen: ((details: { url: string }) => { action: string }) | null;
      willNavigate: ((event: { preventDefault: () => void }, url: string) => void) | null;
      willRedirect: ((event: { preventDefault: () => void }, url: string) => void) | null;
    } = {
      windowOpen: null,
      willNavigate: null,
      willRedirect: null,
    };

    const mockWin = {
      webContents: {
        getURL: () => 'http://localhost:5173/',
        setWindowOpenHandler: (fn: (details: { url: string }) => { action: string }) => {
          handlers.windowOpen = fn;
        },
        on: (eventName: string, fn: any) => {
          if (eventName === 'will-navigate') handlers.willNavigate = fn;
          if (eventName === 'will-redirect') handlers.willRedirect = fn;
        },
      },
    };

    attachWindowNavigationGuards(mockWin as any, {
      allowedOrigins: ['http://localhost:5173'],
      allowExternalOpen: true,
      rejectAuxiliaryQueryParams: true,
    });

    // 1. Main window blocks ?notes-export=1 and ?focusFloating=1 without calling openExternal (same-origin auxiliary URLs)
    const auxExportEv = { preventDefault: vi.fn() };
    handlers.willNavigate?.(auxExportEv, 'http://localhost:5173/?notes-export=1');
    expect(auxExportEv.preventDefault).toHaveBeenCalledTimes(1);

    const auxFloatingEv = { preventDefault: vi.fn() };
    handlers.willNavigate?.(auxFloatingEv, 'http://localhost:5173/?focusFloating=1');
    expect(auxFloatingEv.preventDefault).toHaveBeenCalledTimes(1);
    expect(openExternalMock).not.toHaveBeenCalled();

    const auxFileEv = { preventDefault: vi.fn() };
    handlers.willNavigate?.(auxFileEv, 'file:///C:/app/dist/index.html?notes-export=1');
    expect(auxFileEv.preventDefault).toHaveBeenCalledTimes(1);
    expect(openExternalMock).not.toHaveBeenCalled();

    // 2. will-redirect blocks external redirect and does NOT call shell.openExternal
    const redirectEv = { preventDefault: vi.fn() };
    handlers.willRedirect?.(redirectEv, 'https://external.example.com/phish');
    expect(redirectEv.preventDefault).toHaveBeenCalledTimes(1);
    expect(openExternalMock).not.toHaveBeenCalled();

    // 3. Duplicate URL within 1000ms deduplicates to 1 external launch
    expect(handlers.windowOpen?.({ url: 'https://example.com/a' })).toEqual({ action: 'deny' });
    expect(handlers.windowOpen?.({ url: 'https://example.com/a' })).toEqual({ action: 'deny' });
    expect(openExternalMock).toHaveBeenCalledTimes(1);

    // 4. Burst cap (max 5 external launches per 2000ms across distinct URLs)
    for (let i = 1; i <= 7; i += 1) {
      handlers.windowOpen?.({ url: `https://example.com/distinct-${i}` });
    }
    expect(openExternalMock).toHaveBeenCalledTimes(5);

    // 5. After > 2000ms window passes, external launch is allowed again
    vi.advanceTimersByTime(2100);
    handlers.windowOpen?.({ url: 'https://example.com/after-cooldown' });
    expect(openExternalMock).toHaveBeenCalledTimes(6);
  });

  it('rejects control chars, embedded credentials, empty/flag mailto, and dangerous schemes while forwarding normalized URLs to openExternal', async () => {
    const {
      attachWindowNavigationGuards,
      normalizeAllowedExternalUrl,
      resolveDefaultAllowedNavigationTargets,
    } = await import('./windowNavigationGuard');

    expect(normalizeAllowedExternalUrl('https://example.com/path?q=1')).toBe('https://example.com/path?q=1');
    expect(normalizeAllowedExternalUrl('  https://example.com/ok  ')).toBe('https://example.com/ok');
    expect(normalizeAllowedExternalUrl('mailto:hello@example.com')).toBe('mailto:hello@example.com');

    for (const badUrl of [
      '',
      '   ',
      'file:///C:/Windows/win.ini',
      'javascript:alert(1)',
      'smb://host/share/file',
      'https://user:pass@example.com/secret',
      'https://user@example.com/',
      'https://example.com/\r\nSet-Cookie: a=1',
      'https://example.com/\tbad',
      'https://example.com/\0null',
      'mailto:',
      'mailto:   ',
      'mailto:-o',
      `https://example.com/${'a'.repeat(4100)}`,
    ]) {
      expect(normalizeAllowedExternalUrl(badUrl)).toBeNull();
    }

    const handlers: {
      windowOpen: ((details: { url: string }) => { action: string }) | null;
    } = { windowOpen: null };
    const mockWin = {
      webContents: {
        getURL: () => 'file:///C:/app/dist/index.html',
        setWindowOpenHandler: (fn: (details: { url: string }) => { action: string }) => {
          handlers.windowOpen = fn;
        },
        on: vi.fn(),
      },
    };
    attachWindowNavigationGuards(mockWin as any, { allowExternalOpen: true });

    handlers.windowOpen?.({ url: 'https://example.com/\r\ninjected' });
    handlers.windowOpen?.({ url: 'https://user:pass@example.com/' });
    handlers.windowOpen?.({ url: 'mailto:-flag' });
    expect(openExternalMock).not.toHaveBeenCalled();

    handlers.windowOpen?.({ url: '  https://example.com/clean  ' });
    expect(openExternalMock).toHaveBeenCalledTimes(1);
    expect(openExternalMock).toHaveBeenCalledWith('https://example.com/clean');

    // Packaged mode must ignore VITE_DEV_SERVER_URL; unpackaged mode must only allow loopback http(s) dev URLs
    const prevDevUrl = process.env.VITE_DEV_SERVER_URL;
    try {
      process.env.VITE_DEV_SERVER_URL = 'https://evil.example:9999';
      mockIsPackaged = true;
      expect(resolveDefaultAllowedNavigationTargets().allowedOrigins.has('https://evil.example:9999')).toBe(false);

      mockIsPackaged = false;
      expect(resolveDefaultAllowedNavigationTargets().allowedOrigins.has('https://evil.example:9999')).toBe(false);

      process.env.VITE_DEV_SERVER_URL = 'http://127.0.0.1:5173';
      mockIsPackaged = true;
      expect(resolveDefaultAllowedNavigationTargets().allowedOrigins.has('http://127.0.0.1:5173')).toBe(false);

      mockIsPackaged = false;
      expect(resolveDefaultAllowedNavigationTargets().allowedOrigins.has('http://127.0.0.1:5173')).toBe(true);

      process.env.VITE_DEV_SERVER_URL = 'file:///C:/evil/index.html';
      expect(resolveDefaultAllowedNavigationTargets().allowedOrigins.size).toBe(0);
    } finally {
      if (prevDevUrl === undefined) {
        delete process.env.VITE_DEV_SERVER_URL;
      } else {
        process.env.VITE_DEV_SERVER_URL = prevDevUrl;
      }
    }
  });
});

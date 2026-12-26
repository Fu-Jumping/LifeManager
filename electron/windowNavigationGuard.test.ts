// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';

const openExternalMock = vi.fn(async () => undefined);

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getAppPath: () => process.cwd(),
  },
  shell: {
    openExternal: openExternalMock,
  },
}));

describe('windowNavigationGuard (AUD-103)', () => {
  afterEach(() => {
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
});

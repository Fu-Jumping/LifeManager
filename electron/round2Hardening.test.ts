// @vitest-environment node
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  app: {
    getAppPath: () => process.cwd(),
  },
  Menu: {
    buildFromTemplate: vi.fn((template: unknown) => template),
  },
  Tray: class MockTray {
    setToolTip = vi.fn();
    setContextMenu = vi.fn();
    on = vi.fn();
    destroy = vi.fn();
  },
  shell: {
    openExternal: vi.fn(async () => {}),
  },
}));
import {
  decodeEntityRows,
  decodeJournals,
  decodeSettings,
} from './storage/collectionCodec';
import {
  assertNotRootOrInternalNotePath,
  validateNoteSegmentName,
} from './shared/notesFsCore';
import {
  normalizeImageExportDir,
  sanitizeExportFileName,
} from './saveImage';
import { createFocusSessionRuntime } from './focusSessionRuntime';
import { createTrayManager } from './trayManager';
import { attachWindowNavigationGuards } from './windowNavigationGuard';

describe('Round 2 Slice A hardening', () => {
  it('B-01: skips corrupt JSON rows in collectionCodec instead of throwing', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      expect(
        decodeEntityRows([
          { seq: 2, payload: '{"id":"ok-2"}' },
          { seq: 1, payload: '{broken' },
          { seq: 0, payload: '{"id":"ok-0"}' },
        ]),
      ).toEqual([{ id: 'ok-0' }, { id: 'ok-2' }]);

      expect(
        decodeJournals([
          { date: '2026-04-01', payload: '{"date":"2026-04-01","lifeLog":"hi"}' },
          { date: '2026-04-02', payload: 'not-json' },
          { date: '2026-04-03', payload: 'null' },
        ]),
      ).toEqual({
        '2026-04-01': { date: '2026-04-01', lifeLog: 'hi' },
      });

      expect(
        decodeSettings([
          { key: 'general', value: '{"username":"a"}' },
          { key: 'broken', value: '{' },
        ]),
      ).toEqual({ general: { username: 'a' } });
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('B-12 & B-13: blocks root/internal paths, reserved Windows names, trailing dots/spaces, and DEL', () => {
    const root = path.resolve('C:/NotesRoot');
    expect(() => assertNotRootOrInternalNotePath(root, root)).toThrow(/根目录/);
    expect(() => assertNotRootOrInternalNotePath(path.join(root, '.lifemanager', 'note-meta.json'), root)).toThrow(/内部/);
    expect(() => assertNotRootOrInternalNotePath(root, root, { allowRoot: true })).not.toThrow();
    expect(() => assertNotRootOrInternalNotePath(path.join(root, 'work', 'a.md'), root)).not.toThrow();

    expect(() => validateNoteSegmentName('CON.md')).toThrow();
    expect(() => validateNoteSegmentName('nul')).toThrow();
    expect(() => validateNoteSegmentName('COM1.md')).toThrow();
    expect(() => validateNoteSegmentName('folder.')).toThrow();
    expect(() => validateNoteSegmentName('folder ')).toThrow();
    expect(() => validateNoteSegmentName('bad\x7fname.md')).toThrow();
    expect(validateNoteSegmentName('正常笔记.md')).toBe('正常笔记.md');
  });

  it('B-16: guards empty export dirs and reserved Windows image filenames', () => {
    expect(normalizeImageExportDir('')).toBe('');
    expect(normalizeImageExportDir('   ')).toBe('');
    expect(sanitizeExportFileName('CON.png').name).toBe('export_CON');
    expect(sanitizeExportFileName('nul.jpg')).toEqual({ name: 'export_nul', ext: '.jpg' });
    expect(sanitizeExportFileName('summary.png')).toEqual({ name: 'summary', ext: '.png' });
  });

  it('B-18: windowNavigationGuard denies popup windows and blocks untrusted navigations', () => {
    const handlers: {
      openHandler: ((details: { url: string }) => { action: string }) | null;
      willNavigateHandler: ((event: { preventDefault: () => void }, url: string) => void) | null;
    } = {
      openHandler: null,
      willNavigateHandler: null,
    };
    const win = {
      webContents: {
        setWindowOpenHandler: vi.fn((fn) => {
          handlers.openHandler = fn;
        }),
        on: vi.fn((eventName: string, fn: any) => {
          if (eventName === 'will-navigate') handlers.willNavigateHandler = fn;
        }),
      },
    };

    attachWindowNavigationGuards(win as any, {
      allowedOrigins: ['http://127.0.0.1:5173'],
      allowExternalOpen: false,
    });

    expect(handlers.openHandler?.({ url: 'https://example.com' })).toEqual({ action: 'deny' });

    const navBlocked = { preventDefault: vi.fn() };
    handlers.willNavigateHandler?.(navBlocked, 'file:///C:/Windows/System32/calc.exe');
    expect(navBlocked.preventDefault).toHaveBeenCalledTimes(1);

    const navAllowed = { preventDefault: vi.fn() };
    handlers.willNavigateHandler?.(navAllowed, 'http://127.0.0.1:5173/?focus=1');
    expect(navAllowed.preventDefault).not.toHaveBeenCalled();
  });

  it('E-03: cycle finishCountdown handles persist failure without deadlocking at 00:00', async () => {
    vi.useFakeTimers();
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      let nowMs = 1_000_000;
      const runtime = createFocusSessionRuntime({
        addFocusSession: vi.fn(async () => {
          throw new Error('sqlite write failed');
        }),
        now: () => nowMs,
        setInterval: global.setInterval,
        clearInterval: global.clearInterval,
      });

      await runtime.start({
        mode: 'pomodoro',
        customMinutes: 1,
        initialTimeSeconds: 60,
        selection: { type: 'custom', label: '测试循环' },
        soundsEnabled: false,
        cycle: {
          enabled: true,
          rounds: 2,
          sets: 1,
          shortBreakMinutes: 1,
          longBreakMinutes: 5,
          autoStartNext: true,
        },
      });

      nowMs += 61_000;
      vi.advanceTimersByTime(1_000);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();

      const snap = runtime.getSnapshot();
      expect(snap.status).toBe('paused');
      expect(snap.cycle?.phase).toBe('shortBreak');
      expect(snap.timeSeconds).toBe(60);
    } finally {
      errorSpy.mockRestore();
      vi.useRealTimers();
    }
  });

  it('E-12: trayManager still hides window even when saveCloseAction fails', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const win = {
        hide: vi.fn(),
        show: vi.fn(),
        focus: vi.fn(),
        restore: vi.fn(),
        isMinimized: vi.fn(() => false),
        isDestroyed: vi.fn(() => false),
        setSkipTaskbar: vi.fn(),
      };
      const manager = createTrayManager({
        quitApp: vi.fn(),
        iconPath: 'C:/icon.ico',
        getCloseAction: () => 'ask',
        saveCloseAction: vi.fn(async () => {
          throw new Error('disk write failed');
        }),
        confirmCloseAction: vi.fn(async () => ({ action: 'tray' as const, remember: true })),
        restoreMainWindow: vi.fn(),
      });

      const preventDefault = vi.fn();
      await manager.handleWindowClose({ preventDefault }, win as any);
      expect(preventDefault).toHaveBeenCalledTimes(1);
      expect(win.hide).toHaveBeenCalledTimes(1);
    } finally {
      errorSpy.mockRestore();
    }
  });
});

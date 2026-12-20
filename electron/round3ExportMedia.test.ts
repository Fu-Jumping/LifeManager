// @vitest-environment node
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  collectAuthorizedMediaRoots,
  getFixedMediaRoots,
  isAllowedLifemanagerMediaExtension,
  isPathAllowedByRoots,
  resolveLifemanagerRequestPath,
} from './mediaAccess';
import { writeBase64ImageFile } from './saveImage';

const tempDirs: string[] = [];

const makeTempDir = (prefix: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
  vi.resetModules();
  vi.clearAllMocks();
});

describe('round3 Slice C: media access & saveImage hardening', () => {
  it('X-02: narrows fixed media roots to userData/media and filters non-media extensions & filesystem roots', () => {
    const userData = path.join(os.tmpdir(), 'lm-user-data-check');
    const fixedRoots = getFixedMediaRoots({ userData });
    expect(fixedRoots).toEqual([path.join(userData, 'media')]);

    expect(isAllowedLifemanagerMediaExtension('/tmp/photo.png')).toBe(true);
    expect(isAllowedLifemanagerMediaExtension('/tmp/track.mp3')).toBe(true);
    expect(isAllowedLifemanagerMediaExtension('/tmp/lifemanager.db')).toBe(false);
    expect(isAllowedLifemanagerMediaExtension('/tmp/settings.json')).toBe(false);

    const rootRejected = collectAuthorizedMediaRoots({
      filePaths: [],
      baseDir: process.platform === 'win32' ? 'C:\\' : '/',
    });
    expect(rootRejected).toEqual([]);

    const allowed = collectAuthorizedMediaRoots({
      filePaths: [
        path.join(userData, 'images', 'cover.png'),
        path.join(userData, 'secrets', 'data.db'),
        path.join(userData, 'config', 'notes.json'),
      ],
      baseDir: null,
    });
    expect(allowed).toEqual([path.join(userData, 'images')]);
  });

  it('X-06 & X-10: allows POSIX ..foo filenames, decodes UNC & 3-slash POSIX URLs', () => {
    const root = '/Users/alice/Pictures';
    expect(isPathAllowedByRoots('/Users/alice/Pictures/..hidden-cat.png', [root], 'darwin')).toBe(true);
    expect(isPathAllowedByRoots('/Users/alice/Pictures/../secrets.png', [root], 'darwin')).toBe(false);

    const posixPath = resolveLifemanagerRequestPath('lifemanager-file:///Users/alice/My%20Pic%20%281%29.png', 'darwin');
    expect(posixPath).toBe('/Users/alice/My Pic (1).png');

    const uncPath = resolveLifemanagerRequestPath('lifemanager-file://__unc__/nas/share/pic%20%282%29.png', 'win32');
    expect(uncPath.replace(/\\/g, '/')).toBe('//nas/share/pic (2).png');
  });

  it('X-04: rejects invalid/empty base64 payloads in writeBase64ImageFile', async () => {
    const dir = makeTempDir('lm-save-img-');
    const outFile = path.join(dir, 'test.png');

    await expect(writeBase64ImageFile(outFile, 'data:,')).rejects.toThrow();
    await expect(writeBase64ImageFile(outFile, 'data:image/png;base64,')).rejects.toThrow();
    await expect(writeBase64ImageFile(outFile, 'data:image/png;base64,***invalid***')).rejects.toThrow();
    await expect(writeBase64ImageFile(outFile, 'data:image/png;base64,AAAA')).resolves.toBeUndefined();
    expect(fs.readFileSync(outFile).byteLength).toBeGreaterThan(0);
  });

  it('X-07: rejects export readiness waiter on closed, render-process-gone, and did-fail-load events', async () => {
    const ipcEmitter = new EventEmitter();
    const mockApp = Object.assign(new EventEmitter(), {
      getPath: vi.fn((name: string) => (name === 'documents' ? os.tmpdir() : os.tmpdir())),
    });

    vi.doMock('electron', () => {
      const electronMock = {
        app: mockApp,
        ipcMain: ipcEmitter,
        BrowserWindow: class {},
        dialog: { showSaveDialog: vi.fn() },
        shell: { openPath: vi.fn(), showItemInFolder: vi.fn() },
      };
      return { ...electronMock, default: electronMock };
    });

    const notesMod = await import('./notes');

    const makeWin = () => {
      const winEmitter = new EventEmitter();
      const wcEmitter = new EventEmitter();
      return Object.assign(winEmitter, {
        isDestroyed: vi.fn(() => false),
        webContents: wcEmitter,
      });
    };

    const winClosed = makeWin();
    const closedPromise = notesMod.waitForExportViewReady(winClosed as any, 5000);
    winClosed.emit('closed');
    await expect(closedPromise).rejects.toThrow('关闭');

    const winGone = makeWin();
    const gonePromise = notesMod.waitForExportViewReady(winGone as any, 5000);
    winGone.webContents.emit('render-process-gone', {}, { reason: 'crashed' });
    await expect(gonePromise).rejects.toThrow('异常退出');

    const winFail = makeWin();
    const failPromise = notesMod.waitForExportViewReady(winFail as any, 5000);
    // Ignored subframe failure and ERR_ABORTED (-3)
    winFail.webContents.emit('did-fail-load', {}, -2, 'subframe', 'http://x', false);
    winFail.webContents.emit('did-fail-load', {}, -3, 'aborted', 'http://x', true);
    winFail.webContents.emit('did-fail-load', {}, -105, 'ERR_NAME_NOT_RESOLVED', 'http://x', true);
    await expect(failPromise).rejects.toThrow('ERR_NAME_NOT_RESOLVED');
  });
});

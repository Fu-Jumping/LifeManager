// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

let currentUserDataDir = '';

const appMock = {
  getPath: vi.fn((name: string) => {
    if (name === 'userData') return currentUserDataDir;
    return currentUserDataDir;
  }),
  getVersion: vi.fn(() => '2.3.0-test'),
};

const ipcMainMock = {
  on: vi.fn(),
};

vi.mock('electron', () => {
  const electronMock = {
    app: appMock,
    ipcMain: ipcMainMock,
  };
  return {
    ...electronMock,
    default: electronMock,
  };
});

describe('createSafeElectronStore (CORE-5)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.resetModules();
    vi.doUnmock('electron-store');
    currentUserDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-safe-store-'));
  });

  afterEach(() => {
    vi.doUnmock('electron-store');
    if (currentUserDataDir) {
      fs.rmSync(currentUserDataDir, { recursive: true, force: true });
      currentUserDataDir = '';
    }
  });

  it('backs up syntactically corrupted config.json bytes via real electron-store before recreating a clean store', async () => {
    const configPath = path.join(currentUserDataDir, 'config.json');
    const corruptedPayload = '{"notesRoot":"E:\\\\Notes","ai":{"webSearch":{"enabled":true}},"broken":';
    fs.writeFileSync(configPath, corruptedPayload, 'utf8');

    const { createSafeElectronStore } = await import('./safeStore');
    const recovered = createSafeElectronStore({ cwd: currentUserDataDir });

    const files = fs.readdirSync(currentUserDataDir);
    const corruptBackups = files.filter((file) => /^config\.json\.corrupt\.\d+/.test(file));
    expect(corruptBackups).toHaveLength(1);

    const backupContent = fs.readFileSync(path.join(currentUserDataDir, corruptBackups[0]!), 'utf8');
    expect(backupContent).toBe(corruptedPayload);

    // Recovered real electron-store instance must be clean and writable
    expect(recovered.get('notesRoot')).toBeUndefined();
    recovered.set('notesRoot', 'E:\\NewNotes');
    expect(recovered.get('notesRoot')).toBe('E:\\NewNotes');
  });

  it('backs up custom-named corrupted config files via real electron-store and preserves valid configs without backup', async () => {
    const customConfigPath = path.join(currentUserDataDir, 'prefs.json');
    const corruptedPayload = '{truncated-custom-config';
    fs.writeFileSync(customConfigPath, corruptedPayload, 'utf8');

    const { createSafeElectronStore } = await import('./safeStore');
    const recovered = createSafeElectronStore({ cwd: currentUserDataDir, name: 'prefs' });

    const corruptBackups = fs
      .readdirSync(currentUserDataDir)
      .filter((file) => /^prefs\.json\.corrupt\.\d+/.test(file));
    expect(corruptBackups).toHaveLength(1);
    expect(fs.readFileSync(path.join(currentUserDataDir, corruptBackups[0]!), 'utf8')).toBe(
      corruptedPayload,
    );
    recovered.set('theme', 'paper');
    expect(recovered.get('theme')).toBe('paper');

    // Valid config.json should preserve values without creating .corrupt.* backups
    const validDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-safe-store-valid-'));
    try {
      fs.writeFileSync(
        path.join(validDir, 'config.json'),
        JSON.stringify({ notesRoot: 'E:\\ValidNotes' }),
        'utf8',
      );
      const validStore = createSafeElectronStore({ cwd: validDir });
      expect(validStore.get('notesRoot')).toBe('E:\\ValidNotes');
      expect(fs.readdirSync(validDir).filter((file) => file.includes('.corrupt.'))).toEqual([]);
    } finally {
      fs.rmSync(validDir, { recursive: true, force: true });
    }
  });

  it('resolves default electron userData and relative cwd identically to electron-store when backing up corrupted config', async () => {
    const RealStore = (await import('electron-store')).default;

    // Mirror electron-store/index.js:56-62 resolution against mocked app.getPath('userData')
    // (Vitest does not intercept ESM node_modules imports of 'electron' inside electron-store).
    vi.doMock('electron-store', () => ({
      default: class PatchedElectronStore extends RealStore {
        constructor(options: Record<string, unknown> = {}) {
          const defaultCwd = appMock.getPath('userData');
          const rawCwd = typeof options.cwd === 'string' ? options.cwd : undefined;
          const resolvedCwd = rawCwd
            ? (path.isAbsolute(rawCwd) ? rawCwd : path.join(defaultCwd, rawCwd))
            : defaultCwd;
          super({ ...options, cwd: resolvedCwd });
        }
      },
    }));

    const { createSafeElectronStore } = await import('./safeStore');

    // 1. Default userData/config.json (no cwd option)
    const defaultCorrupt = '{"externalAgent": broken';
    fs.writeFileSync(path.join(currentUserDataDir, 'config.json'), defaultCorrupt, 'utf8');

    const defaultRecovered = createSafeElectronStore({ projectName: 'lifemanager' });
    const defaultBackups = fs
      .readdirSync(currentUserDataDir)
      .filter((file) => /^config\.json\.corrupt\.\d+/.test(file));
    expect(defaultBackups).toHaveLength(1);
    expect(fs.readFileSync(path.join(currentUserDataDir, defaultBackups[0]!), 'utf8')).toBe(
      defaultCorrupt,
    );
    defaultRecovered.set('recovered', true);
    expect(defaultRecovered.get('recovered')).toBe(true);

    // 2. Relative cwd + custom name under userData
    const relDir = path.join(currentUserDataDir, 'nested');
    fs.mkdirSync(relDir, { recursive: true });
    const relCorrupt = '{"focusFloatingWindow": truncated';
    fs.writeFileSync(path.join(relDir, 'prefs.json'), relCorrupt, 'utf8');

    const relRecovered = createSafeElectronStore({ cwd: 'nested', name: 'prefs' });
    const relBackups = fs
      .readdirSync(relDir)
      .filter((file) => /^prefs\.json\.corrupt\.\d+/.test(file));
    expect(relBackups).toHaveLength(1);
    expect(fs.readFileSync(path.join(relDir, relBackups[0]!), 'utf8')).toBe(relCorrupt);
    relRecovered.set('ok', 1);
    expect(relRecovered.get('ok')).toBe(1);
  });

  it('T02-03: retries transient EBUSY/EPERM/EAGAIN/EACCES lock errors and never backs up or deletes valid config.json', async () => {
    const configPath = path.join(currentUserDataDir, 'config.json');
    const validPayload = JSON.stringify({ notesRootPath: 'E:\\ImportantNotes' });
    fs.writeFileSync(configPath, validPayload, 'utf8');

    let attempts = 0;
    const RealStore = (await import('electron-store')).default;

    vi.doMock('electron-store', () => ({
      default: class FlakyLockStore extends RealStore {
        constructor(options: Record<string, unknown> = {}) {
          attempts += 1;
          if (attempts <= 2) {
            throw Object.assign(new Error('resource busy or locked'), {
              code: attempts === 1 ? 'EBUSY' : 'EPERM',
            });
          }
          super(options);
        }
      },
    }));

    const { createSafeElectronStore } = await import('./safeStore');
    const store = createSafeElectronStore({ cwd: currentUserDataDir });

    expect(attempts).toBe(3);
    expect(store.get('notesRootPath')).toBe('E:\\ImportantNotes');
    expect(fs.readdirSync(currentUserDataDir).filter((f) => f.includes('.corrupt.'))).toEqual([]);
    expect(fs.readFileSync(configPath, 'utf8')).toBe(validPayload);

    // Exhausted persistent EACCES lock must throw instead of deleting config.json
    vi.resetModules();
    vi.doMock('electron-store', () => ({
      default: class AlwaysLockedStore {
        constructor() {
          throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
        }
      },
    }));

    const { createSafeElectronStore: createLockedStore } = await import('./safeStore');
    expect(() => createLockedStore({ cwd: currentUserDataDir })).toThrow(/permission denied/);
    expect(fs.readdirSync(currentUserDataDir).filter((f) => f.includes('.corrupt.'))).toEqual([]);
    expect(fs.readFileSync(configPath, 'utf8')).toBe(validPayload);
  });

  it('AUD-094: refuses to wipe config.json if corrupt backup fails, prunes .corrupt.* to 5, sets configFileMode 0o600, and normalizes shared cache keys', async () => {
    const configPath = path.join(currentUserDataDir, 'config.json');
    const brokenBytes = '{"importantUserData": broken';
    fs.writeFileSync(configPath, brokenBytes, 'utf8');

    // 1. If backup copy fails, refuse to wipe config.json and throw explicit error
    const copySpy = vi.spyOn(fs, 'copyFileSync').mockImplementationOnce(() => {
      throw new Error('simulated copy failure');
    });
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const { createSafeElectronStore } = await import('./safeStore');
      expect(() => createSafeElectronStore({ cwd: currentUserDataDir })).toThrow(/备份失败，已拒绝清空原配置/);
      expect(errorSpy).toHaveBeenCalled();
      expect(fs.readFileSync(configPath, 'utf8')).toBe(brokenBytes);
    } finally {
      copySpy.mockRestore();
      errorSpy.mockRestore();
    }

    // 2. Prunes older .corrupt.* backups keeping at most 5
    for (let i = 1; i <= 7; i += 1) {
      const backupFile = path.join(currentUserDataDir, `config.json.corrupt.${1000 + i}`);
      fs.writeFileSync(backupFile, `old-${i}`, 'utf8');
      const t = new Date(1_700_000_000_000 + i * 1000);
      fs.utimesSync(backupFile, t, t);
    }
    const { createSafeElectronStore: createRecovered } = await import('./safeStore');
    createRecovered({ cwd: currentUserDataDir });
    const remainingCorrupts = fs
      .readdirSync(currentUserDataDir)
      .filter((f) => f.startsWith('config.json.corrupt.'));
    expect(remainingCorrupts.length).toBeLessThanOrEqual(5);

    // 3. Passes configFileMode: 0o600 and case-normalizes getSharedConfigStore on win32/darwin
    vi.resetModules();
    const capturedOptions: Array<Record<string, unknown>> = [];
    const RealStore = (await import('electron-store')).default;
    vi.doMock('electron-store', () => ({
      default: class SpyStore extends RealStore {
        constructor(options: Record<string, unknown> = {}) {
          capturedOptions.push(options);
          super({ ...options, cwd: currentUserDataDir });
        }
      },
    }));
    const safeStoreMod = await import('./safeStore');
    safeStoreMod.resetSharedConfigStoreForTests();
    const s1 = safeStoreMod.getSharedConfigStore('LifeManager');
    const s2 = safeStoreMod.getSharedConfigStore('lifemanager');
    expect(capturedOptions[0]?.configFileMode).toBe(0o600);
    if (process.platform === 'win32' || process.platform === 'darwin') {
      expect(s1).toBe(s2);
    }
    safeStoreMod.resetSharedConfigStoreForTests();
  });
});

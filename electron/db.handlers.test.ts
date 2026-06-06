// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (...args: any[]) => Promise<any>>();
const browserWindowInstances: BrowserWindowMock[] = [];

const ipcMainMock = {
  handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
    handlers.set(channel, handler);
  }),
};

class BrowserWindowMock {
  static getAllWindows = vi.fn(() => browserWindowInstances);

  webContents = {
    send: vi.fn(),
  };
  isDestroyed = vi.fn(() => false);

  constructor() {
    browserWindowInstances.push(this);
  }
}

const appMock = {
  getPath: vi.fn((name: string) => {
    if (name === 'userData') {
      return 'C:\\Users\\sky\\AppData\\Roaming\\lifemanager';
    }

    return 'C:\\Users\\sky';
  }),
};

const fakeDb = {
  data: undefined as any,
  write: vi.fn(async () => undefined),
};

const jsonFilePresetMock = vi.fn(async (_dbPath: string, initialData: unknown) => {
  fakeDb.data = structuredClone(initialData);
  return fakeDb;
});

vi.mock('electron', () => ({
  app: appMock,
  BrowserWindow: BrowserWindowMock,
  ipcMain: ipcMainMock,
}));

vi.mock('lowdb/node', () => ({
  JSONFilePreset: jsonFilePresetMock,
}));

describe('electron db IPC handlers', () => {
  beforeEach(() => {
    handlers.clear();
    browserWindowInstances.length = 0;
    BrowserWindowMock.getAllWindows.mockClear();
    ipcMainMock.handle.mockClear();
    appMock.getPath.mockClear();
    fakeDb.data = undefined;
    fakeDb.write.mockClear();
    jsonFilePresetMock.mockClear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('does not emit a per-update debug log when db:update writes a collection', async () => {
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const mod = await import('./db');

    await mod.setupDB();

    const updateHandler = handlers.get('db:update');
    expect(updateHandler).toBeTruthy();

    logSpy.mockClear();

    await updateHandler!(
      {},
      'courses',
      [],
    );

    expect(fakeDb.write).toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
  });

  it('broadcasts db:update changes to other renderer windows through the main process', async () => {
    const mainWindow = new BrowserWindowMock();
    const floatingWindow = new BrowserWindowMock();
    const mod = await import('./db');

    await mod.setupDB();

    const updateHandler = handlers.get('db:update');
    expect(updateHandler).toBeTruthy();

    await updateHandler!(
      { sender: mainWindow.webContents },
      'settings',
      {
        ...fakeDb.data.settings,
        focus: {
          ...fakeDb.data.settings.focus,
          display: {
            ...fakeDb.data.settings.focus.display,
            clockMode: 'clock',
            timeSize: 'large',
          },
        },
      },
    );

    expect(mainWindow.webContents.send).not.toHaveBeenCalledWith('db:updated', expect.anything());
    expect(floatingWindow.webContents.send).toHaveBeenCalledWith('db:updated', {
      key: 'settings',
      value: expect.objectContaining({
        focus: expect.objectContaining({
          display: expect.objectContaining({
            clockMode: 'clock',
            timeSize: 'large',
          }),
        }),
      }),
    });
  });
});

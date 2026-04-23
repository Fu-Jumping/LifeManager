// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (...args: any[]) => Promise<any>>();

const ipcMainMock = {
  handle: vi.fn((channel: string, handler: (...args: any[]) => Promise<any>) => {
    handlers.set(channel, handler);
  }),
};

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
  ipcMain: ipcMainMock,
}));

vi.mock('lowdb/node', () => ({
  JSONFilePreset: jsonFilePresetMock,
}));

describe('electron db IPC handlers', () => {
  beforeEach(() => {
    handlers.clear();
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
});

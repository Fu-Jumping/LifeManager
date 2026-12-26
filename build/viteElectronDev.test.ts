import { describe, expect, it, vi } from 'vitest';
import {
  createElectronDevEnv,
  reloadOrStartElectronDevApp,
  startElectronDevApp,
  type ElectronStartup,
} from './viteElectronDev';

describe('vite electron dev helpers', () => {
  it('passes the current dev server URL into Electron startup env without --no-sandbox by default (AUD-106)', async () => {
    const startup = vi.fn<ElectronStartup>(async () => undefined);

    await startElectronDevApp(startup, {
      VITE_DEV_SERVER_URL: 'http://localhost:5173/',
      ELECTRON_RUN_AS_NODE: '1',
      NODE_ENV: 'development',
    });

    expect(startup).toHaveBeenCalledWith(
      ['.'],
      {
        env: expect.objectContaining({
          VITE_DEV_SERVER_URL: 'http://localhost:5173/',
          NODE_ENV: 'development',
        }),
      },
    );
    expect(startup.mock.calls[0]?.[1]?.env?.ELECTRON_RUN_AS_NODE).toBeUndefined();

    startup.mockClear();
    await startElectronDevApp(startup, {
      VITE_DEV_SERVER_URL: 'http://localhost:5173/',
      LM_ELECTRON_NO_SANDBOX: '1',
    });
    expect(startup).toHaveBeenCalledWith(
      ['.', '--no-sandbox'],
      {
        env: expect.objectContaining({
          VITE_DEV_SERVER_URL: 'http://localhost:5173/',
          LM_ELECTRON_NO_SANDBOX: '1',
        }),
      },
    );
  });

  it('creates a clean Electron env snapshot without ELECTRON_RUN_AS_NODE', () => {
    expect(
      createElectronDevEnv({
        VITE_DEV_SERVER_URL: 'http://localhost:5173/',
        ELECTRON_RUN_AS_NODE: '1',
      }),
    ).toEqual({
      VITE_DEV_SERVER_URL: 'http://localhost:5173/',
    });
  });

  it('reloads an existing Electron app instead of spawning a second one', async () => {
    const reload = vi.fn();
    const startup = vi.fn(async () => undefined);

    await reloadOrStartElectronDevApp(
      {
        reload,
        startup,
      },
      {
        electronApp: {},
      },
    );

    expect(reload).toHaveBeenCalledTimes(1);
    expect(startup).not.toHaveBeenCalled();
  });
});

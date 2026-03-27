// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const trayMock = {
  setToolTip: vi.fn(),
  setContextMenu: vi.fn(),
  on: vi.fn(),
  destroy: vi.fn(),
};

const buildMenuMock = vi.fn((template: unknown) => template);
const trayCtorMock = vi.fn();

vi.mock('electron', () => {
  const electronMock = {
    Menu: {
      buildFromTemplate: buildMenuMock,
    },
    Tray: class MockTray {
      constructor (iconPath: string) {
        trayCtorMock(iconPath);
        return trayMock;
      }
    },
  };

  return {
    ...electronMock,
    default: electronMock,
  };
});

describe('tray manager close behavior', () => {
  beforeEach(() => {
    trayMock.setToolTip.mockClear();
    trayMock.setContextMenu.mockClear();
    trayMock.on.mockClear();
    trayMock.destroy.mockClear();
    buildMenuMock.mockClear();
    trayCtorMock.mockClear();
  });

  it('hides the window to tray when closeAction is tray', async () => {
    const { createTrayManager } = await import('./trayManager');

    const hideMock = vi.fn();
    const manager = createTrayManager({
      getCloseAction: () => 'tray',
      saveCloseAction: vi.fn(),
      confirmCloseAction: vi.fn(),
      quitApp: vi.fn(),
      restoreMainWindow: vi.fn(),
      iconPath: 'build/icon.ico',
    });

    const event = { preventDefault: vi.fn() } as any;
    const win = {
      hide: hideMock,
      isDestroyed: () => false,
    } as any;

    await manager.handleWindowClose(event, win);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(trayCtorMock).toHaveBeenCalledWith('build/icon.ico');
    expect(hideMock).toHaveBeenCalledTimes(1);
  });

  it('remembers quit selection when ask branch chooses quit', async () => {
    const { createTrayManager } = await import('./trayManager');

    const saveCloseAction = vi.fn();
    const quitApp = vi.fn();
    const manager = createTrayManager({
      getCloseAction: () => 'ask',
      saveCloseAction,
      confirmCloseAction: vi.fn(async () => ({ action: 'quit', remember: true })),
      quitApp,
      restoreMainWindow: vi.fn(),
      iconPath: 'build/icon.ico',
    });

    const event = { preventDefault: vi.fn() } as any;
    const win = {
      hide: vi.fn(),
      isDestroyed: () => false,
    } as any;

    await manager.handleWindowClose(event, win);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(saveCloseAction).toHaveBeenCalledWith('quit');
    expect(quitApp).toHaveBeenCalledTimes(1);
  });
});

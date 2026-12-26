import * as electron from 'electron';
import type { Tray as ElectronTray } from 'electron';

const { Menu, Tray } = electron;

export type CloseAction = 'ask' | 'quit' | 'tray';

export type ConfirmCloseActionResult = {
  action: Exclude<CloseAction, 'ask'>;
  remember: boolean;
} | null;

type BrowserWindowLike = {
  hide: () => void;
  isDestroyed: () => boolean;
};

type CloseEventLike = {
  preventDefault: () => void;
};

type TrayManagerOptions = {
  getCloseAction: () => CloseAction;
  saveCloseAction: (action: Exclude<CloseAction, 'ask'>) => Promise<boolean | void> | boolean | void;
  confirmCloseAction: () => Promise<ConfirmCloseActionResult>;
  quitApp: () => void;
  restoreMainWindow: () => unknown;
  iconPath: string;
};

export const createTrayManager = (options: TrayManagerOptions) => {
  let tray: ElectronTray | null = null;
  let attachedWindow: BrowserWindowLike | null = null;
  let isQuitting = false;
  let shouldRestoreTrayOnCancel = false;
  let closeConfirmInFlight = false;
  let externalAgentNotice: string | null = null;

  const disposeTray = () => {
    tray?.destroy();
    tray = null;
  };

  const restoreAndDisposeTray = () => {
    disposeTray();
    return options.restoreMainWindow();
  };

  const quitApp = () => {
    isQuitting = true;
    shouldRestoreTrayOnCancel = Boolean(tray);
    // T02-04 / T08-02: 退出确认或 before-quit 拦截完成前不得提前销毁托盘，
    // 仅在不可逆退出时通过 destroyTray() / dispose() 释放，取消退出时托盘保持存活可用。
    options.quitApp();
  };

  const syncTrayMetadata = (targetTray: ElectronTray) => {
    const tooltip = externalAgentNotice
      ? `LifeManager · ${externalAgentNotice}`
      : 'LifeManager';
    targetTray.setToolTip(tooltip);

    const template: electron.MenuItemConstructorOptions[] = [];
    if (externalAgentNotice) {
      template.push(
        {
          label: externalAgentNotice,
          enabled: false,
        },
        {
          type: 'separator',
        },
      );
    }
    template.push(
      {
        label: '打开 LifeManager',
        click: () => restoreAndDisposeTray(),
      },
      {
        label: '退出',
        click: () => quitApp(),
      },
    );
    targetTray.setContextMenu(Menu.buildFromTemplate(template));
  };

  const ensureTray = (): ElectronTray | null => {
    if (tray) return tray;

    try {
      tray = new Tray(options.iconPath);
      syncTrayMetadata(tray);
      tray.on('double-click', () => restoreAndDisposeTray());
      return tray;
    } catch {
      return null;
    }
  };

  const hideToTray = (win?: BrowserWindowLike) => {
    const targetWindow = win ?? attachedWindow;
    if (!targetWindow || targetWindow.isDestroyed()) return;

    if (!ensureTray()) {
      quitApp();
      return;
    }

    targetWindow.hide();
  };

  const handleWindowClose = async (event: CloseEventLike, win: BrowserWindowLike) => {
    attachedWindow = win;

    if (isQuitting) return;

    const closeAction = options.getCloseAction();
    event.preventDefault();

    if (closeAction === 'tray') {
      hideToTray(win);
      return;
    }

    if (closeAction === 'quit') {
      quitApp();
      return;
    }

    if (closeConfirmInFlight) {
      return;
    }

    closeConfirmInFlight = true;
    try {
      const result: ConfirmCloseActionResult = await options.confirmCloseAction();
      if (!result || isQuitting || win.isDestroyed()) return;

      if (result.remember) {
        try {
          await options.saveCloseAction(result.action);
        } catch (error) {
          console.error('[trayManager] Failed to persist closeAction preference:', error);
        }
      }

      if (isQuitting || win.isDestroyed()) return;

      if (result.action === 'tray') {
        hideToTray(win);
        return;
      }

      quitApp();
    } catch (error) {
      console.error('[trayManager] Failed to handle window close confirmation:', error);
    } finally {
      closeConfirmInFlight = false;
    }
  };

  const attachWindow = (win: BrowserWindowLike) => {
    attachedWindow = win;
  };

  const showMainWindow = () => {
    return restoreAndDisposeTray();
  };

  const markQuitting = () => {
    isQuitting = true;
    shouldRestoreTrayOnCancel = false;
  };

  const cancelQuit = () => {
    const restoreTrayOnCancel = shouldRestoreTrayOnCancel;
    isQuitting = false;
    shouldRestoreTrayOnCancel = false;
    if (restoreTrayOnCancel) {
      ensureTray();
    }
  };

  const setExternalAgentNotice = (notice: string | null) => {
    const normalized = typeof notice === 'string' && notice.trim().length > 0
      ? notice.trim()
      : null;
    if (externalAgentNotice === normalized) {
      return;
    }
    externalAgentNotice = normalized;
    if (tray) {
      syncTrayMetadata(tray);
    }
  };

  const dispose = () => {
    shouldRestoreTrayOnCancel = false;
    disposeTray();
  };

  const destroyTray = () => {
    dispose();
  };

  return {
    attachWindow,
    handleWindowClose,
    showMainWindow,
    hideToTray,
    quitApp,
    markQuitting,
    cancelQuit,
    setExternalAgentNotice,
    destroyTray,
    dispose,
    isQuitting: () => isQuitting,
  };
};

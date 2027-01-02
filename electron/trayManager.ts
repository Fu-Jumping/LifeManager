import { APP_BRAND_NAME } from '../src/shared/brand';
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
  isQuitBlocked?: () => boolean;
  isWindowCloseBlocked?: () => boolean;
};

export const createTrayManager = (options: TrayManagerOptions) => {
  let tray: ElectronTray | null = null;
  let attachedWindow: BrowserWindowLike | null = null;
  let isQuitting = false;
  let shouldRestoreTrayOnCancel = false;
  let closeConfirmInFlight = false;
  let externalAgentNotice: string | null = null;
  let focusLockNotice: string | null = null;

  const disposeTray = () => {
    tray?.destroy();
    tray = null;
  };

  const restoreAndDisposeTray = () => {
    shouldRestoreTrayOnCancel = false;
    disposeTray();
    return options.restoreMainWindow();
  };

  const quitApp = () => {
    if (options.isQuitBlocked?.()) {
      restoreAndDisposeTray();
      return;
    }
    isQuitting = true;
    shouldRestoreTrayOnCancel = Boolean(tray);
    // T02-04 / T08-02: 退出确认或 before-quit 拦截完成前不得提前销毁托盘，
    // 仅在不可逆退出时通过 destroyTray() / dispose() 释放，取消退出时托盘保持存活可用。
    options.quitApp();
  };

  const syncTrayMetadata = (targetTray: ElectronTray) => {
    const notices = [focusLockNotice, externalAgentNotice].filter(Boolean);
    const tooltip = notices.length > 0
      ? `${APP_BRAND_NAME} · ${notices.join(' · ')}`
      : APP_BRAND_NAME;
    targetTray.setToolTip(tooltip);

    const template: electron.MenuItemConstructorOptions[] = [];
    if (focusLockNotice) {
      template.push({
        label: focusLockNotice,
        enabled: false,
      });
    }
    if (externalAgentNotice) {
      template.push({
        label: externalAgentNotice,
        enabled: false,
      });
    }
    if (template.length > 0) {
      template.push({
        type: 'separator',
      });
    }
    const quitBlocked = Boolean(options.isQuitBlocked?.());
    template.push(
      {
        label: `打开 ${APP_BRAND_NAME}`,
        click: () => restoreAndDisposeTray(),
      },
      {
        label: quitBlocked ? '专注锁定中（请先在主界面解锁）' : '退出',
        enabled: !quitBlocked,
        click: () => quitApp(),
      },
    );
    targetTray.setContextMenu(Menu.buildFromTemplate(template));
  };

  const ensureTray = (): ElectronTray | null => {
    if (tray) return tray;

    let nextTray: ElectronTray | null = null;
    try {
      nextTray = new Tray(options.iconPath);
      syncTrayMetadata(nextTray);
      nextTray.on('double-click', () => restoreAndDisposeTray());
      tray = nextTray;
      return tray;
    } catch {
      try {
        nextTray?.destroy?.();
      } catch {
        // Ignore cleanup failures after partial tray construction.
      }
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

    if (options.isWindowCloseBlocked?.()) {
      event.preventDefault();
      return;
    }

    const closeAction = options.getCloseAction();
    event.preventDefault();

    if (closeAction === 'tray' || options.isQuitBlocked?.()) {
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

  const setFocusLockNotice = (notice: string | null) => {
    const normalized = typeof notice === 'string' && notice.trim().length > 0
      ? notice.trim()
      : null;
    if (focusLockNotice === normalized) {
      return;
    }
    focusLockNotice = normalized;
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
    setFocusLockNotice,
    destroyTray,
    dispose,
    isQuitting: () => isQuitting,
    hasActiveTray: () => tray !== null,
  };
};

import * as electron from 'electron';
import type {
  FocusLockExtensionExportResult,
  FocusLockExtensionPairingInfo,
  FocusLockMode,
  FocusLockUnlockRequest,
} from '../../src/shared/focusLockTypes';
import {
  assertMainWindowSender,
  assertTrustedMainOrFocusAuxiliarySender,
} from '../ipcSenderGuard';
import type { FocusLockCoordinator } from './coordinator';

const { ipcMain } = electron;

export interface RegisterFocusLockIpcDeps {
  getCoordinator: () => FocusLockCoordinator | null;
  getPairingInfo: () => FocusLockExtensionPairingInfo;
  rotateExtensionToken: () => FocusLockExtensionPairingInfo;
  exportExtensionBundle: () => Promise<FocusLockExtensionExportResult>;
  revealMainFocusWindow: () => void;
}

const VALID_MODES = new Set<FocusLockMode>(['off', 'offscreen', 'work-focus']);
const VALID_METHODS = new Set(['grace', 'cooldown_reason', 'hold_5s']);

export const registerFocusLockIpc = (deps: RegisterFocusLockIpcDeps): void => {
  const handleMain = (
    channel: string,
    handler: Parameters<typeof ipcMain.handle>[1],
  ) => {
    ipcMain.removeHandler?.(channel);
    ipcMain.handle(channel, (event, ...args) => {
      assertMainWindowSender(event, channel);
      return handler(event, ...args);
    });
  };

  const handleMainOrOverlay = (
    channel: string,
    handler: Parameters<typeof ipcMain.handle>[1],
  ) => {
    ipcMain.removeHandler?.(channel);
    ipcMain.handle(channel, (event, ...args) => {
      assertTrustedMainOrFocusAuxiliarySender(event, channel);
      return handler(event, ...args);
    });
  };

  handleMainOrOverlay('focus-lock:get-snapshot', () => {
    return deps.getCoordinator()?.getSnapshot() ?? null;
  });

  handleMain('focus-lock:arm', (_event, rawMode: unknown) => {
    if (typeof rawMode !== 'string' || !VALID_MODES.has(rawMode as FocusLockMode)) {
      throw new Error('专注锁定模式参数无效');
    }
    const coordinator = deps.getCoordinator();
    if (!coordinator) {
      throw new Error('专注锁定模块尚未初始化');
    }
    return coordinator.armLock(rawMode as FocusLockMode);
  });

  handleMainOrOverlay('focus-lock:request-unlock', async (_event, rawRequest: unknown) => {
    if (!rawRequest || typeof rawRequest !== 'object' || Array.isArray(rawRequest)) {
      throw new Error('紧急解锁请求参数无效');
    }
    const req = rawRequest as Partial<FocusLockUnlockRequest>;
    if (typeof req.method !== 'string' || !VALID_METHODS.has(req.method)) {
      throw new Error('紧急解锁方式无效');
    }
    const coordinator = deps.getCoordinator();
    if (!coordinator) {
      throw new Error('专注锁定模块尚未初始化');
    }
    return coordinator.requestEmergencyUnlock({
      method: req.method as FocusLockUnlockRequest['method'],
      reason: typeof req.reason === 'string' ? req.reason : undefined,
      waitedMs: typeof req.waitedMs === 'number' && Number.isFinite(req.waitedMs) ? req.waitedMs : undefined,
      heldMs: typeof req.heldMs === 'number' && Number.isFinite(req.heldMs) ? req.heldMs : undefined,
      stopFocusAfterUnlock: req.stopFocusAfterUnlock === true,
      saveFocus: req.saveFocus !== false,
    });
  });

  handleMainOrOverlay('focus-lock:dismiss-blocked-prompt', () => {
    const coordinator = deps.getCoordinator();
    if (!coordinator) return null;
    const next = coordinator.dismissBlockedAppPrompt();
    deps.revealMainFocusWindow();
    return next;
  });

  handleMainOrOverlay('focus-lock:reveal-main', () => {
    deps.revealMainFocusWindow();
    return true;
  });

  handleMain('focus-lock:get-early-exit-logs', () => {
    return deps.getCoordinator()?.getEarlyExitLogs() ?? [];
  });

  handleMain('focus-lock:get-extension-pairing', () => {
    return deps.getPairingInfo();
  });

  handleMain('focus-lock:rotate-extension-token', () => {
    return deps.rotateExtensionToken();
  });

  handleMain('focus-lock:export-extension', async () => {
    return deps.exportExtensionBundle();
  });
};

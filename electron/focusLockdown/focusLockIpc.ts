import * as electron from 'electron';
import type {
  FocusLockEmergencyUnlockMode,
  FocusLockExtensionExportResult,
  FocusLockExtensionPairingInfo,
  FocusLockMode,
  FocusLockRecoveryNotice,
  FocusLockUnlockRequest,
} from '../../src/shared/focusLockTypes';
import type { FocusSessionSnapshot } from '../../src/shared/focusSessionTypes';
import {
  assertMainWindowSender,
  assertTrustedMainOrFocusAuxiliarySender,
} from '../ipcSenderGuard';
import type { FocusLockCoordinator } from './coordinator';

const { ipcMain } = electron;

export interface RegisterFocusLockIpcDeps {
  getCoordinator: () => FocusLockCoordinator | null;
  getFocusStatus?: () => FocusSessionSnapshot['status'] | null;
  getPairingInfo: () => FocusLockExtensionPairingInfo;
  rotateExtensionToken: () => FocusLockExtensionPairingInfo;
  exportExtensionBundle: () => Promise<FocusLockExtensionExportResult>;
  revealMainFocusWindow: (options?: { openUnlockModal?: boolean }) => void;
  consumeRecoveryNotice?: () => Promise<FocusLockRecoveryNotice | null> | FocusLockRecoveryNotice | null;
}

const VALID_ARM_MODES = new Set<Exclude<FocusLockMode, 'off'>>(['offscreen', 'work-focus']);
const VALID_METHODS = new Set<'grace' | FocusLockEmergencyUnlockMode>([
  'grace',
  'cooldown_reason',
  'hold_5s',
]);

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
    if (typeof rawMode !== 'string' || !VALID_ARM_MODES.has(rawMode as Exclude<FocusLockMode, 'off'>)) {
      throw new Error('专注锁定模式参数无效，仅允许开启离屏锁屏或工作防分心');
    }
    const coordinator = deps.getCoordinator();
    if (!coordinator) {
      throw new Error('专注锁定模块尚未初始化');
    }
    if (coordinator.getSnapshot().active) {
      throw new Error('当前已处于专注锁定中，禁止重复上锁或切换锁定模式');
    }
    if (deps.getFocusStatus && deps.getFocusStatus() !== 'running') {
      throw new Error('请先开始专注计时，再启用专注锁定');
    }
    return coordinator.armLock(rawMode as Exclude<FocusLockMode, 'off'>);
  });

  handleMain('focus-lock:begin-unlock-challenge', (_event, rawMethod: unknown) => {
    if (
      typeof rawMethod !== 'string'
      || !VALID_METHODS.has(rawMethod as 'grace' | FocusLockEmergencyUnlockMode)
    ) {
      throw new Error('紧急解锁挑战方式无效');
    }
    const coordinator = deps.getCoordinator();
    if (!coordinator) {
      throw new Error('专注锁定模块尚未初始化');
    }
    return coordinator.beginUnlockChallenge(rawMethod as 'grace' | FocusLockEmergencyUnlockMode);
  });

  handleMain('focus-lock:cancel-unlock-challenge', (_event, rawChallengeId?: unknown) => {
    if (rawChallengeId !== undefined && rawChallengeId !== null && typeof rawChallengeId !== 'string') {
      throw new Error('紧急解锁挑战 ID 参数无效');
    }
    const coordinator = deps.getCoordinator();
    if (!coordinator) {
      return false;
    }
    return coordinator.cancelUnlockChallenge(
      typeof rawChallengeId === 'string' ? rawChallengeId : undefined,
    );
  });

  handleMain('focus-lock:request-unlock', async (_event, rawRequest: unknown) => {
    if (!rawRequest || typeof rawRequest !== 'object' || Array.isArray(rawRequest)) {
      throw new Error('紧急解锁请求参数无效');
    }
    const req = rawRequest as Partial<FocusLockUnlockRequest>;
    if (
      typeof req.method !== 'string'
      || !VALID_METHODS.has(req.method as 'grace' | FocusLockEmergencyUnlockMode)
    ) {
      throw new Error('紧急解锁方式无效');
    }
    if (req.challengeId !== undefined && req.challengeId !== null && typeof req.challengeId !== 'string') {
      throw new Error('紧急解锁挑战 ID 参数无效');
    }
    if (req.reason !== undefined && req.reason !== null && typeof req.reason !== 'string') {
      throw new Error('紧急解锁原因格式无效');
    }
    if (req.stopFocusAfterUnlock !== undefined && typeof req.stopFocusAfterUnlock !== 'boolean') {
      throw new Error('紧急解锁结束计时选项无效');
    }
    if (req.saveFocus !== undefined && typeof req.saveFocus !== 'boolean') {
      throw new Error('紧急解锁保存选项无效');
    }
    const coordinator = deps.getCoordinator();
    if (!coordinator) {
      throw new Error('专注锁定模块尚未初始化');
    }
    return coordinator.requestEmergencyUnlock({
      method: req.method as FocusLockUnlockRequest['method'],
      challengeId: typeof req.challengeId === 'string' ? req.challengeId : undefined,
      reason: typeof req.reason === 'string' ? req.reason : undefined,
      stopFocusAfterUnlock: req.stopFocusAfterUnlock === true,
      saveFocus: req.saveFocus !== false,
    });
  });

  handleMainOrOverlay('focus-lock:dismiss-blocked-prompt', () => {
    const coordinator = deps.getCoordinator();
    if (!coordinator) return null;
    // 仅关闭劝退遮罩，不再强拉主窗口抢夺用户正常办公软件焦点
    return coordinator.dismissBlockedAppPrompt();
  });

  handleMainOrOverlay('focus-lock:reveal-main', (_event, rawOptions?: unknown) => {
    if (
      rawOptions !== undefined
      && rawOptions !== null
      && (typeof rawOptions !== 'object' || Array.isArray(rawOptions))
    ) {
      throw new Error('唤起主窗口参数无效');
    }
    const openUnlockModal = Boolean(
      rawOptions
      && (rawOptions as { openUnlockModal?: unknown }).openUnlockModal === true,
    );
    deps.revealMainFocusWindow(openUnlockModal ? { openUnlockModal: true } : undefined);
    return true;
  });

  handleMain('focus-lock:consume-recovery-notice', async () => {
    return (await deps.consumeRecoveryNotice?.()) ?? null;
  });

  handleMain('focus-lock:get-early-exit-logs', () => {
    return deps.getCoordinator()?.getEarlyExitLogs() ?? [];
  });

  handleMain('focus-lock:get-extension-pairing', () => {
    return deps.getPairingInfo();
  });

  handleMain('focus-lock:rotate-extension-token', () => {
    const decision = deps.getCoordinator()?.getGateDecision('open-settings');
    if (decision && !decision.allowed) {
      throw new Error(decision.reason ?? '当前处于专注锁定中，暂不允许重置浏览器插件配对码。');
    }
    return deps.rotateExtensionToken();
  });

  handleMain('focus-lock:export-extension', async () => {
    const decision = deps.getCoordinator()?.getGateDecision('open-external');
    if (decision && !decision.allowed) {
      return {
        ok: false,
        error: decision.reason ?? '当前处于离屏锁屏模式，暂不允许导出插件目录。',
      };
    }
    return deps.exportExtensionBundle();
  });
};

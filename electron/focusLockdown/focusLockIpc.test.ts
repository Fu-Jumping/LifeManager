// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FocusSessionSnapshot } from '../../src/shared/focusSessionTypes';
import { DEFAULT_FOCUS_LOCK_SETTINGS, type FocusLockRecoveryNotice } from '../../src/shared/focusLockTypes';
import {
  registerAuxiliaryWindowSender,
  registerMainWindowSender,
  resetIpcSenderRegistryForTests,
} from '../ipcSenderGuard';
import { createFocusLockCoordinator } from './coordinator';

const { handlers, removeHandlerMock } = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => unknown>(),
  removeHandlerMock: vi.fn(),
}));

vi.mock('electron', () => {
  const electronMock = {
    app: {
      isPackaged: false,
      getAppPath: () => process.cwd(),
    },
    ipcMain: {
      handle: vi.fn((channel: string, handler: (event: unknown, ...args: unknown[]) => unknown) => {
        handlers.set(channel, handler);
      }),
      removeHandler: removeHandlerMock,
    },
  };
  return {
    ...electronMock,
    default: electronMock,
  };
});

import { registerFocusLockIpc } from './focusLockIpc';

const makeFocusSnap = (status: FocusSessionSnapshot['status'] = 'running'): FocusSessionSnapshot => ({
  status,
  mode: 'pomodoro',
  customMinutes: 25,
  selection: { type: 'custom', label: '算法训练' },
  hasStarted: status !== 'idle',
  isActive: status === 'running' || status === 'paused',
  timeSeconds: 1400,
  initialTimeSeconds: 1500,
  elapsedMs: 100_000,
  startedAtMs: 1_000_000,
  startedDate: '2026-12-27',
  startedTime: '17:00',
  displayTime: '23:20',
  statusLabel: '专注中',
  modeStatusLabel: '番茄钟',
  progressPercent: 7,
  completedAtMs: null,
  lastEvent: 'started',
  cycle: null,
});

describe('registerFocusLockIpc security and channel contract', () => {
  const prevDevUrl = process.env.VITE_DEV_SERVER_URL;
  const mainSender = { getURL: () => 'http://localhost:5173/', isDestroyed: () => false };
  const overlaySender = { getURL: () => 'http://localhost:5173/?focusLockOverlay=1', isDestroyed: () => false };
  const floatingSender = { getURL: () => 'http://localhost:5173/?focusFloating=1', isDestroyed: () => false };
  const mainEvent = { sender: mainSender, senderFrame: { parent: null } };
  const overlayEvent = { sender: overlaySender, senderFrame: { parent: null } };
  const floatingEvent = { sender: floatingSender, senderFrame: { parent: null } };

  beforeEach(() => {
    process.env.VITE_DEV_SERVER_URL = 'http://localhost:5173';
    handlers.clear();
    removeHandlerMock.mockClear();
    resetIpcSenderRegistryForTests();
    registerMainWindowSender(mainSender);
    registerAuxiliaryWindowSender(overlaySender, 'focus-lock-overlay');
    registerAuxiliaryWindowSender(floatingSender, 'focus-floating');
  });

  afterEach(() => {
    resetIpcSenderRegistryForTests();
    if (prevDevUrl === undefined) delete process.env.VITE_DEV_SERVER_URL;
    else process.env.VITE_DEV_SERVER_URL = prevDevUrl;
  });

  it('restricts arm, unlock challenge, unlock request, and recovery notice to main window only and enforces monotonic challenge unlock', async () => {
    let monoMs = 10_000;
    let focusStatus: FocusSessionSnapshot['status'] = 'idle';
    let recoveryNotice: FocusLockRecoveryNotice | null = {
      selectionLabel: '昨日未完成专注',
      focusedMinutes: 18,
      recoveredAtIso: '2026-12-27T10:00:00.000Z',
    };
    const revealSpy = vi.fn();
    const exportSpy = vi.fn(async () => ({ ok: true, exportedDir: 'C:\\ext' }));

    const coordinator = createFocusLockCoordinator({
      getSettings: () => ({
        ...DEFAULT_FOCUS_LOCK_SETTINGS,
        gracePeriodSeconds: 30,
        emergencyUnlockMode: 'hold_5s',
        holdSeconds: 5,
      }),
      getFocusSnapshot: () => makeFocusSnap(focusStatus),
      monotonicNow: () => monoMs,
    });

    registerFocusLockIpc({
      getCoordinator: () => coordinator,
      getFocusStatus: () => focusStatus,
      getPairingInfo: () => ({
        token: 'lmfg_test',
        port: 47831,
        preferredPorts: [47831],
        connected: false,
        extensionStatus: coordinator.getExtensionStatus(),
      }),
      rotateExtensionToken: () => ({
        token: 'lmfg_rotated',
        port: 47831,
        preferredPorts: [47831],
        connected: false,
        extensionStatus: coordinator.getExtensionStatus(),
      }),
      exportExtensionBundle: exportSpy,
      revealMainFocusWindow: revealSpy,
      consumeRecoveryNotice: () => {
        const next = recoveryNotice;
        recoveryNotice = null;
        return next;
      },
    });

    // 1. focus-lock:arm 拒绝 'off'、拒绝非运行态、拒绝辅助窗
    expect(() => handlers.get('focus-lock:arm')!(mainEvent, 'off')).toThrow(/无效|离屏/);
    expect(() => handlers.get('focus-lock:arm')!(mainEvent, 'offscreen')).toThrow(/先开始专注/);
    focusStatus = 'running';
    expect(() => handlers.get('focus-lock:arm')!(overlayEvent, 'offscreen')).toThrow(/未授权/);
    expect(() => handlers.get('focus-lock:arm')!(floatingEvent, 'offscreen')).toThrow(/未授权/);

    const armed = handlers.get('focus-lock:arm')!(mainEvent, 'offscreen') as { active: boolean };
    expect(armed.active).toBe(true);
    // 已锁定禁止重入或降级
    expect(() => handlers.get('focus-lock:arm')!(mainEvent, 'work-focus')).toThrow(/禁止重复上锁/);

    // 2. 离屏锁屏期间禁止导出插件（防弹出系统文件对话框）
    const blockedExport = await handlers.get('focus-lock:export-extension')!(mainEvent);
    expect(blockedExport).toMatchObject({ ok: false });
    expect(exportSpy).not.toHaveBeenCalled();

    // 3. 紧急解锁三通道均仅限主窗口，拒绝遮罩窗与悬浮窗
    monoMs += 35_000;
    expect(() => handlers.get('focus-lock:begin-unlock-challenge')!(overlayEvent, 'hold_5s')).toThrow(/未授权/);
    expect(() => handlers.get('focus-lock:begin-unlock-challenge')!(floatingEvent, 'hold_5s')).toThrow(/未授权/);
    expect(() => handlers.get('focus-lock:cancel-unlock-challenge')!(overlayEvent)).toThrow(/未授权/);
    expect(() => handlers.get('focus-lock:request-unlock')!(overlayEvent, { method: 'hold_5s' })).toThrow(/未授权/);
    expect(() => handlers.get('focus-lock:request-unlock')!(floatingEvent, { method: 'hold_5s' })).toThrow(/未授权/);

    // 4. 正常挑战式解锁
    const challenge = handlers.get('focus-lock:begin-unlock-challenge')!(mainEvent, 'hold_5s') as {
      challengeId: string;
    };
    expect(challenge?.challengeId).toBeTruthy();

    // 未满 5s 即使附带伪造 heldMs 仍被拒
    const earlyAttempt = await handlers.get('focus-lock:request-unlock')!(mainEvent, {
      method: 'hold_5s',
      challengeId: challenge.challengeId,
      heldMs: 999_999,
    });
    expect(earlyAttempt).toMatchObject({ ok: false });

    monoMs += 5_000;
    const okAttempt = await handlers.get('focus-lock:request-unlock')!(mainEvent, {
      method: 'hold_5s',
      challengeId: challenge.challengeId,
    });
    expect(okAttempt).toMatchObject({ ok: true });

    // 解锁后导出插件恢复放行
    const okExport = await handlers.get('focus-lock:export-extension')!(mainEvent);
    expect(okExport).toEqual({ ok: true, exportedDir: 'C:\\ext' });

    // 5. consume-recovery-notice 仅限主窗口且一次性消费
    expect(() => handlers.get('focus-lock:consume-recovery-notice')!(overlayEvent)).toThrow(/未授权/);
    const firstNotice = await handlers.get('focus-lock:consume-recovery-notice')!(mainEvent);
    expect(firstNotice).toMatchObject({ selectionLabel: '昨日未完成专注', focusedMinutes: 18 });
    const secondNotice = await handlers.get('focus-lock:consume-recovery-notice')!(mainEvent);
    expect(secondNotice).toBeNull();

    coordinator.dispose();
  });

  it('dismiss-blocked-prompt does not steal focus via revealMainFocusWindow, while reveal-main forwards openUnlockModal', () => {
    const revealSpy = vi.fn();
    const coordinator = createFocusLockCoordinator({
      getSettings: () => DEFAULT_FOCUS_LOCK_SETTINGS,
      getFocusSnapshot: () => makeFocusSnap('running'),
    });

    registerFocusLockIpc({
      getCoordinator: () => coordinator,
      getFocusStatus: () => 'running',
      getPairingInfo: () => ({
        token: 'lmfg_test',
        port: 47831,
        preferredPorts: [47831],
        connected: false,
        extensionStatus: coordinator.getExtensionStatus(),
      }),
      rotateExtensionToken: () => ({
        token: 'lmfg_test',
        port: 47831,
        preferredPorts: [47831],
        connected: false,
        extensionStatus: coordinator.getExtensionStatus(),
      }),
      exportExtensionBundle: async () => ({ ok: true }),
      revealMainFocusWindow: revealSpy,
    });

    coordinator.armLock('work-focus');
    coordinator.reportBlockedApp({
      appName: '微信',
      processName: 'WeChat.exe',
      detectedAtMs: Date.now(),
      minimized: true,
    });

    // P1-1: 遮罩窗点击「回到专注」仅关闭劝退遮罩，不再强拉主窗抢办公软件焦点
    const afterDismiss = handlers.get('focus-lock:dismiss-blocked-prompt')!(overlayEvent) as {
      blockedAppPrompt: unknown;
    };
    expect(afterDismiss.blockedAppPrompt).toBeNull();
    expect(revealSpy).not.toHaveBeenCalled();

    // 遮罩窗与悬浮窗可调用 reveal-main，并支持透传 openUnlockModal
    expect(handlers.get('focus-lock:reveal-main')!(overlayEvent, { openUnlockModal: true })).toBe(true);
    expect(revealSpy).toHaveBeenLastCalledWith({ openUnlockModal: true });

    expect(handlers.get('focus-lock:reveal-main')!(floatingEvent)).toBe(true);
    expect(revealSpy).toHaveBeenLastCalledWith(undefined);

    coordinator.dispose();
  });

  it('blocks rotating extension pairing token while focus lock is enforcing in both work-focus and offscreen modes', () => {
    const rotateSpy = vi.fn(() => ({
      token: 'lmfg_rotated',
      port: 47831,
      preferredPorts: [47831],
      connected: false,
      extensionStatus: coordinator.getExtensionStatus(),
    }));
    const coordinator = createFocusLockCoordinator({
      getSettings: () => DEFAULT_FOCUS_LOCK_SETTINGS,
      getFocusSnapshot: () => makeFocusSnap('running'),
    });

    registerFocusLockIpc({
      getCoordinator: () => coordinator,
      getFocusStatus: () => 'running',
      getPairingInfo: () => ({
        token: 'lmfg_initial',
        port: 47831,
        preferredPorts: [47831],
        connected: false,
        extensionStatus: coordinator.getExtensionStatus(),
      }),
      rotateExtensionToken: rotateSpy,
      exportExtensionBundle: async () => ({ ok: true }),
      revealMainFocusWindow: vi.fn(),
    });

    // 未锁定时允许重置配对码
    expect(handlers.get('focus-lock:rotate-extension-token')!(mainEvent)).toMatchObject({ token: 'lmfg_rotated' });
    expect(rotateSpy).toHaveBeenCalledTimes(1);

    // work-focus 锁定生效期间禁止重置配对码（防止扩展收到 401 后清空网站拦截规则绕过锁定）
    coordinator.armLock('work-focus');
    expect(() => handlers.get('focus-lock:rotate-extension-token')!(mainEvent)).toThrow(/专注锁定/);
    expect(rotateSpy).toHaveBeenCalledTimes(1);

    // 解除锁定后恢复允许
    coordinator.disarmLock();
    expect(handlers.get('focus-lock:rotate-extension-token')!(mainEvent)).toMatchObject({ token: 'lmfg_rotated' });
    expect(rotateSpy).toHaveBeenCalledTimes(2);

    // offscreen 锁定生效期间同样禁止
    coordinator.armLock('offscreen');
    expect(() => handlers.get('focus-lock:rotate-extension-token')!(mainEvent)).toThrow(/专注锁定/);
    expect(rotateSpy).toHaveBeenCalledTimes(2);

    coordinator.dispose();
  });

  it('rejects malformed unlock request fields and non-object reveal-main options', async () => {
    const coordinator = createFocusLockCoordinator({
      getSettings: () => DEFAULT_FOCUS_LOCK_SETTINGS,
      getFocusSnapshot: () => makeFocusSnap('running'),
    });

    registerFocusLockIpc({
      getCoordinator: () => coordinator,
      getFocusStatus: () => 'running',
      getPairingInfo: () => ({
        token: 'lmfg_initial',
        port: 47831,
        preferredPorts: [47831],
        connected: false,
        extensionStatus: coordinator.getExtensionStatus(),
      }),
      rotateExtensionToken: () => ({
        token: 'lmfg_rotated',
        port: 47831,
        preferredPorts: [47831],
        connected: false,
        extensionStatus: coordinator.getExtensionStatus(),
      }),
      exportExtensionBundle: async () => ({ ok: true }),
      revealMainFocusWindow: vi.fn(),
    });

    const requestUnlock = handlers.get('focus-lock:request-unlock')!;
    await expect(requestUnlock(mainEvent, { method: 'grace', challengeId: 123 })).rejects.toThrow(/挑战 ID/);
    await expect(requestUnlock(mainEvent, { method: 'grace', reason: 456 })).rejects.toThrow(/原因/);
    await expect(requestUnlock(mainEvent, { method: 'grace', stopFocusAfterUnlock: 'true' })).rejects.toThrow(/结束计时/);
    await expect(requestUnlock(mainEvent, { method: 'grace', saveFocus: 'false' })).rejects.toThrow(/保存选项/);

    const revealMain = handlers.get('focus-lock:reveal-main')!;
    expect(() => revealMain(overlayEvent, 'invalid')).toThrow(/参数无效/);
    expect(() => revealMain(overlayEvent, ['invalid'])).toThrow(/参数无效/);

    coordinator.dispose();
  });
});

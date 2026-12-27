import {
  isAllowedAppNavigation,
  resolveDefaultAllowedNavigationTargets,
} from './windowNavigationGuard';

interface SenderLike {
  getURL?: () => string;
  isDestroyed?: () => boolean;
}

interface SenderFrameLike {
  parent?: unknown;
  url?: string;
}

export interface IpcEventLike {
  sender?: SenderLike | null;
  senderFrame?: SenderFrameLike | null;
}

export type AuxiliaryWindowSenderKind = 'notes-export' | 'focus-floating' | 'focus-lock-overlay' | 'auxiliary';

let mainWebContents: SenderLike | null = null;
const auxiliaryWebContents = new Map<SenderLike, AuxiliaryWindowSenderKind>();
let ipcSenderGuardBypassForTests = false;

export const registerMainWindowSender = (sender: SenderLike | null | undefined): void => {
  if (sender) {
    auxiliaryWebContents.delete(sender);
  }
  mainWebContents = sender ?? null;
};

export const unregisterMainWindowSender = (sender: SenderLike | null | undefined): void => {
  if (sender && mainWebContents === sender) {
    mainWebContents = null;
  }
};

export const registerAuxiliaryWindowSender = (
  sender: SenderLike | null | undefined,
  kind: AuxiliaryWindowSenderKind = 'auxiliary',
): void => {
  if (sender) {
    auxiliaryWebContents.set(sender, kind);
  }
};

export const unregisterAuxiliaryWindowSender = (sender: SenderLike | null | undefined): void => {
  if (sender) {
    auxiliaryWebContents.delete(sender);
  }
};

export const setIpcSenderGuardBypassForTests = (enabled: boolean): void => {
  ipcSenderGuardBypassForTests = Boolean(enabled);
};

export const resetIpcSenderRegistryForTests = (): void => {
  mainWebContents = null;
  auxiliaryWebContents.clear();
  ipcSenderGuardBypassForTests = false;
};

const isSenderAlive = (sender: SenderLike | null | undefined): sender is SenderLike =>
  Boolean(sender) && (typeof sender!.isDestroyed !== 'function' || !sender!.isDestroyed());

const hasAuxiliaryQueryParam = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl);
    return (
      parsed.searchParams.has('notes-export')
      || parsed.searchParams.has('focusFloating')
      || parsed.searchParams.has('focusLockOverlay')
    );
  } catch {
    return true;
  }
};

const assertTopLevelSenderFrame = (
  event: IpcEventLike | null | undefined,
  channel: string,
): void => {
  const senderFrame = event?.senderFrame;
  if (!senderFrame) {
    throw new Error(`未授权的调用缺少帧上下文：${channel}`);
  }
  if (senderFrame.parent !== null && senderFrame.parent !== undefined) {
    throw new Error(`不允许从子框架调用主窗口接口：${channel}`);
  }
};

const readVerifiedSenderUrl = (sender: SenderLike, channel: string): string => {
  if (typeof sender.getURL !== 'function') {
    throw new Error(`未授权的页面上下文尝试调用接口：${channel}`);
  }
  const rawUrl = sender.getURL();
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new Error(`未授权的空页面地址尝试调用接口：${channel}`);
  }
  return rawUrl;
};

/**
 * 严格 fail-closed 校验高权限 IPC 调用是否来自主窗口顶层页面。
 */
export const assertMainWindowSender = (
  event: IpcEventLike | null | undefined,
  channel: string,
): void => {
  if (ipcSenderGuardBypassForTests) {
    return;
  }

  const sender = event?.sender;
  if (!isSenderAlive(sender)) {
    throw new Error(`未授权的来源尝试调用主窗口接口：${channel}`);
  }

  if (auxiliaryWebContents.has(sender)) {
    throw new Error(`未授权的窗口尝试调用主窗口接口：${channel}`);
  }

  if (!isSenderAlive(mainWebContents) || sender !== mainWebContents) {
    throw new Error(`未授权的来源尝试调用主窗口接口：${channel}`);
  }

  assertTopLevelSenderFrame(event, channel);

  const rawUrl = readVerifiedSenderUrl(sender, channel);
  const { allowedOrigins, allowedFilePaths } = resolveDefaultAllowedNavigationTargets();
  if (
    !isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths)
    || hasAuxiliaryQueryParam(rawUrl)
  ) {
    throw new Error(`未授权的页面地址尝试调用接口：${channel}`);
  }
};

/**
 * 严格 fail-closed 校验仅允许主窗口或专注悬浮窗（focusFloating=1）顶层页面调用的 IPC。
 * 拒绝 notes-export=1、未知窗口、子框架及空 URL。
 */
export const assertTrustedMainOrFloatingSender = (
  event: IpcEventLike | null | undefined,
  channel: string,
): void => {
  if (ipcSenderGuardBypassForTests) {
    return;
  }

  const sender = event?.sender;
  if (!isSenderAlive(sender)) {
    throw new Error(`未授权的来源尝试调用窗口接口：${channel}`);
  }

  assertTopLevelSenderFrame(event, channel);

  const rawUrl = readVerifiedSenderUrl(sender, channel);
  const { allowedOrigins, allowedFilePaths } = resolveDefaultAllowedNavigationTargets();

  if (isSenderAlive(mainWebContents) && sender === mainWebContents && !auxiliaryWebContents.has(sender)) {
    if (
      isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths)
      && !hasAuxiliaryQueryParam(rawUrl)
    ) {
      return;
    }
    throw new Error(`未授权的主窗口页面地址尝试调用接口：${channel}`);
  }

  if (auxiliaryWebContents.get(sender) === 'focus-floating') {
    if (
      isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths, { focusFloating: '1' })
    ) {
      return;
    }
    throw new Error(`未授权的悬浮窗页面地址尝试调用接口：${channel}`);
  }

  throw new Error(`未授权的窗口尝试调用接口：${channel}`);
};

/**
 * 严格 fail-closed 校验仅允许主窗口、专注悬浮窗或专注锁定遮罩窗顶层页面调用的 IPC。
 */
export const assertTrustedMainOrFocusAuxiliarySender = (
  event: IpcEventLike | null | undefined,
  channel: string,
): void => {
  if (ipcSenderGuardBypassForTests) {
    return;
  }

  const sender = event?.sender;
  if (!isSenderAlive(sender)) {
    throw new Error(`未授权的来源尝试调用窗口接口：${channel}`);
  }

  assertTopLevelSenderFrame(event, channel);

  const rawUrl = readVerifiedSenderUrl(sender, channel);
  const { allowedOrigins, allowedFilePaths } = resolveDefaultAllowedNavigationTargets();

  if (isSenderAlive(mainWebContents) && sender === mainWebContents && !auxiliaryWebContents.has(sender)) {
    if (
      isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths)
      && !hasAuxiliaryQueryParam(rawUrl)
    ) {
      return;
    }
    throw new Error(`未授权的主窗口页面地址尝试调用接口：${channel}`);
  }

  const auxKind = auxiliaryWebContents.get(sender);
  if (auxKind === 'focus-floating') {
    if (isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths, { focusFloating: '1' })) {
      return;
    }
    throw new Error(`未授权的悬浮窗页面地址尝试调用接口：${channel}`);
  }

  if (auxKind === 'focus-lock-overlay') {
    if (isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths, { focusLockOverlay: '1' })) {
      return;
    }
    throw new Error(`未授权的锁定遮罩页面地址尝试调用接口：${channel}`);
  }

  throw new Error(`未授权的窗口尝试调用接口：${channel}`);
};

/**
 * 严格 fail-closed 校验仅允许主窗口或笔记导出窗口（notes-export=1）顶层页面调用的 IPC。
 * 拒绝 focus-floating、focus-lock-overlay、未知窗口、子框架及空 URL。
 */
export const assertTrustedMainOrNotesExportSender = (
  event: IpcEventLike | null | undefined,
  channel: string,
): void => {
  if (ipcSenderGuardBypassForTests) {
    return;
  }

  const sender = event?.sender;
  if (!isSenderAlive(sender)) {
    throw new Error(`未授权的来源尝试调用窗口接口：${channel}`);
  }

  assertTopLevelSenderFrame(event, channel);

  const rawUrl = readVerifiedSenderUrl(sender, channel);
  const { allowedOrigins, allowedFilePaths } = resolveDefaultAllowedNavigationTargets();

  if (isSenderAlive(mainWebContents) && sender === mainWebContents && !auxiliaryWebContents.has(sender)) {
    if (
      isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths)
      && !hasAuxiliaryQueryParam(rawUrl)
    ) {
      return;
    }
    throw new Error(`未授权的主窗口页面地址尝试调用接口：${channel}`);
  }

  if (auxiliaryWebContents.get(sender) === 'notes-export') {
    if (isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths, { 'notes-export': '1' })) {
      return;
    }
    throw new Error(`未授权的导出窗口页面地址尝试调用接口：${channel}`);
  }

  throw new Error(`未授权的窗口尝试调用接口：${channel}`);
};

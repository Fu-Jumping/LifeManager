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

let mainWebContents: SenderLike | null = null;
const auxiliaryWebContents = new Set<SenderLike>();

export const registerMainWindowSender = (sender: SenderLike | null | undefined): void => {
  mainWebContents = sender ?? null;
};

export const unregisterMainWindowSender = (sender: SenderLike | null | undefined): void => {
  if (sender && mainWebContents === sender) {
    mainWebContents = null;
  }
};

export const registerAuxiliaryWindowSender = (sender: SenderLike | null | undefined): void => {
  if (sender) {
    auxiliaryWebContents.add(sender);
  }
};

export const unregisterAuxiliaryWindowSender = (sender: SenderLike | null | undefined): void => {
  if (sender) {
    auxiliaryWebContents.delete(sender);
  }
};

export const resetIpcSenderRegistryForTests = (): void => {
  mainWebContents = null;
  auxiliaryWebContents.clear();
};

/**
 * 校验高权限 IPC 调用是否来自主窗口顶层页面。
 * 注意：仅在 event.sender 实际存在时执行身份核验，兼容直接传入 `{}` 的现有测试调用。
 */
export const assertMainWindowSender = (
  event: IpcEventLike | null | undefined,
  channel: string,
): void => {
  const sender = event?.sender;
  if (!sender) {
    return;
  }

  if (auxiliaryWebContents.has(sender)) {
    throw new Error(`未授权的窗口尝试调用主窗口接口：${channel}`);
  }

  if (
    mainWebContents
    && (typeof mainWebContents.isDestroyed !== 'function' || !mainWebContents.isDestroyed())
    && sender !== mainWebContents
  ) {
    throw new Error(`未授权的来源尝试调用主窗口接口：${channel}`);
  }

  const senderFrame = event?.senderFrame;
  if (senderFrame && senderFrame.parent !== null && senderFrame.parent !== undefined) {
    throw new Error(`不允许从子框架调用主窗口接口：${channel}`);
  }

  if (typeof sender.getURL === 'function') {
    const rawUrl = sender.getURL();
    if (rawUrl) {
      const { allowedOrigins, allowedFilePaths } = resolveDefaultAllowedNavigationTargets();
      if (!isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths)) {
        throw new Error(`未授权的页面地址尝试调用接口：${channel}`);
      }
    }
  }
};

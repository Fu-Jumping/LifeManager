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

export const AUXILIARY_WINDOW_QUERY_KEYS = [
  'notes-export',
  'summary-export',
  'focusFloating',
  'focusLockOverlay',
] as const;

export type AuxiliaryWindowQueryKey = (typeof AUXILIARY_WINDOW_QUERY_KEYS)[number];
export type AuxiliaryWindowSenderKind =
  | 'notes-export'
  | 'summary-export'
  | 'focus-floating'
  | 'focus-lock-overlay'
  | 'auxiliary';
export type RendererWindowRole =
  | 'main'
  | 'notes-export'
  | 'summary-export'
  | 'focus-floating'
  | 'focus-lock-overlay'
  | 'unknown';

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

export const hasAuxiliaryWindowQueryParam = (rawUrl: string): boolean => {
  try {
    const parsed = new URL(rawUrl);
    return AUXILIARY_WINDOW_QUERY_KEYS.some((key) => parsed.searchParams.has(key));
  } catch {
    return true;
  }
};

const hasAuxiliaryQueryParam = hasAuxiliaryWindowQueryParam;

export const resolveAuxiliaryWindowKindFromUrl = (
  rawUrl: string | null | undefined,
): Exclude<AuxiliaryWindowSenderKind, 'auxiliary'> | null => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return null;
  }
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return null;
  }
  const matches = AUXILIARY_WINDOW_QUERY_KEYS.filter((key) => parsed.searchParams.has(key));
  if (matches.length !== 1) {
    return null;
  }
  const matchedKey = matches[0]!;
  const values = parsed.searchParams.getAll(matchedKey);
  if (values.length !== 1 || values[0] !== '1') {
    return null;
  }
  if (matchedKey === 'notes-export') return 'notes-export';
  if (matchedKey === 'summary-export') return 'summary-export';
  if (matchedKey === 'focusFloating') return 'focus-floating';
  return 'focus-lock-overlay';
};

export const isAuxiliaryWindowUrl = (rawUrl: string | null | undefined): boolean => {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return false;
  }
  return hasAuxiliaryWindowQueryParam(rawUrl);
};

/**
 * 解析窗口发送方角色，用于按角色裁剪 db:read 与主进程广播（fail-closed）。
 */
export const resolveWindowSenderRole = (
  sender: SenderLike | null | undefined,
): RendererWindowRole => {
  if (!isSenderAlive(sender)) {
    return 'unknown';
  }
  const registeredAux = auxiliaryWebContents.get(sender);
  if (registeredAux) {
    return registeredAux === 'auxiliary' ? 'unknown' : registeredAux;
  }
  if (isSenderAlive(mainWebContents) && sender === mainWebContents) {
    if (typeof sender.getURL !== 'function') {
      return 'main';
    }
    const rawUrl = sender.getURL();
    if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
      return 'unknown';
    }
    return hasAuxiliaryQueryParam(rawUrl) ? 'unknown' : 'main';
  }
  // 生产态一律严格 fail-closed，未登记窗口返回 'unknown'；仅 Vitest 未登记夹具在无任何窗口注册时保留 URL 识别以兼容既有 db 单测。
  if (!process.env.VITEST || mainWebContents !== null || auxiliaryWebContents.size > 0) {
    return 'unknown';
  }
  if (typeof sender.getURL !== 'function') {
    return 'unknown';
  }
  const rawUrl = sender.getURL();
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    return 'unknown';
  }
  const { allowedOrigins, allowedFilePaths } = resolveDefaultAllowedNavigationTargets();
  const auxKind = resolveAuxiliaryWindowKindFromUrl(rawUrl);
  if (auxKind) {
    const expectedQuery: Partial<Record<AuxiliaryWindowQueryKey, string>> =
      auxKind === 'notes-export'
        ? { 'notes-export': '1' }
        : auxKind === 'summary-export'
          ? { 'summary-export': '1' }
          : auxKind === 'focus-floating'
            ? { focusFloating: '1' }
            : { focusLockOverlay: '1' };
    return isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths, expectedQuery)
      ? auxKind
      : 'unknown';
  }
  if (
    !hasAuxiliaryQueryParam(rawUrl)
    && isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths)
  ) {
    return 'main';
  }
  return 'unknown';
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
      resolveAuxiliaryWindowKindFromUrl(rawUrl) === 'focus-floating'
      && isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths, { focusFloating: '1' })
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
    if (
      resolveAuxiliaryWindowKindFromUrl(rawUrl) === 'focus-floating'
      && isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths, { focusFloating: '1' })
    ) {
      return;
    }
    throw new Error(`未授权的悬浮窗页面地址尝试调用接口：${channel}`);
  }

  if (auxKind === 'focus-lock-overlay') {
    if (
      resolveAuxiliaryWindowKindFromUrl(rawUrl) === 'focus-lock-overlay'
      && isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths, { focusLockOverlay: '1' })
    ) {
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
    if (
      resolveAuxiliaryWindowKindFromUrl(rawUrl) === 'notes-export'
      && isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths, { 'notes-export': '1' })
    ) {
      return;
    }
    throw new Error(`未授权的导出窗口页面地址尝试调用接口：${channel}`);
  }

  throw new Error(`未授权的窗口尝试调用接口：${channel}`);
};

/**
 * 判定 IPC 事件是否来自已注册且顶层地址合法的总结图隐藏导出窗（summary-export=1）。
 */
export const isSummaryExportWindowSender = (
  event: IpcEventLike | null | undefined,
): boolean => {
  if (ipcSenderGuardBypassForTests) {
    return true;
  }

  const sender = event?.sender;
  if (!isSenderAlive(sender)) {
    return false;
  }

  if (auxiliaryWebContents.get(sender) !== 'summary-export') {
    return false;
  }

  const senderFrame = event?.senderFrame;
  if (!senderFrame || (senderFrame.parent !== null && senderFrame.parent !== undefined)) {
    return false;
  }

  if (typeof sender.getURL !== 'function') {
    return false;
  }
  const rawUrl = sender.getURL();
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    return false;
  }

  if (resolveAuxiliaryWindowKindFromUrl(rawUrl) !== 'summary-export') {
    return false;
  }

  const { allowedOrigins, allowedFilePaths } = resolveDefaultAllowedNavigationTargets();
  return isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths, { 'summary-export': '1' });
};

/**
 * 严格 fail-closed 校验仅允许总结图隐藏导出窗（summary-export=1）顶层页面调用的专用 IPC。
 * 拒绝主窗口、notes-export、focus-floating、focus-lock-overlay、未知窗口、子框架及空 URL。
 */
export const assertSummaryExportWindowSender = (
  event: IpcEventLike | null | undefined,
  channel: string,
): void => {
  if (ipcSenderGuardBypassForTests) {
    return;
  }

  const sender = event?.sender;
  if (!isSenderAlive(sender)) {
    throw new Error(`未授权的来源尝试调用总结导出窗口接口：${channel}`);
  }

  if (auxiliaryWebContents.get(sender) !== 'summary-export') {
    throw new Error(`未授权的窗口尝试调用总结导出窗口接口：${channel}`);
  }

  assertTopLevelSenderFrame(event, channel);

  const rawUrl = readVerifiedSenderUrl(sender, channel);
  const { allowedOrigins, allowedFilePaths } = resolveDefaultAllowedNavigationTargets();
  if (
    resolveAuxiliaryWindowKindFromUrl(rawUrl) !== 'summary-export'
    || !isAllowedAppNavigation(rawUrl, allowedOrigins, allowedFilePaths, { 'summary-export': '1' })
  ) {
    throw new Error(`未授权的总结导出窗口页面地址尝试调用接口：${channel}`);
  }
};

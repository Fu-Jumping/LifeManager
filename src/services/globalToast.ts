export type GlobalToastType = 'success' | 'error' | 'info' | 'warning' | 'loading';

export interface GlobalToastPayload {
  type?: GlobalToastType;
  content: string;
  duration?: number;
  key?: string;
}

type GlobalToastHandler = (payload: GlobalToastPayload) => void;

const MAX_PENDING_TOASTS = 10;
const pendingToasts: GlobalToastPayload[] = [];
let globalToastHandler: GlobalToastHandler | null = null;

export const registerGlobalToastHandler = (
  handler: GlobalToastHandler,
): (() => void) => {
  globalToastHandler = handler;

  while (pendingToasts.length > 0 && globalToastHandler === handler) {
    const queued = pendingToasts.shift();
    if (queued) {
      handler(queued);
    }
  }

  return () => {
    if (globalToastHandler === handler) {
      globalToastHandler = null;
    }
  };
};

export const showGlobalToast = (payload: GlobalToastPayload): void => {
  if (globalToastHandler) {
    globalToastHandler(payload);
    return;
  }

  if (payload.key !== undefined) {
    const existingIndex = pendingToasts.findIndex((item) => item.key === payload.key);
    if (existingIndex >= 0) {
      pendingToasts.splice(existingIndex, 1);
    }
  }

  if (pendingToasts.length >= MAX_PENDING_TOASTS) {
    pendingToasts.shift();
  }
  pendingToasts.push(payload);
};

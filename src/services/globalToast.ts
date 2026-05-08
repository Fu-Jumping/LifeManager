import { message } from 'antd';

export type GlobalToastType = 'success' | 'error' | 'info' | 'warning' | 'loading';

export interface GlobalToastPayload {
  type?: GlobalToastType;
  content: string;
  duration?: number;
  key?: string;
}

type GlobalToastHandler = (payload: GlobalToastPayload) => void;

let globalToastHandler: GlobalToastHandler | null = null;

export const registerGlobalToastHandler = (
  handler: GlobalToastHandler,
): (() => void) => {
  globalToastHandler = handler;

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

  void message.open(payload);
};

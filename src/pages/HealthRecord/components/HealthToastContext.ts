import { createContext, useContext } from 'react';

/* 页内 toast 的上下文与钩子（与组件分离以满足 react-refresh 合同）。 */

export interface HealthToastAction {
  label: string;
  run: () => void;
}

export interface HealthToastState {
  message: string;
  action: HealthToastAction | null;
  visible: boolean;
}

export interface HealthToastContextValue {
  showToast: (message: string, action?: HealthToastAction) => void;
}

export const HealthToastContext = createContext<HealthToastContextValue | null>(null);

export const useHealthToast = (): HealthToastContextValue => {
  const value = useContext(HealthToastContext);
  if (!value) {
    throw new Error('useHealthToast 必须在 HealthToastProvider 内使用');
  }
  return value;
};

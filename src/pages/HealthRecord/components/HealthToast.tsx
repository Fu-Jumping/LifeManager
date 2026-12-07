import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  HealthToastContext,
  type HealthToastAction,
  type HealthToastState,
} from './HealthToastContext';

/* 页内 toast（原型 #health-toast，15434-15467 + JS 31805-31819）。
   role="status" aria-live="polite"；带撤销动作 6 秒自动消失，否则 3.2 秒。
   本批撤销位仅用于既有的饮水撤回场景（用户拍板 H-6）。
   上下文与钩子在 ./HealthToastContext（react-refresh 合同）。 */

export type { HealthToastAction } from './HealthToastContext';

export const HealthToast: React.FC<{ state: HealthToastState; onActionRun?: () => void }> = ({
  state,
  onActionRun,
}) => (
  <div
    className={`health-toast${state.visible ? ' is-visible' : ''}`}
    data-testid="health-toast"
    data-visible={state.visible ? 'true' : 'false'}
    role="status"
    aria-live="polite"
  >
    {state.visible ? (
      <>
        <span>{state.message}</span>
        {state.action ? (
          <button
            type="button"
            className="health-toast__action"
            onClick={() => {
              state.action?.run();
              onActionRun?.();
            }}
          >
            {state.action.label}
          </button>
        ) : null}
      </>
    ) : null}
  </div>
);

interface HealthToastProviderProps {
  children: React.ReactNode;
}

export const HealthToastProvider: React.FC<HealthToastProviderProps> = ({ children }) => {
  const [state, setState] = useState<HealthToastState>({ message: '', action: null, visible: false });
  const timerRef = useRef<number>(0);
  const actionRef = useRef<HealthToastAction | null>(null);

  useEffect(() => () => window.clearTimeout(timerRef.current), []);

  const showToast = useCallback((message: string, action?: HealthToastAction) => {
    actionRef.current = action ?? null;
    setState({ message, action: action ?? null, visible: true });
    window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      setState((current) => ({ ...current, visible: false }));
      actionRef.current = null;
    }, action ? 6000 : 3200);
  }, []);

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <HealthToastContext.Provider value={value}>
      {children}
      <HealthToast
        state={state}
        onActionRun={() => {
          window.clearTimeout(timerRef.current);
          setState((current) => ({ ...current, visible: false }));
          actionRef.current = null;
        }}
      />
    </HealthToastContext.Provider>
  );
};

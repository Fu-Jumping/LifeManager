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
    aria-hidden={state.visible ? undefined : true}
  >
    {state.message ? (
      <>
        <span>{state.message}</span>
        {state.visible && state.action ? (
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

const TOAST_FADE_MS = 200;

export const HealthToastProvider: React.FC<HealthToastProviderProps> = ({ children }) => {
  const [state, setState] = useState<HealthToastState>({ message: '', action: null, visible: false });
  const timerRef = useRef<number>(0);
  const clearTimerRef = useRef<number>(0);
  const actionRef = useRef<HealthToastAction | null>(null);

  useEffect(() => () => {
    window.clearTimeout(timerRef.current);
    window.clearTimeout(clearTimerRef.current);
  }, []);

  const dismissToast = useCallback(() => {
    window.clearTimeout(timerRef.current);
    window.clearTimeout(clearTimerRef.current);
    actionRef.current = null;
    setState((current) => ({ ...current, action: null, visible: false }));
    clearTimerRef.current = window.setTimeout(() => {
      setState({ message: '', action: null, visible: false });
    }, TOAST_FADE_MS);
  }, []);

  const showToast = useCallback((message: string, action?: HealthToastAction) => {
    window.clearTimeout(timerRef.current);
    window.clearTimeout(clearTimerRef.current);
    actionRef.current = action ?? null;
    setState({ message, action: action ?? null, visible: true });
    timerRef.current = window.setTimeout(() => {
      dismissToast();
    }, action ? 6000 : 3200);
  }, [dismissToast]);

  const value = useMemo(() => ({ showToast }), [showToast]);

  return (
    <HealthToastContext.Provider value={value}>
      {children}
      <HealthToast
        state={state}
        onActionRun={dismissToast}
      />
    </HealthToastContext.Provider>
  );
};

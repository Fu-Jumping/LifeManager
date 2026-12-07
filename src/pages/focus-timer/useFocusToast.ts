import React from 'react';

export interface UseFocusToastResult {
  toast: string | null;
  showToast: (message: string) => void;
}

/** 页内轻提示（原型 30168-30176：2200ms 自动消失，role="status" aria-live="polite"） */
export const useFocusToast = (): UseFocusToastResult => {
  const [toast, setToast] = React.useState<string | null>(null);
  const timerRef = React.useRef<number | null>(null);

  const showToast = React.useCallback((message: string) => {
    setToast(message);
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setToast(null);
    }, 2200);
  }, []);

  React.useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current);
  }, []);

  return { toast, showToast };
};

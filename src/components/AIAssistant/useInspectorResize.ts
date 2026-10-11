import { useCallback, useRef, useState } from 'react';

export interface UseInspectorResizeOptions {
  minPercent?: number;
  maxPercent?: number;
  initialPercent?: number;
}

export interface UseInspectorResizeResult {
  inspectorPercent: number;
  dragging: boolean;
  onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
}

/** 详情栏拖拽宽度：会话内记忆，min/max 夹逼；不持久化。 */
export const useInspectorResize = (
  options: UseInspectorResizeOptions = {},
): UseInspectorResizeResult => {
  const {
    minPercent = 22,
    maxPercent = 46,
    initialPercent = 34,
  } = options;

  const [inspectorPercent, setInspectorPercent] = useState(initialPercent);
  const [dragging, setDragging] = useState(false);
  const shellRef = useRef<HTMLElement | null>(null);

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    const shell = event.currentTarget.parentElement;
    if (!shell) {
      return;
    }

    shellRef.current = shell;
    setDragging(true);

    const shellRect = shell.getBoundingClientRect();
    const applyFromClientX = (clientX: number) => {
      const percent = ((shellRect.right - clientX) / shellRect.width) * 100;
      setInspectorPercent(Math.min(maxPercent, Math.max(minPercent, percent)));
    };
    applyFromClientX(event.clientX);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      applyFromClientX(moveEvent.clientX);
    };
    const handlePointerUp = () => {
      setDragging(false);
      shellRef.current = null;
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
  }, [maxPercent, minPercent]);

  return {
    inspectorPercent,
    dragging,
    onPointerDown,
  };
};

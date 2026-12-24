import { useCallback, useRef } from 'react';

export interface ActionLock {
  readonly isLocked: () => boolean;
  readonly run: <T>(task: () => Promise<T>) => Promise<{ skipped: true } | { skipped: false; value: T }>;
  readonly tryAcquire: () => boolean;
  readonly release: () => void;
}

export function createActionLock(): ActionLock {
  let locked = false;

  const tryAcquire = () => {
    if (locked) {
      return false;
    }
    locked = true;
    return true;
  };

  const release = () => {
    locked = false;
  };

  const run = async <T>(
    task: () => Promise<T>,
  ): Promise<{ skipped: true } | { skipped: false; value: T }> => {
    if (!tryAcquire()) {
      return { skipped: true };
    }
    try {
      const value = await task();
      return { skipped: false, value };
    } finally {
      release();
    }
  };

  return {
    isLocked: () => locked,
    tryAcquire,
    release,
    run,
  };
}

/**
 * 异步请求序号守卫：用于丢弃快速切换/连续刷新场景下的过期响应。
 */
export function useRequestSeq() {
  const seqRef = useRef(0);

  const next = useCallback(() => {
    seqRef.current += 1;
    return seqRef.current;
  }, []);

  const invalidate = useCallback(() => {
    seqRef.current += 1;
  }, []);

  const isLatest = useCallback((seq: number) => seq === seqRef.current, []);

  return {
    seqRef,
    next,
    invalidate,
    isLatest,
  };
}

/**
 * 确认弹窗单开守卫：避免快速连点叠出多层相同确认弹窗。
 */
export function useConfirmGuard() {
  const activeConfirmRef = useRef<{ destroy?: () => void } | null>(null);
  const openRef = useRef(false);

  const tryOpen = useCallback(() => {
    if (openRef.current) {
      return false;
    }
    openRef.current = true;
    return true;
  }, []);

  const attach = useCallback((handle: { destroy?: () => void } | null) => {
    activeConfirmRef.current = handle;
  }, []);

  const close = useCallback(() => {
    openRef.current = false;
    activeConfirmRef.current = null;
  }, []);

  const destroy = useCallback(() => {
    const current = activeConfirmRef.current;
    openRef.current = false;
    activeConfirmRef.current = null;
    current?.destroy?.();
  }, []);

  return {
    openRef,
    tryOpen,
    attach,
    close,
    destroy,
  };
}

export function isImeComposingEvent(event: {
  nativeEvent?: { isComposing?: boolean; keyCode?: number };
  isComposing?: boolean;
  keyCode?: number;
  key?: string;
}): boolean {
  return Boolean(
    event.isComposing
      || event.nativeEvent?.isComposing
      || event.nativeEvent?.keyCode === 229
      || event.keyCode === 229
      || event.key === 'Process',
  );
}

import React from 'react';
import { preloadFocusBackground } from './preloadFocusBackground';

export interface FocusBackgroundBackdropProps {
  /** 目标背景图 URL；空字符串或 null 表示纯纸面底。 */
  url: string | null | undefined;
}

const FADE_SETTLE_MS = 820;
const EXIT_SETTLE_MS = 560;
const REDUCED_SETTLE_MS = 160;
const RAF_FALLBACK_MS = 60;

const readPrefersReducedMotion = (): boolean => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

/**
 * 专注背景双层预解码交叉淡入淡出层（BUG-02）：
 * - 底层保留当前已落定图，新图离屏 Image.decode() 完成后才挂顶层交叉淡入；
 * - 任意切换/过渡/淡出期间用底色衬底盖住外层 element.style.backgroundImage，避免未解码闪烁；
 * - 照片 → 纯纸面执行柔和平滑淡出；
 * - 单调 requestId 取消过期请求，防止快速连点或短间隔轮播串台。
 */
export const FocusBackgroundBackdrop: React.FC<FocusBackgroundBackdropProps> = ({ url }) => {
  const normalizedUrl = url?.trim() || null;

  const [baseUrl, setBaseUrl] = React.useState<string | null>(normalizedUrl);
  const [incomingUrl, setIncomingUrl] = React.useState<string | null>(null);
  const [incomingVisible, setIncomingVisible] = React.useState(false);
  const [exitingUrl, setExitingUrl] = React.useState<string | null>(null);
  const [exitingActive, setExitingActive] = React.useState(false);

  const requestIdRef = React.useRef(0);
  const baseUrlRef = React.useRef<string | null>(baseUrl);
  const incomingUrlRef = React.useRef<string | null>(incomingUrl);
  const incomingVisibleRef = React.useRef<boolean>(incomingVisible);
  const exitingUrlRef = React.useRef<string | null>(exitingUrl);
  const mountedRef = React.useRef(true);
  const rafIdsRef = React.useRef<number[]>([]);
  const timersRef = React.useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const hasMountedRef = React.useRef(false);

  React.useLayoutEffect(() => {
    baseUrlRef.current = baseUrl;
    incomingUrlRef.current = incomingUrl;
    incomingVisibleRef.current = incomingVisible;
    exitingUrlRef.current = exitingUrl;
  }, [baseUrl, incomingUrl, incomingVisible, exitingUrl]);

  const clearScheduled = React.useCallback(() => {
    for (const rafId of rafIdsRef.current) {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    }
    rafIdsRef.current = [];
    for (const timer of timersRef.current) {
      clearTimeout(timer);
    }
    timersRef.current = [];
  }, []);

  React.useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      requestIdRef.current += 1;
      clearScheduled();
    };
  }, [clearScheduled]);

  React.useEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }

    const requestId = ++requestIdRef.current;
    clearScheduled();

    const reducedMotion = readPrefersReducedMotion();

    // 情况 1：照片 → 纯纸面
    if (!normalizedUrl) {
      const currentShown = (incomingVisibleRef.current && incomingUrlRef.current)
        ? incomingUrlRef.current
        : baseUrlRef.current;
      setIncomingUrl(null);
      setIncomingVisible(false);
      if (!currentShown) {
        setBaseUrl(null);
        setExitingUrl(null);
        setExitingActive(false);
        return;
      }
      setBaseUrl(null);
      setExitingUrl(currentShown);
      setExitingActive(false);

      const activateExit = () => {
        if (!mountedRef.current || requestId !== requestIdRef.current) return;
        setExitingActive(true);
      };

      if (typeof requestAnimationFrame === 'function') {
        const raf1 = requestAnimationFrame(() => {
          const raf2 = requestAnimationFrame(activateExit);
          rafIdsRef.current.push(raf2);
        });
        rafIdsRef.current.push(raf1);
      }
      const rafFallback = setTimeout(activateExit, RAF_FALLBACK_MS);
      const settleTimer = setTimeout(() => {
        if (!mountedRef.current || requestId !== requestIdRef.current) return;
        setExitingUrl(null);
        setExitingActive(false);
      }, reducedMotion ? REDUCED_SETTLE_MS : EXIT_SETTLE_MS);
      timersRef.current.push(rafFallback, settleTimer);
      return;
    }

    // 情况 2：目标与当前已落定图一致且无过渡
    if (normalizedUrl === baseUrlRef.current && !incomingUrlRef.current && !exitingUrlRef.current) {
      return;
    }

    // 情况 3：切换至新图片（A→B 或 纸面→B）——先清理可能残留的退出层，仅在顶层已开始淡入时才提升为底层，避免未显现图突闪
    if (exitingUrlRef.current) {
      setExitingUrl(null);
      setExitingActive(false);
    }

    const promotedBase = incomingVisibleRef.current ? incomingUrlRef.current : null;
    if (promotedBase) {
      setBaseUrl(promotedBase);
    }
    if (incomingUrlRef.current) {
      setIncomingUrl(null);
      setIncomingVisible(false);
    }

    if (normalizedUrl === (promotedBase ?? baseUrlRef.current)) {
      return;
    }

    void preloadFocusBackground(normalizedUrl)
      .then((ok) => {
        if (!mountedRef.current || requestId !== requestIdRef.current) return;
        if (!ok) {
          // 解码/加载失败：不挂载死层，保持既有底层画面不闪烁不卡死
          setIncomingUrl(null);
          setIncomingVisible(false);
          return;
        }

        setIncomingUrl(normalizedUrl);
        setIncomingVisible(false);

        const activateIncoming = () => {
          if (!mountedRef.current || requestId !== requestIdRef.current) return;
          setIncomingVisible(true);
        };

        if (typeof requestAnimationFrame === 'function') {
          const raf1 = requestAnimationFrame(() => {
            const raf2 = requestAnimationFrame(activateIncoming);
            rafIdsRef.current.push(raf2);
          });
          rafIdsRef.current.push(raf1);
        }
        const rafFallback = setTimeout(activateIncoming, RAF_FALLBACK_MS);
        const settleTimer = setTimeout(() => {
          if (!mountedRef.current || requestId !== requestIdRef.current) return;
          setBaseUrl(normalizedUrl);
          setIncomingUrl(null);
          setIncomingVisible(false);
        }, reducedMotion ? REDUCED_SETTLE_MS : FADE_SETTLE_MS);
        timersRef.current.push(rafFallback, settleTimer);
      });
  }, [clearScheduled, normalizedUrl]);

  const handleIncomingTransitionEnd = React.useCallback((event: React.TransitionEvent<HTMLDivElement>) => {
    if (event.propertyName !== 'opacity' || !incomingVisible || !incomingUrl) return;
    clearScheduled();
    setBaseUrl(incomingUrl);
    setIncomingUrl(null);
    setIncomingVisible(false);
  }, [clearScheduled, incomingUrl, incomingVisible]);

  const handleExitingTransitionEnd = React.useCallback((event: React.TransitionEvent<HTMLDivElement>) => {
    if (event.propertyName !== 'opacity' || !exitingActive || !exitingUrl) return;
    clearScheduled();
    setExitingUrl(null);
    setExitingActive(false);
  }, [clearScheduled, exitingActive, exitingUrl]);

  const occludeOuterBg = Boolean(normalizedUrl || baseUrl || incomingUrl || exitingUrl);

  return (
    <div
      className={`focus-bg-backdrop${occludeOuterBg ? ' is-active' : ''}`}
      data-testid="focus-bg-backdrop"
      aria-hidden="true"
    >
      {baseUrl ? (
        <div
          className="focus-bg-backdrop__layer is-base"
          data-testid="focus-bg-backdrop-base"
          data-bg-url={baseUrl}
          style={{ backgroundImage: `url("${baseUrl}")` }}
        />
      ) : null}
      {exitingUrl ? (
        <div
          className={`focus-bg-backdrop__layer is-exiting${exitingActive ? ' is-exit-active' : ''}`}
          data-testid="focus-bg-backdrop-exiting"
          data-bg-url={exitingUrl}
          style={{ backgroundImage: `url("${exitingUrl}")` }}
          onTransitionEnd={handleExitingTransitionEnd}
        />
      ) : null}
      {incomingUrl ? (
        <div
          className={`focus-bg-backdrop__layer is-incoming${incomingVisible ? ' is-visible' : ''}`}
          data-testid="focus-bg-backdrop-incoming"
          data-bg-url={incomingUrl}
          style={{ backgroundImage: `url("${incomingUrl}")` }}
          onTransitionEnd={handleIncomingTransitionEnd}
        />
      ) : null}
    </div>
  );
};

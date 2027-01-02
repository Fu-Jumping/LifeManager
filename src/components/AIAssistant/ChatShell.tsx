import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
  WheelEvent as ReactWheelEvent,
} from 'react';
import { Tooltip } from 'antd';
import { ArrowDownIcon } from './aiWorkbenchIcons';
import { paperFloatingPanelClassNames } from '../paper/paperFloatingPanel';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import {
  isHiddenOverlayElement,
  shouldDeferEscapeToHigherLayer,
} from './usePopoverPlacement';
import {
  LEFT_SIDEBAR_DEFAULT_WIDTH,
  LEFT_SIDEBAR_MAX_WIDTH,
  LEFT_SIDEBAR_MIN_WIDTH,
  RIGHT_INSPECTOR_DEFAULT_WIDTH,
  RIGHT_INSPECTOR_MAX_WIDTH,
  RIGHT_INSPECTOR_MIN_WIDTH,
  clampPaneWidth,
  computeEffectivePaneWidths,
  computeLeftSidebarMaxWidth,
  computeRightInspectorMaxWidth,
  readAIChatInspectorWidth,
  readAIChatSidebarWidth,
  writeAIChatInspectorWidth,
  writeAIChatSidebarWidth,
} from './workbenchPaneResize';

export interface ChatShellProps {
  /** 规格 AREA-03：全宽纸面顶栏内容。 */
  header: ReactNode;
  /** 左侧历史会话栏插槽（仅 workbench 模式传入，drawer 模式不渲染）。 */
  sidebar?: ReactNode;
  /** 左侧会话栏是否处于展开状态（供拖拽分隔条可见性与宽度守卫使用）。 */
  sidebarOpen?: boolean;
  /** 窄窗遮罩点击关闭左侧会话栏。 */
  onCloseSidebar?: () => void;
  /** 抽屉/窄窗遮罩点击关闭右侧详情栏。 */
  onCloseInspector?: () => void;
  /** 窄窗互斥自动收起左侧栏（不覆盖宽屏持久化偏好）。 */
  onTransientCloseSidebar?: () => void;
  /** 通知父层当前是否处于左右栏互斥的窄工作台态（< 960px）。 */
  onNarrowOverlayChange?: (isNarrowMutex: boolean) => void;
  /** 通知父层当前是否处于左会话栏覆盖抽屉态（<= 760px）。 */
  onSidebarOverlayChange?: (isSidebarOverlay: boolean) => void;
  /** 输入区弹层打开状态：开启时给弹层计算避让澄清坞的安全距离。 */
  composerPopoverOpen?: boolean;
  /** 顶栏下方反馈/撤销/跨日提示条插槽。 */
  notices?: ReactNode;
  /** 规格 AREA-04：对话流。 */
  stream: ReactNode;
  /** 规格 AREA-16/17：右栏（头部页签轨 + 详情面板），由 InspectorPanel 渲染。 */
  inspector: ReactNode;
  /** 规格 AREA-12/13：输入区。 */
  composer: ReactNode;
  /**
   * 输入框上方提问卡片（澄清 dock）插槽：两个 footer 分支都在 composer 之前渲染；
   * 不传或传 undefined 时不留任何空壳 DOM。
   */
  clarificationDock?: ReactNode;
  /** 规格 AREA-21：空会话启动态（派生区，位于居中输入框上方）。 */
  startup?: ReactNode;
  /** 空会话背景层（如交互式点阵软件图标）。 */
  startupBackground?: ReactNode;
  /** 空会话快捷入口区（位于居中输入框下方）。 */
  startupSuggestions?: ReactNode;
  isEmpty?: boolean;
  inspectorOpen: boolean;
  surfaceMode?: 'workbench' | 'drawer';
  onHeaderDoubleClick?: () => void;
  /** 滚动跟随信号（如消息数 + 忙碌态组合）：变化时若用户贴近底部则自动滚到底。 */
  scrollSignal?: string | number;
  /** 当前会话标识：切换会话时重置贴底跟随并隐藏回到底部浮标。 */
  sessionKey?: string | null;
  /** 最新用户消息标识：发出新消息时重新启用自动滚到底。 */
  latestUserMessageId?: string | null;
}

type ResizeSide = 'left' | 'right';

/** 距底不超过该值视为「贴近底部」，自动跟随；用户主动上翻后不再强制拉回。 */
const NEAR_BOTTOM_THRESHOLD = 120;
/** 距顶超过该像素视为上方仍有内容，激活对话流顶部透明羽化遮罩。 */
const FADE_TOP_THRESHOLD = 8;
/** 距底超过该像素视为下方仍有内容，激活对话流底部透明羽化遮罩。 */
const FADE_BOTTOM_THRESHOLD = 8;
/** 用户主动解除贴底后，必须回到底部该像素以内才重新启用自动贴底。 */
const REARM_BOTTOM_THRESHOLD = 24;
const KEYBOARD_RESIZE_STEP = 16;
const KEYBOARD_RESIZE_STEP_FAST = 32;
const NARROW_OVERLAY_MEDIA_QUERY = '(max-width: 900px)';
const INSPECTOR_OVERLAY_MEDIA_QUERY = '(max-width: 959px)';
const BOTH_OVERLAY_MAX_WIDTH = 900;
const INSPECTOR_OVERLAY_MAX_WIDTH = 960;
const scrollBottomTooltipClassNames = { root: paperFloatingPanelClassNames.tooltip };

const readNarrowOverlayMatches = (): boolean => (
  typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia(NARROW_OVERLAY_MEDIA_QUERY).matches
);

const readInspectorOverlayMatches = (): boolean => (
  typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia(INSPECTOR_OVERLAY_MEDIA_QUERY).matches
);

/** 三段纸面工作台壳层——顶栏贯通全宽并预留右上角窗口控制安全距，下方左会话栏 + 中对话流 + 右工作台。 */
export const ChatShell = ({
  header,
  sidebar,
  sidebarOpen = true,
  onCloseSidebar,
  onCloseInspector,
  onTransientCloseSidebar,
  onNarrowOverlayChange,
  onSidebarOverlayChange,
  composerPopoverOpen = false,
  notices,
  stream,
  inspector,
  composer,
  clarificationDock,
  startup,
  startupBackground,
  startupSuggestions,
  isEmpty = false,
  inspectorOpen,
  surfaceMode = 'workbench',
  onHeaderDoubleClick,
  scrollSignal,
  sessionKey,
  latestUserMessageId,
}: ChatShellProps) => {
  const workspaceRef = useRef<HTMLElement | null>(null);
  const streamRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const dockWrapRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const prevScrollTopRef = useRef(0);
  const prevScrollHeightRef = useRef(0);
  const userUnlockedScrollRef = useRef(false);
  const scrollRafRef = useRef<number | null>(null);
  const [scrolledUp, setScrolledUp] = useState(false);
  const [hasMoreAbove, setHasMoreAbove] = useState(false);
  const [hasMoreBelow, setHasMoreBelow] = useState(false);
  const [popoverClearance, setPopoverClearance] = useState(10);

  const [sidebarWidth, setSidebarWidth] = useState<number>(() => readAIChatSidebarWidth());
  const [inspectorWidth, setInspectorWidth] = useState<number>(() => readAIChatInspectorWidth());
  const [resizingSide, setResizingSide] = useState<ResizeSide | null>(null);
  const [bodyWidth, setBodyWidth] = useState<number>(0);
  const [layoutReady, setLayoutReady] = useState<boolean>(false);
  const [isNarrowOverlay, setIsNarrowOverlay] = useState<boolean>(readNarrowOverlayMatches);
  const [isInspectorOverlayMedia, setIsInspectorOverlayMedia] = useState<boolean>(readInspectorOverlayMatches);

  const isLeftVisible = Boolean(sidebar) && sidebarOpen;
  const isNarrowMutex =
    surfaceMode !== 'drawer'
    && (bodyWidth > 0 ? bodyWidth < INSPECTOR_OVERLAY_MAX_WIDTH : isNarrowOverlay || isInspectorOverlayMedia);
  const isSidebarOverlay =
    surfaceMode !== 'drawer'
    && (bodyWidth > 0 ? bodyWidth <= BOTH_OVERLAY_MAX_WIDTH : isNarrowOverlay);

  const overlayMode: 'none' | 'inspector' | 'both' =
    surfaceMode === 'drawer'
      ? 'none'
      : bodyWidth > 0
        ? bodyWidth <= BOTH_OVERLAY_MAX_WIDTH
          ? 'both'
          : bodyWidth < INSPECTOR_OVERLAY_MAX_WIDTH && inspectorOpen
            ? 'inspector'
            : 'none'
        : isNarrowOverlay
          ? 'both'
          : isInspectorOverlayMedia && isLeftVisible && inspectorOpen
            ? 'inspector'
            : 'none';

  useLayoutEffect(() => {
    onNarrowOverlayChange?.(isNarrowMutex);
  }, [isNarrowMutex, onNarrowOverlayChange]);

  useLayoutEffect(() => {
    onSidebarOverlayChange?.(isSidebarOverlay);
  }, [isSidebarOverlay, onSidebarOverlayChange]);

  useEffect(() => {
    if (bodyWidth <= 0 || !isNarrowMutex || !isLeftVisible || !inspectorOpen) {
      return;
    }
    onTransientCloseSidebar?.();
  }, [bodyWidth, inspectorOpen, isLeftVisible, isNarrowMutex, onTransientCloseSidebar]);

  const effectivePaneWidths =
    surfaceMode === 'drawer' || overlayMode === 'both'
      ? { leftWidth: sidebarWidth, rightWidth: inspectorWidth }
      : computeEffectivePaneWidths({
          containerWidth: bodyWidth,
          leftOpen: isLeftVisible,
          rightOpen: overlayMode === 'inspector' ? false : inspectorOpen,
          preferredLeftWidth: sidebarWidth,
          preferredRightWidth: inspectorWidth,
        });

  const sidebarWidthRef = useRef(sidebarWidth);
  const inspectorWidthRef = useRef(inspectorWidth);
  const effectiveLeftWidthRef = useRef(effectivePaneWidths.leftWidth);
  const effectiveRightWidthRef = useRef(effectivePaneWidths.rightWidth);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    sidebarWidthRef.current = sidebarWidth;
    inspectorWidthRef.current = inspectorWidth;
    effectiveLeftWidthRef.current = effectivePaneWidths.leftWidth;
    effectiveRightWidthRef.current = effectivePaneWidths.rightWidth;
  }, [sidebarWidth, inspectorWidth, effectivePaneWidths.leftWidth, effectivePaneWidths.rightWidth]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mql = window.matchMedia(NARROW_OVERLAY_MEDIA_QUERY);
    const inspectorMql = window.matchMedia(INSPECTOR_OVERLAY_MEDIA_QUERY);
    const syncOverlay = (event?: MediaQueryListEvent) => {
      setIsNarrowOverlay(typeof event?.matches === 'boolean' ? event.matches : mql.matches);
    };
    const syncInspectorOverlay = (event?: MediaQueryListEvent) => {
      setIsInspectorOverlayMedia(typeof event?.matches === 'boolean' ? event.matches : inspectorMql.matches);
    };
    syncOverlay();
    syncInspectorOverlay();
    if (typeof mql.addEventListener === 'function') {
      mql.addEventListener('change', syncOverlay);
      inspectorMql.addEventListener?.('change', syncInspectorOverlay);
      return () => {
        mql.removeEventListener('change', syncOverlay);
        inspectorMql.removeEventListener?.('change', syncInspectorOverlay);
      };
    }
    if (typeof mql.addListener === 'function') {
      mql.addListener(syncOverlay);
      inspectorMql.addListener?.(syncInspectorOverlay);
      return () => {
        mql.removeListener(syncOverlay);
        inspectorMql.removeListener?.(syncInspectorOverlay);
      };
    }
    return undefined;
  }, []);

  useLayoutEffect(() => {
    const bodyEl = bodyRef.current;
    if (!bodyEl) {
      return;
    }
    const readBodyWidth = () => Math.floor(bodyEl.getBoundingClientRect().width);
    const updateBodyWidth = (rawWidth?: number) => {
      const nextWidth = typeof rawWidth === 'number' && rawWidth > 0
        ? Math.floor(rawWidth)
        : readBodyWidth();
      setBodyWidth((current) => (current === nextWidth ? current : nextWidth));
    };
    const handleWindowResize = () => updateBodyWidth();
    updateBodyWidth();
    window.addEventListener('resize', handleWindowResize);
    if (typeof ResizeObserver === 'undefined') {
      return () => window.removeEventListener('resize', handleWindowResize);
    }
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const entryWidth = entry?.borderBoxSize?.[0]?.inlineSize ?? entry?.contentRect?.width;
      updateBodyWidth(entryWidth);
    });
    observer.observe(bodyEl);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', handleWindowResize);
    };
  }, []);

  useEffect(() => {
    if (layoutReady || bodyWidth <= 0) {
      return undefined;
    }
    if (typeof requestAnimationFrame !== 'function') {
      setLayoutReady(true);
      return undefined;
    }
    let cancelled = false;
    const rafId = requestAnimationFrame(() => {
      if (!cancelled) {
        setLayoutReady(true);
      }
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame?.(rafId);
    };
  }, [bodyWidth, layoutReady]);

  const getResizeSpec = useCallback((side: ResizeSide, containerWidth: number) => {
    if (side === 'left') {
      return {
        min: LEFT_SIDEBAR_MIN_WIDTH,
        max: computeLeftSidebarMaxWidth(
          containerWidth,
          inspectorOpen && overlayMode === 'none' ? effectiveRightWidthRef.current : 0,
        ),
        defaultWidth: LEFT_SIDEBAR_DEFAULT_WIDTH,
        applyWidth: (next: number) => {
          sidebarWidthRef.current = next;
          setSidebarWidth(next);
        },
        persistWidth: writeAIChatSidebarWidth,
      };
    }

    return {
      min: RIGHT_INSPECTOR_MIN_WIDTH,
      max: computeRightInspectorMaxWidth(
        containerWidth,
        isLeftVisible ? effectiveLeftWidthRef.current : 0,
      ),
      defaultWidth: RIGHT_INSPECTOR_DEFAULT_WIDTH,
      applyWidth: (next: number) => {
        inspectorWidthRef.current = next;
        setInspectorWidth(next);
      },
      persistWidth: writeAIChatInspectorWidth,
    };
  }, [inspectorOpen, isLeftVisible, overlayMode]);

  const cancelPendingScrollFrame = useCallback(() => {
    if (scrollRafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(scrollRafRef.current);
    }
    scrollRafRef.current = null;
  }, []);

  const syncEdgeFades = useCallback(() => {
    const node = streamRef.current;
    if (!node) {
      prevScrollHeightRef.current = 0;
      setHasMoreAbove(false);
      setHasMoreBelow(false);
      setScrolledUp(false);
      return;
    }
    const isScrollable = node.scrollHeight > node.clientHeight;
    const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
    const contentShrunk = node.scrollHeight < prevScrollHeightRef.current;
    prevScrollHeightRef.current = node.scrollHeight;
    // STR-14：内容变短（如思考块折叠或 replace-final-reply）但仍可滚动且已落回距底 <= 24px 时自动复位贴底；
    // 仅内容高度未缩短时（如触控板微弱上滚 10px）维持用户主动解除贴底状态，不抢滚动。
    if (!isScrollable || (contentShrunk && distanceFromBottom <= REARM_BOTTOM_THRESHOLD)) {
      userUnlockedScrollRef.current = false;
      nearBottomRef.current = true;
      setScrolledUp(false);
    }
    setHasMoreAbove(node.scrollTop > FADE_TOP_THRESHOLD && isScrollable);
    setHasMoreBelow(distanceFromBottom > FADE_BOTTOM_THRESHOLD && isScrollable);
  }, []);

  useEffect(() => () => {
    dragCleanupRef.current?.();
    cancelPendingScrollFrame();
  }, [cancelPendingScrollFrame]);

  const scrollToBottom = useCallback(() => {
    cancelPendingScrollFrame();
    userUnlockedScrollRef.current = false;
    nearBottomRef.current = true;
    const node = streamRef.current;
    if (!node) {
      prevScrollTopRef.current = 0;
      setHasMoreAbove(false);
      setHasMoreBelow(false);
      return;
    }
    node.scrollTop = node.scrollHeight;
    prevScrollTopRef.current = node.scrollTop;
    syncEdgeFades();
  }, [cancelPendingScrollFrame, syncEdgeFades]);

  const scheduleScrollToBottom = useCallback(() => {
    if (typeof requestAnimationFrame !== 'function') {
      scrollToBottom();
      return;
    }
    if (scrollRafRef.current !== null) {
      return;
    }
    let ranSync = false;
    const rafId = requestAnimationFrame(() => {
      ranSync = true;
      scrollRafRef.current = null;
      const node = streamRef.current;
      if (!node) {
        return;
      }
      if (nearBottomRef.current && !userUnlockedScrollRef.current) {
        node.scrollTop = node.scrollHeight;
        prevScrollTopRef.current = node.scrollTop;
      }
      syncEdgeFades();
    });
    if (!ranSync) {
      scrollRafRef.current = rafId;
    }
  }, [scrollToBottom, syncEdgeFades]);

  const handleStreamWheel = useCallback((event: ReactWheelEvent<HTMLElement>) => {
    const node = streamRef.current;
    if (!node || node.scrollHeight <= node.clientHeight) {
      return;
    }
    if (event.deltaY > 0) {
      if (userUnlockedScrollRef.current) {
        const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
        if (distanceFromBottom <= REARM_BOTTOM_THRESHOLD) {
          userUnlockedScrollRef.current = false;
          nearBottomRef.current = true;
          setScrolledUp(false);
        }
      }
      return;
    }
    if (event.deltaY >= 0) {
      return;
    }
    // 忽略由内层可滚动容器（如长代码块、展开的思考区）自行消化的向上滚轮，避免误解除主对话流贴底。
    let cursor: HTMLElement | null = event.target instanceof HTMLElement
      ? event.target
      : (event.target instanceof Node ? event.target.parentElement : null);
    while (cursor && cursor !== node) {
      if (cursor.scrollHeight > cursor.clientHeight && cursor.scrollTop > 0) {
        return;
      }
      cursor = cursor.parentElement;
    }
    userUnlockedScrollRef.current = true;
    nearBottomRef.current = false;
    cancelPendingScrollFrame();
    setScrolledUp(true);
    syncEdgeFades();
  }, [cancelPendingScrollFrame, syncEdgeFades]);

  const handleStreamScroll = useCallback(() => {
    const node = streamRef.current;
    if (!node) {
      return;
    }
    const isScrollable = node.scrollHeight > node.clientHeight;
    const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
    const prevScrollTop = prevScrollTopRef.current;
    const scrollingDown = node.scrollTop > prevScrollTop;
    prevScrollHeightRef.current = node.scrollHeight;

    // STR-15：将慢速上拖阈值从 2px 放宽至 0.5px，避免缓慢拖滚滑块（<= 2px）被误判回拉底部。
    if (node.scrollTop < prevScrollTop - 0.5 && distanceFromBottom > REARM_BOTTOM_THRESHOLD) {
      userUnlockedScrollRef.current = true;
      nearBottomRef.current = false;
      cancelPendingScrollFrame();
    }
    prevScrollTopRef.current = node.scrollTop;

    if (!isScrollable) {
      userUnlockedScrollRef.current = false;
      nearBottomRef.current = true;
    } else if (userUnlockedScrollRef.current) {
      if (scrollingDown && distanceFromBottom <= REARM_BOTTOM_THRESHOLD) {
        userUnlockedScrollRef.current = false;
        nearBottomRef.current = true;
      }
    } else {
      nearBottomRef.current = distanceFromBottom <= NEAR_BOTTOM_THRESHOLD;
    }

    setScrolledUp(!nearBottomRef.current && isScrollable);
    setHasMoreAbove(node.scrollTop > FADE_TOP_THRESHOLD && isScrollable);
    setHasMoreBelow(distanceFromBottom > FADE_BOTTOM_THRESHOLD && isScrollable);
  }, [cancelPendingScrollFrame]);

  useEffect(() => {
    userUnlockedScrollRef.current = false;
    nearBottomRef.current = true;
    setScrolledUp(false);
    if (isEmpty) {
      cancelPendingScrollFrame();
      prevScrollTopRef.current = 0;
      setHasMoreAbove(false);
      setHasMoreBelow(false);
      return;
    }
    scrollToBottom();
    const node = streamRef.current;
    prevScrollTopRef.current = node ? node.scrollTop : 0;
    syncEdgeFades();
  }, [sessionKey, latestUserMessageId, isEmpty, scrollToBottom, syncEdgeFades, cancelPendingScrollFrame]);

  useEffect(() => {
    if (isEmpty) {
      return;
    }
    if (nearBottomRef.current) {
      scheduleScrollToBottom();
    } else {
      syncEdgeFades();
    }
  }, [scrollSignal, isEmpty, scheduleScrollToBottom, syncEdgeFades]);

  useEffect(() => {
    if (isEmpty) {
      return;
    }
    const node = streamRef.current;
    if (!node) {
      return;
    }
    syncEdgeFades();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (nearBottomRef.current && !userUnlockedScrollRef.current) {
        scheduleScrollToBottom();
      } else {
        syncEdgeFades();
      }
    });
    observer.observe(node);
    let observedChild: Element | null = node.firstElementChild;
    if (observedChild instanceof Element) {
      observer.observe(observedChild);
    }
    let mutationObserver: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined') {
      mutationObserver = new MutationObserver(() => {
        const nextChild = node.firstElementChild;
        if (nextChild === observedChild) {
          return;
        }
        if (observedChild instanceof Element) {
          observer.unobserve(observedChild);
        }
        observedChild = nextChild instanceof Element ? nextChild : null;
        if (observedChild) {
          observer.observe(observedChild);
        }
        if (nearBottomRef.current && !userUnlockedScrollRef.current) {
          scheduleScrollToBottom();
        } else {
          syncEdgeFades();
        }
      });
      mutationObserver.observe(node, { childList: true });
    }
    return () => {
      mutationObserver?.disconnect();
      observer.disconnect();
    };
  }, [isEmpty, scheduleScrollToBottom, syncEdgeFades]);

  useEffect(() => {
    if (overlayMode === 'none' || (!inspectorOpen && !isLeftVisible)) {
      return undefined;
    }
    const handleOverlayEsc = (event: KeyboardEvent) => {
      if (
        event.key !== 'Escape'
        || event.defaultPrevented
        || event.isComposing
        || isImeComposingEvent(event)
      ) {
        return;
      }
      if (composerPopoverOpen) {
        return;
      }
      if (
        shouldDeferEscapeToHigherLayer(event, workspaceRef.current, {
          deferToContainedDialogs: true,
        })
      ) {
        return;
      }
      const openPopovers = document.querySelectorAll(
        '.aiwb-composer-menu, .aiwb-model-menu, .aiwb-effort-menu',
      );
      for (const pop of openPopovers) {
        if (pop instanceof HTMLElement && !isHiddenOverlayElement(pop)) {
          return;
        }
      }
      if (inspectorOpen && onCloseInspector) {
        event.preventDefault();
        onCloseInspector();
        return;
      }
      if (overlayMode === 'both' && isLeftVisible && onCloseSidebar) {
        event.preventDefault();
        onCloseSidebar();
      }
    };
    window.addEventListener('keydown', handleOverlayEsc);
    return () => window.removeEventListener('keydown', handleOverlayEsc);
  }, [composerPopoverOpen, inspectorOpen, isLeftVisible, onCloseInspector, onCloseSidebar, overlayMode]);

  const handleHeaderDoubleClick = (event: React.MouseEvent<HTMLElement>) => {
    if (surfaceMode === 'drawer' || !onHeaderDoubleClick) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (
      target?.closest(
        'button, a, input, textarea, select, [role="button"], [role="tab"], [role="dialog"], .aiwb-header-pill, .aiwb-header-status',
      )
    ) {
      return;
    }
    onHeaderDoubleClick();
  };

  const startResize = useCallback((side: ResizeSide, event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button > 0) {
      return;
    }
    if ((side === 'left' && !isLeftVisible) || (side === 'right' && !inspectorOpen)) {
      return;
    }

    event.preventDefault();
    dragCleanupRef.current?.();

    const pointerId = event.pointerId;
    const hasPointerId = typeof pointerId === 'number' && Number.isFinite(pointerId);
    const captureTarget = event.currentTarget;
    if (hasPointerId) {
      try {
        captureTarget.setPointerCapture?.(pointerId);
      } catch {
        // 忽略不支持指针捕获的测试环境
      }
    }
    const startX = event.clientX;
    const containerWidth = bodyRef.current?.getBoundingClientRect().width ?? 0;
    const startWidth = side === 'left'
      ? effectiveLeftWidthRef.current
      : effectiveRightWidthRef.current;
    let latestWidth = startWidth;
    let moved = false;
    let pendingRafId: number | null = null;
    let hasPendingMove = false;
    let cleanedUp = false;

    setResizingSide(side);

    const flushPendingWidth = () => {
      pendingRafId = null;
      if (cleanedUp || !hasPendingMove) {
        return;
      }
      hasPendingMove = false;
      getResizeSpec(side, containerWidth).applyWidth(latestWidth);
    };

    const handlePointerMove = (moveEvent: PointerEvent) => {
      if (hasPointerId && typeof moveEvent.pointerId === 'number' && moveEvent.pointerId !== pointerId) {
        return;
      }
      const delta = moveEvent.clientX - startX;
      if (delta === 0) {
        return;
      }
      moved = true;
      const rawWidth = side === 'left' ? startWidth + delta : startWidth - delta;
      const { min, max } = getResizeSpec(side, containerWidth);
      latestWidth = clampPaneWidth(rawWidth, min, max);
      hasPendingMove = true;
      if (typeof requestAnimationFrame === 'function') {
        if (pendingRafId === null) {
          let ranSync = false;
          const rafId = requestAnimationFrame(() => {
            ranSync = true;
            flushPendingWidth();
          });
          if (!ranSync) {
            pendingRafId = rafId;
          }
        }
      } else {
        flushPendingWidth();
      }
    };

    const cleanup = (shouldPersist: boolean) => {
      cleanedUp = true;
      if (pendingRafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(pendingRafId);
      }
      pendingRafId = null;
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      if (hasPointerId) {
        try {
          captureTarget.releasePointerCapture?.(pointerId);
        } catch {
          // 忽略已释放或不支持的环境
        }
      }
      dragCleanupRef.current = null;
      setResizingSide(null);
      if (shouldPersist && moved) {
        const spec = getResizeSpec(side, containerWidth);
        if (hasPendingMove) {
          hasPendingMove = false;
          spec.applyWidth(latestWidth);
        }
        spec.persistWidth(latestWidth);
      } else if (!shouldPersist && moved) {
        hasPendingMove = false;
        getResizeSpec(side, containerWidth).applyWidth(startWidth);
      }
    };

    const handlePointerUp = (upEvent: PointerEvent) => {
      if (hasPointerId && typeof upEvent.pointerId === 'number' && upEvent.pointerId !== pointerId) {
        return;
      }
      cleanup(true);
    };
    const handlePointerCancel = (cancelEvent: PointerEvent) => {
      if (hasPointerId && typeof cancelEvent.pointerId === 'number' && cancelEvent.pointerId !== pointerId) {
        return;
      }
      cleanup(false);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    dragCleanupRef.current = () => cleanup(false);
  }, [getResizeSpec, inspectorOpen, isLeftVisible]);

  const resetWidth = useCallback((side: ResizeSide) => {
    const containerWidth = bodyRef.current?.getBoundingClientRect().width ?? 0;
    const spec = getResizeSpec(side, containerWidth);
    const nextWidth = clampPaneWidth(spec.defaultWidth, spec.min, spec.max);
    spec.applyWidth(nextWidth);
    spec.persistWidth(nextWidth);
  }, [getResizeSpec]);

  const handleResizerKeyDown = useCallback((
    side: ResizeSide,
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    if ((side === 'left' && !isLeftVisible) || (side === 'right' && !inspectorOpen)) {
      return;
    }

    const step = event.shiftKey ? KEYBOARD_RESIZE_STEP_FAST : KEYBOARD_RESIZE_STEP;
    const containerWidth = bodyRef.current?.getBoundingClientRect().width ?? 0;
    const spec = getResizeSpec(side, containerWidth);
    const currentWidth = side === 'left'
      ? effectiveLeftWidthRef.current
      : effectiveRightWidthRef.current;

    let rawTarget: number | null = null;
    if (event.key === 'ArrowLeft') {
      rawTarget = side === 'left' ? currentWidth - step : currentWidth + step;
    } else if (event.key === 'ArrowRight') {
      rawTarget = side === 'left' ? currentWidth + step : currentWidth - step;
    } else if (event.key === 'Home') {
      rawTarget = spec.min;
    } else if (event.key === 'End') {
      rawTarget = spec.max;
    }

    if (rawTarget === null) {
      return;
    }

    event.preventDefault();
    const nextWidth = clampPaneWidth(rawTarget, spec.min, spec.max);
    spec.applyWidth(nextWidth);
    spec.persistWidth(nextWidth);
  }, [getResizeSpec, inspectorOpen, isLeftVisible]);

  useLayoutEffect(() => {
    if (!clarificationDock || !composerPopoverOpen) {
      setPopoverClearance(10);
      return;
    }
    const dockEl = dockWrapRef.current;
    if (!dockEl) {
      setPopoverClearance(10);
      return;
    }
    const zoneEl = dockEl.parentElement;
    const composerEl = zoneEl?.querySelector<HTMLElement>('.aiwb-composer') ?? null;
    const updateClearance = () => {
      const dockRect = dockEl.getBoundingClientRect();
      const pillsEl = zoneEl?.querySelector<HTMLElement>('.aiwb-composer__pills');
      const pillsRect = pillsEl?.getBoundingClientRect();
      if (pillsRect && pillsRect.top > dockRect.top && dockRect.height > 0) {
        setPopoverClearance(Math.ceil(pillsRect.top - dockRect.top) + 8);
        return;
      }
      const h = Math.ceil(dockRect.height);
      setPopoverClearance(h > 0 ? h + 14 : 10);
    };
    updateClearance();
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(updateClearance);
    observer.observe(dockEl);
    if (composerEl) {
      observer.observe(composerEl);
    }
    return () => observer.disconnect();
  }, [clarificationDock, composerPopoverOpen]);

  const bodyStyle = {
    '--aiwb-sidebar-width': `${effectivePaneWidths.leftWidth}px`,
    '--aiwb-inspector-width': `${effectivePaneWidths.rightWidth}px`,
  } as CSSProperties;

  const composerZoneStyle = {
    '--aiwb-popover-clearance': `${popoverClearance}px`,
  } as CSSProperties;

  const renderFooter = (isStartup: boolean) => (
    <footer
      className={isStartup ? 'aiwb-composer-zone aiwb-composer-zone--startup' : 'aiwb-composer-zone'}
      aria-label="输入区"
      data-testid="ai-chat-composer"
      data-has-dock={clarificationDock ? 'true' : undefined}
      data-popover-open={composerPopoverOpen ? 'true' : undefined}
      style={composerZoneStyle}
    >
      {clarificationDock ? (
        <div ref={dockWrapRef} className="aiwb-dock-slot">
          {clarificationDock}
        </div>
      ) : null}
      {composer}
    </footer>
  );

  const leftMaxWidth = bodyWidth > 0
    ? computeLeftSidebarMaxWidth(
        bodyWidth,
        inspectorOpen && overlayMode === 'none' ? effectivePaneWidths.rightWidth : 0,
      )
    : LEFT_SIDEBAR_MAX_WIDTH;
  const rightMaxWidth = bodyWidth > 0
    ? computeRightInspectorMaxWidth(
        bodyWidth,
        isLeftVisible ? effectivePaneWidths.leftWidth : 0,
      )
    : RIGHT_INSPECTOR_MAX_WIDTH;

  return (
    <section
      ref={workspaceRef}
      className="aiwb-workspace"
      aria-label="AI 对话工作台"
      data-inspector-open={inspectorOpen}
      data-sidebar-open={isLeftVisible}
      data-surface-mode={surfaceMode}
      data-overlay-mode={overlayMode}
    >
      <header
        className="aiwb-header"
        data-testid="ai-chat-topbar"
        onDoubleClick={handleHeaderDoubleClick}
      >
        {header}
      </header>
      {notices}
      <div
        ref={bodyRef}
        className="aiwb-workbench-body"
        data-overlay-mode={overlayMode}
        data-layout-ready={layoutReady ? 'true' : 'false'}
        data-resizing={resizingSide ? 'true' : undefined}
        style={bodyStyle}
      >
        {inspectorOpen ? (
          <div
            className="aiwb-pane-backdrop aiwb-pane-backdrop--inspector"
            data-testid="ai-inspector-backdrop"
            aria-hidden="true"
            onClick={onCloseInspector}
          />
        ) : isLeftVisible ? (
          <div
            className="aiwb-pane-backdrop aiwb-pane-backdrop--sidebar"
            data-testid="ai-sidebar-backdrop"
            aria-hidden="true"
            onClick={onCloseSidebar}
          />
        ) : null}
        {sidebar}
        {sidebar ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="调整左侧会话栏宽度"
            aria-valuemin={LEFT_SIDEBAR_MIN_WIDTH}
            aria-valuemax={leftMaxWidth}
            aria-valuenow={effectivePaneWidths.leftWidth}
            tabIndex={sidebarOpen ? 0 : -1}
            className="aiwb-resizer aiwb-resizer--left"
            data-testid="ai-sidebar-resizer"
            data-visible={sidebarOpen}
            data-dragging={resizingSide === 'left' || undefined}
            title="拖拽调整左侧栏宽度（双击恢复默认）"
            onPointerDown={(event) => startResize('left', event)}
            onDoubleClick={() => resetWidth('left')}
            onKeyDown={(event) => handleResizerKeyDown('left', event)}
          />
        ) : null}
        <div
          className="aiwb-workspace__main"
          data-popover-open={composerPopoverOpen ? 'true' : undefined}
        >
          {isEmpty ? (
            <div className="aiwb-startup-shell">
              {startupBackground}
              <div className="aiwb-startup-scroll aiwb-scroll">
                <div className="aiwb-startup-stage">
                  <div className="aiwb-startup-center">
                    {startup}
                  </div>
                  {renderFooter(true)}
                  {startupSuggestions ? (
                    <div className="aiwb-startup-suggestions">
                      {startupSuggestions}
                    </div>
                  ) : null}
                </div>
              </div>
            </div>
          ) : (
            <>
              <div className="aiwb-stream-wrap">
                <main
                  ref={streamRef}
                  className="aiwb-stream aiwb-scroll"
                  aria-label="对话流"
                  data-testid="ai-chat-stream"
                  data-fade-top={hasMoreAbove ? 'true' : undefined}
                  data-fade-bottom={hasMoreBelow ? 'true' : undefined}
                  onScroll={handleStreamScroll}
                  onWheel={handleStreamWheel}
                >
                  {stream}
                </main>
                {scrolledUp ? (
                  <div className="aiwb-scroll-bottom-slot">
                    <Tooltip
                      title="回到底部"
                      placement="top"
                      mouseEnterDelay={0.18}
                      classNames={scrollBottomTooltipClassNames}
                    >
                      <button
                        type="button"
                        className="aiwb-scroll-bottom"
                        aria-label="回到底部"
                        data-testid="ai-chat-scroll-bottom"
                        onClick={() => {
                          nearBottomRef.current = true;
                          setScrolledUp(false);
                          scrollToBottom();
                        }}
                      >
                        <ArrowDownIcon size={15} strokeWidth={2.2} />
                      </button>
                    </Tooltip>
                  </div>
                ) : null}
              </div>
              {renderFooter(false)}
            </>
          )}
        </div>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整右侧边栏宽度"
          aria-valuemin={RIGHT_INSPECTOR_MIN_WIDTH}
          aria-valuemax={rightMaxWidth}
          aria-valuenow={effectivePaneWidths.rightWidth}
          tabIndex={inspectorOpen ? 0 : -1}
          className="aiwb-resizer aiwb-resizer--right"
          data-testid="ai-inspector-resizer"
          data-visible={inspectorOpen}
          data-dragging={resizingSide === 'right' || undefined}
          title="拖拽调整右侧栏宽度（双击恢复默认）"
          onPointerDown={(event) => startResize('right', event)}
          onDoubleClick={() => resetWidth('right')}
          onKeyDown={(event) => handleResizerKeyDown('right', event)}
        />
        <aside
          className="aiwb-aside"
          aria-label="详情栏"
          data-testid="ai-chat-inspector"
          data-open={inspectorOpen}
        >
          {inspector}
        </aside>
      </div>
    </section>
  );
};

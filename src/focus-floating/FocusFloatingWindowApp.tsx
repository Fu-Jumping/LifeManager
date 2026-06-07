import React from 'react';
import dayjs from 'dayjs';
import { ExternalLink, Pause, Play, X } from 'lucide-react';
import { useFocusSessionBridge } from '../pages/focus-timer/useFocusSessionBridge';
import {
  buildFocusTimeDisplay,
  normalizeFocusDisplaySettings,
} from '../pages/focus-timer/focusDisplaySettings';
import {
  buildFocusFloatingResponsiveMetrics,
  DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS,
  normalizeFocusFloatingDisplaySettings,
} from './focusFloatingDisplaySettings';
import {
  FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR,
  FOCUS_FLOATING_WINDOW_CORNER_RADIUS,
} from './focusFloatingWindowChrome';
import { subscribeFocusCompletionReminder } from '../services/focusCompletionReminder';
import { readSettingsSnapshot } from '../services/settingsSnapshot';
import type {
  AppSettings,
  FocusDisplaySettings,
  FocusFloatingDisplaySettings,
  FocusFloatingResizeEdge,
  FocusFloatingWindowDelta,
  FocusFloatingWindowResizeDelta,
} from '../types';
import './FocusFloatingWindowApp.css';

const RING_SIZE = 86;
const RING_STROKE = 6;
const RING_RADIUS = (RING_SIZE - RING_STROKE) / 2;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const COMPLETION_NOTICE_DURATION_MS = 2200;
const RESIZE_EDGES: FocusFloatingResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'];
const RESIZE_EDGE_HIT_SIZE = 36;
const RESIZE_CORNER_INLINE_HIT_SIZE = 56;
const RESIZE_CORNER_BLOCK_MAX_HIT_SIZE = 56;
const RESIZE_CORNER_BLOCK_HEIGHT_RATIO = 0.48;
const RESIZE_CURSOR_BY_EDGE: Record<FocusFloatingResizeEdge, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize',
};

const clampProgress = (value: number): number =>
  Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));

const getTargetLabel = (selection: ReturnType<typeof useFocusSessionBridge>['snapshot']['selection']) => {
  const label = selection?.label?.trim();
  return label || '选择专注内容';
};

const getPrimaryButtonMeta = (
  status: ReturnType<typeof useFocusSessionBridge>['snapshot']['status'],
) => {
  if (status === 'running') {
    return {
      title: '暂停计时',
      icon: <Pause aria-hidden="true" size={16} />,
      disabled: false,
    };
  }

  if (status === 'paused') {
    return {
      title: '继续专注',
      icon: <Play aria-hidden="true" size={16} />,
      disabled: false,
    };
  }

  return {
    title: '暂无可控制的专注会话',
    icon: <Play aria-hidden="true" size={16} />,
    disabled: true,
  };
};

const useOverflowMarquee = (text: string) => {
  const ref = React.useRef<HTMLDivElement | null>(null);
  const [isOverflowing, setIsOverflowing] = React.useState(false);

  React.useEffect(() => {
    const element = ref.current;
    if (!element) return undefined;

    const update = () => {
      element.style.setProperty('--focus-floating-target-width', `${element.clientWidth}px`);
      setIsOverflowing(element.scrollWidth > element.clientWidth + 1);
    };

    update();

    const observer = typeof ResizeObserver === 'undefined'
      ? null
      : new ResizeObserver(update);
    observer?.observe(element);
    window.addEventListener('resize', update);

    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', update);
      element.style.removeProperty('--focus-floating-target-width');
    };
  }, [text]);

  return { ref, isOverflowing };
};

const isInteractiveWindowTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof Element)) return false;

  return Boolean(target.closest([
    '.focus-floating-window__resize-handle',
    '.focus-floating-window__icon-button',
    'button',
    '[role="button"]',
    'input',
    'select',
    'textarea',
    'a',
  ].join(',')));
};

const blocksResizeHoverTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof Element)) return false;
  if (target.closest('.focus-floating-window__resize-handle')) return false;

  return isInteractiveWindowTarget(target);
};

const getResizeEdgeFromPoint = (
  element: HTMLElement,
  clientX: number,
  clientY: number,
): FocusFloatingResizeEdge | null => {
  const bounds = element.getBoundingClientRect();
  if (bounds.width <= 0 || bounds.height <= 0) {
    return null;
  }

  if (
    clientX < bounds.left ||
    clientX > bounds.right ||
    clientY < bounds.top ||
    clientY > bounds.bottom
  ) {
    return null;
  }

  const cornerBlockHitSize = Math.min(
    RESIZE_CORNER_BLOCK_MAX_HIT_SIZE,
    bounds.height * RESIZE_CORNER_BLOCK_HEIGHT_RATIO,
  );
  const nearTop = clientY - bounds.top <= RESIZE_EDGE_HIT_SIZE;
  const nearBottom = bounds.bottom - clientY <= RESIZE_EDGE_HIT_SIZE;
  const nearLeft = clientX - bounds.left <= RESIZE_EDGE_HIT_SIZE;
  const nearRight = bounds.right - clientX <= RESIZE_EDGE_HIT_SIZE;
  const nearTopCorner = clientY - bounds.top <= cornerBlockHitSize;
  const nearBottomCorner = bounds.bottom - clientY <= cornerBlockHitSize;
  const nearLeftCorner = clientX - bounds.left <= RESIZE_CORNER_INLINE_HIT_SIZE;
  const nearRightCorner = bounds.right - clientX <= RESIZE_CORNER_INLINE_HIT_SIZE;

  if (nearTopCorner && nearLeftCorner) return 'nw';
  if (nearTopCorner && nearRightCorner) return 'ne';
  if (nearBottomCorner && nearLeftCorner) return 'sw';
  if (nearBottomCorner && nearRightCorner) return 'se';
  if (nearTop) return 'n';
  if (nearBottom) return 's';
  if (nearLeft) return 'w';
  if (nearRight) return 'e';

  return null;
};

const useFocusFloatingWindowChrome = () => {
  const [isDraggingWindow, setIsDraggingWindow] = React.useState(false);
  const [activeResizeEdge, setActiveResizeEdge] =
    React.useState<FocusFloatingResizeEdge | null>(null);
  const [hoverResizeEdge, setHoverResizeEdge] =
    React.useState<FocusFloatingResizeEdge | null>(null);
  const activeMoveRef = React.useRef<{
    lastScreenX: number;
    lastScreenY: number;
  } | null>(null);
  const activeResizeRef = React.useRef<{
    edge: FocusFloatingResizeEdge;
    lastScreenX: number;
    lastScreenY: number;
  } | null>(null);

  const clearActiveChrome = React.useCallback(() => {
    activeMoveRef.current = null;
    activeResizeRef.current = null;
    setIsDraggingWindow(false);
    setActiveResizeEdge(null);
  }, []);

  React.useEffect(() => {
    const htmlElement = document.documentElement;
    const bodyElement = document.body;
    const previousHtmlCursor = htmlElement.style.cursor;
    const previousBodyCursor = bodyElement.style.cursor;

    const visibleResizeEdge = activeResizeEdge ?? hoverResizeEdge;

    if (visibleResizeEdge) {
      const resizeCursor = RESIZE_CURSOR_BY_EDGE[visibleResizeEdge];
      if (activeResizeEdge) {
        htmlElement.dataset.focusFloatingResizeEdge = activeResizeEdge;
        bodyElement.dataset.focusFloatingResizeEdge = activeResizeEdge;
      } else {
        delete htmlElement.dataset.focusFloatingResizeEdge;
        delete bodyElement.dataset.focusFloatingResizeEdge;
      }
      if (hoverResizeEdge) {
        htmlElement.dataset.focusFloatingHoverResizeEdge = hoverResizeEdge;
        bodyElement.dataset.focusFloatingHoverResizeEdge = hoverResizeEdge;
      } else {
        delete htmlElement.dataset.focusFloatingHoverResizeEdge;
        delete bodyElement.dataset.focusFloatingHoverResizeEdge;
      }
      htmlElement.style.cursor = resizeCursor;
      bodyElement.style.cursor = resizeCursor;
    } else if (isDraggingWindow) {
      htmlElement.dataset.focusFloatingDragging = 'true';
      bodyElement.dataset.focusFloatingDragging = 'true';
      htmlElement.style.cursor = 'grabbing';
      bodyElement.style.cursor = 'grabbing';
    } else {
      delete htmlElement.dataset.focusFloatingResizeEdge;
      delete bodyElement.dataset.focusFloatingResizeEdge;
      delete htmlElement.dataset.focusFloatingHoverResizeEdge;
      delete bodyElement.dataset.focusFloatingHoverResizeEdge;
      delete htmlElement.dataset.focusFloatingDragging;
      delete bodyElement.dataset.focusFloatingDragging;
      htmlElement.style.cursor = previousHtmlCursor;
      bodyElement.style.cursor = previousBodyCursor;
    }

    return () => {
      delete htmlElement.dataset.focusFloatingResizeEdge;
      delete bodyElement.dataset.focusFloatingResizeEdge;
      delete htmlElement.dataset.focusFloatingHoverResizeEdge;
      delete bodyElement.dataset.focusFloatingHoverResizeEdge;
      delete htmlElement.dataset.focusFloatingDragging;
      delete bodyElement.dataset.focusFloatingDragging;
      htmlElement.style.cursor = previousHtmlCursor;
      bodyElement.style.cursor = previousBodyCursor;
    };
  }, [activeResizeEdge, hoverResizeEdge, isDraggingWindow]);

  React.useEffect(() => {
    const handlePointerMove = (event: PointerEvent) => {
      if (event.buttons === 0) {
        if (activeMoveRef.current || activeResizeRef.current) {
          clearActiveChrome();
        }
        const root = document.querySelector<HTMLElement>('.focus-floating-window');
        if (!root) {
          setHoverResizeEdge(null);
          return;
        }
        const edge = getResizeEdgeFromPoint(root, event.clientX, event.clientY);
        setHoverResizeEdge(edge ?? null);
        return;
      }

      const activeResize = activeResizeRef.current;
      if (activeResize) {
        const delta: FocusFloatingWindowResizeDelta = {
          edge: activeResize.edge,
          deltaX: event.screenX - activeResize.lastScreenX,
          deltaY: event.screenY - activeResize.lastScreenY,
        };
        if (delta.deltaX === 0 && delta.deltaY === 0) return;
        event.preventDefault();
        activeResizeRef.current = {
          edge: activeResize.edge,
          lastScreenX: event.screenX,
          lastScreenY: event.screenY,
        };
        void window.electronAPI?.focusFloatingResizeByDelta?.(delta);
        return;
      }

      const activeMove = activeMoveRef.current;
      if (!activeMove) return;

      const delta: FocusFloatingWindowDelta = {
        deltaX: event.screenX - activeMove.lastScreenX,
        deltaY: event.screenY - activeMove.lastScreenY,
      };
      if (delta.deltaX === 0 && delta.deltaY === 0) return;
      event.preventDefault();
      activeMoveRef.current = {
        lastScreenX: event.screenX,
        lastScreenY: event.screenY,
      };
      void window.electronAPI?.focusFloatingMoveByDelta?.(delta);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', clearActiveChrome);
    window.addEventListener('pointercancel', clearActiveChrome);
    window.addEventListener('blur', clearActiveChrome);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', clearActiveChrome);
      window.removeEventListener('pointercancel', clearActiveChrome);
      window.removeEventListener('blur', clearActiveChrome);
    };
  }, [clearActiveChrome]);

  const startResize = React.useCallback((
    edge: FocusFloatingResizeEdge,
    event: React.PointerEvent<HTMLElement>,
    options: { allowResizeHandleTarget?: boolean } = {},
  ) => {
    const isResizeHandleTarget = event.target instanceof Element &&
      Boolean(event.target.closest('.focus-floating-window__resize-handle'));
    if (
      event.button !== 0 ||
      (isInteractiveWindowTarget(event.target) &&
        !(options.allowResizeHandleTarget && isResizeHandleTarget))
    ) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    activeMoveRef.current = null;
    activeResizeRef.current = {
      edge,
      lastScreenX: event.screenX,
      lastScreenY: event.screenY,
    };
    setIsDraggingWindow(false);
    setActiveResizeEdge(edge);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }, []);

  const handleResizePointerDown = React.useCallback((
    edge: FocusFloatingResizeEdge,
    event: React.PointerEvent<HTMLElement>,
  ) => {
    startResize(edge, event, { allowResizeHandleTarget: true });
  }, [startResize]);

  const handleResizePointerHover = React.useCallback((
    edge: FocusFloatingResizeEdge,
    event: React.PointerEvent<HTMLElement>,
  ) => {
    if (event.buttons !== 0 || activeMoveRef.current || activeResizeRef.current) {
      return;
    }

    setHoverResizeEdge(edge);
  }, []);

  const handleWindowMovePointerDown = React.useCallback((
    event: React.PointerEvent<HTMLElement>,
  ) => {
    if (event.button !== 0 || isInteractiveWindowTarget(event.target)) {
      return;
    }

    const edge = getResizeEdgeFromPoint(event.currentTarget, event.clientX, event.clientY);
    if (edge) {
      startResize(edge, event);
      return;
    }

    event.preventDefault();
    activeMoveRef.current = {
      lastScreenX: event.screenX,
      lastScreenY: event.screenY,
    };
    setIsDraggingWindow(true);
    setHoverResizeEdge(null);
    event.currentTarget.setPointerCapture?.(event.pointerId);
  }, [startResize]);

  const handleWindowHoverPointerMove = React.useCallback((
    event: React.PointerEvent<HTMLElement>,
  ) => {
    if (event.buttons !== 0 || activeMoveRef.current || activeResizeRef.current) {
      return;
    }

    const edge = getResizeEdgeFromPoint(
      event.currentTarget,
      event.clientX,
      event.clientY,
    );
    if (!edge && blocksResizeHoverTarget(event.target)) {
      setHoverResizeEdge(null);
      return;
    }

    setHoverResizeEdge(edge);
  }, []);

  const handleWindowHoverPointerLeave = React.useCallback(() => {
    if (activeResizeRef.current) return;
    setHoverResizeEdge(null);
  }, []);

  return {
    isDraggingWindow,
    activeResizeEdge,
    hoverResizeEdge,
    handleWindowMovePointerDown,
    handleWindowHoverPointerMove,
    handleWindowHoverPointerLeave,
    handleResizePointerDown,
    handleResizePointerHover,
  };
};

const FocusFloatingWindowApp: React.FC = () => {
  const bridge = useFocusSessionBridge();
  const snapshot = bridge.snapshot;
  const [displaySettings, setDisplaySettings] = React.useState<FocusDisplaySettings>(
    () => normalizeFocusDisplaySettings(null),
  );
  const [floatingDisplaySettings, setFloatingDisplaySettings] =
    React.useState<FocusFloatingDisplaySettings>(
      () => ({ ...DEFAULT_FOCUS_FLOATING_DISPLAY_SETTINGS }),
    );
  const [currentTime, setCurrentTime] = React.useState(() => dayjs());
  const [completionNoticeVisible, setCompletionNoticeVisible] = React.useState(false);
  const completionNoticeTimerRef = React.useRef<number | null>(null);
  const {
    isDraggingWindow,
    activeResizeEdge,
    hoverResizeEdge,
    handleWindowMovePointerDown,
    handleWindowHoverPointerMove,
    handleWindowHoverPointerLeave,
    handleResizePointerDown,
    handleResizePointerHover,
  } = useFocusFloatingWindowChrome();
  const targetLabel = getTargetLabel(snapshot.selection);
  const { ref: targetRef, isOverflowing } = useOverflowMarquee(targetLabel);
  const progress = clampProgress(snapshot.progressPercent);
  const strokeOffset = RING_CIRCUMFERENCE * (1 - progress / 100);
  const primary = getPrimaryButtonMeta(snapshot.status);
  const timeDisplay = React.useMemo(
    () => buildFocusTimeDisplay(snapshot, displaySettings, currentTime),
    [snapshot, displaySettings, currentTime],
  );
  const showTargetName = floatingDisplaySettings.showTargetName;
  const responsiveMetrics = React.useMemo(
    () => buildFocusFloatingResponsiveMetrics(floatingDisplaySettings, {
      primaryText: timeDisplay.primaryText,
      timeSize: timeDisplay.timeSize,
      hasSecondaryText: Boolean(timeDisplay.secondaryText),
      showTargetName,
    }),
    [floatingDisplaySettings, showTargetName, timeDisplay.primaryText, timeDisplay.secondaryText, timeDisplay.timeSize],
  );
  const floatingWindowStyle = React.useMemo(() => {
    const visibleResizeEdge = activeResizeEdge ?? hoverResizeEdge;

    return {
      '--floating-window-chrome-background': FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR,
      '--floating-native-corner-radius': `${FOCUS_FLOATING_WINDOW_CORNER_RADIUS}px`,
      '--focus-floating-setting-width': `${floatingDisplaySettings.width}px`,
      '--focus-floating-setting-height': `${floatingDisplaySettings.height}px`,
      '--focus-floating-ring-size': `${responsiveMetrics.ringSize}px`,
      '--focus-floating-time-primary-size': `${responsiveMetrics.primaryFontSize}px`,
      '--focus-floating-time-secondary-size': `${responsiveMetrics.secondaryFontSize}px`,
      '--focus-floating-status-size': `${responsiveMetrics.statusFontSize}px`,
      '--focus-floating-action-size': `${responsiveMetrics.actionSize}px`,
      '--focus-floating-gap': `${responsiveMetrics.gap}px`,
      '--focus-floating-padding-inline': `${responsiveMetrics.paddingInline}px`,
      '--focus-floating-padding-block': `${responsiveMetrics.paddingBlock}px`,
      '--focus-floating-target-height': `${responsiveMetrics.targetHeight}px`,
      '--focus-floating-target-size': `${responsiveMetrics.targetFontSize}px`,
      '--focus-floating-primary-max-width': `${responsiveMetrics.primaryMaxWidth}px`,
      '--focus-floating-resize-cursor': visibleResizeEdge
        ? RESIZE_CURSOR_BY_EDGE[visibleResizeEdge]
        : undefined,
      cursor: visibleResizeEdge
        ? RESIZE_CURSOR_BY_EDGE[visibleResizeEdge]
        : isDraggingWindow
          ? 'grabbing'
          : undefined,
    } as React.CSSProperties;
  }, [
    activeResizeEdge,
    floatingDisplaySettings.height,
    floatingDisplaySettings.width,
    hoverResizeEdge,
    isDraggingWindow,
    responsiveMetrics.actionSize,
    responsiveMetrics.gap,
    responsiveMetrics.paddingBlock,
    responsiveMetrics.paddingInline,
    responsiveMetrics.primaryFontSize,
    responsiveMetrics.primaryMaxWidth,
    responsiveMetrics.ringSize,
    responsiveMetrics.secondaryFontSize,
    responsiveMetrics.statusFontSize,
    responsiveMetrics.targetFontSize,
    responsiveMetrics.targetHeight,
  ]);

  const applySettingsSnapshot = React.useCallback((settings: AppSettings | null | undefined) => {
    setDisplaySettings(normalizeFocusDisplaySettings(settings?.focus?.display));
  }, []);

  React.useEffect(() => {
    const hadHtmlClass = document.documentElement.classList.contains('focus-floating-window-html');
    const hadBodyClass = document.body.classList.contains('focus-floating-window-body');
    const htmlElement = document.documentElement;
    const bodyElement = document.body;
    const previousHtmlChromeBackground =
      htmlElement.style.getPropertyValue('--floating-window-chrome-background');
    const previousBodyChromeBackground =
      bodyElement.style.getPropertyValue('--floating-window-chrome-background');
    const previousHtmlCornerRadius =
      htmlElement.style.getPropertyValue('--floating-native-corner-radius');
    const previousBodyCornerRadius =
      bodyElement.style.getPropertyValue('--floating-native-corner-radius');

    htmlElement.classList.add('focus-floating-window-html');
    bodyElement.classList.add('focus-floating-window-body');
    htmlElement.style.setProperty(
      '--floating-window-chrome-background',
      FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR,
    );
    bodyElement.style.setProperty(
      '--floating-window-chrome-background',
      FOCUS_FLOATING_WINDOW_BACKGROUND_COLOR,
    );
    htmlElement.style.setProperty(
      '--floating-native-corner-radius',
      `${FOCUS_FLOATING_WINDOW_CORNER_RADIUS}px`,
    );
    bodyElement.style.setProperty(
      '--floating-native-corner-radius',
      `${FOCUS_FLOATING_WINDOW_CORNER_RADIUS}px`,
    );

    const restoreProperty = (element: HTMLElement, propertyName: string, value: string) => {
      if (value) {
        element.style.setProperty(propertyName, value);
        return;
      }

      element.style.removeProperty(propertyName);
    };

    return () => {
      if (!hadHtmlClass) {
        htmlElement.classList.remove('focus-floating-window-html');
      }
      if (!hadBodyClass) {
        bodyElement.classList.remove('focus-floating-window-body');
      }
      restoreProperty(
        htmlElement,
        '--floating-window-chrome-background',
        previousHtmlChromeBackground,
      );
      restoreProperty(
        bodyElement,
        '--floating-window-chrome-background',
        previousBodyChromeBackground,
      );
      restoreProperty(htmlElement, '--floating-native-corner-radius', previousHtmlCornerRadius);
      restoreProperty(bodyElement, '--floating-native-corner-radius', previousBodyCornerRadius);
    };
  }, []);

  React.useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    const syncToSecond = () => {
      const delay = 1000 - dayjs().millisecond();
      timeoutId = setTimeout(() => {
        setCurrentTime(dayjs());
        intervalId = setInterval(() => setCurrentTime(dayjs()), 1000);
      }, delay);
    };

    syncToSecond();

    return () => {
      if (timeoutId) clearTimeout(timeoutId);
      if (intervalId) clearInterval(intervalId);
    };
  }, []);

  React.useEffect(() => {
    let cancelled = false;

    void readSettingsSnapshot()
      .then((settings) => {
        if (!cancelled) {
          applySettingsSnapshot(settings);
        }
      })
      .catch(() => undefined);

    const unsubscribe = window.electronAPI?.dbSubscribeUpdated?.((payload) => {
      if (payload.key === 'settings') {
        applySettingsSnapshot(payload.value as AppSettings);
      }
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [applySettingsSnapshot]);

  React.useEffect(() => {
    let cancelled = false;

    void window.electronAPI?.focusFloatingGetDisplaySettings?.()
      .then((settings) => {
        if (!cancelled) {
          setFloatingDisplaySettings(normalizeFocusFloatingDisplaySettings(settings));
        }
      })
      .catch(() => undefined);

    const unsubscribe = window.electronAPI?.focusFloatingSubscribeDisplaySettings?.((settings) => {
      setFloatingDisplaySettings(normalizeFocusFloatingDisplaySettings(settings));
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  React.useEffect(() => {
    const clearCompletionNoticeTimer = () => {
      if (completionNoticeTimerRef.current === null) {
        return;
      }

      window.clearTimeout(completionNoticeTimerRef.current);
      completionNoticeTimerRef.current = null;
    };

    const unsubscribe = subscribeFocusCompletionReminder({
      showToast: () => {
        clearCompletionNoticeTimer();
        setCompletionNoticeVisible(true);
        completionNoticeTimerRef.current = window.setTimeout(() => {
          setCompletionNoticeVisible(false);
          completionNoticeTimerRef.current = null;
        }, COMPLETION_NOTICE_DURATION_MS);
      },
    });

    return () => {
      unsubscribe();
      clearCompletionNoticeTimer();
    };
  }, []);

  const handlePrimary = () => {
    if (snapshot.status === 'running') {
      void bridge.pause();
      return;
    }

    if (snapshot.status === 'paused') {
      void bridge.resume();
    }
  };

  return (
    <main
      className="focus-floating-window"
      data-testid="focus-floating-window"
      data-status={snapshot.status}
      data-layout-preset={floatingDisplaySettings.layoutPreset}
      data-responsive-layout={responsiveMetrics.responsiveLayout}
      data-density={responsiveMetrics.density}
      data-target-visible={showTargetName ? 'true' : 'false'}
      data-time-size={timeDisplay.timeSize}
      data-clock-mode={timeDisplay.clockMode}
      data-dragging={isDraggingWindow ? 'true' : undefined}
      data-resize-edge={activeResizeEdge ?? undefined}
      data-hover-resize-edge={hoverResizeEdge ?? undefined}
      style={floatingWindowStyle}
      aria-label="专注悬浮窗"
      onPointerDown={handleWindowMovePointerDown}
      onPointerMove={handleWindowHoverPointerMove}
      onPointerLeave={handleWindowHoverPointerLeave}
    >
      <div className="focus-floating-window__resize-layer" aria-hidden="true">
        {RESIZE_EDGES.map((edge) => (
          <div
            key={edge}
            className={`focus-floating-window__resize-handle focus-floating-window__resize-handle--${edge}`}
            data-edge={edge}
            data-testid={`focus-floating-resize-${edge}`}
            onPointerEnter={(event) => handleResizePointerHover(edge, event)}
            onPointerMove={(event) => handleResizePointerHover(edge, event)}
            onPointerDown={(event) => handleResizePointerDown(edge, event)}
          />
        ))}
      </div>

      <div className="focus-floating-window__decor focus-floating-window__decor--leaf" />
      <div className="focus-floating-window__decor focus-floating-window__decor--dew" />

      {completionNoticeVisible ? (
        <div className="focus-floating-window__notice" role="status" aria-live="polite">
          本次专注已完成
        </div>
      ) : null}

      <button
        type="button"
        className="focus-floating-window__icon-button focus-floating-window__close"
        title="隐藏悬浮窗"
        aria-label="隐藏悬浮窗"
        onClick={() => void window.electronAPI?.focusFloatingHide?.()}
      >
        <X aria-hidden="true" size={15} />
      </button>

      <section className="focus-floating-window__ring" aria-label="专注进度">
        <svg
          className="focus-floating-window__ring-svg"
          viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
          role="img"
          aria-label={`专注进度 ${Math.round(progress)}%`}
        >
          <circle
            className="focus-floating-window__ring-track"
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RING_RADIUS}
            strokeWidth={RING_STROKE}
          />
          <circle
            className="focus-floating-window__ring-value"
            cx={RING_SIZE / 2}
            cy={RING_SIZE / 2}
            r={RING_RADIUS}
            strokeWidth={RING_STROKE}
            strokeDasharray={RING_CIRCUMFERENCE}
            strokeDashoffset={strokeOffset}
          />
        </svg>
        <div className="focus-floating-window__time" aria-live="polite">
          <strong
            data-time-size={timeDisplay.timeSize}
            style={{ fontFamily: timeDisplay.fontFamily }}
          >
            {timeDisplay.primaryText}
          </strong>
          {timeDisplay.secondaryText ? (
            <span className="focus-floating-window__secondary-time">
              {timeDisplay.secondaryText}
            </span>
          ) : null}
          <span className="focus-floating-window__status">
            {timeDisplay.statusText}
          </span>
        </div>
      </section>

      <div className="focus-floating-window__content">
        {showTargetName ? (
          <div
            ref={targetRef}
            data-testid="focus-floating-target-text"
            className={`focus-floating-window__target${isOverflowing ? ' is-marquee' : ''}`}
            title={targetLabel}
          >
            <span>{targetLabel}</span>
          </div>
        ) : null}

        <div className="focus-floating-window__actions" aria-label="悬浮窗控制">
          <button
            type="button"
            className="focus-floating-window__icon-button"
            title={primary.title}
            aria-label={primary.title}
            disabled={primary.disabled}
            onClick={handlePrimary}
          >
            {primary.icon}
          </button>
          <button
            type="button"
            className="focus-floating-window__icon-button"
            title="返回专注时钟"
            aria-label="返回专注时钟"
            onClick={() => void window.electronAPI?.focusFloatingRevealMain?.()}
          >
            <ExternalLink aria-hidden="true" size={16} />
          </button>
        </div>
      </div>
    </main>
  );
};

export default FocusFloatingWindowApp;

import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  CSSProperties,
  KeyboardEvent as ReactKeyboardEvent,
  PointerEvent as ReactPointerEvent,
  ReactNode,
} from 'react';
import { ArrowDownIcon } from './aiWorkbenchIcons';
import {
  LEFT_SIDEBAR_DEFAULT_WIDTH,
  LEFT_SIDEBAR_MAX_WIDTH,
  LEFT_SIDEBAR_MIN_WIDTH,
  RIGHT_INSPECTOR_DEFAULT_WIDTH,
  RIGHT_INSPECTOR_MAX_WIDTH,
  RIGHT_INSPECTOR_MIN_WIDTH,
  clampPaneWidth,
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
  /** 规格 AREA-21：空会话启动态（派生区）。 */
  startup?: ReactNode;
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
const KEYBOARD_RESIZE_STEP = 16;
const KEYBOARD_RESIZE_STEP_FAST = 32;

/** 三段纸面工作台壳层——顶栏贯通全宽并预留右上角窗口控制安全距，下方左会话栏 + 中对话流 + 右工作台。 */
export const ChatShell = ({
  header,
  sidebar,
  sidebarOpen = true,
  notices,
  stream,
  inspector,
  composer,
  clarificationDock,
  startup,
  isEmpty = false,
  inspectorOpen,
  surfaceMode = 'workbench',
  onHeaderDoubleClick,
  scrollSignal,
  sessionKey,
  latestUserMessageId,
}: ChatShellProps) => {
  const streamRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const nearBottomRef = useRef(true);
  const [scrolledUp, setScrolledUp] = useState(false);

  const [sidebarWidth, setSidebarWidth] = useState<number>(() => readAIChatSidebarWidth());
  const [inspectorWidth, setInspectorWidth] = useState<number>(() => readAIChatInspectorWidth());
  const [resizingSide, setResizingSide] = useState<ResizeSide | null>(null);

  const sidebarWidthRef = useRef(sidebarWidth);
  const inspectorWidthRef = useRef(inspectorWidth);
  const dragCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    sidebarWidthRef.current = sidebarWidth;
    inspectorWidthRef.current = inspectorWidth;
  }, [sidebarWidth, inspectorWidth]);

  const isLeftVisible = Boolean(sidebar) && sidebarOpen;

  const getResizeSpec = useCallback((side: ResizeSide, containerWidth: number) => {
    if (side === 'left') {
      return {
        min: LEFT_SIDEBAR_MIN_WIDTH,
        max: computeLeftSidebarMaxWidth(
          containerWidth,
          inspectorOpen ? inspectorWidthRef.current : 0,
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
        isLeftVisible ? sidebarWidthRef.current : 0,
      ),
      defaultWidth: RIGHT_INSPECTOR_DEFAULT_WIDTH,
      applyWidth: (next: number) => {
        inspectorWidthRef.current = next;
        setInspectorWidth(next);
      },
      persistWidth: writeAIChatInspectorWidth,
    };
  }, [inspectorOpen, isLeftVisible]);

  useEffect(() => () => {
    dragCleanupRef.current?.();
  }, []);

  const scrollToBottom = useCallback(() => {
    const node = streamRef.current;
    if (!node) {
      return;
    }
    node.scrollTop = node.scrollHeight;
  }, []);

  const handleStreamScroll = useCallback(() => {
    const node = streamRef.current;
    if (!node) {
      return;
    }
    const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
    const nextNearBottom = distanceFromBottom <= NEAR_BOTTOM_THRESHOLD;
    nearBottomRef.current = nextNearBottom;
    setScrolledUp(!nextNearBottom && node.scrollHeight > node.clientHeight);
  }, []);

  useEffect(() => {
    nearBottomRef.current = true;
    setScrolledUp(false);
    if (!isEmpty) {
      scrollToBottom();
    }
  }, [sessionKey, latestUserMessageId, isEmpty, scrollToBottom]);

  useEffect(() => {
    if (isEmpty) {
      return;
    }
    if (nearBottomRef.current) {
      scrollToBottom();
    }
  }, [scrollSignal, isEmpty, scrollToBottom]);

  const handleHeaderDoubleClick = (event: React.MouseEvent<HTMLElement>) => {
    if (surfaceMode === 'drawer' || !onHeaderDoubleClick) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, a, input, textarea, select, [role="button"], [role="tab"], .aiwb-header-pill, .aiwb-header-status')) {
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

    const startX = event.clientX;
    const containerWidth = bodyRef.current?.getBoundingClientRect().width ?? 0;
    const startWidth = side === 'left' ? sidebarWidthRef.current : inspectorWidthRef.current;
    let latestWidth = startWidth;

    setResizingSide(side);

    const handlePointerMove = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX;
      const rawWidth = side === 'left' ? startWidth + delta : startWidth - delta;
      const { min, max, applyWidth } = getResizeSpec(side, containerWidth);
      const nextWidth = clampPaneWidth(rawWidth, min, max);
      latestWidth = nextWidth;
      applyWidth(nextWidth);
    };

    const cleanup = (shouldPersist: boolean) => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
      dragCleanupRef.current = null;
      setResizingSide(null);
      if (shouldPersist) {
        getResizeSpec(side, containerWidth).persistWidth(latestWidth);
      }
    };

    const handlePointerEnd = () => cleanup(true);

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);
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
    const currentWidth = side === 'left' ? sidebarWidthRef.current : inspectorWidthRef.current;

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

  const bodyStyle = {
    '--aiwb-sidebar-width': `${sidebarWidth}px`,
    '--aiwb-inspector-width': `${inspectorWidth}px`,
  } as CSSProperties;

  return (
    <section
      className="aiwb-workspace"
      aria-label="AI 对话工作台"
      data-inspector-open={inspectorOpen}
      data-surface-mode={surfaceMode}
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
        data-resizing={resizingSide ? 'true' : undefined}
        style={bodyStyle}
      >
        {sidebar}
        {sidebar ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="调整左侧会话栏宽度"
            aria-valuemin={LEFT_SIDEBAR_MIN_WIDTH}
            aria-valuemax={LEFT_SIDEBAR_MAX_WIDTH}
            aria-valuenow={sidebarWidth}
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
        <div className="aiwb-workspace__main">
          {isEmpty ? (
            <div className="aiwb-startup-shell">
              <div className="aiwb-startup-center">
                {startup}
              </div>
              <footer
                className="aiwb-composer-zone aiwb-composer-zone--startup"
                aria-label="输入区"
                data-testid="ai-chat-composer"
              >
                {clarificationDock}
                {composer}
              </footer>
            </div>
          ) : (
            <>
              <div className="aiwb-stream-wrap">
                <main
                  ref={streamRef}
                  className="aiwb-stream aiwb-scroll"
                  aria-label="对话流"
                  data-testid="ai-chat-stream"
                  onScroll={handleStreamScroll}
                >
                  {stream}
                </main>
                {scrolledUp ? (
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
                    <ArrowDownIcon size={14} strokeWidth={2.2} />
                    <span>回到底部</span>
                  </button>
                ) : null}
              </div>
              <footer
                className="aiwb-composer-zone"
                aria-label="输入区"
                data-testid="ai-chat-composer"
              >
                {clarificationDock}
                {composer}
              </footer>
            </>
          )}
        </div>
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="调整右侧边栏宽度"
          aria-valuemin={RIGHT_INSPECTOR_MIN_WIDTH}
          aria-valuemax={RIGHT_INSPECTOR_MAX_WIDTH}
          aria-valuenow={inspectorWidth}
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

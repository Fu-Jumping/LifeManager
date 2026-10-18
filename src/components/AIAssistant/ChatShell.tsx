import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ArrowDownIcon } from './aiWorkbenchIcons';

export interface ChatShellProps {
  /** 规格 AREA-03：信息胶囊行。 */
  header: ReactNode;
  /** 规格 AREA-04：对话流。 */
  stream: ReactNode;
  /** 规格 AREA-16/17：右栏（页签轨 + 详情面板），由 InspectorPanel 渲染。 */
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
  /** 滚动跟随信号（如消息数 + 忙碌态组合）：变化时若用户贴近底部则自动滚到底。 */
  scrollSignal?: string | number;
}

/** 距底不超过该值视为「贴近底部」，自动跟随；超过该值显示「回到底部」。 */
const NEAR_BOTTOM_THRESHOLD = 120;
const JUMP_BUTTON_THRESHOLD = 240;

/** 满屏工作台壳层——白色工作区直接铺满内容区，无页头、无悬浮大卡片。 */
export const ChatShell = ({
  header,
  stream,
  inspector,
  composer,
  clarificationDock,
  startup,
  isEmpty = false,
  inspectorOpen,
  scrollSignal,
}: ChatShellProps) => {
  const streamRef = useRef<HTMLElement | null>(null);
  const nearBottomRef = useRef(true);
  const [showJump, setShowJump] = useState(false);

  const scrollToBottom = useCallback((smooth: boolean) => {
    const node = streamRef.current;
    if (!node) {
      return;
    }
    if (smooth && typeof node.scrollTo === 'function') {
      node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
    } else {
      node.scrollTop = node.scrollHeight;
    }
  }, []);

  const handleStreamScroll = useCallback(() => {
    const node = streamRef.current;
    if (!node) {
      return;
    }
    const distanceFromBottom = node.scrollHeight - node.scrollTop - node.clientHeight;
    nearBottomRef.current = distanceFromBottom <= NEAR_BOTTOM_THRESHOLD;
    setShowJump(distanceFromBottom > JUMP_BUTTON_THRESHOLD);
  }, []);

  useEffect(() => {
    if (isEmpty) {
      return;
    }
    if (nearBottomRef.current) {
      scrollToBottom(false);
    }
  }, [scrollSignal, isEmpty, scrollToBottom]);

  if (isEmpty) {
    return (
      <section
        className="aiwb-workspace"
        aria-label="AI 对话工作台"
        data-inspector-open={inspectorOpen}
      >
        <div className="aiwb-workspace__main">
          <div className="aiwb-header">{header}</div>
          <div className="aiwb-startup-center">
            {startup}
            <footer
              className="aiwb-composer-zone aiwb-composer-zone--startup"
              aria-label="输入区"
              data-testid="ai-chat-composer"
            >
              {clarificationDock}
              {composer}
            </footer>
          </div>
        </div>
        <aside
          className="aiwb-aside"
          aria-label="详情栏"
          data-testid="ai-chat-inspector"
          data-open={inspectorOpen}
        >
          {inspector}
        </aside>
      </section>
    );
  }

  return (
    <section
      className="aiwb-workspace"
      aria-label="AI 对话工作台"
      data-inspector-open={inspectorOpen}
    >
      <div className="aiwb-workspace__main">
        <div className="aiwb-header">{header}</div>
        <main
          ref={streamRef}
          className="aiwb-stream aiwb-scroll"
          aria-label="对话流"
          data-testid="ai-chat-stream"
          onScroll={handleStreamScroll}
        >
          {stream}
        </main>
        {showJump ? (
          <button
            type="button"
            className="aiwb-jump"
            aria-label="回到底部"
            onClick={() => scrollToBottom(true)}
          >
            <ArrowDownIcon size={13} strokeWidth={2.4} />
          </button>
        ) : null}
        <footer
          className="aiwb-composer-zone"
          aria-label="输入区"
          data-testid="ai-chat-composer"
        >
          {clarificationDock}
          {composer}
        </footer>
      </div>
      <aside
        className="aiwb-aside"
        aria-label="详情栏"
        data-testid="ai-chat-inspector"
        data-open={inspectorOpen}
      >
        {inspector}
      </aside>
    </section>
  );
};

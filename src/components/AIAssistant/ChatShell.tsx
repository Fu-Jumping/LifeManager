import type { ReactNode } from 'react';

export interface ChatShellProps {
  /** 规格 AREA-03：信息胶囊行。 */
  header: ReactNode;
  /** 规格 AREA-04：对话流。 */
  stream: ReactNode;
  /** 规格 AREA-16/17：右栏（页签轨 + 详情面板），由 InspectorPanel 渲染。 */
  inspector: ReactNode;
  /** 规格 AREA-12/13：输入区。 */
  composer: ReactNode;
  /** 规格 AREA-21：空会话启动态（派生区）。 */
  startup?: ReactNode;
  isEmpty?: boolean;
  inspectorOpen: boolean;
}

/** 规格 AREA-01/02：满屏工作台壳层——白色工作区直接铺满内容区，无页头、无悬浮大卡片。 */
export const ChatShell = ({
  header,
  stream,
  inspector,
  composer,
  startup,
  isEmpty = false,
  inspectorOpen,
}: ChatShellProps) => {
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
          className="aiwb-stream aiwb-scroll"
          aria-label="对话流"
          data-testid="ai-chat-stream"
        >
          {stream}
        </main>
        <footer
          className="aiwb-composer-zone"
          aria-label="输入区"
          data-testid="ai-chat-composer"
        >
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

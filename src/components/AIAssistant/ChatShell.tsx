import type { ReactNode } from 'react';
import { Button } from 'antd';
import { useInspectorResize } from './useInspectorResize';

export interface ChatShellProps {
  header: ReactNode;
  stream: ReactNode;
  inspector: ReactNode;
  composer: ReactNode;
  /** 空会话启动态：composer 居中，配合引导区展示；首条消息后自动进入常规对话态。 */
  startup?: ReactNode;
  isEmpty?: boolean;
  inspectorOpen: boolean;
  onToggleInspector: (open: boolean) => void;
}

export const ChatShell = ({
  header,
  stream,
  inspector,
  composer,
  startup,
  isEmpty = false,
  inspectorOpen,
  onToggleInspector,
}: ChatShellProps) => {
  const { inspectorPercent, dragging, onPointerDown } = useInspectorResize();

  if (isEmpty) {
    return (
      <section className="ai-chat-shell ai-chat-shell--startup" aria-label="AI 对话工作台">
        <header className="ai-chat-shell__header">
          {header}
          <Button onClick={() => onToggleInspector(!inspectorOpen)}>
            {inspectorOpen ? '收起详情' : '展开详情'}
          </Button>
        </header>
        <div className="ai-chat-shell__body ai-chat-shell__startup-body">
          <div className="ai-chat-shell__startup-center">
            {startup}
            <footer
              className="ai-chat-shell__composer ai-chat-shell__composer--startup"
              aria-label="输入区"
              data-testid="ai-chat-composer"
            >
              {composer}
            </footer>
          </div>
          {inspectorOpen ? (
            <aside
              className="ai-chat-shell__inspector ai-chat-shell__inspector--startup"
              aria-label="详情栏"
              data-testid="ai-chat-inspector"
              data-open={inspectorOpen}
              aria-hidden={!inspectorOpen}
            >
              {inspector}
            </aside>
          ) : null}
        </div>
      </section>
    );
  }

  return (
    <section className="ai-chat-shell" aria-label="AI 对话工作台">
      <header className="ai-chat-shell__header">
        {header}
        <Button onClick={() => onToggleInspector(!inspectorOpen)}>
          {inspectorOpen ? '收起详情' : '展开详情'}
        </Button>
      </header>
      <div
        className="ai-chat-shell__body"
        data-inspector-open={inspectorOpen}
        data-resizing={dragging || undefined}
      >
        <main
          className="ai-chat-shell__stream"
          aria-label="对话流"
          data-testid="ai-chat-stream"
        >
          {stream}
        </main>
        {inspectorOpen ? (
          <div
            className="ai-chat-shell__resizer"
            role="separator"
            aria-label="调整详情栏宽度"
            aria-orientation="vertical"
            onPointerDown={onPointerDown}
          />
        ) : null}
        <aside
          className="ai-chat-shell__inspector"
          aria-label="详情栏"
          data-testid="ai-chat-inspector"
          data-open={inspectorOpen}
          aria-hidden={!inspectorOpen}
          style={inspectorOpen ? { width: `${inspectorPercent}%` } : undefined}
        >
          {inspector}
        </aside>
      </div>
      <footer
        className="ai-chat-shell__composer"
        aria-label="输入区"
        data-testid="ai-chat-composer"
      >
        {composer}
      </footer>
    </section>
  );
};

import type { ReactNode } from 'react';
import { Button } from 'antd';

export interface ChatShellProps {
  header: ReactNode;
  stream: ReactNode;
  inspector: ReactNode;
  composer: ReactNode;
  inspectorOpen: boolean;
  onToggleInspector: (open: boolean) => void;
}

export const ChatShell = ({
  header,
  stream,
  inspector,
  composer,
  inspectorOpen,
  onToggleInspector,
}: ChatShellProps) => (
  <section className="ai-chat-shell" aria-label="AI 对话工作台">
    <header className="ai-chat-shell__header">
      {header}
      <Button onClick={() => onToggleInspector(!inspectorOpen)}>
        {inspectorOpen ? '收起详情' : '展开详情'}
      </Button>
    </header>
    <div className="ai-chat-shell__body" data-inspector-open={inspectorOpen}>
      <main
        className="ai-chat-shell__stream"
        aria-label="对话流"
        data-testid="ai-chat-stream"
      >
        {stream}
      </main>
      <aside
        className="ai-chat-shell__inspector"
        aria-label="详情栏"
        data-testid="ai-chat-inspector"
        data-open={inspectorOpen}
        aria-hidden={!inspectorOpen}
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

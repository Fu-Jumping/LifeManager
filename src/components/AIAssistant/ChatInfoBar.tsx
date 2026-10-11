import type { AIModelRuntimeMode } from '../../types/ai';
import { getModelModeLabel } from './chatCardUtils';

export interface ChatInfoBarProps {
  sourceLabel?: string | null;
  activeDate?: string;
  mode: AIModelRuntimeMode;
}

/** 对话区顶部信息条：来源 | 日期 | 模式。 */
export const ChatInfoBar = ({ sourceLabel, activeDate, mode }: ChatInfoBarProps) => (
  <div className="ai-chat-info-bar" aria-label="会话信息">
    <span className="ai-chat-info-bar__source">
      {sourceLabel || '全局对话'}
    </span>
    <span className="ai-chat-info-bar__divider" aria-hidden="true">|</span>
    {activeDate ? (
      <>
        <span className="ai-chat-info-bar__date">{activeDate}</span>
        <span className="ai-chat-info-bar__divider" aria-hidden="true">|</span>
      </>
    ) : null}
    <span
      className="ai-chat-info-bar__mode"
      data-testid="ai-chat-info-mode"
    >
      {`模式 ${getModelModeLabel(mode)}`}
    </span>
  </div>
);

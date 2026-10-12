import type { AIModelRuntimeMode } from '../../types/ai';
import { CalendarIcon, SparkleIcon } from './aiWorkbenchIcons';
import { getModelModeLabel } from './chatCardUtils';

export interface ChatInfoBarProps {
  sourceLabel?: string | null;
  activeDate?: string;
  mode: AIModelRuntimeMode;
  /** 规格 AREA-03：右缘状态胶囊（联动详情展开时显示），无则不渲染。 */
  statusLabel?: string | null;
}

/** 规格 AREA-03：信息胶囊行——来源 | 日期 | 模式，右缘可选联动状态胶囊。 */
export const ChatInfoBar = ({
  sourceLabel,
  activeDate,
  mode,
  statusLabel,
}: ChatInfoBarProps) => (
  <div className="aiwb-header-bar" aria-label="会话信息">
    <div className="aiwb-header-pill">
      <span className="aiwb-header-pill__item">
        <SparkleIcon size={13} strokeWidth={2.2} />
        <span>{sourceLabel || '全局对话'}</span>
      </span>
      <span className="aiwb-header-pill__divider" aria-hidden="true">|</span>
      {activeDate ? (
        <>
          <span className="aiwb-header-pill__item">
            <CalendarIcon size={13} strokeWidth={2.2} />
            <span>{activeDate}</span>
          </span>
          <span className="aiwb-header-pill__divider" aria-hidden="true">|</span>
        </>
      ) : null}
      <span
        className="aiwb-header-pill__item aiwb-header-pill__item--model"
        data-testid="ai-chat-info-mode"
      >
        <span className="aiwb-header-pill__model-label">模式</span>
        <span className="aiwb-header-pill__model-value">{getModelModeLabel(mode)}</span>
      </span>
    </div>
    {statusLabel ? (
      <span className="aiwb-header-status">{statusLabel}</span>
    ) : null}
  </div>
);

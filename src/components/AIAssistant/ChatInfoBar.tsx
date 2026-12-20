import type { AIModelRuntimeMode } from '../../types/ai';
import { CalendarIcon, EyeOffIcon, SparkleIcon } from './aiWorkbenchIcons';
import { getModelModeLabel } from './chatCardUtils';

export interface ChatInfoBarProps {
  sourceLabel?: string | null;
  activeDate?: string;
  mode: AIModelRuntimeMode;
  incognito?: boolean;
  /** 规格 AREA-03：右缘状态胶囊（联动详情展开时显示），无则不渲染。 */
  statusLabel?: string | null;
}

/** 规格 AREA-03：信息胶囊行——来源 | 日期 | 模式，右缘可选联动状态胶囊。 */
export const ChatInfoBar = ({
  sourceLabel,
  activeDate,
  mode,
  incognito = false,
  statusLabel,
}: ChatInfoBarProps) => (
  <div className="aiwb-header-bar" aria-label="会话信息">
    <div className="aiwb-header-pill">
      <span className="aiwb-header-pill__item aiwb-header-pill__item--source">
        <SparkleIcon size={13} strokeWidth={2.2} />
        <span className="aiwb-header-pill__source-text">{sourceLabel || '全局对话'}</span>
      </span>
      <span className="aiwb-header-pill__divider" aria-hidden="true">|</span>
      {activeDate ? (
        <>
          <span className="aiwb-header-pill__item">
            <CalendarIcon size={13} strokeWidth={2.2} />
            <span style={{ fontVariantNumeric: 'tabular-nums' }}>{activeDate}</span>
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
      {incognito ? (
        <>
          <span className="aiwb-header-pill__divider" aria-hidden="true">|</span>
          <span
            className="aiwb-header-pill__item aiwb-header-pill__item--incognito"
            data-testid="ai-chat-info-incognito"
            title="当前对话处于无痕模式，不读写长期记忆与个人画像"
          >
            <EyeOffIcon size={12} strokeWidth={2.1} />
            <span>无痕</span>
          </span>
        </>
      ) : null}
    </div>
    {statusLabel ? (
      <span className="aiwb-header-status" title={statusLabel}>{statusLabel}</span>
    ) : null}
  </div>
);

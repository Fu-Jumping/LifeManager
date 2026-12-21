import { EyeOffIcon } from './aiWorkbenchIcons';

export interface ChatInfoBarProps {
  sourceLabel?: string | null;
  activeDate?: string;
  incognito?: boolean;
  compact?: boolean;
  /** 联动详情展开时显示的状态提示，无则不渲染。 */
  statusLabel?: string | null;
}

/** 轻量会话状态栏：仅渲染可感知的活动状态（无痕模式 / 联动详情提示），避免展示无交互的死标签。 */
export const ChatInfoBar = ({
  incognito = false,
  statusLabel,
}: ChatInfoBarProps) => {
  if (!incognito && !statusLabel) {
    return null;
  }

  return (
    <div className="aiwb-header-bar" aria-label="会话状态">
      {incognito ? (
        <span
          className="aiwb-header-incognito"
          data-testid="ai-chat-info-incognito"
          title="当前对话处于无痕模式，不读写长期记忆与个人画像"
        >
          <EyeOffIcon size={13} strokeWidth={2} />
          <span>无痕</span>
        </span>
      ) : null}
      {statusLabel ? (
        <span className="aiwb-header-status" title={statusLabel}>{statusLabel}</span>
      ) : null}
    </div>
  );
};

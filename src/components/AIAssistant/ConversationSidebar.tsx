import { useMemo } from 'react';
import { useLogicalToday } from '../../hooks/useLogicalToday';
import type { AIChatSession } from '../../types/ai';
import { getAIAssistantEntrySourceUi } from '../../shared/ai/entrySourceUi';
import { PlusIcon } from './aiWorkbenchIcons';
import {
  formatConversationTime,
  groupConversationsByRecency,
} from './conversationSidebarUtils';

export interface ConversationSidebarProps {
  open: boolean;
  /** 全部活跃会话（内部按时间分组，入参不做排序假设）。 */
  sessions: AIChatSession[];
  activeSessionId?: string | null;
  /** 回合进行中锁定切换，避免在途回合按切换后的状态落库。 */
  busy?: boolean;
  onSelectSession: (session: AIChatSession) => void;
  onNewConversation: () => void;
}

/** 左侧会话侧边栏（ChatGPT / Claude 桌面版形态）：新对话 + 时间分组对话列表。
    底部区域为「定时任务」等后续功能预留，本轮不渲染任何入口。 */
export const ConversationSidebar = ({
  open,
  sessions,
  activeSessionId,
  busy = false,
  onSelectSession,
  onNewConversation,
}: ConversationSidebarProps) => {
  const todayKey = useLogicalToday(0);
  const now = useMemo(() => new Date(), [todayKey, sessions]);
  const groups = useMemo(
    () => groupConversationsByRecency(sessions, now.toISOString()),
    [sessions, now],
  );

  return (
    <aside
      className="aiwb-sidebar"
      data-testid="ai-chat-sidebar"
      data-open={open}
      aria-label="会话侧边栏"
      aria-hidden={!open}
    >
      <div className="aiwb-sidebar__inner">
        <div className="aiwb-sidebar__head">
          <button
            type="button"
            className="aiwb-sidebar__new"
            data-testid="ai-chat-sidebar-new"
            aria-label="新对话"
            aria-disabled={busy || undefined}
            onClick={() => {
              if (busy) {
                return;
              }
              onNewConversation();
            }}
          >
            <PlusIcon size={15} strokeWidth={2.2} />
            <span>新对话</span>
          </button>
        </div>
        <nav className="aiwb-sidebar__list aiwb-scroll" aria-label="对话列表">
          {groups.length === 0 ? (
            <p className="aiwb-sidebar__empty">还没有历史对话，发一条消息开始吧。</p>
          ) : (
            groups.map((group) => (
              <section key={group.key} className="aiwb-sidebar__group">
                <h3 className="aiwb-sidebar__group-label">{group.label}</h3>
                <ul className="aiwb-sidebar__items" role="list">
                  {group.sessions.map((session) => {
                    const isActive = session.id === activeSessionId;
                    const sourceLabel = session.source === 'ai-assistant'
                      ? null
                      : getAIAssistantEntrySourceUi(session.source).sourceLabel;
                    return (
                      <li key={session.id} role="listitem">
                        <button
                          type="button"
                          className="aiwb-sidebar__item"
                          data-testid="ai-chat-sidebar-item"
                          data-session-id={session.id}
                          data-active={isActive || undefined}
                          aria-current={isActive ? 'true' : undefined}
                          aria-disabled={busy || undefined}
                          title={session.title}
                          onClick={() => {
                            if (busy) {
                              return;
                            }
                            onSelectSession(session);
                          }}
                        >
                          <span className="aiwb-sidebar__item-title">{session.title || '新对话'}</span>
                          <span className="aiwb-sidebar__item-meta">
                            {sourceLabel ? (
                              <span className="aiwb-sidebar__item-source">{sourceLabel}</span>
                            ) : null}
                            <span className="aiwb-sidebar__item-time">
                              {formatConversationTime(session.updatedAt || session.createdAt, now)}
                            </span>
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </nav>
        <div className="aiwb-sidebar__footer" />
      </div>
    </aside>
  );
};

import { useEffect, useMemo, useRef, useState } from 'react';
import { useLogicalToday } from '../../hooks/useLogicalToday';
import type { AIChatSession } from '../../types/ai';
import { getAIAssistantEntrySourceUi } from '../../shared/ai/entrySourceUi';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import {
  PenLineIcon,
  PinIcon,
  PinOffIcon,
  PlusIcon,
  SearchIcon,
  TrashIcon,
} from './aiWorkbenchIcons';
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
  onRenameSession?: (session: AIChatSession, nextTitle: string) => void;
  onTogglePinSession?: (session: AIChatSession) => void;
  onRequestDeleteSession?: (session: AIChatSession) => void;
  searchFocusSignal?: number;
  dayStartHour?: number;
}

const isMacPlatform = (): boolean => (
  typeof navigator !== 'undefined'
  && /mac/i.test(navigator.platform || navigator.userAgent || '')
);

/** 左侧会话侧边栏：新对话 + 搜索过滤 + 时间分组对话列表。 */
export const ConversationSidebar = ({
  open,
  sessions,
  activeSessionId,
  busy = false,
  onSelectSession,
  onNewConversation,
  onRenameSession,
  onTogglePinSession,
  onRequestDeleteSession,
  searchFocusSignal,
  dayStartHour = 0,
}: ConversationSidebarProps) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [editingSessionId, setEditingSessionId] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const renameSettledRef = useRef(false);
  const editingTitleRef = useRef('');
  const editingSessionRef = useRef<AIChatSession | null>(null);
  const todayKey = useLogicalToday(dayStartHour);
  const now = useMemo(() => {
    void todayKey;
    void sessions;
    return new Date();
  }, [todayKey, sessions]);

  useEffect(() => {
    if (!searchFocusSignal || searchFocusSignal <= 0) {
      return;
    }
    const input = searchInputRef.current;
    if (!input) {
      return;
    }
    input.focus();
    input.select();
  }, [searchFocusSignal]);

  useEffect(() => {
    if (!editingSessionId) {
      return;
    }
    const input = renameInputRef.current;
    if (!input) {
      return;
    }
    input.focus();
    input.select();
  }, [editingSessionId]);

  useEffect(() => {
    if (!editingSessionId) {
      return;
    }
    if (busy || !open || !sessions.some((session) => session.id === editingSessionId)) {
      renameSettledRef.current = true;
      editingSessionRef.current = null;
      setEditingSessionId(null);
    }
  }, [busy, editingSessionId, open, sessions]);

  const commitRename = (session: AIChatSession) => {
    if (renameSettledRef.current) {
      return;
    }
    renameSettledRef.current = true;
    editingSessionRef.current = null;
    const trimmed = editingTitleRef.current.trim();
    setEditingSessionId(null);
    if (trimmed && trimmed !== (session.title || '新对话')) {
      onRenameSession?.(session, trimmed);
    }
  };

  const commitActiveRename = () => {
    const activeEditing = editingSessionRef.current;
    if (activeEditing) {
      commitRename(activeEditing);
    }
  };

  const startRename = (session: AIChatSession) => {
    if (busy || !onRenameSession) {
      return;
    }
    if (editingSessionRef.current && editingSessionRef.current.id !== session.id) {
      commitActiveRename();
    }
    const initialTitle = session.title || '新对话';
    renameSettledRef.current = false;
    editingSessionRef.current = session;
    editingTitleRef.current = initialTitle;
    setEditingSessionId(session.id);
    setEditingTitle(initialTitle);
  };

  const cancelRename = () => {
    renameSettledRef.current = true;
    editingSessionRef.current = null;
    setEditingSessionId(null);
  };

  const filteredSessions = useMemo(() => {
    const keyword = searchQuery.trim().toLowerCase();
    if (!keyword) {
      return sessions;
    }
    return sessions.filter((session) => {
      const title = (session.title || '新对话').toLowerCase();
      return title.includes(keyword);
    });
  }, [searchQuery, sessions]);

  const groups = useMemo(
    () => groupConversationsByRecency(filteredSessions, now.toISOString(), dayStartHour),
    [dayStartHour, filteredSessions, now],
  );

  return (
    <aside
      className="aiwb-sidebar"
      data-testid="ai-chat-sidebar"
      data-open={open}
      aria-label="会话侧边栏"
      aria-hidden={!open}
      inert={!open || undefined}
    >
      <div className="aiwb-sidebar__inner">
        <div className="aiwb-sidebar__head">
          <button
            type="button"
            className="aiwb-sidebar__new"
            data-testid="ai-chat-sidebar-new"
            aria-label="新对话"
            aria-disabled={busy || undefined}
            onMouseDown={(event) => {
              if (editingSessionId) {
                event.preventDefault();
              }
            }}
            onClick={() => {
              if (busy) {
                return;
              }
              commitActiveRename();
              onNewConversation();
            }}
          >
            <PlusIcon size={15} strokeWidth={2.2} />
            <span>新对话</span>
            <kbd className="aiwb-sidebar__kbd" aria-hidden="true">
              {isMacPlatform() ? '⌘⇧N' : 'Ctrl+Shift+N'}
            </kbd>
          </button>
          <label className="aiwb-sidebar__search">
            <SearchIcon size={13} strokeWidth={2.1} />
            <input
              ref={searchInputRef}
              type="search"
              data-testid="ai-chat-sidebar-search"
              aria-label="搜索对话标题"
              placeholder="搜索对话标题…"
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
            />
          </label>
        </div>
        <nav className="aiwb-sidebar__list aiwb-scroll" aria-label="对话列表">
          {groups.length === 0 ? (
            <p className="aiwb-sidebar__empty">
              {searchQuery.trim()
                ? '未找到匹配的对话。'
                : '还没有历史对话，发一条消息开始吧。'}
            </p>
          ) : (
            groups.map((group) => (
              <section key={group.key} className="aiwb-sidebar__group">
                <h3 className="aiwb-sidebar__group-label">{group.label}</h3>
                <ul className="aiwb-sidebar__items" role="list">
                  {group.sessions.map((session) => {
                    const isActive = session.id === activeSessionId;
                    const isPinned = session.pinned === true;
                    const isEditing = editingSessionId === session.id;
                    const displayTitle = session.title || '新对话';
                    const sourceLabel = session.source === 'ai-assistant'
                      ? null
                      : getAIAssistantEntrySourceUi(session.source).sourceLabel;
                    return (
                      <li
                        key={session.id}
                        role="listitem"
                        className="aiwb-sidebar__row"
                        data-active={isActive || undefined}
                        data-pinned={isPinned || undefined}
                        data-editing={isEditing ? 'true' : undefined}
                      >
                        {isEditing ? (
                          <input
                            ref={renameInputRef}
                            type="text"
                            className="aiwb-sidebar__rename-input"
                            data-testid="ai-chat-sidebar-rename-input"
                            aria-label="重命名对话标题"
                            maxLength={40}
                            value={editingTitle}
                            onChange={(event) => {
                              editingTitleRef.current = event.target.value;
                              setEditingTitle(event.target.value);
                            }}
                            onBlur={() => commitRename(session)}
                            onKeyDown={(event) => {
                              if (isImeComposingEvent(event)) {
                                return;
                              }
                              if (event.key === 'Enter') {
                                event.preventDefault();
                                commitRename(session);
                              } else if (event.key === 'Escape') {
                                event.preventDefault();
                                event.stopPropagation();
                                cancelRename();
                              }
                            }}
                          />
                        ) : (
                          <>
                            <button
                              type="button"
                              className="aiwb-sidebar__item"
                              data-testid="ai-chat-sidebar-item"
                              data-session-id={session.id}
                              data-active={isActive || undefined}
                              data-pinned={isPinned || undefined}
                              aria-current={isActive ? 'true' : undefined}
                              aria-disabled={busy || undefined}
                              title={sourceLabel ? `${displayTitle} · ${sourceLabel}` : displayTitle}
                              onMouseDown={(event) => {
                                if (editingSessionId && editingSessionId !== session.id) {
                                  event.preventDefault();
                                }
                              }}
                              onClick={() => {
                                if (busy) {
                                  return;
                                }
                                commitActiveRename();
                                onSelectSession(session);
                              }}
                              onDoubleClick={(event) => {
                                event.stopPropagation();
                                startRename(session);
                              }}
                            >
                              {isPinned ? (
                                <span className="aiwb-sidebar__item-pin" aria-hidden="true">
                                  <PinIcon size={11} strokeWidth={2} />
                                </span>
                              ) : null}
                              <span className="aiwb-sidebar__item-title">{displayTitle}</span>
                              <span className="aiwb-sidebar__item-time">
                                {formatConversationTime(session.updatedAt || session.createdAt, now, dayStartHour)}
                              </span>
                            </button>
                            {(onRenameSession || onTogglePinSession || onRequestDeleteSession) ? (
                              <div className="aiwb-sidebar__row-actions">
                                {onRenameSession ? (
                                  <button
                                    type="button"
                                    className="aiwb-sidebar__action-btn aiwb-sidebar__action-btn--rename"
                                    data-testid="ai-chat-sidebar-rename"
                                    data-session-id={session.id}
                                    aria-label="重命名对话"
                                    title="重命名"
                                    disabled={busy}
                                    onMouseDown={(event) => {
                                      if (editingSessionId && editingSessionId !== session.id) {
                                        event.preventDefault();
                                      }
                                    }}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      startRename(session);
                                    }}
                                  >
                                    <PenLineIcon size={13} strokeWidth={1.9} />
                                  </button>
                                ) : null}
                                {onTogglePinSession ? (
                                  <button
                                    type="button"
                                    className="aiwb-sidebar__action-btn aiwb-sidebar__action-btn--pin"
                                    data-testid="ai-chat-sidebar-pin"
                                    data-session-id={session.id}
                                    data-pinned={isPinned || undefined}
                                    aria-label={isPinned ? '取消置顶对话' : '置顶对话'}
                                    aria-pressed={isPinned}
                                    title={isPinned ? '取消置顶' : '置顶对话'}
                                    disabled={busy}
                                    onMouseDown={(event) => {
                                      if (editingSessionId && editingSessionId !== session.id) {
                                        event.preventDefault();
                                      }
                                    }}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      if (busy) {
                                        return;
                                      }
                                      commitActiveRename();
                                      onTogglePinSession(session);
                                    }}
                                  >
                                    {isPinned ? (
                                      <PinOffIcon size={13} strokeWidth={1.9} />
                                    ) : (
                                      <PinIcon size={13} strokeWidth={1.9} />
                                    )}
                                  </button>
                                ) : null}
                                {onRequestDeleteSession ? (
                                  <button
                                    type="button"
                                    className="aiwb-sidebar__action-btn aiwb-sidebar__action-btn--delete"
                                    data-testid="ai-chat-sidebar-delete"
                                    data-session-id={session.id}
                                    aria-label="删除对话"
                                    title="删除对话"
                                    disabled={busy}
                                    onMouseDown={(event) => {
                                      if (editingSessionId && editingSessionId !== session.id) {
                                        event.preventDefault();
                                      }
                                    }}
                                    onClick={(event) => {
                                      event.stopPropagation();
                                      if (busy) {
                                        return;
                                      }
                                      commitActiveRename();
                                      onRequestDeleteSession(session);
                                    }}
                                  >
                                    <TrashIcon size={13} strokeWidth={1.9} />
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </nav>
      </div>
    </aside>
  );
};

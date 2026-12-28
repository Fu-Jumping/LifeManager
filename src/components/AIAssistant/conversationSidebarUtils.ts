import { truncateUtf16Safe } from '../../shared/textTruncate';
import type { AIChatSession } from '../../types/ai';
import { diffCalendarDaysUtc, formatLogicalDate } from '../../utils/logicalDate';

/* 会话侧边栏的纯函数与本地偏好读写。
   列表按 ChatGPT 式时间分组展示；折叠状态与「上次会话」指针存 localStorage
   （先例：App 主侧边栏 sidebarCollapsed、Notes notesSidebarCollapsed），
   不混入 aiAssistantDraftStorage——草稿存储会把无内容快照判空丢弃，
   且 meaningful 判定同时承担阻止入口上下文覆盖的职责，不适合承载会话指针。 */

export const AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY = 'lifemanager:ai-chat-sidebar-collapsed';

export const AI_CHAT_LAST_WORKBENCH_SESSION_STORAGE_KEY = 'lifemanager:ai-chat-last-workbench-session';

export const AI_CHAT_NEW_CONVERSATION_POINTER_PREFIX = '__new__:';

export const createPendingNewConversationPointer = (sessionId: string): string =>
  `${AI_CHAT_NEW_CONVERSATION_POINTER_PREFIX}${sessionId.trim()}`;

export const parsePendingNewConversationPointer = (
  value: string | null | undefined,
): string | null => {
  if (typeof value !== 'string' || !value.startsWith(AI_CHAT_NEW_CONVERSATION_POINTER_PREFIX)) {
    return null;
  }
  const sessionId = value.slice(AI_CHAT_NEW_CONVERSATION_POINTER_PREFIX.length).trim();
  return sessionId || null;
};

export const getAIChatActiveSessionStorageKey = (scopeKey: string): string =>
  `lifemanager:ai-chat-active-session:${scopeKey}`;

export interface ConversationGroup {
  key: 'pinned' | 'today' | 'yesterday' | 'last-7-days' | 'earlier';
  label: string;
  sessions: AIChatSession[];
}

const CONVERSATION_GROUP_META: Array<{
  key: ConversationGroup['key'];
  label: string;
}> = [
  { key: 'pinned', label: '置顶' },
  { key: 'today', label: '今天' },
  { key: 'yesterday', label: '昨天' },
  { key: 'last-7-days', label: '最近 7 天' },
  { key: 'earlier', label: '更早' },
];

const startOfDay = (date: Date): Date =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate());

const parseIsoDate = (value: string): Date | null => {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
};

const pad2 = (value: number): string => String(value).padStart(2, '0');

const computeLogicalDayDiff = (date: Date, now: Date, dayStartHour = 0): number => {
  const fromYmd = formatLogicalDate(date, dayStartHour);
  const toYmd = formatLogicalDate(now, dayStartHour);
  const diff = diffCalendarDaysUtc(fromYmd, toYmd);
  if (diff !== null) {
    return diff;
  }
  return Math.round(
    (startOfDay(now).getTime() - startOfDay(date).getTime()) / 86_400_000,
  );
};

/** 条目右侧时间：今天(含时钟回拨的未来时刻) HH:mm / 昨天 / 今年 M月D日 / 跨年完整日期。 */
export const formatConversationTime = (iso: string, now: Date, dayStartHour = 0): string => {
  const date = parseIsoDate(iso);
  if (!date) {
    return '';
  }

  const dayDiff = computeLogicalDayDiff(date, now, dayStartHour);
  if (dayDiff === 0) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }
  if (dayDiff < 0) {
    // AI-22：时钟回拨出现未来时间戳时归入「今天」组，右侧显示一致的日期+时刻提示。
    return `${date.getMonth() + 1}月${date.getDate()}日 ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }

  if (dayDiff === 1) {
    return '昨天';
  }

  if (date.getFullYear() === now.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日`;
  }

  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日`;
};

const resolveConversationGroupKey = (
  session: AIChatSession,
  now: Date,
  dayStartHour = 0,
): ConversationGroup['key'] | null => {
  if (session.pinned === true) {
    return 'pinned';
  }

  const date = parseIsoDate(session.updatedAt || session.createdAt);
  if (!date) {
    return 'earlier';
  }

  const dayDiff = computeLogicalDayDiff(date, now, dayStartHour);
  if (dayDiff <= 0) {
    return 'today';
  }
  if (dayDiff === 1) {
    return 'yesterday';
  }
  // AI-22：dayDiff 0..6 为真实 7 个自然日（原 <= 7 实际包含 8 天）。
  if (dayDiff <= 6) {
    return 'last-7-days';
  }
  return 'earlier';
};

const parseIsoTimestamp = (value: string | undefined): number => {
  if (!value) {
    return 0;
  }
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
};

const compareIsoDesc = (left: string | undefined, right: string | undefined): number => {
  const diff = parseIsoTimestamp(right) - parseIsoTimestamp(left);
  if (diff !== 0) {
    return diff;
  }
  return (right || '').localeCompare(left || '');
};

const compareSessionUpdatedDesc = (left: AIChatSession, right: AIChatSession): number =>
  compareIsoDesc(left.updatedAt || left.createdAt, right.updatedAt || right.createdAt);

const comparePinnedSessionDesc = (left: AIChatSession, right: AIChatSession): number =>
  compareIsoDesc(
    left.pinnedAt || left.updatedAt || left.createdAt,
    right.pinnedAt || right.updatedAt || right.createdAt,
  ) || compareSessionUpdatedDesc(left, right);

/** 列表分组：置顶优先（按 pinnedAt 倒序），其余按 今天/昨天/最近 7 天/更早 分组并按 updatedAt 倒序，空组不出现。 */
export const groupConversationsByRecency = (
  sessions: AIChatSession[],
  nowIso: string,
  dayStartHour = 0,
): ConversationGroup[] => {
  const now = parseIsoDate(nowIso) ?? new Date();
  const buckets = new Map<ConversationGroup['key'], AIChatSession[]>(
    CONVERSATION_GROUP_META.map(({ key }) => [key, []]),
  );

  for (const session of sessions) {
    const key = resolveConversationGroupKey(session, now, dayStartHour);
    if (key) {
      buckets.get(key)!.push(session);
    }
  }

  return CONVERSATION_GROUP_META
    .map(({ key, label }) => ({
      key,
      label,
      sessions: (buckets.get(key) ?? []).sort(
        key === 'pinned' ? comparePinnedSessionDesc : compareSessionUpdatedDesc,
      ),
    }))
    .filter((group) => group.sessions.length > 0);
};

const CONVERSATION_TITLE_MAX_LENGTH = 24;

/** 首条用户消息 → 会话标题：压平空白、单行、UTF-16 代理对安全截断。 */
export const deriveConversationTitle = (text: string): string => {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return '新对话';
  }
  return truncateUtf16Safe(normalized, CONVERSATION_TITLE_MAX_LENGTH, '…');
};

const readLocalStorage = (key: string): string | null => {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
};

const writeLocalStorage = (key: string, value: string): void => {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // 存储不可用时静默降级为不记忆。
  }
};

/** 侧边栏折叠状态：'true' 收起，缺省展开。 */
export const readAIChatSidebarCollapsed = (): boolean =>
  readLocalStorage(AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY) === 'true';

export const writeAIChatSidebarCollapsed = (collapsed: boolean): void => {
  writeLocalStorage(AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? 'true' : 'false');
};

/** 上次使用的会话指针（按来源 scope 隔离）。 */
export const readAIChatActiveSessionId = (scopeKey: string): string | null =>
  readLocalStorage(getAIChatActiveSessionStorageKey(scopeKey));

export const writeAIChatActiveSessionId = (scopeKey: string, sessionId: string | null): void => {
  const storageKey = getAIChatActiveSessionStorageKey(scopeKey);
  if (!sessionId) {
    try {
      window.localStorage.removeItem(storageKey);
    } catch {
      // 同上：不可用则静默。
    }
    return;
  }
  writeLocalStorage(storageKey, sessionId);
};

/** 独立工作台最近一次活跃会话指针：冷重启重新进入 AI 助手工作台时优先恢复。 */
export const readLastWorkbenchAIChatSessionId = (): string | null =>
  readLocalStorage(AI_CHAT_LAST_WORKBENCH_SESSION_STORAGE_KEY);

export const writeLastWorkbenchAIChatSessionId = (sessionId: string | null): void => {
  if (!sessionId) {
    try {
      window.localStorage.removeItem(AI_CHAT_LAST_WORKBENCH_SESSION_STORAGE_KEY);
    } catch {
      // 不可用则静默。
    }
    return;
  }
  writeLocalStorage(AI_CHAT_LAST_WORKBENCH_SESSION_STORAGE_KEY, sessionId);
};

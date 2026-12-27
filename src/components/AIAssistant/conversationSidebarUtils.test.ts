import { describe, expect, it } from 'vitest';
import type { AIChatSession } from '../../types/ai';
import {
  AI_CHAT_NEW_CONVERSATION_POINTER_PREFIX,
  AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY,
  createPendingNewConversationPointer,
  deriveConversationTitle,
  formatConversationTime,
  getAIChatActiveSessionStorageKey,
  groupConversationsByRecency,
  parsePendingNewConversationPointer,
  readAIChatActiveSessionId,
  readAIChatSidebarCollapsed,
  readLastWorkbenchAIChatSessionId,
  AI_CHAT_LAST_WORKBENCH_SESSION_STORAGE_KEY,
  writeAIChatActiveSessionId,
  writeAIChatSidebarCollapsed,
  writeLastWorkbenchAIChatSessionId,
} from './conversationSidebarUtils';

const NOW_ISO = '2026-10-12T10:30:00.000Z';
// 固定“现在”为本地 2026-10-12 18:30，避免时区漂移影响今天/昨天分组。
const NOW = (() => {
  const date = new Date(NOW_ISO);
  date.setHours(18, 30, 0, 0);
  return date;
})();

const createSession = (overrides: Partial<AIChatSession> = {}): AIChatSession => ({
  id: 'session-1',
  title: 'AI 助手',
  source: 'ai-assistant',
  createdAt: NOW_ISO,
  updatedAt: NOW_ISO,
  archivedAt: null,
  ...overrides,
});

const isoAtLocalDay = (dayOffset: number, hours: number, minutes = 0): string => {
  const date = new Date(NOW);
  date.setDate(date.getDate() + dayOffset);
  date.setHours(hours, minutes, 0, 0);
  return date.toISOString();
};

describe('conversationSidebarUtils', () => {
  it('formats today entries as clock time and older entries as dates', () => {
    expect(formatConversationTime(isoAtLocalDay(0, 9, 5), NOW)).toBe('09:05');
    expect(formatConversationTime(isoAtLocalDay(-1, 23, 40), NOW)).toBe('昨天');
    expect(formatConversationTime(isoAtLocalDay(-3, 8, 0), NOW)).toBe('10月9日');
    expect(formatConversationTime('2025-01-02T00:00:00.000Z', NOW)).toMatch(/^2025年1月\d{1,2}日$/);
    expect(formatConversationTime('not-a-date', NOW)).toBe('');
  });

  it('groups conversations by recency in fixed order and drops empty groups', () => {
    const groups = groupConversationsByRecency([
      createSession({ id: 'older', updatedAt: isoAtLocalDay(-9, 8) }),
      createSession({ id: 'today-b', updatedAt: isoAtLocalDay(0, 11) }),
      createSession({ id: 'yesterday', updatedAt: isoAtLocalDay(-1, 20) }),
      createSession({ id: 'today-a', updatedAt: isoAtLocalDay(0, 14) }),
      createSession({ id: 'week', updatedAt: isoAtLocalDay(-4, 12) }),
    ], NOW_ISO);

    expect(groups.map((group) => group.key)).toEqual(['today', 'yesterday', 'last-7-days', 'earlier']);
    expect(groups[0].sessions.map((session) => session.id)).toEqual(['today-a', 'today-b']);
    expect(groups[1].sessions.map((session) => session.id)).toEqual(['yesterday']);
    expect(groups[2].sessions.map((session) => session.id)).toEqual(['week']);
    expect(groups[3].sessions.map((session) => session.id)).toEqual(['older']);
  });

  it('AI-22：最近 7 天只覆盖 dayDiff 0..6，未来时间戳展示与分组一致', () => {
    const groups = groupConversationsByRecency([
      createSession({ id: 'day6', updatedAt: isoAtLocalDay(-6, 12) }),
      createSession({ id: 'day7', updatedAt: isoAtLocalDay(-7, 12) }),
      createSession({ id: 'future', updatedAt: isoAtLocalDay(1, 9, 15) }),
    ], NOW_ISO);

    expect(groups.find((g) => g.key === 'today')?.sessions.map((s) => s.id)).toEqual(['future']);
    expect(groups.find((g) => g.key === 'last-7-days')?.sessions.map((s) => s.id)).toEqual(['day6']);
    expect(groups.find((g) => g.key === 'earlier')?.sessions.map((s) => s.id)).toEqual(['day7']);
    expect(formatConversationTime(isoAtLocalDay(1, 9, 15), NOW)).toContain('09:15');
  });

  it('omits groups without sessions', () => {
    const groups = groupConversationsByRecency([
      createSession({ id: 'old', updatedAt: isoAtLocalDay(-30, 8) }),
    ], NOW_ISO);

    expect(groups).toHaveLength(1);
    expect(groups[0].key).toBe('earlier');
  });

  it('places pinned sessions in a dedicated top group sorted by pinnedAt desc while keeping unpinned recency intact', () => {
    const groups = groupConversationsByRecency([
      createSession({ id: 'today-normal', updatedAt: isoAtLocalDay(0, 14) }),
      createSession({
        id: 'pinned-earlier',
        updatedAt: isoAtLocalDay(-10, 8),
        pinned: true,
        pinnedAt: isoAtLocalDay(-1, 9),
      }),
      createSession({
        id: 'pinned-latest',
        updatedAt: isoAtLocalDay(-20, 8),
        pinned: true,
        pinnedAt: isoAtLocalDay(0, 12),
      }),
    ], NOW_ISO);

    expect(groups.map((g) => g.key)).toEqual(['pinned', 'today']);
    expect(groups[0]?.label).toBe('置顶');
    expect(groups[0]?.sessions.map((s) => s.id)).toEqual(['pinned-latest', 'pinned-earlier']);
    expect(groups[1]?.sessions.map((s) => s.id)).toEqual(['today-normal']);
  });

  it('derives single-line truncated titles from the first user message', () => {
    expect(deriveConversationTitle('  帮我  记录\n今天的任务  ')).toBe('帮我 记录 今天的任务');
    expect(deriveConversationTitle('一'.repeat(30))).toBe(`${'一'.repeat(24)}…`);
    expect(deriveConversationTitle('   ')).toBe('新对话');
  });

  it('truncates titles without splitting UTF-16 surrogate pairs at the 24-unit boundary (#68 #15)', () => {
    const emojiStraddling = `${'一'.repeat(23)}🎉后续说明`;
    const derived = deriveConversationTitle(emojiStraddling);
    expect(derived).toBe(`${'一'.repeat(23)}…`);
    expect(/[\uD800-\uDFFF]/.test(derived)).toBe(false);
  });

  it('reads and writes sidebar collapsed state in localStorage', () => {
    expect(readAIChatSidebarCollapsed()).toBe(false);

    writeAIChatSidebarCollapsed(true);
    expect(readAIChatSidebarCollapsed()).toBe(true);
    expect(window.localStorage.getItem(AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('true');

    writeAIChatSidebarCollapsed(false);
    expect(window.localStorage.getItem(AI_CHAT_SIDEBAR_COLLAPSED_STORAGE_KEY)).toBe('false');
  });

  it('stores the active session pointer per scope and clears it with null', () => {
    const scopeKey = 'source:ai-assistant';
    expect(readAIChatActiveSessionId(scopeKey)).toBeNull();

    writeAIChatActiveSessionId(scopeKey, 'session-42');
    expect(readAIChatActiveSessionId(scopeKey)).toBe('session-42');
    expect(window.localStorage.getItem(getAIChatActiveSessionStorageKey(scopeKey))).toBe('session-42');
    expect(readAIChatActiveSessionId('source:daily-summary|activeDate:2026-10-12')).toBeNull();

    writeAIChatActiveSessionId(scopeKey, null);
    expect(readAIChatActiveSessionId(scopeKey)).toBeNull();
  });

  it('stores and clears the last active workbench session pointer independently of entry scopes', () => {
    expect(readLastWorkbenchAIChatSessionId()).toBeNull();

    writeLastWorkbenchAIChatSessionId('session-new-wb');
    expect(readLastWorkbenchAIChatSessionId()).toBe('session-new-wb');
    expect(window.localStorage.getItem(AI_CHAT_LAST_WORKBENCH_SESSION_STORAGE_KEY)).toBe('session-new-wb');

    writeLastWorkbenchAIChatSessionId(null);
    expect(readLastWorkbenchAIChatSessionId()).toBeNull();
  });

  it('encodes and parses pending new conversation pointers without confusing normal session ids', () => {
    const pointer = createPendingNewConversationPointer('ai-chat-session:source-ai:123');
    expect(pointer).toBe(`${AI_CHAT_NEW_CONVERSATION_POINTER_PREFIX}ai-chat-session:source-ai:123`);
    expect(parsePendingNewConversationPointer(pointer)).toBe('ai-chat-session:source-ai:123');
    expect(parsePendingNewConversationPointer('ai-chat-session:source-ai:123')).toBeNull();
    expect(parsePendingNewConversationPointer(`${AI_CHAT_NEW_CONVERSATION_POINTER_PREFIX}   `)).toBeNull();
    expect(parsePendingNewConversationPointer(null)).toBeNull();
  });

  it('AI-184: sorts sessions with mixed timezone offsets by numeric Date.parse timestamp', () => {
    const earlierUtc = '2026-10-12T08:00:00Z';
    const laterOffset = '2026-10-12T10:30:00+02:00'; // 08:30Z > 08:00Z
    const earlierOffset = '2026-10-12T12:00:00+05:00'; // 07:00Z < 08:00Z
    const groups = groupConversationsByRecency([
      createSession({ id: 'earlier-offset', updatedAt: earlierOffset }),
      createSession({ id: 'earlier-utc', updatedAt: earlierUtc }),
      createSession({ id: 'later-offset', updatedAt: laterOffset }),
    ], NOW_ISO);

    const ordered = groups.flatMap((g) => g.sessions.map((s) => s.id));
    expect(ordered).toEqual(['later-offset', 'earlier-utc', 'earlier-offset']);
  });
});

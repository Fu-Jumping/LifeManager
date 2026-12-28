import { describe, expect, it } from 'vitest';
import {
  MAX_ACTIVE_CHAT_SESSIONS,
  MAX_CHAT_MESSAGES_PER_SESSION,
  applyChatCollectionMutation,
  pruneUnreachableProposalsAndExecutions,
  readFromChatCollections,
  retainLatestChatMessagesPerSession,
} from './chatCollections';
import type {
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatSession,
} from '../../types/ai';

const makeSession = (id: string, overrides: Partial<AIChatSession> = {}): AIChatSession => ({
  id,
  title: id,
  source: 'ai-assistant',
  createdAt: '2026-05-01T00:00:00.000Z',
  updatedAt: '2026-05-01T00:00:00.000Z',
  archivedAt: null,
  ...overrides,
});

const makeMessage = (
  id: string,
  sessionId: string,
  overrides: Partial<AIChatMessage> = {},
): AIChatMessage => ({
  id,
  sessionId,
  role: 'user',
  createdAt: '2026-05-01T00:00:00.000Z',
  status: 'complete',
  blocks: [{ kind: 'text', text: id }],
  ...overrides,
});

const makeProposal = (
  id: string,
  sessionId: string,
  messageId: string,
  overrides: Partial<AIActionProposal> = {},
): AIActionProposal => ({
  id,
  sessionId,
  messageId,
  toolName: 'task.create',
  title: id,
  summary: id,
  arguments: {},
  riskLevel: 'medium',
  executionMode: 'confirm',
  confidence: 1,
  targetRefs: [],
  createdAt: '2026-05-01T00:00:00.000Z',
  status: 'pending',
  ...overrides,
});

const makeExecution = (
  id: string,
  proposalId: string,
  overrides: Partial<AIActionExecution> = {},
): AIActionExecution => ({
  id,
  proposalId,
  executedAt: '2026-05-01T00:00:00.000Z',
  executor: 'auto',
  commandName: 'task.create',
  resultSummary: '已创建',
  undoAvailable: true,
  ...overrides,
});

describe('chatCollections retention & integrity', () => {
  it('retains modern agent-call:* and session-scoped executions when bound messages are trimmed (AI-035)', () => {
    const droppedMessageIds = new Set(['msg-001']);
    const pruned = pruneUnreachableProposalsAndExecutions({
      proposals: [
        makeProposal('prop-legacy', 's1', 'msg-001', { status: 'executed' }),
      ],
      executions: [
        makeExecution('exec-agent-call', 'agent-call:turn-1', {
          sessionId: 's1',
          messageId: 'msg-001',
        }),
        makeExecution('exec-session-scoped', 'custom-run:1', {
          sessionId: 's1',
          messageId: 'msg-001',
        }),
        makeExecution('exec-legacy', 'prop-legacy', {
          messageId: 'msg-001',
        }),
      ],
      droppedMessageIds,
    });

    expect(pruned.executions.map((item) => item.id)).toEqual([
      'exec-agent-call',
      'exec-session-scoped',
    ]);

    // readFromChatCollections 同步保留：不因原消息已被 200 条裁剪移除而隐藏未清空的现代 Agent 执行记录
    const visibleExecutions = readFromChatCollections(
      {
        aiChatMessages: [makeMessage('msg-002', 's1')],
        aiActionProposals: [],
        aiActionExecutions: pruned.executions,
      },
      { target: 'executions', sessionId: 's1' },
    );
    expect(visibleExecutions.map((item) => item.id)).toEqual([
      'exec-agent-call',
      'exec-session-scoped',
    ]);
  });

  it('protects pending proposal messages and unanswered clarifications during 200-message trimming (AI-036)', () => {
    const pendingMessage = makeMessage('msg-001', 's1', {
      role: 'assistant',
      createdAt: '2026-05-01T00:00:00.000Z',
    });
    const clarificationMessage = makeMessage('msg-002', 's1', {
      role: 'assistant',
      createdAt: '2026-05-01T00:00:02.000Z',
      blocks: [
        {
          kind: 'clarification',
          questions: [
            {
              id: 'q1',
              question: '你要记在哪一天？',
              selectionMode: 'single',
              options: [{ id: 'today', label: '今天', contextAppend: '今天' }],
            },
          ],
        },
      ],
    });
    const fillerMessages = Array.from({ length: MAX_CHAT_MESSAGES_PER_SESSION - 2 }, (_, index) =>
      makeMessage(`msg-f-${index}`, 's1', {
        role: 'assistant',
        createdAt: `2026-05-01T01:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}.000Z`,
      }),
    );
    // 让 msg-003 比澄清消息更晚，但全部都是 assistant（尚未收到后续 user 回复）
    const baseMessages = [
      pendingMessage,
      makeMessage('msg-victim', 's1', {
        role: 'user',
        createdAt: '2026-05-01T00:00:01.000Z',
      }),
      clarificationMessage,
      ...fillerMessages.slice(1),
    ];

    const result = applyChatCollectionMutation(
      {
        aiChatMessages: baseMessages,
        aiActionProposals: [makeProposal('prop-pending', 's1', 'msg-001', { status: 'pending' })],
      },
      {
        type: 'appendMessage',
        message: makeMessage('msg-new', 's1', {
          role: 'assistant',
          createdAt: '2026-05-02T00:00:00.000Z',
        }),
      },
    );

    const retainedIds = new Set(result.collections.aiChatMessages.map((item) => item.id));
    expect(retainedIds.has('msg-001')).toBe(true);
    expect(retainedIds.has('msg-002')).toBe(true);
    expect(retainedIds.has('msg-victim')).toBe(false);
    expect(retainedIds.has('msg-new')).toBe(true);

    // 直接调用 retainLatestChatMessagesPerSession 也支持 protectedMessageIds
    const direct = retainLatestChatMessagesPerSession(
      [...baseMessages, makeMessage('msg-new', 's1', { createdAt: '2026-05-02T00:00:00.000Z' })],
      { protectedMessageIds: new Set(['msg-001']) },
    );
    expect(direct.droppedMessageIds.has('msg-001')).toBe(false);
  });

  it('keeps newly saved session active even when 100 pinned sessions exist and uses current timestamp for retentionArchivedAt (AI-036)', () => {
    const pinnedSessions = Array.from({ length: MAX_ACTIVE_CHAT_SESSIONS }, (_, index) =>
      makeSession(`pin-${index}`, {
        pinned: true,
        pinnedAt: `2026-05-01T00:00:${String(index % 60).padStart(2, '0')}.000Z`,
        updatedAt: '2026-05-01T00:00:00.000Z',
      }),
    );

    const saved = applyChatCollectionMutation(
      { aiChatSessions: pinnedSessions },
      {
        type: 'saveSession',
        session: makeSession('fresh-unpinned', {
          updatedAt: '2026-05-02T00:00:00.000Z',
        }),
      },
    );
    expect(
      saved.collections.aiChatSessions.find((session) => session.id === 'fresh-unpinned')?.archivedAt,
    ).toBeNull();

    // 当未置顶会话触发超额淘汰时，archivedAt 必须使用当前时间而非被保存会话的旧 updatedAt
    const unpinnedSessions = Array.from({ length: MAX_ACTIVE_CHAT_SESSIONS }, (_, index) =>
      makeSession(`sess-${index}`, {
        updatedAt: `2026-01-01T00:${String(Math.floor(index / 60)).padStart(2, '0')}:${String(index % 60).padStart(2, '0')}.000Z`,
      }),
    );
    const beforeMs = Date.now();
    const evicted = applyChatCollectionMutation(
      { aiChatSessions: unpinnedSessions },
      {
        type: 'saveSession',
        session: makeSession('old-but-current', {
          updatedAt: '2025-01-01T00:00:00.000Z',
        }),
      },
    );
    const afterMs = Date.now();
    const archivedItem = evicted.collections.aiChatSessions.find((session) => session.id === 'sess-0');
    expect(archivedItem?.archivedAt).toBeTruthy();
    expect(archivedItem?.archivedAt).not.toBe('2025-01-01T00:00:00.000Z');
    const archivedMs = Date.parse(archivedItem!.archivedAt!);
    expect(archivedMs).toBeGreaterThanOrEqual(beforeMs - 1000);
    expect(archivedMs).toBeLessThanOrEqual(afterMs + 1000);
  });

  it('trims IDs and cross-validates proposalId/messageId/incognito in saveExecution (AI-172)', () => {
    const savedSession = applyChatCollectionMutation(
      {},
      { type: 'saveSession', session: makeSession('  s1  ') },
    );
    expect(savedSession.collections.aiChatSessions[0]?.id).toBe('s1');

    const savedMessage = applyChatCollectionMutation(
      { aiChatSessions: savedSession.collections.aiChatSessions },
      { type: 'appendMessage', message: makeMessage('  m1  ', '  s1  ') },
    );
    expect(savedMessage.collections.aiChatMessages[0]).toMatchObject({
      id: 'm1',
      sessionId: 's1',
    });

    const savedProposal = applyChatCollectionMutation(
      { aiChatMessages: savedMessage.collections.aiChatMessages },
      { type: 'saveProposals', proposals: [makeProposal('  p1  ', '  s1  ', '  m1  ')] },
    );
    expect(savedProposal.collections.aiActionProposals[0]).toMatchObject({
      id: 'p1',
      sessionId: 's1',
      messageId: 'm1',
    });

    // 正常执行记录自动 trim ID
    const savedExec = applyChatCollectionMutation(
      {
        aiChatMessages: savedMessage.collections.aiChatMessages,
        aiActionProposals: savedProposal.collections.aiActionProposals,
      },
      {
        type: 'saveExecution',
        execution: makeExecution('  e1  ', '  p1  ', {
          sessionId: '  s1  ',
          messageId: '  m1  ',
        }),
      },
    );
    expect(savedExec.collections.aiActionExecutions[0]).toMatchObject({
      id: 'e1',
      proposalId: 'p1',
      sessionId: 's1',
      messageId: 'm1',
    });

    // 关联无痕提案但未传 sessionId -> 必须拦截
    expect(() =>
      applyChatCollectionMutation(
        {
          aiActionProposals: [makeProposal('p-incog', 'incognito:1', 'm-incog')],
        },
        {
          type: 'saveExecution',
          execution: makeExecution('e-incog', 'p-incog'),
        },
      ),
    ).toThrow(/incognito/i);

    // sessionId 与 proposalId 归属冲突 -> 必须拦截
    expect(() =>
      applyChatCollectionMutation(
        {
          aiChatMessages: [
            makeMessage('m1', 's1'),
            makeMessage('m2', 's2'),
          ],
          aiActionProposals: [makeProposal('p1', 's1', 'm1')],
        },
        {
          type: 'saveExecution',
          execution: makeExecution('e-mismatch', 'p1', {
            sessionId: 's2',
            messageId: 'm2',
          }),
        },
      ),
    ).toThrow(/does not match|belongs to session/i);
  });

  it('LM-030: returns executions sorted ascending by executedAt regardless of storage order', () => {
    const out = readFromChatCollections(
      {
        aiChatMessages: [makeMessage('m1', 's1')],
        aiActionProposals: [makeProposal('p1', 's1', 'm1')],
        aiActionExecutions: [
          makeExecution('e2', 'p1', { sessionId: 's1', messageId: 'm1', executedAt: '2026-12-28T10:00:02.000Z' }),
          makeExecution('e1', 'p1', { sessionId: 's1', messageId: 'm1', executedAt: '2026-12-28T10:00:01.000Z' }),
        ],
      },
      { target: 'executions', sessionId: 's1' },
    );
    expect(out.map((e) => e.id)).toEqual(['e1', 'e2']);
  });
});

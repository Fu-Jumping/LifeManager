import { describe, expect, it, beforeEach } from 'vitest';

import {
  AI_ASSISTANT_DRAFT_STORAGE_KEY,
  clearLocalAIAssistantDraft,
  clearLocalAIAssistantDraftsBySessionId,
  findLocalAIAssistantDraftBySessionId,
  getLocalAIAssistantDraftScopeKey,
  getLocalAIAssistantSessionDraftScopeKey,
  readLocalAIAssistantDraft,
  writeLocalAIAssistantDraft,
  type AIAssistantLocalDraftSnapshot,
} from './aiAssistantDraftStorage';
import type { AIAssistantEntryContext } from '../types/ai';

const createSnapshot = (
  overrides: Partial<AIAssistantLocalDraftSnapshot> = {},
): AIAssistantLocalDraftSnapshot => ({
  savedAt: '2026-05-05T10:00:00.000Z',
  input: 'draft input',
  followUpInput: '',
  clarificationThread: {
    baseInput: 'draft input',
    followUps: [],
  },
  clarificationSelections: {},
  parseResult: null,
  ...overrides,
});

describe('aiAssistantDraftStorage', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('stores drafts by scope and reads them back from the matching scope only', () => {
    const parseScope: AIAssistantEntryContext = {
      requestId: 'entry-1',
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: '每日总结',
      description: '整理今日内容',
      activeDate: '2026-05-05',
      sourceState: {
        activeDate: '2026-05-05',
      },
    };
    const recallScope: AIAssistantEntryContext = {
      ...parseScope,
      requestId: 'entry-2',
      activeDate: '2026-05-06',
      sourceState: {
        activeDate: '2026-05-06',
      },
    };

    writeLocalAIAssistantDraft(createSnapshot({ input: 'scope-a' }), parseScope);
    writeLocalAIAssistantDraft(createSnapshot({ input: 'scope-b' }), recallScope);

    expect(readLocalAIAssistantDraft(parseScope)?.input).toBe('scope-a');
    expect(readLocalAIAssistantDraft(recallScope)?.input).toBe('scope-b');
  });

  it('migrates the legacy single-slot draft into the requested scope once', () => {
    const scope: AIAssistantEntryContext = {
      requestId: 'entry-legacy',
      source: 'diet-record',
      currentPage: 'diet-record',
      sourceLabel: '饮食记录',
      description: '整理饮食记录',
      activeDate: '2026-05-05',
      sourceState: {
        selectedDate: '2026-05-05',
      } as unknown as import('../types/ai').AIAssistantHealthRecordSourceState,
    };

    localStorage.setItem(
      AI_ASSISTANT_DRAFT_STORAGE_KEY,
      JSON.stringify(createSnapshot({ input: 'legacy draft' })),
    );

    const restored = readLocalAIAssistantDraft(scope);
    expect(restored?.input).toBe('legacy draft');

    const stored = JSON.parse(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY) ?? 'null');
    expect(stored).toMatchObject({
      version: 2,
      scopes: {
        'source:diet-record|selectedDate:2026-05-05': expect.objectContaining({
          input: 'legacy draft',
        }),
      },
    });
  });

  it('builds stable scope keys for task manager, calendar, weekly review, and health record entries', () => {
    expect(getLocalAIAssistantDraftScopeKey({
      requestId: 'entry-task-manager',
      source: 'task-manager',
      currentPage: 'task-manager',
      sourceLabel: 'task manager',
      description: 'task manager scope',
      activeDate: '2026-05-05',
      sourceState: {
        activeView: 'kanban',
        activeDate: '2026-05-05',
      },
    })).toBe('source:task-manager|activeView:kanban|activeDate:2026-05-05');

    expect(getLocalAIAssistantDraftScopeKey({
      requestId: 'entry-calendar',
      source: 'calendar',
      currentPage: 'calendar',
      sourceLabel: 'calendar',
      description: 'calendar scope',
      activeDate: '2026-05-05',
      sourceState: {
        viewedDate: '2026-05-03',
      },
    })).toBe('source:calendar|viewedDate:2026-05-03');

    expect(getLocalAIAssistantDraftScopeKey({
      requestId: 'entry-weekly-review',
      source: 'weekly-review',
      currentPage: 'calendar',
      sourceLabel: 'weekly review',
      description: 'weekly review scope',
      activeDate: '2026-05-05',
      sourceState: {
        weekStartDate: '2026-05-04',
      },
    })).toBe('source:weekly-review|weekStartDate:2026-05-04');

    expect(getLocalAIAssistantDraftScopeKey({
      requestId: 'entry-health-record',
      source: 'health-record',
      currentPage: 'health-record',
      sourceLabel: '健康记录',
      description: 'health record scope',
      activeDate: '2026-05-05',
      sourceState: {
        activeSection: 'sleep',
        selectedDate: '2026-05-05',
      },
    })).toBe('source:health-record|activeSection:sleep|selectedDate:2026-05-05');

    expect(getLocalAIAssistantDraftScopeKey({
      requestId: 'entry-health-record-fallback',
      source: 'health-record',
      currentPage: 'health-record',
      sourceLabel: '健康记录',
      description: 'health record scope fallback',
      activeDate: '2026-05-05',
      sourceState: {
        selectedDate: '2026-05-05',
      } as unknown as import('../types/ai').AIAssistantHealthRecordSourceState,
    })).toBe('source:health-record|activeSection:sleep|selectedDate:2026-05-05');
  });

  it('drops malformed legacy drafts instead of persisting unreadable empty snapshots', () => {
    const scope: AIAssistantEntryContext = {
      requestId: 'entry-invalid-legacy',
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: 'daily summary',
      description: 'invalid legacy draft',
      activeDate: '2026-05-05',
      sourceState: {
        activeDate: '2026-05-05',
      },
    };

    localStorage.setItem(
      AI_ASSISTANT_DRAFT_STORAGE_KEY,
      JSON.stringify({
        savedAt: '2026-05-05T10:00:00.000Z',
        input: '',
        followUpInput: '',
        clarificationThread: {
          baseInput: '',
          followUps: [],
        },
        clarificationSelections: {},
        parseResult: null,
      }),
    );

    expect(readLocalAIAssistantDraft(scope)).toBeNull();
    expect(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBeNull();
  });

  it('clears only the requested scope instead of wiping other scoped drafts', () => {
    const scopeA: AIAssistantEntryContext = {
      requestId: 'entry-a',
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: '每日总结',
      description: '整理今日内容',
      activeDate: '2026-05-05',
      sourceState: {
        activeDate: '2026-05-05',
      },
    };
    const scopeB: AIAssistantEntryContext = {
      requestId: 'entry-b',
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: '每日总结',
      description: '整理今日内容',
      activeDate: '2026-05-06',
      sourceState: {
        activeDate: '2026-05-06',
      },
    };

    writeLocalAIAssistantDraft(createSnapshot({ input: 'draft-a' }), scopeA);
    writeLocalAIAssistantDraft(createSnapshot({ input: 'draft-b' }), scopeB);

    clearLocalAIAssistantDraft(scopeA);

    expect(readLocalAIAssistantDraft(scopeA)).toBeNull();
    expect(readLocalAIAssistantDraft(scopeB)?.input).toBe('draft-b');
  });

  it('cleans invalid scopes from a versioned envelope while keeping valid scoped drafts', () => {
    const validScope: AIAssistantEntryContext = {
      requestId: 'entry-valid-envelope',
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: 'daily summary',
      description: 'valid envelope scope',
      activeDate: '2026-05-08',
      sourceState: {
        activeDate: '2026-05-08',
      },
    };

    localStorage.setItem(
      AI_ASSISTANT_DRAFT_STORAGE_KEY,
      JSON.stringify({
        version: 2,
        scopes: {
          [getLocalAIAssistantDraftScopeKey(validScope)]: createSnapshot({ input: 'valid scoped draft' }),
          'source:broken': {
            savedAt: '2026-05-08T10:00:00.000Z',
            input: '',
            followUpInput: '',
            clarificationThread: {
              baseInput: '',
              followUps: [],
            },
            clarificationSelections: {},
            parseResult: null,
          },
        },
      }),
    );

    expect(readLocalAIAssistantDraft(validScope)?.input).toBe('valid scoped draft');

    const stored = JSON.parse(localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY) ?? 'null');
    expect(stored.scopes[getLocalAIAssistantDraftScopeKey(validScope)].input).toBe('valid scoped draft');
    expect(stored.scopes['source:broken']).toBeUndefined();
  });

  it('preserves parse, recall, and coach state together inside the same scoped snapshot', () => {
    const scope: AIAssistantEntryContext = {
      requestId: 'entry-complete-draft',
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: '每日总结',
      description: '整理今日内容',
      activeDate: '2026-05-07',
      sourceState: {
        activeDate: '2026-05-07',
      },
    };

    writeLocalAIAssistantDraft(
      createSnapshot({
        parseResult: {
          ok: true,
          providerPreset: 'openai',
          providerKind: 'openai-compatible',
          normalizedBaseUrl: 'https://api.openai.com/v1',
          normalizedModel: 'gpt-4.1-mini',
          surface: 'responses',
          readiness: 'green',
          parsedAt: '2026-05-07T10:00:00.000Z',
          latencyMs: 120,
          message: 'parsed',
          warnings: [],
          parsed: {
            clarifications: [],
            clarificationQuestions: [],
            tasks: [],
            taskUpdates: [],
            dailySummaryDraft: null,
            weeklyReviewDraft: null,
            sleepCandidate: null,
            focusCandidates: [],
            dietCandidates: [],
            habitRecordCandidates: [],
            habitCandidates: [],
            waterCandidate: null,
            memoryDrafts: [],
            unclassifiedText: '',
          },
          error: null,
        },
        recallQuery: '这周有什么要回看的？',
        recallResult: {
          query: '这周有什么要回看的？',
          answer: '先回看这周周回顾和已完成任务。',
          summary: {
            confidence: 'medium',
            confidenceLabel: '中可信',
            dominantSource: 'history-only',
            dominantSourceLabel: '仅历史记录',
            confirmedMemoryCount: 0,
            historyEvidenceCount: 1,
            citationCount: 1,
            rationale: '当前没有命中已确认记忆，以下回答仅基于历史记录推断。',
            boundaryHint: '这次回答只是根据历史记录做的临时归纳，不应直接视为已确认的长期事实。',
          },
          citations: [
            {
              evidenceId: 'review-1',
              label: '2026-05-05 周回顾',
              sourceType: 'weeklyReview',
              sourceId: 'review-1',
            },
          ],
          matchedEvidence: [
            {
              id: 'review-1',
              sourceType: 'weeklyReview',
              sourceId: 'review-1',
              title: '2026-05-05 周回顾',
              summary: '这周主流任务推进稳定。',
            },
          ],
        },
        coachInput: '给我一个下一步建议？',
        coachResult: {
          ok: true,
          providerPreset: 'openai',
          providerKind: 'openai-compatible',
          normalizedBaseUrl: 'https://api.openai.com/v1',
          normalizedModel: 'gpt-4.1-mini',
          surface: 'responses',
          readiness: 'green',
          coachedAt: '2026-05-07T10:05:00.000Z',
          latencyMs: 140,
          message: 'coached',
          warnings: [],
          coached: {
            summary: '先收口这周材料，再拆下周的预备任务。',
            suggestions: ['先收口材料', '再拆下周预备任务'],
            clarifications: [],
            taskCandidates: [],
            taskUpdates: [],
            memoryDrafts: [],
          },
          error: null,
        },
      }),
      scope,
    );

    expect(readLocalAIAssistantDraft(scope)).toMatchObject({
      parseResult: expect.objectContaining({
        ok: true,
      }),
      recallQuery: '这周有什么要回看的？',
      recallResult: expect.objectContaining({
        answer: '先回看这周周回顾和已完成任务。',
      }),
      coachInput: '给我一个下一步建议？',
      coachResult: expect.objectContaining({
        coached: expect.objectContaining({
          summary: '先收口这周材料，再拆下周的预备任务。',
        }),
      }),
    });
  });

  it('preserves unsent chat composer and inspector UI state as transient draft data', () => {
    const scope: AIAssistantEntryContext = {
      requestId: 'entry-chat-ui-draft',
      source: 'ai-assistant',
      currentPage: 'ai-assistant',
      sourceLabel: 'AI 助手',
      description: 'chat ui draft',
    };

    writeLocalAIAssistantDraft(
      createSnapshot({
        input: '',
        clarificationThread: {
          baseInput: '',
          followUps: [],
        },
        chatComposerText: '还没发送的对话',
        chatInspectorOpen: true,
        chatInspectorSelection: {
          tab: 'actions',
          proposalId: 'proposal-1',
        },
      }),
      scope,
    );

    expect(readLocalAIAssistantDraft(scope)).toMatchObject({
      chatComposerText: '还没发送的对话',
      chatInspectorOpen: true,
      chatInspectorSelection: {
        tab: 'actions',
        proposalId: 'proposal-1',
      },
    });
  });

  it('preserves bad-response errors and sanitizes malformed coach payloads on restore', () => {
    const scope: AIAssistantEntryContext = {
      requestId: 'entry-error-restore',
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: 'daily summary',
      description: 'restore stored errors',
      activeDate: '2026-05-09',
      sourceState: {
        activeDate: '2026-05-09',
      },
    };

    writeLocalAIAssistantDraft(
      createSnapshot({
        parseResult: {
          ok: false,
          providerPreset: 'openai',
          providerKind: 'openai-compatible',
          normalizedBaseUrl: 'https://api.openai.com/v1',
          normalizedModel: 'gpt-4.1-mini',
          surface: 'responses',
          readiness: 'yellow',
          parsedAt: '2026-05-09T10:00:00.000Z',
          latencyMs: 120,
          message: 'parse failed',
          warnings: [],
          parsed: {
            clarifications: [],
            clarificationQuestions: [],
            tasks: [],
            taskUpdates: [],
            dailySummaryDraft: null,
            weeklyReviewDraft: null,
            sleepCandidate: null,
            focusCandidates: [],
            dietCandidates: [],
            habitRecordCandidates: [],
            habitCandidates: [],
            waterCandidate: null,
            memoryDrafts: [],
            unclassifiedText: '',
          },
          error: {
            code: 'bad-response',
            retryable: true,
            message: 'bad response',
          },
        },
        coachInput: 'restore coach result',
        coachResult: {
          ok: false,
          providerPreset: 'openai',
          providerKind: 'openai-compatible',
          normalizedBaseUrl: 'https://api.openai.com/v1',
          normalizedModel: 'gpt-4.1-mini',
          surface: 'responses',
          readiness: 'yellow',
          coachedAt: '2026-05-09T10:05:00.000Z',
          latencyMs: 130,
          message: 'coach failed',
          warnings: [],
          coached: {
            summary: 'keep valid summary',
            suggestions: ['valid suggestion'],
            clarifications: [],
            taskCandidates: [
              {
                title: 'valid task',
                isDailyPlan: false,
              },
              {
                title: 123 as unknown as string,
                isDailyPlan: false,
              },
            ],
            taskUpdates: [
              {
                targetHint: 'valid target',
                title: 'updated title',
              },
              {
                targetHint: 123 as unknown as string,
              },
            ],
            memoryDrafts: [
              {
                kind: 'routine',
                title: 'valid memory',
                summary: 'valid summary',
                confidence: 0.8,
                riskLevel: 'low',
                sourceRefs: [
                  {
                    sourceType: 'journal',
                    sourceId: 'journal-1',
                    label: 'journal source',
                  },
                ],
              },
              {
                kind: 'routine',
                title: '',
                summary: '',
                confidence: 0.5,
                riskLevel: 'low',
                sourceRefs: [],
              },
            ],
          },
          error: {
            code: 'bad-response',
            retryable: true,
            message: 'bad response',
          },
        },
      }),
      scope,
    );

    const restored = readLocalAIAssistantDraft(scope);

    expect(restored?.parseResult?.ok).toBe(false);
    expect(restored?.parseResult?.error?.code).toBe('bad-response');
    expect(restored?.coachResult?.ok).toBe(false);
    expect(restored?.coachResult?.error?.code).toBe('bad-response');
    expect(restored?.coachResult?.coached.taskCandidates).toEqual([
      expect.objectContaining({
        title: 'valid task',
        isDailyPlan: false,
      }),
    ]);
    expect(restored?.coachResult?.coached.taskUpdates).toEqual([
      expect.objectContaining({
        targetHint: 'valid target',
      }),
    ]);
    expect(restored?.coachResult?.coached.memoryDrafts).toEqual([
      expect.objectContaining({
        title: 'valid memory',
      }),
    ]);
  });

  it('scopes drafts per entryContext + sessionId via getLocalAIAssistantSessionDraftScopeKey (T14-02)', () => {
    const context = {
      currentPage: 'calendar',
      activeDate: '2026-12-25',
      requestId: 'req-1',
    } as unknown as AIAssistantEntryContext;
    const key1 = getLocalAIAssistantSessionDraftScopeKey(context, 'session-1');
    const key2 = getLocalAIAssistantSessionDraftScopeKey(context, 'session-2');
    expect(key1).not.toBe(key2);

    writeLocalAIAssistantDraft(createSnapshot({ input: '会话1草稿', chatComposerText: '会话1草稿' }), key1);
    writeLocalAIAssistantDraft(createSnapshot({ input: '会话2草稿', chatComposerText: '会话2草稿' }), key2);

    expect(readLocalAIAssistantDraft(key1)?.chatComposerText).toBe('会话1草稿');
    expect(readLocalAIAssistantDraft(key2)?.chatComposerText).toBe('会话2草稿');
  });

  it('isolates drafts for real ai-chat-session:* ids, preserves chatComposerSessionId, and supports cross-scope find/clear', () => {
    const baseEntry: AIAssistantEntryContext = {
      requestId: 'req-ai-1',
      source: 'ai-assistant',
      currentPage: 'ai-assistant',
      sourceLabel: 'AI 助手',
      description: 'AI 助手',
    };
    const dailyEntry: AIAssistantEntryContext = {
      requestId: 'req-ds-1',
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: '每日总结',
      description: '每日总结',
      activeDate: '2026-12-27',
      sourceState: { activeDate: '2026-12-27' },
    };
    const sessionA = 'ai-chat-session:source-ai-assistant:1';
    const sessionB = 'ai-chat-session:source-ai-assistant:2';
    const keyA = getLocalAIAssistantSessionDraftScopeKey(baseEntry, sessionA);
    const keyB = getLocalAIAssistantSessionDraftScopeKey(baseEntry, sessionB);
    const crossKeyA = getLocalAIAssistantSessionDraftScopeKey(dailyEntry, sessionA);

    expect(keyA).not.toBe(getLocalAIAssistantDraftScopeKey(baseEntry));
    expect(keyA).not.toBe(keyB);

    writeLocalAIAssistantDraft(
      createSnapshot({
        savedAt: '2026-12-27T01:00:00.000Z',
        chatComposerText: '旧来源草稿A',
        chatComposerSessionId: sessionA,
      }),
      crossKeyA,
    );
    writeLocalAIAssistantDraft(
      createSnapshot({
        savedAt: '2026-12-27T02:00:00.000Z',
        chatComposerText: '最新草稿A',
        chatComposerSessionId: sessionA,
      }),
      keyA,
    );
    writeLocalAIAssistantDraft(
      createSnapshot({
        savedAt: '2026-12-27T02:05:00.000Z',
        chatComposerText: '草稿B',
        chatComposerSessionId: sessionB,
      }),
      keyB,
    );
    writeLocalAIAssistantDraft(
      createSnapshot({
        savedAt: '2026-12-27T02:01:00.000Z',
        chatComposerText: '最新草稿A',
        chatComposerSessionId: sessionA,
      }),
      getLocalAIAssistantDraftScopeKey(baseEntry),
    );

    expect(readLocalAIAssistantDraft(keyA)?.chatComposerSessionId).toBe(sessionA);
    expect(readLocalAIAssistantDraft(keyB)?.chatComposerText).toBe('草稿B');
    expect(findLocalAIAssistantDraftBySessionId(sessionA)?.snapshot.chatComposerText).toBe('最新草稿A');
    expect(findLocalAIAssistantDraftBySessionId('incognito:1')).toBeNull();

    const cleared = clearLocalAIAssistantDraftsBySessionId(sessionA);
    expect(cleared.length).toBe(3);
    expect(findLocalAIAssistantDraftBySessionId(sessionA)).toBeNull();
    expect(readLocalAIAssistantDraft(keyB)?.chatComposerText).toBe('草稿B');
  });

  it('guards incognito session scope/writes, preserves shared page fields on session clear, keeps cancelled error code, and avoids mutating v1 on find (AI-114/AI-115/AI-143)', () => {
    const baseEntry: AIAssistantEntryContext = {
      requestId: 'req-ds-2',
      source: 'daily-summary',
      currentPage: 'daily-summary',
      sourceLabel: '每日总结',
      description: '每日总结',
      activeDate: '2026-12-27',
      sourceState: { activeDate: '2026-12-27' },
    };
    const baseKey = getLocalAIAssistantDraftScopeKey(baseEntry);
    const sessionA = 'ai-chat-session:s-shared';

    expect(getLocalAIAssistantSessionDraftScopeKey(baseEntry, 'incognito:123')).toBeNull();
    expect(
      writeLocalAIAssistantDraft(
        createSnapshot({ chatComposerText: '秘密草稿', chatComposerSessionId: 'incognito:123' }),
        baseKey,
      ),
    ).toBe(false);

    writeLocalAIAssistantDraft(
      createSnapshot({
        input: '解析表单原文',
        chatComposerText: '会话A草稿',
        chatComposerSessionId: sessionA,
        recallQuery: '回看关键词',
        parseResult: {
          ok: false,
          providerPreset: 'openai',
          providerKind: 'openai-compatible',
          normalizedBaseUrl: 'https://api.openai.com/v1',
          normalizedModel: 'gpt-4o',
          surface: 'chat-completions',
          readiness: 'green',
          parsedAt: '2026-12-27T01:00:00.000Z',
          latencyMs: 12,
          message: '已取消',
          warnings: [],
          parsed: {
            clarifications: [],
            clarificationQuestions: [],
            tasks: [],
            taskUpdates: [],
            dailySummaryDraft: null,
            weeklyReviewDraft: null,
            sleepCandidate: null,
            focusCandidates: [],
            dietCandidates: [],
            habitRecordCandidates: [],
            habitCandidates: [],
            waterCandidate: null,
            memoryDrafts: [],
            unclassifiedText: '',
          },
          error: {
            code: 'cancelled',
            retryable: false,
            message: '已取消解析',
          },
        },
      }),
      baseKey,
    );

    expect(readLocalAIAssistantDraft(baseKey)?.parseResult?.error?.code).toBe('cancelled');

    clearLocalAIAssistantDraftsBySessionId(sessionA);
    const remaining = readLocalAIAssistantDraft(baseKey);
    expect(remaining?.chatComposerText).toBe('');
    expect(remaining?.chatComposerSessionId).toBeUndefined();
    expect(remaining?.input).toBe('解析表单原文');
    expect(remaining?.recallQuery).toBe('回看关键词');

    window.localStorage.clear();
    const legacyV1 = JSON.stringify(
      createSnapshot({ chatComposerText: '旧版草稿', chatComposerSessionId: 'legacy-s1' }),
    );
    window.localStorage.setItem(AI_ASSISTANT_DRAFT_STORAGE_KEY, legacyV1);
    expect(findLocalAIAssistantDraftBySessionId('legacy-s1')?.snapshot.chatComposerText).toBe('旧版草稿');
    expect(window.localStorage.getItem(AI_ASSISTANT_DRAFT_STORAGE_KEY)).toBe(legacyV1);
  });

  it('clears orphaned clarificationSelections when stripping regenerable snapshots after QuotaExceededError', () => {
    const scopeKey = 'draft-scope-quota';
    const originalSetItem = Storage.prototype.setItem;
    let callCount = 0;
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key: string,
      value: string,
    ) {
      if (key === AI_ASSISTANT_DRAFT_STORAGE_KEY && callCount === 0) {
        callCount += 1;
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
      return originalSetItem.call(this, key, value);
    });

    try {
      const persisted = writeLocalAIAssistantDraft(
        createSnapshot({
          input: '',
          chatComposerText: '',
          recallQuery: '',
          coachInput: '',
          clarificationThread: { baseInput: '', followUps: [] },
          clarificationSelections: { q1: ['opt1'] },
          parseResult: {
            ok: true,
            providerPreset: 'openai',
            providerKind: 'openai-compatible',
            normalizedBaseUrl: 'https://api.openai.com/v1',
            normalizedModel: 'gpt-4o',
            surface: 'chat-completions',
            readiness: 'green',
            parsedAt: '2026-12-27T01:00:00.000Z',
            latencyMs: 10,
            message: 'ok',
            error: null,
            warnings: [],
            parsed: {
              clarifications: [],
              clarificationQuestions: [
                {
                  id: 'q1',
                  question: 'Q',
                  selectionMode: 'single',
                  options: [{ id: 'opt1', label: 'A', contextAppend: 'A' }],
                },
              ],
              tasks: [],
              taskUpdates: [],
              dailySummaryDraft: null,
              weeklyReviewDraft: null,
              sleepCandidate: null,
              focusCandidates: [],
              dietCandidates: [],
              habitRecordCandidates: [],
              habitCandidates: [],
              waterCandidate: null,
              memoryDrafts: [],
              unclassifiedText: '',
            },
          },
        }),
        scopeKey,
      );
      expect(persisted).toBe(false);
      expect(readLocalAIAssistantDraft(scopeKey)).toBeNull();
    } finally {
      setItemSpy.mockRestore();
    }
  });
});

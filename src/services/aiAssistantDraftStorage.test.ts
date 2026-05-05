import { describe, expect, it, beforeEach } from 'vitest';

import {
  AI_ASSISTANT_DRAFT_STORAGE_KEY,
  clearLocalAIAssistantDraft,
  getLocalAIAssistantDraftScopeKey,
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
      },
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

  it('builds stable scope keys for task manager, calendar, and weekly review entries', () => {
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
      sourceLabel: '姣忔棩鎬荤粨',
      description: '鏁寸悊浠婃棩鍐呭',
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
        recallQuery: '杩欏懆鏈変粈涔堣鍥炵湅鐨?',
        recallResult: {
          query: '杩欏懆鏈変粈涔堣鍥炵湅鐨?',
          answer: '鍏堝洖鐪嬭繖鍛ㄥ懆鍥為【鍜屽凡瀹屾垚浠诲姟銆?',
          summary: {
            confidence: 'medium',
            confidenceLabel: '涓彲淇?',
            dominantSource: 'history-only',
            dominantSourceLabel: '鍘嗗彶璁板綍',
            confirmedMemoryCount: 0,
            historyEvidenceCount: 1,
            citationCount: 1,
            rationale: '鍩轰簬鍘嗗彶璁板綍绠€瑕佹€荤粨銆?',
            boundaryHint: '鏈憳鐢ㄨ蹇嗭紝浠呬緷璧栧巻鍙茶褰曘€?',
          },
          citations: [
            {
              evidenceId: 'review-1',
              label: '2026-05-05 鍛ㄥ洖椤?',
              sourceType: 'weeklyReview',
              sourceId: 'review-1',
            },
          ],
          matchedEvidence: [
            {
              id: 'review-1',
              sourceType: 'weeklyReview',
              sourceId: 'review-1',
              title: '2026-05-05 鍛ㄥ洖椤?',
              summary: '杩欏懆涓绘祦浠诲姟鎺ㄨ繘绋冲畾銆?',
            },
          ],
        },
        coachInput: '缁欐垜涓€涓嬩笅涓€姝ュ缓璁?',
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
            summary: '鍏堟敹鍙ｈ繖鍛ㄦ潗鏂欙紝鍐嶆媶涓嬪懆鐨勯澶囦换鍔°?',
            suggestions: ['鍏堟敹鍙ｆ潗鏂?', '鍐嶆媶涓嬪懆棰勫浠诲姟'],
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
      recallQuery: '杩欏懆鏈変粈涔堣鍥炵湅鐨?',
      recallResult: expect.objectContaining({
        answer: '鍏堝洖鐪嬭繖鍛ㄥ懆鍥為【鍜屽凡瀹屾垚浠诲姟銆?',
      }),
      coachInput: '缁欐垜涓€涓嬩笅涓€姝ュ缓璁?',
      coachResult: expect.objectContaining({
        coached: expect.objectContaining({
          summary: '鍏堟敹鍙ｈ繖鍛ㄦ潗鏂欙紝鍐嶆媶涓嬪懆鐨勯澶囦换鍔°?',
        }),
      }),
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
                title: 123,
                isDailyPlan: false,
              },
            ],
            taskUpdates: [
              {
                targetHint: 'valid target',
                title: 'updated title',
              },
              {
                targetHint: 123,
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
});

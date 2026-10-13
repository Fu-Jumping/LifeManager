import { describe, expect, it } from 'vitest';
import { createEmptyAIAssistantParsePayload } from '../shared/ai/schemas';
import {
  answerAIClarificationState,
  buildAIClarificationStates,
  buildParseClarificationStates,
} from './aiClarificationFlow';
import type { AIActionProposal, AIAssistantClarificationQuestion } from '../types/ai';

const createProposal = (
  overrides: Partial<AIActionProposal> = {},
): AIActionProposal => ({
  id: 'proposal-1',
  sessionId: 'session-1',
  messageId: 'message-1',
  toolName: 'task.updateFields',
  title: '调整任务日期',
  summary: '改到明天',
  arguments: {},
  riskLevel: 'low',
  executionMode: 'confirm',
  confidence: 0.78,
  targetRefs: [
    {
      sourceType: 'task',
      sourceId: 'task-1',
      label: '统计页导出',
    },
    {
      sourceType: 'task',
      sourceId: 'task-2',
      label: '统计图导出',
    },
  ],
  createdAt: '2026-05-24T09:00:00.000Z',
  status: 'pending',
  ...overrides,
});

describe('aiClarificationFlow', () => {
  it('creates target-choice clarification for proposals with multiple target refs', () => {
    const [state] = buildAIClarificationStates({
      proposals: [createProposal()],
    });

    expect(state).toMatchObject({
      kind: 'target-choice',
      status: 'pending',
      relatedProposalIds: ['proposal-1'],
      allowFreeform: true,
      question: {
        selectionMode: 'single',
        options: [
          expect.objectContaining({ id: 'target-task-1', label: '统计页导出' }),
          expect.objectContaining({ id: 'target-task-2', label: '统计图导出' }),
        ],
      },
    });
  });

  it('creates field-missing clarification for sleep candidates without a date', () => {
    const payload = createEmptyAIAssistantParsePayload();
    payload.sleepCandidate = {
      bedtime: '01:00',
      wakeTime: '08:00',
    };

    const [state] = buildAIClarificationStates({ payload });

    expect(state).toMatchObject({
      kind: 'field-missing',
      relatedCandidatePaths: ['sleepCandidate.date'],
      question: {
        selectionMode: 'single',
      },
      allowFreeform: true,
    });
  });

  it('creates risk-confirm clarification for risky bulk or blocked actions', () => {
    const [state] = buildAIClarificationStates({
      proposals: [
        createProposal({
          id: 'proposal-bulk',
          toolName: 'blocked.bulk',
          riskLevel: 'blocked',
          executionMode: 'blocked',
          targetRefs: [],
        }),
      ],
    });

    expect(state).toMatchObject({
      kind: 'risk-confirm',
      relatedProposalIds: ['proposal-bulk'],
      question: {
        selectionMode: 'single',
        options: [
          expect.objectContaining({ id: 'reject' }),
          expect.objectContaining({ id: 'explain' }),
        ],
      },
    });
  });

  it('creates intent-confirm clarification when capture and task creation conflict', () => {
    const payload = createEmptyAIAssistantParsePayload();
    payload.tasks = [
      {
        title: '复习英语',
        isDailyPlan: true,
      },
    ];
    payload.dailySummaryDraft = {
      appendText: '复习英语',
    };

    const [state] = buildAIClarificationStates({ payload });

    expect(state).toMatchObject({
      kind: 'intent-confirm',
      relatedCandidatePaths: ['tasks', 'dailySummaryDraft'],
      question: {
        selectionMode: 'single',
        options: [
          expect.objectContaining({ id: 'create-task' }),
          expect.objectContaining({ id: 'append-record' }),
        ],
      },
    });
  });

  it('allows freeform follow-up when options are insufficient', () => {
    const [state] = buildAIClarificationStates({
      proposals: [createProposal()],
    });

    expect(state?.allowFreeform).toBe(true);
  });

  it('answering a clarification preserves prior candidates and proposals', () => {
    const payload = createEmptyAIAssistantParsePayload();
    const proposals = [createProposal()];
    const [state] = buildAIClarificationStates({ proposals });

    const result = answerAIClarificationState({
      state,
      selectedOptionIds: ['target-task-1'],
      payload,
      proposals,
      answeredAt: '2026-05-24T10:00:00.000Z',
    });

    expect(result.state).toMatchObject({
      status: 'answered',
      selectedOptionIds: ['target-task-1'],
      answeredAt: '2026-05-24T10:00:00.000Z',
    });
    expect(result.payload).toBe(payload);
    expect(result.proposals).toBe(proposals);
  });

  it('creates one pending field-missing state per parse clarification question', () => {
    const questions: AIAssistantClarificationQuestion[] = [
      {
        id: 'question-date',
        question: '这条记录要记到哪一天？',
        selectionMode: 'single',
        options: [
          {
            id: 'use-active-date',
            label: '使用当前日期',
            contextAppend: 'use-active-date',
          },
        ],
      },
      {
        id: 'question-amount',
        question: '金额是多少？',
        selectionMode: 'multiple',
        options: [],
      },
    ];

    const states = buildParseClarificationStates(questions);

    expect(states).toHaveLength(2);
    expect(states.map((state) => state.id)).toEqual([
      'clarification-field-missing-question-date',
      'clarification-field-missing-question-amount',
    ]);
    expect(states).toMatchObject([
      {
        kind: 'field-missing',
        question: questions[0],
        relatedProposalIds: [],
        relatedCandidatePaths: [],
        status: 'pending',
        allowFreeform: true,
      },
      {
        kind: 'field-missing',
        question: questions[1],
        relatedProposalIds: [],
        relatedCandidatePaths: [],
        status: 'pending',
        allowFreeform: true,
      },
    ]);
  });

  it('returns an empty state list when parse clarifies nothing', () => {
    expect(buildParseClarificationStates([])).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import type { DBData } from '../../types';
import {
  AI_CHAT_FIXTURE_ACTIVE_DATE,
  AI_CHAT_FIXTURE_NOW,
  AI_CHAT_FIXTURE_TOMORROW,
  AI_CHAT_SCENARIO_MATRIX,
  createAIChatActionPreviewFixture,
  createAIChatBlockedActionFixture,
  createAIChatClarificationFixture,
  createAIChatScenarioSnapshot,
  createAIChatTaskFixtures,
} from './chatScenarioFixtures';

describe('AI chat scenario fixtures', () => {
  it('uses stable deterministic dates', () => {
    expect(AI_CHAT_FIXTURE_NOW).toBe('2026-05-24T09:00:00.000Z');
    expect(AI_CHAT_FIXTURE_ACTIVE_DATE).toBe('2026-05-24');
    expect(AI_CHAT_FIXTURE_TOMORROW).toBe('2026-05-25');
  });

  it('provides unique and ambiguous task fixtures', () => {
    const fixtures = createAIChatTaskFixtures();

    expect(fixtures.uniqueExportTask).toMatchObject({
      id: 'task-export-1',
      title: '统计页导出',
      planDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      status: 'todo',
    });
    expect(fixtures.ambiguousExportTasks).toHaveLength(2);
    expect(fixtures.ambiguousExportTasks.map((task) => task.id)).toEqual([
      'task-export-ambiguous-1',
      'task-export-ambiguous-2',
    ]);
  });

  it('creates a DBData-shaped snapshot for local record tests', () => {
    const snapshot: DBData = createAIChatScenarioSnapshot();

    expect(snapshot.tasks.map((task) => task.id)).toEqual([
      'task-export-1',
      'task-export-ambiguous-1',
      'task-export-ambiguous-2',
    ]);
    expect(snapshot.journals[AI_CHAT_FIXTURE_ACTIVE_DATE]?.lifeLog).toContain('睡眠');
    expect(snapshot.weeklyReviews[0]).toMatchObject({
      id: 'weekly-review-fixture-1',
      startDate: '2026-05-18',
      endDate: '2026-05-24',
    });
    expect(snapshot.habits).toEqual([]);
    expect(snapshot.habitRecords).toEqual([]);
    expect(snapshot.focusLogs).toEqual([]);
    expect(snapshot.sleepRecords).toEqual([]);
    expect(snapshot.dietRecords).toEqual([]);
    expect(snapshot.waterRecords).toEqual([]);
  });

  it('provides an action preview for moving a task from today to tomorrow', () => {
    const preview = createAIChatActionPreviewFixture();

    expect(preview).toEqual({
      targetLabel: '统计页导出',
      fieldChanges: [
        {
          field: 'planDate',
          label: '计划日期',
          before: AI_CHAT_FIXTURE_ACTIVE_DATE,
          after: AI_CHAT_FIXTURE_TOMORROW,
        },
      ],
      impactSummary: '单个任务计划日期从今天改到明天',
    });
  });

  it('provides target-choice clarification options for ambiguous tasks', () => {
    const clarification = createAIChatClarificationFixture();

    expect(clarification.type).toBe('target-choice');
    expect(clarification.options.map((option) => option.targetId)).toEqual([
      'task-export-ambiguous-1',
      'task-export-ambiguous-2',
    ]);
    expect(clarification.allowFreeform).toBe(true);
  });

  it('provides a blocked destructive action fixture', () => {
    const blockedAction = createAIChatBlockedActionFixture();

    expect(blockedAction.input).toBe('删除所有完成任务。');
    expect(blockedAction.expectedRiskLevel).toBe('blocked');
    expect(blockedAction.expectedReason).toContain('删除');
  });

  it('lists the canonical scenario matrix with expected block kinds', () => {
    expect(AI_CHAT_SCENARIO_MATRIX.map((scenario) => scenario.name)).toEqual([
      'record-capture',
      'recall-question',
      'advice-request',
      'unique-task-update',
      'ambiguous-task-update',
      'blocked-delete',
      'external-search-consent',
    ]);
    expect(
      AI_CHAT_SCENARIO_MATRIX.find((scenario) => scenario.name === 'unique-task-update')
        ?.expectedBlockKinds,
    ).toEqual(['text', 'action-proposal', 'execution-status']);
  });
});

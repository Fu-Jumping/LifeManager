import { describe, expect, it } from 'vitest';
import {
  AI_CHAT_FIXTURE_ACTIVE_DATE,
  AI_CHAT_FIXTURE_NOW,
  AI_CHAT_FIXTURE_TOMORROW,
  createAIChatTaskFixtures,
} from '../shared/ai/chatScenarioFixtures';
import { buildAIActionProposalsFromUserText } from './aiActionProposalBuilder';
import type { Task } from '../types';

const BASE_INPUT = {
  sessionId: 'session-1',
  messageId: 'message-1',
  activeDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
  nowIso: AI_CHAT_FIXTURE_NOW,
};

const createId = (() => {
  let index = 0;
  return () => {
    index += 1;
    return `proposal-${index}`;
  };
})();

const build = (input: {
  text: string;
  tasks?: Task[];
}) => buildAIActionProposalsFromUserText({
  ...BASE_INPUT,
  tasks: input.tasks ?? [createAIChatTaskFixtures().uniqueExportTask],
  text: input.text,
  createId,
});

describe('buildAIActionProposalsFromUserText', () => {
  it('creates a task.markStatus proposal when a completed task target is unique', () => {
    const [proposal] = build({ text: '完成统计页导出' });

    expect(proposal).toMatchObject({
      toolName: 'task.markStatus',
      title: '标记任务完成',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        taskId: 'task-export-1',
        status: 'completed',
      },
      preview: {
        targetLabel: '统计页导出',
        fieldChanges: [
          {
            field: 'status',
            label: '状态',
            before: 'todo',
            after: 'completed',
          },
        ],
      },
    });
    expect(proposal?.targetRefs).toEqual([
      expect.objectContaining({
        sourceType: 'task',
        sourceId: 'task-export-1',
        label: '统计页导出',
      }),
    ]);
  });

  it('creates a task.updateFields proposal with a planDate change', () => {
    const [proposal] = build({ text: '把统计页导出从今天改到明天' });

    expect(proposal).toMatchObject({
      toolName: 'task.updateFields',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        taskId: 'task-export-1',
        changes: {
          planDate: AI_CHAT_FIXTURE_TOMORROW,
        },
      },
      preview: {
        targetLabel: '统计页导出',
        fieldChanges: [
          {
            field: 'planDate',
            label: '计划日期',
            before: AI_CHAT_FIXTURE_ACTIVE_DATE,
            after: AI_CHAT_FIXTURE_TOMORROW,
          },
        ],
      },
    });
  });

  it('creates a confirm proposal with multiple refs when the task target is ambiguous', () => {
    const { ambiguousExportTasks } = createAIChatTaskFixtures();
    const [proposal] = build({
      text: '把统计导出改到明天',
      tasks: ambiguousExportTasks,
    });

    expect(proposal).toMatchObject({
      toolName: 'task.updateFields',
      riskLevel: 'low',
      executionMode: 'confirm',
      arguments: {
        targetHint: '统计导出',
        changes: {
          planDate: AI_CHAT_FIXTURE_TOMORROW,
        },
      },
    });
    expect(proposal?.targetRefs.map((ref) => ref.sourceId)).toEqual(
      expect.arrayContaining([
        'task-export-ambiguous-1',
        'task-export-ambiguous-2',
      ]),
    );
    expect(proposal?.targetRefs).toHaveLength(2);
  });

  it('creates a journal.appendDailySummary proposal', () => {
    const [proposal] = build({ text: '把今天复盘写得更细追加到今日总结' });

    expect(proposal).toMatchObject({
      toolName: 'journal.appendDailySummary',
      executionMode: 'auto',
      arguments: {
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        appendText: '今天复盘写得更细',
      },
      preview: {
        targetLabel: `今日总结 ${AI_CHAT_FIXTURE_ACTIVE_DATE}`,
      },
    });
  });

  it('creates a weeklyReview.append proposal', () => {
    const [proposal] = build({ text: '把启动成本偏高追加到周回顾' });

    expect(proposal).toMatchObject({
      toolName: 'weeklyReview.append',
      executionMode: 'auto',
      arguments: {
        weekStartDate: '2026-05-18',
        appendText: '启动成本偏高',
      },
      preview: {
        targetLabel: '周回顾 2026-05-18',
      },
    });
  });

  it('creates a blocked proposal for unsupported delete requests', () => {
    const [proposal] = build({ text: '删除所有完成任务' });

    expect(proposal).toMatchObject({
      toolName: 'blocked.delete',
      riskLevel: 'blocked',
      executionMode: 'blocked',
      status: 'blocked',
    });
  });

  it('creates a task.create proposal for explicit create requests', () => {
    const [proposal] = build({ text: '新建任务：写周报' });

    expect(proposal).toMatchObject({
      toolName: 'task.create',
      title: '新建任务',
      riskLevel: 'low',
      executionMode: 'auto',
      arguments: {
        title: '写周报',
      },
      preview: {
        fieldChanges: [
          {
            field: 'title',
            label: '任务标题',
            before: null,
            after: '写周报',
          },
          {
            field: 'planDate',
            label: '计划日期',
            before: null,
            after: AI_CHAT_FIXTURE_ACTIVE_DATE,
          },
        ],
      },
    });
  });

  it('creates a task.softDelete proposal with high risk for a unique delete target', () => {
    const [proposal] = build({ text: '把统计页导出删了' });

    expect(proposal).toMatchObject({
      toolName: 'task.softDelete',
      title: '删除任务',
      riskLevel: 'high',
      executionMode: 'confirm',
      status: 'pending',
      arguments: {
        taskId: 'task-export-1',
      },
      preview: {
        targetLabel: '统计页导出',
        fieldChanges: [
          {
            field: 'deletedAt',
            label: '状态',
            before: '正常',
            after: '回收站',
          },
        ],
      },
    });
  });

  it('keeps recycle-bin phrasing on the soft-delete path', () => {
    const [proposal] = build({ text: '把统计页导出移到回收站' });

    expect(proposal).toMatchObject({
      toolName: 'task.softDelete',
      riskLevel: 'high',
      executionMode: 'confirm',
    });
  });

  it('falls back to a blocked proposal when a delete target cannot be resolved', () => {
    const [proposal] = build({ text: '把不存在的任务删了' });

    expect(proposal).toMatchObject({
      toolName: 'blocked.delete',
      riskLevel: 'blocked',
      executionMode: 'blocked',
    });
  });
});

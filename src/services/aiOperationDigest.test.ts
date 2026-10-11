// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AIActionExecution } from '../types/ai';
import { buildAIOperationDigest } from './aiOperationDigest';

const WEEK_START = '2026-03-09';
const WEEK_END = '2026-03-15';

const createExecution = (
  overrides: Partial<AIActionExecution> = {},
): AIActionExecution => ({
  id: 'execution-1',
  proposalId: 'proposal-1',
  executedAt: '2026-03-10T09:00:00.000Z',
  executor: 'user-confirmed',
  commandName: 'task.create',
  resultSummary: '已创建任务「早睡」',
  undoAvailable: true,
  ...overrides,
});

describe('ai operation digest', () => {
  it('lists week executions with registry labels and undo flags in chronological order', () => {
    const digest = buildAIOperationDigest(
      {
        aiActionExecutions: [
          createExecution({
            id: 'execution-late',
            executedAt: '2026-03-12T21:00:00.000Z',
            commandName: 'water.setAmount',
            resultSummary: '已记录饮水 300ml',
            executor: 'auto',
          }),
          createExecution({ id: 'execution-early' }),
        ],
      },
      { weekStart: WEEK_START, weekEnd: WEEK_END },
    );

    expect(digest.summary).toBe('本周 AI 共执行 2 项操作（自动 1 项 / 需确认 1 项）');
    expect(digest.items.map((item) => item.commandLabel)).toEqual(['新建任务', '记录饮水']);
    expect(digest.items.every((item) => item.undone === false)).toBe(true);
  });

  it('marks undone executions and appends the undone count to the summary', () => {
    const digest = buildAIOperationDigest(
      {
        aiActionExecutions: [
          createExecution(),
          createExecution({
            id: 'execution-undone',
            executedAt: '2026-03-11T10:00:00.000Z',
            commandName: 'diet.create',
            resultSummary: '已记录饮食「午餐沙拉」',
            undoneAt: '2026-03-11T12:00:00.000Z',
          }),
        ],
      },
      { weekStart: WEEK_START, weekEnd: WEEK_END },
    );

    expect(digest.summary).toBe('本周 AI 共执行 2 项操作（自动 0 项 / 需确认 2 项），其中 1 项已撤销');
    expect(digest.items.find((item) => item.commandLabel === '记录饮食')?.undone).toBe(true);
  });

  it('excludes executions outside the week window and cleared ones', () => {
    const digest = buildAIOperationDigest(
      {
        aiActionExecutions: [
          createExecution({ id: 'execution-prev', executedAt: '2026-03-08T23:00:00.000Z' }),
          createExecution({ id: 'execution-next', executedAt: '2026-03-16T00:30:00.000Z' }),
          createExecution({ id: 'execution-cleared', clearedAt: '2026-03-11T00:00:00.000Z' }),
        ],
      },
      { weekStart: WEEK_START, weekEnd: WEEK_END },
    );

    expect(digest.items).toEqual([]);
    expect(digest.summary).toBe('本周 AI 没有执行过任何操作');
  });

  it('falls back to the raw command name when the registry has no label', () => {
    const digest = buildAIOperationDigest(
      {
        aiActionExecutions: [
          createExecution({ commandName: 'legacy.customCommand' }),
        ],
      },
      { weekStart: WEEK_START, weekEnd: WEEK_END },
    );

    expect(digest.items[0].commandLabel).toBe('legacy.customCommand');
  });

  it('returns the empty digest when the snapshot has no execution collection', () => {
    const digest = buildAIOperationDigest(
      {},
      { weekStart: WEEK_START, weekEnd: WEEK_END },
    );

    expect(digest).toEqual({
      weekStart: WEEK_START,
      weekEnd: WEEK_END,
      summary: '本周 AI 没有执行过任何操作',
      items: [],
    });
  });
});

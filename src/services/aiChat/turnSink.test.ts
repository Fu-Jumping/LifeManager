import { describe, expect, it, vi } from 'vitest';
import { createAITurnSink } from './turnSink';
import type { AIActionExecution, AIActionProposal } from '../../types/ai';
import { AI_CHAT_FIXTURE_ACTIVE_DATE, AI_CHAT_FIXTURE_NOW } from '../../shared/ai/chatScenarioFixtures';

const createExecution = (id: string): AIActionExecution => ({
  id,
  proposalId: `proposal-${id}`,
  executedAt: AI_CHAT_FIXTURE_NOW,
  executor: 'auto',
  commandName: 'task.markStatus',
  resultSummary: '已更新任务状态',
  undoAvailable: true,
  undoPayload: { kind: 'create-rollback', domain: 'task', recordId: 'task-1' },
});

const createProposal = (id: string): AIActionProposal => ({
  id,
  sessionId: 'session-1',
  messageId: 'message-1',
  toolName: 'task.markStatus',
  title: '标记任务完成',
  summary: '完成统计页导出',
  arguments: { taskId: 'task-1', status: 'completed' },
  riskLevel: 'low',
  executionMode: 'confirm',
  confidence: 0.9,
  targetRefs: [
    {
      sourceType: 'task',
      sourceId: 'task-1',
      label: '统计页导出',
      date: AI_CHAT_FIXTURE_ACTIVE_DATE,
    },
  ],
  createdAt: AI_CHAT_FIXTURE_NOW,
  status: 'pending',
});

describe('turnSink（阶段 1：回合事务收口）', () => {
  it('每条执行产生即落库（执行记录最先落盘，不等回合收尾）', async () => {
    const saveExecution = vi.fn(async () => undefined);
    const sink = createAITurnSink({
      saveExecution,
      saveProposals: vi.fn(async () => undefined),
    });

    await sink.recordExecution(createExecution('exec-1'));

    expect(saveExecution).toHaveBeenCalledTimes(1);
    expect(sink.getFailures()).toEqual([]);
  });

  it('落库失败不抛穿业务链，转失败清单', async () => {
    const saveExecution = vi.fn(async () => {
      throw new Error('db write failed');
    });
    const sink = createAITurnSink({
      saveExecution,
      saveProposals: vi.fn(async () => undefined),
    });

    await expect(sink.recordExecution(createExecution('exec-1'))).resolves.toBeUndefined();

    const failures = sink.getFailures();
    expect(failures).toHaveLength(1);
    expect(failures[0]).toMatchObject({
      stage: 'execution',
      message: 'db write failed',
    });
  });

  it('提案产生即落库，失败与执行失败互不干扰', async () => {
    const sink = createAITurnSink({
      saveExecution: vi.fn(async () => undefined),
      saveProposals: vi.fn(async () => {
        throw new Error('proposal write failed');
      }),
    });

    await sink.recordProposal(createProposal('proposal-1'));
    await sink.recordExecution(createExecution('exec-1'));

    expect(sink.getFailures()).toHaveLength(1);
    expect(sink.getFailures()[0].stage).toBe('proposal');
  });

  it('retry 重试全部失败项，成功后清单清空；仍失败则保留可再次重试', async () => {
    let shouldFail = true;
    const saveExecution = vi.fn(async () => {
      if (shouldFail) {
        throw new Error('transient');
      }
      return undefined;
    });
    const sink = createAITurnSink({
      saveExecution,
      saveProposals: vi.fn(async () => undefined),
    });

    await sink.recordExecution(createExecution('exec-1'));
    expect(sink.getFailures()).toHaveLength(1);

    shouldFail = false;
    let remaining = await sink.retry();
    expect(remaining).toEqual([]);
    expect(saveExecution).toHaveBeenCalledTimes(2);

    // 失败项在重试仍失败时保留。
    shouldFail = true;
    await sink.recordExecution(createExecution('exec-2'));
    remaining = await sink.retry();
    expect(remaining).toHaveLength(1);
    expect(remaining[0].item.id).toBe('exec-2');
  });

  it('同一 item 成功后移除其历史失败记录（不残留陈旧失败）', async () => {
    let shouldFail = true;
    const saveProposals = vi.fn(async () => {
      if (shouldFail) {
        throw new Error('transient');
      }
      return undefined;
    });
    const sink = createAITurnSink({
      saveExecution: vi.fn(async () => undefined),
      saveProposals,
    });

    const proposal = createProposal('proposal-1');
    await sink.recordProposal(proposal);
    expect(sink.getFailures()).toHaveLength(1);

    shouldFail = false;
    await sink.recordProposal(proposal);
    expect(sink.getFailures()).toEqual([]);
  });
});

import { describe, expect, it } from 'vitest';
import type {
  AIActionExecution,
  AIActionPreview,
  AIActionProposal,
  AIChatBlock,
  AIChatMessage,
  AIChatSession,
  AIExternalToolConfig,
  AIModelRuntimeSettings,
  AIAssistantProfile,
} from '../../types/ai';

describe('AI chat domain types', () => {
  it('supports mixed assistant output blocks', () => {
    const blocks: AIChatBlock[] = [
      { kind: 'text', text: '已找到相关记录。' },
      {
        kind: 'analysis-summary',
        title: '本周节奏',
        summary: '启动成本偏高。',
        metrics: [
          {
            label: '拖延任务',
            value: '2',
            trend: 'flat',
            evidenceRefs: ['task-export-1'],
          },
        ],
      },
      { kind: 'citations', citations: [] },
      { kind: 'candidate-set', payload: { tasks: [], taskUpdates: [] } as never },
      { kind: 'action-proposal', proposalIds: ['proposal-1'] },
      { kind: 'execution-status', executionIds: ['execution-1'] },
      { kind: 'clarification', questions: [] },
      {
        kind: 'tool-call',
        toolCalls: [
          {
            id: 'tool-1',
            toolName: 'read.records.search',
            status: 'succeeded',
            startedAt: '2026-05-24T08:00:00.000Z',
            resultSummary: '命中 3 条任务记录',
          },
        ],
      },
      { kind: 'reflection-letter', letterId: 'letter-1' },
      { kind: 'warning', warnings: ['有 1 条记录依据不足。'] },
    ];

    expect(blocks.map((block) => block.kind)).toEqual([
      'text',
      'analysis-summary',
      'citations',
      'candidate-set',
      'action-proposal',
      'execution-status',
      'clarification',
      'tool-call',
      'reflection-letter',
      'warning',
    ]);
  });

  it('supports local sessions, proposals, previews, and executions', () => {
    const session: AIChatSession = {
      id: 'session-1',
      title: '今日 AI 助手',
      source: 'ai-assistant',
      createdAt: '2026-05-24T09:00:00.000Z',
      updatedAt: '2026-05-24T09:00:00.000Z',
      archivedAt: null,
    };
    const message: AIChatMessage = {
      id: 'message-1',
      sessionId: session.id,
      role: 'assistant',
      createdAt: session.createdAt,
      status: 'complete',
      blocks: [{ kind: 'text', text: '我准备把任务改到明天。' }],
    };
    const preview: AIActionPreview = {
      targetLabel: '统计页导出',
      fieldChanges: [
        {
          field: 'planDate',
          label: '计划日期',
          before: '2026-05-24',
          after: '2026-05-25',
        },
      ],
      impactSummary: '单个任务计划日期从今天改到明天',
    };
    const proposal: AIActionProposal = {
      id: 'proposal-1',
      sessionId: session.id,
      messageId: message.id,
      toolName: 'task.updateFields',
      title: '调整任务日期',
      summary: '将“统计页导出”从今天改到明天',
      arguments: { taskId: 'task-export-1', planDate: '2026-05-25' },
      preview,
      riskLevel: 'low',
      executionMode: 'auto',
      confidence: 0.92,
      targetRefs: [
        {
          sourceType: 'task',
          sourceId: 'task-export-1',
          label: '统计页导出',
          date: '2026-05-24',
        },
      ],
      createdAt: session.createdAt,
      status: 'pending',
    };
    const execution: AIActionExecution = {
      id: 'execution-1',
      proposalId: proposal.id,
      executedAt: session.createdAt,
      executor: 'auto',
      commandName: 'task.updateFields',
      resultSummary: '已改到明天',
      undoAvailable: true,
      undoPayload: { taskId: 'task-export-1', planDate: '2026-05-24' },
    };

    expect(message.sessionId).toBe(session.id);
    expect(proposal.preview?.fieldChanges[0]?.after).toBe('2026-05-25');
    expect(execution.undoAvailable).toBe(true);
  });

  it('supports Cherry Studio style assistant and model runtime settings', () => {
    const settings: AIModelRuntimeSettings = {
      mode: 'standard',
      model: 'gpt-test',
      temperature: 0.7,
      topP: 1,
      maxTokens: 4096,
      contextWindow: 32000,
      streaming: true,
      autoCollapseThinking: true,
      customParameters: {},
    };
    const profile: AIAssistantProfile = {
      id: 'assistant-1',
      name: 'LifeManager Assistant',
      systemPrompt: '你是 LifeManager 的生活管理助手。',
      defaultRuntimeSettings: settings,
      defaultToolState: {
        localRecords: true,
        webSearch: false,
        knowledgeBase: false,
        mcp: false,
      },
      createdAt: '2026-05-24T09:00:00.000Z',
      updatedAt: '2026-05-24T09:00:00.000Z',
    };
    const tool: AIExternalToolConfig = {
      id: 'tool-web-search',
      kind: 'webSearch',
      name: 'Web Search',
      enabled: false,
      privacyMode: 'confirm-before-sending-local-context',
    };

    expect(profile.defaultRuntimeSettings.mode).toBe('standard');
    expect(tool.privacyMode).toBe('confirm-before-sending-local-context');
  });
});

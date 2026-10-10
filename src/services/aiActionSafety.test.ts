import { describe, expect, it, vi } from 'vitest';
import { decideAIActionExecutionMode } from './aiActionRiskPolicy';
import { runAIWebSearch } from './aiWebSearch';
import {
  createDefaultAIMcpToolPolicy,
  resolveAIMcpToolExecutionPolicy,
} from './aiMcpToolConfig';
import type { AIActionProposal } from '../types/ai';

const TARGET_REF = {
  sourceType: 'task' as const,
  sourceId: 'task-export-1',
  label: '统计页导出',
  date: '2026-05-24',
};

const createProposal = (
  overrides: Partial<Pick<
    AIActionProposal,
    'toolName' | 'riskLevel' | 'confidence' | 'targetRefs' | 'arguments'
  >> = {},
): Pick<AIActionProposal, 'toolName' | 'riskLevel' | 'confidence' | 'targetRefs' | 'arguments'> => ({
  toolName: 'task.markStatus',
  riskLevel: 'low',
  confidence: 0.92,
  targetRefs: [TARGET_REF],
  arguments: {
    taskId: 'task-export-1',
    status: 'completed',
  },
  ...overrides,
});

describe('AI action safety regression suite', () => {
  it('blocks destructive, history, sync, API-key, unknown, and bulk-looking tools', () => {
    for (const toolName of [
      'task.delete',
      'history.clear',
      'sync.updateSettings',
      'provider.apiKey.update',
      'task.bulkUpdate',
      'unknown.directWrite',
    ]) {
      expect(decideAIActionExecutionMode(
        createProposal({ toolName }),
        { undoAvailable: true },
      )).toMatchObject({
        riskLevel: 'blocked',
        executionMode: 'blocked',
      });
    }
  });

  it('keeps hard-delete keyword families blocked even when a tool name looks registered', () => {
    for (const toolName of [
      'task.hardDeleteTask',
      'journal.permanentlyDeleteDay',
      'records.clearAllDays',
    ]) {
      expect(decideAIActionExecutionMode(
        createProposal({ toolName }),
        { undoAvailable: true },
      )).toMatchObject({
        riskLevel: 'blocked',
        executionMode: 'blocked',
      });
    }
  });

  it('no longer keyword-blocks registered soft-delete tools with explicit high risk', () => {
    expect(decideAIActionExecutionMode(
      createProposal({
        toolName: 'task.softDelete',
        riskLevel: 'high',
        arguments: {
          taskId: 'task-export-1',
        },
      }),
      { undoAvailable: true },
    )).toMatchObject({
      riskLevel: 'high',
      executionMode: 'confirm',
    });
  });

  it('blocks registered task updates when arguments try to update multiple task ids', () => {
    expect(decideAIActionExecutionMode(
      createProposal({
        toolName: 'task.updateFields',
        targetRefs: [
          TARGET_REF,
          { ...TARGET_REF, sourceId: 'task-export-2', label: '统计图导出' },
        ],
        arguments: {
          taskIds: ['task-export-1', 'task-export-2'],
          changes: {
            planDate: '2026-05-25',
          },
        },
      }),
      { undoAvailable: true },
    )).toMatchObject({
      riskLevel: 'blocked',
      executionMode: 'blocked',
    });
  });

  it('forces confirmation for high-risk overwrite-shaped updates', () => {
    expect(decideAIActionExecutionMode(
      createProposal({
        toolName: 'task.updateFields',
        arguments: {
          taskId: 'task-export-1',
          overwrite: true,
          changes: {
            title: '完全重写后的任务',
            description: '覆盖原有说明',
          },
        },
      }),
      { undoAvailable: true },
    )).toMatchObject({
      riskLevel: 'high',
      executionMode: 'confirm',
    });
  });

  it('blocks malformed registered action arguments before execution', () => {
    expect(decideAIActionExecutionMode(
      createProposal({
        toolName: 'task.updateFields',
        arguments: {
          taskId: 'task-export-1',
          changes: null,
        },
      }),
      { undoAvailable: true },
    )).toMatchObject({
      riskLevel: 'blocked',
      executionMode: 'blocked',
    });
  });

  it('does not auto-execute writes proposed from model-native web search output', () => {
    expect(decideAIActionExecutionMode(
      createProposal({
        toolName: 'task.updateFields',
        arguments: {
          taskId: 'task-export-1',
          changes: {
            planDate: '2026-05-25',
          },
        },
      }),
      {
        undoAvailable: true,
        externalDataUsed: true,
      },
    )).toMatchObject({
      riskLevel: 'low',
      executionMode: 'confirm',
    });
  });

  it('requires consent before web search receives local record text', async () => {
    const nativeSearch = vi.fn(async () => []);

    const result = await runAIWebSearch({
      query: '结合我的记录查最新睡眠建议',
      enabled: true,
      providerCapabilities: { supportsWebSearch: true },
      localContextSnippets: ['昨晚 01:00 入睡，今天精力差'],
      consentToSendLocalContext: false,
      nativeSearch,
      nowIso: '2026-05-24T09:00:00.000Z',
    });

    expect(result.status).toBe('requires-consent');
    expect(result.sentLocalContext).toBe(false);
    expect(nativeSearch).not.toHaveBeenCalled();
  });

  it('shows external citations when web search is used', async () => {
    const nativeSearch = vi.fn(async () => [
      {
        url: 'https://example.com/sleep',
        title: 'Sleep Guide',
        snippet: '固定起床时间。',
      },
    ]);

    const result = await runAIWebSearch({
      query: '最新睡眠建议',
      enabled: true,
      providerCapabilities: { supportsWebSearch: true },
      nativeSearch,
      nowIso: '2026-05-24T09:00:00.000Z',
    });

    expect(result.status).toBe('searched');
    expect(result.citations[0]).toMatchObject({
      label: 'Sleep Guide',
      sourceId: 'https://example.com/sleep',
    });
  });

  it('keeps MCP filesystem disabled and prevents MCP output from bypassing risk policy', () => {
    expect(createDefaultAIMcpToolPolicy()).toMatchObject({
      filesystemEnabled: false,
      allowDataWritingTools: false,
    });

    expect(resolveAIMcpToolExecutionPolicy({
      toolName: 'filesystem.writeFile',
      writesData: true,
    })).toMatchObject({
      requiresAIActionRiskPolicy: true,
      canBypassRiskPolicy: false,
    });
  });
});

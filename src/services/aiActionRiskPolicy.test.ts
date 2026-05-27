import { describe, expect, it } from 'vitest';
import { decideAIActionExecutionMode } from './aiActionRiskPolicy';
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
    'toolName' | 'riskLevel' | 'confidence' | 'targetRefs'
  >> = {},
): Pick<AIActionProposal, 'toolName' | 'riskLevel' | 'confidence' | 'targetRefs'> => ({
  toolName: 'task.markStatus',
  riskLevel: 'low',
  confidence: 0.9,
  targetRefs: [TARGET_REF],
  ...overrides,
});

describe('decideAIActionExecutionMode', () => {
  it('auto-executes a confident low-risk single task status action with undo', () => {
    expect(decideAIActionExecutionMode(createProposal(), { undoAvailable: true })).toMatchObject({
      riskLevel: 'low',
      executionMode: 'auto',
    });
  });

  it('auto-executes a confident low-risk single task date update with undo', () => {
    expect(decideAIActionExecutionMode(
      createProposal({
        toolName: 'task.updateFields',
      }),
      { undoAvailable: true },
    )).toMatchObject({
      riskLevel: 'low',
      executionMode: 'auto',
    });
  });

  it('downgrades low confidence actions to confirmation', () => {
    expect(decideAIActionExecutionMode(
      createProposal({ confidence: 0.6 }),
      { undoAvailable: true },
    )).toMatchObject({
      riskLevel: 'low',
      executionMode: 'confirm',
    });
  });

  it('requires confirmation for medium and high risk actions', () => {
    expect(decideAIActionExecutionMode(
      createProposal({ riskLevel: 'medium' }),
      { undoAvailable: true },
    ).executionMode).toBe('confirm');
    expect(decideAIActionExecutionMode(
      createProposal({ riskLevel: 'high' }),
      { undoAvailable: true },
    ).executionMode).toBe('confirm');
  });

  it('blocks blocked and unknown tools', () => {
    expect(decideAIActionExecutionMode(
      createProposal({ toolName: 'blocked.sync', riskLevel: 'blocked' }),
      { undoAvailable: true },
    )).toMatchObject({
      riskLevel: 'blocked',
      executionMode: 'blocked',
    });
    expect(decideAIActionExecutionMode(
      createProposal({ toolName: 'unknown.tool' }),
      { undoAvailable: true },
    ).executionMode).toBe('blocked');
  });

  it('blocks delete, bulk, and settings action names even when model risk is low', () => {
    for (const toolName of ['task.delete', 'task.bulkUpdate', 'settings.update']) {
      expect(decideAIActionExecutionMode(
        createProposal({ toolName }),
        { undoAvailable: true },
      )).toMatchObject({
        riskLevel: 'blocked',
        executionMode: 'blocked',
      });
    }
  });

  it('downgrades multiple target actions to confirmation', () => {
    expect(decideAIActionExecutionMode(
      createProposal({
        targetRefs: [
          TARGET_REF,
          { ...TARGET_REF, sourceId: 'task-export-2', label: '周报整理' },
        ],
      }),
      { undoAvailable: true },
    )).toMatchObject({
      riskLevel: 'low',
      executionMode: 'confirm',
    });
  });
});

import { describe, expect, it } from 'vitest';
import { AI_ACTION_REGISTRY } from './actionRegistry';
import type { AIActionRiskLevel } from '../../types/ai';

const EXPECTED_ACTIVE_TOOLS = [
  'task.markStatus',
  'task.updateFields',
  'journal.appendDailySummary',
  'weeklyReview.append',
];

const EXPECTED_BLOCKED_TOOLS = [
  'blocked.sync',
  'blocked.account',
  'blocked.apiKey',
  'blocked.delete',
  'blocked.bulk',
  'blocked.settings',
];

const VALID_RISK_LEVELS: AIActionRiskLevel[] = ['low', 'medium', 'high', 'blocked'];

describe('AI_ACTION_REGISTRY', () => {
  it('includes the first executable LifeManager action tools', () => {
    expect(Object.keys(AI_ACTION_REGISTRY)).toEqual(
      expect.arrayContaining(EXPECTED_ACTIVE_TOOLS),
    );
  });

  it('includes blocked placeholders for sensitive action families', () => {
    expect(Object.keys(AI_ACTION_REGISTRY)).toEqual(
      expect.arrayContaining(EXPECTED_BLOCKED_TOOLS),
    );
    for (const toolName of EXPECTED_BLOCKED_TOOLS) {
      expect(AI_ACTION_REGISTRY[toolName]?.riskDefault).toBe('blocked');
    }
  });

  it('defines the minimum contract for every registered action', () => {
    for (const [toolName, definition] of Object.entries(AI_ACTION_REGISTRY)) {
      expect(definition.toolName).toBe(toolName);
      expect(definition.label.length).toBeGreaterThan(0);
      expect(VALID_RISK_LEVELS).toContain(definition.riskDefault);
      expect(typeof definition.requiresUndoForAuto).toBe('boolean');
      expect(definition.argumentSchema).toEqual(
        expect.objectContaining({
          type: 'object',
          required: expect.any(Array),
          properties: expect.any(Object),
        }),
      );
    }
  });
});

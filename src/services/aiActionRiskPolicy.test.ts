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
    'toolName' | 'riskLevel' | 'confidence' | 'targetRefs' | 'arguments'
  >> = {},
): Pick<AIActionProposal, 'toolName' | 'riskLevel' | 'confidence' | 'targetRefs'>
  & { arguments?: unknown } => ({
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

  it('blocks hard-delete, permanent, and clear action families by keyword', () => {
    for (const toolName of [
      'task.hardDelete',
      'task.permanentlyDelete',
      'journal.clearDay',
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

  it('routes registered soft-delete tools to confirmation instead of keyword blocking', () => {
    expect(decideAIActionExecutionMode(
      createProposal({
        toolName: 'task.softDelete',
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

  it('never auto-executes when an explicit force-confirm reason is provided', () => {
    const decision = decideAIActionExecutionMode(createProposal(), {
      undoAvailable: true,
      forceConfirmReason: '未识别到打卡数值，需要用户确认',
    });

    expect(decision).toMatchObject({
      riskLevel: 'low',
      executionMode: 'confirm',
      reason: '未识别到打卡数值，需要用户确认',
    });
  });
});

describe('高危速修 2026-10-28：数组整体替换覆写形状（H4）与撤销能力防线（M7）', () => {
  it('课表 schedule 显式提供时识别为覆写形状，升为高风险确认', () => {
    expect(decideAIActionExecutionMode(createProposal({
      toolName: 'course.upsert',
      arguments: {
        name: '高等数学',
        schedule: [{ dayOfWeek: 1, startTime: '08:00', endTime: '09:40' }],
      },
    }), { undoAvailable: true })).toMatchObject({
      riskLevel: 'high',
      executionMode: 'confirm',
    });
  });

  it('schedule 为显式空数组（清空课表）同样升为高风险确认', () => {
    expect(decideAIActionExecutionMode(createProposal({
      toolName: 'course.upsert',
      arguments: { name: '高等数学', schedule: [] },
    }), { undoAvailable: true })).toMatchObject({
      riskLevel: 'high',
      executionMode: 'confirm',
    });
  });

  it('schedule 缺省的课表更新保持低风险可自动（缺省保留既有课表路径）', () => {
    expect(decideAIActionExecutionMode(createProposal({
      toolName: 'course.upsert',
      arguments: { name: '高等数学' },
    }), { undoAvailable: true })).toMatchObject({
      riskLevel: 'low',
      executionMode: 'auto',
    });
  });

  it('缺少撤销能力时低风险高置信动作降为确认（M7 真实信号防线）', () => {
    expect(decideAIActionExecutionMode(
      createProposal(),
      { undoAvailable: false },
    )).toMatchObject({
      riskLevel: 'low',
      executionMode: 'confirm',
      reason: expect.stringContaining('撤销'),
    });
  });
});

describe('包2 G4：过去日期改期防线（decideAIActionExecutionMode）', () => {
  const dateChangeProposal = (planDate: string) => createProposal({
    toolName: 'task.updateFields',
    arguments: {
      taskId: 'task-1',
      changes: { planDate },
    },
  });

  it('改期目标在过去时升级为 confirm（A08 口径：不得静默执行）', () => {
    expect(decideAIActionExecutionMode(
      dateChangeProposal('2026-05-23'),
      { undoAvailable: true, activeDate: '2026-05-24' },
    )).toMatchObject({
      riskLevel: 'low',
      executionMode: 'confirm',
      reason: '目标日期在过去，需要用户确认',
    });
  });

  it('改期目标在当天或未来时保持 auto', () => {
    expect(decideAIActionExecutionMode(
      dateChangeProposal('2026-05-24'),
      { undoAvailable: true, activeDate: '2026-05-24' },
    ).executionMode).toBe('auto');
    expect(decideAIActionExecutionMode(
      dateChangeProposal('2026-05-26'),
      { undoAvailable: true, activeDate: '2026-05-24' },
    ).executionMode).toBe('auto');
  });

  it('未提供 activeDate 时规则跳过（向后兼容）', () => {
    expect(decideAIActionExecutionMode(
      dateChangeProposal('2020-01-01'),
      { undoAvailable: true },
    ).executionMode).toBe('auto');
  });

  it('其他工具带过去日期参数不受影响；形状异常不触发', () => {
    expect(decideAIActionExecutionMode(
      createProposal({
        toolName: 'task.create',
        arguments: { title: '新任务', planDate: '2020-01-01' },
      }),
      { undoAvailable: true, activeDate: '2026-05-24' },
    ).executionMode).toBe('auto');
    expect(decideAIActionExecutionMode(
      createProposal({
        toolName: 'task.updateFields',
        arguments: { taskId: 'task-1', changes: { planDate: 'not-a-date' } },
      }),
      { undoAvailable: true, activeDate: '2026-05-24' },
    ).executionMode).toBe('auto');
  });
});

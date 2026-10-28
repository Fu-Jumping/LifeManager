import { describe, expect, it } from 'vitest';
import { AI_ACTION_REGISTRY } from './actionRegistry';
import { defineAIActionTool, isAIActionToolUndoable } from './defineAIActionTool';

describe('阶段 2：统一工具合同 defineAIActionTool（M8 收敛）', () => {
  it('注册表全部条目经合同工厂声明 undo 与覆写形状（单一事实来源）', () => {
    for (const [toolName, definition] of Object.entries(AI_ACTION_REGISTRY)) {
      expect(definition.overwriteShape, toolName).toBeDefined();
      expect(definition.undo, toolName).toEqual({ available: expect.any(Boolean) });
      expect(definition.argumentSchema, toolName).toBeDefined();
      expect(definition.riskDefault, toolName).toBeDefined();
    }
  });

  it('撤销能力声明与 blocked 占位一一对应（blocked 不可撤销、真实工具可撤销）', () => {
    for (const [toolName, definition] of Object.entries(AI_ACTION_REGISTRY)) {
      expect(definition.undo.available, toolName).toBe(!toolName.startsWith('blocked.'));
    }
  });

  it('数组整体替换形状当前仅 course.upsert 声明（合同元数据驱升确认）', () => {
    const arrayReplaceTools = Object.entries(AI_ACTION_REGISTRY)
      .filter(([, definition]) => definition.overwriteShape === 'array-replace')
      .map(([toolName]) => toolName);
    expect(arrayReplaceTools).toEqual(['course.upsert']);
  });

  it('合同工厂原样返回定义（不引入隐式转换层）', () => {
    const definition = defineAIActionTool({
      toolName: 'test.tool',
      label: '测试',
      riskDefault: 'low',
      argumentSchema: { type: 'object', required: [], properties: {} },
      overwriteShape: 'none',
      undo: { available: true },
    });
    expect(definition.toolName).toBe('test.tool');
    expect(isAIActionToolUndoable(definition)).toBe(true);
    expect(isAIActionToolUndoable(null)).toBe(false);
  });
});

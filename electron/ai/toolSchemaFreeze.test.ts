// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AgentMessage, AgentToolDefinition } from './agentToolTypes';
import {
  canonicalizeJsonValue,
  freezeToolDefinitions,
  stripForeignProviderMeta,
} from './toolSchemaFreeze';

describe('toolSchemaFreeze', () => {
  it('canonicalizes nested objects with sorted keys, omits undefined, and preserves array order', () => {
    const input = {
      z: 1,
      a: {
        d: undefined,
        c: [
          { y: 2, x: 1 },
          { b: 2, a: 1, skip: undefined },
        ],
        b: 'hello',
      },
      skipTop: undefined,
    };

    const canonical = canonicalizeJsonValue(input);
    expect(JSON.stringify(canonical)).toBe(
      '{"a":{"b":"hello","c":[{"x":1,"y":2},{"a":1,"b":2}]},"z":1}',
    );
  });

  it('freezes tool definitions deterministically regardless of tool or key ordering', () => {
    const toolsA: AgentToolDefinition[] = [
      {
        name: 'update_task',
        description: 'Update task fields',
        strict: true,
        parameters: {
          type: 'object',
          required: ['id'],
          properties: {
            title: { type: 'string' },
            id: { type: 'string' },
          },
        },
      },
      {
        name: 'create_task',
        description: 'Create task',
        strict: undefined,
        parameters: {
          type: 'object',
          properties: {
            dueDate: { type: 'string' },
            title: { type: 'string' },
          },
        },
      },
    ];

    const toolsB: AgentToolDefinition[] = [
      {
        name: 'create_task',
        description: 'Create task',
        parameters: {
          properties: {
            title: { type: 'string' },
            dueDate: { type: 'string' },
          },
          type: 'object',
        },
      },
      {
        name: 'update_task',
        description: 'Update task fields',
        parameters: {
          properties: {
            id: { type: 'string' },
            title: { type: 'string' },
          },
          required: ['id'],
          type: 'object',
        },
        strict: true,
      },
    ];

    const frozenA = freezeToolDefinitions(toolsA);
    const frozenB = freezeToolDefinitions(toolsB);

    expect(frozenA.tools.map((tool) => tool.name)).toEqual(['create_task', 'update_task']);
    expect(frozenA.serializedToolsJson).toBe(frozenB.serializedToolsJson);
    expect(frozenA.schemaHash).toBe(frozenB.schemaHash);
    expect(frozenA.schemaHash).toMatch(/^[0-9a-f]{64}$/);
    expect(Object.isFrozen(frozenA.tools)).toBe(true);
    expect(Object.isFrozen(frozenA.tools[0])).toBe(true);
    expect(Object.isFrozen(frozenA.tools[0].parameters)).toBe(true);
  });

  it('produces identical hash for empty tool list and different hashes when schema changes', () => {
    const empty = freezeToolDefinitions([]);
    expect(empty.serializedToolsJson).toBe('[]');
    expect(empty.schemaHash).toMatch(/^[0-9a-f]{64}$/);

    const v1 = freezeToolDefinitions([
      {
        name: 'ping',
        description: 'v1',
        parameters: { type: 'object', properties: {} },
      },
    ]);
    const v2 = freezeToolDefinitions([
      {
        name: 'ping',
        description: 'v2',
        parameters: { type: 'object', properties: {} },
      },
    ]);
    expect(v1.schemaHash).not.toBe(v2.schemaHash);
  });

  it('strips foreign providerMeta and toolCall extraContent without mutating source messages', () => {
    const messages: AgentMessage[] = [
      { role: 'user', content: '查下今天的任务' },
      {
        role: 'assistant',
        content: '',
        reasoningContent: '先调用查询工具',
        providerMeta: {
          providerPreset: 'gemini-openai',
          extraContent: { google: { thought_signature: 'sig-top' } },
        },
        toolCalls: [
          {
            id: 'call_1',
            name: 'list_tasks',
            argumentsRaw: '{"date":"2026-12-10"}',
            argumentsParsed: { date: '2026-12-10' },
            extraContent: { google: { thought_signature: 'sig-tool' } },
          },
        ],
      },
      {
        role: 'tool',
        toolCallId: 'call_1',
        toolName: 'list_tasks',
        content: '{"tasks":[]}',
      },
    ];

    const samePreset = stripForeignProviderMeta(messages, 'gemini-openai');
    expect(samePreset[1]).toEqual(messages[1]);

    const foreignPreset = stripForeignProviderMeta(messages, 'deepseek');
    expect(foreignPreset[1]).toEqual({
      role: 'assistant',
      content: '',
      reasoningContent: '先调用查询工具',
      toolCalls: [
        {
          id: 'call_1',
          name: 'list_tasks',
          argumentsRaw: '{"date":"2026-12-10"}',
          argumentsParsed: { date: '2026-12-10' },
        },
      ],
    });
    expect((foreignPreset[1] as Extract<AgentMessage, { role: 'assistant' }>).providerMeta).toBeUndefined();
    expect(
      (foreignPreset[1] as Extract<AgentMessage, { role: 'assistant' }>).toolCalls?.[0].extraContent,
    ).toBeUndefined();

    // Original message object must remain untouched.
    expect(
      (messages[1] as Extract<AgentMessage, { role: 'assistant' }>).providerMeta?.extraContent,
    ).toEqual({ google: { thought_signature: 'sig-top' } });
    expect(
      (messages[1] as Extract<AgentMessage, { role: 'assistant' }>).toolCalls?.[0].extraContent,
    ).toEqual({ google: { thought_signature: 'sig-tool' } });
  });
});

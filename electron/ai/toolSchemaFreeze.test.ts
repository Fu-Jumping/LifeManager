// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { AgentMessage, AgentToolDefinition } from './agentToolTypes';
import {
  adaptToolDefinitionForProvider,
  buildToolWireNameCodec,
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

  it('preserves caller order when preserveOrder is true (frozen Core prefix + tail-appended extra tools)', () => {
    const coreTools: AgentToolDefinition[] = [
      {
        name: 'zeta_core',
        description: 'Core tool',
        parameters: { type: 'object', properties: { b: { type: 'string' }, a: { type: 'number' } } },
      },
      {
        name: 'mid_core',
        description: 'Core tool 2',
        parameters: { type: 'object', properties: {} },
      },
    ];
    const extraTool: AgentToolDefinition = {
      name: 'alpha_extra',
      description: 'Dynamically appended extra tool',
      parameters: { type: 'object', properties: { z: { type: 'boolean' }, a: { type: 'string' } } },
    };

    const preserved = freezeToolDefinitions([...coreTools, extraTool], { preserveOrder: true });
    expect(preserved.tools.map((tool) => tool.name)).toEqual([
      'zeta_core',
      'mid_core',
      'alpha_extra',
    ]);
    // Nested parameters are still canonicalized & frozen for KV prefix byte stability.
    expect(JSON.stringify(preserved.tools[0].parameters)).toBe(
      '{"properties":{"a":{"type":"number"},"b":{"type":"string"}},"type":"object"}',
    );
    expect(Object.isFrozen(preserved.tools)).toBe(true);
    expect(Object.isFrozen(preserved.tools[2].parameters)).toBe(true);

    // Default preserveOrder=false continues to sort alphabetically.
    const sorted = freezeToolDefinitions([...coreTools, extraTool]);
    expect(sorted.tools.map((tool) => tool.name)).toEqual([
      'alpha_extra',
      'mid_core',
      'zeta_core',
    ]);
    expect(preserved.schemaHash).not.toBe(sorted.schemaHash);
  });

  it('memoizes already-frozen tool arrays in O(1) via WeakMap without re-sorting', () => {
    const tools: AgentToolDefinition[] = [
      { name: 'zeta_core', description: 'Core', parameters: { type: 'object', properties: {} } },
      { name: 'alpha_extra', description: 'Extra', parameters: { type: 'object', properties: {} } },
    ];

    const frozenPreserved = freezeToolDefinitions(tools, { preserveOrder: true });
    // Calling freezeToolDefinitions(alreadyFrozenList) with omitted options (e.g. inside prepareAgentStepContext)
    // must return the exact cached result reference without re-sorting.
    const refrozenDefault = freezeToolDefinitions(frozenPreserved.tools);
    expect(refrozenDefault).toBe(frozenPreserved);
    expect(refrozenDefault.tools.map((tool) => tool.name)).toEqual(['zeta_core', 'alpha_extra']);

    const refrozenPreserved = freezeToolDefinitions(frozenPreserved.tools, { preserveOrder: true });
    expect(refrozenPreserved).toBe(frozenPreserved);

    // Explicit preserveOrder: false on a non-alphabetical frozen list re-sorts alphabetically.
    const resorted = freezeToolDefinitions(frozenPreserved.tools, { preserveOrder: false });
    expect(resorted).not.toBe(frozenPreserved);
    expect(resorted.tools.map((tool) => tool.name)).toEqual(['alpha_extra', 'zeta_core']);

    // Already alphabetically sorted frozen list hits cache for both omitted and preserveOrder: true.
    expect(freezeToolDefinitions(resorted.tools)).toBe(resorted);
    expect(freezeToolDefinitions(resorted.tools, { preserveOrder: true })).toBe(resorted);
    expect(freezeToolDefinitions(resorted.tools, { preserveOrder: false })).toBe(resorted);
  });

  it('AI-150: detects circular canonicalization, wire name collisions, missing sourcePreset, and model mismatch', () => {
    const circular: Record<string, unknown> = { a: 1 };
    circular.self = circular;
    expect(() => canonicalizeJsonValue(circular)).toThrow('circular');

    // Non-circular shared reference (DAG) must still succeed
    const sharedLeaf = { b: 2, a: 1 };
    expect(JSON.stringify(canonicalizeJsonValue({ x: sharedLeaf, y: sharedLeaf }))).toBe(
      '{"x":{"a":1,"b":2},"y":{"a":1,"b":2}}',
    );

    expect(() => buildToolWireNameCodec([
      { name: 'foo.bar', description: 'a', parameters: {} },
      { name: 'foo__bar', description: 'b', parameters: {} },
    ], true)).toThrow('collision');

    const messages: AgentMessage[] = [
      {
        role: 'assistant',
        content: '',
        providerMeta: {
          extraContent: { google: { thought_signature: 'orphan' } },
        },
        toolCalls: [
          {
            id: 'c1',
            name: 't',
            argumentsRaw: '{}',
            extraContent: { google: { thought_signature: 'tc-orphan' } },
          },
        ],
      },
      {
        role: 'assistant',
        content: '',
        providerMeta: {
          providerPreset: 'new-api',
          model: 'gemini-2.5-pro',
          extraContent: { google: { thought_signature: 'gem' } },
        },
      },
    ];
    const strippedMissingPreset = stripForeignProviderMeta(messages, 'new-api', 'deepseek-chat');
    expect((strippedMissingPreset[0] as Extract<AgentMessage, { role: 'assistant' }>).providerMeta).toBeUndefined();
    expect((strippedMissingPreset[0] as Extract<AgentMessage, { role: 'assistant' }>).toolCalls?.[0].extraContent).toBeUndefined();
    expect((strippedMissingPreset[1] as Extract<AgentMessage, { role: 'assistant' }>).providerMeta).toBeUndefined();
  });

  it('LLM-21: adapts tool schemas for strict providers without mutating frozen definitions', () => {
    const tool: AgentToolDefinition = {
      name: 'task.update',
      description: 'Update task',
      strict: true,
      parameters: {
        type: 'object',
        properties: {
          tags: { type: 'array', minItems: 2, items: { type: 'string' } },
          count: { type: 'number', minimum: 1, maximum: 10 },
          endDate: { type: ['string', 'null'] },
          recurringRule: { type: 'object', description: 'free-form rule object' },
        },
      },
    };
    const adaptedStrict = adaptToolDefinitionForProvider(tool, {
      allowStrictToolSchema: true,
      allowNullableUnion: false,
    });
    expect(adaptedStrict.strict).toBeUndefined();
    const props = adaptedStrict.parameters.properties as Record<string, Record<string, unknown>>;
    expect(props.tags.minItems).toBeUndefined();
    expect(props.count.minimum).toBeUndefined();
    expect(props.count.maximum).toBeUndefined();
    expect(props.endDate).toEqual({ anyOf: [{ type: 'string' }, { type: 'null' }] });
    // Source tool parameters stay untouched
    expect((tool.parameters.properties as Record<string, Record<string, unknown>>).tags.minItems).toBe(2);
  });

  it('moves type-specific keywords into the non-null anyOf branch and disables strict for open nullable objects when allowNullableUnion is false', () => {
    const tool: AgentToolDefinition = {
      name: 'task.patch_nullable',
      description: 'Patch nullable fields',
      strict: true,
      parameters: {
        type: 'object',
        properties: {
          note: {
            type: ['string', 'null'],
            description: 'Optional note',
            pattern: '^[a-z]+$',
            format: 'date',
          },
          openMeta: {
            type: ['object', 'null'],
            description: 'Free-form nullable object',
          },
        },
        required: ['note', 'openMeta'],
        additionalProperties: false,
      },
    };

    const adapted = adaptToolDefinitionForProvider(tool, {
      allowStrictToolSchema: true,
      allowNullableUnion: false,
    });
    const props = adapted.parameters.properties as Record<string, Record<string, unknown>>;
    expect(props.note).toEqual({
      description: 'Optional note',
      anyOf: [
        { type: 'string', format: 'date' },
        { type: 'null' },
      ],
    });
    expect(props.note.pattern).toBeUndefined();
    expect(props.note.format).toBeUndefined();
    // openMeta is an open object inside anyOf -> strict must be dropped
    expect(adapted.strict).toBeUndefined();

    // Non-strict mode retains type-specific keywords inside the non-null branch (not as invalid siblings of anyOf)
    const adaptedNonStrict = adaptToolDefinitionForProvider(tool, {
      allowStrictToolSchema: false,
      allowNullableUnion: false,
    });
    const nonStrictProps = adaptedNonStrict.parameters.properties as Record<string, Record<string, unknown>>;
    expect(nonStrictProps.note).toEqual({
      description: 'Optional note',
      anyOf: [
        { type: 'string', pattern: '^[a-z]+$', format: 'date' },
        { type: 'null' },
      ],
    });
  });
});

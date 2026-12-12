// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { freezeToolDefinitions } from '../toolSchemaFreeze';
import type { AgentRegisteredTool, AgentToolContext } from './toolContract';
import { createAgentToolRegistry } from './toolRegistry';

const makeContext = (overrides: Partial<AgentToolContext> = {}): AgentToolContext => ({
  runId: 'run-1',
  sessionId: 'session-1',
  nowIso: '2026-12-10T09:00:00.000Z',
  userInput: '帮我安排今天的学习计划',
  ...overrides,
});

const makeTool = (
  name: string,
  overrides: Partial<AgentRegisteredTool> = {},
): AgentRegisteredTool => ({
  definition: {
    name,
    description: `Tool ${name}`,
    parameters: {
      type: 'object',
      properties: {
        b: { type: 'string' },
        a: { type: 'number' },
      },
    },
  },
  riskTier: 'read',
  readOnly: true,
  execute: async (args) => ({
    kind: 'ok',
    data: args,
    summary: `Executed ${name}`,
  }),
  ...overrides,
});

describe('toolRegistry', () => {
  it('stores tools sorted ascending by name with canonical frozen parameters for prefix cache stability', () => {
    const registryA = createAgentToolRegistry([
      makeTool('z.tool'),
      makeTool('a.tool'),
      makeTool('m.tool'),
    ]);
    const registryB = createAgentToolRegistry([
      makeTool('m.tool'),
      makeTool('z.tool'),
      makeTool('a.tool'),
    ]);

    const defsA = registryA.listDefinitions();
    const defsB = registryB.listDefinitions();

    expect(defsA.map((d) => d.name)).toEqual(['a.tool', 'm.tool', 'z.tool']);
    expect(freezeToolDefinitions(defsA).schemaHash).toBe(
      freezeToolDefinitions(defsB).schemaHash,
    );
    expect(Object.isFrozen(defsA[0])).toBe(true);
    expect(Object.isFrozen(defsA[0]?.parameters)).toBe(true);
  });

  it('rejects duplicate or invalid tool names loudly on construction', () => {
    expect(() =>
      createAgentToolRegistry([makeTool('dup.tool'), makeTool('dup.tool')]),
    ).toThrow(/重复工具名/);

    expect(() => createAgentToolRegistry([makeTool('   ')])).toThrow(/非空字符串/);
    expect(() => createAgentToolRegistry([makeTool(' bad.name ')])).toThrow(/首尾空白/);
  });

  it('excludes tier_c from listDefinitions even when requested in allowedTools and filters by allowedTools', () => {
    const registry = createAgentToolRegistry([
      makeTool('records.query', { riskTier: 'read', readOnly: true }),
      makeTool('notes.create_note', { riskTier: 'tier_b', readOnly: false }),
      makeTool('system.wipe', { riskTier: 'tier_c', readOnly: false }),
    ]);

    expect(registry.listDefinitions().map((d) => d.name)).toEqual([
      'notes.create_note',
      'records.query',
    ]);

    expect(
      registry
        .listDefinitions(new Set(['records.query', 'system.wipe']))
        .map((d) => d.name),
    ).toEqual(['records.query']);

    expect(registry.listDefinitions(new Set())).toEqual([]);
    expect(registry.getTool('system.wipe')?.riskTier).toBe('tier_c');
  });

  it('blocks missing tools, disallowed tools, tier_c tools, and aborted signals before execution', async () => {
    const executeSpy = vi.fn(async () => ({
      kind: 'ok' as const,
      data: {},
      summary: 'ok',
    }));

    const registry = createAgentToolRegistry([
      makeTool('records.query', { execute: executeSpy }),
      makeTool('danger.wipe', { riskTier: 'tier_c', readOnly: false, execute: executeSpy }),
    ]);

    const abortedController = new AbortController();
    abortedController.abort();
    const abortedOutcome = await registry.executeToolCall(
      { id: 'c1', name: 'records.query', args: {} },
      makeContext({ signal: abortedController.signal }),
    );
    expect(abortedOutcome).toMatchObject({
      kind: 'blocked',
      code: 'error',
      recoverable: false,
    });

    const missingOutcome = await registry.executeToolCall(
      { id: 'c2', name: 'unknown.tool', args: {} },
      makeContext(),
    );
    expect(missingOutcome).toMatchObject({
      kind: 'blocked',
      code: 'not_found',
      recoverable: true,
    });

    const notAllowedOutcome = await registry.executeToolCall(
      { id: 'c3', name: 'records.query', args: {} },
      makeContext({ allowedTools: new Set(['notes.read']) }),
    );
    expect(notAllowedOutcome).toMatchObject({
      kind: 'blocked',
      code: 'tool_not_allowed',
      recoverable: false,
    });

    const tierCOutcome = await registry.executeToolCall(
      { id: 'c4', name: 'danger.wipe', args: {} },
      makeContext({ allowedTools: new Set(['danger.wipe']) }),
    );
    expect(tierCOutcome).toEqual({
      kind: 'blocked',
      code: 'tier_c_forbidden',
      message: expect.stringContaining('高风险操作'),
      recoverable: false,
    });
    expect(tierCOutcome.kind === 'blocked' ? tierCOutcome.message : '').not.toContain('Tier C');

    expect(executeSpy).not.toHaveBeenCalled();
  });

  it('validates arguments, passes normalized args and currentToolCallId, and catches thrown tool errors', async () => {
    const registry = createAgentToolRegistry([
      makeTool('validated.tool', {
        validateArgs: (args) => {
          if (typeof args.count !== 'number') {
            return { ok: false, error: 'count 必须是数字' };
          }
          return { ok: true, normalized: { count: Math.trunc(args.count) } };
        },
        execute: async (args, ctx) => ({
          kind: 'ok',
          data: { args, callId: ctx.currentToolCallId },
          summary: 'ok',
        }),
      }),
      makeTool('throwing.tool', {
        execute: async () => {
          throw new Error('底层读取故障');
        },
      }),
    ]);

    const badShape = await registry.executeToolCall(
      { id: 'c1', name: 'validated.tool', args: ['not-an-object'] as unknown as Record<string, unknown> },
      makeContext(),
    );
    expect(badShape).toMatchObject({
      kind: 'blocked',
      code: 'invalid_args',
      recoverable: true,
    });

    const badValidation = await registry.executeToolCall(
      { id: 'c2', name: 'validated.tool', args: { count: 'abc' } },
      makeContext(),
    );
    expect(badValidation).toEqual({
      kind: 'blocked',
      code: 'invalid_args',
      message: 'count 必须是数字',
      recoverable: true,
    });

    const validOutcome = await registry.executeToolCall(
      { id: 'call-99', name: 'validated.tool', args: { count: 4.8 } },
      makeContext(),
    );
    expect(validOutcome).toEqual({
      kind: 'ok',
      data: { args: { count: 4 }, callId: 'call-99' },
      summary: 'ok',
    });

    const errorOutcome = await registry.executeToolCall(
      { id: 'c3', name: 'throwing.tool', args: {} },
      makeContext(),
    );
    expect(errorOutcome).toEqual({
      kind: 'blocked',
      code: 'error',
      message: '底层读取故障',
      recoverable: true,
    });
  });

  it('blocks outcome if signal aborts during asynchronous tool execution', async () => {
    const controller = new AbortController();
    const registry = createAgentToolRegistry([
      makeTool('slow.tool', {
        execute: async () => {
          controller.abort();
          return { kind: 'ok', data: { ok: true }, summary: 'done' };
        },
      }),
    ]);

    const outcome = await registry.executeToolCall(
      { id: 'c-abort', name: 'slow.tool', args: {} },
      makeContext({ signal: controller.signal }),
    );
    expect(outcome).toMatchObject({
      kind: 'blocked',
      code: 'error',
      recoverable: false,
    });
  });
});

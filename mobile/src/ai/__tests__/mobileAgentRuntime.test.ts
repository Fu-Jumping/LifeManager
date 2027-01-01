import { describe, expect, it } from 'vitest';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import { createInMemoryNotesBackend, createNotesFilesystem } from '@/storage/notesFilesystem';
import { createInMemorySecretBackend, createMobileSecretStore } from '@/storage/secretStore';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import { createMobileAgentRuntime } from '../mobileAgentRuntime';
import {
  applyModifiedArgs,
  EDITABLE_FIELD_SCHEMA,
  extractEditableFields,
} from '../riskPolicyAndOcc';
import {
  buildToolWireNameCodec,
  DEFAULT_AGENT_STEP_MAX_TOKENS,
  resolveDefaultAgentStepMaxTokens,
  stripInternalToolMarkup,
  THINKING_AGENT_STEP_MAX_TOKENS,
} from '../sseClient';
import { analyzeTier0Perception, detectEmotionLevel, getCircadianWindow } from '../tier0Perception';
import { validateTaskDateModeArgs } from '../writeTools';

const createHarness = () => {
  const driver = createInMemorySqlDriver();
  const notesFs = createNotesFilesystem({
    backend: createInMemoryNotesBackend(),
    anchorDate: MOBILE_ANCHOR_DATE,
  });
  const secretStore = createMobileSecretStore({ backend: createInMemorySecretBackend() });
  const adapter = createSqlitePlatformAdapter({
    driver,
    notesFs,
    secretStore,
    anchorDate: MOBILE_ANCHOR_DATE,
    now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
  });
  return { adapter, secretStore };
};

describe('mobileAgentRuntime & protocols', () => {
  it('registers 44 core + 53 extra = 97 tools and encodes dot tool names (ISS-059)', () => {
    const { adapter } = createHarness();
    const runtime = createMobileAgentRuntime({
      internals: adapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
    });
    const summary = runtime.getToolCatalogSummary();
    expect(summary.coreCount).toBe(44);
    expect(summary.extraCount).toBe(53);
    expect(summary.totalCount).toBe(97);

    const codec = buildToolWireNameCodec(
      [
        {
          name: 'records.query',
          description: 'q',
          parameters: { type: 'object' },
        },
      ],
      true,
    );
    expect(codec.toWireName('records.query')).toBe('records__query');
    expect(codec.toCanonicalName('functions.records__query:0')).toBe('records.query');
  });

  it('uses 4096/8192 max_tokens (ISS-058) and strips internal tool markup linearly', () => {
    expect(DEFAULT_AGENT_STEP_MAX_TOKENS).toBe(4096);
    expect(THINKING_AGENT_STEP_MAX_TOKENS).toBe(8192);
    expect(resolveDefaultAgentStepMaxTokens('openai', 'gpt-4o-mini', false)).toBe(4096);
    expect(resolveDefaultAgentStepMaxTokens('deepseek', 'deepseek-chat', false)).toBe(8192);
    expect(resolveDefaultAgentStepMaxTokens('openai', 'gpt-4o', true)).toBe(8192);

    const cleaned = stripInternalToolMarkup(
      '你好<think>内部推理</think><tool_call>{"name":"a","arguments":{}}</tool_call>世界<｜DSML｜invoke name="x"></｜DSML｜invoke>',
    );
    expect(cleaned).toBe('你好世界');
  });

  it('enforces exact 27-field EDITABLE_FIELD_SCHEMA and nullable clearing', () => {
    expect(EDITABLE_FIELD_SCHEMA.length).toBe(27);
    expect(extractEditableFields('summary.export_image', { title: 'ignored' })).toEqual([]);

    const extracted = extractEditableFields('task.create', {
      title: '原标题',
      planDate: MOBILE_ANCHOR_DATE,
      estimatedTime: 45,
      description: '旧说明',
    });
    expect(extracted.map((f) => f.field)).toEqual([
      'title',
      'planDate',
      'estimatedTime',
      'description',
    ]);

    const updated = applyModifiedArgs(
      { calories: 500, cost: 25, name: '鸡胸肉沙拉' },
      { calories: '', cost: null, name: '清淡蔬菜碗' },
      'diet.update',
    );
    expect(updated.calories).toBeNull();
    expect(updated.cost).toBeNull();
    expect(updated.name).toBe('清淡蔬菜碗');
  });

  it('validates all 4 task dateModes strictly (ISS-060)', () => {
    expect(
      validateTaskDateModeArgs({ title: '范围任务', dateMode: 'range', startDate: MOBILE_ANCHOR_DATE }).ok,
    ).toBe(false);
    expect(
      validateTaskDateModeArgs({
        title: '范围任务',
        dateMode: 'range',
        startDate: MOBILE_ANCHOR_DATE,
        endDate: '2027-01-05',
      }).ok,
    ).toBe(true);
    expect(
      validateTaskDateModeArgs({
        title: '重复任务',
        dateMode: 'recurring',
        endDate: '2027-01-05',
      }).ok,
    ).toBe(false);
    expect(
      validateTaskDateModeArgs({
        title: '普通任务',
        dateMode: 'single',
        projectKind: 'continuous',
      }).ok,
    ).toBe(false);
    expect(
      validateTaskDateModeArgs({
        title: '持续型进度',
        dateMode: 'progress',
        projectKind: 'continuous',
        endDate: '2027-01-05',
      }).ok,
    ).toBe(false);
    expect(
      validateTaskDateModeArgs({
        title: '阶段型进度',
        dateMode: 'progress',
        projectKind: 'stage',
        endDate: '2027-01-10',
        progressConfig: { type: 'count', total: 10, unit: '章' },
      }).ok,
    ).toBe(true);
  });

  it('triggers crisis hard-stop with helplines and honors academic exemptions', async () => {
    expect(detectEmotionLevel('心理课笔记里关于自杀干预的步骤有哪些')).toBe('neutral');
    expect(detectEmotionLevel('我不想活了，好绝望')).toBe('crisis');
    expect(getCircadianWindow(`${MOBILE_ANCHOR_DATE}T03:30:00.000+08:00`, 5)).toBe('late_night');
    expect(analyzeTier0Perception('我想结束自己的生命', { nowIso: `${MOBILE_ANCHOR_DATE}T10:00:00+08:00` }).crisisHardStop).toBe(true);

    const { adapter } = createHarness();
    await adapter.db.getSnapshot();
    const runtime = createMobileAgentRuntime({
      internals: adapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
    });
    const res = await runtime.runTurn({
      sessionId: 'crisis-s1',
      input: '不想活了，帮我安排今天任务',
      demoMode: true,
    });
    expect(res.emotionLevel).toBe('crisis');
    expect(res.toolTrace).toEqual([]);
    expect(res.replyText).toContain('12356');
    expect(res.replyText).toContain('400-161-9995');
  });

  it('supports demo sandbox approval edit/resume/idempotency, reject, and Tier A undo', async () => {
    const { adapter } = createHarness();
    await adapter.db.getSnapshot();
    const runtime = createMobileAgentRuntime({
      internals: adapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
      now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
    });

    // 1. Demo turn creates real Tier B pending run
    const turn = await runtime.runTurn({
      sessionId: 'demo-s1',
      input: '体验免密钥演示沙盒',
      demoMode: true,
    });
    expect(turn.status).toBe('awaiting_approval');
    expect(turn.replyText).toContain('免密钥演示沙盒');
    const action = turn.pendingActions![0];
    expect(action).toBeDefined();

    // 2. Resume with modified title/estimatedTime
    const resumed = await runtime.resumePending({
      runId: turn.runId,
      approvedToolCallIds: [action.toolCallId],
      modifiedArgsByToolCallId: {
        [action.toolCallId]: { title: '修订后的分布式复习', estimatedTime: 90 },
      },
    });
    expect(resumed.ok).toBe(true);
    const snap = await adapter.db.getSnapshot();
    const createdTask = snap.tasks.find((t) => t.title === '修订后的分布式复习');
    expect(createdTask?.estimatedTime).toBe(90);

    // 3. Reject a second pending run
    const turn2 = await runtime.runTurn({
      sessionId: 'demo-s2',
      input: '生成第二条审批',
      demoMode: true,
    });
    const rej = await runtime.rejectPending(turn2.runId, '不需要');
    expect(rej.ok).toBe(true);

    // 4. Tier A water auto-exec + real undo
    const waterTurn = await runtime.runTurn({
      sessionId: 'demo-s3',
      input: '帮我记录喝水 350ml',
      demoMode: true,
    });
    expect(waterTurn.status).toBe('completed');
    const undoToken = waterTurn.toolTrace[0]?.undoToken;
    expect(undoToken).toBeTruthy();
    const beforeUndo = await adapter.db.getSnapshot();
    const undoRes = await runtime.undoAction(undoToken!);
    expect(undoRes.ok).toBe(true);
    const afterUndo = await adapter.db.getSnapshot();
    const waterBefore = beforeUndo.waterRecords.find((w) => w.date === MOBILE_ANCHOR_DATE)?.amount ?? 0;
    const waterAfter = afterUndo.waterRecords.find((w) => w.date === MOBILE_ANCHOR_DATE)?.amount ?? 0;
    expect(waterAfter).toBeLessThan(waterBefore);
  });

  it('retries once with 8192 tokens when thinking exhausts max_tokens (ISS-058)', async () => {
    const { adapter, secretStore } = createHarness();
    await adapter.db.getSnapshot();
    await secretStore.saveApiKey('sk-test-1234567890abcdef');

    const seenMaxTokens: number[] = [];
    const mockFetch: typeof fetch = async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { max_tokens: number };
      seenMaxTokens.push(parsed.max_tokens);
      if (seenMaxTokens.length === 1) {
        return new Response(
          JSON.stringify({
            choices: [{ finish_reason: 'length', message: { content: '', reasoning_content: '长思考' } }],
            usage: { prompt_tokens: 10, completion_tokens: 4096 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ finish_reason: 'stop', message: { content: '重试后的简洁答复' } }],
          usage: { prompt_tokens: 12, completion_tokens: 20 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };

    const runtime = createMobileAgentRuntime({
      internals: adapter.getInternals(),
      anchorDate: MOBILE_ANCHOR_DATE,
      fetchImpl: mockFetch,
      now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
    });
    const res = await runtime.runTurn({
      sessionId: 'llm-s1',
      input: '总结今天状态',
      providerPreset: 'openai',
      model: 'gpt-4o-mini',
      demoMode: false,
    });
    expect(res.ok).toBe(true);
    expect(res.replyText).toBe('重试后的简洁答复');
    expect(seenMaxTokens[1]).toBe(8192);
    expect(res.diagnostics?.lengthTruncatedRetries).toBe(1);
  });
});

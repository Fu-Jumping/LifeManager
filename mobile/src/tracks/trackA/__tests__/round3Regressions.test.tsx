import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MOBILE_ANCHOR_DATE,
  PlatformAdapterProvider,
  type MobilePlatformAdapter,
} from '@/contracts/MobilePlatformAdapter';
import { createMockPlatformAdapter } from '@/contracts/MockPlatformAdapter';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import type {
  AgentMemoryCenterSnapshot,
  AgentPendingRunSummary,
  AgentRunResult,
} from '@/shared/desktopCore';
import { PaperThemeProvider, usePaperTheme } from '@/theme';
import { AIAssistantScreen } from '../ai/AIAssistantScreen';
import { ApprovalFieldEditor } from '../ai/ApprovalFieldEditor';
import { MemoryCenterScreen } from '../ai/MemoryCenterScreen';
import { setDemoModeOverride } from '../secretStatusBus';
import { formatReadableTimestamp } from '../settings/formatTimestamp';
import { LanSyncScreen } from '../settings/LanSyncScreen';
import { SettingsScreen } from '../settings/SettingsScreen';

const mockRequestCameraPermissionsAsync = vi.fn();
let mockCameraReady = true;

vi.mock('expo-camera', () => {
  const MockCameraView: React.FC = () =>
    React.createElement('div', { 'data-testid': 'r3-mock-camera-view' });
  return {
    get CameraView() {
      return mockCameraReady ? MockCameraView : undefined;
    },
    Camera: {
      requestCameraPermissionsAsync: () => mockRequestCameraPermissionsAsync(),
    },
  };
});

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const ThemeProbe: React.FC = () => {
  const { colorModePref, themeMode } = usePaperTheme();
  return React.createElement('span', { 'data-testid': 'theme-probe' }, `${colorModePref}|${themeMode}`);
};

function renderWithProviders(adapter: MobilePlatformAdapter, node: React.ReactElement) {
  return render(
    <PaperThemeProvider>
      <PlatformAdapterProvider adapter={adapter}>{node}</PlatformAdapterProvider>
    </PaperThemeProvider>,
  );
}

function makeRunResult(overrides: Partial<AgentRunResult> = {}): AgentRunResult {
  return {
    ok: true,
    status: 'completed',
    runId: 'run-r3-1',
    sessionId: 'demo-session-1',
    assistantMessageId: 'asst-r3-1',
    route: 'agent_loop',
    emotionLevel: 'neutral',
    circadianWindow: 'morning',
    replyText: '已处理完成',
    reasoningSteps: [],
    toolTrace: [],
    usageSummary: {
      promptTokens: 0,
      completionTokens: 0,
      cachedInputTokens: 0,
      steps: 1,
      durationMs: 5,
    },
    ...overrides,
  };
}

afterEach(() => {
  mockCameraReady = true;
  mockRequestCameraPermissionsAsync.mockReset();
  setDemoModeOverride(false);
  vi.restoreAllMocks();
});

describe('Round-3 UI 审查回归测试（R3-U01 ~ R3-U11）', () => {
  it('R3-U01: SettingsScreen 丢弃过期 hydrate、订阅 settings/all 并在保存结束后释放外观脏标记', async () => {
    const adapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    await adapter.db.updateSettings({
      interface: { colorModePref: 'light', themeAccent: 'emerald' },
      ai: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
      },
    });

    const origGetSnapshot = adapter.db.getSnapshot.bind(adapter.db);
    const staleSnap = await origGetSnapshot();
    const initialDeferred = createDeferred<typeof staleSnap>();
    let interceptInitial = true;
    vi.spyOn(adapter.db, 'getSnapshot').mockImplementation(async () => {
      if (interceptInitial) {
        interceptInitial = false;
        return initialDeferred.promise;
      }
      return origGetSnapshot();
    });

    renderWithProviders(
      adapter,
      <>
        <ThemeProbe />
        <SettingsScreen />
      </>,
    );

    // 初始加载尚未返回时，用户切换主题与 AI 配置
    fireEvent.click(screen.getByTestId('settings-color-dark'));
    fireEvent.click(screen.getByTestId('settings-theme-sky'));
    fireEvent.change(screen.getByTestId('settings-ai-model'), {
      target: { value: 'custom-r3-model' },
    });

    await act(async () => {
      initialDeferred.resolve(staleSnap);
    });

    // 过期快照被 hydrateSeqRef 丢弃，用户选择不被回滚
    await waitFor(() => {
      expect(screen.getByTestId('theme-probe').textContent).toBe('dark|sky');
      expect((screen.getByTestId('settings-ai-model') as HTMLInputElement).value).toBe(
        'custom-r3-model',
      );
    });

    // 外观保存结束后 dirtyRef 已清空，外部 settings 更新能正常回填
    await act(async () => {
      await adapter.db.updateSettings({
        interface: { colorModePref: 'light', themeAccent: 'sunrise' },
      });
    });
    await waitFor(() => {
      expect(screen.getByTestId('theme-probe').textContent).toBe('light|sunrise');
    });

    // 全量重置（event.collection === 'all'）清除 dirtyRef 并强制回填 AI 与外观配置
    await act(async () => {
      await adapter.db.resetDemoSandbox();
    });
    await waitFor(() => {
      expect((screen.getByTestId('settings-ai-model') as HTMLInputElement).value).not.toBe(
        'custom-r3-model',
      );
    });
  });

  it('R3-U02: AIAssistantScreen 仅渲染当前会话 pendingRuns 并在切换会话时立即清空', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    await adapter.db.upsertEntity('aiChatSessions', {
      id: 'session-second',
      title: '第二会话',
      source: 'ai-assistant',
      activeDate: MOBILE_ANCHOR_DATE,
      createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
      archivedAt: null,
    });

    const otherSessionRun: AgentPendingRunSummary = {
      runId: 'run-other-session',
      sessionId: 'session-second',
      assistantMessageId: 'msg-other-1',
      status: 'awaiting_approval',
      createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
      expiresAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      pendingActions: [
        {
          toolCallId: 'tc-other-1',
          toolName: 'task.create',
          label: '他会话任务',
          summary: '不应显示在当前会话',
          riskTier: 'tier_b',
          args: { title: '跨会话待办' },
          idempotencyKey: 'idem-other-1',
          expectedVersions: [],
        },
      ],
    };

    const currentRun: AgentPendingRunSummary = {
      ...otherSessionRun,
      runId: 'run-current-session',
      sessionId: 'demo-session-1',
      pendingActions: [
        {
          ...otherSessionRun.pendingActions[0],
          toolCallId: 'tc-current-1',
          label: '当前会话任务',
        },
      ],
    };

    const deferredSecond = createDeferred<AgentPendingRunSummary[]>();
    vi.spyOn(adapter.ai, 'listPendingRuns').mockImplementation(async (sessionId) => {
      if (sessionId === 'session-second') {
        return deferredSecond.promise;
      }
      return [currentRun, otherSessionRun];
    });

    renderWithProviders(adapter, <AIAssistantScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('approval-card-run-current-session')).toBeTruthy();
      expect(screen.queryByTestId('approval-card-run-other-session')).toBeNull();
    });

    // 切换会话后立即清空原会话 pendingRuns，无需等待新会话查询返回
    fireEvent.click(screen.getByTestId('ai-session-switcher-btn'));
    fireEvent.click(await screen.findByTestId('ai-session-item-session-second'));
    await waitFor(() => {
      expect(screen.queryByTestId('approval-card-run-current-session')).toBeNull();
    });

    await act(async () => {
      deferredSecond.resolve([otherSessionRun]);
    });
    await waitFor(() => {
      expect(screen.getByTestId('approval-card-run-other-session')).toBeTruthy();
    });
  });

  it('R3-U03: executeTurn / 审批提交 / 新建会话具备同步 ref 防重入且禁用新建按钮', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    const turnDeferred = createDeferred<AgentRunResult>();
    const runTurnSpy = vi.spyOn(adapter.ai, 'runTurn').mockImplementation(() => turnDeferred.promise);

    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-guard-r3',
      sessionId: 'demo-session-1',
      assistantMessageId: 'msg-guard-r3',
      status: 'awaiting_approval',
      createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
      expiresAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      pendingActions: [
        {
          toolCallId: 'tc-guard-r3',
          toolName: 'task.create',
          label: '防连点任务',
          summary: '测试审批防重入',
          riskTier: 'tier_b',
          args: { title: '防连点待办' },
          idempotencyKey: 'idem-guard-r3',
          expectedVersions: [],
        },
      ],
    };
    vi.spyOn(adapter.ai, 'listPendingRuns').mockResolvedValue([pendingRun]);

    const resumeDeferred = createDeferred<AgentRunResult>();
    const resumeSpy = vi
      .spyOn(adapter.ai, 'resumePending')
      .mockImplementation(() => resumeDeferred.promise);
    const rejectSpy = vi.spyOn(adapter.ai, 'rejectPending');

    const origUpsert = adapter.db.upsertEntity.bind(adapter.db);
    const sessionDeferred = createDeferred<void>();
    let sessionCreateCalls = 0;
    vi.spyOn(adapter.db, 'upsertEntity').mockImplementation(async (collection, entity) => {
      if (collection === 'aiChatSessions') {
        sessionCreateCalls += 1;
        await sessionDeferred.promise;
      }
      return origUpsert(collection, entity);
    });

    renderWithProviders(adapter, <AIAssistantScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('approve-run-run-guard-r3')).toBeTruthy();
    });

    // 同帧双击演示按钮仅发起 1 次 runTurn
    const demoBtn = screen.getByTestId('ai-demo-turn-btn');
    await act(async () => {
      fireEvent.click(demoBtn);
      fireEvent.click(demoBtn);
    });
    await waitFor(() => {
      expect(runTurnSpy).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      turnDeferred.resolve(makeRunResult());
    });
    await waitFor(() => {
      expect((screen.getByTestId('ai-demo-turn-btn') as HTMLButtonElement).disabled).toBe(false);
    });

    // 同帧点击确认 + 拒绝仅发起 1 次 resumePending，不触发 rejectPending
    fireEvent.click(screen.getByTestId('approve-run-run-guard-r3'));
    fireEvent.click(screen.getByTestId('reject-run-run-guard-r3'));
    expect(resumeSpy).toHaveBeenCalledTimes(1);
    expect(rejectSpy).not.toHaveBeenCalled();
    await act(async () => {
      resumeDeferred.resolve(makeRunResult({ runId: 'run-guard-r3' }));
    });

    // 同帧双击新建会话仅创建 1 次且按钮处于 disabled
    await waitFor(() => {
      expect((screen.getByTestId('ai-session-switcher-btn') as HTMLButtonElement).disabled).toBe(
        false,
      );
    });
    fireEvent.click(screen.getByTestId('ai-session-switcher-btn'));
    const newSessionBtn = await screen.findByTestId('ai-new-session-btn');
    fireEvent.click(newSessionBtn);
    fireEvent.click(newSessionBtn);
    expect(sessionCreateCalls).toBe(1);
    await waitFor(() => {
      expect((screen.getByTestId('ai-new-session-btn') as HTMLButtonElement).disabled).toBe(true);
    });
    await act(async () => {
      sessionDeferred.resolve();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('ai-session-modal')).toBeNull();
    });
  });

  it('R3-U04: 演示轮次不清空草稿，发送轮次仅在草稿未改动时清空', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    const firstTurn = createDeferred<AgentRunResult>();
    const secondTurn = createDeferred<AgentRunResult>();
    let callIdx = 0;
    vi.spyOn(adapter.ai, 'runTurn').mockImplementation(() => {
      callIdx += 1;
      if (callIdx === 1) {
        return Promise.resolve(makeRunResult({ assistantMessageId: 'asst-demo-keep' }));
      }
      if (callIdx === 2) {
        return firstTurn.promise;
      }
      return secondTurn.promise;
    });

    renderWithProviders(adapter, <AIAssistantScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('ai-composer-input')).toBeTruthy();
    });

    const input = screen.getByTestId('ai-composer-input') as HTMLInputElement;
    // 1) 即便输入内容恰好与演示提示词完全一致，点击演示按钮也不得清空草稿
    fireEvent.change(input, { target: { value: '今晚八点复习分布式系统一小时' } });
    fireEvent.click(screen.getByTestId('ai-demo-turn-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-msg-asst-demo-keep')).toBeTruthy();
    });
    expect(input.value).toBe('今晚八点复习分布式系统一小时');

    // 2) 发送后在请求飞行期间继续修改草稿，完成后不应覆盖新草稿
    fireEvent.click(screen.getByTestId('ai-send-btn'));
    fireEvent.change(input, { target: { value: '新的未发送草稿' } });
    await act(async () => {
      firstTurn.resolve(makeRunResult({ assistantMessageId: 'asst-send-keep' }));
    });
    await waitFor(() => {
      expect(screen.getByTestId('ai-msg-asst-send-keep')).toBeTruthy();
    });
    expect(input.value).toBe('新的未发送草稿');

    // 3) 发送后未改动草稿，完成后正常清空
    fireEvent.click(screen.getByTestId('ai-send-btn'));
    await act(async () => {
      secondTurn.resolve(makeRunResult({ assistantMessageId: 'asst-send-clear' }));
    });
    await waitFor(() => {
      expect(screen.getByTestId('ai-msg-asst-send-clear')).toBeTruthy();
      expect(input.value).toBe('');
    });
  });

  it('R3-U10: 仅推理步骤显示「思考过程」，全量重置清空精力预算/关联洞察/提示条', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    vi.spyOn(adapter.ai, 'runTurn').mockResolvedValue(
      makeRunResult({
        assistantMessageId: 'asst-reasoning-only',
        reasoningSteps: [{ step: 0, text: '先评估当前剩余时间' }],
        toolTrace: [],
      }),
    );

    renderWithProviders(adapter, <AIAssistantScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('ai-mode-energy_budget')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('ai-demo-turn-btn'));
    const toggleBtn = await waitFor(() => screen.getByTestId('ai-trace-toggle-asst-reasoning-only'));
    expect(toggleBtn.textContent).toBe('思考过程');
    expect(toggleBtn.textContent).not.toContain('0 步');

    fireEvent.click(screen.getByTestId('ai-mode-energy_budget'));
    fireEvent.click(screen.getByTestId('ai-mode-correlate'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-energy-budget-card')).toBeTruthy();
      expect(screen.getByTestId('ai-correlation-card')).toBeTruthy();
    });

    // 触发一次失败以展示 statusNotice
    vi.spyOn(adapter.ai, 'getEnergyBudget').mockRejectedValueOnce(new Error('boom'));
    fireEvent.click(screen.getByTestId('ai-mode-energy_budget'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-status-notice')).toBeTruthy();
    });

    await act(async () => {
      await adapter.db.resetDemoSandbox();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('ai-energy-budget-card')).toBeNull();
      expect(screen.queryByTestId('ai-correlation-card')).toBeNull();
      expect(screen.queryByTestId('ai-status-notice')).toBeNull();
    });
  });

  it('R3-U05 & R3-U08: 记忆中心防重入、丢弃过期查询、裁剪失效草稿、重置清空表单且不泄露未知 fieldKey', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    const snapBase = await adapter.ai.getMemoryCenterSnapshot();
    const unknownProposalSnap: AgentMemoryCenterSnapshot = {
      ...snapBase,
      pendingProposals: [
        {
          id: 'prop-unknown-1',
          fieldKey: 'mystery_snake_key',
          currentValue: null,
          proposedValue: '初始建议内容',
          rationale: '测试未知字段兜底文案',
          confidence: 0.7,
          evidenceRefs: [],
          status: 'pending',
          cooldownUntil: null,
          createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
          resolvedAt: null,
        },
      ],
      profileFields: [
        {
          fieldKey: 'mystery_snake_key',
          category: '生活偏好',
          label: 'mystery_snake_key',
          valueText: '旧值',
          confidence: 0.7,
          authority: 'ai_inferred',
          privacyLevel: 'standard',
          evidenceCount: 1,
          evidenceRefs: [],
          updatedBy: 'ai',
          createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
          updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
        },
      ],
    };

    const query1Deferred = createDeferred<AgentMemoryCenterSnapshot>();
    const query2Deferred = createDeferred<AgentMemoryCenterSnapshot>();
    const getSnapSpy = vi
      .spyOn(adapter.ai, 'getMemoryCenterSnapshot')
      .mockResolvedValueOnce(unknownProposalSnap)
      .mockImplementationOnce(() => query1Deferred.promise)
      .mockImplementationOnce(() => query2Deferred.promise)
      .mockResolvedValue(unknownProposalSnap);

    const lockDeferred = createDeferred<{ ok: boolean; field: AgentMemoryCenterSnapshot['profileFields'][number] | null }>();
    const lockSpy = vi
      .spyOn(adapter.ai, 'setProfileFieldLock')
      .mockImplementation(() => lockDeferred.promise);

    renderWithProviders(adapter, <MemoryCenterScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('memory-proposal-prop-unknown-1')).toBeTruthy();
    });

    // R3-U08: 未知 snake_case fieldKey 不出现在待确认建议标题中，回退为「个人偏好」
    const proposalCardText = screen.getByTestId('memory-proposal-prop-unknown-1').textContent ?? '';
    expect(proposalCardText).toContain('个人偏好');
    expect(proposalCardText).not.toContain('mystery_snake_key');

    // 编辑草稿与打开新增/编辑表单
    fireEvent.change(screen.getByTestId('proposal-edit-prop-unknown-1'), {
      target: { value: '临时未提交草稿' },
    });
    fireEvent.click(screen.getByTestId('memory-toggle-add-profile-btn'));
    expect(screen.getByTestId('profile-new-label-input')).toBeTruthy();

    // R3-U05: 同帧双击锁定仅发起 1 次请求
    const lockBtn = screen.getByTestId('profile-lock-mystery_snake_key');
    fireEvent.click(lockBtn);
    fireEvent.click(lockBtn);
    expect(lockSpy).toHaveBeenCalledTimes(1);
    await act(async () => {
      lockDeferred.resolve({ ok: false, field: null });
    });
    await waitFor(() => {
      expect(screen.getByTestId('memory-feedback-banner')).toBeTruthy();
    });

    // 乱序查询：先发出的 query1 晚于 query2 返回时，不应覆盖 query2 的结果
    fireEvent.change(screen.getByTestId('memory-search-input'), { target: { value: '第一词' } });
    fireEvent.click(screen.getByTestId('memory-search-btn'));
    fireEvent.change(screen.getByTestId('memory-search-input'), { target: { value: '第二词' } });
    fireEvent.click(screen.getByTestId('memory-search-btn'));

    const prunedSnap: AgentMemoryCenterSnapshot = {
      ...unknownProposalSnap,
      pendingProposals: [],
      memories: [
        {
          ...snapBase.memories[0],
          id: 'mem-new-winner',
          title: '新查询胜出记忆',
        },
      ],
    };
    const staleSnap: AgentMemoryCenterSnapshot = {
      ...unknownProposalSnap,
      memories: [
        {
          ...snapBase.memories[0],
          id: 'mem-stale-loser',
          title: '过期查询旧记忆',
        },
      ],
    };

    await act(async () => {
      query2Deferred.resolve(prunedSnap);
    });
    await waitFor(() => {
      expect(screen.getByText('新查询胜出记忆')).toBeTruthy();
      expect(screen.queryByTestId('memory-proposal-prop-unknown-1')).toBeNull();
    });
    await act(async () => {
      query1Deferred.resolve(staleSnap);
    });
    expect(screen.getByText('新查询胜出记忆')).toBeTruthy();
    expect(screen.queryByText('过期查询旧记忆')).toBeNull();

    // prop-unknown-1 曾被裁剪出 proposalDrafts；重新出现后应使用 fresh proposedValue
    expect(getSnapSpy.mock.calls.length).toBeGreaterThanOrEqual(3);
    await act(async () => {
      await adapter.db.resetDemoSandbox();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('profile-new-label-input')).toBeNull();
      expect(screen.queryByTestId('memory-feedback-banner')).toBeNull();
      expect(
        (screen.getByTestId('proposal-edit-prop-unknown-1') as HTMLInputElement).value,
      ).toBe('初始建议内容');
    });
  });

  it('R3-U06 & R3-U11: ApprovalFieldEditor 提交中禁用勾选框，可空必填字段留空提交 null 而非空字段仍拦截', async () => {
    const onApprove = vi.fn().mockResolvedValue(undefined);
    const onReject = vi.fn().mockResolvedValue(undefined);

    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-r3-approval',
      sessionId: 'demo-session-1',
      assistantMessageId: 'msg-r3-approval',
      status: 'awaiting_approval',
      createdAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000+08:00`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000+08:00`,
      expiresAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      pendingActions: [
        {
          toolCallId: 'tc-focus-null',
          toolName: 'focusLog.replace',
          label: '更新专注备注',
          summary: '测试可空 content 直接留空',
          riskTier: 'tier_b',
          args: { recordId: 'f-1', content: '原备注内容' },
          idempotencyKey: 'idem-focus-null',
          expectedVersions: [],
        },
        {
          toolCallId: 'tc-task-req',
          toolName: 'task.create',
          label: '新建任务',
          summary: '测试非空 title 拦截',
          riskTier: 'tier_b',
          args: { title: '必须有标题' },
          idempotencyKey: 'idem-task-req',
          expectedVersions: [],
        },
      ],
    };

    const { rerender } = render(
      <PaperThemeProvider>
        <ApprovalFieldEditor
          pendingRun={pendingRun}
          submitting
          onApprove={onApprove}
          onReject={onReject}
        />
      </PaperThemeProvider>,
    );

    // R3-U06: submitting 时勾选框被禁用
    const toggleBtn = screen.getByTestId('approval-toggle-tc-focus-null') as HTMLButtonElement;
    expect(toggleBtn.disabled).toBe(true);
    fireEvent.click(toggleBtn);

    rerender(
      <PaperThemeProvider>
        <ApprovalFieldEditor
          pendingRun={pendingRun}
          submitting={false}
          onApprove={onApprove}
          onReject={onReject}
        />
      </PaperThemeProvider>,
    );
    expect((screen.getByTestId('approval-toggle-tc-focus-null') as HTMLButtonElement).disabled).toBe(
      false,
    );

    // R3-U11: 非空必填字段 title 留空仍拦截
    fireEvent.change(screen.getByTestId('approval-field-tc-task-req-title'), {
      target: { value: '   ' },
    });
    // 可空字段 focusLog.replace.content 直接输入空白字符串（不点清空原值按钮）应通过并输出 null
    fireEvent.change(screen.getByTestId('approval-field-tc-focus-null-content'), {
      target: { value: '   ' },
    });
    fireEvent.click(screen.getByTestId('approve-run-run-r3-approval'));
    await waitFor(() => {
      expect(screen.getByText('标题不能为空')).toBeTruthy();
      expect(screen.queryByText('内容不能为空')).toBeNull();
    });
    expect(onApprove).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('approval-field-tc-task-req-title'), {
      target: { value: '保留的非空标题' },
    });
    fireEvent.click(screen.getByTestId('approve-run-run-r3-approval'));
    await waitFor(() => {
      expect(onApprove).toHaveBeenCalledWith({
        runId: 'run-r3-approval',
        approvedToolCallIds: ['tc-focus-null', 'tc-task-req'],
        modifiedArgsByToolCallId: {
          'tc-focus-null': { content: null },
          'tc-task-req': { title: '保留的非空标题' },
        },
      });
    });
  });

  it('R3-U07: LanSyncScreen 相机打开期间防并发且同步开始后不激活预览', async () => {
    const adapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    await adapter.sync.pairWithCode('http://192.168.1.100:39200', '654321');

    const permDeferred = createDeferred<{ granted: boolean; status: string }>();
    mockRequestCameraPermissionsAsync.mockImplementation(() => permDeferred.promise);

    const syncDeferred = createDeferred<Awaited<ReturnType<typeof adapter.sync.syncNow>>>();
    vi.spyOn(adapter.sync, 'syncNow').mockImplementation(() => syncDeferred.promise);

    renderWithProviders(adapter, <LanSyncScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-now-btn')).toBeTruthy();
    });

    const camBtn = screen.getByTestId('lan-sync-camera-toggle-btn');
    fireEvent.click(camBtn);
    fireEvent.click(camBtn);
    await waitFor(() => {
      expect(mockRequestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
    });

    // 权限请求未完成时用户发起同步，之后权限返回也不应打开相机
    fireEvent.click(screen.getByTestId('lan-sync-now-btn'));
    await act(async () => {
      permDeferred.resolve({ granted: true, status: 'granted' });
    });
    expect(screen.queryByTestId('lan-sync-camera-preview')).toBeNull();

    await act(async () => {
      syncDeferred.resolve({
        ok: true,
        at: `${MOBILE_ANCHOR_DATE}T12:30:00.000+08:00`,
        pulledCount: 0,
        pushedCount: 0,
        notesSynced: 0,
        apiKeyImported: false,
        message: '同步已完成',
      });
    });
    expect(screen.queryByTestId('lan-sync-camera-preview')).toBeNull();
  });

  it('R3-U09: formatReadableTimestamp 仅格式化 ISO 日期时间字符串，其余原样返回', () => {
    expect(formatReadableTimestamp('2026-04-20T09:05:00.000+08:00')).toMatch(
      /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/,
    );
    expect(formatReadableTimestamp('2026-04-20 09:05')).toBe('2026-04-20 09:05');
    expect(formatReadableTimestamp('12345')).toBe('12345');
    expect(formatReadableTimestamp('2026')).toBe('2026');
    expect(formatReadableTimestamp('hello 1')).toBe('hello 1');
    expect(formatReadableTimestamp('April 20, 2026')).toBe('April 20, 2026');
  });
});

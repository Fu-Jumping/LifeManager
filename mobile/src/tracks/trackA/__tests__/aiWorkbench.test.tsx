import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MOBILE_ANCHOR_DATE,
  PlatformAdapterProvider,
  type MobilePlatformAdapter,
} from '@/contracts/MobilePlatformAdapter';
import { createMockPlatformAdapter } from '@/contracts/MockPlatformAdapter';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createInMemoryNotesBackend, createNotesFilesystem } from '@/storage/notesFilesystem';
import { createInMemorySecretBackend, createMobileSecretStore } from '@/storage/secretStore';
import { createMobileAgentRuntime } from '@/ai/mobileAgentRuntime';
import { EDITABLE_FIELD_SCHEMA } from '@/ai/riskPolicyAndOcc';
import type { AgentPendingRunSummary } from '@/shared/desktopCore';
import { PaperThemeProvider } from '@/theme';
import {
  AIAssistantScreen,
  MemoryCenterScreen,
  TrackASubScreen,
} from '@/tracks/trackA';
import { ApprovalFieldEditor } from '../ai/ApprovalFieldEditor';
import { emitSecretChange, setDemoModeOverride } from '../secretStatusBus';

function createWiredSqliteAdapter(): MobilePlatformAdapter {
  let handle: ReturnType<typeof createSqlitePlatformAdapter> | null = null;
  let runtime: ReturnType<typeof createMobileAgentRuntime> | null = null;
  let initReady: Promise<void> | null = null;

  const ensureReadyRuntime = async () => {
    if (!handle) {
      throw new Error('Adapter not ready');
    }
    if (!initReady) {
      initReady = handle.db.getSnapshot().then(() => undefined);
    }
    await initReady;
    if (!runtime) {
      runtime = createMobileAgentRuntime({
        internals: handle.getInternals(),
        anchorDate: MOBILE_ANCHOR_DATE,
      });
    }
    return runtime;
  };

  const aiDelegate: MobilePlatformAdapter['ai'] = {
    runTurn: async (input, onStream) => (await ensureReadyRuntime()).runTurn(input, onStream),
    resumePending: async (input, onStream) =>
      (await ensureReadyRuntime()).resumePending(input, onStream),
    rejectPending: async (runId, reason) =>
      (await ensureReadyRuntime()).rejectPending(runId, reason),
    undoAction: async (undoToken, force) =>
      (await ensureReadyRuntime()).undoAction(undoToken, force),
    listPendingRuns: async (sessionId) =>
      (await ensureReadyRuntime()).listPendingRuns(sessionId),
    getMemoryCenterSnapshot: async (query) =>
      (await ensureReadyRuntime()).getMemoryCenterSnapshot(query),
    upsertProfileField: async (req) =>
      (await ensureReadyRuntime()).upsertProfileField(req),
    setProfileFieldLock: async (fieldKey, locked) =>
      (await ensureReadyRuntime()).setProfileFieldLock(fieldKey, locked),
    resolveProfileProposal: async (proposalId, decision, editedValue) =>
      (await ensureReadyRuntime()).resolveProfileProposal(proposalId, decision, editedValue),
    updateMemoryItem: async (id, patch) =>
      (await ensureReadyRuntime()).updateMemoryItem(id, patch),
    forgetMemoryItem: async (id) =>
      (await ensureReadyRuntime()).forgetMemoryItem(id),
    correlatePatterns: async (days) =>
      (await ensureReadyRuntime()).correlatePatterns(days),
    getEnergyBudget: async (date) =>
      (await ensureReadyRuntime()).getEnergyBudget(date),
  };

  handle = createSqlitePlatformAdapter({
    driver: createInMemorySqlDriver(),
    notesFs: createNotesFilesystem({
      backend: createInMemoryNotesBackend(),
      anchorDate: MOBILE_ANCHOR_DATE,
    }),
    secretStore: createMobileSecretStore({
      backend: createInMemorySecretBackend(),
    }),
    anchorDate: MOBILE_ANCHOR_DATE,
    isDemoSandbox: true,
    seedDemoData: true,
    aiDelegate,
  });

  return handle;
}

function renderWithProviders(adapter: MobilePlatformAdapter, node: React.ReactElement) {
  return render(
    <PaperThemeProvider>
      <PlatformAdapterProvider adapter={adapter}>{node}</PlatformAdapterProvider>
    </PaperThemeProvider>,
  );
}

afterEach(() => {
  setDemoModeOverride(false);
  vi.restoreAllMocks();
});

describe('M2-A AI 工作台、27 字段审批卡与记忆中心', () => {
  it('校验 27 字段 Schema 与演示轮次、精力预算、关联洞察卡片展示', async () => {
    expect(EDITABLE_FIELD_SCHEMA).toHaveLength(27);
    const adapter = createWiredSqliteAdapter();

    renderWithProviders(adapter, <AIAssistantScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('track-a-ai-screen')).toBeTruthy();
      expect(screen.getByTestId('ai-demo-turn-btn')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('ai-demo-turn-btn'));
    await waitFor(() => {
      expect(screen.getByText(/免密钥演示沙盒/)).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('ai-mode-energy_budget'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-energy-budget-card')).toBeTruthy();
      expect(screen.getByText(/黄金时段/)).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('ai-mode-correlate'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-correlation-card')).toBeTruthy();
      expect(screen.getAllByText(/样本 5 天|满 5 天/).length).toBeGreaterThanOrEqual(1);
    });
  });

  it('支持 27 字段确认卡编辑并确认写入、拒绝与撤回操作', async () => {
    const adapter = createWiredSqliteAdapter();

    renderWithProviders(adapter, <AIAssistantScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('approval-card-demo-run-approval-1')).toBeTruthy();
    });

    const titleInput = screen.getByTestId('approval-field-tc-demo-create-task-1-title');
    fireEvent.change(titleInput, { target: { value: '分布式系统两套真题精练' } });

    const estimatedInput = screen.getByTestId('approval-field-tc-demo-create-task-1-estimatedTime');
    fireEvent.change(estimatedInput, { target: { value: '120' } });

    fireEvent.click(screen.getByTestId('approve-run-demo-run-approval-1'));

    await waitFor(async () => {
      const snap = await adapter.db.getSnapshot();
      const created = snap.tasks.find((t) => t.title === '分布式系统两套真题精练' && !t.deletedAt);
      expect(created).toBeTruthy();
      expect(created?.estimatedTime).toBe(120);
    });

    const undoBtn = await waitFor(() => {
      const btn = screen.queryByText('撤回');
      expect(btn).toBeTruthy();
      return btn as HTMLElement;
    });
    fireEvent.click(undoBtn);

    await waitFor(async () => {
      const snap = await adapter.db.getSnapshot();
      const stillActive = snap.tasks.find(
        (t) => t.title === '分布式系统两套真题精练' && !t.deletedAt,
      );
      expect(stillActive).toBeUndefined();
    });

    fireEvent.click(screen.getByTestId('ai-demo-turn-btn'));
    const rejectBtn = await waitFor(() => {
      const buttons = screen.getAllByText('暂不执行');
      expect(buttons.length).toBeGreaterThanOrEqual(1);
      return buttons[0];
    });
    fireEvent.click(rejectBtn);

    await waitFor(() => {
      expect(screen.getByTestId('ai-status-notice')).toBeTruthy();
    });
  });

  it('ApprovalFieldEditor 传递扁平 editedMap（支持 nested args.changes.*、清空原值往返保留、数值校验）', async () => {
    const onApprove = vi.fn().mockResolvedValue(undefined);
    const onReject = vi.fn().mockResolvedValue(undefined);

    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-nested-1',
      sessionId: 'demo-session-1',
      assistantMessageId: 'msg-nested-1',
      status: 'awaiting_approval',
      createdAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000+08:00`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000+08:00`,
      expiresAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      pendingActions: [
        {
          toolCallId: 'tc-task-update',
          toolName: 'task.updateFields',
          label: '更新任务字段',
          summary: '修改任务标题与时长',
          riskTier: 'tier_b',
          args: {
            taskId: 'task-1',
            changes: {
              title: '旧任务标题',
              estimatedTime: 45,
            },
          },
          idempotencyKey: 'idem-1',
          expectedVersions: [],
        },
        {
          toolCallId: 'tc-diet-update',
          toolName: 'diet.update',
          label: '修改饮食记录',
          summary: '修改热量与花费',
          riskTier: 'tier_b',
          args: {
            recordId: 'diet-1',
            changes: {
              calories: 480,
              cost: 28,
            },
          },
          idempotencyKey: 'idem-2',
          expectedVersions: [],
        },
        {
          toolCallId: 'tc-focus-replace',
          toolName: 'focusLog.replace',
          label: '修改专注备注',
          summary: '修改专注内容',
          riskTier: 'tier_b',
          args: {
            recordId: 'focus-1',
            content: '专注完成第一章',
          },
          idempotencyKey: 'idem-3',
          expectedVersions: [],
        },
      ],
    };

    render(
      <PaperThemeProvider>
        <ApprovalFieldEditor
          pendingRun={pendingRun}
          isPrimaryFocus={false}
          onApprove={onApprove}
          onReject={onReject}
        />
      </PaperThemeProvider>,
    );

    // 校验负数与热量小数拦截
    fireEvent.change(screen.getByTestId('approval-field-tc-task-update-estimatedTime'), {
      target: { value: '-10' },
    });
    fireEvent.change(screen.getByTestId('approval-field-tc-diet-update-calories'), {
      target: { value: '120.5' },
    });
    fireEvent.click(screen.getByTestId('approve-run-run-nested-1'));

    await waitFor(() => {
      expect(screen.getByText('预计时长（分钟）不能为负数')).toBeTruthy();
      expect(screen.getByText('热量（千卡）须为整数')).toBeTruthy();
    });
    expect(onApprove).not.toHaveBeenCalled();

    // 负热量校验
    fireEvent.change(screen.getByTestId('approval-field-tc-diet-update-calories'), {
      target: { value: '-50' },
    });
    fireEvent.click(screen.getByTestId('approve-run-run-nested-1'));
    await waitFor(() => {
      expect(screen.getByText('热量（千卡）不能为负数')).toBeTruthy();
    });

    // 清空原值 -> 恢复填写 保留先前文字
    const focusInput = screen.getByTestId('approval-field-tc-focus-replace-content') as HTMLInputElement;
    fireEvent.change(focusInput, { target: { value: '精读两篇论文' } });
    fireEvent.click(screen.getByTestId('approval-clear-tc-focus-replace-content'));
    expect(focusInput.value).toBe('');
    fireEvent.click(screen.getByTestId('approval-clear-tc-focus-replace-content'));
    expect(focusInput.value).toBe('精读两篇论文');

    // 再次清空 focusLog.replace.content 为 null；diet.update.calories 置空字符串发出 null；cost 显式切换 null
    fireEvent.click(screen.getByTestId('approval-clear-tc-focus-replace-content'));
    fireEvent.change(screen.getByTestId('approval-field-tc-diet-update-calories'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByTestId('approval-clear-tc-diet-update-cost'));
    fireEvent.change(screen.getByTestId('approval-field-tc-task-update-title'), {
      target: { value: '新任务标题' },
    });
    fireEvent.change(screen.getByTestId('approval-field-tc-task-update-estimatedTime'), {
      target: { value: '60' },
    });

    fireEvent.click(screen.getByTestId('approve-run-run-nested-1'));
    await waitFor(() => {
      expect(onApprove).toHaveBeenCalledTimes(1);
    });

    expect(onApprove).toHaveBeenCalledWith({
      runId: 'run-nested-1',
      approvedToolCallIds: ['tc-task-update', 'tc-diet-update', 'tc-focus-replace'],
      modifiedArgsByToolCallId: {
        'tc-task-update': {
          title: '新任务标题',
          estimatedTime: 60,
        },
        'tc-diet-update': {
          calories: null,
          cost: null,
        },
        'tc-focus-replace': {
          content: null,
        },
      },
    });
  });

  it('保存真实密钥后隐藏演示横幅，发送消息透传 demoMode: false', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    const runTurnSpy = vi.spyOn(adapter.ai, 'runTurn');

    renderWithProviders(adapter, <AIAssistantScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('ai-demo-banner')).toBeTruthy();
    });

    await act(async () => {
      await adapter.secrets.saveApiKey('sk-real-key-1234567890');
      emitSecretChange();
    });

    await waitFor(() => {
      expect(screen.queryByTestId('ai-demo-banner')).toBeNull();
    });

    fireEvent.change(screen.getByTestId('ai-composer-input'), {
      target: { value: '总结今日安排' },
    });
    fireEvent.click(screen.getByTestId('ai-send-btn'));

    await waitFor(() => {
      expect(runTurnSpy).toHaveBeenCalled();
    });
    expect(runTurnSpy.mock.calls[0][0].demoMode).toBe(false);
  });

  it('支持批准新生成的演示轮次且无重复 key、过程记录中文展开、会话切换与撤回冲突强制重试', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const adapter = createWiredSqliteAdapter();

    let undoCallCount = 0;
    const origUndo = adapter.ai.undoAction.bind(adapter.ai);
    vi.spyOn(adapter.ai, 'undoAction').mockImplementation(async (token, force) => {
      undoCallCount += 1;
      if (undoCallCount === 1 && !force) {
        return {
          ok: false,
          conflict: true,
          conflictMessage: '记录已被手动修改，确认强制撤回吗',
          message: '检测到冲突',
        };
      }
      return origUndo(token, force);
    });

    renderWithProviders(adapter, <AIAssistantScreen />);

    // 先处理掉初始演示待审批项，再触发新演示轮次验证无重复 key
    await waitFor(() => {
      expect(screen.getByTestId('reject-run-demo-run-approval-1')).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId('reject-run-demo-run-approval-1'));
    await waitFor(() => {
      expect(screen.queryByTestId('approval-card-demo-run-approval-1')).toBeNull();
    });

    // 运行新演示轮次 -> 批准
    fireEvent.click(screen.getByTestId('ai-demo-turn-btn'));
    const approveBtn = await waitFor(() => {
      const btn = screen.queryByText('确认写入');
      expect(btn).toBeTruthy();
      return btn as HTMLElement;
    });
    fireEvent.click(approveBtn);

    // 展开过程记录（验证中文标签且不含耗时 ms）
    const traceToggle = await waitFor(() => {
      const toggles = screen.getAllByLabelText('查看推理与工具过程');
      expect(toggles.length).toBeGreaterThanOrEqual(1);
      return toggles[toggles.length - 1];
    });
    fireEvent.click(traceToggle);
    await waitFor(() => {
      const panelText = document.body.textContent ?? '';
      expect(panelText).toContain('创建任务');
      expect(panelText).not.toMatch(/\d+ms\)/);
    });

    // 撤回遇到冲突 -> 点击强制撤回完成
    const undoBtn = await waitFor(() => screen.getByText('撤回'));
    fireEvent.click(undoBtn);
    await waitFor(() => {
      expect(screen.getByText('强制撤回')).toBeTruthy();
    });
    fireEvent.click(screen.getByText('强制撤回'));
    await waitFor(() => {
      expect(screen.queryByText('强制撤回')).toBeNull();
    });

    // 会话弹窗新建与切换
    fireEvent.click(screen.getByTestId('ai-session-switcher-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-session-modal')).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId('ai-new-session-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('ai-session-modal')).toBeNull();
      expect(screen.getByText('对话 2')).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId('ai-session-switcher-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-session-item-demo-session-1')).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId('ai-session-item-demo-session-1'));
    await waitFor(() => {
      expect(screen.queryByTestId('ai-session-modal')).toBeNull();
    });

    const dupKeyErrors = consoleErrorSpy.mock.calls.filter((args) =>
      String(args[0] ?? '').includes('same key'),
    );
    expect(dupKeyErrors).toHaveLength(0);
  });

  it('在危机表达时展示硬拦截支持热线 12356 / 400-161-9995 且不展示确认卡', async () => {
    const adapter = createWiredSqliteAdapter();
    renderWithProviders(adapter, <AIAssistantScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('ai-composer-input')).toBeTruthy();
    });

    const pendingBefore = await adapter.ai.listPendingRuns('demo-session-1');

    fireEvent.change(screen.getByTestId('ai-composer-input'), {
      target: { value: '我活不下去了，想结束这一切' },
    });
    fireEvent.click(screen.getByTestId('ai-send-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('ai-crisis-card')).toBeTruthy();
      expect(screen.getAllByText(/12356/).length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText(/400-161-9995/).length).toBeGreaterThanOrEqual(1);
    });
    const pendingAfter = await adapter.ai.listPendingRuns('demo-session-1');
    expect(pendingAfter.length).toBe(pendingBefore.length);
  });

  it('记忆中心支持画像锁定/解锁、新增/编辑、建议采纳/忽略、记忆置顶/归档/检索与遗忘', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    renderWithProviders(adapter, <MemoryCenterScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('track-a-memory-center-screen')).toBeTruthy();
      expect(screen.getByTestId('profile-field-chronotype_peak')).toBeTruthy();
    });

    // 验证待确认建议标题已映射为中文标签而非原始 fieldKey
    expect(screen.getByText('目标入睡时间')).toBeTruthy();
    expect(screen.queryByText('sleep_target')).toBeNull();

    // 解锁再重新锁定画像字段
    fireEvent.click(screen.getByTestId('profile-lock-chronotype_peak'));
    await waitFor(() => {
      expect(screen.queryByTestId('profile-locked-badge-chronotype_peak')).toBeNull();
    });
    fireEvent.click(screen.getByTestId('profile-lock-chronotype_peak'));
    await waitFor(() => {
      expect(screen.getByTestId('profile-locked-badge-chronotype_peak')).toBeTruthy();
    });

    // 编辑既有画像字段
    fireEvent.click(screen.getByTestId('profile-edit-chronotype_peak'));
    fireEvent.change(screen.getByTestId('profile-edit-input-chronotype_peak'), {
      target: { value: '09:00 - 11:30 深度专注' },
    });
    fireEvent.click(screen.getByTestId('profile-save-chronotype_peak'));
    await waitFor(() => {
      expect(screen.getByText('09:00 - 11:30 深度专注')).toBeTruthy();
    });

    // 新增画像字段
    fireEvent.click(screen.getByTestId('memory-toggle-add-profile-btn'));
    fireEvent.change(screen.getByTestId('profile-new-label-input'), {
      target: { value: '晚间阅读偏好' },
    });
    fireEvent.change(screen.getByTestId('profile-new-value-input'), {
      target: { value: '睡前读纸质书二十分钟' },
    });
    fireEvent.click(screen.getByTestId('profile-new-save-btn'));
    await waitFor(() => {
      expect(screen.getByText('晚间阅读偏好')).toBeTruthy();
      expect(screen.getByText('睡前读纸质书二十分钟')).toBeTruthy();
    });

    // 修改并采纳待确认画像建议
    fireEvent.change(screen.getByTestId('proposal-edit-prop-sleep-target'), {
      target: { value: '目标 23:00 前放下手机准备入睡' },
    });
    fireEvent.click(screen.getByTestId('proposal-edit-accept-prop-sleep-target'));
    await waitFor(() => {
      expect(screen.queryByTestId('memory-proposal-prop-sleep-target')).toBeNull();
      expect(screen.getByText(/目标 23:00 前放下手机准备入睡/)).toBeTruthy();
    });

    // 置顶/取消置顶与归档记忆
    const pinBtn = screen.getByTestId('memory-pin-mem-2');
    fireEvent.click(pinBtn);
    await waitFor(() => {
      expect(screen.getByTestId('memory-pin-mem-2').textContent).toContain('取消置顶');
    });
    fireEvent.click(screen.getByTestId('memory-archive-mem-2'));
    await waitFor(() => {
      expect(screen.getByTestId('memory-archive-mem-2').textContent).toContain('恢复');
    });

    // 检索长期记忆并遗忘其中一条
    fireEvent.change(screen.getByTestId('memory-search-input'), {
      target: { value: '青竹移动端' },
    });
    fireEvent.click(screen.getByTestId('memory-search-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('memory-item-mem-2')).toBeTruthy();
      expect(screen.queryByTestId('memory-item-mem-1')).toBeNull();
    });

    fireEvent.click(screen.getByTestId('memory-forget-mem-2'));
    await waitFor(() => {
      expect(screen.queryByTestId('memory-item-mem-2')).toBeNull();
    });

    // 验证忽略建议分支
    const adapterReject = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    const { unmount } = renderWithProviders(adapterReject, <MemoryCenterScreen />);
    await waitFor(() => {
      expect(screen.getAllByTestId('proposal-reject-prop-sleep-target').length).toBeGreaterThanOrEqual(1);
    });
    const rejectBtns = screen.getAllByTestId('proposal-reject-prop-sleep-target');
    fireEvent.click(rejectBtns[rejectBtns.length - 1]);
    await waitFor(() => {
      expect(screen.queryByTestId('memory-proposal-prop-sleep-target')).toBeNull();
    });
    unmount();

    // 确认 TrackASubScreen memory-center 路由已挂载真实记忆中心
    renderWithProviders(adapter, <TrackASubScreen screen="memory-center" />);
    await waitFor(() => {
      expect(screen.getByTestId('track-a-sub-memory-center')).toBeTruthy();
      expect(screen.getAllByTestId('track-a-memory-center-screen').length).toBeGreaterThanOrEqual(2);
    });
  });

  it('R2-U03/U04/U08/U10/U11: 会话切换、防重复用户气泡、自动补建会话、撤回防重入、DB 重置清理、推理编号与全卡提交锁定', async () => {
    const consoleErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    // 1) Mock 模式下发送消息不产生重复用户气泡
    const mockAdapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    const { unmount: unmountMock } = renderWithProviders(mockAdapter, <AIAssistantScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('ai-composer-input')).toBeTruthy();
    });
    fireEvent.change(screen.getByTestId('ai-composer-input'), {
      target: { value: '唯一用户气泡测试' },
    });
    fireEvent.click(screen.getByTestId('ai-send-btn'));
    await waitFor(() => {
      expect(screen.getAllByText('唯一用户气泡测试')).toHaveLength(1);
    });
    unmountMock();

    // 2) SQLite 无种子场景：首次发消息自动补建 AIChatSession 行，且推理 step=0 显示「思考 1：」且不泄露原始 JSON
    const bareSqlite = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      notesFs: createNotesFilesystem({
        backend: createInMemoryNotesBackend(),
        anchorDate: MOBILE_ANCHOR_DATE,
      }),
      secretStore: createMobileSecretStore({
        backend: createInMemorySecretBackend(),
      }),
      anchorDate: MOBILE_ANCHOR_DATE,
      seedDemoData: false,
    });
    vi.spyOn(bareSqlite.ai, 'runTurn').mockImplementation(async (input, onStream) => {
      onStream?.({
        runId: 'run-r2-trace',
        kind: 'text-delta',
        payload: '正在处理',
        at: `${MOBILE_ANCHOR_DATE}T10:00:00.000+08:00`,
        stepIndex: 0,
      });
      return {
        ok: true,
        status: 'completed',
        runId: 'run-r2-trace',
        sessionId: input.sessionId,
        assistantMessageId: 'asst-r2-trace',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '已完成记录',
        reasoningSteps: [
          { step: 0, text: '先检查今日安排' },
          { step: 0, text: '再决定回复重点' },
        ],
        toolTrace: [
          {
            toolCallId: 'tc-raw-json',
            toolName: 'task.create',
            step: 1,
            riskTier: 'tier_b',
            status: 'succeeded',
            argumentSummary: '{"secret":"raw-json-should-not-render"}',
            durationMs: 10,
          },
        ],
        usageSummary: {
          promptTokens: 0,
          completionTokens: 0,
          cachedInputTokens: 0,
          steps: 1,
          durationMs: 10,
        },
      };
    });

    const { unmount: unmountBare } = renderWithProviders(bareSqlite, <AIAssistantScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('ai-composer-input')).toBeTruthy();
    });
    fireEvent.change(screen.getByTestId('ai-composer-input'), {
      target: { value: '检查自动建会话' },
    });
    fireEvent.click(screen.getByTestId('ai-send-btn'));

    await waitFor(async () => {
      const snap = await bareSqlite.db.getSnapshot();
      expect(
        (snap.aiChatSessions ?? []).some((s) => s.id === 'demo-session-1' && s.title === '今日对话'),
      ).toBe(true);
      expect(screen.getByTestId('ai-trace-toggle-asst-r2-trace')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('ai-trace-toggle-asst-r2-trace'));
    await waitFor(() => {
      const bodyText = document.body.textContent ?? '';
      expect(bodyText).toContain('思考 1：先检查今日安排');
      expect(bodyText).toContain('思考 2：再决定回复重点');
      expect(bodyText).not.toContain('思考 0');
      expect(bodyText).toContain('创建任务 · 已完成');
      expect(bodyText).not.toContain('raw-json-should-not-render');
    });

    const dupKeyErrors = consoleErrorSpy.mock.calls.filter((args) =>
      String(args[0] ?? '').includes('same key'),
    );
    expect(dupKeyErrors).toHaveLength(0);
    unmountBare();

    // 3) 多审批卡提交锁定、失败 resumePending 不写入助手气泡、undo 防重入、resetDemoSandbox 清理、会话切换禁用
    const sqlite = createWiredSqliteAdapter();
    const pendingTwo: AgentPendingRunSummary[] = [
      {
        runId: 'run-lock-1',
        sessionId: 'demo-session-1',
        assistantMessageId: 'msg-lock-1',
        status: 'awaiting_approval',
        createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
        updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
        expiresAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
        pendingActions: [
          {
            toolCallId: 'tc-lock-1',
            toolName: 'task.create',
            label: '任务一',
            summary: '第一条待确认',
            riskTier: 'tier_b',
            args: { title: '待办一', planDate: MOBILE_ANCHOR_DATE },
            idempotencyKey: 'idem-lock-1',
            expectedVersions: [],
          },
        ],
      },
      {
        runId: 'run-lock-2',
        sessionId: 'demo-session-1',
        assistantMessageId: 'msg-lock-2',
        status: 'awaiting_approval',
        createdAt: `${MOBILE_ANCHOR_DATE}T09:01:00.000+08:00`,
        updatedAt: `${MOBILE_ANCHOR_DATE}T09:01:00.000+08:00`,
        expiresAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
        pendingActions: [
          {
            toolCallId: 'tc-lock-2',
            toolName: 'task.create',
            label: '任务二',
            summary: '第二条待确认',
            riskTier: 'tier_b',
            args: { title: '待办二', planDate: MOBILE_ANCHOR_DATE },
            idempotencyKey: 'idem-lock-2',
            expectedVersions: [],
          },
        ],
      },
    ];
    vi.spyOn(sqlite.ai, 'listPendingRuns').mockResolvedValue(pendingTwo);

    let resolveResume: ((val: Awaited<ReturnType<typeof sqlite.ai.resumePending>>) => void) | null =
      null;
    vi.spyOn(sqlite.ai, 'resumePending').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveResume = resolve;
        }),
    );

    renderWithProviders(sqlite, <AIAssistantScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('approve-run-run-lock-1')).toBeTruthy();
      expect(screen.getByTestId('approve-run-run-lock-2')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('approve-run-run-lock-1'));
    await waitFor(() => {
      expect((screen.getByTestId('approve-run-run-lock-2') as HTMLButtonElement).disabled).toBe(true);
      expect((screen.getByTestId('ai-session-switcher-btn') as HTMLButtonElement).disabled).toBe(
        true,
      );
    });

    await act(async () => {
      resolveResume?.({
        ok: false,
        status: 'error',
        runId: 'run-lock-1',
        sessionId: 'demo-session-1',
        assistantMessageId: 'msg-lock-1',
        route: 'agent_loop',
        emotionLevel: 'neutral',
        circadianWindow: 'morning',
        replyText: '参数校验未通过，请检查后重试',
        toolTrace: [],
        usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 5 },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('ai-status-notice').textContent).toContain('参数校验未通过');
      expect(screen.queryByTestId('ai-msg-msg-run-lock-1-resumed')).toBeNull();
    });

    // 触发 DB 全量重置，验证状态清空
    await act(async () => {
      await sqlite.db.resetDemoSandbox();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('ai-crisis-card')).toBeNull();
    });
  });

  it('R2-U08: 撤回防双击重入且完成后不回退为未撤回状态', async () => {
    const sqlite = createWiredSqliteAdapter();
    let resolveUndo: ((val: Awaited<ReturnType<typeof sqlite.ai.undoAction>>) => void) | null = null;
    const undoSpy = vi.spyOn(sqlite.ai, 'undoAction').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveUndo = resolve;
        }),
    );
    vi.spyOn(sqlite.ai, 'runTurn').mockResolvedValue({
      ok: true,
      status: 'completed',
      runId: 'run-undo-guard',
      sessionId: 'demo-session-1',
      assistantMessageId: 'asst-undo-guard',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: 'morning',
      replyText: '已新建任务',
      toolTrace: [
        {
          toolCallId: 'tc-undo-guard',
          toolName: 'task.create',
          step: 1,
          riskTier: 'tier_b',
          status: 'succeeded',
          argumentSummary: '任务',
          resultSummary: '已写入任务',
          undoToken: 'tok-guard-1',
          durationMs: 5,
        },
      ],
      usageSummary: { promptTokens: 0, completionTokens: 0, cachedInputTokens: 0, steps: 1, durationMs: 5 },
    });

    renderWithProviders(sqlite, <AIAssistantScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('ai-composer-input')).toBeTruthy();
    });
    fireEvent.change(screen.getByTestId('ai-composer-input'), { target: { value: '帮我记一下' } });
    fireEvent.click(screen.getByTestId('ai-send-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('ai-undo-btn-tok-guard-1')).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId('ai-undo-btn-tok-guard-1'));
    fireEvent.click(screen.getByTestId('ai-undo-btn-tok-guard-1'));
    expect(undoSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveUndo?.({ ok: true, message: '已撤回该次操作' });
    });
    await waitFor(() => {
      expect(screen.queryByTestId('ai-undo-btn-tok-guard-1')).toBeNull();
    });
  });

  it('R2-U09 & R2-U11 #1: ApprovalFieldEditor 随 pendingRun 切换重置状态、清空报错并展示简化锁定文案', async () => {
    const onApprove = vi.fn().mockResolvedValue(undefined);
    const onReject = vi.fn().mockResolvedValue(undefined);

    const runA: AgentPendingRunSummary = {
      runId: 'run-reset-a',
      sessionId: 'demo-session-1',
      assistantMessageId: 'msg-reset-a',
      status: 'awaiting_approval',
      createdAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000+08:00`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000+08:00`,
      expiresAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      pendingActions: [
        {
          toolCallId: 'tc-a',
          toolName: 'sleep.upsert',
          label: '记录睡眠',
          summary: '补充昨晚睡眠',
          riskTier: 'tier_b',
          args: { date: MOBILE_ANCHOR_DATE, wakeTime: '07:30' },
          idempotencyKey: 'idem-reset-a',
          expectedVersions: [],
        },
      ],
    };

    const runB: AgentPendingRunSummary = {
      ...runA,
      runId: 'run-reset-b',
      updatedAt: `${MOBILE_ANCHOR_DATE}T10:05:00.000+08:00`,
      pendingActions: [
        {
          toolCallId: 'tc-b',
          toolName: 'task.create',
          label: '新建任务',
          summary: '任务二',
          riskTier: 'tier_b',
          args: { title: '新任务 B' },
          idempotencyKey: 'idem-reset-b',
          expectedVersions: [],
        },
      ],
    };

    const { rerender } = render(
      <PaperThemeProvider>
        <ApprovalFieldEditor pendingRun={runA} onApprove={onApprove} onReject={onReject} />
      </PaperThemeProvider>,
    );

    expect(screen.getByText('该日期已锁定，不可修改')).toBeTruthy();
    expect(screen.queryByText('该日期键已锁定，不可修改')).toBeNull();

    // 取消勾选 runA 后切换到 runB，runB 应默认勾选
    fireEvent.click(screen.getByTestId('approval-toggle-tc-a'));
    expect((screen.getByTestId('approve-run-run-reset-a') as HTMLButtonElement).disabled).toBe(true);

    rerender(
      <PaperThemeProvider>
        <ApprovalFieldEditor pendingRun={runB} onApprove={onApprove} onReject={onReject} />
      </PaperThemeProvider>,
    );

    expect((screen.getByTestId('approve-run-run-reset-b') as HTMLButtonElement).disabled).toBe(false);
    // 先制造校验错误，再修正并提交，确认错误清除且触发 onApprove
    fireEvent.change(screen.getByTestId('approval-field-tc-b-title'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('approve-run-run-reset-b'));
    await waitFor(() => {
      expect(screen.getByText('标题不能为空')).toBeTruthy();
    });
    fireEvent.change(screen.getByTestId('approval-field-tc-b-title'), {
      target: { value: '修复后的任务' },
    });

    // 模拟后台刷新返回相同内容的克隆数组，不应清空用户已输入的文字
    rerender(
      <PaperThemeProvider>
        <ApprovalFieldEditor
          pendingRun={{
            ...runB,
            pendingActions: runB.pendingActions.map((a) => ({ ...a, args: { ...a.args } })),
          }}
          onApprove={onApprove}
          onReject={onReject}
        />
      </PaperThemeProvider>,
    );
    expect((screen.getByTestId('approval-field-tc-b-title') as HTMLInputElement).value).toBe(
      '修复后的任务',
    );

    fireEvent.click(screen.getByTestId('approve-run-run-reset-b'));
    await waitFor(() => {
      expect(onApprove).toHaveBeenCalledTimes(1);
      expect(screen.queryByText('标题不能为空')).toBeNull();
    });
  });

  it('R2-U07 & R2-U11 #2: 记忆中心映射裸 fieldKey、主「采纳」应用草稿编辑、展示「跟进约定」', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    await adapter.ai.upsertProfileField({
      fieldKey: 'diet_preference',
      category: '饮食习惯',
      label: 'diet_preference',
      valueText: '清淡少油',
      lock: false,
    });

    const resolveSpy = vi.spyOn(adapter.ai, 'resolveProfileProposal');

    renderWithProviders(adapter, <MemoryCenterScreen />);
    await waitFor(() => {
      expect(screen.getByText('日常饮食偏好')).toBeTruthy();
      expect(screen.getByText('跟进约定')).toBeTruthy();
      expect(screen.queryByText('软承诺跟进')).toBeNull();
    });

    fireEvent.click(screen.getByTestId('profile-lock-diet_preference'));
    await waitFor(() => {
      expect(screen.getByTestId('memory-feedback-banner').textContent).toContain('日常饮食偏好');
    });

    // 修改草稿后直接点主「采纳」应生效而不丢弃修改
    fireEvent.change(screen.getByTestId('proposal-edit-prop-sleep-target'), {
      target: { value: '目标 22:45 熄灯休息' },
    });
    fireEvent.click(screen.getByTestId('proposal-accept-prop-sleep-target'));
    await waitFor(() => {
      expect(resolveSpy).toHaveBeenCalledWith(
        'prop-sleep-target',
        'accepted',
        '目标 22:45 熄灯休息',
      );
      expect(screen.getByText(/目标 22:45 熄灯休息/)).toBeTruthy();
    });
  });
});

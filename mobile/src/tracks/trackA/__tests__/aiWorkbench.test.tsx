import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
import { PaperThemeProvider } from '@/theme';
import {
  AIAssistantScreen,
  MemoryCenterScreen,
  TrackASubScreen,
} from '@/tracks/trackA';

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

    // 验证可点击撤回按钮回退刚刚确认的任务写入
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

    // 触发新的演示轮次并测试“暂不执行”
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

  it('记忆中心支持画像锁定/解锁、建议采纳、长期记忆检索与遗忘', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    renderWithProviders(adapter, <MemoryCenterScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('track-a-memory-center-screen')).toBeTruthy();
      expect(screen.getByTestId('profile-field-chronotype_peak')).toBeTruthy();
    });

    // 解锁再重新锁定画像字段
    fireEvent.click(screen.getByTestId('profile-lock-chronotype_peak'));
    await waitFor(() => {
      expect(screen.queryByTestId('profile-locked-badge-chronotype_peak')).toBeNull();
    });
    fireEvent.click(screen.getByTestId('profile-lock-chronotype_peak'));
    await waitFor(() => {
      expect(screen.getByTestId('profile-locked-badge-chronotype_peak')).toBeTruthy();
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

    // 确认 TrackASubScreen memory-center 路由已挂载真实记忆中心
    renderWithProviders(adapter, <TrackASubScreen screen="memory-center" />);
    await waitFor(() => {
      expect(screen.getAllByTestId('track-a-memory-center-screen').length).toBeGreaterThanOrEqual(2);
    });
  });
});

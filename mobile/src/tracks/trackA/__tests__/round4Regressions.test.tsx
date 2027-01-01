import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MOBILE_ANCHOR_DATE,
  PlatformAdapterProvider,
  type MobileLanSyncResult,
  type MobilePlatformAdapter,
  type MobileSyncStatus,
} from '@/contracts/MobilePlatformAdapter';
import { createMockPlatformAdapter } from '@/contracts/MockPlatformAdapter';
import { createInMemoryNotesBackend, createNotesFilesystem } from '@/storage/notesFilesystem';
import { createInMemorySecretBackend, createMobileSecretStore } from '@/storage/secretStore';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import type {
  AgentMemoryCenterSnapshot,
  AgentPendingRunSummary,
  AgentRunResult,
  AISecretStatus,
} from '@/shared/desktopCore';
import { PaperThemeProvider, usePaperTheme } from '@/theme';
import { AIAssistantScreen } from '../ai/AIAssistantScreen';
import { ApprovalFieldEditor } from '../ai/ApprovalFieldEditor';
import { MemoryCenterScreen } from '../ai/MemoryCenterScreen';
import { emitSecretChange, setDemoModeOverride } from '../secretStatusBus';
import { AboutAndDiagnosticsScreen } from '../settings/AboutAndDiagnosticsScreen';
import { LanSyncScreen } from '../settings/LanSyncScreen';
import { SettingsScreen } from '../settings/SettingsScreen';

const mockRequestCameraPermissionsAsync = vi.fn();

vi.mock('expo-camera', () => {
  const MockCameraView: React.FC = () =>
    React.createElement('div', { 'data-testid': 'r4-mock-camera-view' });
  return {
    CameraView: MockCameraView,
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
  return React.createElement(
    'span',
    { 'data-testid': 'r4-theme-probe' },
    `${colorModePref}|${themeMode}`,
  );
};

function renderWithProviders(adapter: MobilePlatformAdapter, node: React.ReactElement) {
  return render(
    <PaperThemeProvider>
      <PlatformAdapterProvider adapter={adapter}>{node}</PlatformAdapterProvider>
    </PaperThemeProvider>,
  );
}

function makeSqliteAdapter(seedDemoData = false) {
  return createSqlitePlatformAdapter({
    driver: createInMemorySqlDriver(),
    notesFs: createNotesFilesystem({
      backend: createInMemoryNotesBackend(),
      anchorDate: MOBILE_ANCHOR_DATE,
    }),
    secretStore: createMobileSecretStore({
      backend: createInMemorySecretBackend(),
    }),
    anchorDate: MOBILE_ANCHOR_DATE,
    seedDemoData,
  });
}

function makeSecretStatus(
  overrides: Partial<AISecretStatus> = {},
): AISecretStatus {
  return {
    hasKey: false,
    storageMode: 'safe-storage',
    canPersist: true,
    secretVersion: 1,
    confirmedEndpoint: null,
    decryptFailed: false,
    ...overrides,
  };
}

function makeSyncStatus(
  overrides: Partial<MobileSyncStatus> = {},
): MobileSyncStatus {
  return {
    paired: false,
    peer: null,
    syncing: false,
    ...overrides,
  };
}

function makeRunResult(overrides: Partial<AgentRunResult> = {}): AgentRunResult {
  return {
    ok: true,
    status: 'completed',
    runId: 'run-r4-1',
    sessionId: 'demo-session-1',
    assistantMessageId: 'asst-r4-1',
    route: 'agent_loop',
    emotionLevel: 'neutral',
    circadianWindow: 'morning',
    replyText: '已完成处理',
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
  mockRequestCameraPermissionsAsync.mockReset();
  setDemoModeOverride(false);
  vi.restoreAllMocks();
});

describe('Round-4 UI 审查回归测试（R4-U01 ~ R4-U10）', () => {
  it('R4-U01: 未保存的 AI 编辑不中断外观与密钥回填，过期密钥读取不覆盖保存或清除结果', async () => {
    const adapter = makeSqliteAdapter(false);
    await adapter.db.updateSettings({
      interface: { colorModePref: 'dark', themeAccent: 'sky' },
      ai: {
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
      },
    });

    const origSnap = adapter.db.getSnapshot.bind(adapter.db);
    const initialSnap = await origSnap();
    const snapDeferred = createDeferred<typeof initialSnap>();
    const secretDeferred = createDeferred<AISecretStatus>();
    const previewDeferred = createDeferred<string | null>();

    vi.spyOn(adapter.db, 'getSnapshot').mockImplementationOnce(() => snapDeferred.promise);
    vi.spyOn(adapter.secrets, 'getApiKeyStatus').mockImplementationOnce(() => secretDeferred.promise);
    vi.spyOn(adapter.secrets, 'getMaskedApiKeyPreview').mockImplementationOnce(
      () => previewDeferred.promise,
    );

    const { unmount } = renderWithProviders(
      adapter,
      <>
        <ThemeProbe />
        <SettingsScreen />
      </>,
    );

    // 在外观与密钥尚未返回时编辑 AI 配置，不得取消 hydrateState
    fireEvent.click(screen.getByTestId('settings-preset-deepseek'));
    fireEvent.change(screen.getByTestId('settings-ai-model'), {
      target: { value: 'draft-unsaved-model' },
    });

    await act(async () => {
      snapDeferred.resolve(initialSnap);
      secretDeferred.resolve(makeSecretStatus({ hasKey: true }));
      previewDeferred.resolve('sk-init****9999');
    });

    // 外观与密钥正常回填，同时未保存的 AI 草稿被 dirtyRef 保留
    await waitFor(() => {
      expect(screen.getByTestId('r4-theme-probe').textContent).toBe('dark|sky');
      expect(screen.getByTestId('settings-key-status-badge').textContent).toBe('已配密钥');
      expect(screen.getByText(/sk-init\*\*\*\*9999/)).toBeTruthy();
      expect((screen.getByTestId('settings-ai-model') as HTMLInputElement).value).toBe(
        'draft-unsaved-model',
      );
    });

    // 触发一次缓慢的密钥刷新，在其返回前完成清除密钥 -> 过期刷新不得恢复旧密钥徽章
    const staleSecretRefresh = createDeferred<AISecretStatus>();
    const stalePreviewRefresh = createDeferred<string | null>();
    vi.spyOn(adapter.secrets, 'getApiKeyStatus').mockImplementationOnce(
      () => staleSecretRefresh.promise,
    );
    vi.spyOn(adapter.secrets, 'getMaskedApiKeyPreview').mockImplementationOnce(
      () => stalePreviewRefresh.promise,
    );

    await act(async () => {
      emitSecretChange();
    });
    fireEvent.click(screen.getByTestId('settings-clear-apikey-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('settings-key-status-badge').textContent).toBe('未配密钥');
    });

    await act(async () => {
      staleSecretRefresh.resolve(makeSecretStatus({ hasKey: true }));
      stalePreviewRefresh.resolve('sk-stale****0000');
    });
    expect(screen.getByTestId('settings-key-status-badge').textContent).toBe('未配密钥');
    expect(screen.queryByText(/sk-stale\*\*\*\*0000/)).toBeNull();
    unmount();
  });

  it('R4-U02: handleSaveAiConfig 飞行期间发生新编辑或并发保存时，不误清 dirtyRef 也不显示过期成功提示', async () => {
    const adapter = makeSqliteAdapter(false);
    const origUpdate = adapter.db.updateSettings.bind(adapter.db);
    const firstSaveDeferred = createDeferred<Awaited<ReturnType<typeof origUpdate>>>();
    let callCount = 0;

    vi.spyOn(adapter.db, 'updateSettings').mockImplementation(async (patch) => {
      callCount += 1;
      if (callCount === 1) {
        return firstSaveDeferred.promise;
      }
      return origUpdate(patch);
    });

    renderWithProviders(adapter, <SettingsScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('settings-ai-model')).toBeTruthy();
    });

    const modelInput = screen.getByTestId('settings-ai-model') as HTMLInputElement;
    fireEvent.change(modelInput, { target: { value: 'model-v1' } });
    fireEvent.click(screen.getByTestId('settings-save-ai-config-btn'));

    // 第一次保存飞行期间用户继续修改模型名称
    fireEvent.change(modelInput, { target: { value: 'model-v2-unsaved' } });

    await act(async () => {
      firstSaveDeferred.resolve(await adapter.db.getSnapshot().then((s) => s.settings!));
    });

    // 过期保存不得清除 dirtyRef 或覆盖成「已保存」提示
    expect(screen.queryByTestId('settings-ai-message')).toBeNull();

    // 外部 settings 更新不得覆盖仍处于脏状态的 model-v2-unsaved
    await act(async () => {
      await origUpdate({ ai: { model: 'external-other-model' } });
    });
    expect(modelInput.value).toBe('model-v2-unsaved');
  });

  it('R4-U09: 外观保存失败展示在外观卡片独立提示槽并回滚主题，不污染 AI 提示', async () => {
    const adapter = makeSqliteAdapter(false);
    await adapter.db.updateSettings({
      interface: { colorModePref: 'light', themeAccent: 'emerald' },
    });

    const origUpdate = adapter.db.updateSettings.bind(adapter.db);
    vi.spyOn(adapter.db, 'updateSettings').mockImplementation(async (patch) => {
      if (patch.interface?.colorModePref === 'dark' || patch.interface?.themeAccent === 'sky') {
        throw new Error('disk full');
      }
      return origUpdate(patch);
    });

    renderWithProviders(
      adapter,
      <>
        <ThemeProbe />
        <SettingsScreen />
      </>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('r4-theme-probe').textContent).toBe('light|emerald');
    });

    fireEvent.click(screen.getByTestId('settings-color-dark'));
    await waitFor(() => {
      expect(screen.getByTestId('settings-appearance-message').textContent).toContain(
        '保存外观模式失败',
      );
      expect(screen.queryByTestId('settings-ai-message')).toBeNull();
      expect(screen.getByTestId('r4-theme-probe').textContent).toBe('light|emerald');
    });

    fireEvent.click(screen.getByTestId('settings-theme-sky'));
    await waitFor(() => {
      expect(screen.getByTestId('settings-appearance-message').textContent).toContain(
        '保存主题色失败',
      );
      expect(screen.queryByTestId('settings-ai-message')).toBeNull();
      expect(screen.getByTestId('r4-theme-probe').textContent).toBe('light|emerald');
    });
  });

  it('R4-U03: SQLite 冷启动不覆盖既有 demo-session-1，且仅有其他活跃会话时直接切换到该会话', async () => {
    // 场景 A：已有自定义标题的 demo-session-1
    const adapterA = makeSqliteAdapter(false);
    const originalCreatedAt = '2026-03-01T08:30:00.000+08:00';
    await adapterA.db.upsertEntity('aiChatSessions', {
      id: 'demo-session-1',
      title: '我的历史对话标题',
      source: 'ai-assistant',
      activeDate: MOBILE_ANCHOR_DATE,
      createdAt: originalCreatedAt,
      updatedAt: originalCreatedAt,
      archivedAt: null,
    });
    vi.spyOn(adapterA.ai, 'runTurn').mockResolvedValue(
      makeRunResult({ sessionId: 'demo-session-1', assistantMessageId: 'asst-cold-a' }),
    );
    const upsertSpyA = vi.spyOn(adapterA.db, 'upsertEntity');

    const { unmount: unmountA } = renderWithProviders(adapterA, <AIAssistantScreen />);
    // 冷启动立即发送，不等待快照水合
    fireEvent.change(screen.getByTestId('ai-composer-input'), {
      target: { value: '冷启动消息' },
    });
    fireEvent.click(screen.getByTestId('ai-send-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('ai-msg-asst-cold-a')).toBeTruthy();
    });

    const sessionUpsertsA = upsertSpyA.mock.calls.filter(([col]) => col === 'aiChatSessions');
    expect(sessionUpsertsA).toHaveLength(0);
    const persistedA = (await adapterA.db.getSnapshot()).aiChatSessions?.find(
      (s) => s.id === 'demo-session-1',
    );
    expect(persistedA?.title).toBe('我的历史对话标题');
    expect(persistedA?.createdAt).toBe(originalCreatedAt);
    unmountA();

    // 场景 B：仅存在其他活跃会话，冷启动发消息直接路由至该会话而不新建 demo-session-1
    const adapterB = makeSqliteAdapter(false);
    await adapterB.db.upsertEntity('aiChatSessions', {
      id: 'session-only-active',
      title: '唯一活跃会话',
      source: 'ai-assistant',
      activeDate: MOBILE_ANCHOR_DATE,
      createdAt: originalCreatedAt,
      updatedAt: originalCreatedAt,
      archivedAt: null,
    });
    const runTurnSpyB = vi.spyOn(adapterB.ai, 'runTurn').mockImplementation(async (input) =>
      makeRunResult({ sessionId: input.sessionId, assistantMessageId: 'asst-cold-b' }),
    );

    renderWithProviders(adapterB, <AIAssistantScreen />);
    fireEvent.change(screen.getByTestId('ai-composer-input'), {
      target: { value: '路由到既有会话' },
    });
    fireEvent.click(screen.getByTestId('ai-send-btn'));

    await waitFor(() => {
      expect(runTurnSpyB).toHaveBeenCalled();
      expect(screen.getByTestId('ai-msg-asst-cold-b')).toBeTruthy();
    });
    expect(runTurnSpyB.mock.calls[0][0].sessionId).toBe('session-only-active');
    const sessionsB = (await adapterB.db.getSnapshot()).aiChatSessions ?? [];
    expect(sessionsB.some((s) => s.id === 'demo-session-1')).toBe(false);
  });

  it('R4-U04: 全量重置（all）递增 dbEpochRef 后，在途 turn/审批/撤回不得再写库或更新界面', async () => {
    const adapter = makeSqliteAdapter(true);
    const turnDeferred = createDeferred<AgentRunResult>();
    vi.spyOn(adapter.ai, 'runTurn').mockImplementationOnce(() => turnDeferred.promise);

    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-epoch-approve',
      sessionId: 'demo-session-1',
      assistantMessageId: 'msg-epoch-approve',
      status: 'awaiting_approval',
      createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
      expiresAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      pendingActions: [
        {
          toolCallId: 'tc-epoch-1',
          toolName: 'task.create',
          label: '重置前任务',
          summary: '测试重置中止',
          riskTier: 'tier_b',
          args: { title: '待重置中止任务' },
          idempotencyKey: 'idem-epoch-1',
          expectedVersions: [],
        },
      ],
    };
    const resumeDeferred = createDeferred<AgentRunResult>();
    const undoDeferred = createDeferred<{ ok: boolean; conflict?: boolean; message: string }>();
    vi.spyOn(adapter.ai, 'listPendingRuns').mockResolvedValue([pendingRun]);
    vi.spyOn(adapter.ai, 'resumePending').mockImplementationOnce(() => resumeDeferred.promise);
    vi.spyOn(adapter.ai, 'undoAction').mockImplementationOnce(() => undoDeferred.promise);

    renderWithProviders(adapter, <AIAssistantScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('approve-run-run-epoch-approve')).toBeTruthy();
    });

    // 1) 在途 executeTurn 遇到全量重置 -> 不写入消息也不更新气泡
    fireEvent.click(screen.getByTestId('ai-demo-turn-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('ai-streaming-card')).toBeTruthy();
    });

    const upsertSpy = vi.spyOn(adapter.db, 'upsertEntity');
    await act(async () => {
      await adapter.db.resetDemoSandbox();
    });
    upsertSpy.mockClear();

    await act(async () => {
      turnDeferred.resolve(
        makeRunResult({ assistantMessageId: 'asst-stale-epoch', replyText: '过期回复不应出现' }),
      );
    });
    expect(screen.queryByTestId('ai-msg-asst-stale-epoch')).toBeNull();
    expect(upsertSpy).not.toHaveBeenCalled();
    expect((screen.getByTestId('ai-demo-turn-btn') as HTMLButtonElement).disabled).toBe(false);

    // 2) 在途审批遇到全量重置 -> 不写入 resumed 消息也不显示状态提示
    fireEvent.click(screen.getByTestId('approve-run-run-epoch-approve'));
    await act(async () => {
      await adapter.db.resetDemoSandbox();
    });
    upsertSpy.mockClear();
    await act(async () => {
      resumeDeferred.resolve(
        makeRunResult({
          runId: 'run-epoch-approve',
          committedMutations: true,
          replyText: '过期审批结果不应出现',
        }),
      );
    });
    expect(screen.queryByTestId('ai-msg-msg-run-epoch-approve-resumed')).toBeNull();
    expect(screen.queryByTestId('ai-status-notice')).toBeNull();
    expect(upsertSpy).not.toHaveBeenCalled();

    // 3) 先成功完成一次带 undoToken 的 turn，再在途撤回遇到全量重置 -> 不显示过期撤回提示
    vi.spyOn(adapter.ai, 'runTurn').mockResolvedValueOnce(
      makeRunResult({
        assistantMessageId: 'asst-with-undo',
        replyText: '可执行撤回',
        toolTrace: [
          {
            toolCallId: 'tc-undo-epoch',
            toolName: 'task.create',
            step: 1,
            riskTier: 'tier_b',
            status: 'succeeded',
            argumentSummary: '',
            resultSummary: '已创建任务',
            undoToken: 'tok-epoch-1',
            durationMs: 5,
          },
        ],
      }),
    );
    fireEvent.click(screen.getByTestId('ai-demo-turn-btn'));
    const undoBtn = await waitFor(() => screen.getByTestId('ai-undo-btn-tok-epoch-1'));
    fireEvent.click(undoBtn);
    await act(async () => {
      await adapter.db.resetDemoSandbox();
    });
    await act(async () => {
      undoDeferred.resolve({ ok: true, message: '过期撤回提示不应出现' });
    });
    expect(screen.queryByTestId('ai-status-notice')).toBeNull();
  });

  it('R4-U05 & R4-U06: 记忆中心未知或空白画像标签不泄露 fieldKey，全量重置清空新增表单与检索条件', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    const baseSnap = await adapter.ai.getMemoryCenterSnapshot();
    const customSnap: AgentMemoryCenterSnapshot = {
      ...baseSnap,
      profileFields: [
        {
          fieldKey: 'mystery_raw_key',
          category: '生活偏好',
          label: 'mystery_raw_key',
          valueText: '未知字段值',
          confidence: 0.7,
          authority: 'ai_inferred',
          privacyLevel: 'standard',
          evidenceCount: 1,
          evidenceRefs: [],
          updatedBy: 'ai',
          createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
          updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
        },
        {
          fieldKey: 'sleep_target',
          category: '作息与精力',
          label: '   ',
          valueText: '23:00 入睡',
          confidence: 0.8,
          authority: 'ai_inferred',
          privacyLevel: 'standard',
          evidenceCount: 2,
          evidenceRefs: [],
          updatedBy: 'ai',
          createdAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
          updatedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
        },
      ],
    };

    const snapSpy = vi
      .spyOn(adapter.ai, 'getMemoryCenterSnapshot')
      .mockResolvedValue(customSnap);

    renderWithProviders(adapter, <MemoryCenterScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('profile-field-mystery_raw_key')).toBeTruthy();
      expect(screen.getByTestId('profile-field-sleep_target')).toBeTruthy();
    });

    // R4-U05: 未知字段回退为「个人偏好」，空白已知字段映射为中文名
    const unknownText = screen.getByTestId('profile-field-mystery_raw_key').textContent ?? '';
    expect(unknownText).toContain('个人偏好');
    expect(unknownText).not.toContain('mystery_raw_key');
    expect(screen.getByTestId('profile-field-sleep_target').textContent).toContain('目标入睡时间');

    // R4-U06: 填写新增表单与检索词后执行全量重置，全部归零并按空查询刷新
    fireEvent.click(screen.getByTestId('memory-toggle-add-profile-btn'));
    fireEvent.change(screen.getByTestId('profile-new-category-input'), {
      target: { value: '临时分类' },
    });
    fireEvent.change(screen.getByTestId('profile-new-label-input'), {
      target: { value: '临时名称' },
    });
    fireEvent.change(screen.getByTestId('profile-new-value-input'), {
      target: { value: '临时内容' },
    });
    fireEvent.change(screen.getByTestId('memory-search-input'), {
      target: { value: '筛选词' },
    });
    fireEvent.click(screen.getByTestId('memory-search-btn'));
    await waitFor(() => {
      expect(snapSpy).toHaveBeenCalledWith('筛选词');
    });

    snapSpy.mockClear();
    await act(async () => {
      await adapter.db.resetDemoSandbox();
    });

    await waitFor(() => {
      expect((screen.getByTestId('memory-search-input') as HTMLInputElement).value).toBe('');
      expect(screen.queryByTestId('memory-search-clear-btn')).toBeNull();
      expect(snapSpy).toHaveBeenCalledWith(undefined);
    });

    // 重新展开新增表单，验证分类/名称/内容均已恢复默认值
    fireEvent.click(screen.getByTestId('memory-toggle-add-profile-btn'));
    expect((screen.getByTestId('profile-new-category-input') as HTMLInputElement).value).toBe(
      '作息与精力',
    );
    expect((screen.getByTestId('profile-new-label-input') as HTMLInputElement).value).toBe('');
    expect((screen.getByTestId('profile-new-value-input') as HTMLInputElement).value).toBe('');
  });

  it('R4-U07: ApprovalFieldEditor 拦截留空的非空数字字段，同时保留可空数字字段输出 null', async () => {
    const onApprove = vi.fn().mockResolvedValue(undefined);
    const onReject = vi.fn().mockResolvedValue(undefined);

    const pendingRun: AgentPendingRunSummary = {
      runId: 'run-r4-num',
      sessionId: 'demo-session-1',
      assistantMessageId: 'msg-r4-num',
      status: 'awaiting_approval',
      createdAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000+08:00`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000+08:00`,
      expiresAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      pendingActions: [
        {
          toolCallId: 'tc-num-req',
          toolName: 'task.updateFields',
          label: '更新任务预计时长',
          summary: '测试非空数字字段',
          riskTier: 'tier_b',
          args: { taskId: 't-1', changes: { estimatedTime: 30 } },
          idempotencyKey: 'idem-num-req',
          expectedVersions: [],
        },
        {
          toolCallId: 'tc-num-null',
          toolName: 'diet.update',
          label: '更新饮食热量',
          summary: '测试可空数字字段',
          riskTier: 'tier_b',
          args: { recordId: 'd-1', changes: { calories: 420 } },
          idempotencyKey: 'idem-num-null',
          expectedVersions: [],
        },
      ],
    };

    render(
      <PaperThemeProvider>
        <ApprovalFieldEditor
          pendingRun={pendingRun}
          onApprove={onApprove}
          onReject={onReject}
        />
      </PaperThemeProvider>,
    );

    fireEvent.change(screen.getByTestId('approval-field-tc-num-req-estimatedTime'), {
      target: { value: '   ' },
    });
    fireEvent.change(screen.getByTestId('approval-field-tc-num-null-calories'), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByTestId('approve-run-run-r4-num'));

    await waitFor(() => {
      expect(screen.getByText('预计时长（分钟）不能为空')).toBeTruthy();
      expect(screen.queryByText('热量（千卡）不能为空')).toBeNull();
    });
    expect(onApprove).not.toHaveBeenCalled();

    fireEvent.change(screen.getByTestId('approval-field-tc-num-req-estimatedTime'), {
      target: { value: '45' },
    });
    fireEvent.click(screen.getByTestId('approve-run-run-r4-num'));
    await waitFor(() => {
      expect(onApprove).toHaveBeenCalledWith({
        runId: 'run-r4-num',
        approvedToolCallIds: ['tc-num-req', 'tc-num-null'],
        modifiedArgsByToolCallId: {
          'tc-num-req': { estimatedTime: 45 },
          'tc-num-null': { calories: null },
        },
      });
    });
  });

  it('R4-U08: LanSyncScreen 输入地址防覆盖、取消在途相机权限、重发清空旧回执且丢弃乱序状态', async () => {
    const adapter = makeSqliteAdapter(false);
    await adapter.sync.pairWithCode('http://192.168.1.1:39200', '654321');
    const initialStatusDeferred = createDeferred<MobileSyncStatus>();
    vi.spyOn(adapter.sync, 'getStatus').mockImplementationOnce(
      () => initialStatusDeferred.promise,
    );

    const { unmount } = renderWithProviders(adapter, <LanSyncScreen />);

    // 初始 getStatus 尚未返回前用户先输入地址 -> 不得被后续返回的 peer.hostUrl 覆盖
    const hostInput = screen.getByTestId('lan-sync-host-input') as HTMLInputElement;
    fireEvent.change(hostInput, { target: { value: 'http://192.168.10.55:39200' } });

    await act(async () => {
      initialStatusDeferred.resolve(
        makeSyncStatus({
          paired: true,
          peer: {
            deviceId: 'desk-1',
            deviceName: '旧桌面端',
            hostUrl: 'http://192.168.1.1:39200',
            pairedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000+08:00`,
            lastSyncedAt: `${MOBILE_ANCHOR_DATE}T09:00:00.000+08:00`,
          },
        }),
      );
    });
    await waitFor(() => {
      expect(screen.getByText('旧桌面端')).toBeTruthy();
    });
    expect(hostInput.value).toBe('http://192.168.10.55:39200');

    // 先成功同步一次产生回执，并等待同步按钮恢复可用（busy=false）
    fireEvent.click(screen.getByTestId('lan-sync-now-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-receipt')).toBeTruthy();
      expect((screen.getByTestId('lan-sync-camera-toggle-btn') as HTMLButtonElement).disabled).toBe(
        false,
      );
    });

    // 再次发起同步但失败 -> 应先清空旧回执；同时取消在途相机权限且不卡死后续重开
    const failDeferred = createDeferred<MobileLanSyncResult>();
    vi.spyOn(adapter.sync, 'syncNow').mockImplementationOnce(() => failDeferred.promise);

    const firstPerm = createDeferred<{ granted: boolean; status: string }>();
    const secondPerm = createDeferred<{ granted: boolean; status: string }>();
    mockRequestCameraPermissionsAsync
      .mockImplementationOnce(() => firstPerm.promise)
      .mockImplementationOnce(() => secondPerm.promise);

    fireEvent.click(screen.getByTestId('lan-sync-camera-toggle-btn'));
    await waitFor(() => {
      expect(mockRequestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByTestId('lan-sync-now-btn'));
    expect(screen.queryByTestId('lan-sync-receipt')).toBeNull();

    await act(async () => {
      failDeferred.resolve({
        ok: false,
        at: `${MOBILE_ANCHOR_DATE}T12:40:00.000+08:00`,
        pulledCount: 0,
        pushedCount: 0,
        notesSynced: 0,
        apiKeyImported: false,
        message: '连接超时',
      });
      firstPerm.resolve({ granted: true, status: 'granted' });
    });

    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-feedback').textContent).toContain('连接超时');
      expect(screen.queryByTestId('lan-sync-receipt')).toBeNull();
      expect(screen.queryByTestId('lan-sync-camera-preview')).toBeNull();
      expect((screen.getByTestId('lan-sync-camera-toggle-btn') as HTMLButtonElement).disabled).toBe(
        false,
      );
    });

    // 被取消的第一次权限请求不会卡死 cameraOpeningRef，再次点击仍可正常打开相机
    fireEvent.click(screen.getByTestId('lan-sync-camera-toggle-btn'));
    await act(async () => {
      secondPerm.resolve({ granted: true, status: 'granted' });
    });
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-camera-preview')).toBeTruthy();
    });
    unmount();

    // 验证 statusSeqRef 丢弃乱序的旧状态响应
    const adapterSeq = makeSqliteAdapter(false);
    const staleMountStatus = createDeferred<MobileSyncStatus>();
    vi.spyOn(adapterSeq.sync, 'getStatus')
      .mockImplementationOnce(() => staleMountStatus.promise)
      .mockResolvedValue(
        makeSyncStatus({
          paired: true,
          peer: {
            deviceId: 'desk-new',
            deviceName: '最新桌面名称',
            hostUrl: 'http://192.168.1.99:39200',
            pairedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000+08:00`,
          },
        }),
      );
    renderWithProviders(adapterSeq, <LanSyncScreen />);
    fireEvent.change(screen.getByTestId('lan-sync-host-input'), {
      target: { value: 'http://192.168.1.99:39200' },
    });
    fireEvent.change(screen.getByTestId('lan-sync-code-input'), {
      target: { value: '654321' },
    });
    fireEvent.click(screen.getByTestId('lan-sync-code-submit-btn'));
    await waitFor(() => {
      expect(screen.getByText('最新桌面名称')).toBeTruthy();
    });
    await act(async () => {
      staleMountStatus.resolve(
        makeSyncStatus({
          paired: true,
          peer: {
            deviceId: 'desk-stale',
            deviceName: '过期桌面名称',
            hostUrl: 'http://10.0.0.1:39200',
            pairedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000+08:00`,
          },
        }),
      );
    });
    expect(screen.getByText('最新桌面名称')).toBeTruthy();
    expect(screen.queryByText('过期桌面名称')).toBeNull();
  });

  it('R4-U10: AboutAndDiagnosticsScreen 丢弃过期运行态响应，并在重试成功后清除读取失败提示', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    const staleSec = createDeferred<AISecretStatus>();
    const staleSync = createDeferred<MobileSyncStatus>();

    vi.spyOn(adapter.secrets, 'getApiKeyStatus')
      .mockImplementationOnce(() => staleSec.promise)
      .mockRejectedValueOnce(new Error('secret read failed'))
      .mockResolvedValue(makeSecretStatus({ hasKey: true }));
    vi.spyOn(adapter.sync, 'getStatus')
      .mockImplementationOnce(() => staleSync.promise)
      .mockResolvedValueOnce(makeSyncStatus())
      .mockResolvedValue(
        makeSyncStatus({
          paired: true,
          peer: {
            deviceId: 'desk-latest',
            deviceName: '最新桌面端',
            hostUrl: 'http://192.168.1.9:39200',
            pairedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000+08:00`,
          },
        }),
      );

    renderWithProviders(adapter, <AboutAndDiagnosticsScreen />);

    // 触发第 2 次读取（失败），显示失败提示
    await act(async () => {
      emitSecretChange();
    });
    await waitFor(() => {
      expect(screen.getByTestId('diagnostics-copy-feedback').textContent).toBe(
        '读取运行状态失败，请稍后重试',
      );
    });

    // 触发第 3 次读取（成功），清除之前的失败提示并显示最新状态
    await act(async () => {
      emitSecretChange();
    });
    await waitFor(() => {
      expect(screen.queryByTestId('diagnostics-copy-feedback')).toBeNull();
      expect(screen.getByTestId('diagnostics-apikey-status').textContent).toContain('已配置');
      expect(screen.getByTestId('diagnostics-peer-status').textContent).toContain('最新桌面端');
    });

    // 最先发出却最后返回的第 1 次响应必须被丢弃
    await act(async () => {
      staleSec.resolve(makeSecretStatus({ hasKey: false, storageMode: 'session-only' }));
      staleSync.resolve(makeSyncStatus());
    });
    expect(screen.getByTestId('diagnostics-apikey-status').textContent).toContain('已配置');
    expect(screen.getByTestId('diagnostics-peer-status').textContent).toContain('最新桌面端');

    // 手动复制后的成功提示在后续刷新成功后仍应保留
    fireEvent.click(screen.getByTestId('diagnostics-copy-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('diagnostics-copy-feedback').textContent).toContain('脱敏诊断摘要');
    });
    await act(async () => {
      emitSecretChange();
    });
    expect(screen.getByTestId('diagnostics-copy-feedback').textContent).toContain('脱敏诊断摘要');
  });
});

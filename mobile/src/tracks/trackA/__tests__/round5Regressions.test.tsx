import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MOBILE_ANCHOR_DATE,
  PlatformAdapterProvider,
  type MobileCorrelationReport,
  type MobileEnergyBudget,
  type MobileLanSyncResult,
  type MobilePlatformAdapter,
} from '@/contracts/MobilePlatformAdapter';
import { createMockPlatformAdapter } from '@/contracts/MockPlatformAdapter';
import { createInMemoryNotesBackend, createNotesFilesystem } from '@/storage/notesFilesystem';
import { createInMemorySecretBackend, createMobileSecretStore } from '@/storage/secretStore';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import type { AgentMemoryCenterSnapshot, AISecretStatus } from '@/shared/desktopCore';
import { PaperThemeProvider, resolvePaperThemeTokens } from '@/theme';
import { AIAssistantScreen } from '../ai/AIAssistantScreen';
import { MemoryCenterScreen } from '../ai/MemoryCenterScreen';
import {
  emitSecretChange,
  getDemoModeOverride,
  setDemoModeOverride,
  subscribeSecretChange,
} from '../secretStatusBus';
import { LanSyncScreen } from '../settings/LanSyncScreen';
import { SettingsScreen } from '../settings/SettingsScreen';

const mockRequestCameraPermissionsAsync = vi.fn();

vi.mock('react-native', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-native')>();
  const WrappedText: React.FC<React.ComponentProps<typeof actual.Text>> = (props) => {
    const { testID, style, children } = props;
    const flat = actual.StyleSheet.flatten(style) as { color?: string } | undefined;
    if (testID === 'settings-ai-message' && flat?.color) {
      return React.createElement(
        'span',
        { 'data-testid': testID, 'data-color': flat.color },
        children,
      );
    }
    return React.createElement(actual.Text, props);
  };
  return { ...actual, Text: WrappedText };
});

vi.mock('expo-camera', () => {
  const MockCameraView: React.FC = () =>
    React.createElement('div', { 'data-testid': 'r5-mock-camera-view' });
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

function makeSecretStatus(overrides: Partial<AISecretStatus> = {}): AISecretStatus {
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

function readRenderedColor(el: HTMLElement): string | null {
  return el.getAttribute('data-color');
}

afterEach(() => {
  mockRequestCameraPermissionsAsync.mockReset();
  setDemoModeOverride(false);
  vi.restoreAllMocks();
});

describe('Round-5 UI 审查回归测试（R5-U01 ~ R5-U05）', () => {
  it('R5-U01: LanSyncScreen 卸载后返回 apiKeyImported 仍广播密钥变更', async () => {
    const importedResult: MobileLanSyncResult = {
      ok: true,
      at: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      pulledCount: 1,
      pushedCount: 0,
      notesSynced: 0,
      apiKeyImported: true,
      message: '同步完成',
    };

    // 1) pairWithQrPayload
    const adapterQr = makeSqliteAdapter(false);
    const qrDeferred = createDeferred<MobileLanSyncResult>();
    vi.spyOn(adapterQr.sync, 'pairWithQrPayload').mockImplementationOnce(() => qrDeferred.promise);
    const listener = vi.fn();
    const unsub = subscribeSecretChange(listener);

    const viewQr = renderWithProviders(adapterQr, <LanSyncScreen />);
    fireEvent.change(screen.getByTestId('lan-sync-qr-input'), {
      target: { value: 'qingzhu-sync://pair?host=http://192.168.1.2:39200&code=123456' },
    });
    fireEvent.click(screen.getByTestId('lan-sync-qr-submit-btn'));
    viewQr.unmount();

    await act(async () => {
      qrDeferred.resolve(importedResult);
    });
    expect(listener).toHaveBeenCalledTimes(1);

    // 2) pairWithCode
    const adapterCode = makeSqliteAdapter(false);
    const codeDeferred = createDeferred<MobileLanSyncResult>();
    vi.spyOn(adapterCode.sync, 'pairWithCode').mockImplementationOnce(() => codeDeferred.promise);

    const viewCode = renderWithProviders(adapterCode, <LanSyncScreen />);
    fireEvent.change(screen.getByTestId('lan-sync-host-input'), {
      target: { value: 'http://192.168.1.2:39200' },
    });
    fireEvent.change(screen.getByTestId('lan-sync-code-input'), {
      target: { value: '654321' },
    });
    fireEvent.click(screen.getByTestId('lan-sync-code-submit-btn'));
    viewCode.unmount();

    await act(async () => {
      codeDeferred.resolve(importedResult);
    });
    expect(listener).toHaveBeenCalledTimes(2);

    // 3) syncNow
    const adapterSync = makeSqliteAdapter(false);
    await adapterSync.sync.pairWithCode('http://192.168.1.2:39200', '654321');
    const syncDeferred = createDeferred<MobileLanSyncResult>();
    vi.spyOn(adapterSync.sync, 'syncNow').mockImplementationOnce(() => syncDeferred.promise);

    const viewSync = renderWithProviders(adapterSync, <LanSyncScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-now-btn')).toBeTruthy();
    });
    fireEvent.click(screen.getByTestId('lan-sync-now-btn'));
    viewSync.unmount();

    await act(async () => {
      syncDeferred.resolve(importedResult);
    });
    expect(listener).toHaveBeenCalledTimes(3);
    unsub();
  });

  it('R5-U01: SettingsScreen 密钥写入期间禁用双按钮、忽略自发事件、补跑外部刷新且卸载后仍广播', async () => {
    const adapter = makeSqliteAdapter(false);
    const statusSpy = vi.spyOn(adapter.secrets, 'getApiKeyStatus');
    const previewSpy = vi.spyOn(adapter.secrets, 'getMaskedApiKeyPreview');
    const saveDeferred = createDeferred<AISecretStatus>();
    vi.spyOn(adapter.secrets, 'saveApiKey').mockImplementationOnce(() => saveDeferred.promise);

    const listener = vi.fn();
    const unsub = subscribeSecretChange(listener);

    const view = renderWithProviders(adapter, <SettingsScreen />);
    await waitFor(() => {
      expect(statusSpy).toHaveBeenCalledTimes(1);
    });
    statusSpy.mockClear();
    previewSpy.mockClear();

    fireEvent.change(screen.getByTestId('settings-ai-apikey'), {
      target: { value: 'sk-round5-test-1234' },
    });
    fireEvent.click(screen.getByTestId('settings-save-apikey-btn'));

    // 写入期间双按钮禁用
    expect((screen.getByTestId('settings-save-apikey-btn') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('settings-clear-apikey-btn') as HTMLButtonElement).disabled).toBe(true);

    // 写入期间发生外部密钥变更 -> 记录 pending，不立刻并发读取
    await act(async () => {
      emitSecretChange();
    });
    expect(statusSpy).not.toHaveBeenCalled();

    await act(async () => {
      saveDeferred.resolve(makeSecretStatus({ hasKey: true }));
    });

    await waitFor(() => {
      expect((screen.getByTestId('settings-save-apikey-btn') as HTMLButtonElement).disabled).toBe(false);
      // 外部事件在 finally 中补跑了一次刷新
      expect(statusSpy).toHaveBeenCalledTimes(1);
      // 自发事件不会导致额外的第二次 getApiKeyStatus
      expect(listener).toHaveBeenCalledTimes(2);
    });

    // 无外部事件时保存：只读一次预览，不触发自发 getApiKeyStatus 刷新
    statusSpy.mockClear();
    previewSpy.mockClear();
    fireEvent.change(screen.getByTestId('settings-ai-apikey'), {
      target: { value: 'sk-round5-self-5678' },
    });
    fireEvent.click(screen.getByTestId('settings-save-apikey-btn'));
    await waitFor(() => {
      expect(previewSpy).toHaveBeenCalledTimes(1);
    });
    expect(statusSpy).not.toHaveBeenCalled();

    // 卸载前发起 saveApiKey / clearApiKey -> 完成后仍重置 demoOverride 并广播
    setDemoModeOverride(true);
    const unmountSave = createDeferred<AISecretStatus>();
    vi.spyOn(adapter.secrets, 'saveApiKey').mockImplementationOnce(() => unmountSave.promise);
    listener.mockClear();

    fireEvent.change(screen.getByTestId('settings-ai-apikey'), {
      target: { value: 'sk-unmount-9999' },
    });
    fireEvent.click(screen.getByTestId('settings-save-apikey-btn'));
    view.unmount();

    await act(async () => {
      unmountSave.resolve(makeSecretStatus({ hasKey: true }));
    });
    expect(getDemoModeOverride()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);

    // clearApiKey 同样在卸载后重置 demoOverride 并广播
    const adapterClear = makeSqliteAdapter(false);
    await adapterClear.secrets.saveApiKey('sk-pre-clear-0001');
    setDemoModeOverride(true);
    const unmountClear = createDeferred<AISecretStatus>();
    vi.spyOn(adapterClear.secrets, 'clearApiKey').mockImplementationOnce(() => unmountClear.promise);
    listener.mockClear();

    const viewClear = renderWithProviders(adapterClear, <SettingsScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('settings-key-status-badge').textContent).toBe('已配密钥');
    });
    fireEvent.click(screen.getByTestId('settings-clear-apikey-btn'));
    viewClear.unmount();

    await act(async () => {
      unmountClear.resolve(makeSecretStatus({ hasKey: false }));
    });
    expect(getDemoModeOverride()).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    unsub();
  });

  it('R5-U02: MemoryCenterScreen 使用最新检索词重载并在全量重置后隔离旧变更及保护新锁', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    const baseSnap = await adapter.ai.getMemoryCenterSnapshot();
    const memorySnap: AgentMemoryCenterSnapshot = {
      ...baseSnap,
      memories: [
        {
          id: 'mem-r5-1',
          memoryType: 'semantic',
          domain: 'focus',
          title: '早间高效',
          content: '上午适合处理深度任务',
          segmentedText: '早间 高效 上午 适合 处理 深度 任务',
          tags: ['作息'],
          validFrom: MOBILE_ANCHOR_DATE,
          validTo: null,
          createdAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000+08:00`,
          invalidAt: null,
          supersededBy: null,
          status: 'active',
          importance: 0.8,
          confidence: 0.9,
          evidenceCount: 1,
          lastAccessedAt: null,
          lastConfirmedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000+08:00`,
          pinned: false,
          authority: 'ai_inferred',
          privacyLevel: 'standard',
          provenance: [],
        },
      ],
    };
    const snapSpy = vi
      .spyOn(adapter.ai, 'getMemoryCenterSnapshot')
      .mockResolvedValue(memorySnap);

    const pinDeferred = createDeferred<{ ok: boolean }>();
    const archiveDeferred = createDeferred<{ ok: boolean }>();
    const postResetPinDeferred = createDeferred<{ ok: boolean }>();
    vi.spyOn(adapter.ai, 'updateMemoryItem')
      .mockImplementationOnce(() => pinDeferred.promise)
      .mockImplementationOnce(() => archiveDeferred.promise)
      .mockImplementationOnce(() => postResetPinDeferred.promise);

    renderWithProviders(adapter, <MemoryCenterScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('memory-pin-mem-r5-1')).toBeTruthy();
    });

    // 1) 在变更飞行期间更新检索词 -> 成功后按 appliedQueryRef 最新值重载
    fireEvent.click(screen.getByTestId('memory-pin-mem-r5-1'));
    fireEvent.change(screen.getByTestId('memory-search-input'), {
      target: { value: '最新关键词' },
    });
    fireEvent.click(screen.getByTestId('memory-search-btn'));
    snapSpy.mockClear();

    await act(async () => {
      pinDeferred.resolve({ ok: true });
    });
    await waitFor(() => {
      expect(snapSpy).toHaveBeenCalledWith('最新关键词');
    });

    // 2) 在变更飞行期间触发全量重置 -> 立即解除旧忙锁，旧完成不弹提示也不解锁新操作
    fireEvent.click(screen.getByTestId('memory-archive-mem-r5-1'));
    expect((screen.getByTestId('memory-pin-mem-r5-1') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      await adapter.db.resetDemoSandbox();
    });
    await waitFor(() => {
      expect((screen.getByTestId('memory-pin-mem-r5-1') as HTMLButtonElement).disabled).toBe(false);
    });

    // 重置后发起新变更并保持飞行中
    fireEvent.click(screen.getByTestId('memory-pin-mem-r5-1'));
    expect((screen.getByTestId('memory-pin-mem-r5-1') as HTMLButtonElement).disabled).toBe(true);

    // 旧变更此时返回 -> 不得显示「已归档该条记忆」，也不得误清重置后的 busyAction 锁
    await act(async () => {
      archiveDeferred.resolve({ ok: true });
    });
    expect(screen.queryByTestId('memory-feedback-banner')).toBeNull();
    expect((screen.getByTestId('memory-pin-mem-r5-1') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      postResetPinDeferred.resolve({ ok: true });
    });
    await waitFor(() => {
      expect((screen.getByTestId('memory-pin-mem-r5-1') as HTMLButtonElement).disabled).toBe(false);
    });
  });

  it('R5-U03: AIAssistantScreen 收起与重置使在途分析卡片失效，重置中止在途新建会话', async () => {
    const adapter = makeSqliteAdapter(true);
    const budget1 = createDeferred<MobileEnergyBudget>();
    const budget2 = createDeferred<MobileEnergyBudget>();
    const report1 = createDeferred<MobileCorrelationReport>();

    const sampleBudget = (label: string): MobileEnergyBudget => ({
      date: MOBILE_ANCHOR_DATE,
      sleepHours: 7.5,
      courseMinutes: 90,
      availableFocusMinutes: 180,
      peakWindowLabel: label,
      recommendedDeepBlocks: 3,
      rationale: `${label}说明`,
    });

    vi.spyOn(adapter.ai, 'getEnergyBudget')
      .mockImplementationOnce(() => budget1.promise)
      .mockImplementationOnce(() => budget2.promise);
    vi.spyOn(adapter.ai, 'correlatePatterns').mockImplementationOnce(() => report1.promise);

    renderWithProviders(adapter, <AIAssistantScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('ai-mode-energy_budget')).toBeTruthy();
    });

    // 1) 请求 1 慢，请求 2 快 -> 请求 1 晚到不得覆盖请求 2
    fireEvent.click(screen.getByTestId('ai-mode-energy_budget'));
    fireEvent.click(screen.getByTestId('ai-mode-energy_budget'));
    await act(async () => {
      budget2.resolve(sampleBudget('最新时段'));
    });
    await waitFor(() => {
      expect(screen.getByTestId('ai-energy-budget-card').textContent).toContain('最新时段');
    });
    await act(async () => {
      budget1.resolve(sampleBudget('过期时段'));
    });
    expect(screen.getByTestId('ai-energy-budget-card').textContent).toContain('最新时段');

    // 2) 在途请求时点击「收起」 -> 过期返回不重新弹出卡片
    const budget3 = createDeferred<MobileEnergyBudget>();
    vi.spyOn(adapter.ai, 'getEnergyBudget').mockImplementationOnce(() => budget3.promise);
    fireEvent.click(screen.getByTestId('ai-mode-energy_budget'));
    const card = screen.getByTestId('ai-energy-budget-card');
    const dismissBtn = Array.from(card.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('收起'),
    );
    expect(dismissBtn).toBeTruthy();
    fireEvent.click(dismissBtn!);
    expect(screen.queryByTestId('ai-energy-budget-card')).toBeNull();
    await act(async () => {
      budget3.resolve(sampleBudget('收起后过期返回'));
    });
    expect(screen.queryByTestId('ai-energy-budget-card')).toBeNull();

    // 3) 在途关联洞察失败前发生全量重置 -> 不展示过期错误提示也不重开卡片
    fireEvent.click(screen.getByTestId('ai-mode-correlate'));
    await act(async () => {
      await adapter.db.resetDemoSandbox();
    });
    await act(async () => {
      report1.reject(new Error('network error'));
    });
    expect(screen.queryByTestId('ai-correlation-card')).toBeNull();
    expect(screen.queryByTestId('ai-status-notice')).toBeNull();

    // 4) 在途新建会话遇全量重置 -> 立即解除创建锁，旧请求返回不切换会话也不清重置后的新锁
    const origUpsert = adapter.db.upsertEntity.bind(adapter.db);
    const upsertDeferred = createDeferred<Awaited<ReturnType<typeof origUpsert>>>();
    const postResetCreate = createDeferred<Awaited<ReturnType<typeof origUpsert>>>();
    const fakeSession = {
      id: 'session-fake-r5',
      title: '临时会话',
      source: 'ai-assistant' as const,
      activeDate: MOBILE_ANCHOR_DATE,
      createdAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      archivedAt: null,
    };
    vi.spyOn(adapter.db, 'upsertEntity')
      .mockImplementationOnce(() => upsertDeferred.promise)
      .mockImplementationOnce(() => postResetCreate.promise)
      .mockImplementation((col, entity) => origUpsert(col, entity));

    fireEvent.click(screen.getByTestId('ai-session-switcher-btn'));
    fireEvent.click(screen.getByTestId('ai-new-session-btn'));
    expect((screen.getByTestId('ai-new-session-btn') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      await adapter.db.resetDemoSandbox();
    });
    await waitFor(() => {
      expect((screen.getByTestId('ai-new-session-btn') as HTMLButtonElement).disabled).toBe(false);
    });

    // 重置后再次新建并保持飞行中
    fireEvent.click(screen.getByTestId('ai-new-session-btn'));
    expect((screen.getByTestId('ai-new-session-btn') as HTMLButtonElement).disabled).toBe(true);

    // 旧创建完成：不应关闭弹窗/切换会话，也不应清掉新创建锁
    await act(async () => {
      upsertDeferred.resolve(fakeSession);
    });
    expect(screen.getByTestId('ai-session-modal')).toBeTruthy();
    expect((screen.getByTestId('ai-new-session-btn') as HTMLButtonElement).disabled).toBe(true);

    await act(async () => {
      postResetCreate.resolve(fakeSession);
    });
    await waitFor(() => {
      expect(screen.queryByTestId('ai-session-modal')).toBeNull();
    });
    fireEvent.click(screen.getByTestId('ai-session-switcher-btn'));
    expect((screen.getByTestId('ai-new-session-btn') as HTMLButtonElement).disabled).toBe(false);
  });

  it('R5-U04: LanSyncScreen 空链接提交或忙时点击不关闭相机也不取消在途权限请求', async () => {
    const adapter = makeSqliteAdapter(false);
    const permDeferred = createDeferred<{ granted: boolean; status: string }>();
    mockRequestCameraPermissionsAsync.mockImplementationOnce(() => permDeferred.promise);

    renderWithProviders(adapter, <LanSyncScreen />);

    fireEvent.click(screen.getByTestId('lan-sync-camera-toggle-btn'));
    await waitFor(() => {
      expect(mockRequestCameraPermissionsAsync).toHaveBeenCalledTimes(1);
    });

    // 空链接提交应先提示错误，且不取消在途权限请求
    fireEvent.click(screen.getByTestId('lan-sync-qr-submit-btn'));
    expect(screen.getByTestId('lan-sync-feedback').textContent).toContain('请先粘贴桌面端生成的配对链接');

    await act(async () => {
      permDeferred.resolve({ granted: true, status: 'granted' });
    });
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-camera-preview')).toBeTruthy();
    });

    // 相机已开启时再次空链接提交 -> 相机预览保持打开
    fireEvent.click(screen.getByTestId('lan-sync-qr-submit-btn'));
    expect(screen.getByTestId('lan-sync-camera-preview')).toBeTruthy();
  });

  it('R5-U05: SettingsScreen aiMessage 按 error/info 区分 dangerStrong 与 accentStrong 颜色', async () => {
    const adapter = makeSqliteAdapter(false);
    const tokens = resolvePaperThemeTokens('light', 'emerald');
    vi.spyOn(adapter.secrets, 'saveApiKey').mockRejectedValueOnce(new Error('keychain locked'));
    vi.spyOn(adapter.secrets, 'clearApiKey').mockRejectedValueOnce(new Error('clear locked'));

    renderWithProviders(adapter, <SettingsScreen />);
    await waitFor(() => {
      expect(screen.getByTestId('settings-save-apikey-btn')).toBeTruthy();
    });

    // 1) 空密钥校验 -> dangerStrong
    fireEvent.click(screen.getByTestId('settings-save-apikey-btn'));
    const emptyMsg = screen.getByTestId('settings-ai-message');
    expect(emptyMsg.textContent).toBe('请先输入 API 密钥后再保存');
    expect(readRenderedColor(emptyMsg)).toBe(tokens.dangerStrong);

    // 2) 保存密钥失败 -> dangerStrong
    fireEvent.change(screen.getByTestId('settings-ai-apikey'), {
      target: { value: 'sk-fail-1234' },
    });
    fireEvent.click(screen.getByTestId('settings-save-apikey-btn'));
    await waitFor(() => {
      const errMsg = screen.getByTestId('settings-ai-message');
      expect(errMsg.textContent).toBe('保存密钥失败，请检查系统密钥库状态');
      expect(readRenderedColor(errMsg)).toBe(tokens.dangerStrong);
    });

    // 3) 清除密钥失败 -> dangerStrong
    fireEvent.click(screen.getByTestId('settings-clear-apikey-btn'));
    await waitFor(() => {
      const clearErr = screen.getByTestId('settings-ai-message');
      expect(clearErr.textContent).toBe('清除密钥失败，请稍后重试');
      expect(readRenderedColor(clearErr)).toBe(tokens.dangerStrong);
    });

    // 4) 保存接口配置成功 -> accentStrong
    fireEvent.click(screen.getByTestId('settings-save-ai-config-btn'));
    await waitFor(() => {
      const okMsg = screen.getByTestId('settings-ai-message');
      expect(okMsg.textContent).toBe('已保存接口地址与模型配置');
      expect(readRenderedColor(okMsg)).toBe(tokens.accentStrong);
    });

    // 5) 保存密钥成功 -> accentStrong
    fireEvent.change(screen.getByTestId('settings-ai-apikey'), {
      target: { value: 'sk-ok-123456' },
    });
    fireEvent.click(screen.getByTestId('settings-save-apikey-btn'));
    await waitFor(() => {
      const saveOk = screen.getByTestId('settings-ai-message');
      expect(saveOk.textContent).toBe('密钥已安全保存至系统密钥库');
      expect(readRenderedColor(saveOk)).toBe(tokens.accentStrong);
    });
  });
});

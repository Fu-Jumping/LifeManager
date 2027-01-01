import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  MOBILE_ANCHOR_DATE,
  PlatformAdapterProvider,
} from '@/contracts/MobilePlatformAdapter';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import { encodePairingQrPayload } from '@/sync/lanSyncProtocol';
import { PaperThemeProvider } from '@/theme';
import { setDemoModeOverride } from '../secretStatusBus';
import { TrackASubScreen } from '../index';
import { LanSyncScreen } from '../settings/LanSyncScreen';
import { SettingsScreen } from '../settings/SettingsScreen';

let mockScannedCallback: ((result: { data?: string }) => void) | null = null;
let mockHasCameraView = true;
const mockRequestCameraPermissionsAsync = vi.fn().mockResolvedValue({ granted: true, status: 'granted' });
const mockGetDocumentAsync = vi.fn();

vi.mock('expo-document-picker', () => ({
  getDocumentAsync: (...args: unknown[]) => mockGetDocumentAsync(...args),
}));

vi.mock('expo-camera', () => {
  const MockCameraView: React.FC<{
    onBarcodeScanned?: (result: { data?: string }) => void;
    facing?: string;
    barcodeScannerSettings?: { barcodeTypes: string[] };
  }> = ({ onBarcodeScanned }) => {
    mockScannedCallback = onBarcodeScanned ?? null;
    return React.createElement('div', { 'data-testid': 'mock-camera-view' });
  };
  return {
    get CameraView() {
      return mockHasCameraView ? MockCameraView : undefined;
    },
    Camera: {
      requestCameraPermissionsAsync: () => mockRequestCameraPermissionsAsync(),
    },
  };
});

afterEach(() => {
  mockScannedCallback = null;
  mockHasCameraView = true;
  mockRequestCameraPermissionsAsync.mockClear();
  mockGetDocumentAsync.mockReset();
  setDemoModeOverride(false);
  vi.restoreAllMocks();
});

describe('Track A 设置页与局域网同步页交互（M3-A）', () => {
  it('SettingsScreen 支持深浅模式与 6 套主题色持久化、密钥掩码保存清除及不含密钥 ZIP 导出恢复', async () => {
    const adapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });

    render(
      <PaperThemeProvider>
        <PlatformAdapterProvider adapter={adapter}>
          <SettingsScreen />
        </PlatformAdapterProvider>
      </PaperThemeProvider>,
    );

    expect(screen.getByTestId('track-a-settings-screen')).toBeTruthy();

    fireEvent.click(screen.getByTestId('settings-color-dark'));
    fireEvent.click(screen.getByTestId('settings-theme-sky'));
    await waitFor(async () => {
      const snap = await adapter.db.getSnapshot();
      expect(snap.settings?.interface.colorModePref).toBe('dark');
      expect(snap.settings?.interface.themeAccent).toBe('sky');
    });

    fireEvent.change(screen.getByTestId('settings-ai-apikey'), {
      target: { value: 'sk-test-mobile-key-6789' },
    });
    fireEvent.click(screen.getByTestId('settings-save-apikey-btn'));
    await waitFor(() => {
      expect(screen.getByText(/sk-t\*\*\*\*6789/)).toBeTruthy();
      expect(screen.getByTestId('settings-ai-message').textContent).toContain('密钥已安全保存');
    });

    fireEvent.click(screen.getByTestId('settings-clear-apikey-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('settings-ai-message').textContent).toContain('已清除本地保存的密钥');
    });

    fireEvent.click(screen.getByTestId('settings-export-zip-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('settings-backup-message').textContent).toContain('不含任何 API 密钥');
      expect(screen.getByTestId('settings-share-backup-btn')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('settings-import-zip-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('settings-backup-message').textContent).toContain('离线恢复');
    });
  });

  it('SettingsScreen 延迟回填不覆盖快速切换的主题色，切换服务商预设联动更新 model 与 baseUrl', async () => {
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
    const deferred: {
      resolve: ((val: Awaited<ReturnType<typeof origGetSnapshot>>) => void) | null;
    } = { resolve: null };
    let firstCall = true;
    vi.spyOn(adapter.db, 'getSnapshot').mockImplementation(async () => {
      const snap = await origGetSnapshot();
      if (firstCall) {
        firstCall = false;
        return new Promise((resolve) => {
          deferred.resolve = resolve;
        });
      }
      return snap;
    });

    render(
      <PaperThemeProvider>
        <PlatformAdapterProvider adapter={adapter}>
          <SettingsScreen />
        </PlatformAdapterProvider>
      </PaperThemeProvider>,
    );

    // 初始快照尚未返回时，用户立即点击深色与晴空主题
    fireEvent.click(screen.getByTestId('settings-color-dark'));
    fireEvent.click(screen.getByTestId('settings-theme-sky'));

    // 延迟的初始快照此时到达，不应覆盖用户的点击
    const staleSnap = await origGetSnapshot();
    if (staleSnap.settings) {
      staleSnap.settings.interface.colorModePref = 'light';
      staleSnap.settings.interface.themeAccent = 'emerald';
    }
    await act(async () => {
      deferred.resolve?.(staleSnap);
    });

    await waitFor(async () => {
      const snap = await origGetSnapshot();
      expect(snap.settings?.interface.colorModePref).toBe('dark');
      expect(snap.settings?.interface.themeAccent).toBe('sky');
    });

    // 切换到 DeepSeek 预设应联动更新 baseUrl 与默认 model
    fireEvent.click(screen.getByTestId('settings-preset-deepseek'));
    expect((screen.getByTestId('settings-ai-baseurl') as HTMLInputElement).value).toBe(
      'https://api.deepseek.com/v1',
    );
    expect((screen.getByTestId('settings-ai-model') as HTMLInputElement).value).toBe(
      'deepseek-chat',
    );

    // 再切换到 Qwen 预设（当前值为预设默认 model），仍应联动更新
    fireEvent.click(screen.getByTestId('settings-preset-dashscope-qwen'));
    expect((screen.getByTestId('settings-ai-model') as HTMLInputElement).value).toBe('qwen-plus');

    // 用户手填自定义模型后切换预设不应覆写自定义 model
    fireEvent.change(screen.getByTestId('settings-ai-model'), {
      target: { value: 'my-custom-model' },
    });
    fireEvent.click(screen.getByTestId('settings-preset-zhipu'));
    expect((screen.getByTestId('settings-ai-model') as HTMLInputElement).value).toBe(
      'my-custom-model',
    );
    expect((screen.getByTestId('settings-ai-baseurl') as HTMLInputElement).value).toBe(
      'https://open.bigmodel.cn/api/paas/v4',
    );
  });

  it('LanSyncScreen 支持 6 位配对码校验、QR 链接配对、清空编辑地址与真实相机扫码单次触发', async () => {
    const adapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });

    render(
      <PaperThemeProvider>
        <PlatformAdapterProvider adapter={adapter}>
          <LanSyncScreen />
        </PlatformAdapterProvider>
      </PaperThemeProvider>,
    );

    expect(screen.getByTestId('track-a-lan-sync-screen')).toBeTruthy();

    // 非法配对码报错
    fireEvent.change(screen.getByTestId('lan-sync-host-input'), {
      target: { value: 'http://192.168.1.100:39200' },
    });
    fireEvent.change(screen.getByTestId('lan-sync-code-input'), {
      target: { value: '123' },
    });
    fireEvent.click(screen.getByTestId('lan-sync-code-submit-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-feedback').textContent).toContain('6 位');
    });

    // 通过相机预览扫描二维码并触发单次配对
    const qrPayload = encodePairingQrPayload({
      hostUrl: 'http://192.168.1.100:39200',
      pairingCode: '654321',
      deviceId: 'desktop-test-1',
      deviceName: '青竹桌面测试机',
    });
    const qrSpy = vi.spyOn(adapter.sync, 'pairWithQrPayload');

    fireEvent.click(screen.getByTestId('lan-sync-camera-toggle-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-camera-preview')).toBeTruthy();
      expect(screen.getByTestId('mock-camera-view')).toBeTruthy();
    });

    expect(mockScannedCallback).toBeTruthy();
    await act(async () => {
      mockScannedCallback?.({ data: qrPayload });
      mockScannedCallback?.({ data: qrPayload });
    });

    await waitFor(() => {
      expect(qrSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('lan-sync-receipt')).toBeTruthy();
      expect(screen.getByTestId('lan-sync-now-btn')).toBeTruthy();
      expect(screen.queryByTestId('lan-sync-camera-preview')).toBeNull();
    });

    // 配对后清空桌面端地址并改写，不应被自动回填覆盖
    const hostInput = screen.getByTestId('lan-sync-host-input') as HTMLInputElement;
    fireEvent.change(hostInput, { target: { value: '' } });
    expect(hostInput.value).toBe('');
    fireEvent.change(hostInput, { target: { value: 'http://192.168.1.222:39200' } });
    expect(hostInput.value).toBe('http://192.168.1.222:39200');

    fireEvent.click(screen.getByTestId('lan-sync-now-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-feedback').textContent).toContain('同步已完成');
    });
    expect(hostInput.value).toBe('http://192.168.1.222:39200');
  });

  it('R2-U01/U02/U05: 空密钥不误删已存密钥、支持返回按钮与清空模型/备份地址、导入选择文件期间防并发', async () => {
    const adapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    const saveSpy = vi.spyOn(adapter.secrets, 'saveApiKey');
    const onBack = vi.fn();

    const { unmount } = render(
      <PaperThemeProvider>
        <PlatformAdapterProvider adapter={adapter}>
          <SettingsScreen onBack={onBack} />
        </PlatformAdapterProvider>
      </PaperThemeProvider>,
    );

    // 返回按钮生效
    fireEvent.click(screen.getByTestId('settings-back-btn'));
    expect(onBack).toHaveBeenCalledTimes(1);

    // 未配密钥时空保存给出提示且不调用 saveApiKey
    fireEvent.change(screen.getByTestId('settings-ai-apikey'), { target: { value: '   ' } });
    fireEvent.click(screen.getByTestId('settings-save-apikey-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('settings-ai-message').textContent).toContain('请先输入 API 密钥后再保存');
    });
    expect(saveSpy).not.toHaveBeenCalled();

    // 已配密钥时空保存不得静默删除已存密钥
    fireEvent.change(screen.getByTestId('settings-ai-apikey'), {
      target: { value: 'sk-keep-me-123456' },
    });
    fireEvent.click(screen.getByTestId('settings-save-apikey-btn'));
    await waitFor(() => {
      expect(screen.getByText(/sk-k\*\*\*\*3456/)).toBeTruthy();
    });
    saveSpy.mockClear();

    fireEvent.change(screen.getByTestId('settings-ai-apikey'), { target: { value: '  ' } });
    fireEvent.click(screen.getByTestId('settings-save-apikey-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('settings-ai-message').textContent).toContain('清除密钥');
    });
    expect(saveSpy).not.toHaveBeenCalled();
    expect((await adapter.secrets.getApiKeyStatus()).hasKey).toBe(true);

    // 清空自定义模型并保存应重置为默认（undefined）
    fireEvent.change(screen.getByTestId('settings-ai-model'), { target: { value: 'custom-x' } });
    fireEvent.click(screen.getByTestId('settings-save-ai-config-btn'));
    await waitFor(async () => {
      expect((await adapter.db.getSnapshot()).settings?.ai.model).toBe('custom-x');
    });
    fireEvent.change(screen.getByTestId('settings-ai-model'), { target: { value: '   ' } });
    fireEvent.click(screen.getByTestId('settings-save-ai-config-btn'));
    await waitFor(async () => {
      expect((await adapter.db.getSnapshot()).settings?.ai.model).toBeUndefined();
    });

    // 恢复文件地址支持一键清除；为空时并发点击恢复只呼起一次文件选择器
    fireEvent.change(screen.getByTestId('settings-backup-uri-input'), {
      target: { value: 'file:///tmp/demo.zip' },
    });
    fireEvent.click(screen.getByTestId('settings-clear-backup-uri-btn'));
    expect((screen.getByTestId('settings-backup-uri-input') as HTMLInputElement).value).toBe('');

    let resolvePicker: ((val: { canceled: boolean }) => void) | null = null;
    mockGetDocumentAsync.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolvePicker = resolve;
        }),
    );
    fireEvent.click(screen.getByTestId('settings-import-zip-btn'));
    fireEvent.click(screen.getByTestId('settings-import-zip-btn'));
    await waitFor(() => {
      expect(mockGetDocumentAsync).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      resolvePicker?.({ canceled: true });
    });
    await waitFor(() => {
      expect(screen.getByTestId('settings-backup-message').textContent).toContain('已取消选择备份文件');
    });
    unmount();

    // TrackASubScreen backup 与 ai-settings 渲染返回按钮
    render(
      <PaperThemeProvider>
        <PlatformAdapterProvider adapter={adapter}>
          <TrackASubScreen screen="backup" />
        </PlatformAdapterProvider>
      </PaperThemeProvider>,
    );
    expect(screen.getByTestId('track-a-sub-backup')).toBeTruthy();
    expect(screen.getByTestId('settings-back-btn')).toBeTruthy();
  });

  it('R2-U06 & R2-U11 #4: 扫码失败后解锁、无 CameraView 时保持关闭、同步中忽略扫码并格式化最近同步时间', async () => {
    const adapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });

    const { unmount } = render(
      <PaperThemeProvider>
        <PlatformAdapterProvider adapter={adapter}>
          <LanSyncScreen />
        </PlatformAdapterProvider>
      </PaperThemeProvider>,
    );

    // 1) 无 CameraView 时不应进入 cameraActive（「关闭相机」）
    mockHasCameraView = false;
    fireEvent.click(screen.getByTestId('lan-sync-camera-toggle-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-camera-toggle-btn').textContent).toContain('打开相机扫码');
    });

    // 2) 扫码失败后 scanLock 解锁，第二次扫码仍可触发
    mockHasCameraView = true;
    const qrSpy = vi
      .spyOn(adapter.sync, 'pairWithQrPayload')
      .mockResolvedValueOnce({
        ok: false,
        at: `${MOBILE_ANCHOR_DATE}T12:10:00.000+08:00`,
        pulledCount: 0,
        pushedCount: 0,
        notesSynced: 0,
        apiKeyImported: false,
        message: '配对码已过期',
      });

    fireEvent.click(screen.getByTestId('lan-sync-camera-toggle-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-camera-preview')).toBeTruthy();
    });
    const validQr = encodePairingQrPayload({
      hostUrl: 'http://192.168.1.100:39200',
      pairingCode: '654321',
      deviceId: 'desktop-test-2',
      deviceName: '青竹桌面测试机',
    });
    await act(async () => {
      mockScannedCallback?.({ data: validQr });
    });
    await waitFor(() => {
      expect(qrSpy).toHaveBeenCalledTimes(1);
      expect(screen.getByTestId('lan-sync-feedback').textContent).toContain('配对码已过期');
    });

    fireEvent.click(screen.getByTestId('lan-sync-camera-toggle-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-camera-preview')).toBeTruthy();
    });
    await act(async () => {
      mockScannedCallback?.({ data: validQr });
    });
    await waitFor(() => {
      expect(qrSpy).toHaveBeenCalledTimes(2);
      const lastSyncedText = screen.getByTestId('lan-sync-last-synced').textContent ?? '';
      expect(lastSyncedText).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
      expect(lastSyncedText).not.toContain('T');
    });

    // 3) 手动同步进行中关闭相机并忽略扫码
    let resolveSync: ((val: Awaited<ReturnType<typeof adapter.sync.syncNow>>) => void) | null = null;
    vi.spyOn(adapter.sync, 'syncNow').mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveSync = resolve;
        }),
    );
    fireEvent.click(screen.getByTestId('lan-sync-camera-toggle-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-camera-preview')).toBeTruthy();
    });
    const staleScanned = mockScannedCallback;
    fireEvent.click(screen.getByTestId('lan-sync-now-btn'));
    await waitFor(() => {
      expect(screen.queryByTestId('lan-sync-camera-preview')).toBeNull();
    });
    await act(async () => {
      staleScanned?.({ data: validQr });
    });
    expect(qrSpy).toHaveBeenCalledTimes(2);
    await act(async () => {
      resolveSync?.({
        ok: true,
        at: `${MOBILE_ANCHOR_DATE}T12:25:00.000+08:00`,
        pulledCount: 0,
        pushedCount: 0,
        notesSynced: 0,
        apiKeyImported: false,
        message: '同步已完成',
      });
    });
    unmount();
  });
});

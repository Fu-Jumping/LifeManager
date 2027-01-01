import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  MOBILE_ANCHOR_DATE,
  PlatformAdapterProvider,
} from '@/contracts/MobilePlatformAdapter';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import { encodePairingQrPayload } from '@/sync/lanSyncProtocol';
import { PaperThemeProvider } from '@/theme';
import { LanSyncScreen } from '../settings/LanSyncScreen';
import { SettingsScreen } from '../settings/SettingsScreen';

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
    });

    fireEvent.click(screen.getByTestId('settings-import-zip-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('settings-backup-message').textContent).toContain('离线恢复');
    });
  });

  it('LanSyncScreen 支持 6 位配对码校验、QR 链接配对与立即同步回执', async () => {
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

    // 通过 QR 链接完成配对并展示回执
    const qrPayload = encodePairingQrPayload({
      hostUrl: 'http://192.168.1.100:39200',
      pairingCode: '654321',
      deviceId: 'desktop-test-1',
      deviceName: '青竹桌面测试机',
    });
    fireEvent.change(screen.getByTestId('lan-sync-qr-input'), {
      target: { value: qrPayload },
    });
    fireEvent.click(screen.getByTestId('lan-sync-qr-submit-btn'));

    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-receipt')).toBeTruthy();
      expect(screen.getByTestId('lan-sync-now-btn')).toBeTruthy();
    });

    fireEvent.click(screen.getByTestId('lan-sync-now-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('lan-sync-feedback').textContent).toContain('同步已完成');
    });
  });
});

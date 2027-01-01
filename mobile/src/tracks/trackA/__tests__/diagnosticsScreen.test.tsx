import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  MOBILE_ANCHOR_DATE,
  PlatformAdapterProvider,
  type MobilePlatformAdapter,
} from '@/contracts/MobilePlatformAdapter';
import { createMockPlatformAdapter } from '@/contracts/MockPlatformAdapter';
import { PaperThemeProvider } from '@/theme';
import { AboutAndDiagnosticsScreen, TrackASubScreen } from '@/tracks/trackA';

function renderWithProviders(adapter: MobilePlatformAdapter, node: React.ReactElement) {
  return render(
    <PaperThemeProvider>
      <PlatformAdapterProvider adapter={adapter}>{node}</PlatformAdapterProvider>
    </PaperThemeProvider>,
  );
}

describe('AboutAndDiagnosticsScreen 运行诊断与脱敏导出', () => {
  it('准确显示实时实体计数、配对状态，且绝不泄露任何 API 密钥明文', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    const rawSecret = 'sk-super-secret-never-render-12345678';
    await adapter.secrets.saveApiKey(rawSecret);
    await adapter.sync.pairWithCode('http://192.168.1.24:39200', '246810');
    const snap = await adapter.db.getSnapshot();

    renderWithProviders(adapter, <AboutAndDiagnosticsScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('track-a-diagnostics-screen')).toBeTruthy();
      expect(screen.getByTestId('diagnostics-apikey-status').textContent).toContain('已配置');
      expect(screen.getByTestId('diagnostics-peer-status').textContent).toContain(
        '青竹桌面端（演示）',
      );
    });

    const expectedTaskCount = snap.tasks.filter((t) => !t.deletedAt).length;
    const expectedHabitCount = snap.habits.filter((h) => !h.deletedAt).length;
    const expectedFocusCount = snap.focusLogs.filter((f) => !f.deletedAt).length;
    const expectedJournalCount = Object.values(snap.journals).filter((j) =>
      j.lifeLog.trim().length > 0,
    ).length;

    expect(within(screen.getByTestId('diagnostics-count-tasks')).getByText(String(expectedTaskCount))).toBeTruthy();
    expect(within(screen.getByTestId('diagnostics-count-habits')).getByText(String(expectedHabitCount))).toBeTruthy();
    expect(within(screen.getByTestId('diagnostics-count-focusLogs')).getByText(String(expectedFocusCount))).toBeTruthy();
    expect(within(screen.getByTestId('diagnostics-count-journals')).getByText(String(expectedJournalCount))).toBeTruthy();

    expect(screen.getByText(/青竹 1\.0\.0/)).toBeTruthy();
    expect(screen.getByText(/cn\.qingzhuapp\.mobile/)).toBeTruthy();
    expect(screen.getByText(/v2/)).toBeTruthy();
    expect(document.body.textContent ?? '').not.toContain(rawSecret);
    expect(document.body.textContent ?? '').not.toContain('sk-super');

    fireEvent.click(screen.getByTestId('diagnostics-copy-btn'));
    await waitFor(() => {
      expect(screen.getByTestId('diagnostics-copy-feedback')).toBeTruthy();
      expect(screen.getByTestId('diagnostics-summary-preview')).toBeTruthy();
    });

    const previewText = screen.getByTestId('diagnostics-summary-preview').textContent ?? '';
    const parsed = JSON.parse(previewText) as {
      apiKeyConfigured: boolean;
      schemaVersion: number;
      packageId: string;
      counts: Record<string, number>;
    };
    expect(parsed.apiKeyConfigured).toBe(true);
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.packageId).toBe('cn.qingzhuapp.mobile');
    expect(parsed.counts.tasks).toBe(expectedTaskCount);
    expect(previewText).not.toContain(rawSecret);
  });

  it('通过 TrackASubScreen 挂载 diagnostics 与 about 路由并保留 slot testID', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);

    const { unmount } = renderWithProviders(adapter, <TrackASubScreen screen="diagnostics" />);
    await waitFor(() => {
      expect(screen.getByTestId('track-a-sub-diagnostics')).toBeTruthy();
      expect(screen.getByTestId('track-a-diagnostics-screen')).toBeTruthy();
      expect(screen.getByText('运行诊断')).toBeTruthy();
    });
    unmount();

    renderWithProviders(adapter, <TrackASubScreen screen="about" />);
    await waitFor(() => {
      expect(screen.getByTestId('track-a-sub-about')).toBeTruthy();
      expect(screen.getByTestId('track-a-diagnostics-screen')).toBeTruthy();
      expect(screen.getByText('关于青竹')).toBeTruthy();
    });
  });
});

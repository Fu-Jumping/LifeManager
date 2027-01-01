import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  MOBILE_ANCHOR_DATE,
  PlatformAdapterProvider,
  type MobilePlatformAdapter,
} from '@/contracts/MobilePlatformAdapter';
import { createMockPlatformAdapter } from '@/contracts/MockPlatformAdapter';
import { PaperThemeProvider } from '@/theme';
import { AboutAndDiagnosticsScreen, TrackASubScreen } from '@/tracks/trackA';
import { emitSecretChange } from '../secretStatusBus';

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

    // 新增一条任务后，诊断计数实时刷新
    await act(async () => {
      await adapter.db.upsertEntity('tasks', {
        id: 'diag-live-task-1',
        title: '验证实时刷新',
        status: 'todo',
        scene: 'study',
        quadrant: 'q1',
        planDate: MOBILE_ANCHOR_DATE,
        dateMode: 'single',
        isDailyPlan: true,
        estimatedTime: 30,
        timeSpent: 0,
        createdAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
        updatedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
        deletedAt: null,
      });
    });

    await waitFor(() => {
      expect(
        within(screen.getByTestId('diagnostics-count-tasks')).getByText(String(expectedTaskCount + 1)),
      ).toBeTruthy();
    });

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
    expect(parsed.counts.tasks).toBe(expectedTaskCount + 1);
    expect(previewText).not.toContain(rawSecret);
  });

  it('variant=about 展示本地优先隐私承诺与跳转诊断入口，且不堆叠诊断计数', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    const onOpenDiagnostics = vi.fn();

    renderWithProviders(
      adapter,
      <AboutAndDiagnosticsScreen variant="about" onOpenDiagnostics={onOpenDiagnostics} />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('track-a-diagnostics-screen')).toBeTruthy();
      expect(screen.getByText('关于青竹')).toBeTruthy();
      expect(screen.getByTestId('about-privacy-card')).toBeTruthy();
      expect(screen.getByText('本地优先隐私承诺')).toBeTruthy();
      expect(screen.queryByTestId('diagnostics-counts-card')).toBeNull();
    });

    fireEvent.click(screen.getByTestId('about-open-diagnostics-btn'));
    expect(onOpenDiagnostics).toHaveBeenCalledTimes(1);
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

  it('R2-U11 #3/#4/#5: 密钥变更实时刷新诊断状态、最近同步时间格式化为可读文本', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);
    await adapter.sync.pairWithCode('http://192.168.1.24:39200', '246810');

    renderWithProviders(adapter, <AboutAndDiagnosticsScreen />);

    await waitFor(() => {
      expect(screen.getByTestId('diagnostics-apikey-status').textContent).toContain('未配置');
      const lastSynced = screen.getByTestId('diagnostics-last-synced').textContent ?? '';
      expect(lastSynced).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
      expect(lastSynced).not.toContain('T');
    });

    await act(async () => {
      await adapter.secrets.saveApiKey('sk-live-secret-status-9999');
      emitSecretChange();
    });

    await waitFor(() => {
      expect(screen.getByTestId('diagnostics-apikey-status').textContent).toContain('已配置');
    });
  });
});

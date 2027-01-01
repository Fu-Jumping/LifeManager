import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  buildPaperIconSvgXml,
  PaperButton,
  PaperIcon,
} from '@/components/paper';
import {
  MOBILE_ANCHOR_DATE,
  PlatformAdapterProvider,
} from '@/contracts/MobilePlatformAdapter';
import { createMockPlatformAdapter } from '@/contracts/MockPlatformAdapter';
import { FIGMA_ICON_REGISTRY } from '@/shared/desktopCore';
import {
  PAPER_THEME_LABELS,
  PaperThemeProvider,
  resolvePaperThemeTokens,
} from '@/theme';
import { TrackAAIAssistantScreen, TrackASettingsScreen } from '@/tracks/trackA';
import { TrackBHomeScreen, TrackBRecordHubScreen, TrackBFocusScreen } from '@/tracks/trackB';

describe('纸面视觉基线、149 枚图标与双轨挂载壳渲染', () => {
  it('浅色与深色纸面令牌 1:1 对齐桌面端基线并覆盖全部 6 套主题强调色', () => {
    const lightEmerald = resolvePaperThemeTokens('light', 'emerald');
    expect(lightEmerald.bg).toBe('#FBF9F6');
    expect(lightEmerald.surface).toBe('#FFFFFF');
    expect(lightEmerald.text).toBe('#1B1C1A');
    expect(lightEmerald.accent).toBe('#247D4A');
    expect(lightEmerald.radiusMd).toBe(12);

    const darkEmerald = resolvePaperThemeTokens('dark', 'emerald');
    expect(darkEmerald.bg).toBe('#161513');
    expect(darkEmerald.surface).toBe('#1E1C1A');
    expect(darkEmerald.text).toBe('#ECEAE6');
    expect(darkEmerald.accent).toBe('#287E4B');

    const themes = Object.keys(PAPER_THEME_LABELS) as Array<keyof typeof PAPER_THEME_LABELS>;
    expect(themes).toEqual(['emerald', 'sunrise', 'sunset', 'mist', 'sky', 'soil']);
    for (const theme of themes) {
      expect(resolvePaperThemeTokens('light', theme).accent).toBeTruthy();
      expect(resolvePaperThemeTokens('dark', theme).accentStrong).toBeTruthy();
    }
  });

  it('149 枚矢量图标全部可构建有效 SVG 且无未替换 currentColor', () => {
    const names = Object.keys(FIGMA_ICON_REGISTRY) as Array<keyof typeof FIGMA_ICON_REGISTRY>;
    expect(names.length).toBe(149);
    for (const name of names) {
      const xml = buildPaperIconSvgXml(name, '#247D4A');
      expect(xml).toContain('<svg');
      expect(xml).toContain('viewBox=');
      expect(xml).not.toContain('currentColor');
    }
  });

  it('双轨初始入口屏幕可依托 MockPlatformAdapter 零等待渲染并响应交互', async () => {
    const adapter = createMockPlatformAdapter(MOBILE_ANCHOR_DATE);

    render(
      <PaperThemeProvider>
        <PlatformAdapterProvider adapter={adapter}>
          <TrackBHomeScreen />
          <TrackAAIAssistantScreen />
          <TrackBRecordHubScreen />
          <TrackBFocusScreen />
          <TrackASettingsScreen />
          <PaperButton label="验证按钮" icon="check" onPress={() => {}} />
          <PaperIcon name="home" size={20} />
        </PlatformAdapterProvider>
      </PaperThemeProvider>,
    );

    await waitFor(() => {
      expect(screen.getByText(/今日专注：1h 35min/)).toBeTruthy();
      expect(screen.getByText(/今日完成率：1\/4/)).toBeTruthy();
    });

    expect(screen.getByTestId('track-b-home-screen')).toBeTruthy();
    expect(screen.getByTestId('track-a-ai-screen')).toBeTruthy();
    expect(screen.getByTestId('track-b-records-screen')).toBeTruthy();
    expect(screen.getByTestId('track-b-focus-screen')).toBeTruthy();
    expect(screen.getByTestId('track-a-settings-screen')).toBeTruthy();

    fireEvent.click(screen.getByTestId('ai-demo-turn-btn'));
    await waitFor(() => {
      expect(screen.getByText(/免密钥演示沙盒/)).toBeTruthy();
    });
  });
});

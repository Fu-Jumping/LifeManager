import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';

vi.mock('../services/syncManager', () => ({
  syncManager: {
    getShellState: vi.fn(async () => ({
      deviceId: 'settings-paper-device',
      syncEnabled: false,
      pendingOutboxCount: 0,
      lastPullAt: null,
      lastPushAt: null,
      lastSuccessfulSyncAt: null,
      deviceRegisteredAt: null,
      serverConfigured: false,
      authPhase: 'empty',
      devicePhase: 'anonymous',
      canSync: false,
    })),
    setSyncEnabled: vi.fn(),
    syncNow: vi.fn(),
  },
}));

const SETTINGS_SOURCE = 'src/components/UserOptionsModalContent.tsx';
const PAPER_CSS_SOURCE = 'src/components/settings/settings-paper.css';
const DISPLAY_TAB_SOURCE = 'src/components/settings/UserOptionsDisplayTab.tsx';

describe('UserOptionsModal 纸面迁移合同', () => {
  it('外壳显式使用 PaperModal / PaperButton 并接入局部纸面样式', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const source = readFileSync(SETTINGS_SOURCE, 'utf8');
    const css = readFileSync(PAPER_CSS_SOURCE, 'utf8');
    const displayTab = readFileSync(DISPLAY_TAB_SOURCE, 'utf8');

    expect(source).toContain("from './paper'");
    expect(source).toContain('<PaperModal');
    expect(source).not.toMatch(/<GreenhouseModal\b/);
    expect(source).toContain("import './settings/settings-paper.css'");
    expect(source).toContain('bodyClassName="user-options-greenhouse settings-paper"');
    expect(source).toContain('<PaperButton');
    expect(source).toContain('settings-paper-floating');
    expect(source).toContain('settings-paper-confirm-root');

    expect(css).toContain('--lm-paper-accent');
    expect(css).toContain('--lm-paper-radius-md');
    expect(css).not.toMatch(/backdrop-filter:\s*blur/);
    expect(css).not.toContain('figma-greenhouse');

    ['emerald', 'sunrise', 'sunset', 'mist', 'sky'].forEach((theme) => {
      expect(displayTab).toContain(`value="${theme}"`);
    });
  });

  it('保留七个分区、滚动容器与固定底部按钮', async () => {
    const UserOptionsModal = (await import('./UserOptionsModal')).default;
    vi.useRealTimers();
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} />
      </AntdApp>,
    );

    const shell = await screen.findByTestId('user-options-greenhouse-shell');
    expect(shell).toHaveClass('greenhouse-modal__shell');
    expect(screen.getByTestId('user-options-continuous-scroll')).toBeInTheDocument();

    ['基础设置', '显示设置', '时间设置', '专注设置', 'AI 助手', '数据设置', '关于与版本'].forEach((name) => {
      expect(screen.getByRole('tab', { name: new RegExp(name) })).toBeInTheDocument();
    });

    expect(screen.getByRole('button', {
      name: (accessibleName) => accessibleName.replace(/\s/g, '') === '关闭',
    })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存设置' })).toBeInTheDocument();
  }, 60_000);
});

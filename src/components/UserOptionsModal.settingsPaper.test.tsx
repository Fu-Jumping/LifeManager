import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import * as settingsCommands from '../commands/settings';
import { normalizeSettings } from '../shared/settings';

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
  it('外壳显式使用 PaperModal / DSButton 并接入局部纸面样式', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const source = readFileSync(SETTINGS_SOURCE, 'utf8');
    const css = readFileSync(PAPER_CSS_SOURCE, 'utf8');
    const displayTab = readFileSync(DISPLAY_TAB_SOURCE, 'utf8');

    expect(source).toContain("from './paper'");
    expect(source).toContain('<PaperModal');
    expect(source).not.toMatch(/<GreenhouseModal\b/);
    expect(source).toContain("import './settings/settings-paper.css'");
    expect(source).toContain('bodyClassName="user-options-paper settings-paper"');
    expect(source).toContain("from './design-system'");
    expect(source).toContain('settings-paper-floating');
    expect(source).toContain('settings-paper-confirm-root');
    expect(source).toContain('<DSButton');
    expect(source).not.toContain('<PaperButton');

    expect(css).toContain('--lm-paper-accent');
    expect(css).toContain('--lm-paper-radius-md');
    expect(css).not.toMatch(/backdrop-filter:\s*blur/);
    expect(css).not.toContain('figma-greenhouse');

    ['light', 'dark', 'schedule', 'system'].forEach((mode) => {
      expect(displayTab).toContain(`id: '${mode}'`);
    });
    ['mist', 'sunrise', 'sky', 'emerald', 'sunset', 'soil'].forEach((theme) => {
      expect(displayTab).toContain(`id: '${theme}'`);
    });
    expect(displayTab).toContain('随一天时间流转');
    expect(css).toContain('user-options-paper__mode-grid');
    expect(css).toContain('user-options-paper__theme-grid');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('保留七个分区、滚动容器与固定底部按钮', async () => {
    const UserOptionsModal = (await import('./UserOptionsModal')).default;
    vi.useRealTimers();
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} />
      </AntdApp>,
    );

    const shell = await screen.findByTestId('user-options-paper-shell');
    expect(shell).toHaveClass('paper-modal__shell');
    expect(screen.getByTestId('user-options-continuous-scroll')).toBeInTheDocument();

    ['基础设置', '显示设置', '时间设置', '专注设置', 'AI 助手', '数据设置', '关于与版本'].forEach((name) => {
      expect(screen.getByRole('tab', { name: new RegExp(name) })).toBeInTheDocument();
    });

    expect(screen.getByRole('button', {
      name: (accessibleName) => accessibleName.replace(/\s/g, '') === '关闭',
    })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '保存设置' })).toBeInTheDocument();
  }, 60_000);

  it('支持在显示设置中联调切换 4 档外观模式、6 套主题色（含沃土）与随时间流转开关', async () => {
    const UserOptionsModal = (await import('./UserOptionsModal')).default;
    vi.useRealTimers();
    const saveSpy = vi
      .spyOn(settingsCommands, 'saveSettings')
      .mockImplementation(async (nextSettings) => normalizeSettings(nextSettings));

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="display" />
      </AntdApp>,
    );

    const saveButton = await screen.findByRole('button', { name: '保存设置' });
    await waitFor(() => {
      expect(saveButton).not.toBeDisabled();
    }, { timeout: 30_000 });

    const timeAutoSwitch = await screen.findByTestId(
      'theme-time-auto-switch',
      undefined,
      { timeout: 30_000 },
    );
    const displaySection = timeAutoSwitch.closest('[data-user-options-section="display"]') as HTMLElement;
    expect(displaySection).not.toBeNull();

    const darkModeCard = within(displaySection).getByRole('button', { name: /深色暖炭/ });
    const soilThemeCard = within(displaySection).getByRole('button', { name: /沃土/ });

    fireEvent.click(darkModeCard);
    expect(darkModeCard).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(soilThemeCard);
    expect(soilThemeCard).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(timeAutoSwitch);
    expect(timeAutoSwitch).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(saveButton);

    await waitFor(() => {
      expect(saveSpy).toHaveBeenCalledWith(
        expect.objectContaining({
          interface: expect.objectContaining({
            colorModePref: 'dark',
            themeAccent: 'soil',
            themeTimeAuto: true,
          }),
        }),
      );
    });
  }, 60_000);
});

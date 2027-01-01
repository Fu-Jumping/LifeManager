import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import * as settingsCommands from '../commands/settings';
import { mergeSettingsWithBase, normalizeSettings } from '../shared/settings';

const SETTINGS_SOURCE = 'src/components/UserOptionsModalContent.tsx';
const PAPER_CSS_SOURCE = 'src/components/settings/settings-paper.css';
const CONTROLS_SOURCE = 'src/components/settings/SettingsControls.tsx';
const DISPLAY_TAB_SOURCE = 'src/components/settings/UserOptionsDisplayTab.tsx';

describe('UserOptionsModal 纸面迁移合同', () => {
  it('外壳显式使用 PaperModal（无顶栏定高模式）、DSButton 与纯净纸面样式', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const source = readFileSync(SETTINGS_SOURCE, 'utf8');
    const css = readFileSync(PAPER_CSS_SOURCE, 'utf8');
    const controls = readFileSync(CONTROLS_SOURCE, 'utf8');
    const displayTab = readFileSync(DISPLAY_TAB_SOURCE, 'utf8');

    expect(source).toContain("from './paper'");
    expect(source).toContain('<PaperModal');
    expect(source).toContain('hideHeader');
    expect(source).toContain('shellHeight="fixed"');
    expect(source).not.toMatch(/<GreenhouseModal\b/);
    expect(source).toContain("import './settings/settings-paper.css'");
    expect(source).toContain('bodyClassName="user-options-paper settings-paper"');
    expect(source).toContain("from './design-system'");
    expect(source).toContain('settings-paper-confirm-root');
    expect(source).toContain('<DSButton');
    expect(source).not.toContain('<PaperButton');

    expect(css).toContain('--lm-paper-accent');
    expect(css).toContain('--lm-paper-radius-md');
    expect(css).not.toMatch(/backdrop-filter:\s*blur/);
    expect(css).not.toContain('figma-greenhouse');
    expect(css).toContain('.daylight-rail');
    expect(css).toContain('.mode-grid');
    expect(css).toContain('ai-provider-logo--mono');
    expect(css).not.toMatch(/border-left:\s*[2-9]px/);

    ['light', 'dark', 'schedule', 'system'].forEach((mode) => {
      expect(displayTab).toContain(`id: '${mode}'`);
    });
    ['mist', 'sunrise', 'sky', 'emerald', 'sunset', 'soil'].forEach((theme) => {
      expect(controls).toContain(`id: '${theme}'`);
    });
    expect(displayTab).toContain('随一天时间流转');
    expect(displayTab).not.toContain('@hello-pangea/dnd');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('保留七个新分区名称、搜索框、滚动容器与纯文字自动保存状态（无底部保存栏）', async () => {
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
    expect(screen.getByLabelText('搜索设置项')).toBeInTheDocument();
    expect(screen.getByTestId('settings-save-status')).toHaveTextContent('已自动保存');

    ['通用', '外观', '时间与日程', '专注与提醒', 'AI 助手', '数据与备份', '关于'].forEach((name) => {
      expect(screen.getByRole('tab', { name: new RegExp(name) })).toBeInTheDocument();
    });

    expect(screen.getByRole('button', { name: '关闭弹窗' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '保存设置' })).not.toBeInTheDocument();
    expect(document.querySelector('.paper-modal__footer')).toBeNull();
  }, 60_000);

  it('支持在外观中即时切换 4 档外观模式、6 色一日天色滑轨（含沃土）与随时间流转开关', async () => {
    const UserOptionsModal = (await import('./UserOptionsModal')).default;
    vi.useRealTimers();
    const saveSpy = vi
      .spyOn(settingsCommands, 'saveSettings')
      .mockImplementation(async (nextSettings) => normalizeSettings(nextSettings));

    const dbModule = await import('../services/db');
    let persistedSettings = normalizeSettings(undefined).settings;
    vi.spyOn(dbModule, 'getDB').mockImplementation(async () => ({
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      settings: persistedSettings,
    }));
    saveSpy.mockImplementation(async (patch) => {
      const merged = mergeSettingsWithBase(persistedSettings, patch);
      const res = normalizeSettings(merged);
      persistedSettings = res.settings;
      return res;
    });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="display" />
      </AntdApp>,
    );

    const timeAutoSwitch = await screen.findByTestId(
      'theme-time-auto-switch',
      undefined,
      { timeout: 30_000 },
    );
    const displaySection = timeAutoSwitch.closest('[data-user-options-section="display"]') as HTMLElement;
    expect(displaySection).not.toBeNull();

    const darkModeCard = within(displaySection).getByRole('button', { name: /深色暖炭/ });
    const soilRadio = within(displaySection).getByRole('radio', { name: /沃土/ });

    fireEvent.click(darkModeCard);
    expect(darkModeCard).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(soilRadio);
    expect(soilRadio).toBeChecked();

    fireEvent.click(timeAutoSwitch);
    expect(timeAutoSwitch).toHaveAttribute('aria-checked', 'true');

    await waitFor(() => {
      expect(persistedSettings.interface).toMatchObject({
        colorModePref: 'dark',
        themeAccent: 'soil',
        themeTimeAuto: true,
      });
      expect(persistedSettings.general.theme).toBe('soil');
    });
  }, 60_000);

  it('T13-07 & T13-10: 禁用态危险按钮具备灰态样式，设置搜索覆盖分区标题与常用词并排除 .settings-nav 悬浮滚动条', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const css = readFileSync(PAPER_CSS_SOURCE, 'utf8');
    const { computeSettingsSearchState } = await import('./settings/settingsSearch');
    const { IGNORED_SCROLLBAR_SELECTOR } = await import('../utils/overlayScrollbarEngine');

    expect(css).toMatch(/\.settings-paper-confirm-root\s+\.ant-modal-confirm-btns\s+\.ant-btn-dangerous:disabled[\s\S]*cursor:\s*not-allowed\s*!important/);
    expect(css).toMatch(/\.settings-paper-confirm-root\s+\.ant-modal-confirm-btns\s+\.ant-btn-dangerous:disabled[\s\S]*opacity:\s*0\.48\s*!important/);
    expect(css).toContain('.field-hint--danger');
    expect(css).toContain('.plain-status--success');
    expect(css).toContain('.plain-status--muted');
    expect(css).toMatch(/\.code-preview-actions\s*\{[^}]*gap:\s*8px;[^}]*flex-wrap:\s*wrap;/);
    expect(css).toMatch(/\.set-disclosure__summary:hover\s*\{/);
    expect(css).toMatch(/\.focus-lock-rule-item__sub\s*\{[^}]*overflow-wrap:\s*anywhere;/);
    expect(css).toMatch(/@container settings-shell \(inline-size < 780px\)[\s\S]*html\[data-color-mode='dark'\] \.settings-nav__item\.is-active/);
    expect(css).toMatch(/\.settings-paper-confirm-root \.ant-modal-confirm-btns \.ant-btn-dangerous:not\(:disabled\):not\(\.ant-btn-disabled\):hover/);
    expect(IGNORED_SCROLLBAR_SELECTOR).toContain('.settings-nav');

    for (const query of [
      '通用', '外观', '时间与日程', '专注与提醒', 'AI 助手', '数据与备份', '关于',
      '短休息', '深度求索', '200%', '50%', '110%', '拉取列表', '24小时制', '逗号', '/',
      '模型接入', '连接测试', '对话体验', '逐字显示', '检查更新', '提前解锁', '解锁记录', '历史对话',
    ]) {
      const result = computeSettingsSearchState(query);
      expect(result.totalMatches, `搜索词 "${query}" 应命中设置项`).toBeGreaterThan(0);
    }
  });

  it('T13-13: 头像上传与备份文件选择触发器不存在按钮嵌套，且点击按钮可通过隐藏文件输入触发回调', async () => {
    const UserOptionsModal = (await import('./UserOptionsModal')).default;
    const prevElectronApi = window.electronAPI;
    (window as unknown as { electronAPI?: unknown }).electronAPI = undefined;

    try {
      render(
        <AntdApp>
          <UserOptionsModal visible onClose={() => {}} initialTab="profile" />
        </AntdApp>,
      );

      const avatarBtn = await screen.findByRole('button', { name: '更换头像' }, { timeout: 30_000 });
      expect(avatarBtn.closest('[role="button"], button')).toBe(avatarBtn);
      expect(avatarBtn.closest('.ant-upload')).toBeNull();
      const avatarInput = avatarBtn.parentElement?.querySelector('input[type="file"][accept="image/*"]') as HTMLInputElement | null;
      expect(avatarInput).not.toBeNull();

      const importBtn = await screen.findByRole('button', { name: '选择文件' }, { timeout: 30_000 });
      expect(importBtn.closest('[role="button"], button')).toBe(importBtn);
      expect(importBtn.closest('.ant-upload')).toBeNull();
      const importInput = importBtn.parentElement?.querySelector('input[type="file"][accept=".json"]') as HTMLInputElement | null;
      expect(importInput).not.toBeNull();

      const avatarClickSpy = vi.spyOn(avatarInput!, 'click').mockImplementation(() => undefined);
      fireEvent.click(avatarBtn);
      expect(avatarClickSpy).toHaveBeenCalledTimes(1);

      const importClickSpy = vi.spyOn(importInput!, 'click').mockImplementation(() => undefined);
      fireEvent.click(importBtn);
      expect(importClickSpy).toHaveBeenCalledTimes(1);

      const badImportFile = new File(['{invalid json'], 'broken.json', { type: 'application/json' });
      fireEvent.change(importInput!, { target: { files: [badImportFile] } });
      expect(await screen.findByText('无法读取这份备份文件，请确认文件完整有效')).toBeInTheDocument();
    } finally {
      window.electronAPI = prevElectronApi;
    }
  }, 60_000);
});

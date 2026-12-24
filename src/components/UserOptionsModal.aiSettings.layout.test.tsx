import { fireEvent, screen, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SLOW_AI_SETTINGS_TEST_TIMEOUT_MS,
  resetUserOptionsAiSettingsMocks,
} from '../test/userOptionsAiSettingsMocks';
import {
  renderAiSettingsModal,
  renderUserOptionsModal,
} from '../test/userOptionsAiSettingsHarness';

vi.mock('../commands/settings', async () => {
  const { createSettingsCommandsMock } = await import('../test/userOptionsAiSettingsMocks');
  return createSettingsCommandsMock();
});

vi.mock('../services/db', async () => {
  const { createDbModuleMock } = await import('../test/userOptionsAiSettingsMocks');
  return createDbModuleMock();
});

vi.mock('./settings/UserOptionsDisplayTab', () => ({ default: () => null }));
vi.mock('./settings/UserOptionsFocusTab', () => ({ default: () => null }));
vi.mock('./settings/UserOptionsDataTab', () => ({ default: () => null }));
vi.mock('./settings/UserOptionsAboutTab', () => ({ default: () => null }));

vi.setConfig({ testTimeout: SLOW_AI_SETTINGS_TEST_TIMEOUT_MS });

describe('UserOptionsModal AI settings - 现代无顶栏外壳与卡片外标题布局', () => {
  beforeEach(() => {
    resetUserOptionsAiSettingsMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses frameless fixed-height PaperModal shell without header or footer bars', async () => {
    await renderAiSettingsModal();

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleName('用户选项');
    const modal = dialog.closest('.ant-modal') ?? document.querySelector('.ant-modal');
    const body = modal?.querySelector('.ant-modal-body') ?? document.querySelector('.ant-modal-body');
    const shell = screen.getByTestId('user-options-paper-shell');

    expect(modal).toHaveClass('paper-modal');
    expect(modal).toHaveClass('paper-modal--frameless');
    expect(shell).toHaveClass('paper-modal__shell--fixed-height');
    expect(document.querySelector('.paper-modal__header')).toBeNull();
    expect(document.querySelector('.paper-modal__footer')).toBeNull();
    expect(body).toHaveStyle({ padding: '0px' });
  });

  it('places sub-group headings outside cards and keeps sidebar outside scroll area', async () => {
    renderUserOptionsModal('profile');

    const shell = await screen.findByTestId('user-options-paper-shell');
    const sectionNav = shell.querySelector('.settings-nav');
    const scrollArea = shell.querySelector('.settings-scroll');
    const profileSection = shell.querySelector('[data-user-options-section="profile"]');
    const groups = Array.from(profileSection?.querySelectorAll('.set-group') ?? []);

    expect(sectionNav).toBeInTheDocument();
    expect(scrollArea).toHaveAttribute('data-testid', 'user-options-continuous-scroll');
    expect(scrollArea?.contains(sectionNav as Node)).toBe(false);
    expect(groups).toHaveLength(3);
    groups.forEach((group) => {
      const heading = group.querySelector('.set-group__title');
      const card = group.querySelector('.set-card');
      expect(heading).not.toBeNull();
      expect(card).not.toBeNull();
      expect(card?.contains(heading as Node)).toBe(false);
    });
    expect(screen.getByText('个人资料')).toBeInTheDocument();
    expect(screen.getByText('首页问候语')).toBeInTheDocument();
    expect(screen.getByText('应用行为与声音')).toBeInTheDocument();
  });

  it('keeps side navigation clickable and supports vertical keyboard navigation', async () => {
    renderUserOptionsModal('profile');

    const shell = await screen.findByTestId('user-options-paper-shell');
    const tablist = within(shell).getByRole('tablist', { name: '用户选项分区' });
    const aiTab = within(shell).getByRole('tab', { name: /AI 助手/ });
    const generalTab = within(shell).getByRole('tab', { name: /通用/ });
    const scrollArea = screen.getByTestId('user-options-continuous-scroll');

    expect(tablist).toHaveAttribute('aria-orientation', 'vertical');
    fireEvent.click(aiTab);
    expect(aiTab).toHaveAttribute('aria-selected', 'true');
    expect(scrollArea.querySelector('[data-user-options-section="ai"]')).toBeInTheDocument();

    fireEvent.keyDown(tablist, { key: 'Home' });
    expect(generalTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tablist, { key: 'ArrowDown' });
    expect(within(shell).getByRole('tab', { name: /外观/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('groups AI settings into four clean external-headed sub-groups', async () => {
    await renderAiSettingsModal();

    const shell = screen.getByTestId('user-options-paper-shell');
    const aiSection = shell.querySelector('[data-user-options-section="ai"]');
    const groups = Array.from(aiSection?.querySelectorAll('.set-group') ?? []);

    expect(groups).toHaveLength(4);
    expect(within(aiSection as HTMLElement).getByText('模型接入')).toBeInTheDocument();
    expect(within(aiSection as HTMLElement).getByText('对话体验与权限')).toBeInTheDocument();
    expect(within(aiSection as HTMLElement).getByText('联网搜索')).toBeInTheDocument();
    expect(within(aiSection as HTMLElement).getByText('外部桌面 AI 协同')).toBeInTheDocument();
    expect(screen.getByTestId('ai-settings-validate-connection')).toBeInTheDocument();
  });
});

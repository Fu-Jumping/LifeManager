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

describe('UserOptionsModal AI settings - 弹窗外壳与滚动分区布局', () => {
  beforeEach(() => {
    resetUserOptionsAiSettingsMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('uses the greenhouse modal shell with measured-height transition instead of the old fixed body height', async () => {
    await renderAiSettingsModal();

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAccessibleName('用户选项');
    const modal = dialog.closest('.ant-modal') ?? document.querySelector('.ant-modal');
    const body = modal?.querySelector('.ant-modal-body') ?? document.querySelector('.ant-modal-body');
    const shell = screen.getByTestId('user-options-paper-shell');

    expect(modal).not.toBeNull();
    expect(body).not.toBeNull();
    expect(modal).toHaveClass('paper-modal');
    expect(shell).toHaveClass('paper-modal__shell');
    expect(screen.getByText('个人资料、显示、时间、专注、AI 与数据设置')).toBeInTheDocument();
    expect(body?.getAttribute('style') ?? '').not.toContain('height: calc(100vh - 192px)');
    expect(body?.getAttribute('style') ?? '').not.toContain('max-height: 640px');
    expect(body).toHaveStyle({
      padding: '0px',
    });
  });

  it('groups profile settings into greenhouse cards and keeps the section nav outside the continuous scroll area', async () => {
    renderUserOptionsModal('profile');

    const shell = await screen.findByTestId('user-options-paper-shell');
    const sectionNav = shell.querySelector('.user-options-paper__section-nav');
    const scrollArea = shell.querySelector('.user-options-paper__page-scroll');
    const profileSection = shell.querySelector('[data-user-options-section="profile"]');
    const cards = Array.from(profileSection?.querySelectorAll('.user-options-paper__section-card') ?? []);

    expect(shell.querySelector('.user-options-tabs')).toBeInTheDocument();
    expect(sectionNav).toBeInTheDocument();
    expect(scrollArea).toBeInTheDocument();
    expect(scrollArea).toHaveClass('transient-scrollbars');
    expect(scrollArea).toHaveAttribute('data-testid', 'user-options-continuous-scroll');
    expect(scrollArea?.contains(sectionNav as Node)).toBe(false);
    expect(
      Array.from(shell.querySelectorAll('[data-user-options-section]')).map((node) =>
        node.getAttribute('data-user-options-section')),
    ).toEqual(['profile', 'display', 'schedule', 'focus', 'ai', 'data', 'about']);
    expect(cards).toHaveLength(3);
    expect(screen.getByText('昵称与签名')).toBeInTheDocument();
    expect(screen.getByText('称呼')).toBeInTheDocument();
    expect(screen.getByText('界面')).toBeInTheDocument();
  });

  it('keeps side navigation clickable and supports vertical keyboard navigation', async () => {
    renderUserOptionsModal('profile');

    const shell = await screen.findByTestId('user-options-paper-shell');
    const tablist = within(shell).getByRole('tablist', { name: '用户选项分区' });
    const aiTab = within(shell).getByRole('tab', { name: /AI 助手/ });
    const profileTab = within(shell).getByRole('tab', { name: /基础设置/ });
    const scrollArea = screen.getByTestId('user-options-continuous-scroll');

    expect(tablist).toHaveAttribute('aria-orientation', 'vertical');
    expect(aiTab).toHaveAttribute('aria-selected', 'false');
    fireEvent.click(aiTab);

    expect(aiTab).toHaveAttribute('aria-selected', 'true');
    expect(scrollArea.querySelector('[data-user-options-section="ai"]')).toBeInTheDocument();

    fireEvent.keyDown(tablist, { key: 'Home' });
    expect(profileTab).toHaveAttribute('aria-selected', 'true');
    fireEvent.keyDown(tablist, { key: 'ArrowDown' });
    expect(within(shell).getByRole('tab', { name: /显示设置/ })).toHaveAttribute('aria-selected', 'true');
  });

  it('groups AI connection fields, validation controls, external agent panel, and web search into four paper cards', async () => {
    await renderAiSettingsModal();

    const shell = screen.getByTestId('user-options-paper-shell');
    const aiSection = shell.querySelector('[data-user-options-section="ai"]');
    const cards = Array.from(aiSection?.querySelectorAll('.user-options-paper__section-card') ?? []);
    const connectionCard = screen.getByText('接入信息').closest('.user-options-paper__section-card');
    const validationCard = screen.getByText('连接与权限').closest('.user-options-paper__section-card');
    const externalAgentCard = screen.getByTestId('external-agent-status-panel');
    const webSearchCard = screen.getByTestId('ai-web-search-settings');

    expect(cards).toHaveLength(4);
    expect(cards[2]).toBe(externalAgentCard);
    expect(cards[3]).toBe(webSearchCard);
    expect(connectionCard).toContainElement(screen.getByLabelText('AI Base URL'));
    expect(connectionCard).toContainElement(screen.getByLabelText('AI Model'));
    expect(connectionCard).toContainElement(screen.getByLabelText('API Key'));
    expect(validationCard).toContainElement(screen.getByLabelText('启用流式输出'));
    expect(validationCard).toContainElement(screen.getByLabelText('允许 AI 写入健康记录'));
    expect(validationCard).toContainElement(screen.getByTestId('ai-settings-validate-connection'));
  });
});

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SLOW_AI_SETTINGS_TEST_TIMEOUT_MS,
  resetUserOptionsAiSettingsMocks,
} from '../test/userOptionsAiSettingsMocks';
import {
  openAiProviderDropdown,
  renderAiSettingsModal,
} from '../test/userOptionsAiSettingsHarness';

vi.mock('../commands/settings', async () => {
  const { createSettingsCommandsMock } = await import('../test/userOptionsAiSettingsMocks');
  return createSettingsCommandsMock();
});

vi.mock('../services/syncManager', async () => {
  const { createSyncManagerMock } = await import('../test/userOptionsAiSettingsMocks');
  return createSyncManagerMock();
});

vi.mock('../services/db', async () => {
  const { createDbModuleMock } = await import('../test/userOptionsAiSettingsMocks');
  return createDbModuleMock();
});

vi.mock('../services/deviceDiagnostics', async () => {
  const { createDeviceDiagnosticsMock } = await import('../test/userOptionsAiSettingsMocks');
  return createDeviceDiagnosticsMock();
});

vi.mock('../services/authSessionStore', async () => {
  const { createAuthSessionStoreMock } = await import('../test/userOptionsAiSettingsMocks');
  return createAuthSessionStoreMock();
});

vi.mock('./settings/UserOptionsDisplayTab', () => ({ default: () => null }));
vi.mock('./settings/UserOptionsFocusTab', () => ({ default: () => null }));
vi.mock('./settings/UserOptionsDataTab', () => ({ default: () => null }));
vi.mock('./settings/UserOptionsAboutTab', () => ({ default: () => null }));

vi.setConfig({ testTimeout: SLOW_AI_SETTINGS_TEST_TIMEOUT_MS });

describe('UserOptionsModal AI settings - 提供商预设与品牌展示', () => {
  beforeEach(() => {
    resetUserOptionsAiSettingsMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows siliconflow and zhipu in the provider preset list', async () => {
    await renderAiSettingsModal();

    await openAiProviderDropdown();

    expect(await screen.findByText('硅基流动')).toBeInTheDocument();
    expect(await screen.findByText('智谱')).toBeInTheDocument();
  });

  it('renders provider presets with brand logo assets instead of generic icon-only entries', async () => {
    await renderAiSettingsModal();

    await openAiProviderDropdown();

    expect((await screen.findAllByAltText('OpenAI logo')).length).toBeGreaterThan(0);
    expect(screen.getAllByAltText('DeepSeek logo').length).toBeGreaterThan(0);
    expect(screen.getAllByAltText('Gemini logo').length).toBeGreaterThan(0);
  });

  it('uses a dedicated Gemini brand mark asset instead of the previous promo image resource', async () => {
    await renderAiSettingsModal();

    await openAiProviderDropdown();

    const [geminiLogo] = await screen.findAllByAltText('Gemini logo');
    expect(geminiLogo).toHaveAttribute('src', expect.stringContaining('gemini-logo.'));
    expect(geminiLogo).not.toHaveAttribute('src', expect.stringContaining('gemini-openai.'));
  });

  it('uses an icon-only SiliconFlow asset instead of the previous wordmark logo', async () => {
    await renderAiSettingsModal();

    await openAiProviderDropdown();

    const [siliconFlowLogo] = await screen.findAllByAltText('SiliconFlow logo');
    expect(siliconFlowLogo).toHaveAttribute('src', expect.stringContaining('siliconflow-icon.'));
    expect(siliconFlowLogo).not.toHaveAttribute('src', expect.stringContaining('siliconflow.svg'));
  });

  it('uses the official New API project logo while keeping only the custom compatible preset as a text badge', async () => {
    await renderAiSettingsModal();

    await openAiProviderDropdown();

    const newApiLogo = await screen.findByAltText('New API logo');
    expect(newApiLogo).toHaveAttribute('src', expect.stringContaining('new-api-icon.'));
    expect(newApiLogo).not.toHaveAttribute('src', expect.stringContaining('new-api-logo.'));
    expect(screen.getByLabelText('Custom OpenAI Compatible text badge')).toBeInTheDocument();
    expect(screen.queryByLabelText('New API text badge')).not.toBeInTheDocument();
    expect(screen.queryByAltText('Custom OpenAI Compatible logo')).not.toBeInTheDocument();
  });

  it('uses updated official preset base URLs for deepseek, kimi, and siliconflow', async () => {
    await renderAiSettingsModal();

    const providerLabel = await screen.findByText('提供商');
    const providerItem = providerLabel.closest('.ant-form-item');
    expect(providerItem).not.toBeNull();

    fireEvent.mouseDown(within(providerItem as HTMLElement).getByRole('combobox'));
    fireEvent.click(await screen.findByText('深度求索'));
    await waitFor(() => {
      expect(screen.getByLabelText('AI Base URL')).toHaveValue('https://api.deepseek.com/v1');
    });

    fireEvent.mouseDown(within(providerItem as HTMLElement).getByRole('combobox'));
    fireEvent.click(await screen.findByText('Kimi'));
    await waitFor(() => {
      expect(screen.getByLabelText('AI Base URL')).toHaveValue('https://api.moonshot.ai/v1');
    });

    fireEvent.mouseDown(within(providerItem as HTMLElement).getByRole('combobox'));
    fireEvent.click(await screen.findByText('硅基流动'));
    await waitFor(() => {
      expect(screen.getByLabelText('AI Base URL')).toHaveValue('https://api.siliconflow.com/v1');
    });
  });

  it('shows provider-specific model guidance for fallback and chat-primary providers', async () => {
    await renderAiSettingsModal();

    const providerLabel = await screen.findByText('提供商');
    const providerItem = providerLabel.closest('.ant-form-item');
    expect(providerItem).not.toBeNull();

    fireEvent.mouseDown(within(providerItem as HTMLElement).getByRole('combobox'));
    fireEvent.click(await screen.findByText('中转接口'));
    expect(await screen.findByText('兼容中转链路更适合任务短句；长文本日记/总结更容易出现格式漂移，优先选官方直连。')).toBeInTheDocument();

    fireEvent.mouseDown(within(providerItem as HTMLElement).getByRole('combobox'));
    fireEvent.click(await screen.findByText('深度求索'));
    expect(screen.queryByText('建议优先使用 deepseek-v4-flash 一类非慢思考模型做结构化解析；deepseek-v4-pro 可用，但长文本更容易超时。')).not.toBeInTheDocument();
  });
});

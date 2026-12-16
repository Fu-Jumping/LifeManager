import { fireEvent, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SLOW_AI_SETTINGS_TEST_TIMEOUT_MS,
  resetUserOptionsAiSettingsMocks,
  userOptionsAiSettingsMocks,
} from '../test/userOptionsAiSettingsMocks';
import { renderAiSettingsModal } from '../test/userOptionsAiSettingsHarness';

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

const {
  saveSettings: saveSettingsMock,
  aiSearchSecretSave: aiSearchSecretSaveMock,
  aiWebSearchSaveConfig: aiWebSearchSaveConfigMock,
} = userOptionsAiSettingsMocks;

describe('UserOptionsModal AI settings - 基础读写保存', () => {
  beforeEach(() => {
    resetUserOptionsAiSettingsMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads and saves AI provider settings through the device-local settings path', async () => {
    const {
      baseUrlInput,
      modelInput,
      streamingToggle,
      saveSettingsButton,
    } = await renderAiSettingsModal();

    expect(baseUrlInput).toHaveValue('https://api.openai.com/v1');
    expect(modelInput).toHaveValue('gpt-4.1-mini');
    expect(streamingToggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByTestId('ai-settings-save-api-key')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-settings-clear-api-key')).not.toBeInTheDocument();
    expect(screen.getByText('提供商')).toBeInTheDocument();

    fireEvent.change(baseUrlInput, {
      target: { value: ' https://api.deepseek.com/ ' },
    });
    fireEvent.change(modelInput, {
      target: { value: 'deepseek-chat' },
    });
    fireEvent.click(streamingToggle);
    fireEvent.click(saveSettingsButton);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            providerPreset: 'openai',
            baseUrl: ' https://api.deepseek.com/ ',
            model: 'deepseek-chat',
            enableStreaming: true,
          }),
        }),
      );
    });
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('persists the AI wellness write switch as a device-local setting', async () => {
    const { allowWellnessWritesSwitch, saveSettingsButton } = await renderAiSettingsModal();

    expect(allowWellnessWritesSwitch).toBeChecked();

    fireEvent.click(allowWellnessWritesSwitch);
    fireEvent.click(saveSettingsButton);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            allowWellnessWrites: false,
            replyLength: 'detailed',
          }),
        }),
      );
    });
  });

  it('persists default replyLength when changed in global AI settings', async () => {
    const { saveSettingsButton } = await renderAiSettingsModal();
    const replyLengthSelect = screen.getByTestId('ai-settings-reply-length');
    expect(replyLengthSelect).toBeInTheDocument();

    const combobox = replyLengthSelect.querySelector('[role="combobox"]') as HTMLElement;
    fireEvent.mouseDown(combobox);
    const conciseOption = await screen.findByText('简洁（2～4 句自然口语直达重点）');
    fireEvent.click(conciseOption);
    fireEvent.click(saveSettingsButton);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            replyLength: 'concise',
          }),
        }),
      );
    });
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('persists the web search config and API key through the device-local slots', async () => {
    const { saveSettingsButton } = await renderAiSettingsModal();

    // 配置面渲染（中文文案过渲染 Gate 的可访问名）。
    const enabledSwitch = screen.getByLabelText('启用联网搜索');
    expect(enabledSwitch).toHaveAttribute('aria-checked', 'false');
    const endpointInput = screen.getByLabelText('Tavily 接口地址');
    expect(endpointInput).toHaveValue('');
    expect(screen.getByLabelText('Tavily API Key')).toBeInTheDocument();

    // 开启联网搜索 + 填 endpoint + 保存密钥。
    fireEvent.click(enabledSwitch);
    fireEvent.change(endpointInput, {
      target: { value: 'https://tavily.example.com/search' },
    });
    fireEvent.change(screen.getByLabelText('Tavily API Key'), {
      target: { value: 'tvly-test-key' },
    });
    fireEvent.click(screen.getByTestId('ai-web-search-key-save'));

    await waitFor(() => {
      expect(aiSearchSecretSaveMock).toHaveBeenCalledWith('tvly-test-key');
    });

    // 保存设置：配置写入设备本地配置槽（不进 settings JSON）。
    fireEvent.click(saveSettingsButton);
    await waitFor(() => {
      expect(aiWebSearchSaveConfigMock).toHaveBeenCalledWith({
        enabled: true,
        provider: 'tavily',
        endpoint: 'https://tavily.example.com/search',
      });
    });
    expect(saveSettingsMock).toHaveBeenCalled();
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);
});

import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIModelDiscoveryResult } from '../shared/ai/providerTypes';
import {
  LAZY_TAB_TIMEOUT_MS,
  SLOW_AI_SETTINGS_TEST_TIMEOUT_MS,
  createModelDiscoveryResult,
  resetUserOptionsAiSettingsMocks,
  userOptionsAiSettingsMocks,
} from '../test/userOptionsAiSettingsMocks';
import {
  expectAiModelFieldNotToContain,
  expectAiModelFieldToContain,
  openAiProviderDropdown,
  renderAiSettingsModal,
} from '../test/userOptionsAiSettingsHarness';
import UserOptionsModal from './UserOptionsModal';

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
  aiSecretRead: aiSecretReadMock,
  aiSecretReadStatus: aiSecretReadStatusMock,
  aiSecretSave: aiSecretSaveMock,
  aiListModels: aiListModelsMock,
} = userOptionsAiSettingsMocks;

describe('UserOptionsModal AI settings - 模型自动发现与重开刷新', () => {
  beforeEach(() => {
    resetUserOptionsAiSettingsMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('auto-discovers models after auto-saving the API key and still allows manual model input', async () => {
    aiSecretSaveMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 1,
    });
    aiListModelsMock.mockResolvedValueOnce(createModelDiscoveryResult({
      message: 'models-ready',
    }));

    const {
      apiKeyInput,
      modelInput,
    } = await renderAiSettingsModal();

    expect(screen.queryByText('AI 先做整理和分发，不直接接管你的数据')).not.toBeInTheDocument();
    expect(screen.queryByText('说明：')).not.toBeInTheDocument();

    fireEvent.change(apiKeyInput, {
      target: { value: ' sk-test-key ' },
    });
    fireEvent.click(screen.getByTestId('ai-settings-save-api-key'));

    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      });
    });

    await expectAiModelFieldToContain('models-ready');

    fireEvent.focus(modelInput);
    fireEvent.change(modelInput, {
      target: { value: 'gpt' },
    });
    expect(await screen.findByRole('option', { name: 'gpt-4.1-mini' })).toBeInTheDocument();

    fireEvent.change(modelInput, {
      target: { value: 'my-custom-model' },
    });
    expect(modelInput).toHaveValue('my-custom-model');
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('auto-discovers models on open when a local API key already exists', async () => {
    aiSecretReadMock.mockResolvedValue({
      apiKey: 'sk-open-key',
      status: {
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 6,
      },
    });
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 6,
    });
    aiListModelsMock.mockResolvedValueOnce(createModelDiscoveryResult());

    await renderAiSettingsModal();

    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      });
    });
  });

  it('does not auto-discover models when provider change lands on a placeholder base URL', async () => {
    aiSecretReadMock.mockResolvedValue({
      apiKey: 'sk-open-key',
      status: {
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 6,
      },
    });
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 6,
    });

    await renderAiSettingsModal();

    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      });
    });

    const callCountBeforeProviderChange = aiListModelsMock.mock.calls.length;

    await openAiProviderDropdown();
    fireEvent.click((await screen.findAllByText('Azure OpenAI'))[0]);

    await waitFor(() => {
      expect(screen.getByLabelText('AI Base URL')).toHaveValue('https://your-resource.openai.azure.com/openai/v1');
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(aiListModelsMock).toHaveBeenCalledTimes(callCountBeforeProviderChange);
  });

  it('auto-discovers models again after closing and reopening the modal', async () => {
    aiSecretReadMock.mockResolvedValue({
      apiKey: 'sk-open-key',
      status: {
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 6,
      },
    });
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 6,
    });

    const onClose = vi.fn();
    const { rerender } = render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    await screen.findByLabelText('AI Base URL', undefined, {
      timeout: LAZY_TAB_TIMEOUT_MS,
    });

    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      });
    });

    expect(aiListModelsMock).toHaveBeenCalledTimes(1);

    rerender(
      <AntdApp>
        <UserOptionsModal visible={false} onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    }, {
      timeout: LAZY_TAB_TIMEOUT_MS,
    });
    expect(aiListModelsMock).toHaveBeenCalledTimes(1);

    rerender(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    await screen.findByLabelText('AI Base URL', undefined, {
      timeout: LAZY_TAB_TIMEOUT_MS,
    });

    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledTimes(2);
    });

    expect(aiListModelsMock).toHaveBeenLastCalledWith({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
    });
  });

  it('pauses auto-discovery when Base URL changes with a saved API key until user explicitly refreshes models (AUD-027)', async () => {
    aiSecretReadMock.mockResolvedValue({
      apiKey: 'sk-open-key',
      status: {
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 4,
      },
    });
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 4,
    });
    aiListModelsMock.mockResolvedValue(createModelDiscoveryResult({
      normalizedBaseUrl: 'https://relay.example.com/v1',
      endpointTier: 'gateway',
      models: [{ id: 'relay-model', label: 'relay-model' }],
      message: 'relay-ready',
    }));

    const { baseUrlInput } = await renderAiSettingsModal();
    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledTimes(1);
    });
    aiListModelsMock.mockClear();

    fireEvent.change(baseUrlInput, {
      target: { value: 'https://relay.example.com/v1' },
    });
    fireEvent.blur(baseUrlInput);

    // AUD-027: Base URL change MUST NOT auto-send the existing API key to the new endpoint
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    expect(aiListModelsMock).not.toHaveBeenCalled();
    expect(await screen.findByTestId('ai-endpoint-key-confirm-hint')).toBeInTheDocument();

    // Explicit click on 拉取列表 confirms the endpoint and fetches models
    fireEvent.click(screen.getByRole('button', { name: '拉取列表' }));
    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: 'https://relay.example.com/v1',
      });
    });

    await expectAiModelFieldToContain('relay-ready');
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('shows a manual fallback hint when model discovery fails', async () => {
    aiSecretSaveMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 9,
    });
    aiListModelsMock.mockRejectedValueOnce(new Error('discovery failed'));

    const {
      apiKeyInput,
      modelInput,
    } = await renderAiSettingsModal();

    fireEvent.change(apiKeyInput, {
      target: { value: 'sk-fallback-key' },
    });
    fireEvent.click(screen.getByTestId('ai-settings-save-api-key'));

    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      });
    });

    await expectAiModelFieldToContain('获取模型列表失败，可继续手动填写。');
    await expectAiModelFieldNotToContain('discovery failed');

    fireEvent.change(modelInput, {
      target: { value: 'manual-fallback-model' },
    });
    expect(modelInput).toHaveValue('manual-fallback-model');
  });

  it('shows discovery warnings in the compact AI settings UI after explicit refresh on a new gateway URL', async () => {
    aiSecretReadMock.mockResolvedValue({
      apiKey: 'sk-open-key',
      status: {
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 4,
      },
    });
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 4,
    });

    const { baseUrlInput } = await renderAiSettingsModal();
    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledTimes(1);
    });
    aiListModelsMock.mockClear();
    aiListModelsMock.mockResolvedValueOnce(createModelDiscoveryResult({
      normalizedBaseUrl: 'https://relay.example.com/v1',
      endpointTier: 'gateway',
      warnings: ['gateway-warning'],
      models: [{ id: 'relay-model', label: 'relay-model' }],
      message: 'relay-ready',
    }));

    fireEvent.change(baseUrlInput, {
      target: { value: 'https://relay.example.com/v1' },
    });
    fireEvent.blur(baseUrlInput);
    expect(aiListModelsMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '拉取列表' }));

    await expectAiModelFieldToContain('relay-ready');
    expect(await screen.findByText('gateway-warning')).toBeInTheDocument();
  });

  it('keeps the latest model discovery result when older manual requests resolve later', async () => {
    aiSecretReadMock.mockResolvedValue({
      apiKey: 'sk-open-key',
      status: {
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 5,
      },
    });
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 5,
    });

    const { baseUrlInput } = await renderAiSettingsModal();

    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      });
    });

    aiListModelsMock.mockClear();

    let resolveFirst: ((value: AIModelDiscoveryResult) => void) | undefined;
    let resolveSecond: ((value: AIModelDiscoveryResult) => void) | undefined;
    aiListModelsMock
      .mockImplementationOnce(() => new Promise<AIModelDiscoveryResult>((resolve) => {
        resolveFirst = resolve;
      }))
      .mockImplementationOnce(() => new Promise<AIModelDiscoveryResult>((resolve) => {
        resolveSecond = resolve;
      }));

    fireEvent.focus(baseUrlInput);
    fireEvent.change(baseUrlInput, {
      target: { value: 'https://first.example.com/v1' },
    });
    fireEvent.blur(baseUrlInput);
    expect(aiListModelsMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '拉取列表' }));

    await openAiProviderDropdown();
    fireEvent.click(await screen.findByText('深度求索'));
    expect(aiListModelsMock).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: '拉取列表' }));

    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledTimes(2);
    });

    expect(aiListModelsMock).toHaveBeenNthCalledWith(1, {
      providerPreset: 'openai',
      baseUrl: 'https://first.example.com/v1',
    });
    expect(aiListModelsMock).toHaveBeenNthCalledWith(2, {
      providerPreset: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
    });

    await act(async () => {
      resolveSecond?.(createModelDiscoveryResult({
        providerPreset: 'deepseek',
        normalizedBaseUrl: 'https://api.deepseek.com',
        models: [
          { id: 'second-a', label: 'second-a' },
          { id: 'second-b', label: 'second-b' },
        ],
        message: 'second-ready',
      }));
    });

    await expectAiModelFieldToContain('second-ready');

    await act(async () => {
      resolveFirst?.(createModelDiscoveryResult({
        normalizedBaseUrl: 'https://first.example.com/v1',
        models: [{ id: 'first-model', label: 'first-model' }],
        message: 'first-ready',
      }));
    });

    await expectAiModelFieldNotToContain('first-ready');
  });
});

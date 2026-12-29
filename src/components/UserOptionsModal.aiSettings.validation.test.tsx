import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SLOW_AI_SETTINGS_TEST_TIMEOUT_MS,
  createModelDiscoveryResult,
  createValidationResult,
  resetUserOptionsAiSettingsMocks,
  userOptionsAiSettingsMocks,
} from '../test/userOptionsAiSettingsMocks';
import {
  flushSettingsAutosave,
  openAiProviderDropdown,
  renderAiSettingsModal,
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

const {
  saveSettings: saveSettingsMock,
  aiSecretRead: aiSecretReadMock,
  aiSecretReadStatus: aiSecretReadStatusMock,
  aiSecretSave: aiSecretSaveMock,
  aiValidateConnection: aiValidateConnectionMock,
  aiListModels: aiListModelsMock,
} = userOptionsAiSettingsMocks;

describe('UserOptionsModal AI settings - 连接验证状态与失效清理', () => {
  beforeEach(() => {
    resetUserOptionsAiSettingsMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('auto-persists the latest AI validation snapshot after a successful test', async () => {
    aiSecretReadMock.mockResolvedValue({
      apiKey: 'sk-open-key',
      status: { hasKey: true, storageMode: 'safe-storage', canPersist: true, secretVersion: 1 },
    });
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true, storageMode: 'safe-storage', canPersist: true, secretVersion: 1,
    });
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult({
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
    }));

    const { validateConnectionButton } = await renderAiSettingsModal();

    fireEvent.click(validateConnectionButton);
    await waitFor(() => {
      expect(within(screen.getByTestId('ai-validation-status')).getByText('validated')).toBeInTheDocument();
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            lastValidatedAt: '2026-04-17T10:00:00.000Z',
            lastValidation: expect.objectContaining({
              testedAt: '2026-04-17T10:00:00.000Z',
              normalizedBaseUrl: 'https://api.openai.com/v1',
              normalizedModel: 'gpt-4.1-mini',
            }),
          }),
        }),
      );
    });
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('clears stale AI validation metadata when provider config changes', async () => {
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult({
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
    }));

    const { baseUrlInput, modelInput, validateConnectionButton } = await renderAiSettingsModal();

    fireEvent.click(validateConnectionButton);
    await waitFor(() => {
      expect(aiValidateConnectionMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
      });
    });

    fireEvent.change(baseUrlInput, { target: { value: ' https://api.openai.com/v1/changed ' } });
    fireEvent.change(modelInput, { target: { value: 'gpt-4.1' } });

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            baseUrl: ' https://api.openai.com/v1/changed ',
            model: 'gpt-4.1',
            lastValidatedAt: null,
            lastValidation: null,
          }),
        }),
      );
    });
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('invalidates the saved validation snapshot when the local API key changes', async () => {
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true, storageMode: 'safe-storage', canPersist: true, secretVersion: 1,
    });
    aiSecretSaveMock.mockResolvedValue({
      hasKey: true, storageMode: 'safe-storage', canPersist: true, secretVersion: 2,
    });
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult({
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      secretVersion: 1,
    }));

    const { apiKeyInput, validateConnectionButton } = await renderAiSettingsModal();

    fireEvent.click(validateConnectionButton);
    expect(await screen.findByText('连接成功')).toBeInTheDocument();

    fireEvent.change(apiKeyInput, { target: { value: ' sk-new-key ' } });
    fireEvent.click(screen.getByTestId('ai-settings-save-api-key'));

    await waitFor(() => {
      expect(aiSecretSaveMock).toHaveBeenCalledWith(' sk-new-key ', {
        providerPreset: 'openai',
        endpointKey: 'https://api.openai.com/v1',
      });
      expect(saveSettingsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            lastValidatedAt: null,
            lastValidation: null,
          }),
        }),
      );
    });
  });

  it('validates the configured AI connection through the preload bridge', async () => {
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult());

    const {
      baseUrlInput,
      modelInput,
      validateConnectionButton,
    } = await renderAiSettingsModal();

    fireEvent.change(baseUrlInput, {
      target: { value: ' https://api.deepseek.com/ ' },
    });
    fireEvent.change(modelInput, {
      target: { value: 'deepseek-chat' },
    });
    fireEvent.click(validateConnectionButton);

    await waitFor(() => {
      expect(aiValidateConnectionMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: ' https://api.deepseek.com/ ',
        model: 'deepseek-chat',
      });
    });

    expect(await screen.findByText('连接成功')).toBeInTheDocument();
  });

  it('renders validation feedback as a compact icon-and-text status row', async () => {
    aiSecretReadMock.mockResolvedValue({
      apiKey: 'sk-open-key',
      status: { hasKey: true, storageMode: 'safe-storage', canPersist: true, secretVersion: 1 },
    });
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true, storageMode: 'safe-storage', canPersist: true, secretVersion: 1,
    });
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult());

    const { baseUrlInput, modelInput, validateConnectionButton } = await renderAiSettingsModal();

    const initialStatus = screen.getByTestId('ai-validation-status');
    expect(within(initialStatus).getByLabelText('未验证')).toBeInTheDocument();
    expect(within(initialStatus).getByText('当前配置尚未验证。')).toBeInTheDocument();

    fireEvent.change(baseUrlInput, { target: { value: 'https://api.deepseek.com' } });
    fireEvent.change(modelInput, { target: { value: 'deepseek-chat' } });
    fireEvent.click(validateConnectionButton);

    await waitFor(() => {
      const successStatus = screen.getByTestId('ai-validation-status');
      expect(within(successStatus).getByLabelText('连接正常')).toBeInTheDocument();
      expect(within(successStatus).getByText('validated')).toBeInTheDocument();
    });
  });

  it('shows only compact gateway validation hints without the old capability cards', async () => {
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult({
      providerPreset: 'openai',
      normalizedBaseUrl: 'https://relay.example.com/v1',
      normalizedModel: 'relay-model',
      endpointTier: 'gateway',
      readiness: 'yellow',
      message: 'gateway-validated',
      capabilities: {
        structuredOutputs: false,
        toolCalling: false,
        streaming: true,
        multiTurn: true,
        chineseStable: true,
      },
      capabilityChecks: {
        structuredOutputs: {
          available: false,
          level: 'limited',
          detail: '当前使用兼容回退链路，严格结构化输出按受限处理',
        },
        toolCalling: {
          available: false,
          level: 'limited',
          detail: '当前使用兼容回退链路，工具调用按受限处理',
        },
        streaming: {
          available: true,
          level: 'preset',
          detail: '当前按 provider preset 能力处理，连接测试未单独拉起流式响应',
        },
        multiTurn: {
          available: true,
          level: 'preset',
          detail: '当前按 provider preset 能力处理，连接测试未单独验证多轮会话',
        },
        chineseStable: {
          available: true,
          level: 'preset',
          detail: '当前按 provider preset 能力处理，连接测试未单独验证中文稳定性',
        },
      },
      warnings: [
        'gateway-compact-hint',
        'gateway-fallback-limited',
      ],
    }));

    const {
      baseUrlInput,
      modelInput,
      validateConnectionButton,
    } = await renderAiSettingsModal();
    fireEvent.change(baseUrlInput, {
      target: { value: 'https://relay.example.com/v1' },
    });
    fireEvent.change(modelInput, {
      target: { value: 'relay-model' },
    });
    fireEvent.click(validateConnectionButton);

    expect(await screen.findByText('连接成功')).toBeInTheDocument();
    expect(screen.queryByText('验证后的执行判断')).not.toBeInTheDocument();
    expect(screen.queryByText((_, element) => element?.textContent === '结构化输出：受限')).not.toBeInTheDocument();
    expect(screen.queryByText((_, element) => element?.textContent === '工具调用：受限')).not.toBeInTheDocument();
  });

  it('keeps only a compact gateway preview hint before validation', async () => {
    const { baseUrlInput } = await renderAiSettingsModal();

    fireEvent.change(baseUrlInput, { target: { value: 'https://relay.example.com/v1' } });
    expect(await screen.findByText('当前 Base URL 不是官方默认地址，已按兼容中转线路处理。')).toBeInTheDocument();
    expect(screen.queryByText('执行判断')).not.toBeInTheDocument();
  });

  it('forces the preset base URL and clears stale validation when the provider changes', async () => {
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true, storageMode: 'safe-storage', canPersist: true, secretVersion: 1,
    });
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult({
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
    }));
    aiListModelsMock.mockResolvedValue(createModelDiscoveryResult({
      providerPreset: 'deepseek',
      normalizedBaseUrl: 'https://api.deepseek.com',
      models: [{ id: 'deepseek-chat', label: 'deepseek-chat' }],
      message: '已发现 1 个可选模型',
    }));

    const { baseUrlInput, modelInput, validateConnectionButton } = await renderAiSettingsModal();

    fireEvent.click(validateConnectionButton);
    expect(await screen.findByText('连接成功')).toBeInTheDocument();

    fireEvent.change(baseUrlInput, { target: { value: 'https://custom.example.com/v1' } });
    fireEvent.change(modelInput, { target: { value: 'custom-model' } });

    await openAiProviderDropdown();
    fireEvent.click(await screen.findByText('深度求索'));

    await waitFor(() => {
      expect(baseUrlInput).toHaveValue('https://api.deepseek.com/v1');
      expect(modelInput).toHaveValue('');
      expect(saveSettingsMock).toHaveBeenLastCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            providerPreset: 'deepseek',
            baseUrl: 'https://api.deepseek.com/v1',
            model: '',
            lastValidatedAt: null,
            lastValidation: null,
          }),
        }),
      );
    });
  });

  it('T14-09: keeps URL and model edits debounced even when invalidating prior validation state', async () => {
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult({
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
    }));

    const { baseUrlInput, modelInput, validateConnectionButton } = await renderAiSettingsModal();

    fireEvent.click(validateConnectionButton);
    expect(await screen.findByText('连接成功')).toBeInTheDocument();

    saveSettingsMock.mockClear();

    // Rapid keystrokes must clear UI validation status immediately without firing immediate saves per character
    fireEvent.change(baseUrlInput, { target: { value: 'https://api.openai.com/v1/a' } });
    fireEvent.change(baseUrlInput, { target: { value: 'https://api.openai.com/v1/ab' } });
    fireEvent.change(modelInput, { target: { value: 'gpt-4.1' } });
    expect(saveSettingsMock).not.toHaveBeenCalled();

    await flushSettingsAutosave();
    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledTimes(1);
      expect(saveSettingsMock).toHaveBeenCalledWith({
        ai: {
          baseUrl: 'https://api.openai.com/v1/ab',
          model: 'gpt-4.1',
          lastValidatedAt: null,
          lastValidation: null,
        },
      });
    });
  });

  it('AI-130: cancels in-flight connection validation when baseUrl or model changes and ignores stale response', async () => {
    let resolveStale: ((value: ReturnType<typeof createValidationResult>) => void) | undefined;
    aiValidateConnectionMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveStale = resolve;
      }),
    );

    const { baseUrlInput, validateConnectionButton } = await renderAiSettingsModal();
    fireEvent.click(validateConnectionButton);
    await waitFor(() => {
      expect(aiValidateConnectionMock).toHaveBeenCalledTimes(1);
    });

    fireEvent.change(baseUrlInput, { target: { value: 'https://api.new-endpoint.example/v1' } });
    resolveStale?.(createValidationResult({
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      message: 'stale-validation-ok',
    }));

    await waitFor(() => {
      expect(screen.queryByText('stale-validation-ok')).not.toBeInTheDocument();
    });
    expect(within(screen.getByTestId('ai-validation-status')).getByLabelText('未验证')).toBeInTheDocument();
  });
});

import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AIConnectionValidationResult } from '../shared/ai/providerTypes';
import UserOptionsModal from './UserOptionsModal';

const {
  saveSettingsMock,
  aiSecretReadStatusMock,
  aiSecretSaveMock,
  aiSecretClearMock,
  aiValidateConnectionMock,
  aiListModelsMock,
} = vi.hoisted(() => ({
  saveSettingsMock: vi.fn(async (settings) => ({
    settings,
  })),
  aiSecretReadStatusMock: vi.fn(async () => ({
    hasKey: false,
    storageMode: 'safe-storage',
    canPersist: true,
    secretVersion: 0,
  })),
  aiSecretSaveMock: vi.fn(async () => ({
    hasKey: true,
    storageMode: 'safe-storage',
    canPersist: true,
    secretVersion: 1,
  })),
  aiSecretClearMock: vi.fn(async () => ({
    hasKey: false,
    storageMode: 'safe-storage',
    canPersist: true,
    secretVersion: 2,
  })),
  aiValidateConnectionMock: vi.fn(async () => ({
    ok: true,
    providerPreset: 'openai',
    providerKind: 'openai-compatible',
    normalizedBaseUrl: 'https://api.deepseek.com',
    normalizedModel: 'deepseek-chat',
    surface: 'responses',
    readiness: 'green',
    capabilities: {
      structuredOutputs: true,
      toolCalling: true,
      streaming: true,
      multiTurn: true,
      chineseStable: true,
    },
    testedAt: '2026-04-17T10:00:00.000Z',
    latencyMs: 120,
    message: 'validated',
    error: null,
  })),
  aiListModelsMock: vi.fn(async () => ({
    ok: true,
    providerPreset: 'openai',
    providerKind: 'openai-compatible',
    normalizedBaseUrl: 'https://api.openai.com/v1',
    endpointTier: 'official',
    secretVersion: 1,
    discoveredAt: '2026-04-17T10:00:00.000Z',
    latencyMs: 80,
    message: 'models-ready',
    warnings: [],
    models: [
      { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' },
      { id: 'gpt-4.1', label: 'gpt-4.1' },
    ],
    error: null,
  })),
}));

const createValidationResult = (
  overrides: Partial<AIConnectionValidationResult> = {},
): AIConnectionValidationResult => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.deepseek.com',
  normalizedModel: 'deepseek-chat',
  endpointTier: 'official',
  surface: 'responses',
  readiness: 'green',
  capabilities: {
    structuredOutputs: true,
    toolCalling: true,
    streaming: true,
    multiTurn: true,
    chineseStable: true,
  },
  capabilityChecks: {
    structuredOutputs: {
      available: true,
      level: 'verified',
      detail: '已通过最小结构化解析探测',
    },
    toolCalling: {
      available: true,
      level: 'inferred',
      detail: '当前按 Responses 主链能力处理，尚未单独做工具调用探测',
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
  testedAt: '2026-04-17T10:00:00.000Z',
  latencyMs: 120,
  message: 'validated',
  error: null,
  secretVersion: 1,
  warnings: [],
  ...overrides,
});

const createModelDiscoveryResult = (
  overrides: Record<string, unknown> = {},
) => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.openai.com/v1',
  endpointTier: 'official',
  secretVersion: 1,
  discoveredAt: '2026-04-17T10:00:00.000Z',
  latencyMs: 80,
  message: 'models-ready',
  warnings: [],
  models: [
    { id: 'gpt-4.1-mini', label: 'gpt-4.1-mini' },
    { id: 'gpt-4.1', label: 'gpt-4.1' },
  ],
  error: null,
  ...overrides,
});

vi.mock('../commands/settings', () => ({
  saveSettings: saveSettingsMock,
}));

vi.mock('../services/syncManager', () => ({
  syncManager: {
    getShellState: vi.fn(async () => ({
      deviceId: 'device-1',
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
    resetDeviceRegistration: vi.fn(),
  },
}));

vi.mock('../services/db', () => {
  const settings = {
    general: {
      username: 'User',
      theme: 'auto',
      signature: 'sig',
      exportPath: undefined,
      greetings: {},
    },
    companion: {
      useCustomName: false,
      customName: '',
      tone: 'gentle',
      nameUsage: 'balanced',
      lateNightCare: true,
      focusCare: true,
    },
    schedule: {
      startHour: 7,
      endHour: 23,
      startOfWeek: 1,
      dayStartHour: 0,
      timeFormat: '24h',
      dateFormat: 'YYYY-MM-DD',
      dateSeparator: '-',
    },
    focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
    notifications: {
      dailySummary: { enabled: true, time: '21:00' },
      focusReminder: { enabled: true, interval: 120 },
    },
    interface: { showSplashScreen: true, buttonSfxEnabled: true, closeAction: 'ask' },
    diet: { dailyWaterGoal: 2000 },
    dailySummary: {
      sections: {
        sleep: true,
        focus: true,
        diet: true,
        journal: true,
        tasks: true,
        projectProgress: true,
        habits: true,
        tomorrowTasks: true,
      },
    },
    sync: { serverBaseUrl: undefined },
    ai: {
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      enableStreaming: false,
      allowWellnessWrites: true,
      lastValidatedAt: null,
      lastValidation: null,
    },
  };

  return {
    DEFAULT_SETTINGS: settings,
    normalizeSettings: vi.fn((value) => ({
      settings: value ?? settings,
      userSettings: {},
      deviceSettings: {},
    })),
    getDB: vi.fn(async () => ({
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
      settings,
    })),
    clearAllData: vi.fn(async () => ({})),
    replaceAllData: vi.fn(async () => ({})),
  };
});

vi.mock('../services/deviceDiagnostics', () => ({
  deviceDiagnosticsService: {
    listDevices: vi.fn(async () => []),
    removeDevice: vi.fn(async () => undefined),
  },
}));

vi.mock('../services/authSessionStore', () => ({
  authSessionStore: {
    save: vi.fn(async () => ({ session: null, updatedAt: null })),
    clear: vi.fn(async () => ({ session: null, updatedAt: null })),
  },
}));

Object.defineProperty(window, 'matchMedia', {
  writable: true,
  value: vi.fn().mockImplementation((query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })),
});

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

describe('UserOptionsModal AI settings', () => {
  const getAiModelFormItem = () => screen.getByLabelText('AI Model').closest('.ant-form-item');

  const expectAiModelFieldToContain = async (text: string) => {
    await waitFor(() => {
      expect(getAiModelFormItem()?.textContent ?? '').toContain(text);
    });
  };

  const expectAiModelFieldNotToContain = async (text: string) => {
    await waitFor(() => {
      expect(getAiModelFormItem()?.textContent ?? '').not.toContain(text);
    });
  };

  const renderAiSettingsModal = async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="ai" />
      </AntdApp>,
    );

    const baseUrlInput = await screen.findByLabelText('AI Base URL');

    return {
      baseUrlInput,
      modelInput: screen.getByLabelText('AI Model'),
      streamingToggle: screen.getByRole('switch', { name: '启用流式输出' }),
      saveSettingsButton: screen.getByRole('button', { name: '保存设置' }),
      validateConnectionButton: screen.getByTestId('ai-settings-validate-connection'),
      saveApiKeyButton: screen.getByTestId('ai-settings-save-api-key'),
      clearApiKeyButton: screen.getByTestId('ai-settings-clear-api-key'),
      apiKeyInput: screen.getByLabelText('API Key'),
      allowWellnessWritesSwitch: screen.getByRole('switch', { name: '允许 AI 写入健康记录' }),
    };
  };

  beforeEach(() => {
    saveSettingsMock.mockReset();
    saveSettingsMock.mockImplementation(async (settings) => ({
      settings,
    }));

    aiSecretReadStatusMock.mockReset();
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: false,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 0,
    });

    aiSecretSaveMock.mockReset();
    aiSecretSaveMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 1,
    });

    aiSecretClearMock.mockReset();
    aiSecretClearMock.mockResolvedValue({
      hasKey: false,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 2,
    });

    aiValidateConnectionMock.mockReset();
    aiValidateConnectionMock.mockResolvedValue(createValidationResult());

    aiListModelsMock.mockReset();
    aiListModelsMock.mockResolvedValue(createModelDiscoveryResult());

    (window as { electronAPI?: unknown }).electronAPI = {
      getAppVersion: vi.fn(async () => '2.2.1'),
      aiSecretReadStatus: aiSecretReadStatusMock,
      aiSecretSave: aiSecretSaveMock,
      aiSecretClear: aiSecretClearMock,
      aiValidateConnection: aiValidateConnectionMock,
      aiListModels: aiListModelsMock,
    };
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
  });

  it('uses a viewport-constrained modal layout instead of a fixed 640px body height', async () => {
    await renderAiSettingsModal();

    const dialog = screen.getByRole('dialog', { name: '用户选项' });
    const modal = dialog.closest('.ant-modal') ?? document.querySelector('.ant-modal');
    const body = modal?.querySelector('.ant-modal-body') ?? document.querySelector('.ant-modal-body');

    expect(modal).not.toBeNull();
    expect(body).not.toBeNull();
    expect(modal).toHaveStyle({ top: '24px' });
    expect(body?.getAttribute('style') ?? '').toContain('height: calc(100vh - 192px)');
    expect(body?.getAttribute('style') ?? '').toContain('max-height: 640px');
    expect(body).toHaveStyle({
      display: 'flex',
      overflow: 'hidden',
    });
  });

  it('persists the latest AI validation snapshot with device-local settings after a successful test', async () => {
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 1,
    });
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult({
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
    }));

    const {
      validateConnectionButton,
      saveSettingsButton,
    } = await renderAiSettingsModal();

    fireEvent.click(validateConnectionButton);
    expect(await screen.findByText('validated')).toBeInTheDocument();
    fireEvent.click(saveSettingsButton);

    await waitFor(() => {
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
  });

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
          }),
        }),
      );
    });
  });

  it('clears stale AI validation metadata when provider config changes before save', async () => {
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult({
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
    }));

    const {
      baseUrlInput,
      modelInput,
      validateConnectionButton,
      saveSettingsButton,
    } = await renderAiSettingsModal();

    fireEvent.click(validateConnectionButton);

    await waitFor(() => {
      expect(aiValidateConnectionMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-4.1-mini',
      });
    });

    fireEvent.change(baseUrlInput, {
      target: { value: ' https://api.openai.com/v1/changed ' },
    });
    fireEvent.change(modelInput, {
      target: { value: 'gpt-4.1' },
    });
    fireEvent.click(saveSettingsButton);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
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
  });

  it('stores and clears the local AI API key through preload APIs', async () => {
    const {
      apiKeyInput,
      saveApiKeyButton,
      clearApiKeyButton,
    } = await renderAiSettingsModal();

    fireEvent.change(apiKeyInput, {
      target: { value: ' sk-test-key ' },
    });
    fireEvent.click(saveApiKeyButton);

    await waitFor(() => {
      expect(aiSecretSaveMock).toHaveBeenCalledWith(' sk-test-key ');
      expect(aiSecretReadStatusMock).toHaveBeenCalled();
    });

    fireEvent.click(clearApiKeyButton);

    await waitFor(() => {
      expect(aiSecretClearMock).toHaveBeenCalledTimes(1);
    });
  });

  it('invalidates the saved validation snapshot when the local API key changes', async () => {
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 1,
    });
    aiSecretSaveMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 2,
    });
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult({
      normalizedBaseUrl: 'https://api.openai.com/v1',
      normalizedModel: 'gpt-4.1-mini',
      secretVersion: 1,
    }));

    const {
      apiKeyInput,
      saveApiKeyButton,
      validateConnectionButton,
      saveSettingsButton,
    } = await renderAiSettingsModal();

    fireEvent.click(validateConnectionButton);
    expect(await screen.findByText('validated')).toBeInTheDocument();

    fireEvent.change(apiKeyInput, {
      target: { value: ' sk-new-key ' },
    });
    fireEvent.click(saveApiKeyButton);

    await waitFor(() => {
      expect(aiSecretSaveMock).toHaveBeenCalledWith(' sk-new-key ');
    });

    fireEvent.click(saveSettingsButton);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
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

    expect(await screen.findByText('validated')).toBeInTheDocument();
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

    expect(await screen.findByText('gateway-validated')).toBeInTheDocument();
    expect(screen.queryByText('验证后的执行判断')).not.toBeInTheDocument();
    expect(screen.queryByText((_, element) => element?.textContent === '结构化输出：受限')).not.toBeInTheDocument();
    expect(screen.queryByText((_, element) => element?.textContent === '工具调用：受限')).not.toBeInTheDocument();
  });

  it('keeps only a compact gateway preview hint before validation', async () => {
    const { baseUrlInput } = await renderAiSettingsModal();

    fireEvent.change(baseUrlInput, {
      target: { value: 'https://relay.example.com/v1' },
    });

    expect(await screen.findByText('当前 Base URL 不属于所选 provider 的官方 endpoint，已按网关/兼容渠道处理。')).toBeInTheDocument();
    expect(screen.queryByText('执行判断')).not.toBeInTheDocument();
    expect(screen.queryByText((_, element) => element?.textContent === '结构化输出：待验证')).not.toBeInTheDocument();
    expect(screen.queryByText((_, element) => element?.textContent === '工具调用：待验证')).not.toBeInTheDocument();
  });

  it('forces the preset base URL and clears stale validation when the provider changes', async () => {
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 1,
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

    const {
      baseUrlInput,
      modelInput,
      validateConnectionButton,
      saveSettingsButton,
    } = await renderAiSettingsModal();

    fireEvent.click(validateConnectionButton);
    expect(await screen.findByText('validated')).toBeInTheDocument();

    fireEvent.change(baseUrlInput, {
      target: { value: 'https://custom.example.com/v1' },
    });
    fireEvent.change(modelInput, {
      target: { value: 'custom-model' },
    });

    const providerLabel = await screen.findByText('Provider 预设');
    const providerItem = providerLabel.closest('.ant-form-item');
    expect(providerItem).not.toBeNull();
    fireEvent.mouseDown(within(providerItem as HTMLElement).getByRole('combobox'));
    fireEvent.click(await screen.findByText('DeepSeek'));

    await waitFor(() => {
      expect(baseUrlInput).toHaveValue('https://api.deepseek.com/v1');
      expect(modelInput).toHaveValue('');
    });

    fireEvent.click(saveSettingsButton);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            providerPreset: 'deepseek',
            baseUrl: 'https://api.deepseek.com/v1',
            model: undefined,
            lastValidatedAt: null,
            lastValidation: null,
          }),
        }),
      );
    });
  });

  it('auto-discovers models after saving the API key and still allows manual model input', async () => {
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
      saveApiKeyButton,
      modelInput,
    } = await renderAiSettingsModal();

    expect(screen.queryByText('AI 先做整理和分发，不直接接管你的数据')).not.toBeInTheDocument();
    expect(screen.queryByText('说明：')).not.toBeInTheDocument();

    fireEvent.change(apiKeyInput, {
      target: { value: ' sk-test-key ' },
    });
    fireEvent.click(saveApiKeyButton);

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
  });

  it('auto-discovers models on open when a local API key already exists', async () => {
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

    const providerComboboxes = screen.getAllByRole('combobox');
    await act(async () => {
      fireEvent.mouseDown(providerComboboxes[0]);
    });
    fireEvent.click(await screen.findByText('Azure OpenAI'));

    await waitFor(() => {
      expect(screen.getByLabelText('AI Base URL')).toHaveValue('https://your-resource.openai.azure.com/openai/v1');
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(aiListModelsMock).toHaveBeenCalledTimes(callCountBeforeProviderChange);
  });

  it('shows siliconflow and zhipu in the provider preset list', async () => {
    await renderAiSettingsModal();

    const providerComboboxes = screen.getAllByRole('combobox');
    await act(async () => {
      fireEvent.mouseDown(providerComboboxes[0]);
    });

    expect(await screen.findByText('SiliconFlow')).toBeInTheDocument();
    expect(await screen.findByText('Zhipu / GLM')).toBeInTheDocument();
  });

  it('uses updated official preset base URLs for deepseek, kimi, and siliconflow', async () => {
    await renderAiSettingsModal();

    const providerLabel = await screen.findByText('Provider 预设');
    const providerItem = providerLabel.closest('.ant-form-item');
    expect(providerItem).not.toBeNull();

    fireEvent.mouseDown(within(providerItem as HTMLElement).getByRole('combobox'));
    fireEvent.click(await screen.findByText('DeepSeek'));
    await waitFor(() => {
      expect(screen.getByLabelText('AI Base URL')).toHaveValue('https://api.deepseek.com/v1');
    });

    fireEvent.mouseDown(within(providerItem as HTMLElement).getByRole('combobox'));
    fireEvent.click(await screen.findByText('Kimi / Moonshot'));
    await waitFor(() => {
      expect(screen.getByLabelText('AI Base URL')).toHaveValue('https://api.moonshot.ai/v1');
    });

    fireEvent.mouseDown(within(providerItem as HTMLElement).getByRole('combobox'));
    fireEvent.click(await screen.findByText('SiliconFlow'));
    await waitFor(() => {
      expect(screen.getByLabelText('AI Base URL')).toHaveValue('https://api.siliconflow.com/v1');
    });
  });

  it('shows provider-specific model guidance for fallback and chat-primary providers', async () => {
    await renderAiSettingsModal();

    const providerLabel = await screen.findByText('Provider 预设');
    const providerItem = providerLabel.closest('.ant-form-item');
    expect(providerItem).not.toBeNull();

    fireEvent.mouseDown(within(providerItem as HTMLElement).getByRole('combobox'));
    fireEvent.click(await screen.findByText('New API'));
    expect(await screen.findByText('兼容中转链路更适合任务短句；长文本日记/总结更容易出现格式漂移，优先选官方直连。')).toBeInTheDocument();

    fireEvent.mouseDown(within(providerItem as HTMLElement).getByRole('combobox'));
    fireEvent.click(await screen.findByText('DeepSeek'));
    expect(await screen.findByText('建议优先使用 deepseek-v4-flash 一类非慢思考模型做结构化解析；deepseek-v4-pro 可用，但长文本更容易超时。')).toBeInTheDocument();
  });

  it('auto-discovers models again after closing and reopening the modal', async () => {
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
      expect(aiListModelsMock).toHaveBeenCalledTimes(1);
    });

    rerender(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledTimes(2);
    });

    expect(aiListModelsMock).toHaveBeenLastCalledWith({
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
    });
  });

  it('refreshes available models when the base URL is committed with a local API key', async () => {
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 4,
    });
    aiListModelsMock.mockResolvedValueOnce(createModelDiscoveryResult({
      normalizedBaseUrl: 'https://relay.example.com/v1',
      endpointTier: 'gateway',
      models: [{ id: 'relay-model', label: 'relay-model' }],
      message: 'relay-ready',
    }));

    const { baseUrlInput } = await renderAiSettingsModal();

    fireEvent.change(baseUrlInput, {
      target: { value: 'https://relay.example.com/v1' },
    });
    fireEvent.blur(baseUrlInput);

    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: 'https://relay.example.com/v1',
      });
    });

    await expectAiModelFieldToContain('relay-ready');
  });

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
      saveApiKeyButton,
      modelInput,
    } = await renderAiSettingsModal();

    fireEvent.change(apiKeyInput, {
      target: { value: 'sk-fallback-key' },
    });
    fireEvent.click(saveApiKeyButton);

    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      });
    });

    await expectAiModelFieldToContain('discovery failed');

    fireEvent.change(modelInput, {
      target: { value: 'manual-fallback-model' },
    });
    expect(modelInput).toHaveValue('manual-fallback-model');
  });

  it('shows discovery warnings in the compact AI settings UI', async () => {
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 4,
    });
    aiListModelsMock.mockResolvedValueOnce(createModelDiscoveryResult({
      normalizedBaseUrl: 'https://relay.example.com/v1',
      endpointTier: 'gateway',
      warnings: ['gateway-warning'],
      models: [{ id: 'relay-model', label: 'relay-model' }],
      message: 'relay-ready',
    }));

    const { baseUrlInput } = await renderAiSettingsModal();

    fireEvent.change(baseUrlInput, {
      target: { value: 'https://relay.example.com/v1' },
    });
    fireEvent.blur(baseUrlInput);

    await expectAiModelFieldToContain('relay-ready');
    expect(await screen.findByText('gateway-warning')).toBeInTheDocument();
  });

  it('keeps the latest model discovery result when older requests resolve later', async () => {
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

    let resolveFirst: ((value: unknown) => void) | undefined;
    let resolveSecond: ((value: unknown) => void) | undefined;
    aiListModelsMock
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveFirst = resolve;
      }))
      .mockImplementationOnce(() => new Promise((resolve) => {
        resolveSecond = resolve;
      }));

    fireEvent.focus(baseUrlInput);
    fireEvent.change(baseUrlInput, {
      target: { value: 'https://first.example.com/v1' },
    });
    fireEvent.blur(baseUrlInput);

    const providerLabel = await screen.findByText('Provider 预设');
    const providerItem = providerLabel.closest('.ant-form-item');
    expect(providerItem).not.toBeNull();
    fireEvent.mouseDown(within(providerItem as HTMLElement).getByRole('combobox'));
    fireEvent.click(await screen.findByText('DeepSeek'));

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

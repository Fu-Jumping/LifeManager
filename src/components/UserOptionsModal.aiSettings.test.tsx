import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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
    normalizedBaseUrl: 'https://api.deepseek.com/v1',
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
}));

const createValidationResult = (
  overrides: Partial<AIConnectionValidationResult> = {},
): AIConnectionValidationResult => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  normalizedBaseUrl: 'https://api.deepseek.com/v1',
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
        tomorrowPlan: true,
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
    vi.clearAllMocks();
    (window as { electronAPI?: unknown }).electronAPI = {
      getAppVersion: vi.fn(async () => '2.2.1'),
      aiSecretReadStatus: aiSecretReadStatusMock,
      aiSecretSave: aiSecretSaveMock,
      aiSecretClear: aiSecretClearMock,
      aiValidateConnection: aiValidateConnectionMock,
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
      target: { value: ' https://api.deepseek.com/v1/ ' },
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
            baseUrl: ' https://api.deepseek.com/v1/ ',
            model: 'deepseek-chat',
            enableStreaming: true,
          }),
        }),
      );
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
      target: { value: ' https://api.deepseek.com/v1/ ' },
    });
    fireEvent.change(modelInput, {
      target: { value: 'deepseek-chat' },
    });
    fireEvent.click(validateConnectionButton);

    await waitFor(() => {
      expect(aiValidateConnectionMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: ' https://api.deepseek.com/v1/ ',
        model: 'deepseek-chat',
      });
    });

    expect(await screen.findByText('validated')).toBeInTheDocument();
  });

  it('shows endpoint tier and capability evidence for gateway-style validation results', async () => {
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult({
      providerPreset: 'openai',
      normalizedBaseUrl: 'https://relay.example.com/v1',
      normalizedModel: 'relay-model',
      endpointTier: 'gateway',
      readiness: 'yellow',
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
        '当前 Base URL 不属于所选 provider 的官方 endpoint，已按网关/兼容渠道处理。',
        '当前 provider 属于网关/中转渠道，本次结果只代表这条网关 endpoint 的当前能力。',
        '当前使用兼容回退链路，严格结构化输出和工具调用按受限处理。',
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

    expect((await screen.findAllByText('网关渠道')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('验证后的执行判断').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('当前建议：可以连通，但应只依赖已验证项').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('当前经由网关或中转渠道接入，能连通不等于所有能力都稳定可用。').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText((_, element) => element?.textContent === '依据：受限链路').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText((_, element) => element?.textContent === '结构化输出：受限').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText((_, element) => element?.textContent === '工具调用：受限').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('当前 provider 属于网关/中转渠道，本次结果只代表这条网关 endpoint 的当前能力。').length).toBeGreaterThanOrEqual(1);
  });

  it('previews gateway handling when an official preset points to a relay-style base URL before validation', async () => {
    const { baseUrlInput } = await renderAiSettingsModal();

    fireEvent.change(baseUrlInput, {
      target: { value: 'https://relay.example.com/v1' },
    });

    expect(await screen.findByText('当前 Base URL 不属于所选 provider 的官方 endpoint，已按网关/兼容渠道处理。')).toBeInTheDocument();
    expect((await screen.findAllByText('网关渠道')).length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('执行判断').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('当前建议：先完成连接测试').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText('当前属于网关或自定义渠道，未测试前只应把这些信息当成预览，不要直接依赖。').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText((_, element) => element?.textContent === '依据：待验证').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText((_, element) => element?.textContent === '结构化输出：待验证').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText((_, element) => element?.textContent === '工具调用：待验证').length).toBeGreaterThanOrEqual(1);
  });
});

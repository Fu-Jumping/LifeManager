import { vi } from 'vitest';
import type {
  AIConnectionValidationResult,
  AIModelDiscoveryResult,
  AISecretStatus,
  AISecretValueSnapshot,
} from '../shared/ai/providerTypes';

export const LAZY_TAB_TIMEOUT_MS = 60000;
export const SLOW_AI_SETTINGS_TEST_TIMEOUT_MS = 60000;

const createSecretStatus = (secretVersion = 0): AISecretStatus => ({
  hasKey: false,
  storageMode: 'safe-storage',
  canPersist: true,
  secretVersion,
});

const createSecretSnapshot = (): AISecretValueSnapshot => ({
  apiKey: null,
  status: createSecretStatus(),
});

export const userOptionsAiSettingsMocks = {
  saveSettings: vi.fn<(settings: unknown) => Promise<{ settings: unknown }>>(),
  aiSecretRead: vi.fn<() => Promise<AISecretValueSnapshot>>(),
  aiSecretReadStatus: vi.fn<() => Promise<AISecretStatus>>(),
  aiSecretSave: vi.fn<(value: string) => Promise<AISecretStatus>>(),
  aiSecretClear: vi.fn<() => Promise<AISecretStatus>>(),
  aiValidateConnection: vi.fn<() => Promise<AIConnectionValidationResult>>(),
  aiListModels: vi.fn<() => Promise<AIModelDiscoveryResult>>(),
  aiWebSearchReadConfig: vi.fn<() => Promise<{
    enabled: boolean;
    provider: 'tavily';
    endpoint: string;
  }>>(),
  aiWebSearchSaveConfig: vi.fn<(config: unknown) => Promise<unknown>>(),
  aiSearchSecretRead: vi.fn<() => Promise<AISecretValueSnapshot>>(),
  aiSearchSecretReadStatus: vi.fn<() => Promise<AISecretStatus>>(),
  aiSearchSecretSave: vi.fn<(value: string) => Promise<AISecretStatus>>(),
  aiSearchSecretClear: vi.fn<() => Promise<AISecretStatus>>(),
};

export const createValidationResult = (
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

export const createModelDiscoveryResult = (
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
}) as AIModelDiscoveryResult;

export const resetUserOptionsAiSettingsMocks = () => {
  const {
    saveSettings,
    aiSecretRead,
    aiSecretReadStatus,
    aiSecretSave,
    aiSecretClear,
    aiValidateConnection,
    aiListModels,
    aiWebSearchReadConfig,
    aiWebSearchSaveConfig,
    aiSearchSecretRead,
    aiSearchSecretReadStatus,
    aiSearchSecretSave,
    aiSearchSecretClear,
  } = userOptionsAiSettingsMocks;

  saveSettings.mockReset();
  saveSettings.mockImplementation(async (settings) => ({ settings }));

  aiSecretRead.mockReset();
  aiSecretRead.mockResolvedValue(createSecretSnapshot());

  aiSecretReadStatus.mockReset();
  aiSecretReadStatus.mockResolvedValue(createSecretStatus());

  aiSecretSave.mockReset();
  aiSecretSave.mockResolvedValue({
    hasKey: true,
    storageMode: 'safe-storage',
    canPersist: true,
    secretVersion: 1,
  });

  aiSecretClear.mockReset();
  aiSecretClear.mockResolvedValue({
    hasKey: false,
    storageMode: 'safe-storage',
    canPersist: true,
    secretVersion: 2,
  });

  aiValidateConnection.mockReset();
  aiValidateConnection.mockResolvedValue(createValidationResult());

  aiListModels.mockReset();
  aiListModels.mockResolvedValue(createModelDiscoveryResult());

  aiWebSearchReadConfig.mockReset();
  aiWebSearchReadConfig.mockResolvedValue({
    enabled: false,
    provider: 'tavily',
    endpoint: '',
  });
  aiWebSearchSaveConfig.mockReset();
  aiWebSearchSaveConfig.mockImplementation(async (config) => config);

  aiSearchSecretRead.mockReset();
  aiSearchSecretRead.mockResolvedValue(createSecretSnapshot());

  aiSearchSecretReadStatus.mockReset();
  aiSearchSecretReadStatus.mockResolvedValue(createSecretStatus());

  aiSearchSecretSave.mockReset();
  aiSearchSecretSave.mockResolvedValue({
    hasKey: true,
    storageMode: 'safe-storage',
    canPersist: true,
    secretVersion: 1,
  });

  aiSearchSecretClear.mockReset();
  aiSearchSecretClear.mockResolvedValue({
    hasKey: false,
    storageMode: 'safe-storage',
    canPersist: true,
    secretVersion: 2,
  });

  (window as { electronAPI?: unknown }).electronAPI = {
    getAppVersion: vi.fn(async () => '2.2.1'),
    aiSecretRead,
    aiSecretReadStatus,
    aiSecretSave,
    aiSecretClear,
    aiValidateConnection,
    aiListModels,
    aiWebSearchReadConfig,
    aiWebSearchSaveConfig,
    aiSearchSecretReadStatus,
    aiSearchSecretRead,
    aiSearchSecretSave,
    aiSearchSecretClear,
  };
};

export const createSettingsCommandsMock = () => ({
  saveSettings: userOptionsAiSettingsMocks.saveSettings,
});

export const createSyncManagerMock = () => ({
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
});

export const createDbModuleMock = () => {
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
    normalizeSettings: vi.fn((value: unknown) => ({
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
};

export const createDeviceDiagnosticsMock = () => ({
  deviceDiagnosticsService: {
    listDevices: vi.fn(async () => []),
    removeDevice: vi.fn(async () => undefined),
  },
});

export const createAuthSessionStoreMock = () => ({
  authSessionStore: {
    save: vi.fn(async () => ({ session: null, updatedAt: null })),
    clear: vi.fn(async () => ({ session: null, updatedAt: null })),
  },
});

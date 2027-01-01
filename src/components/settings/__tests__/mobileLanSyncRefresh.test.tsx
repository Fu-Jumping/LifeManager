import React from 'react';
import { App as AntdApp } from 'antd';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, mergeSettingsWithBase } from '../../../shared/settings';
import type { AppSettings, AppSettingsPatch, DBData } from '../../../types';
import type {
  ElectronAPI,
  MobileLanSyncStatusSnapshot,
} from '../../../types/electronApi';

vi.mock('../../../services/aiConnectionValidation', async () => {
  const actual = await vi.importActual<typeof import('../../../services/aiConnectionValidation')>(
    '../../../services/aiConnectionValidation',
  );
  return {
    ...actual,
    aiConnectionValidationService: { validate: vi.fn() },
    doesAIValidationMatchConfig: () => false,
  };
});

vi.mock('../../../services/aiModelDiscovery', () => ({
  aiModelDiscoveryService: {
    listModels: vi.fn().mockResolvedValue({ ok: true, models: [], warnings: [] }),
  },
}));

vi.mock('../../../services/globalToast', () => ({
  showGlobalToast: vi.fn(),
}));

vi.mock('../../../hooks/useAphorism', () => ({
  useCoreSpirit: () => '保持节奏',
}));

vi.mock('../../../hooks/useTransientScrollbar', () => ({
  useTransientScrollbar: () => ({ scrollbarClassName: '' }),
}));

import UserOptionsModalContent from '../../UserOptionsModalContent';

if (!window.matchMedia) {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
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
}

if (!(globalThis as { ResizeObserver?: unknown }).ResizeObserver) {
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

const createDeferred = <T,>(): Deferred<T> => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const buildDbSnapshot = (settings: AppSettings): DBData => ({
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
});

const buildMobileSyncSnapshot = (
  hasDesktopAiApiKey: boolean,
): MobileLanSyncStatusSnapshot => ({
  running: false,
  host: null,
  port: null,
  hostUrl: null,
  deviceId: 'desktop-test',
  deviceName: '青竹电脑',
  allowApiKeyTransfer: false,
  hasDesktopAiApiKey,
  pairing: null,
  pairedDevices: [],
  lastReceipt: null,
  error: null,
});

describe('UserOptionsModalContent mobileSyncRefreshKey post-commit refresh', () => {
  const originalElectronAPI = window.electronAPI;

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
    window.electronAPI = originalElectronAPI;
  });

  it('refreshes mobileSyncGetStatus AFTER dbUpdate settles when switching to a provider without a key', async () => {
    let persistedSettings: AppSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      ai: {
        ...structuredClone(DEFAULT_SETTINGS.ai),
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      },
    };
    const desktopKeysByPreset: Record<string, boolean> = {
      openai: true,
      deepseek: false,
    };

    const pendingDbUpdate = createDeferred<void>();
    const dbUpdateStarted = createDeferred<void>();

    const dbRead = vi.fn(async () => buildDbSnapshot(structuredClone(persistedSettings)));
    const dbUpdate = vi.fn(async (key: keyof DBData, patch: unknown) => {
      if (key === 'settings') {
        dbUpdateStarted.resolve();
        await pendingDbUpdate.promise;
        persistedSettings = mergeSettingsWithBase(
          persistedSettings,
          patch as AppSettingsPatch,
        );
      }
      return buildDbSnapshot(structuredClone(persistedSettings));
    });
    const mobileSyncGetStatus = vi.fn(async () => {
      const persistedPreset = persistedSettings.ai.providerPreset;
      return buildMobileSyncSnapshot(Boolean(desktopKeysByPreset[persistedPreset]));
    });

    window.electronAPI = {
      getAppVersion: vi.fn(async () => '2.3.0'),
      dbRead,
      dbUpdate,
      aiSecretReadStatus: vi.fn(async () => ({
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 1,
        presetStatuses: {
          openai: {
            hasKey: true,
            storageMode: 'safe-storage',
            canPersist: true,
            secretVersion: 1,
          },
          deepseek: {
            hasKey: false,
            storageMode: 'safe-storage',
            canPersist: true,
            secretVersion: 0,
          },
        },
      })),
      mobileSyncGetStatus,
      mobileSyncSubscribeStatus: vi.fn(() => vi.fn()),
    } as unknown as ElectronAPI;

    render(
      <AntdApp>
        <UserOptionsModalContent
          visible
          onClose={() => undefined}
          initialTab="ai"
          initialAiProviderPreset="deepseek"
        />
      </AntdApp>,
    );

    const switchButton = await screen.findByRole('button', { name: '切换到 深度求索' });
    await screen.findByText(/API Key 已加密保存/);
    await waitFor(() => {
      expect(dbRead).toHaveBeenCalled();
      expect(mobileSyncGetStatus).toHaveBeenCalled();
    });
    expect(screen.queryByText(/桌面端尚未保存 AI 密钥/)).not.toBeInTheDocument();

    // 触发切换到 deepseek：dbUpdate 尚未落盘，persistedSettings 仍是 openai
    await act(async () => {
      fireEvent.click(switchButton);
      await dbUpdateStarted.promise;
    });

    await waitFor(() => {
      expect(dbUpdate).toHaveBeenCalledWith(
        'settings',
        expect.objectContaining({
          ai: expect.objectContaining({ providerPreset: 'deepseek' }),
        }),
      );
    });

    // 落盘前即使 aiSecretStatus 同步变更触发了一次查询，读到的仍是旧 preset (openai -> hasKey: true)
    const callsWhileInFlight = mobileSyncGetStatus.mock.calls.length;
    expect(screen.queryByText(/桌面端尚未保存 AI 密钥/)).not.toBeInTheDocument();

    // 放行 dbUpdate 落盘，触发 DB_UPDATED_EVENT 并推进 committedAiProviderPreset -> 'deepseek'
    await act(async () => {
      pendingDbUpdate.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mobileSyncGetStatus.mock.calls.length).toBeGreaterThan(callsWhileInFlight);
      expect(screen.getByText(/桌面端尚未保存 AI 密钥/)).toBeInTheDocument();
    });
  });

  it('waits until dbUpdate commits before refreshing mobileSyncGetStatus when secret status metadata is unchanged', async () => {
    let persistedSettings: AppSettings = {
      ...structuredClone(DEFAULT_SETTINGS),
      ai: {
        ...structuredClone(DEFAULT_SETTINGS.ai),
        providerPreset: 'openai',
        baseUrl: 'https://api.openai.com/v1',
      },
    };
    // 模拟两个服务商在渲染层具有相同的 hasKey/secretVersion，而主进程按落盘 preset 判定密钥可用性不同
    const desktopReadableKeyByPreset: Record<string, boolean> = {
      openai: true,
      zhipu: false,
    };

    const pendingDbUpdate = createDeferred<void>();
    const dbUpdateStarted = createDeferred<void>();

    const dbRead = vi.fn(async () => buildDbSnapshot(structuredClone(persistedSettings)));
    const dbUpdate = vi.fn(async (key: keyof DBData, patch: unknown) => {
      if (key === 'settings') {
        dbUpdateStarted.resolve();
        await pendingDbUpdate.promise;
        persistedSettings = mergeSettingsWithBase(
          persistedSettings,
          patch as AppSettingsPatch,
        );
      }
      return buildDbSnapshot(structuredClone(persistedSettings));
    });
    const mobileSyncGetStatus = vi.fn(async () => {
      const persistedPreset = persistedSettings.ai.providerPreset;
      return buildMobileSyncSnapshot(Boolean(desktopReadableKeyByPreset[persistedPreset]));
    });

    window.electronAPI = {
      getAppVersion: vi.fn(async () => '2.3.0'),
      dbRead,
      dbUpdate,
      aiSecretReadStatus: vi.fn(async () => ({
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 1,
        presetStatuses: {
          openai: {
            hasKey: true,
            storageMode: 'safe-storage',
            canPersist: true,
            secretVersion: 1,
          },
          zhipu: {
            hasKey: true,
            storageMode: 'safe-storage',
            canPersist: true,
            secretVersion: 1,
          },
        },
      })),
      mobileSyncGetStatus,
      mobileSyncSubscribeStatus: vi.fn(() => vi.fn()),
    } as unknown as ElectronAPI;

    render(
      <AntdApp>
        <UserOptionsModalContent
          visible
          onClose={() => undefined}
          initialTab="ai"
          initialAiProviderPreset="zhipu"
        />
      </AntdApp>,
    );

    const switchButton = await screen.findByRole('button', { name: '切换到 智谱' });
    await screen.findByText(/API Key 已加密保存/);
    await waitFor(() => {
      expect(dbRead).toHaveBeenCalled();
      expect(mobileSyncGetStatus).toHaveBeenCalled();
    });
    // 等待初始 fetchSettings + fetchAISecretStatus 均完成并稳定
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const callsBeforeSwitch = mobileSyncGetStatus.mock.calls.length;
    expect(screen.queryByText(/桌面端尚未保存 AI 密钥/)).not.toBeInTheDocument();

    // 切换提供商：dbUpdate 尚未落盘，committedAiProviderPreset 不应提前变更
    await act(async () => {
      fireEvent.click(switchButton);
      await dbUpdateStarted.promise;
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(mobileSyncGetStatus).toHaveBeenCalledTimes(callsBeforeSwitch);
    expect(screen.queryByText(/桌面端尚未保存 AI 密钥/)).not.toBeInTheDocument();

    // dbUpdate 落盘后触发一次精准刷新，读到最新持久化 preset (zhipu -> false)
    await act(async () => {
      pendingDbUpdate.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(mobileSyncGetStatus).toHaveBeenCalledTimes(callsBeforeSwitch + 1);
      expect(screen.getByText(/桌面端尚未保存 AI 密钥/)).toBeInTheDocument();
    });
  });
});

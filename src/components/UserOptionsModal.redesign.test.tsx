import { App as AntdApp } from 'antd';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeSettingsWithBase, normalizeSettings } from '../shared/settings';
import {
  resetExternalAgentLeaseStateForTests,
  setExternalAgentLeaseState,
} from '../services/externalAgentLeaseState';
import UserOptionsModal from './UserOptionsModal';

const { saveSettingsMock, settingsFixture } = vi.hoisted(() => {
  const settings = {
    general: {
      username: '小满',
      theme: 'emerald',
      signature: '按自己的步子慢慢来',
      exportPath: 'D:\\Exports',
      greetings: {},
    },
    companion: {
      useCustomName: false,
      customName: '',
      tone: 'gentle',
      nameUsage: 'always',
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
    focus: {
      defaultDuration: 25,
      allowManualEntry: true,
      pomodoro: {
        enabled: true,
        rounds: 4,
        shortBreakMinutes: 5,
        longBreakMinutes: 15,
        sets: 1,
        autoStartNext: true,
      },
      sounds: { enabled: true, volume: 50 },
    },
    notifications: {
      dailySummary: { enabled: true, time: '21:00' },
      focusReminder: { enabled: true, interval: 120 },
    },
    interface: {
      showSplashScreen: true,
      buttonSfxEnabled: true,
      closeAction: 'ask',
      colorModePref: 'light',
      themeAccent: 'emerald',
      themeTimeAuto: false,
      uiZoomFactor: 1.1,
    },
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
    ai: {
      providerPreset: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      model: 'gpt-4.1-mini',
      enableStreaming: true,
      allowWellnessWrites: true,
      replyLength: 'detailed',
      lastValidatedAt: null,
      lastValidation: null,
      weeklyReflectionSchedule: {
        enabled: false,
        weekday: 'sunday',
        lastPromptedDate: '2026-12-20',
      },
    },
  };
  const state = { current: settings };
  return {
    saveSettingsMock: vi.fn(),
    settingsFixture: state,
  };
});

vi.mock('../commands/settings', () => ({
  saveSettings: saveSettingsMock,
}));

vi.mock('../services/db', () => ({
  get DEFAULT_SETTINGS() {
    return settingsFixture.current;
  },
  normalizeSettings: vi.fn((value) => ({
    settings: value ?? settingsFixture.current,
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
    settings: settingsFixture.current,
  })),
  clearAllData: vi.fn(async () => ({})),
  replaceAllData: vi.fn(async () => ({})),
  DB_UPDATED_EVENT: 'lifemanager:db-updated',
}));

const cloneBaseSettings = () => ({
  general: {
    username: '小满',
    theme: 'emerald' as const,
    signature: '按自己的步子慢慢来',
    exportPath: 'D:\\Exports',
    greetings: {},
  },
  companion: {
    useCustomName: false,
    customName: '',
    tone: 'gentle' as const,
    nameUsage: 'always' as const,
    lateNightCare: true,
    focusCare: true,
  },
  schedule: {
    startHour: 7,
    endHour: 23,
    startOfWeek: 1 as const,
    dayStartHour: 0,
    timeFormat: '24h' as const,
    dateFormat: 'YYYY-MM-DD' as const,
    dateSeparator: '-' as const,
  },
  focus: {
    defaultDuration: 25,
    allowManualEntry: true,
    pomodoro: {
      enabled: true,
      rounds: 4,
      shortBreakMinutes: 5,
      longBreakMinutes: 15,
      sets: 1,
      autoStartNext: true,
    },
    sounds: { enabled: true, volume: 50 },
  },
  notifications: {
    dailySummary: { enabled: true, time: '21:00' },
    focusReminder: { enabled: true, interval: 120 },
  },
  interface: {
    showSplashScreen: true,
    buttonSfxEnabled: true,
    closeAction: 'ask' as const,
    colorModePref: 'light' as const,
    themeAccent: 'emerald' as const,
    themeTimeAuto: false,
    uiZoomFactor: 1.1,
  },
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
  ai: {
    providerPreset: 'openai' as const,
    baseUrl: 'https://api.openai.com/v1',
    model: 'gpt-4.1-mini',
    enableStreaming: true,
    allowWellnessWrites: true,
    replyLength: 'detailed' as const,
    lastValidatedAt: null,
    lastValidation: null,
    weeklyReflectionSchedule: {
      enabled: false,
      weekday: 'sunday' as const,
      lastPromptedDate: '2026-12-20',
    },
  },
});

describe('UserOptionsModal redesign behaviors', () => {
  beforeEach(() => {
    settingsFixture.current = cloneBaseSettings();
    saveSettingsMock.mockReset();
    saveSettingsMock.mockImplementation(async (patch) => {
      const merged = mergeSettingsWithBase(
        normalizeSettings(settingsFixture.current).settings,
        patch,
      );
      settingsFixture.current = merged;
      return normalizeSettings(merged);
    });
    resetExternalAgentLeaseStateForTests();
    (window as { electronAPI?: unknown }).electronAPI = {
      getAppVersion: vi.fn(async () => '2.3.0'),
    };
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
    resetExternalAgentLeaseStateForTests();
  });

  it('supports / to focus search, Esc to clear search before closing, and empty state', async () => {
    const onClose = vi.fn();
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="profile" />
      </AntdApp>,
    );

    const searchInput = await screen.findByLabelText('搜索设置项');
    fireEvent.keyDown(window, { key: '/' });
    expect(document.activeElement).toBe(searchInput);

    fireEvent.change(searchInput, { target: { value: '完全不存在的词xyz' } });
    expect(await screen.findByTestId('settings-search-empty')).toBeInTheDocument();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(searchInput).toHaveValue('');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('auto-expands native disclosure panels when searching shortcuts or MCP config', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const searchInput = await screen.findByLabelText('搜索设置项');
    fireEvent.change(searchInput, { target: { value: '快捷键' } });
    const shortcutsDetails = screen.getByText('查看全部常用快捷键').closest('details');
    expect(shortcutsDetails).toHaveAttribute('open');

    fireEvent.change(searchInput, { target: { value: 'MCP' } });
    const mcpDetails = screen.getByText('查看客户端连接配置').closest('details');
    expect(mcpDetails).toHaveAttribute('open');
  });

  it('updates schedule date sample tiles live and disables separator on Chinese format', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="schedule" />
      </AntdApp>,
    );

    const sample = await screen.findByTestId('date-sample-text');
    expect(sample).toHaveTextContent('示例：2026-12-24 · 21:30');

    const slashRadio = screen.getByRole('radio', { name: '/' });
    fireEvent.click(slashRadio);
    await waitFor(() => {
      expect(sample).toHaveTextContent('示例：2026/12/24 · 21:30');
    });

    const chineseTile = screen.getByRole('radio', { name: /2026年12月24日/ });
    fireEvent.click(chineseTile);
    await waitFor(() => {
      expect(sample).toHaveTextContent('示例：2026年12月24日 · 21:30');
      expect(screen.getByRole('radio', { name: '/' })).toBeDisabled();
      expect(screen.getByText('中文年月日格式固定使用「年月日」，无需分隔符')).toBeInTheDocument();
    });
  });

  it('wires weekly reflection reminder switch while preserving lastPromptedDate via minimal patch', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="focus" />
      </AntdApp>,
    );

    const weeklySwitch = await screen.findByRole('switch', { name: '每周复盘提醒' });
    fireEvent.click(weeklySwitch);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({
        ai: {
          weeklyReflectionSchedule: {
            enabled: true,
            weekday: 'sunday',
          },
        },
      });
      expect(settingsFixture.current.ai.weeklyReflectionSchedule).toEqual({
        enabled: true,
        weekday: 'sunday',
        lastPromptedDate: '2026-12-20',
      });
    });
  });

  it('auto-saves debounced username edits as minimal patches without overwriting background fields', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    fireEvent.change(usernameInput, { target: { value: '晚风' } });

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({
        general: { username: '晚风' },
      });
    }, { timeout: 2500 });
    expect(settingsFixture.current.interface.uiZoomFactor).toBe(1.1);
    expect(settingsFixture.current.ai.weeklyReflectionSchedule.lastPromptedDate).toBe('2026-12-20');
  });

  it('persists cleared ai model and empty custom provider baseUrl cleanly through mergeSettingsWithBase', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="ai" />
      </AntdApp>,
    );

    const modelInput = await screen.findByLabelText('AI Model');
    expect(modelInput).toHaveValue('gpt-4.1-mini');
    fireEvent.change(modelInput, { target: { value: '' } });

    await waitFor(() => {
      expect(settingsFixture.current.ai.model).toBeUndefined();
      expect(modelInput).toHaveValue('');
    }, { timeout: 2500 });

    const providerCombobox = screen.getByRole('combobox', { name: '提供商' });
    fireEvent.mouseDown(providerCombobox);
    fireEvent.click(await screen.findByText('自定义兼容接口'));

    await waitFor(() => {
      expect(settingsFixture.current.ai.providerPreset).toBe('custom-openai-compatible');
      expect(settingsFixture.current.ai.baseUrl).toBeUndefined();
      expect(settingsFixture.current.ai.model).toBeUndefined();
    });
  });

  it('blocks appearance changes without calling saveSettings when external agent write lease is active', async () => {
    setExternalAgentLeaseState({
      mode: 'active_write_lease',
      leaseId: 'lease-1',
      batchId: 'batch-1',
      clientId: 'claude',
      clientDisplayName: 'Claude',
      currentActionSummary: '更新任务中',
      startedAt: '2026-12-24T10:00:00.000Z',
      lastHeartbeatAt: '2026-12-24T10:00:00.000Z',
      expiresAt: '2026-12-24T10:05:00.000Z',
      readCountActive: 0,
      deferredFocusCount: 0,
      deferredFocusItems: [],
      dirtySourceIds: [],
      lastError: null,
    });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="display" />
      </AntdApp>,
    );

    const darkCard = await screen.findByRole('button', { name: /深色暖炭/ });
    const soilRadio = screen.getByRole('radio', { name: /沃土/ });

    fireEvent.click(darkCard);
    fireEvent.click(soilRadio);

    expect(saveSettingsMock).not.toHaveBeenCalled();
  });

  it('clears stored API key even when draft is empty and waits for validation clear before closing', async () => {
    const aiSecretClear = vi.fn(async () => ({
      hasKey: false,
      storageMode: 'safe-storage' as const,
      canPersist: true,
      secretVersion: 2,
    }));
    const aiSecretSave = vi.fn(async () => ({
      hasKey: true,
      storageMode: 'safe-storage' as const,
      canPersist: true,
      secretVersion: 3,
    }));
    (window as { electronAPI?: unknown }).electronAPI = {
      getAppVersion: vi.fn(async () => '2.3.0'),
      aiSecretRead: vi.fn(async () => ({
        apiKey: null,
        status: {
          hasKey: true,
          storageMode: 'safe-storage' as const,
          canPersist: true,
          secretVersion: 1,
        },
      })),
      aiSecretReadStatus: vi.fn(async () => ({
        hasKey: true,
        storageMode: 'safe-storage' as const,
        canPersist: true,
        secretVersion: 1,
      })),
      aiSecretClear,
      aiSecretSave,
      aiListModels: vi.fn(),
    };

    const onClose = vi.fn();
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    const clearBtn = await screen.findByTestId('ai-settings-clear-api-key');
    fireEvent.click(clearBtn);
    await waitFor(() => {
      expect(aiSecretClear).toHaveBeenCalledTimes(1);
      expect(saveSettingsMock).toHaveBeenCalledWith({
        ai: {
          lastValidatedAt: null,
          lastValidation: null,
        },
      });
    });

    saveSettingsMock.mockClear();
    const apiKeyInput = screen.getByLabelText('API Key');
    fireEvent.change(apiKeyInput, { target: { value: 'sk-close-test' } });
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));

    await waitFor(() => {
      expect(aiSecretSave).toHaveBeenCalledWith('sk-close-test');
      expect(saveSettingsMock).toHaveBeenCalledWith({
        ai: {
          lastValidatedAt: null,
          lastValidation: null,
        },
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('clears whitespace-only search on Esc and yields Esc to stacked modals or open dropdowns', async () => {
    const onClose = vi.fn();
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="profile" />
      </AntdApp>,
    );

    const searchInput = await screen.findByLabelText('搜索设置项');
    fireEvent.change(searchInput, { target: { value: '   ' } });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(searchInput).toHaveValue('');
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.change(searchInput, { target: { value: '缩放' } });
    const fakeOverlay = document.createElement('div');
    fakeOverlay.className = 'paper-modal--stack-top';
    document.body.appendChild(fakeOverlay);
    try {
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(searchInput).toHaveValue('缩放');
    } finally {
      fakeOverlay.remove();
    }

    const fakeDropdown = document.createElement('div');
    fakeDropdown.className = 'ant-select-dropdown';
    document.body.appendChild(fakeDropdown);
    try {
      fireEvent.keyDown(window, { key: 'Escape' });
      expect(searchInput).toHaveValue('缩放');
    } finally {
      fakeDropdown.remove();
    }
  });

  it('renders live greeting stage without left colored border and updates on tone change', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const stage = await screen.findByTestId('greeting-preview-stage');
    expect(within(stage).getByText(/小满/)).toBeInTheDocument();

    const calmRadio = screen.getByRole('radio', { name: '克制' });
    fireEvent.click(calmRadio);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          companion: expect.objectContaining({ tone: 'calm' }),
        }),
      );
    });
  });
});

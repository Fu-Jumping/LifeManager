import { App as AntdApp } from 'antd';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeSettingsWithBase, normalizeSettings } from '../shared/settings';
import {
  getDirtyRendererState,
  resetExternalAgentLeaseStateForTests,
  setExternalAgentLeaseState,
} from '../services/externalAgentLeaseState';
import UserOptionsModal from './UserOptionsModal';

const { saveSettingsMock, settingsFixture } = vi.hoisted(() => {
  const settings: import('../types').AppSettings = {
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
      display: {
        clockMode: 'timer',
        clockHourCycle: '24h',
        showClockSeconds: false,
        fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
        timeSize: 'normal',
      },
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
  const state: { current: import('../types').AppSettings } = { current: settings };
  return {
    saveSettingsMock: vi.fn<(patch: import('../types').AppSettingsPatch) => Promise<ReturnType<typeof normalizeSettings>>>(),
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

const cloneBaseSettings = (): import('../types').AppSettings => ({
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
    display: {
      clockMode: 'timer',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: "'JetBrains Mono', 'Roboto Mono', monospace",
      timeSize: 'normal',
    },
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

    const slashTab = screen.getByRole('tab', { name: '/' });
    fireEvent.click(slashTab);
    await waitFor(() => {
      expect(sample).toHaveTextContent('示例：2026/12/24 · 21:30');
    });

    const chineseTile = screen.getByRole('radio', { name: /2026年12月24日/ });
    fireEvent.click(chineseTile);
    await waitFor(() => {
      expect(sample).toHaveTextContent('示例：2026年12月24日 · 21:30');
      expect(screen.getByRole('tab', { name: '/' })).toBeDisabled();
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
    expect(settingsFixture.current.ai.weeklyReflectionSchedule?.lastPromptedDate).toBe('2026-12-20');
  });

  it('persists cleared ai model and empty custom provider baseUrl cleanly through mergeSettingsWithBase and JSON round-trip (PR1-2)', async () => {
    saveSettingsMock.mockImplementation(async (patch) => {
      const merged = mergeSettingsWithBase(
        normalizeSettings(settingsFixture.current).settings,
        patch,
      );
      const roundTripped = normalizeSettings(JSON.parse(JSON.stringify(merged)));
      settingsFixture.current = roundTripped.settings;
      return roundTripped;
    });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="ai" />
      </AntdApp>,
    );

    const baseUrlInput = await screen.findByLabelText('AI Base URL');
    const modelInput = await screen.findByLabelText('AI Model');
    expect(baseUrlInput).toHaveValue('https://api.openai.com/v1');
    expect(modelInput).toHaveValue('gpt-4.1-mini');

    fireEvent.change(modelInput, { target: { value: '' } });
    fireEvent.change(baseUrlInput, { target: { value: '' } });

    await waitFor(() => {
      expect(settingsFixture.current.ai.model).toBeUndefined();
      expect(settingsFixture.current.ai.baseUrl).toBeUndefined();
      expect(modelInput).toHaveValue('');
      expect(baseUrlInput).toHaveValue('');
    }, { timeout: 2500 });

    const providerCombobox = screen.getByRole('combobox', { name: '提供商' });
    fireEvent.mouseDown(providerCombobox);
    fireEvent.click(await screen.findByText('自定义兼容接口'));

    await waitFor(() => {
      expect(settingsFixture.current.ai.providerPreset).toBe('custom-openai-compatible');
      expect(settingsFixture.current.ai.baseUrl).toBeUndefined();
      expect(settingsFixture.current.ai.model).toBeUndefined();
      expect(baseUrlInput).toHaveValue('');
      expect(modelInput).toHaveValue('');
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
    const clearConfirmModal = await screen.findByTestId('ai-settings-clear-api-key-modal');
    expect(aiSecretClear).not.toHaveBeenCalled();

    fireEvent.click(within(clearConfirmModal).getByTestId('ai-settings-clear-api-key-confirm'));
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
    // 关闭弹窗时未点「保存密钥」不得自动覆盖落盘，须弹未保存确认
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    const keepEditingBtn = await screen.findByRole('button', { name: '继续编辑' });
    expect(screen.getAllByText('密钥有未保存更改，是否直接关闭？').length).toBeGreaterThan(0);
    expect(aiSecretSave).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(keepEditingBtn);
    fireEvent.click(screen.getByTestId('ai-settings-save-api-key'));

    await waitFor(() => {
      expect(aiSecretSave).toHaveBeenCalledWith('sk-close-test', {
        providerPreset: 'openai',
        endpointKey: 'https://api.openai.com/v1',
      });
      expect(apiKeyInput).toHaveValue('');
      expect(saveSettingsMock).toHaveBeenCalledWith({
        ai: {
          lastValidatedAt: null,
          lastValidation: null,
        },
      });
    });

    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    await waitFor(() => {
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

    const calmTab = screen.getByRole('tab', { name: '克制' });
    fireEvent.click(calmTab);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          companion: expect.objectContaining({ tone: 'calm' }),
        }),
      );
    });
  });

  it('PR1-3 & PR1-10: settings-paper.css enforces [hidden] display:none, visible-sibling card borders, and real DSInput wrapper selectors', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const css = readFileSync('src/components/settings/settings-paper.css', 'utf8');

    expect(css).toMatch(/\.user-options-paper \[hidden\]\s*\{[^}]*display:\s*none !important/);
    expect(css).toContain('.set-card > :not([hidden]) ~ :not([hidden])');
    expect(css).toContain('.input-with-counter .lm-ds-input-wrap');
    expect(css).toContain('.input-with-eye .lm-ds-input-wrap');
    expect(css).not.toMatch(/\.input-with-(?:counter|eye)\s+\.lm-ds-input\s*\{/);
    expect(css).not.toContain('.mini-toggle-row:nth-child(odd)');
  });

  it('PR1-4: typing and clearing search does not reset activeTab back to initialTab', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const aiTab = await screen.findByRole('tab', { name: /AI 助手/ });
    const profileTab = screen.getByRole('tab', { name: /通用/ });
    fireEvent.click(aiTab);
    expect(aiTab).toHaveAttribute('aria-selected', 'true');

    const searchInput = screen.getByLabelText('搜索设置项');
    fireEvent.change(searchInput, { target: { value: '模型' } });
    await act(async () => {
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
    });
    expect(aiTab).toHaveAttribute('aria-selected', 'true');
    expect(profileTab).toHaveAttribute('aria-selected', 'false');

    fireEvent.change(searchInput, { target: { value: '' } });
    await act(async () => {
      await new Promise((resolve) => window.requestAnimationFrame(() => resolve(undefined)));
    });
    expect(aiTab).toHaveAttribute('aria-selected', 'true');
    expect(profileTab).toHaveAttribute('aria-selected', 'false');
  });

  it('PR1-6: external zoom updates do not poison lastCommittedSettingsRef with uncommitted edits', async () => {
    let zoomListener: ((payload: { factor: number; percent: number; silent?: boolean }) => void) | null = null;
    (window as { electronAPI?: unknown }).electronAPI = {
      getAppVersion: vi.fn(async () => '2.3.0'),
      getZoomFactor: vi.fn(async () => 1.1),
      setZoomFactor: vi.fn(async (f: number) => f),
      onZoomChanged: vi.fn((cb) => {
        zoomListener = cb;
        return () => { zoomListener = null; };
      }),
    };
    saveSettingsMock.mockRejectedValueOnce(new Error('disk error'));

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    expect(usernameInput).toHaveValue('小满');

    // Type optimistic edit (debounced), then receive external zoom change before save runs.
    fireEvent.change(usernameInput, { target: { value: '未提交昵称' } });
    expect(usernameInput).toHaveValue('未提交昵称');

    act(() => {
      zoomListener?.({ factor: 1.3, percent: 130 });
    });

    // When the pending save fails, username must revert to committed '小满' while keeping zoom 130%.
    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({ general: { username: '未提交昵称' } });
      expect(usernameInput).toHaveValue('小满');
    }, { timeout: 2500 });
    expect(screen.getByTestId('zoom-value-display')).toHaveTextContent('130%');
  });

  it('PR1-7: reverts webSearchConfig toggle on aiWebSearchSaveConfig failure so later saves do not mask it', async () => {
    const aiWebSearchSaveConfig = vi.fn().mockRejectedValueOnce(new Error('write failed'));
    (window as { electronAPI?: unknown }).electronAPI = {
      getAppVersion: vi.fn(async () => '2.3.0'),
      aiWebSearchReadConfig: vi.fn(async () => ({ enabled: false, provider: 'tavily', endpoint: '' })),
      aiSearchSecretReadStatus: vi.fn(async () => ({ hasKey: false, storageMode: 'safe-storage', canPersist: true, secretVersion: 0 })),
      aiWebSearchSaveConfig,
    };

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="ai" />
      </AntdApp>,
    );

    const webSearchSwitch = await screen.findByLabelText('启用联网搜索');
    expect(webSearchSwitch).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(webSearchSwitch);
    await waitFor(() => {
      expect(aiWebSearchSaveConfig).toHaveBeenCalledTimes(1);
      expect(webSearchSwitch).toHaveAttribute('aria-checked', 'false');
    });

    // Subsequent successful settings edit should keep webSearchSwitch reverted (false).
    const usernameInput = screen.getByLabelText('昵称');
    fireEvent.change(usernameInput, { target: { value: '新昵称' } });
    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({ general: { username: '新昵称' } });
    }, { timeout: 2500 });
    expect(webSearchSwitch).toHaveAttribute('aria-checked', 'false');
  });

  it('PR1-8: aborts connection validation when API key save fails and guards finalizeClose against concurrent re-entry', async () => {
    const aiSecretSave = vi.fn().mockRejectedValueOnce(new Error('keychain locked'));
    const aiValidateConnection = vi.fn();
    (window as { electronAPI?: unknown }).electronAPI = {
      getAppVersion: vi.fn(async () => '2.3.0'),
      aiSecretRead: vi.fn(async () => ({
        apiKey: null,
        status: { hasKey: false, storageMode: 'safe-storage', canPersist: true, secretVersion: 0 },
      })),
      aiSecretReadStatus: vi.fn(async () => ({
        hasKey: false,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 0,
      })),
      aiSecretSave,
      aiValidateConnection,
    };

    const onClose = vi.fn();
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    const apiKeyInput = await screen.findByLabelText('API Key');
    fireEvent.change(apiKeyInput, { target: { value: 'sk-fail-key' } });
    fireEvent.click(screen.getByTestId('ai-settings-validate-connection'));

    await waitFor(() => {
      expect(aiSecretSave).toHaveBeenCalledWith('sk-fail-key', {
        providerPreset: 'openai',
        endpointKey: 'https://api.openai.com/v1',
      });
    });
    expect(aiValidateConnection).not.toHaveBeenCalled();

    // Now start an async explicit save, resolve it, and double-click Close; onClose must only fire once.
    let resolveSave: ((v: unknown) => void) | null = null;
    aiSecretSave.mockImplementationOnce(
      () => new Promise((resolve) => { resolveSave = resolve; }),
    );
    fireEvent.change(apiKeyInput, { target: { value: 'sk-ok-key' } });
    fireEvent.click(screen.getByTestId('ai-settings-save-api-key'));

    await waitFor(() => {
      expect(aiSecretSave).toHaveBeenCalledWith('sk-ok-key', {
        providerPreset: 'openai',
        endpointKey: 'https://api.openai.com/v1',
      });
    });
    await act(async () => {
      resolveSave?.({ hasKey: true, storageMode: 'safe-storage', canPersist: true, secretVersion: 2 });
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(apiKeyInput).toHaveValue('');
    });

    const closeBtn = screen.getByRole('button', { name: '关闭弹窗' });
    fireEvent.click(closeBtn);
    fireEvent.click(closeBtn);
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('PR1-9: allows / search shortcut from radio/range controls, blocks / over stacked modal, and guards SettingsStepper IME Enter', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const searchInput = await screen.findByLabelText('搜索设置项');
    const calmRadio = screen.getByRole('tab', { name: '克制' });
    calmRadio.focus();
    fireEvent.keyDown(calmRadio, { key: '/' });
    expect(document.activeElement).toBe(searchInput);

    const volumeRange = screen.getByLabelText('提示音音量');
    volumeRange.focus();
    fireEvent.keyDown(volumeRange, { key: '/' });
    expect(document.activeElement).toBe(searchInput);

    // Stacked modal must block / from stealing focus behind it.
    calmRadio.focus();
    const fakeStacked = document.createElement('div');
    fakeStacked.className = 'paper-modal--stack-top';
    document.body.appendChild(fakeStacked);
    try {
      fireEvent.keyDown(calmRadio, { key: '/' });
      expect(document.activeElement).not.toBe(searchInput);
    } finally {
      fakeStacked.remove();
    }

    // SettingsStepper ignores Enter during IME composition (keyCode 229).
    saveSettingsMock.mockClear();
    const roundsInput = screen.getByLabelText('每组专注轮数');
    fireEvent.focus(roundsInput);
    fireEvent.keyDown(roundsInput, { key: 'Enter', keyCode: 229 });
    expect(saveSettingsMock).not.toHaveBeenCalled();
  });

  it('PR1-11: preserves displayed username during close fade-out instead of flashing to DEFAULT_SETTINGS', async () => {
    const { rerender } = render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    expect(usernameInput).toHaveValue('小满');

    rerender(
      <AntdApp>
        <UserOptionsModal visible={false} onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    // Immediately after visible becomes false (within the 560ms close fade-out), value must not snap to default '用户'.
    expect(screen.getByLabelText('昵称')).toHaveValue('小满');
  });

  it('EXT-15: reports renderer dirty state during autosave, suppresses duplicate lease toast, and closes cleanly after lease rollback', async () => {
    const leaseError = Object.assign(new Error('当前处于只读观战模式'), {
      code: 'EXTERNAL_WRITE_LEASE_ACTIVE',
    });
    saveSettingsMock.mockRejectedValueOnce(leaseError);

    const onClose = vi.fn();
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    expect(getDirtyRendererState().dirtySourceIds).not.toContain('settings-center');

    fireEvent.change(usernameInput, { target: { value: '租约冲突编辑' } });
    // Dirty during 350ms debounce window
    expect(getDirtyRendererState().dirtySourceIds).toContain('settings-center');

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({ general: { username: '租约冲突编辑' } });
      expect(usernameInput).toHaveValue('小满');
    }, { timeout: 2500 });

    // Dirty cleared after rollback
    expect(getDirtyRendererState().dirtySourceIds).not.toContain('settings-center');

    // No duplicate error toast emitted (only settings-save-status shows the error, no ant-message-error).
    expect(document.querySelector('.ant-message-error')).toBeNull();

    // Closing must succeed directly without showing a false "部分设置保存失败" confirm dialog.
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByText('部分设置保存失败，是否仍要关闭？')).not.toBeInTheDocument();
  });

  it('T13-01: prompts confirmation instead of silently closing when a prior autosave failed', async () => {
    saveSettingsMock.mockRejectedValue(new Error('disk write failed'));

    const onClose = vi.fn();
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    fireEvent.change(usernameInput, { target: { value: '保存失败昵称' } });

    // Wait for debounced autosave to fail and enter error state
    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({ general: { username: '保存失败昵称' } });
      expect(screen.getByTestId('settings-save-status')).toHaveAttribute('data-state', 'warn');
    }, { timeout: 2500 });

    // Clicking close while in error state must NOT silently close; it must ask confirmation
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    const stayBtn = await screen.findByRole('button', { name: '留下查看' });
    expect(stayBtn).toBeInTheDocument();
    expect(screen.getAllByText('部分设置保存失败，是否仍要关闭？').length).toBeGreaterThan(0);
    expect(onClose).not.toHaveBeenCalled();

    // Choosing "留下查看" keeps modal open
    fireEvent.click(stayBtn);
    await waitFor(() => {
      expect(onClose).not.toHaveBeenCalled();
      expect(screen.getByLabelText('昵称')).toBeInTheDocument();
    });
  });

  it('T13-01: prompts confirmation when flushPendingSaves fails on close and closes only after confirming', async () => {
    saveSettingsMock.mockRejectedValue(new Error('disk write failed'));

    const onClose = vi.fn();
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    fireEvent.change(usernameInput, { target: { value: '关闭前仍失败' } });
    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));

    const forceCloseBtn = await screen.findByRole('button', { name: '直接关闭' });
    expect(forceCloseBtn).toBeInTheDocument();
    expect(screen.getAllByText('部分设置保存失败，是否仍要关闭？').length).toBeGreaterThan(0);
    expect(onClose).not.toHaveBeenCalled();

    // Choosing "直接关闭" closes modal
    fireEvent.click(forceCloseBtn);
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  });

  it('T13-02: flushes sound volume slider draft when pressing Esc before pointerUp/blur and autosaves via debounce', async () => {
    const onClose = vi.fn();
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="profile" />
      </AntdApp>,
    );

    const volumeRange = await screen.findByLabelText('提示音音量');
    expect(volumeRange).toHaveValue('50');

    // Change slider without pointerUp/keyUp/blur, then immediately press Esc
    fireEvent.change(volumeRange, { target: { value: '82' } });
    expect(volumeRange).toHaveValue('82');

    fireEvent.keyDown(volumeRange, { key: 'Escape' });

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({
        focus: {
          sounds: { volume: 82 },
        },
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(settingsFixture.current.focus.sounds.volume).toBe(82);
  });

  it('T13-02: debounced autosave persists sound volume slider onChange even without release/blur', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const volumeRange = await screen.findByLabelText('提示音音量');
    fireEvent.change(volumeRange, { target: { value: '68' } });

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({
        focus: {
          sounds: { volume: 68 },
        },
      });
    }, { timeout: 2500 });
    expect(settingsFixture.current.focus.sounds.volume).toBe(68);
  });

  it('T13-09: re-verifies initial section scroll alignment after entrance settle and skips if user manually scrolled', async () => {
    const onClose = vi.fn();
    const { rerender } = render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="data" />
      </AntdApp>,
    );

    const scrollContainer = await screen.findByTestId('user-options-continuous-scroll');
    const dataSection = scrollContainer.querySelector('[data-user-options-section="data"]') as HTMLElement;
    expect(dataSection).not.toBeNull();

    let settled = false;
    let currentScrollTop = 0;
    Object.defineProperty(scrollContainer, 'scrollTop', {
      configurable: true,
      get: () => currentScrollTop,
      set: (val: number) => {
        currentScrollTop = val;
      },
    });
    const scrollToSpy = vi.fn((options?: ScrollToOptions | number) => {
      if (typeof options === 'object' && options !== null && typeof options.top === 'number') {
        currentScrollTop = options.top;
      }
    });
    scrollContainer.scrollTo = scrollToSpy as unknown as typeof scrollContainer.scrollTo;
    vi.spyOn(scrollContainer, 'getBoundingClientRect').mockReturnValue({
      top: 100,
      bottom: 700,
      left: 0,
      right: 600,
      width: 600,
      height: 600,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    });
    vi.spyOn(dataSection, 'getBoundingClientRect').mockImplementation(() => {
      const naturalTop = settled ? 720 : 600;
      return {
        top: 100 + naturalTop - currentScrollTop,
        bottom: 100 + naturalTop - currentScrollTop + 200,
        left: 0,
        right: 600,
        width: 600,
        height: 200,
        x: 0,
        y: 100 + naturalTop - currentScrollTop,
        toJSON: () => ({}),
      };
    });

    // Reopen to trigger initial anchor sequence with mocked geometry
    rerender(
      <AntdApp>
        <UserOptionsModal visible={false} onClose={onClose} initialTab="data" />
      </AntdApp>,
    );
    rerender(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="data" />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ top: 588, behavior: 'auto' }));
    });

    // Simulate modal entrance settle shifting the section down by 120px
    settled = true;
    await waitFor(() => {
      expect(scrollToSpy).toHaveBeenLastCalledWith(expect.objectContaining({ top: 708, behavior: 'auto' }));
    }, { timeout: 2000 });

    // Now reopen, let initial jump run, then simulate user manual scroll before settle
    settled = false;
    scrollToSpy.mockClear();
    rerender(
      <AntdApp>
        <UserOptionsModal visible={false} onClose={onClose} initialTab="data" />
      </AntdApp>,
    );
    rerender(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="data" />
      </AntdApp>,
    );

    await waitFor(() => {
      expect(scrollToSpy).toHaveBeenCalledWith(expect.objectContaining({ top: 588, behavior: 'auto' }));
    });
    const callsAfterInitial = scrollToSpy.mock.calls.length;
    currentScrollTop = 123;
    fireEvent.wheel(scrollContainer);
    fireEvent.scroll(scrollContainer);
    settled = true;

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 450));
    });
    expect(scrollToSpy).toHaveBeenCalledTimes(callsAfterInitial);
    expect(currentScrollTop).toBe(123);
  });

  it('T13-10: navigates to first/last matching visible item via Down/Up from search box or rail when active section is hidden', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const searchInput = await screen.findByLabelText('搜索设置项');
    const tablist = screen.getByRole('tablist', { name: '用户选项分区' });
    const displayTab = screen.getByRole('tab', { name: /外观/ });
    const aboutTab = screen.getByRole('tab', { name: /关于/ });

    // Search '默认' hides 'profile' (group 0 has 'display' & 'focus', group 2 has 'data' & 'about')
    fireEvent.change(searchInput, { target: { value: '默认' } });
    expect(screen.queryByRole('tab', { name: /通用/ })).not.toBeInTheDocument();

    // ArrowDown from search box lands on first visible item ('display')
    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: 'ArrowDown' });
    expect(displayTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(displayTab);

    // Reset back to 'profile' (hidden again by search) and test ArrowUp from search box -> lands on last ('about')
    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('tab', { name: /通用/ }));
    fireEvent.change(searchInput, { target: { value: '默认' } });
    searchInput.focus();
    fireEvent.keyDown(searchInput, { key: 'ArrowUp' });
    expect(aboutTab).toHaveAttribute('aria-selected', 'true');
    expect(document.activeElement).toBe(aboutTab);

    // Reset back to 'profile' (hidden again by search) and test ArrowDown / ArrowUp directly on rail
    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('tab', { name: /通用/ }));
    fireEvent.change(searchInput, { target: { value: '默认' } });
    fireEvent.keyDown(tablist, { key: 'ArrowDown' });
    expect(displayTab).toHaveAttribute('aria-selected', 'true');

    fireEvent.change(searchInput, { target: { value: '' } });
    fireEvent.click(screen.getByRole('tab', { name: /通用/ }));
    fireEvent.change(searchInput, { target: { value: '默认' } });
    fireEvent.keyDown(tablist, { key: 'ArrowUp' });
    expect(aboutTab).toHaveAttribute('aria-selected', 'true');
  });

  it('T14-09: never backfills plaintext API key and clears transient aiKeyDraft immediately in memory when closing the modal', async () => {
    const aiSecretRead = vi.fn(async () => ({
      apiKey: 'sk-transient-secret',
      status: {
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 1,
      },
    }));
    (window as { electronAPI?: unknown }).electronAPI = {
      getAppVersion: vi.fn(async () => '2.3.0'),
      aiSecretRead,
      aiSecretReadStatus: vi.fn(async () => ({
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 1,
      })),
    };

    const { rerender } = render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="ai" />
      </AntdApp>,
    );

    const apiKeyInput = await screen.findByLabelText('API Key');
    expect(apiKeyInput).toHaveValue('');
    expect(aiSecretRead).not.toHaveBeenCalled();

    fireEvent.change(apiKeyInput, { target: { value: 'sk-transient-secret' } });
    expect(apiKeyInput).toHaveValue('sk-transient-secret');

    rerender(
      <AntdApp>
        <UserOptionsModal visible={false} onClose={() => undefined} initialTab="ai" />
      </AntdApp>,
    );

    // Immediately on close (before 600ms fade-out reset), transient secret draft is wiped from memory
    expect(screen.getByLabelText('API Key')).toHaveValue('');
  });

  it('exposes journal template auto-apply toggle, search match, and template studio trigger in Display tab', async () => {
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => undefined} initialTab="display" />
      </AntdApp>,
    );

    const autoSwitch = await screen.findByTestId('settings-journal-template-auto-switch');
    expect(autoSwitch).toHaveAttribute('aria-checked', 'false');

    fireEvent.click(autoSwitch);
    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          dailySummary: expect.objectContaining({
            journalTemplates: expect.objectContaining({
              autoApplyOnNewDay: true,
              defaultTemplateId: expect.any(String),
            }),
          }),
        }),
      );
    });

    fireEvent.click(screen.getByTestId('settings-open-template-studio-btn'));
    expect(await screen.findByTestId('home-template-dialog')).toBeInTheDocument();
  });
});

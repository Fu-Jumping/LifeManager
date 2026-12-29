import React from 'react';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizePomodoroSettings } from '../../../shared/pomodoroSettings';
import { DEFAULT_SETTINGS, mergeSettingsWithBase } from '../../../shared/settings';
import { buildStartupSnapshot, buildStartupThemeSnapshot } from '../../../shared/startupTheme';
import { formatDate } from '../../../utils/dateFormatting';
import { SettingsStepper } from '../SettingsControls';
import UserOptionsFocusTab from '../UserOptionsFocusTab';
import UserOptionsScheduleTab from '../UserOptionsScheduleTab';

const fs = process.getBuiltinModule('fs');
const path = process.getBuiltinModule('path');

const mockDb = vi.hoisted(() => ({
  getDB: vi.fn(),
  clearAllData: vi.fn(),
  replaceAllData: vi.fn(),
  consumeLastDBCleanupWarnings: vi.fn().mockReturnValue([]),
}));

const mockSecretStore = vi.hoisted(() => ({
  read: vi.fn(),
  readStatus: vi.fn(),
  saveSecret: vi.fn(),
  clearSecret: vi.fn(),
}));

vi.mock('../../../services/db', async () => {
  const actual = await vi.importActual<typeof import('../../../services/db')>('../../../services/db');
  return {
    ...actual,
    getDB: mockDb.getDB,
    clearAllData: mockDb.clearAllData,
    replaceAllData: mockDb.replaceAllData,
    consumeLastDBCleanupWarnings: mockDb.consumeLastDBCleanupWarnings,
  };
});

vi.mock('../../../services/aiSecretStore', () => ({
  AI_SECRET_STATUS_CHANGED_EVENT: 'lifemanager:ai-secret-status-changed',
  aiSecretStore: mockSecretStore,
}));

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
  aiModelDiscoveryService: { listModels: vi.fn().mockResolvedValue({ ok: true, models: [], warnings: [] }) },
}));

vi.mock('../../../services/globalToast', () => ({
  showGlobalToast: vi.fn(),
}));

vi.mock('../../../hooks/useAphorism', () => ({
  useCoreSpirit: () => 'Keep going',
}));

vi.mock('../../../hooks/useTransientScrollbar', () => ({
  useTransientScrollbar: () => ({ scrollbarClassName: '' }),
}));

vi.mock('../../../utils/overlayVisibility', async () => {
  const actual = await vi.importActual<typeof import('../../../utils/overlayVisibility')>(
    '../../../utils/overlayVisibility',
  );
  return actual;
});

import UserOptionsModalContent from '../../UserOptionsModalContent';

const noopSearchState = {
  isSearching: false,
  query: '',
  totalMatches: 0,
  matchesSection: () => true,
  matchesGroup: () => true,
  matchesItem: () => true,
} as unknown as React.ComponentProps<typeof UserOptionsScheduleTab>['search'];

describe('Batch 3B AUD-219, AUD-257, AUD-270, AUD-281, AUD-298 (settings): Settings & theme contracts', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.getDB.mockResolvedValue({
      settings: structuredClone(DEFAULT_SETTINGS),
      tasks: [],
      journals: {},
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      countdowns: [],
      weeklyReviews: {},
      reflectionLetters: [],
      aiChatSessions: [],
      aiChatMessages: [],
      aiActionExecutions: [],
      aiClarificationStates: [],
      notesMeta: { docs: {} },
    });
    mockSecretStore.read.mockResolvedValue({
      status: {
        hasKey: true,
        storage: 'safeStorage',
        secretVersion: 1,
        updatedAt: '2026-12-26T00:00:00.000Z',
      },
      apiKey: 'sk-saved-secret',
    });
    mockSecretStore.readStatus.mockResolvedValue({
      hasKey: true,
      storage: 'safeStorage',
      secretVersion: 1,
      updatedAt: '2026-12-26T00:00:00.000Z',
    });
    Reflect.set(window, 'electronAPI', {
      ...((Reflect.get(window, 'electronAPI') as object | undefined) ?? {}),
      getAppVersion: vi.fn().mockResolvedValue('2.3.0'),
      saveSettings: vi.fn().mockResolvedValue({ success: true }),
      aiSecretReadStatus: vi.fn().mockResolvedValue({
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 1,
      }),
      aiWebSearchReadConfig: vi.fn().mockResolvedValue({
        enabled: true,
        provider: 'tavily',
        endpoint: '',
      }),
      aiSearchSecretReadStatus: vi.fn().mockResolvedValue({
        hasKey: false,
      }),
      setAIWebSearchConfig: vi.fn().mockResolvedValue({ success: true }),
      setAIWebSearchKey: vi.fn().mockResolvedValue({ success: true, hasKey: true }),
      clearAIWebSearchKey: vi.fn().mockResolvedValue({ success: true, hasKey: false }),
      subscribeExternalAgentLease: vi.fn(() => () => undefined),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    document.querySelectorAll('.batch3b-test-overlay').forEach((node) => node.remove());
  });

  it('AUD-219: rapid close and reopen (<560ms) resets sensitive AI visibility, modals, and web-search drafts', async () => {
    const { rerender } = render(
      React.createElement(
        AntdApp,
        null,
        React.createElement(UserOptionsModalContent, {
          visible: true,
          initialTab: 'ai',
          onClose: vi.fn(),
        }),
      ),
    );

    const clearBtn = await screen.findByTestId('ai-settings-clear-api-key');
    const apiKeyInput = screen.getByLabelText('API Key') as HTMLInputElement;
    expect(apiKeyInput.type).toBe('password');
    fireEvent.click(screen.getByRole('button', { name: '显示 API Key' }));
    expect(apiKeyInput.type).toBe('text');

    const tavilyKeyInput = await screen.findByTestId('ai-web-search-key') as HTMLInputElement;
    fireEvent.change(tavilyKeyInput, { target: { value: 'tvly-secret-draft' } });
    fireEvent.click(screen.getByRole('button', { name: '显示 Tavily API Key' }));
    expect(tavilyKeyInput.type).toBe('text');

    fireEvent.click(clearBtn);
    expect(await screen.findByTestId('ai-settings-clear-api-key-modal')).toBeInTheDocument();

    rerender(
      React.createElement(
        AntdApp,
        null,
        React.createElement(UserOptionsModalContent, {
          visible: false,
          initialTab: 'ai',
          onClose: vi.fn(),
        }),
      ),
    );

    rerender(
      React.createElement(
        AntdApp,
        null,
        React.createElement(UserOptionsModalContent, {
          visible: true,
          initialTab: 'ai',
          onClose: vi.fn(),
        }),
      ),
    );

    await waitFor(() => {
      const reopenedApiKey = screen.getByLabelText('API Key') as HTMLInputElement;
      const reopenedTavilyKey = screen.getByTestId('ai-web-search-key') as HTMLInputElement;
      expect(reopenedApiKey.type).toBe('password');
      expect(reopenedTavilyKey.value).toBe('');
      expect(reopenedTavilyKey.type).toBe('password');
      expect(screen.queryByTestId('ai-settings-clear-api-key-modal')).toBeNull();
    }, { timeout: 5000 });
  });

  it('AUD-257: mergeSettingsWithBase sanitizes corrupted enums/booleans, preserves empty username/signature, and formatDate falls back safely', () => {
    const merged = mergeSettingsWithBase(DEFAULT_SETTINGS, {
      general: {
        username: '',
        signature: '',
        greetings: { morning: '早安', invalid: 123 } as unknown as typeof DEFAULT_SETTINGS.general.greetings,
      },
      companion: {
        tone: 'sarcastic' as unknown as 'gentle',
        nameUsage: 'never' as unknown as 'balanced',
        useCustomName: 'yes' as unknown as boolean,
      },
      schedule: {
        dateFormat: 'INVALID/FMT' as unknown as 'YYYY-MM-DD',
        dateSeparator: '|' as unknown as '-',
      },
      focus: {
        allowManualEntry: 'nope' as unknown as boolean,
        display: {
          clockMode: 'analog' as unknown as 'timer',
          clockHourCycle: '48h' as unknown as '24h',
          timeSize: 'huge' as unknown as 'normal',
        },
      },
      interface: {
        closeAction: 'explode' as unknown as 'ask',
        showSplashScreen: '1' as unknown as boolean,
      },
      dailySummary: {
        sections: {
          sleep: 'true' as unknown as boolean,
          focus: false,
        } as unknown as typeof DEFAULT_SETTINGS.dailySummary.sections,
      },
    });

    expect(merged.general.username).toBe('');
    expect(merged.general.signature).toBe('');
    expect(merged.general.greetings).toEqual({ morning: '早安' });
    expect(merged.companion.tone).toBe('gentle');
    expect(merged.companion.nameUsage).toBe('balanced');
    expect(merged.companion.useCustomName).toBe(false);
    expect(merged.schedule.dateFormat).toBe('YYYY-MM-DD');
    expect(merged.schedule.dateSeparator).toBe('-');
    expect(merged.focus.allowManualEntry).toBe(true);
    expect(merged.focus.display?.clockMode).toBe('timer');
    expect(merged.focus.display?.clockHourCycle).toBe('24h');
    expect(merged.focus.display?.timeSize).toBe('normal');
    expect(merged.interface.closeAction).toBe('ask');
    expect(merged.interface.showSplashScreen).toBe(true);
    expect(merged.dailySummary.sections.sleep).toBe(true);
    expect(merged.dailySummary.sections.focus).toBe(false);

    const badFormatSettings = {
      ...DEFAULT_SETTINGS,
      schedule: {
        ...DEFAULT_SETTINGS.schedule,
        dateFormat: 'NOT_A_FORMAT' as unknown as 'YYYY-MM-DD',
        dateSeparator: '/' as const,
      },
    };
    expect(formatDate('2026-12-24', badFormatSettings)).toBe('2026/12/24');
  });

  it('AUD-257: normalizePomodoroSettings rounds fractional values and ScheduleTab exposes dayStartHour 0..12', () => {
    const normalized = normalizePomodoroSettings({ rounds: 4.6, shortBreakMinutes: 5.7 });
    expect(normalized.rounds).toBe(5);
    expect(normalized.shortBreakMinutes).toBe(6);

    const scheduleSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/settings/UserOptionsScheduleTab.tsx'),
      'utf8',
    );
    expect(scheduleSource).toMatch(/length:\s*13/);
  });

  it('AUD-257 & AUD-281: UserOptionsFocusTab preserves custom stepper mid-edit across preset values and allows editing daily reminder time', () => {
    const onCommit = vi.fn();
    const initialSettings = structuredClone(DEFAULT_SETTINGS);
    initialSettings.focus.defaultDuration = 30;

    const { rerender } = render(
      React.createElement(UserOptionsFocusTab, {
        settings: initialSettings,
        search: noopSearchState,
        onCommit,
      }),
    );

    const customInput = screen.getByLabelText('自定义专注时长（分钟）') as HTMLInputElement;
    fireEvent.focus(customInput);
    fireEvent.change(customInput, { target: { value: '25' } });

    const updatedSettings = structuredClone(initialSettings);
    updatedSettings.focus.defaultDuration = 25;
    rerender(
      React.createElement(UserOptionsFocusTab, {
        settings: updatedSettings,
        search: noopSearchState,
        onCommit,
      }),
    );

    expect(screen.getByLabelText('自定义专注时长（分钟）')).toBeInTheDocument();

    const timeInput = screen.getByLabelText('提醒时间') as HTMLInputElement;
    fireEvent.focus(timeInput);
    fireEvent.change(timeInput, { target: { value: '' } });
    expect(timeInput.value).toBe('');
    fireEvent.blur(timeInput);
    expect(timeInput.value).toBe('21:00');
  });

  it('AUD-281: SettingsStepper marks out-of-range/empty draft aria-invalid and only commits valid or blurred clamped values', () => {
    const onCommit = vi.fn();
    const StatefulStepper: React.FC = () => {
      const [val, setVal] = React.useState(25);
      return React.createElement(SettingsStepper, {
        id: 'test-stepper',
        value: val,
        min: 1,
        max: 360,
        ariaLabel: '测试步进器',
        decreaseLabel: '减少',
        increaseLabel: '增加',
        onCommit: (next, immediate) => {
          setVal(next);
          onCommit(next, immediate);
        },
      });
    };
    render(React.createElement(StatefulStepper));

    const input = screen.getByLabelText('测试步进器') as HTMLInputElement;
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '999' } });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(onCommit).not.toHaveBeenCalled();

    fireEvent.blur(input);
    expect(onCommit).toHaveBeenCalledWith(360, true);
    expect(input.value).toBe('360');
  });

  it('AUD-270: legacy startupTheme helpers keep stable outputs and carry @deprecated JSDoc annotations', () => {
    const snap = buildStartupThemeSnapshot('emerald', new Date(2026, 11, 26, 10, 0, 0));
    expect(snap.colorMode).toBe('light');
    expect(snap.backgroundColor).toBe('#FBF9F6');
    expect(buildStartupSnapshot('emerald', true).showSplashScreen).toBe(true);

    const source = fs.readFileSync(
      path.resolve(process.cwd(), 'src/shared/startupTheme.ts'),
      'utf8',
    );
    expect(source).toMatch(/@deprecated[\s\S]*buildStartupThemeSnapshot/);
    expect(source).toMatch(/@deprecated[\s\S]*buildStartupSnapshot/);
  });

  it('AUD-298: hasStackedOverlay ignores earlier hidden overlay nodes when a later visible overlay exists, and allows Esc when documentElement is focused', async () => {
    render(
      React.createElement(
        AntdApp,
        null,
        React.createElement(UserOptionsModalContent, {
          visible: true,
          initialTab: 'profile',
          onClose: vi.fn(),
        }),
      ),
    );

    const searchInput = await screen.findByLabelText('搜索设置项') as HTMLInputElement;
    fireEvent.change(searchInput, { target: { value: '番茄' } });
    expect(searchInput.value).toBe('番茄');

    const hiddenDropdown = document.createElement('div');
    hiddenDropdown.className = 'ant-select-dropdown ant-select-dropdown-hidden batch3b-test-overlay';
    hiddenDropdown.style.display = 'none';
    document.body.appendChild(hiddenDropdown);

    const visiblePopover = document.createElement('div');
    visiblePopover.className = 'ant-popover batch3b-test-overlay';
    visiblePopover.getBoundingClientRect = () => ({
      width: 120,
      height: 80,
      top: 10,
      left: 10,
      right: 130,
      bottom: 90,
      x: 10,
      y: 10,
      toJSON: () => ({}),
    });
    document.body.appendChild(visiblePopover);

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(searchInput.value).toBe('番茄');

    hiddenDropdown.remove();
    visiblePopover.remove();

    act(() => {
      document.documentElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
    });
    expect(searchInput.value).toBe('');
  });
});

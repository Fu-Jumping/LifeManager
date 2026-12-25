import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AISecretStatus } from '../shared/ai/providerTypes';
import UserOptionsAiTab from './settings/UserOptionsAiTab';
import {
  SLOW_AI_SETTINGS_TEST_TIMEOUT_MS,
  resetUserOptionsAiSettingsMocks,
  userOptionsAiSettingsMocks,
} from '../test/userOptionsAiSettingsMocks';
import {
  flushAiKeyAutosave,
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
  aiSecretSave: aiSecretSaveMock,
  aiSecretClear: aiSecretClearMock,
} = userOptionsAiSettingsMocks;

describe('UserOptionsModal AI settings - API Key 自动保存与回填', () => {
  beforeEach(() => {
    resetUserOptionsAiSettingsMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('auto-saves non-empty AI API key, does not auto-clear on empty draft, and clears only after explicit confirmation', async () => {
    const {
      apiKeyInput,
    } = await renderAiSettingsModal();

    fireEvent.change(apiKeyInput, {
      target: { value: ' sk-test-key ' },
    });
    await flushAiKeyAutosave();

    await waitFor(() => {
      expect(aiSecretSaveMock).toHaveBeenCalledWith(' sk-test-key ');
    });

    // Clearing the input draft must NOT auto-clear stored API key after 450ms
    fireEvent.change(apiKeyInput, {
      target: { value: '' },
    });
    await flushAiKeyAutosave();

    expect(aiSecretClearMock).not.toHaveBeenCalled();
    expect(await screen.findByTestId('ai-key-empty-draft-hint')).toBeInTheDocument();
    expect(screen.getByTestId('settings-save-status')).not.toHaveTextContent('密钥有未保存更改');

    // Explicit click on "清除" opens confirmation modal without clearing yet
    fireEvent.click(await screen.findByTestId('ai-settings-clear-api-key'));
    const clearConfirmModal = await screen.findByTestId('ai-settings-clear-api-key-modal');
    expect(aiSecretClearMock).not.toHaveBeenCalled();

    // Confirming clears stored key
    fireEvent.click(within(clearConfirmModal).getByTestId('ai-settings-clear-api-key-confirm'));
    await waitFor(() => {
      expect(aiSecretClearMock).toHaveBeenCalledTimes(1);
    });
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('reloads the saved API key draft when reopening the modal', async () => {
    aiSecretReadMock
      .mockResolvedValueOnce({
        apiKey: 'sk-existing-key',
        status: {
          hasKey: true,
          storageMode: 'safe-storage',
          canPersist: true,
          secretVersion: 3,
        },
      })
      .mockResolvedValueOnce({
        apiKey: 'sk-existing-key',
        status: {
          hasKey: true,
          storageMode: 'safe-storage',
          canPersist: true,
          secretVersion: 3,
        },
      });

    const onClose = vi.fn();
    const { rerender } = render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    expect(await screen.findByLabelText('API Key')).toHaveValue('sk-existing-key');

    rerender(
      <AntdApp>
        <UserOptionsModal visible={false} onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    rerender(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    expect(await screen.findByLabelText('API Key')).toHaveValue('sk-existing-key');
  });

  it('T13-02: reflects AI API Key draft, saving, just-saved, and save-error states in top save-status pill and confirms on close failure', async () => {
    let resolveSave: ((value: AISecretStatus) => void) | null = null;
    aiSecretSaveMock.mockImplementationOnce(
      () => new Promise<AISecretStatus>((resolve) => {
        resolveSave = resolve;
      }),
    );

    const onClose = vi.fn();
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    const apiKeyInput = await screen.findByLabelText('API Key');
    const statusPill = screen.getByTestId('settings-save-status');
    expect(statusPill).toHaveTextContent('已自动保存');

    // Unsaved draft must warn immediately instead of falsely showing "已自动保存"
    fireEvent.change(apiKeyInput, { target: { value: 'sk-draft-1' } });
    expect(statusPill).toHaveAttribute('data-state', 'warn');
    expect(statusPill).toHaveTextContent('密钥有未保存更改');

    // Once autosave kicks off, status transitions to saving
    await flushAiKeyAutosave();
    await waitFor(() => {
      expect(aiSecretSaveMock).toHaveBeenCalledWith('sk-draft-1');
    });
    expect(statusPill).toHaveTextContent('正在保存...');

    // When save resolves, status transitions to just-saved
    await act(async () => {
      resolveSave?.({
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 1,
      });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(statusPill).toHaveTextContent('已保存 · 刚刚');
    });

    // When AI API Key save fails, top pill shows error (not "已自动保存") and close prompts confirmation
    aiSecretSaveMock.mockRejectedValue(new Error('keychain locked'));
    fireEvent.change(apiKeyInput, { target: { value: 'sk-fail-key' } });
    expect(statusPill).toHaveTextContent('密钥有未保存更改');

    await flushAiKeyAutosave();
    await waitFor(() => {
      expect(statusPill).toHaveAttribute('data-state', 'warn');
      expect(statusPill).not.toHaveTextContent('已自动保存');
    });

    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    expect(await screen.findByRole('button', { name: '直接关闭' })).toBeInTheDocument();
    expect(screen.getAllByText('部分设置保存失败，是否仍要关闭？').length).toBeGreaterThan(0);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '直接关闭' }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('T14-09: requires explicit confirmation before clearing saved API Key and shows empty model/key hints', async () => {
    const onAiKeyClearClick = vi.fn();
    const onCommit = vi.fn();

    render(
      <AntdApp>
        <UserOptionsAiTab
          settings={{
            general: { username: 'User', theme: 'auto' },
            companion: {
              useCustomName: false,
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
            focus: {
              defaultDuration: 25,
              allowManualEntry: true,
              pomodoro: {
                enabled: false,
                rounds: 4,
                shortBreakMinutes: 5,
                longBreakMinutes: 15,
                sets: 1,
                autoStartNext: false,
              },
              sounds: { enabled: true, volume: 50 },
              display: {
                clockMode: 'timer',
                clockHourCycle: '24h',
                showClockSeconds: false,
                fontFamily: 'system-ui',
                timeSize: 'normal',
              },
            },
            notifications: {
              dailySummary: { enabled: true, time: '21:00' },
              focusReminder: { enabled: true, interval: 120 },
            },
            interface: { showSplashScreen: true, closeAction: 'ask' },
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
              providerPreset: 'deepseek',
              baseUrl: 'https://api.deepseek.com/v1',
              model: '',
              enableStreaming: true,
              allowWellnessWrites: true,
              replyLength: 'detailed',
            },
          }}
          webSearchConfig={{ enabled: false, provider: 'tavily', endpoint: '' }}
          search={{
            isSearching: false,
            query: '',
            matchedItemIds: new Set<string>(),
            matchedGroups: new Set<string>(),
            matchedSections: new Set(),
            totalMatches: 0,
            matchesSection: () => true,
            matchesGroup: () => true,
            matchesItem: () => true,
          }}
          aiSecretStatus={{
            hasKey: true,
            storageMode: 'safe-storage',
            canPersist: true,
            secretVersion: 1,
          }}
          aiKeyDraft=""
          aiSecretLoading={false}
          aiValidationLoading={false}
          aiValidationResult={null}
          aiModelDiscoveryLoading={false}
          aiModelDiscoveryResult={null}
          aiWebSearchKeyStatus={false}
          aiWebSearchKeyDraft=""
          aiWebSearchKeySaving={false}
          showWebSearchKey={false}
          onCommit={onCommit}
          onAiKeyDraftChange={vi.fn()}
          onAiKeySaveClick={vi.fn()}
          onAiKeyClearClick={onAiKeyClearClick}
          onAiKeyBlur={vi.fn()}
          onAiKeyPressEnter={vi.fn()}
          onValidateAiConnection={vi.fn()}
          onRefreshModels={vi.fn()}
          onAiProviderPresetChange={vi.fn()}
          onAiBaseUrlCommit={vi.fn()}
          onAiConfigFieldMutated={vi.fn()}
          onAiWebSearchKeyDraftChange={vi.fn()}
          onToggleShowWebSearchKey={vi.fn()}
          onSaveWebSearchKey={vi.fn()}
          onClearWebSearchKey={vi.fn()}
        />
      </AntdApp>,
    );

    expect(screen.getByTestId('ai-model-empty-hint')).toHaveTextContent('当前尚未选择或填写模型名称');
    expect(screen.getByTestId('ai-key-empty-draft-hint')).toHaveTextContent('不会自动删除本机密钥');

    // 点击清除后先弹出确认弹窗，点取消不清除
    fireEvent.click(screen.getByTestId('ai-settings-clear-api-key'));
    const confirmModal = await screen.findByTestId('ai-settings-clear-api-key-modal');
    expect(onAiKeyClearClick).not.toHaveBeenCalled();

    fireEvent.click(within(confirmModal).getByRole('button', { name: '取消' }));
    expect(onAiKeyClearClick).not.toHaveBeenCalled();

    // 再次点击清除并确认才真正触发清除
    fireEvent.click(screen.getByTestId('ai-settings-clear-api-key'));
    fireEvent.click(await screen.findByTestId('ai-settings-clear-api-key-confirm'));
    expect(onAiKeyClearClick).toHaveBeenCalledTimes(1);
  });
});

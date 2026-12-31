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
  aiSecretReadStatus: aiSecretReadStatusMock,
  aiSecretSave: aiSecretSaveMock,
  aiSecretClear: aiSecretClearMock,
} = userOptionsAiSettingsMocks;

describe('UserOptionsModal AI settings - API Key 显式保存与只写输入框', () => {
  beforeEach(() => {
    resetUserOptionsAiSettingsMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('saves AI API key only on explicit save click, clears draft after save, does not auto-clear on empty draft, and clears only after explicit confirmation', async () => {
    const {
      apiKeyInput,
    } = await renderAiSettingsModal();

    fireEvent.change(apiKeyInput, {
      target: { value: ' sk-test-key ' },
    });
    await flushAiKeyAutosave();
    expect(aiSecretSaveMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('ai-settings-save-api-key'));
    await waitFor(() => {
      expect(aiSecretSaveMock).toHaveBeenCalledWith(' sk-test-key ', {
        providerPreset: 'openai',
        endpointKey: 'https://api.openai.com/v1',
      });
    });

    // Write-only input: saved plaintext is NOT kept in the input value after save
    await waitFor(() => {
      expect(apiKeyInput).toHaveValue('');
    });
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

  it('shows masked status hint without hydrating plaintext API key when reopening the modal', async () => {
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      maskedHint: 'sk-••••key',
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 3,
    } as AISecretStatus);

    const onClose = vi.fn();
    const { rerender } = render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    const input1 = await screen.findByLabelText('API Key');
    expect(input1).toHaveValue('');
    expect(await screen.findByText(/sk-••••key/)).toBeInTheDocument();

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

    const input2 = await screen.findByLabelText('API Key');
    expect(input2).toHaveValue('');
    expect(await screen.findByText(/sk-••••key/)).toBeInTheDocument();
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

    // Explicit save click transitions to saving
    fireEvent.click(screen.getByTestId('ai-settings-save-api-key'));
    await waitFor(() => {
      expect(aiSecretSaveMock).toHaveBeenCalledWith('sk-draft-1', {
        providerPreset: 'openai',
        endpointKey: 'https://api.openai.com/v1',
      });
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

    fireEvent.click(screen.getByTestId('ai-settings-save-api-key'));
    await waitFor(() => {
      expect(statusPill).toHaveAttribute('data-state', 'warn');
      expect(statusPill).not.toHaveTextContent('已自动保存');
    });

    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    expect((await screen.findAllByText('密钥有未保存更改，是否直接关闭？')).length).toBeGreaterThan(0);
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
          aiWebSearchKeyStatus={{
            hasKey: false,
            storageMode: 'safe-storage',
            canPersist: true,
            secretVersion: 0,
          }}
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

  it('AI-045 & AI-131: uses persisted confirmedEndpoint on reopen, pauses autosave and prompts on close when unconfirmed, and warns on decryptFailed', async () => {
    const { aiListModels: aiListModelsMock } = userOptionsAiSettingsMocks;
    aiSecretReadStatusMock.mockResolvedValueOnce({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 5,
      confirmedEndpoint: {
        providerPreset: 'openai',
        endpointKey: 'https://relay.example.com/v1',
      },
    });
    const onClose = vi.fn();
    const { unmount } = render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    const apiKeyInput = await screen.findByLabelText('API Key');
    expect(await screen.findByTestId('ai-endpoint-key-confirm-hint')).toBeInTheDocument();
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    expect(aiListModelsMock).not.toHaveBeenCalled();

    // 未确认新端点时，输入草稿不触发自动保存，关闭弹窗需二次确认
    fireEvent.change(apiKeyInput, { target: { value: 'sk-new-openai-key' } });
    await flushAiKeyAutosave();
    expect(aiSecretSaveMock).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    expect((await screen.findAllByText('密钥有未保存更改，是否直接关闭？')).length).toBeGreaterThan(0);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));

    // 显式点击「保存密钥」后才带新端点绑定落盘
    fireEvent.click(screen.getByTestId('ai-settings-save-api-key'));
    await waitFor(() => {
      expect(aiSecretSaveMock).toHaveBeenCalledWith('sk-new-openai-key', {
        providerPreset: 'openai',
        endpointKey: 'https://api.openai.com/v1',
      });
    });
    unmount();

    // decryptFailed 场景显式给出温和提示而非「尚未保存 API Key」
    aiSecretReadStatusMock.mockResolvedValueOnce({
      hasKey: false,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 5,
      decryptFailed: true,
    });
    render(
      <AntdApp>
        <UserOptionsModal visible onClose={vi.fn()} initialTab="ai" />
      </AntdApp>,
    );
    expect(await screen.findByText(/暂时无法解密/)).toBeInTheDocument();
    expect(screen.queryByText('当前设备尚未保存 API Key。')).not.toBeInTheDocument();
  });

  it('passes active providerPreset when clearing API key and preserves other providers presetStatuses', async () => {
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      maskedHint: 'sk-••••oa',
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 2,
      confirmedEndpoint: {
        providerPreset: 'openai',
        endpointKey: 'https://api.openai.com/v1',
      },
      presetStatuses: {
        openai: {
          hasKey: true,
          maskedHint: 'sk-••••oa',
          storageMode: 'safe-storage',
          canPersist: true,
          secretVersion: 2,
          confirmedEndpoint: {
            providerPreset: 'openai',
            endpointKey: 'https://api.openai.com/v1',
          },
        },
        deepseek: {
          hasKey: true,
          maskedHint: 'sk-••••ds',
          storageMode: 'safe-storage',
          canPersist: true,
          secretVersion: 1,
          confirmedEndpoint: {
            providerPreset: 'deepseek',
            endpointKey: 'https://api.deepseek.com/v1',
          },
        },
      },
    } as AISecretStatus);

    await renderAiSettingsModal();
    expect(await screen.findByText(/sk-••••oa/)).toBeInTheDocument();

    // Clear OpenAI key -> must target 'openai' specifically
    fireEvent.click(await screen.findByTestId('ai-settings-clear-api-key'));
    const clearModal = await screen.findByTestId('ai-settings-clear-api-key-modal');
    fireEvent.click(within(clearModal).getByTestId('ai-settings-clear-api-key-confirm'));

    await waitFor(() => {
      expect(aiSecretClearMock).toHaveBeenCalledWith('openai');
    });

    // Switching to DeepSeek in the same modal session must still reflect DeepSeek's saved key status
    await openAiProviderDropdown();
    fireEvent.click(await screen.findByText('深度求索'));
    expect(await screen.findByText(/sk-••••ds/)).toBeInTheDocument();
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);
});

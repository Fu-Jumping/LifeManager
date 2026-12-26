import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  LAZY_TAB_TIMEOUT_MS,
  SLOW_AI_SETTINGS_TEST_TIMEOUT_MS,
  createModelDiscoveryResult,
  createValidationResult,
  resetUserOptionsAiSettingsMocks,
  userOptionsAiSettingsMocks,
} from '../test/userOptionsAiSettingsMocks';
import {
  expectAiModelFieldToContain,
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
  aiSecretRead: aiSecretReadMock,
  aiSecretReadStatus: aiSecretReadStatusMock,
  aiSecretSave: aiSecretSaveMock,
  aiSecretClear: aiSecretClearMock,
  aiListModels: aiListModelsMock,
  aiValidateConnection: aiValidateConnectionMock,
} = userOptionsAiSettingsMocks;

describe('UserOptionsModal AI settings - AUD-027 变更提供商或 Base URL 暂停自动拉取', () => {
  beforeEach(() => {
    resetUserOptionsAiSettingsMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not auto-fetch models when switching provider preset with saved key, clears stale state, and requires explicit refresh', async () => {
    aiSecretReadMock.mockResolvedValue({
      apiKey: 'sk-saved-openai',
      status: {
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 3,
      },
    });
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 3,
    });
    aiListModelsMock.mockResolvedValueOnce(createModelDiscoveryResult({
      message: 'openai-models-ready',
    }));
    aiValidateConnectionMock.mockResolvedValueOnce(createValidationResult({
      message: 'openai-validated',
    }));

    const { validateConnectionButton } = await renderAiSettingsModal();
    await expectAiModelFieldToContain('openai-models-ready');

    fireEvent.click(validateConnectionButton);
    expect(await screen.findByText('openai-validated')).toBeInTheDocument();

    aiListModelsMock.mockClear();
    aiListModelsMock.mockResolvedValueOnce(createModelDiscoveryResult({
      providerPreset: 'deepseek',
      normalizedBaseUrl: 'https://api.deepseek.com/v1',
      models: [{ id: 'deepseek-chat', label: 'deepseek-chat' }],
      message: 'deepseek-models-ready',
    }));

    await openAiProviderDropdown();
    fireEvent.click(await screen.findByText('深度求索'));

    await waitFor(() => {
      expect(screen.getByLabelText('AI Base URL')).toHaveValue('https://api.deepseek.com/v1');
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    expect(aiListModelsMock).not.toHaveBeenCalled();
    expect(screen.queryByText('openai-validated')).not.toBeInTheDocument();
    expect(screen.queryByText('openai-models-ready')).not.toBeInTheDocument();
    expect(await screen.findByTestId('ai-endpoint-key-confirm-hint')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '拉取列表' }));
    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledWith({
        providerPreset: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
      });
    });
    await expectAiModelFieldToContain('deepseek-models-ready');
    expect(screen.queryByTestId('ai-endpoint-key-confirm-hint')).not.toBeInTheDocument();
  });

  it('detects same-host Base URL path changes on immediate onPressEnter before autosave debounce and stops auto-fetching', async () => {
    aiSecretReadMock.mockResolvedValue({
      apiKey: 'sk-proxy-key',
      status: {
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 5,
      },
    });
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 5,
    });
    aiListModelsMock.mockResolvedValueOnce(createModelDiscoveryResult({
      message: 'initial-openai-ready',
    }));

    const { baseUrlInput } = await renderAiSettingsModal();
    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledTimes(1);
    });

    // Confirm a custom proxy URL first via explicit refresh
    aiListModelsMock.mockResolvedValueOnce(createModelDiscoveryResult({
      normalizedBaseUrl: 'https://proxy.example.com/team-a/v1',
      message: 'team-a-ready',
    }));
    fireEvent.change(baseUrlInput, {
      target: { value: 'https://proxy.example.com/team-a/v1' },
    });
    fireEvent.click(screen.getByRole('button', { name: '拉取列表' }));
    await expectAiModelFieldToContain('team-a-ready');

    aiListModelsMock.mockClear();

    // Now edit ONLY the path on the same host and press Enter immediately (before autosave debounce)
    fireEvent.change(baseUrlInput, {
      target: { value: 'https://proxy.example.com/team-b/v1' },
    });
    fireEvent.keyDown(baseUrlInput, { key: 'Enter', code: 'Enter', charCode: 13 });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });

    expect(aiListModelsMock).not.toHaveBeenCalled();
    expect(await screen.findByTestId('ai-endpoint-key-confirm-hint')).toBeInTheDocument();

    // Saving a new API key explicitly confirms the new endpoint and runs model discovery
    aiSecretSaveMock.mockResolvedValueOnce({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 6,
    });
    aiListModelsMock.mockResolvedValueOnce(createModelDiscoveryResult({
      normalizedBaseUrl: 'https://proxy.example.com/team-b/v1',
      models: [{ id: 'team-b-model', label: 'team-b-model' }],
      message: 'team-b-ready',
    }));

    const apiKeyInput = screen.getByLabelText('API Key');
    fireEvent.change(apiKeyInput, { target: { value: 'sk-team-b-new-key' } });
    fireEvent.keyDown(apiKeyInput, { key: 'Enter', code: 'Enter', charCode: 13 });

    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledWith({
        providerPreset: 'openai',
        baseUrl: 'https://proxy.example.com/team-b/v1',
      });
    });
    await expectAiModelFieldToContain('team-b-ready');
    expect(screen.queryByTestId('ai-endpoint-key-confirm-hint')).not.toBeInTheDocument();
  });

  it('resets endpoint confirmation state when clearing key or reopening the modal', async () => {
    aiSecretReadMock.mockResolvedValue({
      apiKey: 'sk-open-key',
      status: {
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 7,
      },
    });
    aiSecretReadStatusMock.mockResolvedValue({
      hasKey: true,
      storageMode: 'safe-storage',
      canPersist: true,
      secretVersion: 7,
    });
    aiListModelsMock.mockResolvedValue(createModelDiscoveryResult());

    const onClose = vi.fn();
    const { rerender } = render(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    const baseUrlInput = await screen.findByLabelText('AI Base URL', undefined, {
      timeout: LAZY_TAB_TIMEOUT_MS,
    });
    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledTimes(1);
    });

    // Trigger endpoint warning
    fireEvent.change(baseUrlInput, {
      target: { value: 'https://unconfirmed.example.com/v1' },
    });
    fireEvent.blur(baseUrlInput);
    expect(await screen.findByTestId('ai-endpoint-key-confirm-hint')).toBeInTheDocument();

    // Clearing the key clears the endpoint-confirm warning
    fireEvent.click(screen.getByTestId('ai-settings-clear-api-key'));
    const confirmClearBtn = await screen.findByRole('button', { name: /确认清除|确认/ });
    fireEvent.click(confirmClearBtn);

    await waitFor(() => {
      expect(aiSecretClearMock).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId('ai-endpoint-key-confirm-hint')).not.toBeInTheDocument();
    });

    // Reopening the modal with a new saved key auto-discovers cleanly on the current endpoint
    aiListModelsMock.mockClear();
    rerender(
      <AntdApp>
        <UserOptionsModal visible={false} onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    rerender(
      <AntdApp>
        <UserOptionsModal visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );
    await screen.findByLabelText('AI Base URL', undefined, {
      timeout: LAZY_TAB_TIMEOUT_MS,
    });
    await waitFor(() => {
      expect(aiListModelsMock).toHaveBeenCalledTimes(1);
    });
    expect(screen.queryByTestId('ai-endpoint-key-confirm-hint')).not.toBeInTheDocument();
  });
});

import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

vi.mock('../services/syncManager', async () => {
  const { createSyncManagerMock } = await import('../test/userOptionsAiSettingsMocks');
  return createSyncManagerMock();
});

vi.mock('../services/db', async () => {
  const { createDbModuleMock } = await import('../test/userOptionsAiSettingsMocks');
  return createDbModuleMock();
});

vi.mock('../services/deviceDiagnostics', async () => {
  const { createDeviceDiagnosticsMock } = await import('../test/userOptionsAiSettingsMocks');
  return createDeviceDiagnosticsMock();
});

vi.mock('../services/authSessionStore', async () => {
  const { createAuthSessionStoreMock } = await import('../test/userOptionsAiSettingsMocks');
  return createAuthSessionStoreMock();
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

  it('auto-saves and clears the local AI API key through preload APIs', async () => {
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

    fireEvent.change(apiKeyInput, {
      target: { value: '' },
    });
    await flushAiKeyAutosave();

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
});

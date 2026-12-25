import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

  it('T13-02: reflects AI API Key draft, saving, just-saved, and save-error states in top save-status pill and confirms on close failure', async () => {
    let resolveSave: ((value: unknown) => void) | null = null;
    aiSecretSaveMock.mockImplementationOnce(
      () => new Promise((resolve) => {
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
});

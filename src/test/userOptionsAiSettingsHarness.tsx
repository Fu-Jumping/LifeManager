import { act, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { expect, vi } from 'vitest';
import UserOptionsModal from '../components/UserOptionsModal';
import '../components/settings/UserOptionsAiTab';
import { LAZY_TAB_TIMEOUT_MS } from './userOptionsAiSettingsMocks';

// 8 路并发跑重型弹窗时，默认 1s 的异步等待容易受整机负载波动影响；
// 这里只放宽本组检查的等待上限，不改变任何行为断言。
configure({ asyncUtilTimeout: 5000 });

export const renderUserOptionsModal = (initialTab: string) => render(
  <AntdApp>
    <UserOptionsModal visible onClose={() => {}} initialTab={initialTab} />
  </AntdApp>,
);

export const renderAiSettingsModal = async () => {
  renderUserOptionsModal('ai');

  const baseUrlInput = await screen.findByLabelText('AI Base URL', undefined, {
    timeout: LAZY_TAB_TIMEOUT_MS,
  });

  return {
    baseUrlInput,
    modelInput: screen.getByLabelText('AI Model'),
    streamingToggle: screen.getByLabelText('启用流式输出'),
    validateConnectionButton: screen.getByTestId('ai-settings-validate-connection'),
    apiKeyInput: screen.getByLabelText('API Key'),
    allowWellnessWritesSwitch: screen.getByLabelText('允许 AI 写入健康记录'),
  };
};

export const getAiModelFormItem = () => screen.getByTestId('ai-model-field');

export const expectAiModelFieldToContain = async (text: string) => {
  await waitFor(() => {
    expect(getAiModelFormItem().textContent ?? '').toContain(text);
  });
};

export const expectAiModelFieldNotToContain = async (text: string) => {
  await waitFor(() => {
    expect(getAiModelFormItem().textContent ?? '').not.toContain(text);
  });
};

export const flushAiKeyAutosave = async () => {
  vi.useFakeTimers();
  try {
    await act(async () => {
      vi.advanceTimersByTime(600);
    });
  } finally {
    vi.useRealTimers();
  }
};

export const flushSettingsAutosave = async () => {
  vi.useFakeTimers();
  try {
    await act(async () => {
      vi.advanceTimersByTime(500);
    });
  } finally {
    vi.useRealTimers();
  }
};

export const openAiProviderDropdown = async () => {
  const providerItem = await screen.findByTestId('ai-provider-field');
  fireEvent.mouseDown(within(providerItem).getByRole('combobox'));
};

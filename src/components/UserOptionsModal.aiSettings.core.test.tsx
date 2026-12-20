import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SLOW_AI_SETTINGS_TEST_TIMEOUT_MS,
  resetUserOptionsAiSettingsMocks,
  userOptionsAiSettingsMocks,
} from '../test/userOptionsAiSettingsMocks';
import { renderAiSettingsModal } from '../test/userOptionsAiSettingsHarness';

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
  saveSettings: saveSettingsMock,
  aiSearchSecretSave: aiSearchSecretSaveMock,
  aiWebSearchSaveConfig: aiWebSearchSaveConfigMock,
} = userOptionsAiSettingsMocks;

describe('UserOptionsModal AI settings - 基础读写保存', () => {
  beforeEach(() => {
    resetUserOptionsAiSettingsMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads and saves AI provider settings through the device-local settings path', async () => {
    const {
      baseUrlInput,
      modelInput,
      streamingToggle,
      saveSettingsButton,
    } = await renderAiSettingsModal();

    expect(baseUrlInput).toHaveValue('https://api.openai.com/v1');
    expect(modelInput).toHaveValue('gpt-4.1-mini');
    expect(streamingToggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByTestId('ai-settings-save-api-key')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-settings-clear-api-key')).not.toBeInTheDocument();
    expect(screen.getByText('提供商')).toBeInTheDocument();

    fireEvent.change(baseUrlInput, {
      target: { value: ' https://api.deepseek.com/ ' },
    });
    fireEvent.change(modelInput, {
      target: { value: 'deepseek-chat' },
    });
    fireEvent.click(streamingToggle);
    fireEvent.click(saveSettingsButton);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            providerPreset: 'openai',
            baseUrl: ' https://api.deepseek.com/ ',
            model: 'deepseek-chat',
            enableStreaming: true,
          }),
        }),
      );
    });
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('persists the AI wellness write switch as a device-local setting', async () => {
    const { allowWellnessWritesSwitch, saveSettingsButton } = await renderAiSettingsModal();

    expect(allowWellnessWritesSwitch).toBeChecked();

    fireEvent.click(allowWellnessWritesSwitch);
    fireEvent.click(saveSettingsButton);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            allowWellnessWrites: false,
            replyLength: 'detailed',
          }),
        }),
      );
    });
  });

  it('persists default replyLength when changed in global AI settings', async () => {
    const { saveSettingsButton } = await renderAiSettingsModal();
    const replyLengthSelect = screen.getByTestId('ai-settings-reply-length');
    expect(replyLengthSelect).toBeInTheDocument();

    const combobox = replyLengthSelect.querySelector('[role="combobox"]') as HTMLElement;
    fireEvent.mouseDown(combobox);
    const conciseOption = await screen.findByText('简洁（2～4 句自然口语直达重点）');
    fireEvent.click(conciseOption);
    fireEvent.click(saveSettingsButton);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            replyLength: 'concise',
          }),
        }),
      );
    });
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('persists the web search config and API key through the device-local slots', async () => {
    const { saveSettingsButton } = await renderAiSettingsModal();

    // 配置面渲染（中文文案过渲染 Gate 的可访问名）。
    const enabledSwitch = screen.getByLabelText('启用联网搜索');
    expect(enabledSwitch).toHaveAttribute('aria-checked', 'false');
    const endpointInput = screen.getByLabelText('Tavily 接口地址');
    expect(endpointInput).toHaveValue('');
    expect(screen.getByLabelText('Tavily API Key')).toBeInTheDocument();

    // 保存密钥按钮在空输入时应禁用，输入后可保存并显示独立清除按钮
    const saveKeyBtn = screen.getByTestId('ai-web-search-key-save');
    expect(saveKeyBtn).toBeDisabled();
    expect(screen.queryByTestId('ai-web-search-key-clear')).not.toBeInTheDocument();

    // 开启联网搜索 + 填 endpoint + 保存密钥。
    fireEvent.click(enabledSwitch);
    fireEvent.change(endpointInput, {
      target: { value: 'https://tavily.example.com/search' },
    });
    fireEvent.change(screen.getByLabelText('Tavily API Key'), {
      target: { value: 'tvly-test-key' },
    });
    expect(saveKeyBtn).not.toBeDisabled();
    fireEvent.click(saveKeyBtn);

    await waitFor(() => {
      expect(aiSearchSecretSaveMock).toHaveBeenCalledWith('tvly-test-key');
    });
    expect(await screen.findByTestId('ai-web-search-key-clear')).toBeInTheDocument();

    // 保存设置：配置写入设备本地配置槽（不进 settings JSON）。
    fireEvent.click(saveSettingsButton);
    await waitFor(() => {
      expect(aiWebSearchSaveConfigMock).toHaveBeenCalledWith({
        enabled: true,
        provider: 'tavily',
        endpoint: 'https://tavily.example.com/search',
      });
    });
    expect(saveSettingsMock).toHaveBeenCalled();
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('mounts ExternalAgentStatusPanel below connection card and lazily opens ExternalAgentHubModal', async () => {
    const existingApi = (window as { electronAPI?: Record<string, unknown> }).electronAPI ?? {};
    (window as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...existingApi,
      externalAgentGetStatus: vi.fn(async () => ({
        running: true,
        mode: 'gui',
        host: '127.0.0.1',
        port: 43120,
        protocolVersion: '2025-11-25',
        startedAt: '2026-12-18T08:00:00.000Z',
        idleTimeoutMs: 300_000,
        leaseState: {
          mode: 'idle',
          leaseId: null,
          batchId: null,
          clientId: null,
          clientDisplayName: null,
          currentActionSummary: null,
          startedAt: null,
          lastHeartbeatAt: null,
          expiresAt: null,
          readCountActive: 0,
          deferredFocusCount: 0,
          deferredFocusItems: [],
          dirtySourceIds: [],
          lastError: null,
        },
        clientPolicies: {
          antigravity: {
            clientId: 'antigravity',
            enabled: true,
            scope: 'write_r2_trusted_snapshot',
            updatedAt: '2026-12-18T08:00:00.000Z',
          },
          codex: {
            clientId: 'codex',
            enabled: true,
            scope: 'write_r1',
            updatedAt: '2026-12-18T08:00:00.000Z',
          },
          claude: {
            clientId: 'claude',
            enabled: true,
            scope: 'read',
            updatedAt: '2026-12-18T08:00:00.000Z',
          },
          workbuddy: {
            clientId: 'workbuddy',
            enabled: true,
            scope: 'write_r2_trusted_snapshot',
            updatedAt: '2026-12-18T08:00:00.000Z',
          },
          zcode: {
            clientId: 'zcode',
            enabled: true,
            scope: 'read',
            updatedAt: '2026-12-18T08:00:00.000Z',
          },
        },
        recentBatches: [],
        recentAuditEntries: [],
      })),
      externalAgentGenerateClientConfig: vi.fn(async ({ clientId }: { clientId: string }) => ({
        clientId,
        displayName: clientId,
        scope: 'write_r2_trusted_snapshot',
        group: 'all',
        format: 'json',
        fileName: `${clientId}.json`,
        targetPathHint: `~/.config/${clientId}.json`,
        content: `{"client":"${clientId}"}`,
      })),
      externalAgentListAuditBatches: vi.fn(async () => []),
      externalAgentSubscribeLeaseState: vi.fn(() => () => undefined),
      externalAgentSubscribeHubUpdated: vi.fn(() => () => undefined),
    };

    await renderAiSettingsModal();

    const statusPanel = await screen.findByTestId('external-agent-status-panel');
    expect(statusPanel).toBeInTheDocument();
    expect(statusPanel).toHaveTextContent('外部桌面 AI 协同');
    expect(await within(statusPanel).findByText('在线')).toBeInTheDocument();

    // 验证协同中心弹窗在点击前处于懒加载未挂载状态
    expect(screen.queryByTestId('external-agent-hub-modal')).not.toBeInTheDocument();

    fireEvent.click(within(statusPanel).getByRole('button', { name: '打开协同中心' }));

    const hubModal = await screen.findByTestId('external-agent-hub-modal');
    expect(hubModal).toBeInTheDocument();
    expect(within(hubModal).getByText('外部桌面 AI 协同中心')).toBeInTheDocument();
    expect(within(hubModal).getByRole('tab', { name: '客户端权限' })).toBeInTheDocument();
    expect(within(hubModal).getByRole('tab', { name: '实时观战' })).toBeInTheDocument();
    expect(within(hubModal).getByRole('tab', { name: '审计与撤销' })).toBeInTheDocument();

    fireEvent.click(within(hubModal).getByRole('button', { name: '关闭' }));
    await waitFor(() => {
      const dialog = screen.queryByTestId('external-agent-hub-modal');
      if (dialog) {
        expect(dialog).not.toBeVisible();
      }
    });
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);
});

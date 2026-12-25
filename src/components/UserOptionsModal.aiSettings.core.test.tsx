import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SLOW_AI_SETTINGS_TEST_TIMEOUT_MS,
  resetUserOptionsAiSettingsMocks,
  userOptionsAiSettingsMocks,
} from '../test/userOptionsAiSettingsMocks';
import { flushSettingsAutosave, renderAiSettingsModal } from '../test/userOptionsAiSettingsHarness';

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

describe('UserOptionsModal AI settings - 基础读写与自动保存', () => {
  beforeEach(() => {
    resetUserOptionsAiSettingsMocks();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads and auto-saves AI provider settings through the device-local settings path', async () => {
    const { baseUrlInput, modelInput, streamingToggle } = await renderAiSettingsModal();

    expect(baseUrlInput).toHaveValue('https://api.openai.com/v1');
    expect(modelInput).toHaveValue('gpt-4.1-mini');
    expect(streamingToggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByTestId('ai-settings-save-api-key')).toBeInTheDocument();
    expect(screen.getByText('提供商')).toBeInTheDocument();

    fireEvent.change(baseUrlInput, {
      target: { value: ' https://api.deepseek.com/ ' },
    });
    fireEvent.change(modelInput, {
      target: { value: 'deepseek-chat' },
    });
    fireEvent.click(streamingToggle);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            baseUrl: ' https://api.deepseek.com/ ',
            model: 'deepseek-chat',
            enableStreaming: true,
          }),
        }),
      );
    });
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('auto-persists the AI wellness write switch as a device-local setting', async () => {
    const { allowWellnessWritesSwitch } = await renderAiSettingsModal();

    expect(allowWellnessWritesSwitch).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(allowWellnessWritesSwitch);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          ai: expect.objectContaining({
            allowWellnessWrites: false,
          }),
        }),
      );
    });
  });

  it('persists default replyLength when changed via segmented radio', async () => {
    await renderAiSettingsModal();
    const replyLengthGroup = screen.getByTestId('ai-settings-reply-length');
    expect(replyLengthGroup).toBeInTheDocument();

    const conciseTab = within(replyLengthGroup).getByRole('tab', { name: '简洁' });
    fireEvent.click(conciseTab);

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

  it('progressively reveals web search fields and persists config and API key', async () => {
    await renderAiSettingsModal();

    const enabledSwitch = screen.getByLabelText('启用联网搜索');
    expect(enabledSwitch).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByLabelText('Tavily API Key')).not.toBeInTheDocument();

    fireEvent.click(enabledSwitch);

    const endpointInput = await screen.findByLabelText('Tavily 接口地址');
    expect(endpointInput).toHaveValue('');
    expect(screen.getByLabelText('Tavily API Key')).toBeInTheDocument();

    const saveKeyBtn = screen.getByTestId('ai-web-search-key-save');
    expect(saveKeyBtn).toBeDisabled();
    expect(screen.queryByTestId('ai-web-search-key-clear')).not.toBeInTheDocument();

    fireEvent.change(endpointInput, {
      target: { value: 'https://tavily.example.com/search' },
    });
    await flushSettingsAutosave();

    await waitFor(() => {
      expect(aiWebSearchSaveConfigMock).toHaveBeenCalledWith({
        enabled: true,
        provider: 'tavily',
        endpoint: 'https://tavily.example.com/search',
      });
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
  }, SLOW_AI_SETTINGS_TEST_TIMEOUT_MS);

  it('mounts ExternalAgentStatusPanel with external heading and lazily opens ExternalAgentHubModal', async () => {
    const existingApi = (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI ?? {};
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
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
          antigravity: { clientId: 'antigravity', enabled: true, scope: 'write_r2_trusted_snapshot', updatedAt: '2026-12-18T08:00:00.000Z' },
          codex: { clientId: 'codex', enabled: true, scope: 'write_r1', updatedAt: '2026-12-18T08:00:00.000Z' },
          claude: { clientId: 'claude', enabled: true, scope: 'read', updatedAt: '2026-12-18T08:00:00.000Z' },
          workbuddy: { clientId: 'workbuddy', enabled: true, scope: 'write_r2_trusted_snapshot', updatedAt: '2026-12-18T08:00:00.000Z' },
          zcode: { clientId: 'zcode', enabled: true, scope: 'read', updatedAt: '2026-12-18T08:00:00.000Z' },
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

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchDBUpdated } from '../services/dbEvents';
import {
  SLOW_AI_SETTINGS_TEST_TIMEOUT_MS,
  resetUserOptionsAiSettingsMocks,
  userOptionsAiSettingsMocks,
} from '../test/userOptionsAiSettingsMocks';
import UserOptionsModalContent from './UserOptionsModalContent';

const {
  clearAllDataMock,
  replaceAllDataMock,
  getDBMock,
} = vi.hoisted(() => ({
  clearAllDataMock: vi.fn(async () => ({})),
  replaceAllDataMock: vi.fn(async () => ({})),
  getDBMock: vi.fn(),
}));

vi.mock('../commands/settings', async () => {
  const { createSettingsCommandsMock } = await import('../test/userOptionsAiSettingsMocks');
  return createSettingsCommandsMock();
});

vi.mock('../services/db', async () => {
  const { createDbModuleMock } = await import('../test/userOptionsAiSettingsMocks');
  const base = createDbModuleMock();
  getDBMock.mockImplementation(base.getDB);
  return {
    ...base,
    getDB: getDBMock,
    clearAllData: clearAllDataMock,
    replaceAllData: replaceAllDataMock,
  };
});

vi.mock('./settings/UserOptionsDisplayTab', () => ({ default: () => <div data-testid="mock-display-tab" /> }));
vi.mock('./settings/UserOptionsFocusTab', () => ({ default: () => <div data-testid="mock-focus-tab" /> }));
vi.mock('./settings/UserOptionsAboutTab', () => ({ default: () => <div data-testid="mock-about-tab" /> }));

vi.setConfig({ testTimeout: SLOW_AI_SETTINGS_TEST_TIMEOUT_MS });

const {
  saveSettings: saveSettingsMock,
  aiSecretSave: aiSecretSaveMock,
  aiValidateConnection: aiValidateConnectionMock,
  aiWebSearchSaveConfig: aiWebSearchSaveConfigMock,
  aiSearchSecretSave: aiSearchSecretSaveMock,
} = userOptionsAiSettingsMocks;

describe('UserOptionsModalContent shell fixes (SHELL-04/05/06/07)', () => {
  beforeEach(() => {
    resetUserOptionsAiSettingsMocks();
    clearAllDataMock.mockReset();
    clearAllDataMock.mockResolvedValue({});
    replaceAllDataMock.mockReset();
    replaceAllDataMock.mockResolvedValue({});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('SHELL-04: syncs background DB_UPDATED_EVENT settings updates so save does not overwrite weeklyReflectionSchedule or uiZoomFactor', async () => {
    const dbData = await getDBMock();
    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    expect(usernameInput).toHaveValue('User');

    // 模拟后台写入了 weeklyReflectionSchedule 与 uiZoomFactor
    const updatedSettings = {
      ...dbData.settings,
      interface: {
        ...dbData.settings.interface,
        uiZoomFactor: 1.25,
      },
      ai: {
        ...dbData.settings.ai,
        weeklyReflectionSchedule: {
          enabled: true,
          weekday: 0,
          hour: 20,
          lastPromptedDate: '2026-04-19',
        },
      },
    };

    act(() => {
      dispatchDBUpdated('settings', updatedSettings);
    });

    // 用户仅修改了本地昵称（局部脏改），未改 uiZoomFactor
    fireEvent.change(usernameInput, { target: { value: 'NewUser' } });
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          general: expect.objectContaining({ username: 'NewUser' }),
          interface: expect.objectContaining({ uiZoomFactor: 1.25 }),
          ai: expect.objectContaining({
            weeklyReflectionSchedule: expect.objectContaining({
              enabled: true,
              lastPromptedDate: '2026-04-19',
            }),
          }),
        }),
      );
    });
  });

  it('SHELL-05: serializes AI API key writes without dropping updates and flushes pending key before connection validation', async () => {
    let resolveFirstSave: ((value: any) => void) | null = null;
    const savedKeys: string[] = [];

    aiSecretSaveMock.mockImplementation((key: string) => {
      savedKeys.push(key);
      if (savedKeys.length === 1) {
        return new Promise((resolve) => {
          resolveFirstSave = resolve;
        });
      }
      return Promise.resolve({
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: savedKeys.length,
      });
    });

    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={() => undefined} initialTab="ai" />
      </AntdApp>,
    );

    const apiKeyInput = await screen.findByLabelText('API Key');

    // 第一次输入并 blur 触发持久化（挂起中）
    fireEvent.change(apiKeyInput, { target: { value: 'sk-first' } });
    fireEvent.blur(apiKeyInput);

    await waitFor(() => {
      expect(aiSecretSaveMock).toHaveBeenCalledWith('sk-first');
    });

    // 在第一次保存尚未完成期间输入第二个值，并直接点击连接测试
    fireEvent.change(apiKeyInput, { target: { value: 'sk-second' } });
    fireEvent.click(screen.getByTestId('ai-settings-validate-connection'));

    // 连接测试必须等待队列中的密钥持久化完成
    expect(aiValidateConnectionMock).not.toHaveBeenCalled();

    await act(async () => {
      resolveFirstSave?.({
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 1,
      });
    });

    await waitFor(() => {
      expect(savedKeys).toEqual(['sk-first', 'sk-second']);
      expect(aiValidateConnectionMock).toHaveBeenCalledTimes(1);
    });
  });

  it('SHELL-05: resets web search key state on close, warns via paper confirm on unsaved web search draft, and persists draft on save', async () => {
    const onClose = vi.fn();

    const { rerender } = render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    const webKeyInput = await screen.findByLabelText('Tavily API Key');
    fireEvent.change(webKeyInput, { target: { value: 'tvly-unsaved-draft' } });
    fireEvent.click(screen.getByLabelText('显示 Tavily API Key'));
    expect(webKeyInput).toHaveAttribute('type', 'text');

    // 关闭时应弹出纸面二次确认弹窗
    fireEvent.click(screen.getByRole('button', { name: /关闭$/ }));
    expect(await screen.findByRole('button', { name: '继续编辑' })).toBeInTheDocument();
    expect(screen.getAllByText('尚未保存修改，是否直接关闭？').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(onClose).not.toHaveBeenCalled();

    // 直接保存设置时应一并提交联网搜索密钥草稿
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));
    await waitFor(() => {
      expect(aiSearchSecretSaveMock).toHaveBeenCalledWith('tvly-unsaved-draft');
      expect(saveSettingsMock).toHaveBeenCalled();
    });

    // 关闭并重新打开后，草稿与明文开关应被重置
    rerender(
      <AntdApp>
        <UserOptionsModalContent visible={false} onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );
    rerender(
      <AntdApp>
        <UserOptionsModalContent visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    const reopenedWebKeyInput = await screen.findByLabelText('Tavily API Key');
    expect(reopenedWebKeyInput).toHaveValue('');
    expect(reopenedWebKeyInput).toHaveAttribute('type', 'password');
  });

  it('SHELL-06: aborts handleSave when persistAIWebSearchConfig fails and surfaces error in modal.confirm onOk handlers', async () => {
    const onClose = vi.fn();
    aiWebSearchSaveConfigMock.mockRejectedValueOnce(new Error('disk write failed'));

    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    const saveBtn = await screen.findByRole('button', { name: '保存设置' });
    await waitFor(() => expect(saveBtn).not.toBeDisabled());
    fireEvent.click(saveBtn);

    await waitFor(() => {
      expect(screen.getByText('联网搜索配置保存失败')).toBeInTheDocument();
    });
    expect(saveSettingsMock).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // 测试 handlePickAndImport confirm onOk 抛错时捕获并展示错误提示
    const backupPickAndInspect = vi.fn(async () => ({
      valid: true,
      kind: 'zip',
      filePath: 'C:\\backup.zip',
      exportedAt: '2026-04-20T10:00:00.000Z',
      warnings: [],
      summary: { tasks: 1, habits: 0, journals: 0, focusLogs: 0, memoryItems: 0, notesFiles: 0 },
    }));
    const backupRestorePackage = vi.fn(async () => {
      throw new Error('CORRUPT_ARCHIVE');
    });
    (window as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...(window as { electronAPI?: Record<string, unknown> }).electronAPI,
      backupPickAndInspect,
      backupRestorePackage,
    };

    fireEvent.click(screen.getByRole('tab', { name: /数据设置/ }));
    const restoreBtn = await screen.findByRole('button', { name: /选择备份文件/ });
    fireEvent.click(restoreBtn);

    const confirmOkBtn = await screen.findByRole('button', { name: '确认恢复' });
    fireEvent.click(confirmOkBtn);

    await waitFor(() => {
      expect(backupRestorePackage).toHaveBeenCalledTimes(1);
      expect(screen.getByText('备份导入失败，请确认文件完整有效')).toBeInTheDocument();
    });
  });

  it('SHELL-07: renders all inner settings sections synchronously without React.lazy delay', async () => {
    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={() => undefined} initialTab="data" />
      </AntdApp>,
    );

    expect(screen.getByTestId('mock-display-tab')).toBeInTheDocument();
    expect(screen.getByTestId('mock-focus-tab')).toBeInTheDocument();
    expect(screen.getByTestId('mock-about-tab')).toBeInTheDocument();
    expect(await screen.findByLabelText('API Key')).toBeInTheDocument();
  });

  it('CORE-15: never saves "Invalid Date" for dailySummary time and renders "未知时间" for malformed backup exportedAt', async () => {
    const dbData = await getDBMock();
    getDBMock.mockResolvedValueOnce({
      ...dbData,
      settings: {
        ...dbData.settings,
        notifications: {
          ...dbData.settings.notifications,
          dailySummary: {
            enabled: true,
            time: 'bad-time',
          },
        },
      },
    });

    const backupPickAndInspect = vi.fn(async () => ({
      valid: true,
      kind: 'zip',
      filePath: 'C:\\bad-date.zip',
      exportedAt: 'not-a-valid-date',
      warnings: [],
      summary: { tasks: 0, habits: 0, journals: 0, focusLogs: 0, memoryItems: 0, notesFiles: 0 },
    }));
    (window as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...(window as { electronAPI?: Record<string, unknown> }).electronAPI,
      backupPickAndInspect,
      backupRestorePackage: vi.fn(async () => ({ ok: true })),
    };

    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    fireEvent.change(usernameInput, { target: { value: 'SafeUser' } });
    fireEvent.click(screen.getByRole('button', { name: '保存设置' }));

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          notifications: expect.objectContaining({
            dailySummary: expect.objectContaining({
              time: expect.not.stringMatching(/Invalid Date/),
            }),
          }),
        }),
      );
    });

    fireEvent.click(screen.getByRole('tab', { name: /数据设置/ }));
    const restoreBtn = await screen.findByRole('button', { name: /选择备份文件/ });
    fireEvent.click(restoreBtn);

    expect(await screen.findByText('导出时间：未知时间')).toBeInTheDocument();
  });

  it('E-02: dirty guard uses isFieldsTouched() (any field) and protects edits from DB updates and accidental close', async () => {
    const onClose = vi.fn();
    const dbData = await getDBMock();
    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={onClose} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    fireEvent.change(usernameInput, { target: { value: 'EditedOnlyOneField' } });

    act(() => {
      dispatchDBUpdated('settings', {
        ...dbData.settings,
        general: { ...dbData.settings.general, username: 'BackgroundOverwrite' },
      });
    });

    expect(usernameInput).toHaveValue('EditedOnlyOneField');

    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect((await screen.findAllByText('尚未保存修改，是否直接关闭？')).length).toBeGreaterThan(0);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(usernameInput).toHaveValue('EditedOnlyOneField');
  });

  it('D-02: baseline diff closes cleanly when unchanged or reverted, protects async validation hydration, and warns on real edits', async () => {
    const onClose = vi.fn();
    let resolveSecretRead: ((value: unknown) => void) | null = null;
    const baseDbData = await getDBMock();
    getDBMock.mockResolvedValueOnce({
      ...baseDbData,
      settings: {
        ...baseDbData.settings,
        ai: {
          ...baseDbData.settings.ai,
          providerPreset: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          model: 'gpt-4.1-mini',
          lastValidatedAt: '2026-12-22T00:00:00.000Z',
          lastValidation: {
            ok: true,
            providerPreset: 'openai',
            providerKind: 'openai-compatible',
            normalizedBaseUrl: 'https://api.openai.com/v1',
            normalizedModel: 'gpt-4.1-mini',
            secretVersion: 3,
            surface: 'responses',
            readiness: 'green',
            capabilities: {
              structuredOutputs: true,
              toolCalling: true,
              streaming: true,
              multiTurn: true,
              chineseStable: true,
            },
            testedAt: '2026-12-22T00:00:00.000Z',
            latencyMs: 120,
            message: '已验证连接正常',
          },
        },
      },
    });
    userOptionsAiSettingsMocks.aiSecretRead.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveSecretRead = resolve;
      }),
    );

    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={onClose} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    await waitFor(() => expect(usernameInput).toHaveValue('User'));

    // aiSecretStatus 尚未返回前，不得误清空已有的连接验证状态
    expect(screen.getByText('已验证连接正常')).toBeInTheDocument();

    await act(async () => {
      resolveSecretRead?.({
        apiKey: 'sk-valid-key',
        status: {
          hasKey: true,
          storageMode: 'safe-storage',
          canPersist: true,
          secretVersion: 3,
        },
      });
    });

    await waitFor(() => {
      expect(screen.getByText('已验证连接正常')).toBeInTheDocument();
    });

    // 修改昵称后再改回原值：基线比对一致，关闭不弹确认框
    fireEvent.change(usernameInput, { target: { value: 'TempName' } });
    fireEvent.change(usernameInput, { target: { value: 'User' } });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('尚未保存修改，是否直接关闭？')).not.toBeInTheDocument();
  });
});

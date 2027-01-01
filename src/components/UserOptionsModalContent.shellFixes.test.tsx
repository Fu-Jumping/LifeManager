import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dispatchDBUpdated } from '../services/dbEvents';
import {
  SLOW_AI_SETTINGS_TEST_TIMEOUT_MS,
  resetUserOptionsAiSettingsMocks,
  userOptionsAiSettingsMocks,
} from '../test/userOptionsAiSettingsMocks';
import { flushSettingsAutosave } from '../test/userOptionsAiSettingsHarness';
import UserOptionsModalContent from './UserOptionsModalContent';

const { clearAllDataMock, replaceAllDataMock, getDBMock } = vi.hoisted(() => ({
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
    consumeLastDBCleanupWarnings: vi.fn(() => []),
  };
});

vi.mock('./settings/UserOptionsDisplayTab', () => ({ default: () => <div data-testid="mock-display-tab" /> }));
vi.mock('./settings/UserOptionsFocusTab', () => ({ default: () => <div data-testid="mock-focus-tab" /> }));
vi.mock('./settings/UserOptionsAboutTab', () => ({
  default: ({ onResetDefaults }: { onResetDefaults?: () => void }) => (
    <div data-testid="mock-about-tab">
      <button type="button" onClick={onResetDefaults}>恢复默认设置</button>
    </div>
  ),
}));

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

  it('SHELL-04: merges queued edits onto latest DB snapshot without overwriting weeklyReflectionSchedule or uiZoomFactor', async () => {
    const dbData = await getDBMock();
    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    expect(usernameInput).toHaveValue('User');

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
          weekday: 'sunday',
          lastPromptedDate: '2026-04-19',
        },
      },
    };

    getDBMock.mockResolvedValue({ ...dbData, settings: updatedSettings });
    act(() => {
      dispatchDBUpdated('settings', updatedSettings);
    });

    fireEvent.change(usernameInput, { target: { value: 'NewUser' } });
    await flushSettingsAutosave();

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({
        general: { username: 'NewUser' },
      });
      const lastPatch = saveSettingsMock.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(lastPatch).not.toHaveProperty('interface');
      expect(lastPatch).not.toHaveProperty('ai');
    });
  });

  it('SHELL-05: serializes AI API key writes without dropping updates and flushes pending key before connection validation', async () => {
    let resolveFirstSave: ((value: import('../shared/ai/providerTypes').AISecretStatus) => void) | null = null;
    const savedKeys: string[] = [];

    aiSecretSaveMock.mockImplementation((key: string) => {
      savedKeys.push(key);
      if (savedKeys.length === 1) {
        return new Promise<import('../shared/ai/providerTypes').AISecretStatus>((resolve) => {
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

    fireEvent.change(apiKeyInput, { target: { value: 'sk-first' } });
    fireEvent.click(screen.getByTestId('ai-settings-save-api-key'));

    await waitFor(() => {
      expect(aiSecretSaveMock).toHaveBeenCalledWith('sk-first', {
        providerPreset: 'openai',
        endpointKey: 'https://api.openai.com/v1',
      });
    });

    fireEvent.change(apiKeyInput, { target: { value: 'sk-second' } });
    fireEvent.click(screen.getByTestId('ai-settings-validate-connection'));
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

  it('SHELL-05: warns via paper confirm on unsaved Tavily key draft and resets draft on reopen', async () => {
    const onClose = vi.fn();

    const { rerender } = render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={onClose} initialTab="ai" />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByLabelText('启用联网搜索'));
    const webKeyInput = await screen.findByLabelText('Tavily API Key');
    fireEvent.change(webKeyInput, { target: { value: 'tvly-unsaved-draft' } });
    fireEvent.click(screen.getByLabelText('显示 Tavily API Key'));
    expect(webKeyInput).toHaveAttribute('type', 'text');
    expect(screen.getByTestId('settings-save-status')).toHaveTextContent('密钥有未保存更改');

    fireEvent.click(screen.getByRole('button', { name: '关闭弹窗' }));
    expect(await screen.findByRole('button', { name: '继续编辑' })).toBeInTheDocument();
    expect(screen.getAllByText('密钥有未保存更改，是否直接关闭？').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: '继续编辑' }));
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId('ai-web-search-key-save'));
    await waitFor(() => {
      expect(aiSearchSecretSaveMock).toHaveBeenCalledWith('tvly-unsaved-draft');
    });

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

    fireEvent.click(await screen.findByLabelText('启用联网搜索'));
    const reopenedWebKeyInput = await screen.findByLabelText('Tavily API Key');
    expect(reopenedWebKeyInput).toHaveValue('');
    expect(reopenedWebKeyInput).toHaveAttribute('type', 'password');
  });

  it('SHELL-06: surfaces error when aiWebSearchSaveConfig fails and inside backup restore onOk', async () => {
    aiWebSearchSaveConfigMock.mockRejectedValueOnce(new Error('disk write failed'));

    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={() => undefined} initialTab="ai" />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByLabelText('启用联网搜索'));
    await waitFor(() => {
      expect(screen.getByText('联网搜索配置保存失败')).toBeInTheDocument();
    });
    expect(screen.getByTestId('settings-save-status')).toHaveTextContent('联网搜索配置保存失败');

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
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...(window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI,
      backupPickAndInspect,
      backupRestorePackage,
    };

    fireEvent.click(screen.getByRole('tab', { name: /数据与备份/ }));
    fireEvent.click(await screen.findByRole('button', { name: /选择备份文件/ }));
    fireEvent.click(await screen.findByRole('button', { name: '确认恢复' }));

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
    getDBMock.mockResolvedValue({
      ...dbData,
      settings: {
        ...dbData.settings,
        notifications: {
          ...dbData.settings.notifications,
          dailySummary: { enabled: true, time: 'bad-time' },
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
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...(window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI,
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
    await flushSettingsAutosave();

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith({
        general: { username: 'SafeUser' },
      });
      const lastPatch = saveSettingsMock.mock.calls.at(-1)?.[0] as Record<string, unknown>;
      expect(JSON.stringify(lastPatch)).not.toContain('Invalid Date');
    });

    fireEvent.click(screen.getByRole('tab', { name: /数据与备份/ }));
    fireEvent.click(await screen.findByRole('button', { name: /选择备份文件/ }));
    expect(await screen.findByText('导出时间：未知时间')).toBeInTheDocument();
  });

  it('protects pending debounced edits from background DB_UPDATED_EVENT overwrites', async () => {
    const dbData = await getDBMock();
    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={() => undefined} initialTab="profile" />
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
  });

  it('D-02: protects async validation hydration while aiSecretStatus is still loading', async () => {
    let resolveSecretStatus: ((value: import('../shared/ai/providerTypes').AISecretStatus) => void) | null = null;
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
    userOptionsAiSettingsMocks.aiSecretReadStatus.mockImplementationOnce(
      () => new Promise<import('../shared/ai/providerTypes').AISecretStatus>((resolve) => {
        resolveSecretStatus = resolve;
      }),
    );

    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={() => undefined} initialTab="profile" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    await waitFor(() => expect(usernameInput).toHaveValue('User'));
    expect(screen.getByText('已验证连接正常')).toBeInTheDocument();

    await act(async () => {
      resolveSecretStatus?.({
        hasKey: true,
        storageMode: 'safe-storage',
        canPersist: true,
        secretVersion: 3,
      });
    });

    await waitFor(() => {
      expect(screen.getByText('已验证连接正常')).toBeInTheDocument();
    });
  });

  it('LM-124 (Q4): explicitly lists reset items and preserved items inside the reset-defaults confirmation modal', async () => {
    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={() => undefined} initialTab="data" />
      </AntdApp>,
    );

    const resetBtn = await screen.findByRole('button', { name: /恢复默认设置/ });
    fireEvent.click(resetBtn);

    const modal = await screen.findByTestId('settings-reset-defaults-modal');
    expect(modal).toHaveTextContent('头像、昵称、签名、自定义问候语');
    expect(modal).toHaveTextContent('应用锁定黑白名单与解锁规则');
    expect(modal).toHaveTextContent('伴侣设定');
    expect(modal).toHaveTextContent('饮水目标');
    expect(modal).toHaveTextContent('每日总结栏目开关');
    expect(modal).toHaveTextContent('以下内容会被保留');
    expect(modal).toHaveTextContent('已保存的 API 密钥');
  });

  it('clears custom avatar with empty string and resets greetings while preserving exportPath when confirming reset defaults', async () => {
    const baseDb = await getDBMock();
    getDBMock.mockResolvedValue({
      ...baseDb,
      settings: {
        ...baseDb.settings,
        general: {
          ...baseDb.settings.general,
          username: '自定义昵称',
          avatar: 'data:image/png;base64,custom-avatar',
          greetings: { morning: '自定义早安' },
          exportPath: 'D:\\KeepExportDir',
        },
      },
    });

    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={() => undefined} initialTab="about" />
      </AntdApp>,
    );

    const usernameInput = await screen.findByLabelText('昵称');
    await waitFor(() => expect(usernameInput).toHaveValue('自定义昵称'));

    fireEvent.click(screen.getByRole('button', { name: /恢复默认设置/ }));
    const confirmBtn = await screen.findByTestId('settings-reset-defaults-confirm');
    fireEvent.click(confirmBtn);

    await waitFor(() => {
      expect(saveSettingsMock).toHaveBeenCalledWith(
        expect.objectContaining({
          general: expect.objectContaining({
            avatar: '',
            greetings: {},
            exportPath: 'D:\\KeepExportDir',
          }),
        }),
      );
    });
  });

  it('reuses a single Audio instance for sound preview and cleans it up on unmount, drops stale schedule overlap warnings, and revokes export Blob URL on click error', async () => {
    const audioInstances: Array<{
      pause: ReturnType<typeof vi.fn>;
      play: ReturnType<typeof vi.fn>;
      load: ReturnType<typeof vi.fn>;
      removeAttribute: ReturnType<typeof vi.fn>;
      volume: number;
      currentTime: number;
    }> = [];
    const OriginalAudio = globalThis.Audio;
    const MockAudio = vi.fn(function MockAudioCtor() {
      const inst = {
        pause: vi.fn(),
        play: vi.fn(() => Promise.resolve()),
        load: vi.fn(),
        removeAttribute: vi.fn(),
        volume: 1,
        currentTime: 0,
      };
      audioInstances.push(inst);
      return inst;
    });
    Object.defineProperty(globalThis, 'Audio', { configurable: true, value: MockAudio });

    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    const createObjectURLMock = vi.fn(() => 'blob:mock-export');
    const revokeObjectURLMock = vi.fn();
    URL.createObjectURL = createObjectURLMock;
    URL.revokeObjectURL = revokeObjectURLMock;
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementationOnce(() => {
      throw new Error('click failed');
    });

    try {
      const { unmount } = render(
        <AntdApp>
          <UserOptionsModalContent visible onClose={() => undefined} initialTab="profile" />
        </AntdApp>,
      );

      // 1) Sound preview reuses one Audio instance across rapid clicks and releases on unmount
      const previewBtn = await screen.findByRole('button', { name: '试听' });
      fireEvent.click(previewBtn);
      fireEvent.click(previewBtn);
      expect(audioInstances).toHaveLength(1);
      expect(audioInstances[0].pause).toHaveBeenCalledTimes(1);
      expect(audioInstances[0].play).toHaveBeenCalledTimes(2);

      // 2) Stale startOfWeek semester overlap check dropped when user toggles rapidly back
      let resolveFirstDb!: (value: unknown) => void;
      const baseDb = await getDBMock();
      getDBMock
        .mockImplementationOnce(() => new Promise((resolve) => {
          resolveFirstDb = resolve;
        }))
        .mockResolvedValueOnce({ ...baseDb, semesters: [] });

      const sundayTab = screen.getByRole('tab', { name: '周日' });
      const mondayTab = screen.getByRole('tab', { name: '周一' });
      fireEvent.click(sundayTab);
      fireEvent.click(mondayTab);

      await act(async () => {
        resolveFirstDb({
          ...baseDb,
          semesters: [
            { id: 's1', name: '春季学期', startDate: '2026-03-01', totalWeeks: 4 },
            { id: 's2', name: '重叠学期', startDate: '2026-03-10', totalWeeks: 4 },
          ],
        });
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(screen.queryByText(/日期区间出现重叠/)).toBeNull();

      // 3) Legacy JSON export revokes Blob URL in finally even if anchor click throws
      const exportBtn = screen.getByRole('button', { name: /导出完整备份/ });
      fireEvent.click(exportBtn);
      await waitFor(() => {
        expect(createObjectURLMock).toHaveBeenCalledTimes(1);
        expect(revokeObjectURLMock).toHaveBeenCalledWith('blob:mock-export');
      });

      unmount();
      expect(audioInstances[0].pause).toHaveBeenCalledTimes(2);
      expect(audioInstances[0].removeAttribute).toHaveBeenCalledWith('src');
    } finally {
      clickSpy.mockRestore();
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
      Object.defineProperty(globalThis, 'Audio', { configurable: true, value: OriginalAudio });
    }
  });

  it('does not reset zoom or report success when reset-defaults persistence fails, and preserves newer Tavily draft when prior save settles', async () => {
    const setZoomFactorMock = vi.fn(async () => 1);
    let resolveWebSearchSave!: (status: { hasKey: boolean; storageMode: 'safe-storage'; canPersist: boolean; secretVersion: number }) => void;
    aiSearchSecretSaveMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveWebSearchSave = resolve;
      }),
    );

    const prevApi = (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI;
    (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = {
      ...(prevApi ?? {}),
      setZoomFactor: setZoomFactorMock,
      aiSearchSecretSave: aiSearchSecretSaveMock,
    };

    try {
      saveSettingsMock.mockRejectedValueOnce(new Error('disk full'));
      render(
        <AntdApp>
          <UserOptionsModalContent visible onClose={() => undefined} initialTab="about" />
        </AntdApp>,
      );

      fireEvent.click(await screen.findByRole('button', { name: /恢复默认设置/ }));
      fireEvent.click(await screen.findByTestId('settings-reset-defaults-confirm'));

      await waitFor(() => {
        expect(saveSettingsMock).toHaveBeenCalledTimes(1);
      });
      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });
      expect(setZoomFactorMock).not.toHaveBeenCalled();
      expect(screen.queryByText('已恢复默认设置')).toBeNull();

      // Enable web search section and verify Tavily draft preservation during in-flight save
      const webSearchSwitch = await screen.findByTestId('ai-web-search-enabled');
      fireEvent.click(webSearchSwitch);
      const tavilyInput = await screen.findByTestId('ai-web-search-key');
      fireEvent.change(tavilyInput, { target: { value: 'tvly-old-key' } });
      const saveSearchKeyBtn = screen.getByTestId('ai-web-search-key-save');
      await waitFor(() => {
        expect(saveSearchKeyBtn).not.toBeDisabled();
      });
      fireEvent.click(saveSearchKeyBtn);

      await waitFor(() => {
        expect(aiSearchSecretSaveMock).toHaveBeenCalledWith('tvly-old-key');
      });

      // User starts typing a newer key while first save is still pending
      fireEvent.change(tavilyInput, { target: { value: 'tvly-new-draft' } });
      await act(async () => {
        resolveWebSearchSave({
          hasKey: true,
          storageMode: 'safe-storage',
          canPersist: true,
          secretVersion: 1,
        });
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(tavilyInput).toHaveValue('tvly-new-draft');
    } finally {
      (window as unknown as { electronAPI?: Record<string, unknown> }).electronAPI = prevApi;
    }
  });

  it('R4-04: locks clear-data confirmation while clearAllData is in flight and tolerates localStorage.removeItem errors without false failure', async () => {
    let resolveClear!: (value: Record<string, unknown>) => void;
    clearAllDataMock.mockImplementationOnce(
      () => new Promise<Record<string, unknown>>((resolve) => {
        resolveClear = resolve;
      }),
    );

    const removeItemSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('storage disabled', 'SecurityError');
    });
    const origSetTimeout = window.setTimeout;
    const reloadTimerIds: number[] = [];
    const setTimeoutSpy = vi.spyOn(window, 'setTimeout').mockImplementation(((
      fn: TimerHandler,
      delay?: number,
      ...args: unknown[]
    ) => {
      const id = origSetTimeout(fn, delay, ...args) as unknown as number;
      if (delay === 1000) {
        reloadTimerIds.push(id);
      }
      return id;
    }) as typeof window.setTimeout);

    try {
      render(
        <AntdApp>
          <UserOptionsModalContent visible onClose={() => undefined} initialTab="data" />
        </AntdApp>,
      );

      fireEvent.click(await screen.findByRole('button', { name: /清除所有数据/ }));
      const confirmInput = await screen.findByPlaceholderText('删除');
      const confirmDialog = confirmInput.closest('.ant-modal-confirm') as HTMLElement;
      fireEvent.change(confirmInput, { target: { value: '删除' } });

      const confirmOkBtn = within(confirmDialog).getByRole('button', { name: '清除数据' });
      const confirmCancelBtn = within(confirmDialog).getByRole('button', { name: /取\s*消/ });
      fireEvent.click(confirmOkBtn);

      await waitFor(() => {
        expect(clearAllDataMock).toHaveBeenCalledTimes(1);
        expect(confirmCancelBtn).toBeDisabled();
      });

      await act(async () => {
        resolveClear({});
        await Promise.resolve();
        await Promise.resolve();
      });

      await waitFor(() => {
        expect(screen.getByText('所有本地数据已清除')).toBeInTheDocument();
      });
      expect(screen.queryByText(/清除数据失败/)).toBeNull();
    } finally {
      reloadTimerIds.forEach((id) => window.clearTimeout(id));
      setTimeoutSpy.mockRestore();
      removeItemSpy.mockRestore();
    }
  });

  it('lists actual general settings without non-existent auto-start copy in reset-defaults confirmation modal', async () => {
    render(
      <AntdApp>
        <UserOptionsModalContent visible onClose={() => undefined} initialTab="about" />
      </AntdApp>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '恢复默认设置' }));
    const resetDialog = await screen.findByTestId('settings-reset-defaults-modal');
    expect(resetDialog).toHaveTextContent('启动开屏动画、提示音与关闭窗口行为');
    expect(resetDialog).not.toHaveTextContent('开机启动');
  });
});

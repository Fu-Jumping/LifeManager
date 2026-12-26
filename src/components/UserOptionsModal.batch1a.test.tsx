import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UserOptionsModal from './UserOptionsModal';
import { toBackupUserWarning } from '../shared/userFacingErrors';

const {
  clearAllDataMock,
  replaceAllDataMock,
  consumeWarningsMock,
  backupPickAndInspectMock,
  backupRestorePackageMock,
} = vi.hoisted(() => ({
  clearAllDataMock: vi.fn(async () => ({})),
  replaceAllDataMock: vi.fn(async () => ({})),
  consumeWarningsMock: vi.fn(() => [] as string[]),
  backupPickAndInspectMock: vi.fn(),
  backupRestorePackageMock: vi.fn(),
}));

vi.mock('../services/db', () => {
  const settings = {
    general: { username: 'User', theme: 'light', signature: 'To be a better self', greetings: {} },
    companion: { useCustomName: false, customName: '', tone: 'gentle', nameUsage: 'balanced', lateNightCare: true, focusCare: true },
    schedule: { startHour: 7, endHour: 23, startOfWeek: 1, dayStartHour: 0, timeFormat: '24h', dateFormat: 'YYYY-MM-DD', dateSeparator: '-' },
    focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
    notifications: { dailySummary: { enabled: true, time: '21:00' }, focusReminder: { enabled: true, interval: 120 } },
    interface: { showSplashScreen: true, buttonSfxEnabled: true, closeAction: 'ask' },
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
  };

  return {
    DEFAULT_SETTINGS: settings,
    normalizeSettings: vi.fn((value) => ({ settings: { ...settings, ...value }, userSettings: {}, deviceSettings: {} })),
    getDB: vi.fn(async () => ({
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      countdowns: [],
      journals: {},
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      waterRecords: [],
      settings,
    })),
    updateDB: vi.fn(async () => ({})),
    replaceAllData: replaceAllDataMock,
    clearAllData: clearAllDataMock,
    consumeLastDBCleanupWarnings: consumeWarningsMock,
    DB_UPDATED_EVENT: 'lifemanager:db-updated',
  };
});

describe('Batch 1A M3 Renderer — AUD-008 clear-all scope, localStorage drafts, cleanup warnings & JSON warning', () => {
  const LAZY_OPTIONS_TIMEOUT_MS = 60_000;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    (window as any).electronAPI = {
      getAppVersion: vi.fn(async () => '2.3.0'),
      backupExportPackage: vi.fn(),
      backupExportJson: vi.fn(),
      backupPickAndInspect: backupPickAndInspectMock,
      backupRestorePackage: backupRestorePackageMock,
    };
  });

  afterEach(() => {
    vi.useRealTimers();
    localStorage.clear();
    delete (window as any).electronAPI;
  });

  it('AUD-008: maps pure JSON inspection warning clearly to AI memory & profile wipe notice', () => {
    const mapped = toBackupUserWarning(
      '纯 JSON 快照仅包含基础记录数据，不含笔记文件、应用偏好与 AI 记忆/画像数据；在当前模式下导入将会清空本机现有的 AI 记忆与用户画像数据。',
    );
    expect(mapped).toContain('AI 记忆');
    expect(mapped).toContain('清空');
  });

  it('AUD-008: clear-all preserves focusSettings, clears draft keys, and shows modal.warning without auto-reload when cleanup warnings exist', async () => {
    localStorage.setItem('focusSettings', JSON.stringify({ duration: 45 }));
    localStorage.setItem('lifemanager:daily-summary-unsaved-journal-drafts', '{"2026-12-26":"draft"}');
    localStorage.setItem('lifemanager:ai-assistant-draft', 'hello');
    localStorage.setItem('focus_active', '{"id":"x"}');
    localStorage.setItem('customBackgrounds', '[]');
    localStorage.setItem('customNoises', '[]');

    consumeWarningsMock.mockReturnValue(['部分 AI 记忆或画像旧数据未能清理']);
    const reloadSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload: reloadSpy },
    });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    fireEvent.click(
      await screen.findByRole('button', { name: /清除所有数据/ }, { timeout: LAZY_OPTIONS_TIMEOUT_MS }),
    );
    const dialogs = await screen.findAllByRole('dialog');
    const confirmDialog = dialogs[dialogs.length - 1] as HTMLElement;
    expect(confirmDialog).toHaveTextContent('托管图片');

    fireEvent.change(within(confirmDialog).getByPlaceholderText('删除'), { target: { value: '删除' } });
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '清除数据' }));

    await waitFor(() => {
      expect(clearAllDataMock).toHaveBeenCalledWith({ keepSettings: true });
    });

    // Preserves focusSettings, clears transient drafts
    expect(localStorage.getItem('focusSettings')).toBe(JSON.stringify({ duration: 45 }));
    expect(localStorage.getItem('lifemanager:daily-summary-unsaved-journal-drafts')).toBeNull();
    expect(localStorage.getItem('lifemanager:ai-assistant-draft')).toBeNull();
    expect(localStorage.getItem('focus_active')).toBeNull();
    expect(localStorage.getItem('customBackgrounds')).toBeNull();
    expect(localStorage.getItem('customNoises')).toBeNull();

    // Surfaces warning modal instead of silent 1s reload
    const warnTitle = (await screen.findAllByText('本地数据清除未完全完成'))[0]!;
    expect(warnTitle).toBeInTheDocument();
    expect(reloadSpy).not.toHaveBeenCalled();

    const warnDialog = warnTitle.closest('[role="dialog"]') as HTMLElement;
    fireEvent.click(within(warnDialog).getByRole('button', { name: '确认并刷新' }));
    await waitFor(() => {
      expect(reloadSpy).toHaveBeenCalledTimes(1);
    });
  }, LAZY_OPTIONS_TIMEOUT_MS);

  it('AUD-008: restorePackage with non-empty warnings delays reload and surfaces warning toast without immediate 1.5s reload', async () => {
    const reloadSpy = vi.fn();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...window.location, reload: reloadSpy },
    });

    backupPickAndInspectMock.mockResolvedValue({
      valid: true,
      kind: 'json',
      filePath: 'C:\\backup\\snap.json',
      fileSizeBytes: 1024,
      appVersion: '2.3.0',
      schemaVersion: 2,
      exportedAt: '2026-12-26T10:00:00.000Z',
      createdAt: '2026-12-26T10:00:00.000Z',
      secretsExcluded: true,
      notesCount: 0,
      warnings: ['纯 JSON 快照仅包含基础记录数据，不含笔记文件、应用偏好与 AI 记忆/画像数据；在当前模式下导入将会清空本机现有的 AI 记忆与用户画像数据。'],
      summary: {
        tasks: 1,
        habits: 0,
        journals: 0,
        focusLogs: 0,
        memoryItems: 0,
        notesFiles: 0,
      },
    });
    backupRestorePackageMock.mockResolvedValue({
      ok: true,
      kind: 'json',
      preRestoreBackupPath: 'C:\\backups\\pre.zip',
      restoredSummary: {
        tasks: 1,
        habits: 0,
        journals: 0,
        focusLogs: 0,
        memoryItems: 0,
        notesFiles: 0,
      },
      apiKeysExcludedNotice: true,
      warnings: ['部分 AI 记忆或画像旧数据未能清理，请在 AI 记忆中心核对。'],
    });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    const importBtn = await screen.findByRole('button', { name: /选择备份文件/ }, { timeout: LAZY_OPTIONS_TIMEOUT_MS });
    await act(async () => {
      fireEvent.click(importBtn);
    });

    const confirmBtn = await screen.findByRole('button', { name: '确认恢复' });
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout');
    await act(async () => {
      fireEvent.click(confirmBtn);
    });

    await waitFor(() => {
      expect(backupRestorePackageMock).toHaveBeenCalledWith({
        filePath: 'C:\\backup\\snap.json',
        rendererPrefs: expect.any(Object),
      });
    });
    expect(await screen.findByText(/部分 AI 记忆或画像旧数据未能清理/)).toBeInTheDocument();
    // Delayed reload (3500ms instead of 1500ms) so user can read restore warnings
    expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 3500);
    expect(reloadSpy).not.toHaveBeenCalled();
    setTimeoutSpy.mockRestore();
  }, LAZY_OPTIONS_TIMEOUT_MS);
});

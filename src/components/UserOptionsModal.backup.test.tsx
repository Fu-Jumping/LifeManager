import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import UserOptionsModal from './UserOptionsModal';

const LAZY_TAB_TIMEOUT_MS = 60000;

vi.mock('../commands/settings', () => ({
  saveSettings: vi.fn(async (settings) => ({ settings })),
}));

vi.mock('@hello-pangea/dnd', () => ({
  DragDropContext: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Droppable: ({ children, droppableId }: any) => children({
    innerRef: () => undefined,
    droppableProps: { 'data-droppable-id': droppableId },
    placeholder: null,
  }, { isDraggingOver: false }),
  Draggable: ({ children }: any) => children({
    innerRef: () => undefined,
    draggableProps: { style: {} },
    dragHandleProps: {},
  }, { isDragging: false }),
}));

vi.mock('../services/db', () => {
  const settings = {
    general: {
      username: 'User',
      theme: 'auto',
      signature: 'sig',
      exportPath: 'D:\\Exports',
      greetings: {},
    },
    companion: {
      useCustomName: false,
      customName: '',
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
    focus: { defaultDuration: 25, allowManualEntry: true, sounds: { enabled: true, volume: 50 } },
    notifications: {
      dailySummary: { enabled: true, time: '21:00' },
      focusReminder: { enabled: true, interval: 120 },
    },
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
    normalizeSettings: vi.fn((value) => ({ settings: value ?? settings, userSettings: {}, deviceSettings: {} })),
    getDB: vi.fn(async () => ({
      tasks: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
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
    replaceAllData: vi.fn(async () => ({})),
    clearAllData: vi.fn(async () => ({})),
    DB_UPDATED_EVENT: 'lifemanager:db-updated',
  };
});

describe('UserOptionsModal 本地完整备份与恢复', () => {
  const backupExportPackageMock = vi.fn();
  const backupExportJsonMock = vi.fn();
  const backupPickAndInspectMock = vi.fn();
  const backupRestorePackageMock = vi.fn();
  let previousElectronAPI: Window['electronAPI'];

  beforeEach(() => {
    localStorage.clear();
    backupExportPackageMock.mockReset();
    backupExportJsonMock.mockReset();
    backupPickAndInspectMock.mockReset();
    backupRestorePackageMock.mockReset();
    previousElectronAPI = window.electronAPI;

    window.electronAPI = {
      ...(previousElectronAPI ?? {}),
      getAppVersion: vi.fn(async () => '2.3.0'),
      backupExportPackage: backupExportPackageMock,
      backupExportJson: backupExportJsonMock,
      backupPickAndInspect: backupPickAndInspectMock,
      backupRestorePackage: backupRestorePackageMock,
    } as unknown as Window['electronAPI'];
  });

  afterEach(() => {
    window.electronAPI = previousElectronAPI;
    vi.restoreAllMocks();
  });

  it('导出完整备份包时透传默认目录与安全本地偏好，并导出 JSON 快照', async () => {
    localStorage.setItem('dailyJournalTemplate', '今日复盘模板');
    localStorage.setItem('notes_show_tags', 'true');

    backupExportPackageMock.mockResolvedValue({
      canceled: false,
      filePath: 'D:\\Exports\\lifemanager-backup-20261211-120000.zip',
      kind: 'zip',
      secretsExcluded: true,
    });
    backupExportJsonMock.mockResolvedValue({
      canceled: false,
      filePath: 'D:\\Exports\\lifemanager-backup-20261211-120001.json',
      kind: 'json',
      secretsExcluded: true,
    });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    const exportZipBtn = await screen.findByRole(
      'button',
      { name: /导出完整备份/ },
      { timeout: LAZY_TAB_TIMEOUT_MS },
    );
    await waitFor(() => {
      expect(screen.getByTestId('export-path-display')).toHaveTextContent('D:\\Exports');
    });

    fireEvent.click(exportZipBtn);
    await waitFor(() => {
      expect(backupExportPackageMock).toHaveBeenCalledWith({
        defaultDir: 'D:\\Exports',
        rendererPrefs: expect.objectContaining({
          dailyJournalTemplate: '今日复盘模板',
          notesShowTags: 'true',
        }),
      });
    });

    expect(
      await screen.findByText(/完整备份已保存至：D:\\Exports\\lifemanager-backup-20261211-120000\.zip（不含 AI 接口密钥）/),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /导出 JSON/ }));
    await waitFor(() => {
      expect(backupExportJsonMock).toHaveBeenCalledWith({
        defaultDir: 'D:\\Exports',
      });
    });
  }, LAZY_TAB_TIMEOUT_MS);

  it('原生导入先校验展示摘要、应急备份与密钥说明，确认后执行恢复并回写本地偏好', async () => {
    backupPickAndInspectMock.mockResolvedValue({
      valid: true,
      kind: 'zip',
      filePath: 'D:\\Backups\\demo.zip',
      exportedAt: '2026-12-11T04:00:00.000Z',
      appVersion: '2.3.0',
      schemaVersion: 2,
      storageBackend: 'sqlite',
      summary: {
        tasks: 5,
        habits: 3,
        journals: 12,
        focusLogs: 20,
        weeklyReviews: 2,
        aiChatSessions: 4,
        userProfileFields: 6,
        memoryItems: 9,
        notesFiles: 7,
      },
      includesNotes: true,
      includesPrefs: true,
      secretsExcluded: true,
      warnings: [],
    });
    backupRestorePackageMock.mockResolvedValue({
      ok: true,
      kind: 'zip',
      preRestoreBackupPath: 'C:\\UserData\\backups\\pre-restore-20261211-120000.zip',
      restoredSummary: {
        tasks: 5,
        habits: 3,
        journals: 12,
        focusLogs: 20,
        weeklyReviews: 2,
        aiChatSessions: 4,
        userProfileFields: 6,
        memoryItems: 9,
        notesFiles: 7,
      },
      rendererPrefs: {
        dailyJournalTemplate: '恢复后的模板',
        notesShowTags: 'false',
      },
      apiKeysExcludedNotice: true,
      warnings: [],
    });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    const pickBtn = await screen.findByRole(
      'button',
      { name: /选择备份文件/ },
      { timeout: LAZY_TAB_TIMEOUT_MS },
    );
    fireEvent.click(pickBtn);

    await waitFor(() => {
      expect(screen.getAllByRole('dialog').length).toBeGreaterThan(1);
    });

    const dialogs = screen.getAllByRole('dialog');
    const confirmDialog = dialogs[dialogs.length - 1] as HTMLElement;
    expect(within(confirmDialog).getByText(/任务 5 项/)).toBeInTheDocument();
    expect(within(confirmDialog).getByText(/长期记忆 9 条 · 笔记 7 个/)).toBeInTheDocument();
    expect(within(confirmDialog).getByText(/恢复前应急备份/)).toBeInTheDocument();
    expect(within(confirmDialog).getByText(/AI 接口密钥因本机系统加密绑定未随备份迁移/)).toBeInTheDocument();

    fireEvent.click(within(confirmDialog).getByRole('button', { name: '确认恢复' }));

    await waitFor(() => {
      expect(backupRestorePackageMock).toHaveBeenCalledWith({
        filePath: 'D:\\Backups\\demo.zip',
        rendererPrefs: expect.any(Object),
      });
    });

    expect(localStorage.getItem('dailyJournalTemplate')).toBe('恢复后的模板');
    expect(localStorage.getItem('notes_show_tags')).toBe('false');
    expect(
      await screen.findByText(/数据恢复完成（恢复前应急备份已保存至 C:\\UserData\\backups\\pre-restore-20261211-120000\.zip）/),
    ).toBeInTheDocument();
  }, LAZY_TAB_TIMEOUT_MS);

  it('校验不通过的损坏备份文件直接提示错误且不触发恢复', async () => {
    backupPickAndInspectMock.mockResolvedValue({
      valid: false,
      kind: 'zip',
      filePath: 'D:\\Backups\\broken.zip',
      error: '清单摘要校验失败（SHA-256 不匹配）',
      includesNotes: false,
      includesPrefs: false,
      secretsExcluded: true,
      warnings: [],
    });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    const pickBtn = await screen.findByRole(
      'button',
      { name: /选择备份文件/ },
      { timeout: LAZY_TAB_TIMEOUT_MS },
    );
    fireEvent.click(pickBtn);

    expect(
      await screen.findByText(
        '备份文件不完整或已损坏，无法恢复。',
        undefined,
        { timeout: LAZY_TAB_TIMEOUT_MS },
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/SHA-256/)).toBeNull();
    expect(backupRestorePackageMock).not.toHaveBeenCalled();
  }, LAZY_TAB_TIMEOUT_MS);

  it('LM-001: 无笔记的 zip 备份在确认框中明确提示保留当前本机笔记', async () => {
    backupPickAndInspectMock.mockResolvedValue({
      valid: true,
      kind: 'zip',
      filePath: 'D:\\Backups\\db-only.zip',
      exportedAt: '2026-12-27T04:00:00.000Z',
      appVersion: '2.3.0',
      schemaVersion: 2,
      storageBackend: 'sqlite',
      summary: {
        tasks: 3,
        habits: 1,
        journals: 2,
        focusLogs: 4,
        weeklyReviews: 0,
        aiChatSessions: 1,
        userProfileFields: 0,
        memoryItems: 0,
        notesFiles: 0,
      },
      includesNotes: false,
      includesPrefs: true,
      secretsExcluded: true,
      warnings: [],
    });

    render(
      <AntdApp>
        <UserOptionsModal visible onClose={() => {}} initialTab="data" />
      </AntdApp>,
    );

    const pickBtn = await screen.findByRole(
      'button',
      { name: /选择备份文件/ },
      { timeout: LAZY_TAB_TIMEOUT_MS },
    );
    fireEvent.click(pickBtn);

    await waitFor(() => {
      expect(screen.getAllByRole('dialog').length).toBeGreaterThan(1);
    });
    const dialogs = screen.getAllByRole('dialog');
    const confirmDialog = dialogs[dialogs.length - 1] as HTMLElement;
    expect(within(confirmDialog).getByText(/此备份不含笔记文件，恢复后会保留当前本机笔记不删除/)).toBeInTheDocument();
    fireEvent.click(within(confirmDialog).getByRole('button', { name: /取\s*消/ }));
  }, LAZY_TAB_TIMEOUT_MS);
});

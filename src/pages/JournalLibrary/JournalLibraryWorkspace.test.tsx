import '@testing-library/jest-dom';
import React from 'react';
import { App as AntdApp, message } from 'antd';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JournalLibraryWorkspace from './JournalLibraryWorkspace';
import { DB_UPDATED_EVENT } from '../../services/dbEvents';
import * as dbService from '../../services/db';
import * as dbSnapshot from '../../services/dbSnapshot';
import * as settingsSnapshot from '../../services/settingsSnapshot';
import { DEFAULT_SETTINGS, mergeSettings } from '../../shared/settings';
import { formatClockTimeByHourCycle, formatDate } from '../../utils/dateFormatting';
import {
  resetExternalAgentLeaseStateForTests,
  runWithForceExternalUndoTransaction,
  setExternalAgentLeaseState,
} from '../../services/externalAgentLeaseState';

const readDirMock = vi.fn();
const readFileMock = vi.fn();
const writeFileMock = vi.fn();
const searchMock = vi.fn();
const openRootMock = vi.fn();
const openPathMock = vi.fn();
const revealMock = vi.fn();
const upsertEntryMock = vi.fn();
const getMetaMock = vi.fn();
const updateMetaMock = vi.fn();
let journalChangedCallback: ((payload?: { forceReload?: boolean; reason?: string }) => void) | undefined;
const onChangedMock = vi.fn((cb: (payload?: { forceReload?: boolean; reason?: string }) => void) => {
  journalChangedCallback = cb;
  return () => {
    journalChangedCallback = undefined;
  };
});

const RealDate = Date;

const renderWorkspace = (ui: React.ReactElement = <JournalLibraryWorkspace />) => (
  render(<AntdApp>{ui}</AntdApp>)
);

vi.mock('../../services/journalLibrary', () => ({
  getJournalLibraryAPI: () => ({
    readDir: readDirMock,
    readFile: readFileMock,
    writeFile: writeFileMock,
    search: searchMock,
    getRoot: vi.fn(async () => 'C:\\Journals'),
    openRoot: openRootMock,
    openPath: openPathMock,
    reveal: revealMock,
    upsertEntry: upsertEntryMock,
    getMeta: getMetaMock,
    updateMeta: updateMetaMock,
    onChanged: onChangedMock,
  }),
}));

vi.mock('../Notes/components/Editor/MdxEditorWrapper', () => {
  const MockMdxEditorWrapper = ({
    markdown,
    fileName,
    baseDir,
    rootDir,
    requireRootDir,
    onChange,
  }: {
    markdown: string;
    fileName: string | null;
    baseDir?: string | null;
    rootDir?: string | null;
    requireRootDir?: boolean;
    onChange: (value: string) => void;
  }) => {
    const [isPreviewMode, setIsPreviewMode] = React.useState(false);
    return (
      <div>
        <div
          data-testid="active-journal-path"
          data-base-dir={baseDir ?? ''}
          data-root-dir={rootDir ?? ''}
          data-require-root-dir={String(Boolean(requireRootDir))}
        >
          {fileName}
        </div>
        <button type="button" onClick={() => setIsPreviewMode((value) => !value)}>
          {isPreviewMode ? '编辑模式' : '实时预览'}
        </button>
        {isPreviewMode ? (
          <section data-testid="markdown-read-renderer" data-markdown={markdown} />
        ) : (
          <textarea
            aria-label="journal-editor"
            value={markdown}
            onChange={(event) => onChange(event.target.value)}
          />
        )}
      </div>
    );
  };

  return {
    default: MockMdxEditorWrapper,
  };
});

const treeData = [
  {
    key: 'C:\\Journals\\2026',
    title: '2026',
    isLeaf: false,
    type: 'directory',
    children: [
      {
        key: 'C:\\Journals\\2026\\2026-03',
        title: '2026-03',
        isLeaf: false,
        type: 'directory',
        children: [
          {
            key: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
            title: '2026-03-18.md',
            isLeaf: true,
            type: 'file',
          },
          {
            key: 'C:\\Journals\\2026\\2026-03\\2026-03-17.md',
            title: '2026-03-17.md',
            isLeaf: true,
            type: 'file',
          },
        ],
      },
    ],
  },
];

const treeWithoutToday = [
  {
    key: 'C:\\Journals\\2026',
    title: '2026',
    isLeaf: false,
    type: 'directory',
    children: [
      {
        key: 'C:\\Journals\\2026\\2026-03',
        title: '2026-03',
        isLeaf: false,
        type: 'directory',
        children: [
          {
            key: 'C:\\Journals\\2026\\2026-03\\2026-03-17.md',
            title: '2026-03-17.md',
            isLeaf: true,
            type: 'file',
          },
        ],
      },
    ],
  },
];

const clickOpenToday = async () => {
  const openTodayButtons = await screen.findAllByRole('button', { name: /回到今天|打开今日日记|新建今日日记/ });
  await act(async () => {
    fireEvent.click(openTodayButtons[0]);
  });
};

const openJournalSearch = () => {
  fireEvent.click(screen.getByRole('button', { name: '展开或收起搜索框' }));
  return screen.getByRole('textbox', { name: '搜索标题或正文' });
};

describe('JournalLibraryWorkspace', () => {
  beforeEach(() => {
    const fixed = new RealDate(2026, 2, 18, 12, 0, 0);
    class MockDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super(fixed.getTime());
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }

      static now() {
        return fixed.getTime();
      }
    }

    globalThis.Date = MockDate as unknown as DateConstructor;
    localStorage.clear();

    readDirMock.mockReset();
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      data: treeData,
    });

    readFileMock.mockReset();
    writeFileMock.mockReset();
    writeFileMock.mockResolvedValue({ success: true });
    searchMock.mockReset();

    openRootMock.mockReset();
    openRootMock.mockResolvedValue({ success: true });

    openPathMock.mockReset();
    openPathMock.mockResolvedValue({ success: true });

    revealMock.mockReset();
    revealMock.mockResolvedValue({ success: true });

    upsertEntryMock.mockReset();
    upsertEntryMock.mockResolvedValue({ success: false });

    getMetaMock.mockReset();
    getMetaMock.mockResolvedValue({ success: true, meta: {} });

    updateMetaMock.mockReset();
    updateMetaMock.mockResolvedValue({ success: true, updatedAt: '2026-03-18T12:00:00.000Z' });

    vi.spyOn(settingsSnapshot, 'readSettingsSnapshot').mockResolvedValue(DEFAULT_SETTINGS);
  });

  afterEach(() => {
    globalThis.Date = RealDate;
    vi.restoreAllMocks();
  });

  it('opens today when 回到今天 is clicked after the initial list render', async () => {
    readFileMock.mockResolvedValue({
      success: true,
      content: 'today body',
    });

    renderWorkspace();

    expect(await screen.findByText('选择一篇日记开始查看')).toBeInTheDocument();
    await clickOpenToday();

    await waitFor(() => {
      expect(readFileMock).toHaveBeenCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });
    expect(
      await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 }),
    ).toHaveValue('today body');
  });

  it('opens a search result in the editor', async () => {
    readFileMock.mockResolvedValueOnce({
      success: true,
      content: 'searched body',
    });

    searchMock.mockResolvedValue({
      success: true,
      results: [
        {
          path: 'C:\\Journals\\2026\\2026-03\\2026-03-17.md',
          title: '2026-03-17.md',
          relativePath: '2026\\2026-03\\2026-03-17.md',
          matchType: 'title',
          excerpt: 'searched body',
        },
      ],
    });

    renderWorkspace();

    fireEvent.change(openJournalSearch(), {
      target: { value: '2026-03-17' },
    });

    await waitFor(() => {
      expect(searchMock).toHaveBeenCalledWith('2026-03-17', { limit: 50 });
    });

    fireEvent.click(await screen.findByRole('button', { name: /2026-03-17/ }));

    await waitFor(() => {
      expect(readFileMock).toHaveBeenCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
    });
    expect(
      await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 }),
    ).toHaveValue('searched body');
  });

  it('saves edited markdown through journalLibraryAPI.writeFile', async () => {
    readFileMock.mockResolvedValue({
      success: true,
      content: 'today body',
    });

    renderWorkspace();

    await clickOpenToday();
    const editor = await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 });
    fireEvent.change(editor, { target: { value: 'today body updated' } });

    await waitFor(() => {
      expect(writeFileMock).toHaveBeenCalledWith(
        'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
        'today body updated',
      );
    });
  });

  it('uses the shared Notes editor wrapper that keeps preview mode read-only', async () => {
    readFileMock.mockResolvedValue({
      success: true,
      content: 'today body',
    });

    renderWorkspace();

    await clickOpenToday();
    await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 });

    fireEvent.click(screen.getByRole('button', { name: '实时预览' }));

    expect(screen.getByTestId('markdown-read-renderer')).toHaveAttribute('data-markdown', 'today body');
    expect(writeFileMock).not.toHaveBeenCalled();
  });

  it('does not write journal content when switching to preview mode', async () => {
    readFileMock.mockResolvedValue({
      success: true,
      content: 'today body',
    });

    renderWorkspace();

    await clickOpenToday();
    await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 });
    fireEvent.click(screen.getByRole('button', { name: '实时预览' }));

    expect(screen.getByTestId('markdown-read-renderer')).toHaveAttribute('data-markdown', 'today body');
    expect(writeFileMock).not.toHaveBeenCalled();
  });

  it('shows journal-only actions and hides note-only actions', async () => {
    readFileMock
      .mockResolvedValueOnce({
        success: true,
        content: 'searched body',
      })
      .mockResolvedValueOnce({
        success: true,
        content: 'today body again',
      });

    searchMock.mockResolvedValue({
      success: true,
      results: [
        {
          path: 'C:\\Journals\\2026\\2026-03\\2026-03-17.md',
          title: '2026-03-17.md',
          relativePath: '2026\\2026-03\\2026-03-17.md',
          matchType: 'title',
          excerpt: 'searched body',
        },
      ],
    });

    renderWorkspace();

    expect((await screen.findAllByRole('button', { name: /回到今天|打开今日日记|新建今日日记/ })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: '新建笔记' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '导入 Markdown' })).not.toBeInTheDocument();

    fireEvent.change(openJournalSearch(), {
      target: { value: '2026-03-17' },
    });

    await waitFor(() => {
      expect(searchMock).toHaveBeenCalledWith('2026-03-17', { limit: 50 });
    });

    fireEvent.click(await screen.findByRole('button', { name: /2026-03-17/ }));

    await waitFor(() => {
      expect(readFileMock).toHaveBeenLastCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
    });

    await clickOpenToday();

    await waitFor(() => {
      expect(readFileMock).toHaveBeenLastCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('打开日记主文件夹'));

    await waitFor(() => {
      expect(openRootMock).toHaveBeenCalledTimes(1);
    });
  });

  it('keeps the editor unopened when 回到今天 has no journal for today', async () => {
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      data: treeWithoutToday,
    });

    renderWorkspace();

    expect(await screen.findByText('选择一篇日记开始查看')).toBeInTheDocument();

    await clickOpenToday();

    await waitFor(() => {
      expect(readFileMock).not.toHaveBeenCalled();
    });
    expect(screen.queryByRole('textbox', { name: 'journal-editor' })).not.toBeInTheDocument();
  });

  it('falls back to an explicit prompt when today journal creation fails', async () => {
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      data: treeWithoutToday,
    });

    renderWorkspace();

    await clickOpenToday();

    expect(await screen.findByText('今天还没有日记')).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'journal-editor' })).not.toBeInTheDocument();
  });

  it('navigates to DailySummary from the missing-today prompt', async () => {
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      data: treeWithoutToday,
    });

    const onNavigate = vi.fn();

    renderWorkspace(<JournalLibraryWorkspace onNavigate={onNavigate} />);

    await clickOpenToday();
    const modal = await screen.findByRole('dialog');
    fireEvent.click(within(modal).getByRole('button', { name: '跳到每日总结' }));

    expect(onNavigate).toHaveBeenCalledWith('1');
  });

  it('creates today journal from the template in one click', async () => {
    localStorage.setItem('dailyJournalTemplate', '# Today\n\nTemplate body');
    readDirMock
      .mockResolvedValueOnce({
        success: true,
        rootPath: 'C:\\Journals',
        data: treeWithoutToday,
      })
      .mockResolvedValueOnce({
        success: true,
        rootPath: 'C:\\Journals',
        data: treeWithoutToday,
      })
      .mockResolvedValueOnce({
        success: true,
        rootPath: 'C:\\Journals',
        data: treeData,
      });
    readFileMock.mockResolvedValueOnce({
      success: true,
      content: '# Today\n\nTemplate body',
    });
    upsertEntryMock.mockResolvedValue({
      success: true,
      filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      journal: {
        date: '2026-03-18',
        lifeLog: '# Today\n\nTemplate body',
        showInLibrary: true,
      },
    });

    renderWorkspace();

    await clickOpenToday();

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith({
        date: '2026-03-18',
        lifeLog: '# Today\n\nTemplate body',
        showInLibrary: true,
        createIfMissing: true,
      });
    });
    await waitFor(() => {
      expect(readFileMock).toHaveBeenLastCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });
    expect(
      await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 }),
    ).toHaveValue('# Today\n\nTemplate body');
  });

  it('creates a visible empty today journal when no template exists', async () => {
    readDirMock
      .mockResolvedValueOnce({
        success: true,
        rootPath: 'C:\\Journals',
        data: treeWithoutToday,
      })
      .mockResolvedValueOnce({
        success: true,
        rootPath: 'C:\\Journals',
        data: treeWithoutToday,
      })
      .mockResolvedValueOnce({
        success: true,
        rootPath: 'C:\\Journals',
        data: treeData,
      });
    readFileMock.mockResolvedValueOnce({
      success: true,
      content: '',
    });
    upsertEntryMock.mockResolvedValue({
      success: true,
      filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      journal: {
        date: '2026-03-18',
        lifeLog: '',
        showInLibrary: true,
      },
    });

    renderWorkspace();

    await clickOpenToday();

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
        date: '2026-03-18',
        showInLibrary: true,
        createIfMissing: true,
        lifeLog: '',
      }));
    });
    await waitFor(() => {
      expect(readFileMock).toHaveBeenLastCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });
    expect(screen.getByTestId('active-journal-path')).toHaveTextContent(
      'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
    );
    expect(
      await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 }),
    ).toHaveValue('');
  });

  it('does not re-inject auto-apply template when today journal already exists as intentionally cleared empty entry in DB', async () => {
    localStorage.setItem('dailyJournalTemplate', '# 自动模板内容');
    const snapshotSpy = vi.spyOn(dbService, 'getDB').mockResolvedValue({
      tasks: [],
      taskOccurrences: [],
      habits: [],
      habitRecords: [],
      focusLogs: [],
      progressRecords: [],
      countdowns: [],
      journals: {
        '2026-03-18': {
          date: '2026-03-18',
          lifeLog: '',
          updatedAt: '2026-03-18T08:00:00.000Z',
        },
      },
      dailyStats: [],
      courses: [],
      courseExceptions: [],
      semesters: [],
      weeklyReviews: [],
      sleepRecords: [],
      dietRecords: [],
      dietFavorites: [],
      waterRecords: [],
      aiMemoryCards: [],
      aiChatSessions: [],
      aiChatMessages: [],
      aiActionProposals: [],
      aiActionExecutions: [],
      aiAssistantProfiles: [],
      aiExternalToolConfigs: [],
      reflectionLetters: [],
      settings: mergeSettings({
        dailySummary: {
          journalTemplates: {
            version: 3,
            customTemplates: [],
            defaultTemplateId: 'preset-evening-review',
            autoApplyOnNewDay: true,
            migratedFromLegacy: true,
          },
        },
      }),
    });
    readDirMock
      .mockResolvedValueOnce({ success: true, rootPath: 'C:\\Journals', data: treeWithoutToday })
      .mockResolvedValueOnce({ success: true, rootPath: 'C:\\Journals', data: treeWithoutToday })
      .mockResolvedValueOnce({ success: true, rootPath: 'C:\\Journals', data: treeData });
    readFileMock.mockResolvedValueOnce({ success: true, content: '' });
    upsertEntryMock.mockResolvedValue({
      success: true,
      filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      journal: {
        date: '2026-03-18',
        lifeLog: '',
        showInLibrary: true,
      },
    });

    try {
      renderWorkspace();
      await clickOpenToday();

      await waitFor(() => {
        expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
          date: '2026-03-18',
          lifeLog: '',
          showInLibrary: true,
          createIfMissing: true,
        }));
      });
    } finally {
      snapshotSpy.mockRestore();
    }
  });

  it('omits top inline notice and informs via toast when clearing journal body or clicking more delete', async () => {
    readDirMock
      .mockResolvedValueOnce({
        success: true,
        rootPath: 'C:\\Journals',
        data: treeData,
      })
      .mockResolvedValueOnce({
        success: true,
        rootPath: 'C:\\Journals',
        data: treeData,
      })
      .mockResolvedValueOnce({
        success: true,
        rootPath: 'C:\\Journals',
        data: treeData,
      });

    readFileMock
      .mockResolvedValueOnce({
        success: true,
        content: 'today body',
      });

    const { container } = renderWorkspace();

    await screen.findByRole('button', { name: /打开今日日记/ });
    expect(container.querySelector('.notes-journal-notice')).toBeNull();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();

    await clickOpenToday();
    const editor = await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 });
    fireEvent.change(editor, { target: { value: '' } });

    expect(
      await screen.findByText('当前阶段日记库仍不开放正式删除入口，清空正文只会保留为空白日记。'),
    ).toBeInTheDocument();

    await waitFor(() => {
      expect(writeFileMock).toHaveBeenCalledWith(
        'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
        '',
      );
    });

    expect(readFileMock).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 }),
    ).toHaveValue('');
    expect(screen.getByTestId('active-journal-path')).toHaveTextContent(
      'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
    );

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    const deleteMenuItem = await screen.findByText('删除');
    fireEvent.click(deleteMenuItem);
    await waitFor(() => {
      expect(
        screen.getAllByText('当前阶段日记库仍不开放正式删除入口，清空正文只会保留为空白日记。'),
      ).toHaveLength(2);
    });
  });

  it('renders an entry back to notes and navigates there', async () => {
    const onNavigate = vi.fn();

    renderWorkspace(<JournalLibraryWorkspace onNavigate={onNavigate} />);

    const button = await screen.findByRole('button', { name: '笔记文档' });
    fireEvent.click(button);

    expect(onNavigate).toHaveBeenCalledWith('9');
  });

  it('refreshes the tree before 回到今天 so a newly created today journal can open', async () => {
    readDirMock
      .mockResolvedValueOnce({
        success: true,
        rootPath: 'C:\\Journals',
        data: treeWithoutToday,
      })
      .mockResolvedValueOnce({
        success: true,
        rootPath: 'C:\\Journals',
        data: treeData,
      });
    readFileMock.mockResolvedValueOnce({
      success: true,
      content: 'today body',
    });

    renderWorkspace();

    await clickOpenToday();

    await waitFor(() => {
      expect(readFileMock).toHaveBeenLastCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });
    expect(
      await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 }),
    ).toHaveValue('today body');
  });

  it('JNL-01: refreshes tree, meta and clean editor content on DB_UPDATED_EVENT without overwriting dirty draft', async () => {
    readFileMock.mockResolvedValue({
      success: true,
      content: 'initial body',
    });
    getMetaMock.mockResolvedValue({
      success: true,
      meta: {
        '2026-03-18': { mood: '平静', starred: false, updatedAt: '2026-03-18T08:00:00.000Z' },
      },
    });

    renderWorkspace();
    await clickOpenToday();

    const editor = await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 });
    expect(editor).toHaveValue('initial body');

    // Clean state: DB_UPDATED_EVENT with journals value syncs content and meta
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: {
          key: 'journals',
          value: {
            '2026-03-18': {
              date: '2026-03-18',
              lifeLog: 'updated from daily summary',
              mood: '开心',
              starred: true,
              updatedAt: '2026-03-18T09:30:00.000Z',
            },
          },
        },
      }));
    });

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'journal-editor' })).toHaveValue('updated from daily summary');
    });
    expect(screen.getByRole('button', { name: '切换当日心情' })).toHaveTextContent('开心');
    expect(screen.getByRole('button', { name: '取消收藏' })).toHaveAttribute('aria-pressed', 'true');

    // Dirty state: unsaved draft is preserved when DB_UPDATED_EVENT arrives
    fireEvent.change(screen.getByRole('textbox', { name: 'journal-editor' }), {
      target: { value: 'unsaved local edit' },
    });

    readFileMock.mockResolvedValueOnce({
      success: true,
      content: 'remote overwrite attempt',
    });
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, {
        detail: { key: 'journals' },
      }));
    });

    expect(screen.getByRole('textbox', { name: 'journal-editor' })).toHaveValue('unsaved local edit');
  });

  it('JNL-01: calls invalidateRawDbSnapshot and updates outline updatedAt after writeFile succeeds', async () => {
    const invalidateSpy = vi.spyOn(dbSnapshot, 'invalidateRawDbSnapshot');
    readFileMock.mockResolvedValue({
      success: true,
      content: 'initial body',
    });
    const savedAt = '2026-03-18T14:45:00.000Z';
    writeFileMock.mockResolvedValue({
      success: true,
      updatedAt: savedAt,
    });

    renderWorkspace();
    await clickOpenToday();

    const editor = await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 });
    fireEvent.change(editor, { target: { value: '# Title\n\nupdated body' } });

    await waitFor(() => {
      expect(writeFileMock).toHaveBeenCalledWith(
        'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
        '# Title\n\nupdated body',
      );
    });
    expect(invalidateSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('显示目录大纲'));

    const savedDate = new Date(savedAt);
    const expectedFormatted = `${formatDate(savedDate, DEFAULT_SETTINGS)} ${formatClockTimeByHourCycle(savedDate, '24h')}`;
    const outline = await screen.findByTestId('notes-outline-rail');
    expect(within(outline).getByText(expectedFormatted)).toBeInTheDocument();
  });

  it('JNL-02: prompts 3 choices when applying template to non-empty journal and applies directly when empty', async () => {
    localStorage.setItem('dailyJournalTemplate', '## 模板段落');
    readFileMock.mockResolvedValue({
      success: true,
      content: '现有正文',
    });

    renderWorkspace();
    await clickOpenToday();
    await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 });

    // 1) 取消不改动
    const findActiveTemplateDialog = async () => {
      return waitFor(() => {
        const dialogs = screen.queryAllByRole('dialog').filter(
          (el) => !el.classList.contains('ant-zoom-leave') && el.getAttribute('aria-hidden') !== 'true',
        );
        const match = dialogs.find((el) => within(el).queryByRole('button', { name: '替换当前内容' }));
        expect(match).toBeTruthy();
        return match!;
      });
    };

    fireEvent.click(screen.getByRole('button', { name: '套用或管理日记模板' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '我的默认模板（默认）' }));
    let dialog = await findActiveTemplateDialog();
    expect(dialog.querySelector('.paper-modal__shell') || dialog.closest('.paper-modal-root')).toBeTruthy();
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
    await waitFor(() => {
      expect(dialog.closest('.paper-modal-root')?.classList.contains('is-closing') || !document.body.contains(dialog)).toBe(true);
    });
    expect(screen.getByRole('textbox', { name: 'journal-editor' })).toHaveValue('现有正文');

    // 2) 追加到末尾
    fireEvent.click(screen.getByRole('button', { name: '套用或管理日记模板' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '我的默认模板（默认）' }));
    dialog = await findActiveTemplateDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: '追加到末尾' }));
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'journal-editor' })).toHaveValue('现有正文\n\n## 模板段落');
    });

    // 3) 替换当前内容 -> 顶部应呈现真实一键撤销条，点击可恢复
    fireEvent.click(screen.getByRole('button', { name: '套用或管理日记模板' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '我的默认模板（默认）' }));
    dialog = await findActiveTemplateDialog();
    fireEvent.click(within(dialog).getByRole('button', { name: '替换当前内容' }));
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'journal-editor' })).toHaveValue('## 模板段落');
    });
    expect(screen.getByTestId('journal-library-undo-bar')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('journal-library-undo-btn'));
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'journal-editor' })).toHaveValue('现有正文\n\n## 模板段落');
    });
    expect(screen.queryByTestId('journal-library-undo-bar')).not.toBeInTheDocument();

    // 4) 空正文直接套用，不弹窗（过滤掉退出动画期间 aria-hidden 的关闭中弹层）
    const getOpenDialogs = () => screen.queryAllByRole('dialog').filter((el) => (
      !el.classList.contains('ant-zoom-leave')
      && el.getAttribute('aria-hidden') !== 'true'
      && !el.querySelector('.paper-modal__shell[aria-hidden="true"]')
      && !el.closest('.paper-modal-root')?.classList.contains('paper-modal-root--closing')
      && el.style.display !== 'none'
    ));
    fireEvent.change(screen.getByRole('textbox', { name: 'journal-editor' }), { target: { value: '   ' } });
    await waitFor(() => {
      expect(getOpenDialogs()).toHaveLength(0);
    });
    fireEvent.click(screen.getByRole('button', { name: '套用或管理日记模板' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '我的默认模板（默认）' }));
    expect(getOpenDialogs()).toHaveLength(0);
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'journal-editor' })).toHaveValue('## 模板段落');
    });
  });

  it('JNL-03: locks concurrent today creation, disables buttons while pending, and respects dayStartHour', async () => {
    // 凌晨 02:00，dayStartHour = 4 => 逻辑今天应为 2026-03-17
    const earlyMorning = new RealDate(2026, 2, 18, 2, 0, 0);
    class EarlyDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) {
          super(earlyMorning.getTime());
        } else if (args.length === 1) {
          super(args[0] as string | number | Date);
        } else {
          super(...(args as [number, number, number?, number?, number?, number?, number?]));
        }
      }
      static now() {
        return earlyMorning.getTime();
      }
    }
    globalThis.Date = EarlyDate as unknown as DateConstructor;
    vi.spyOn(settingsSnapshot, 'readSettingsSnapshot').mockResolvedValue(
      mergeSettings({ schedule: { dayStartHour: 4 } }),
    );

    const treeOnly16 = [
      {
        key: 'C:\\Journals\\2026',
        title: '2026',
        isLeaf: false,
        type: 'directory',
        children: [
          {
            key: 'C:\\Journals\\2026\\2026-03',
            title: '2026-03',
            isLeaf: false,
            type: 'directory',
            children: [
              {
                key: 'C:\\Journals\\2026\\2026-03\\2026-03-16.md',
                title: '2026-03-16.md',
                isLeaf: true,
                type: 'file',
              },
            ],
          },
        ],
      },
    ];

    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      data: treeOnly16,
      todayDate: '2026-03-17',
    });

    let resolveUpsert!: (val: unknown) => void;
    upsertEntryMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveUpsert = resolve;
      }),
    );

    const { container } = renderWorkspace();
    const newBtn = (await screen.findByRole('button', { name: '新建今日日记' })) as HTMLButtonElement;
    const emptyTodayBtn = screen.getByRole('button', { name: '回到今天' }) as HTMLButtonElement;

    fireEvent.click(newBtn);
    fireEvent.click(emptyTodayBtn);
    fireEvent.click(newBtn);

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledTimes(1);
    });
    expect(upsertEntryMock).toHaveBeenCalledWith(expect.objectContaining({
      date: '2026-03-17',
      showInLibrary: true,
      createIfMissing: true,
      lifeLog: '',
    }));
    expect(container.querySelector('#notes-new-btn')).toBeDisabled();
    expect(screen.getByRole('button', { name: '回到今天' })).toBeDisabled();

    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      data: treeData,
      todayDate: '2026-03-17',
    });
    readFileMock.mockResolvedValue({ success: true, content: '' });

    await act(async () => {
      resolveUpsert({
        success: true,
        filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-17.md',
        journal: { date: '2026-03-17', lifeLog: '', showInLibrary: true, updatedAt: '2026-03-17T18:00:00.000Z' },
      });
    });

    await waitFor(() => {
      expect(container.querySelector('#notes-new-btn')).not.toBeDisabled();
    });
    expect(readFileMock).toHaveBeenCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
  });

  it('JNL-04: serializes meta updates without bounce-back, shows error on failure, and refreshes getMeta even when tree length is unchanged', async () => {
    const errorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as any);
    readFileMock.mockResolvedValue({
      success: true,
      content: 'today body',
    });
    getMetaMock
      .mockResolvedValueOnce({
        success: true,
        meta: { '2026-03-18': { mood: '平静', starred: false } },
      })
      .mockResolvedValueOnce({
        success: true,
        meta: { '2026-03-18': { mood: '充实', starred: true } },
      });

    let resolveFirstMeta!: (val: unknown) => void;
    let resolveSecondMeta!: (val: unknown) => void;
    updateMetaMock
      .mockImplementationOnce(() => new Promise((r) => { resolveFirstMeta = r; }))
      .mockImplementationOnce(() => new Promise((r) => { resolveSecondMeta = r; }))
      .mockResolvedValueOnce({ success: false, error: '日记不存在' });

    renderWorkspace();
    await clickOpenToday();
    await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 });

    // 连点星标：先收藏再取消收藏
    fireEvent.click(screen.getByRole('button', { name: '收藏此日记' }));
    fireEvent.click(screen.getByRole('button', { name: '取消收藏' }));

    await waitFor(() => {
      expect(updateMetaMock).toHaveBeenCalledTimes(1);
    });
    expect(updateMetaMock).toHaveBeenNthCalledWith(1, { date: '2026-03-18', starred: true });

    await act(async () => {
      resolveFirstMeta({ success: true, updatedAt: '2026-03-18T12:01:00.000Z' });
    });

    await waitFor(() => {
      expect(updateMetaMock).toHaveBeenCalledTimes(2);
    });
    expect(updateMetaMock).toHaveBeenNthCalledWith(2, { date: '2026-03-18', starred: false });

    await act(async () => {
      resolveSecondMeta({ success: true, updatedAt: '2026-03-18T12:02:00.000Z' });
    });

    expect(screen.getByRole('button', { name: '收藏此日记' })).toHaveAttribute('aria-pressed', 'false');

    // 失败时给出错误反馈并回滚
    fireEvent.click(screen.getByRole('button', { name: '收藏此日记' }));
    await waitFor(() => {
      expect(errorSpy).toHaveBeenCalledWith('日记不存在');
    });
    expect(screen.getByRole('button', { name: '收藏此日记' })).toHaveAttribute('aria-pressed', 'false');

    // 即使 fileTree.length 不变（始终为 1），刷新依然重新拉取 getMeta
    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('刷新'));
    await waitFor(() => {
      expect(getMetaMock).toHaveBeenCalledTimes(2);
    });
    expect(screen.getByRole('button', { name: '切换当日心情' })).toHaveTextContent('充实');
  });

  it('JNL-05: counts combined mood+search results, resets mood on openToday, and renders 清空搜索 DSButton in empty stage', async () => {
    getMetaMock.mockResolvedValue({
      success: true,
      meta: {
        '2026-03-18': { mood: '平静', starred: false },
        '2026-03-17': { mood: '开心', starred: false },
      },
    });
    searchMock.mockResolvedValue({
      success: true,
      results: [
        {
          path: 'C:\\Journals\\2026\\2026-03\\2026-03-17.md',
          title: '2026-03-17.md',
          relativePath: '2026\\2026-03\\2026-03-17.md',
          matchType: 'content',
          excerpt: 'match',
        },
      ],
    });
    readFileMock.mockResolvedValue({ success: true, content: 'today body' });

    const { container } = renderWorkspace();
    await screen.findByText('选择一篇日记开始查看');

    // 选心情「思考」+ 搜索 => 组合过滤实际叶子为 0，摘要显示 0 条而非 1 条
    fireEvent.click(container.querySelector('[data-notes-mood="思考"]')!);
    fireEvent.change(openJournalSearch(), { target: { value: 'match' } });

    await waitFor(() => {
      expect(screen.getByText('搜索结果 0 条')).toBeInTheDocument();
    });

    // 主区空态下有配套「清空搜索」DSButton
    const emptyStage = container.querySelector('.notes-empty-stage') as HTMLElement;
    const clearSearchBtn = within(emptyStage).getByRole('button', { name: '清空搜索' });
    fireEvent.click(clearSearchBtn);
    expect(screen.queryByText('搜索结果 0 条')).not.toBeInTheDocument();

    // 回到今天时同步重置 mood 筛选为全部，确保今日日记在树中可见
    await clickOpenToday();
    expect(container.querySelector('.notes-filter-chip[aria-pressed="true"]')).toHaveTextContent('全部');
    expect(await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 })).toHaveValue('today body');
  });

  it('JNL-07: hides outline when no file is active, disables outline menu item, and resets outline activeIndex on file switch', async () => {
    localStorage.setItem('notesOutlineOpen', 'true');
    readFileMock
      .mockResolvedValueOnce({
        success: true,
        content: '# 第一节\n\n内容一',
      })
      .mockResolvedValueOnce({
        success: true,
        content: '# 第二节\n\n内容二',
      });

    renderWorkspace();
    expect(await screen.findByText('选择一篇日记开始查看')).toBeInTheDocument();

    // 未打开任何日记时，不渲染大纲栏
    expect(screen.queryByTestId('notes-outline-rail')).not.toBeInTheDocument();

    // 打开第一篇，大纲出现并可高亮目录项
    fireEvent.click(screen.getByRole('button', { name: /2026-03-18/ }));
    const outline1 = await screen.findByTestId('notes-outline-rail');
    const heading1 = within(outline1).getByTestId('notes-outline-link');
    fireEvent.click(heading1);
    expect(heading1).toHaveClass('is-active');

    // 切换到第二篇，大纲重置 activeIndex
    fireEvent.click(screen.getByRole('button', { name: /2026-03-17/ }));
    await waitFor(() => {
      expect(screen.getByTestId('active-journal-path')).toHaveTextContent('2026-03-17.md');
    });
    const outline2 = await screen.findByTestId('notes-outline-rail');
    const heading2 = within(outline2).getByTestId('notes-outline-link');
    expect(heading2).toHaveTextContent('第二节');
    expect(heading2).not.toHaveClass('is-active');
  });

  it('queues follow-up write when content changes during in-flight write, wires reveal, guards empty template, and skips redundant mood clicks', async () => {
    let resolveFirstWrite!: (val: { success: boolean }) => void;
    writeFileMock.mockImplementationOnce(
      () => new Promise<{ success: boolean }>((resolve) => {
        resolveFirstWrite = resolve;
      }),
    );

    getMetaMock.mockResolvedValue({
      success: true,
      meta: { version: 1, entries: { '2026-03-18': { mood: '平静', starred: false } } },
    });
    readFileMock.mockResolvedValue({ success: true, content: '初始内容' });

    const { unmount } = renderWorkspace();
    await clickOpenToday();
    const editor = await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 });

    // Trigger first auto-save write while typing
    fireEvent.change(editor, { target: { value: '第一版修改' } });
    await waitFor(() => {
      expect(writeFileMock).toHaveBeenCalledTimes(1);
    });

    // Undo back to initial content while first write is still in flight
    fireEvent.change(editor, { target: { value: '初始内容' } });

    await act(async () => {
      resolveFirstWrite({ success: true });
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(writeFileMock).toHaveBeenCalledTimes(2);
    });
    expect(writeFileMock).toHaveBeenLastCalledWith(
      'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
      '初始内容',
    );

    // Clicking already-selected mood ('平静') is a no-op
    fireEvent.click(screen.getByRole('button', { name: '切换当日心情' }));
    const calmOption = await screen.findByRole('menuitem', { name: /平静/ });
    fireEvent.click(calmOption);
    expect(updateMetaMock).not.toHaveBeenCalled();

    // Empty body blocks saving template
    fireEvent.change(editor, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: '套用或管理日记模板' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '将当前内容存为模板…' }));
    expect(await screen.findByText(/当前日记正文为空|当前内容为空/)).toBeInTheDocument();

    // More menu wires reveal API
    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('在资源管理器中打开'));
    await waitFor(() => {
      expect(revealMock).toHaveBeenCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });

    // Sidebar resize cleans up listeners on blur and unmount
    const separator = screen.getByRole('separator', { name: '调整侧栏宽度' });
    fireEvent.mouseDown(separator, { clientX: 248 });
    fireEvent(window, new MouseEvent('mousemove', { clientX: 300, buttons: 1 }));
    expect(separator).toHaveAttribute('aria-valuenow', '300');
    fireEvent(window, new Event('blur'));
    fireEvent(window, new MouseEvent('mousemove', { clientX: 360, buttons: 1 }));
    expect(separator).toHaveAttribute('aria-valuenow', '300');

    fireEvent.mouseDown(separator, { clientX: 300 });
    unmount();
    fireEvent(window, new MouseEvent('mousemove', { clientX: 400, buttons: 1 }));
  });

  it('clears cached serverTodayDate when dayStartHour changes via DB_UPDATED_EVENT settings', async () => {
    // Clock is 2026-03-18 12:00, test DB_UPDATED_EVENT with settings triggers settings re-read
    const readSettingsSpy = vi.spyOn(settingsSnapshot, 'readSettingsSnapshot').mockResolvedValue(DEFAULT_SETTINGS);
    renderWorkspace();
    await screen.findByRole('button', { name: /打开今日日记/ });

    readSettingsSpy.mockResolvedValue(mergeSettings({ schedule: { dayStartHour: 6 } }));
    await act(async () => {
      window.dispatchEvent(new CustomEvent(DB_UPDATED_EVENT, { detail: { table: 'settings' } }));
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(readSettingsSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    });
  });

  it('T10-04: shows subtle read-only mirror notice on open-root and renders dismissible conflict backup banner', async () => {
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      conflicts: [
        {
          kind: 'unrecognized-file',
          filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-19.md',
          detectedAt: '2026-03-18T12:00:00.000Z',
        },
      ],
      data: treeData,
    });
    readFileMock.mockResolvedValue({
      success: true,
      content: 'DB 主库日记内容',
      conflict: {
        kind: 'external-modified',
        date: '2026-03-18',
        filePath: 'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
        backupPath: 'C:\\Journals\\.conflicts\\2026-03-18.conflict-999.md',
        detectedAt: '2026-03-18T12:01:00.000Z',
      },
    });

    const { container } = renderWorkspace();

    const conflictBanner = await screen.findByTestId('journal-mirror-conflict-banner');
    expect(conflictBanner).toHaveTextContent('未受管 .md 文件');
    expect(container.querySelector('.notes-journal-notice')).toBeNull();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();

    await clickOpenToday();

    const backupBanner = await screen.findByTestId('journal-mirror-conflict-banner');
    expect(backupBanner).toHaveTextContent('2026-03-18.conflict-999.md');
    expect(screen.getByRole('textbox', { name: 'journal-editor' })).toHaveValue('DB 主库日记内容');

    fireEvent.click(within(backupBanner).getByRole('button', { name: '查看冲突备份' }));
    await waitFor(() => {
      expect(openPathMock).toHaveBeenCalledWith('C:\\Journals\\.conflicts');
    });

    fireEvent.click(within(backupBanner).getByRole('button', { name: '知道了' }));
    expect(screen.queryByTestId('journal-mirror-conflict-banner')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    expect(await screen.findByText('文件与工作区（只读镜像）')).toBeInTheDocument();
    fireEvent.click(await screen.findByText('打开日记主文件夹'));
    await waitFor(() => {
      expect(openRootMock).toHaveBeenCalled();
    });
    expect(await screen.findByText(/本地日记文件夹仅为只读镜像/)).toBeInTheDocument();
  });

  it('AUD-026: passes baseDir, rootDir, and requireRootDir to MdxEditorWrapper', async () => {
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      data: treeData,
    });
    readFileMock.mockResolvedValue({ success: true, content: '日记正文' });

    renderWorkspace();
    await clickOpenToday();

    const activePathEl = await screen.findByTestId('active-journal-path');
    expect(activePathEl).toHaveAttribute('data-base-dir', 'C:\\Journals\\2026\\2026-03');
    expect(activePathEl).toHaveAttribute('data-root-dir', 'C:\\Journals');
    expect(activePathEl).toHaveAttribute('data-require-root-dir', 'true');
  });

  it('does not let rolling_back->idle preempt journal forceReload and coordinates in-flight save during force undo', async () => {
    resetExternalAgentLeaseStateForTests();
    journalChangedCallback = undefined;
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      data: treeData,
    });
    readFileMock.mockResolvedValue({
      success: true,
      content: '批次后日记',
      sha256: 'j-sha-2',
      updatedAt: '2026-03-18T12:00:00.000Z',
    });

    let resolveWrite!: (res: { success: boolean; code?: string; error?: string }) => void;
    writeFileMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveWrite = resolve;
      }),
    );

    renderWorkspace();
    await clickOpenToday();

    const editor = await screen.findByRole('textbox', { name: 'journal-editor' });
    expect(editor).toHaveValue('批次后日记');

    // 触发修改并等待防抖进入 saving 在途态
    fireEvent.change(editor, { target: { value: '未保存手工补记' } });
    await waitFor(() => {
      expect(writeFileMock).toHaveBeenCalledTimes(1);
    });

    const events: string[] = [];
    let resolveReloadTree!: (res: { success: boolean; rootPath: string; data: typeof treeData }) => void;
    readDirMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveReloadTree = resolve;
      }),
    );
    readFileMock.mockResolvedValue({
      success: true,
      content: '批次前日记',
      sha256: 'j-sha-1',
      updatedAt: '2026-03-18T11:00:00.000Z',
    });

    const txPromise = runWithForceExternalUndoTransaction(async () => {
      events.push('undo-invoked');
      setExternalAgentLeaseState({
        mode: 'rolling_back',
        leaseId: null,
        batchId: 'jb-1',
        clientId: 'codex',
        clientDisplayName: 'OpenAI Codex',
        currentActionSummary: '撤销中',
        startedAt: null,
        lastHeartbeatAt: null,
        expiresAt: null,
        readCountActive: 0,
        deferredFocusCount: 0,
        deferredFocusItems: [],
        dirtySourceIds: [],
        lastError: null,
      });
      journalChangedCallback?.({ forceReload: true, reason: 'external-undo' });
      // 紧跟非强制刷新与 rolling_back -> idle
      journalChangedCallback?.();
      setExternalAgentLeaseState({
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
      });
      return { ok: true };
    });

    await new Promise((r) => setTimeout(r, 20));
    expect(events).toEqual([]);

    await act(async () => {
      events.push('write-resolved');
      resolveWrite({ success: false, code: 'EXTERNAL_WRITE_LEASE_ACTIVE', error: 'locked' });
      await txPromise;
      await Promise.resolve();
      resolveReloadTree({
        success: true,
        rootPath: 'C:\\Journals',
        data: treeData,
      });
      await Promise.resolve();
    });

    expect(events).toEqual(['write-resolved', 'undo-invoked']);
    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'journal-editor' })).toHaveValue('批次前日记');
    });
    expect(writeFileMock).toHaveBeenCalledTimes(1);
    resetExternalAgentLeaseStateForTests();
  });
});

import '@testing-library/jest-dom';
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JournalLibraryPage from './index';

const readDirMock = vi.fn();
const readFileMock = vi.fn();
const writeFileMock = vi.fn();
const searchMock = vi.fn();
const openRootMock = vi.fn();
const openPathMock = vi.fn();
const revealMock = vi.fn();
const upsertEntryMock = vi.fn();

const RealDate = Date;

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
  }),
}));

vi.mock('../Notes/components/Editor/MdxEditorWrapper', () => {
  const MockMdxEditorWrapper = ({
    markdown,
    fileName,
    onChange,
  }: {
    markdown: string;
    fileName: string | null;
    onChange: (value: string) => void;
  }) => {
    const [isPreviewMode, setIsPreviewMode] = React.useState(false);
    return (
      <div>
        <div data-testid="active-journal-path">{fileName}</div>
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

const openMissingTodayPrompt = async () => {
  await clickOpenToday();
  await screen.findByText('今天还没有日记', {}, { timeout: 3000 });
  return screen.getByRole('dialog');
};

const clickOpenToday = async () => {
  const openTodayButtons = await screen.findAllByRole('button', { name: '回到今天' });
  await act(async () => {
    fireEvent.click(openTodayButtons[0]);
  });
};

describe('JournalLibraryPage', () => {
  beforeEach(() => {
    const fixed = new RealDate(2026, 2, 18, 12, 0, 0);
    class MockDate extends RealDate {
      constructor(...args: ConstructorParameters<typeof Date>) {
        if (args.length === 0) {
          return fixed;
        }
        return new RealDate(...args);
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
  });

  afterEach(() => {
    globalThis.Date = RealDate;
  });

  it('opens today when 回到今天 is clicked after the initial list render', async () => {
    readFileMock.mockResolvedValue({
      success: true,
      content: 'today body',
    });

    render(<JournalLibraryPage />);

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

    render(<JournalLibraryPage />);

    fireEvent.change(await screen.findByRole('textbox', { name: '搜索笔记' }), {
      target: { value: '2026-03-17' },
    });

    await waitFor(() => {
      expect(searchMock).toHaveBeenCalledWith('2026-03-17', { limit: 50 });
    });

    fireEvent.click(await screen.findByRole('button', { name: /2026-03-17\.md/i }));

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

    render(<JournalLibraryPage />);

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

    render(<JournalLibraryPage />);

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

    render(<JournalLibraryPage />);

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

    render(<JournalLibraryPage />);

    expect((await screen.findAllByRole('button', { name: '回到今天' })).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: '打开日记库根目录' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '新建笔记' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '导入 Markdown' })).not.toBeInTheDocument();

    fireEvent.change(await screen.findByRole('textbox', { name: '搜索笔记' }), {
      target: { value: '2026-03-17' },
    });

    await waitFor(() => {
      expect(searchMock).toHaveBeenCalledWith('2026-03-17', { limit: 50 });
    });

    fireEvent.click(await screen.findByRole('button', { name: /2026-03-17\.md/i }));

    await waitFor(() => {
      expect(readFileMock).toHaveBeenLastCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-17.md');
    });

    await clickOpenToday();

    await waitFor(() => {
      expect(readFileMock).toHaveBeenLastCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });

    fireEvent.click(screen.getByRole('button', { name: '打开日记库根目录' }));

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

    render(<JournalLibraryPage />);

    expect(await screen.findByText('选择一篇日记开始查看')).toBeInTheDocument();

    await clickOpenToday();

    await waitFor(() => {
      expect(readFileMock).not.toHaveBeenCalled();
    });
    expect(screen.queryByRole('textbox', { name: 'journal-editor' })).not.toBeInTheDocument();
  });

  it('shows an explicit prompt when today journal is missing', async () => {
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      data: treeWithoutToday,
    });

    render(<JournalLibraryPage />);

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

    render(<JournalLibraryPage onNavigate={onNavigate} />);

    const modal = await openMissingTodayPrompt();
    fireEvent.click(within(modal).getByRole('button', { name: '跳到每日总结' }));

    expect(onNavigate).toHaveBeenCalledWith('1');
  });

  it('creates today journal from the template when requested from the missing-today prompt', async () => {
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

    render(<JournalLibraryPage />);

    const modal = await openMissingTodayPrompt();
    fireEvent.click(within(modal).getByRole('button', { name: '直接创建' }));

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith({
        date: '2026-03-18',
        lifeLog: '# Today\n\nTemplate body',
        showInLibrary: true,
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

    render(<JournalLibraryPage />);

    const modal = await openMissingTodayPrompt();
    fireEvent.click(within(modal).getByRole('button', { name: '直接创建' }));

    await waitFor(() => {
      expect(upsertEntryMock).toHaveBeenCalledWith({
        date: '2026-03-18',
        lifeLog: '',
        showInLibrary: true,
      });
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

  it('keeps the cleared journal visible because deletion is not officially open yet', async () => {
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

    render(<JournalLibraryPage />);

    expect(
      await screen.findByText('当前阶段日记库仍不开放正式删除入口，清空正文只会保留为空白日记。'),
    ).toBeInTheDocument();
    expect(screen.getByRole('note').getAttribute('style') ?? '').toContain('var(--color-text-secondary)');

    await clickOpenToday();
    const editor = await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 });
    fireEvent.change(editor, { target: { value: '' } });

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
  });

  it('renders an entry back to notes and navigates there', async () => {
    const onNavigate = vi.fn();

    render(<JournalLibraryPage onNavigate={onNavigate} />);

    const button = await screen.findByRole('button', { name: /打开笔记/ });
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

    render(<JournalLibraryPage />);

    await clickOpenToday();

    await waitFor(() => {
      expect(readFileMock).toHaveBeenLastCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });
    expect(
      await screen.findByRole('textbox', { name: 'journal-editor' }, { timeout: 5000 }),
    ).toHaveValue('today body');
  });
});

import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import JournalLibraryPage from './index';

const readDirMock = vi.fn();
const readFileMock = vi.fn();
const writeFileMock = vi.fn();
const searchMock = vi.fn();
const openRootMock = vi.fn();
const openPathMock = vi.fn();
const revealMock = vi.fn();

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
    upsertEntry: vi.fn(),
  }),
}));

vi.mock('../Notes/components/Editor/MdxEditorWrapper', () => ({
  default: ({
    markdown,
    fileName,
    onChange,
  }: {
    markdown: string;
    fileName: string | null;
    onChange: (value: string) => void;
  }) => (
    <div>
      <div data-testid="active-journal-path">{fileName}</div>
      <textarea
        aria-label="journal-editor"
        value={markdown}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  ),
}));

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

describe('JournalLibraryPage', () => {
  beforeEach(() => {
    const fixed = new RealDate('2026-03-18T10:00:00.000Z');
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
    revealMock.mockReset();
  });

  afterEach(() => {
    globalThis.Date = RealDate;
  });

  it('opens today when a non-empty journal exists', async () => {
    readFileMock.mockResolvedValue({
      success: true,
      content: 'today body',
    });

    render(<JournalLibraryPage />);

    await waitFor(() => {
      expect(readFileMock).toHaveBeenCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });
    expect(await screen.findByRole('textbox', { name: 'journal-editor' })).toHaveValue('today body');
  });

  it('opens a search result in the editor', async () => {
    readFileMock
      .mockResolvedValueOnce({
        success: true,
        content: 'today body',
      })
      .mockResolvedValueOnce({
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
    expect(screen.getByRole('textbox', { name: 'journal-editor' })).toHaveValue('searched body');
  });

  it('saves edited markdown through journalLibraryAPI.writeFile', async () => {
    readFileMock.mockResolvedValue({
      success: true,
      content: 'today body',
    });

    render(<JournalLibraryPage />);

    const editor = await screen.findByRole('textbox', { name: 'journal-editor' });
    fireEvent.change(editor, { target: { value: 'today body updated' } });

    await waitFor(() => {
      expect(writeFileMock).toHaveBeenCalledWith(
        'C:\\Journals\\2026\\2026-03\\2026-03-18.md',
        'today body updated',
      );
    });
  });

  it('shows journal-only actions and hides note-only actions', async () => {
    readFileMock
      .mockResolvedValueOnce({
        success: true,
        content: 'today body',
      })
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

    expect(await screen.findByRole('button', { name: '回到今天' })).toBeInTheDocument();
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

    fireEvent.click(screen.getByRole('button', { name: '回到今天' }));

    await waitFor(() => {
      expect(readFileMock).toHaveBeenLastCalledWith('C:\\Journals\\2026\\2026-03\\2026-03-18.md');
    });

    fireEvent.click(screen.getByRole('button', { name: '打开日记库根目录' }));

    await waitFor(() => {
      expect(openRootMock).toHaveBeenCalledTimes(1);
    });
  });
});

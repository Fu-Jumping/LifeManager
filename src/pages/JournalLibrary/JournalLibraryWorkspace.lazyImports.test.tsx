import '@testing-library/jest-dom';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

const readDirMock = vi.fn();
const readFileMock = vi.fn();
const writeFileMock = vi.fn();
const searchMock = vi.fn();
const openRootMock = vi.fn();
const openPathMock = vi.fn();
const revealMock = vi.fn();
const upsertEntryMock = vi.fn();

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

describe('JournalLibraryWorkspace lazy editor imports', () => {
  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('renders the journal list without importing the mdx editor before a file is opened', async () => {
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      data: [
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
              ],
            },
          ],
        },
      ],
    });
    readFileMock.mockResolvedValue({
      success: true,
      content: 'today body',
    });
    writeFileMock.mockResolvedValue({ success: true });
    searchMock.mockResolvedValue({
      success: true,
      results: [],
    });
    openRootMock.mockResolvedValue({ success: true });
    openPathMock.mockResolvedValue({ success: true });
    revealMock.mockResolvedValue({ success: true });
    upsertEntryMock.mockResolvedValue({ success: false });

    vi.doMock('../Notes/components/Editor/MdxEditorWrapper', () => {
      throw new Error('journal mdx editor should not be imported before a journal is opened');
    });

    const { default: JournalLibraryWorkspace } = await import('./JournalLibraryWorkspace');

    render(<JournalLibraryWorkspace />);

    expect(await screen.findByText('选择一篇日记开始查看')).toBeInTheDocument();
    expect(screen.getByText('2026')).toBeInTheDocument();
    expect(readFileMock).not.toHaveBeenCalled();
  });

  it('renders the empty journal state without importing the mdx editor', async () => {
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      data: [],
    });
    readFileMock.mockResolvedValue({
      success: true,
      content: '',
    });
    writeFileMock.mockResolvedValue({ success: true });
    searchMock.mockResolvedValue({
      success: true,
      results: [],
    });
    openRootMock.mockResolvedValue({ success: true });
    openPathMock.mockResolvedValue({ success: true });
    revealMock.mockResolvedValue({ success: true });
    upsertEntryMock.mockResolvedValue({ success: false });

    vi.doMock('../Notes/components/Editor/MdxEditorWrapper', () => {
      throw new Error('journal mdx editor should not be imported when no journal is selected');
    });

    const { default: JournalLibraryWorkspace } = await import('./JournalLibraryWorkspace');

    render(<JournalLibraryWorkspace />);

    expect(await screen.findByText('还没有可查看的日记')).toBeInTheDocument();
  });

  it('renders the journal page without importing the notes page shell', async () => {
    readDirMock.mockResolvedValue({
      success: true,
      rootPath: 'C:\\Journals',
      data: [],
    });
    readFileMock.mockResolvedValue({
      success: true,
      content: '',
    });
    writeFileMock.mockResolvedValue({ success: true });
    searchMock.mockResolvedValue({
      success: true,
      results: [],
    });
    openRootMock.mockResolvedValue({ success: true });
    openPathMock.mockResolvedValue({ success: true });
    revealMock.mockResolvedValue({ success: true });
    upsertEntryMock.mockResolvedValue({ success: false });

    vi.doMock('../Notes', () => {
      throw new Error('journal page should not import the notes page shell');
    });

    const { default: JournalLibraryWorkspace } = await import('./JournalLibraryWorkspace');

    render(<JournalLibraryWorkspace />);

    expect(await screen.findByText('还没有可查看的日记')).toBeInTheDocument();
  });
});

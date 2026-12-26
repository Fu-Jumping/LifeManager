import React from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLocalImagePreviewHandler } from '../../../components/markdown/localImagePreview';
import PrototypeFileTree from '../components/FileSidebar/PrototypeFileTree';
import { validateNoteSegmentName } from '../utils/path';

const fs = process.getBuiltinModule('fs');
const path = process.getBuiltinModule('path');

const mockMediaAuth = vi.hoisted(() => ({
  ensureLocalMediaAuthorized: vi.fn(),
}));

const mockJournalApi = vi.hoisted(() => ({
  getRoot: vi.fn(),
  readDir: vi.fn(),
  readMeta: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  upsertEntry: vi.fn(),
  updateMeta: vi.fn(),
  reveal: vi.fn(),
  openRoot: vi.fn(),
  openPath: vi.fn(),
  search: vi.fn(),
}));

const mockNotesApi = vi.hoisted(() => ({
  readFile: vi.fn(),
}));

const mockSettings = vi.hoisted(() => ({
  readSettingsSnapshot: vi.fn(),
}));

vi.mock('../../../services/mediaAuthorization', () => ({
  ensureLocalMediaAuthorized: mockMediaAuth.ensureLocalMediaAuthorized,
  useAuthorizedLocalMediaUrl: (src?: string) => src ?? '',
}));

vi.mock('../../../services/journalLibrary', () => ({
  getJournalLibraryAPI: () => mockJournalApi,
}));

vi.mock('../../../services/notes', () => ({
  getNotesAPI: () => mockNotesApi,
}));

vi.mock('../../../services/settingsSnapshot', () => ({
  readSettingsSnapshot: mockSettings.readSettingsSnapshot,
}));

vi.mock('../../../services/dbSnapshot', () => ({
  invalidateRawDbSnapshot: vi.fn(),
}));

import { useJournalLibrary } from '../../JournalLibrary/hooks/useJournalLibrary';
import NotesExportApp from '../NotesExportApp';

describe('Batch 3B AUD-218, AUD-254, AUD-255 (UI/path): Notes security & journal logical day boundary', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockMediaAuth.ensureLocalMediaAuthorized.mockResolvedValue(undefined);
    Reflect.set(window, 'electronAPI', {
      ...((Reflect.get(window, 'electronAPI') as object | undefined) ?? {}),
      authorizeMediaPaths: vi.fn().mockResolvedValue({ success: true }),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    'https://example.com/photo.png',
    'javascript:alert(1)',
  ])('AUD-218: localImagePreviewHandler never calls ensureLocalMediaAuthorized for %s', async (src) => {
    const handler = createLocalImagePreviewHandler(() => ({
      baseDir: 'C:\\notes',
      rootDir: 'C:\\notes',
      requireRootDir: true,
    }));

    await handler(src);
    expect(mockMediaAuth.ensureLocalMediaAuthorized).not.toHaveBeenCalled();
  });

  it('AUD-218: localImagePreviewHandler authorizes valid relative local image paths', async () => {
    const handler = createLocalImagePreviewHandler(() => ({
      baseDir: 'C:\\notes\\sub',
      rootDir: 'C:\\notes',
      requireRootDir: true,
    }));

    const resolved = await handler('./pic.png');
    expect(mockMediaAuth.ensureLocalMediaAuthorized).toHaveBeenCalledWith(['C:/notes/sub/pic.png']);
    expect(resolved).toContain('lifemanager-file://');
  });

  it('AUD-218: NotesExportApp does not import MarkdownReadRenderer and excludes code blocks from preauth', async () => {
    const exportAppPath = path.resolve(process.cwd(), 'src/pages/Notes/NotesExportApp.tsx');
    const source = fs.readFileSync(exportAppPath, 'utf8');
    expect(source).not.toMatch(/MarkdownReadRenderer/);

    const originalSearch = window.location.search;
    window.history.replaceState({}, '', '?filePath=C%3A%5Cnotes%5Cdoc.md&rootPath=C%3A%5Cnotes');
    try {
      mockNotesApi.readFile.mockResolvedValue({
        success: true,
        rootPath: 'C:\\notes',
        content: [
          '```html',
          '<img src="./inside-fence.png" />',
          '![inside-fence](./inside-fence-md.png)',
          '```',
          '',
          '行内代码 `<img src="./inside-inline.png" />` 与 `![inline](./inside-inline-md.png)`。',
          '',
          '真实图片 ![real](./real-pic.png)',
          '<img src="./real-html.png" />',
        ].join('\n'),
      });

      render(React.createElement(NotesExportApp));

      await waitFor(() => {
        expect(mockMediaAuth.ensureLocalMediaAuthorized).toHaveBeenCalledTimes(1);
      });

      const authorizedPaths = mockMediaAuth.ensureLocalMediaAuthorized.mock.calls[0]?.[0] as string[];
      expect(authorizedPaths).toContain('C:/notes/real-pic.png');
      expect(authorizedPaths).toContain('C:/notes/real-html.png');
      expect(authorizedPaths).not.toContain('C:/notes/inside-fence.png');
      expect(authorizedPaths).not.toContain('C:/notes/inside-fence-md.png');
      expect(authorizedPaths).not.toContain('C:/notes/inside-inline.png');
      expect(authorizedPaths).not.toContain('C:/notes/inside-inline-md.png');
    } finally {
      window.history.replaceState({}, '', originalSearch || '/');
    }
  });

  it('AUD-254: useJournalLibrary invalidates stale serverTodayDate across dayStartHour rollover', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 26, 3, 50, 0));

    mockSettings.readSettingsSnapshot.mockResolvedValue({ schedule: { dayStartHour: 4 } });
    mockJournalApi.getRoot.mockResolvedValue({ success: true, rootPath: 'C:\\journals' });
    mockJournalApi.readDir.mockResolvedValue({
      success: true,
      rootPath: 'C:\\journals',
      todayDate: '2026-12-25',
      data: [{ key: 'C:\\journals\\2026-12-25.md', title: '2026-12-25.md', isLeaf: true }],
    });
    mockJournalApi.readMeta.mockResolvedValue({ success: true, meta: {} });
    mockJournalApi.readFile.mockResolvedValue({ success: true, content: 'hello' });
    mockJournalApi.upsertEntry.mockResolvedValue({
      success: true,
      filePath: 'C:\\journals\\2026-12-26.md',
      journal: { date: '2026-12-26', lifeLog: '', updatedAt: '2026-12-26T04:05:00.000Z' },
    });

    const { result } = renderHook(() => useJournalLibrary());

    await act(async () => {
      await vi.runOnlyPendingTimersAsync();
    });
    expect(result.current.todayDate).toBe('2026-12-25');

    vi.setSystemTime(new Date(2026, 11, 26, 4, 5, 0));

    await act(async () => {
      await result.current.createTodayJournal('新的一天');
    });

    expect(mockJournalApi.upsertEntry).toHaveBeenCalledWith(
      expect.objectContaining({ date: '2026-12-26' }),
    );
  });

  it.each([
    'CONIN$',
    'CONOUT$',
    'CLOCK$',
    'COM0',
    'LPT0',
    'COM¹',
    'LPT²',
    'COM³',
    'conin$.md',
    'com0.md',
  ])('AUD-255: validateNoteSegmentName rejects Windows reserved/superscript device name %s', (badName) => {
    expect(validateNoteSegmentName(badName)).not.toBeNull();
  });

  it('AUD-255: PrototypeFileTree preserves .md suffix when renaming a directory ending in .md, and strips .md for files', async () => {
    render(
      React.createElement(PrototypeFileTree, {
        treeData: [
          {
            key: 'C:\\notes\\archive.md',
            title: 'archive.md',
            type: 'directory',
            isLeaf: false,
            children: [],
          },
          {
            key: 'C:\\notes\\daily.md',
            title: 'daily.md',
            type: 'file',
            isLeaf: true,
          },
        ],
        activeFile: null,
        onSelect: vi.fn(),
        onDelete: vi.fn(),
        onMove: vi.fn(),
        onRenameCommit: vi.fn(),
      }),
    );

    fireEvent.click(screen.getByRole('button', { name: '管理文件夹archive.md' }));
    const renameDirItem = await screen.findByText('重命名');
    fireEvent.click(renameDirItem);
    const dirInput = await screen.findByLabelText('重命名文件夹') as HTMLInputElement;
    expect(dirInput.value).toBe('archive.md');
    fireEvent.keyDown(dirInput, { key: 'Escape' });

    fireEvent.click(screen.getByRole('button', { name: '更多操作' }));
    const renameFileItems = await screen.findAllByText('重命名');
    fireEvent.click(renameFileItems[renameFileItems.length - 1]!);
    const fileInput = await screen.findByLabelText('重命名笔记') as HTMLInputElement;
    expect(fileInput.value).toBe('daily');
  });
});

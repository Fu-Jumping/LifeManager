import '@testing-library/jest-dom';
import React from 'react';
import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NotesPage from '../index';

const topBarSpy = vi.fn();
const exportPDFMock = vi.fn(async () => ({ success: true, filePath: 'C:\\exports\\note.pdf' }));
const flushPendingSaveMock = vi.fn(async () => true);

const hookState = {
  rootPath: 'C:\\notes',
  fileTree: [],
  activeFile: null as string | null,
  draftContent: '',
  persistedContent: '',
  fileContent: '',
  isLoading: false,
  isSaving: false,
  saveState: 'idle' as const,
  loadTree: vi.fn(),
  openFile: vi.fn(),
  saveFile: vi.fn(),
  updateDraft: vi.fn(),
  flushPendingSave: flushPendingSaveMock,
  createFile: vi.fn(),
  renameNode: vi.fn(),
  deleteNode: vi.fn(),
  moveNode: vi.fn(),
  canBack: false,
  canForward: false,
  back: vi.fn(),
  forward: vi.fn(),
  setFileContent: vi.fn(),
  setRoot: vi.fn(),
};

vi.mock('../components/TopBar/NotesTopBar', () => ({
  default: (props: any) => {
    topBarSpy(props);
    return <div data-testid="notes-topbar-mock" />;
  },
}));

vi.mock('../components/Editor/MdxEditorWrapper', () => ({
  default: () => <div data-testid="mdx-editor" />,
}));

vi.mock('../hooks/useFileSystem', () => ({
  useFileSystem: () => hookState,
}));

vi.mock('../../../services/notes', () => ({
  getNotesAPI: () => ({
    readDir: vi.fn(),
    readFile: vi.fn(),
    writeFile: vi.fn(),
    create: vi.fn(),
    rename: vi.fn(),
    delete: vi.fn(),
    move: vi.fn(),
    reveal: vi.fn(async () => ({ success: true })),
    openPath: vi.fn(async () => ({ success: true })),
    importMarkdown: vi.fn(async () => ({ success: true })),
    getRoot: vi.fn(async () => 'C:\\notes'),
    setRoot: vi.fn(async () => ({ success: true })),
    exportPDF: exportPDFMock,
  }),
}));

describe('Notes PDF export entry', () => {
  beforeEach(() => {
    topBarSpy.mockClear();
    exportPDFMock.mockClear();
    flushPendingSaveMock.mockClear();
    hookState.activeFile = null;
    hookState.fileContent = '';
    hookState.draftContent = '';
  });

  it('disables the export menu item when there is no active note', () => {
    render(<NotesPage />);
    const props = topBarSpy.mock.calls[0]?.[0];
    const items = props?.moreMenuItems || [];
    const exportItem = items.find((item: any) => item?.key === 'export-pdf');
    expect(exportItem?.disabled).toBe(true);
  });

  it('flushes pending edits and passes the current file path to the export API', async () => {
    hookState.activeFile = 'C:\\notes\\active.md';
    hookState.fileContent = '# Active note';
    hookState.draftContent = '# Active note';

    render(<NotesPage />);
    const props = topBarSpy.mock.calls[0]?.[0];

    await act(async () => {
      await props?.onMoreMenuClick?.({ key: 'export-pdf' });
    });

    expect(flushPendingSaveMock).toHaveBeenCalled();
    expect(exportPDFMock).toHaveBeenCalledWith({ filePath: 'C:\\notes\\active.md' });
  });
});

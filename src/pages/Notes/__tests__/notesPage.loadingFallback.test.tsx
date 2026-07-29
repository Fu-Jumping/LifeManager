import '@testing-library/jest-dom';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

const SLOW_NOTES_LOADING_TEST_TIMEOUT_MS = 60000;

const hookState = {
  rootPath: 'C:\\notes',
  fileTree: [] as any[],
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
  flushPendingSave: vi.fn(async () => true),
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

vi.mock('../../../components/CustomLoading', () => ({
  default: () => <div data-testid="custom-loading">custom-loading</div>,
}));

vi.mock('../hooks/useFileSystem', () => ({
  useFileSystem: () => hookState,
}));

vi.mock('../../../services/notes', () => ({
  getNotesAPI: () => ({
    search: vi.fn(async () => ({ success: true, results: [] })),
    reveal: vi.fn(async () => ({ success: true })),
    openPath: vi.fn(async () => ({ success: true })),
    importMarkdown: vi.fn(async () => ({ success: true })),
    exportPDF: vi.fn(async () => ({ success: true })),
  }),
}));

describe('NotesPage loading fallbacks', () => {
  beforeEach(() => {
    hookState.rootPath = 'C:\\notes';
    hookState.fileTree = [];
    hookState.activeFile = null;
    hookState.fileContent = '';
    hookState.draftContent = '';
    hookState.isLoading = false;
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.resetModules();
    vi.clearAllMocks();
  });

  it('uses the shared custom loading indicator while the note tree is initializing', async () => {
    vi.doMock('../components/Editor/MdxEditorWrapper', () => ({
      default: () => <div data-testid="mdx-editor" />,
    }));
    vi.doMock('../../JournalLibrary/JournalLibraryWorkspace', () => ({
      default: () => <div data-testid="journal-workspace">journal workspace</div>,
    }));

    const { default: NotesPage } = await import('../index');

    hookState.isLoading = true;

    render(<NotesPage />);

    expect(screen.getAllByTestId('custom-loading').length).toBeGreaterThan(0);
  }, SLOW_NOTES_LOADING_TEST_TIMEOUT_MS);

  it('uses the shared custom loading indicator while the journal workspace chunk is loading', async () => {
    vi.doMock('../components/Editor/MdxEditorWrapper', () => ({
      default: () => <div data-testid="mdx-editor" />,
    }));
    vi.doMock('../../JournalLibrary/JournalLibraryWorkspace', async () => {
      await new Promise(() => {});
      return {
        default: () => <div data-testid="journal-workspace">journal workspace</div>,
      };
    });

    const { default: NotesPage } = await import('../index');

    render(<NotesPage requestedLibraryMode="journals" />);

    expect(screen.getAllByTestId('custom-loading').length).toBeGreaterThan(0);
  }, SLOW_NOTES_LOADING_TEST_TIMEOUT_MS);

  it('uses the shared custom loading indicator while the editor chunk is loading', async () => {
    vi.doMock('../components/Editor/MdxEditorWrapper', async () => {
      await new Promise(() => {});
      return {
        default: () => <div data-testid="mdx-editor" />,
      };
    });
    vi.doMock('../../JournalLibrary/JournalLibraryWorkspace', () => ({
      default: () => <div data-testid="journal-workspace">journal workspace</div>,
    }));

    const { default: NotesPage } = await import('../index');

    hookState.activeFile = 'C:\\notes\\active.md';
    hookState.fileContent = '# Active note';
    hookState.draftContent = '# Active note';

    render(<NotesPage />);

    expect(screen.getAllByTestId('custom-loading').length).toBeGreaterThan(0);
  });
});

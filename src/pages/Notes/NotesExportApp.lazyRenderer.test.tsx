import '@testing-library/jest-dom';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const readFileMock = vi.fn();
const notifyReadyMock = vi.fn();

vi.mock('../../services/notes', () => ({
  getNotesAPI: () => ({
    readFile: readFileMock,
  }),
}));

describe('NotesExportApp lazy renderer', () => {
  beforeEach(() => {
    readFileMock.mockReset();
    notifyReadyMock.mockReset();
    window.history.pushState({}, '', '/?notes-export=1');
    (window as Window & { notesExportInternal?: { notifyReady: () => void } }).notesExportInternal = {
      notifyReady: notifyReadyMock,
    };
  });

  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    window.history.pushState({}, '', '/');
    delete (window as Window & { notesExportInternal?: { notifyReady: () => void } }).notesExportInternal;
  });

  it('renders the missing-path error without importing the mdx renderer', async () => {
    vi.doMock('@mdxeditor/editor', () => {
      throw new Error('mdx editor should not be imported when note path is missing');
    });

    const { default: NotesExportApp } = await import('./NotesExportApp');

    render(<NotesExportApp />);

    expect(await screen.findByText('Missing note path')).toBeInTheDocument();
  });

  it('loads the export renderer after note content is ready', async () => {
    window.history.pushState({}, '', '/?notes-export=1&filePath=C%3A%5Cnotes%5Cdaily.md');
    readFileMock.mockResolvedValue({
      success: true,
      content: '# Daily note',
    });

    vi.doMock('@mdxeditor/editor', async () => {
      const ReactModule = await import('react');
      return {
        AdmonitionDirectiveDescriptor: {},
        MDXEditor: ({ markdown }: { markdown: string }) => (
          <div data-testid="notes-export-renderer">{markdown}</div>
        ),
        codeBlockPlugin: () => ({}),
        codeMirrorPlugin: () => ({}),
        directivesPlugin: () => ({}),
        frontmatterPlugin: () => ({}),
        headingsPlugin: () => ({}),
        imagePlugin: () => ({}),
        linkDialogPlugin: () => ({}),
        linkPlugin: () => ({}),
        listsPlugin: () => ({}),
        quotePlugin: () => ({}),
        tablePlugin: () => ({}),
        thematicBreakPlugin: () => ({}),
        default: ReactModule,
      };
    });

    const { default: NotesExportApp } = await import('./NotesExportApp');

    render(<NotesExportApp />);

    expect(await screen.findByTestId('notes-export-renderer')).toHaveTextContent('# Daily note');

    await waitFor(() => {
      expect(notifyReadyMock).toHaveBeenCalledTimes(1);
    });
  });
});

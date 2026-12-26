import '@testing-library/jest-dom';
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const readFileMock = vi.fn();
const notifyReadyMock = vi.fn();
const notifyErrorMock = vi.fn();

vi.mock('../../services/notes', () => ({
  getNotesAPI: () => ({
    readFile: readFileMock,
  }),
}));

describe('NotesExportApp lazy renderer', () => {
  beforeEach(() => {
    readFileMock.mockReset();
    notifyReadyMock.mockReset();
    notifyErrorMock.mockReset();
    window.history.pushState({}, '', '/?notes-export=1');
    (window as Window & {
      notesExportInternal?: { notifyReady: () => void; notifyError?: (message?: string) => void };
    }).notesExportInternal = {
      notifyReady: notifyReadyMock,
      notifyError: notifyErrorMock,
    };
  });

  afterEach(() => {
    vi.resetModules();
    vi.clearAllMocks();
    window.history.pushState({}, '', '/');
    delete (window as Window & {
      notesExportInternal?: { notifyReady: () => void; notifyError?: (message?: string) => void };
    }).notesExportInternal;
  });

  it('renders the missing-path error without importing the mdx renderer and notifies error instead of ready', async () => {
    vi.doMock('@mdxeditor/editor', () => {
      throw new Error('mdx editor should not be imported when note path is missing');
    });

    const { default: NotesExportApp } = await import('./NotesExportApp');

    render(<NotesExportApp />);

    expect(await screen.findByText('缺少笔记路径')).toBeInTheDocument();

    await waitFor(() => {
      expect(notifyErrorMock).toHaveBeenCalledWith('缺少笔记路径');
    });
    expect(notifyReadyMock).not.toHaveBeenCalled();
  });

  it('notifies error without calling notifyReady when reading the target note fails', async () => {
    window.history.pushState({}, '', '/?notes-export=1&filePath=C%3A%5Cnotes%5Cmissing.md');
    readFileMock.mockResolvedValue({
      success: false,
      error: '文件不存在',
    });

    const { default: NotesExportApp } = await import('./NotesExportApp');
    const { container } = render(<NotesExportApp />);

    expect(await screen.findByText('文件不存在')).toBeInTheDocument();
    expect(container.querySelector('.notes-export-root')).toHaveStyle({
      height: 'auto',
      overflow: 'visible',
    });

    await waitFor(() => {
      expect(notifyErrorMock).toHaveBeenCalledWith('文件不存在');
    });
    expect(notifyReadyMock).not.toHaveBeenCalled();
  });

  it('includes print rules in notes-export-print.css (imported by notes.css & NotesExportApp.tsx) hiding rails, stage-head buttons and app chrome while allowing auto height', async () => {
    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const notesCss = readFileSync('src/pages/Notes/notes.css', 'utf8');
    const exportPrintCss = readFileSync('src/pages/Notes/notes-export-print.css', 'utf8');
    const exportAppTsx = readFileSync('src/pages/Notes/NotesExportApp.tsx', 'utf8');

    expect(notesCss).toContain("@import './notes-export-print.css';");
    expect(exportAppTsx).toContain("import './notes-export-print.css';");
    expect(exportPrintCss).toMatch(/@media print\s*\{[\s\S]*\.notes-left-rail[\s\S]*\.notes-right-rail[\s\S]*\.lm-app-chrome[\s\S]*display:\s*none\s*!important/);
    expect(exportPrintCss).toMatch(/@media print\s*\{[\s\S]*\.notes-stage-head\s+\.notes-head-icon-btn[\s\S]*display:\s*none\s*!important/);
    expect(exportPrintCss).toMatch(/@media print\s*\{[\s\S]*\.notes-export-root[\s\S]*height:\s*auto\s*!important;[\s\S]*overflow:\s*visible\s*!important;/);
  });

  it('loads the export renderer after note content is ready', async () => {
    window.history.pushState({}, '', '/?notes-export=1&filePath=C%3A%5Cnotes%5Cdaily.md');
    readFileMock.mockResolvedValue({
      success: true,
      content: '# Daily note',
    });

    vi.doMock('../../components/markdown/MarkdownReadRenderer', async () => {
      const ReactModule = await import('react');
      const MockMarkdownReadRenderer = ({ markdown, onRendered }: { markdown: string; onRendered?: () => void }) => {
        ReactModule.useEffect(() => {
          onRendered?.();
        }, [onRendered]);
        return <div data-testid="notes-export-renderer">{markdown}</div>;
      };

      return {
        default: MockMarkdownReadRenderer,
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

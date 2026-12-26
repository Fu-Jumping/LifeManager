import '@testing-library/jest-dom';
import React from 'react';
import { message } from 'antd';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import NotesExportApp from '../NotesExportApp';
import MarkdownReadRenderer from '../../../components/markdown/MarkdownReadRenderer';
import { useFileSystem } from '../hooks/useFileSystem';
import * as mediaAuth from '../../../services/mediaAuthorization';

const mockReadFile = vi.fn();
const mockWriteFile = vi.fn();
const mockReadDir = vi.fn();
const mockReveal = vi.fn();
const mockReadMeta = vi.fn();
const mockWriteMeta = vi.fn();
const mockExportPDF = vi.fn();
const mockSetRoot = vi.fn();
const mockCreateFile = vi.fn();
const mockRename = vi.fn();
const mockDelete = vi.fn();
const mockMove = vi.fn();
const mockImportMarkdown = vi.fn();
const mockSearch = vi.fn();
const mockOpenPath = vi.fn();
const mockOnChanged = vi.fn(() => () => {});

vi.mock('../../../services/notes', () => ({
  isFigmaNotesPreview: () => false,
  getFigmaNotesPreviewDefaultFile: () => null,
  getNotesAPI: () => ({
    readDir: mockReadDir,
    readFile: mockReadFile,
    writeFile: mockWriteFile,
    create: mockCreateFile,
    rename: mockRename,
    delete: mockDelete,
    move: mockMove,
    importMarkdown: mockImportMarkdown,
    search: mockSearch,
    openPath: mockOpenPath,
    reveal: mockReveal,
    exportPDF: mockExportPDF,
    getRoot: vi.fn(async () => 'C:\\notes'),
    setRoot: mockSetRoot,
    readMeta: mockReadMeta,
    writeMeta: mockWriteMeta,
    onChanged: mockOnChanged,
  }),
}));

vi.mock('../../../services/mediaAuthorization', () => ({
  ensureLocalMediaAuthorized: vi.fn(async (paths: string[]) => paths),
}));

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');
  const noopPlugin = () => ({});
  return {
    MDXEditor: ReactMod.forwardRef((props: any, ref) => {
      ReactMod.useImperativeHandle(ref, () => ({ insertMarkdown: vi.fn(), focus: vi.fn() }), []);
      return ReactMod.createElement(
        'div',
        { className: props.className, 'data-testid': 'mock-mdx-read' },
        props.markdown ?? '',
      );
    }),
    headingsPlugin: noopPlugin,
    listsPlugin: noopPlugin,
    quotePlugin: noopPlugin,
    thematicBreakPlugin: noopPlugin,
    markdownShortcutPlugin: noopPlugin,
    toolbarPlugin: noopPlugin,
    linkPlugin: noopPlugin,
    imagePlugin: noopPlugin,
    tablePlugin: noopPlugin,
    linkDialogPlugin: noopPlugin,
    frontmatterPlugin: noopPlugin,
    codeBlockPlugin: noopPlugin,
    codeMirrorPlugin: noopPlugin,
    directivesPlugin: noopPlugin,
    AdmonitionDirectiveDescriptor: {},
  };
});

describe('Batch 1A M1 Renderer — AUD-002 print styles, AUD-015 conflict flow, AUD-026 rootDir guard', () => {
  const originalSearch = window.location.search;

  beforeEach(() => {
    vi.clearAllMocks();
    window.history.replaceState({}, '', originalSearch);
    mockReadDir.mockResolvedValue({
      success: true,
      rootPath: 'C:\\notes',
      data: [{ key: 'C:\\notes\\doc.md', title: 'doc.md', isLeaf: true, type: 'file' }],
    });
    mockReadFile.mockResolvedValue({
      success: true,
      content: '# Initial',
      mtimeMs: 1000,
      sha256: 'sha-v1',
      rootPath: 'C:\\notes',
    });
    mockWriteFile.mockResolvedValue({
      success: true,
      mtimeMs: 2000,
      sha256: 'sha-v2',
    });
    mockReadMeta.mockResolvedValue({ success: true, meta: { version: 1, docs: {} } });
    mockWriteMeta.mockResolvedValue({ success: true });
    mockReveal.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    vi.useRealTimers();
    window.history.replaceState({}, '', originalSearch);
    delete (window as any).electronAPI;
  });

  it('AUD-002: enforces light-mode export print tokens and A4 fixed-layout wrapping tables', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const pathSpecifier = ['node', 'path'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const { resolve } = await import(/* @vite-ignore */ pathSpecifier);
    const exportCss = readFileSync(
      resolve(process.cwd(), 'src/pages/Notes/notes-export-print.css'),
      'utf8',
    );
    const mdReadCss = readFileSync(
      resolve(process.cwd(), 'src/components/markdown/MarkdownReadRenderer.css'),
      'utf8',
    );
    const exportAppSrc = readFileSync(
      resolve(process.cwd(), 'src/pages/Notes/NotesExportApp.tsx'),
      'utf8',
    );

    expect(exportAppSrc).toContain("import './notes-export-print.css'");
    expect(exportCss).toContain("html[data-color-mode='dark'] .notes-export-root");
    expect(exportCss).toContain('--lm-paper-bg: #ffffff');
    expect(exportCss).toContain('--lm-paper-text: #111111');
    expect(exportCss).toContain('@media print');
    expect(mdReadCss).toMatch(/\.markdown-read-renderer--export\s+\.markdown-read-prose\s+table[\s\S]*width:\s*100%/);
    expect(mdReadCss).toMatch(/\.markdown-read-renderer--export\s+\.markdown-read-prose\s+table[\s\S]*table-layout:\s*fixed/);

    window.history.replaceState(
      {},
      '',
      `?notes-export=1&filePath=${encodeURIComponent('C:\\notes\\wide.md')}&rootPath=${encodeURIComponent('C:\\notes')}`,
    );
    mockReadFile.mockResolvedValueOnce({
      success: true,
      content: '| Col1 | Col2 | Col3 |\n| --- | --- | --- |\n| AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA | B | C |',
      rootPath: 'C:\\notes',
    });

    const { container } = render(<NotesExportApp />);
    const rootEl = await waitFor(() => {
      const el = container.querySelector('.notes-export-root') as HTMLElement | null;
      expect(el).toBeTruthy();
      return el!;
    });
    expect(rootEl.style.padding).toBe('24px 28px');
    const innerContainer = rootEl.firstElementChild as HTMLElement;
    expect(innerContainer.style.maxWidth).toBe('700px');
  });

  it('AUD-026: NotesExportApp & MarkdownReadRenderer block traversal outside rootDir when rootDir is absent', async () => {
    window.history.replaceState(
      {},
      '',
      `?notes-export=1&filePath=${encodeURIComponent('C:\\notes\\sub\\doc.md')}`,
    );
    mockReadFile.mockResolvedValueOnce({
      success: true,
      content: '![escape](../../secret/outside.png)',
    });

    render(<NotesExportApp />);
    await waitFor(() => {
      expect(mockReadFile).toHaveBeenCalledWith('C:\\notes\\sub\\doc.md');
    });
    // Without rootPath, requireRootDir: true must prevent pre-authorizing relative traversal paths
    expect(mediaAuth.ensureLocalMediaAuthorized).not.toHaveBeenCalled();

    // MarkdownReadRenderer export variant defaults requireRootDir to true
    const { container } = render(
      <MarkdownReadRenderer
        markdown="![escape](../../secret/outside.png)"
        variant="export"
        baseDir="C:\\notes\\sub"
        rootDir={null}
      />,
    );
    const imgs = Array.from(container.querySelectorAll('img')).map((img) => img.getAttribute('src') || '');
    expect(imgs.some((src) => src.includes('lifemanager-file://'))).toBe(false);
  });

  it('AUD-015: useFileSystem pauses auto-save on NOTE_EXTERNAL_CONFLICT, prevents duplicate backups, and resolves keep-external & overwrite-local', async () => {
    vi.useFakeTimers();
    vi.spyOn(message, 'warning').mockImplementation(() => undefined as any);
    vi.spyOn(message, 'success').mockImplementation(() => undefined as any);

    const { result } = renderHook(() => useFileSystem());

    await act(async () => {
      await result.current.loadTree();
      await result.current.openFile('C:\\notes\\doc.md');
    });
    expect(result.current.activeFile).toBe('C:\\notes\\doc.md');

    mockWriteFile.mockResolvedValueOnce({
      success: false,
      code: 'NOTE_EXTERNAL_CONFLICT',
      error: '外部已被修改',
      conflict: {
        kind: 'external-modified',
        filePath: 'C:\\notes\\doc.md',
        backupPath: 'C:\\notes\\.conflicts\\doc.conflict-20261226.md',
        diskContent: '# External Disk Version',
        diskSha256: 'sha-external',
        diskMtimeMs: 3000,
        detectedAt: '2026-12-26T10:00:00.000Z',
      },
    });

    act(() => {
      result.current.updateDraft('C:\\notes\\doc.md', '# Local Draft 1');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    expect(mockWriteFile).toHaveBeenCalledTimes(1);
    expect(mockWriteFile).toHaveBeenCalledWith('C:\\notes\\doc.md', '# Local Draft 1', {
      expectedSha256: 'sha-v1',
      expectedMtimeMs: 1000,
    });
    expect(result.current.writeConflict).toMatchObject({
      path: 'C:\\notes\\doc.md',
      localContent: '# Local Draft 1',
    });
    expect(result.current.saveState).toBe('error');

    // Subsequent edits & flushes must NOT spawn duplicate writeFile calls while conflict is unresolved
    act(() => {
      result.current.updateDraft('C:\\notes\\doc.md', '# Local Draft 2');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(mockWriteFile).toHaveBeenCalledTimes(1);
    expect(result.current.writeConflict?.localContent).toBe('# Local Draft 2');

    let flushed = true;
    await act(async () => {
      flushed = await result.current.flushPendingSave('switch');
    });
    expect(flushed).toBe(false);
    expect(mockWriteFile).toHaveBeenCalledTimes(1);

    // Resolve with overwrite-local -> passes forceOverwrite: true and updates sha256/mtimeMs
    mockWriteFile.mockResolvedValueOnce({
      success: true,
      mtimeMs: 4000,
      sha256: 'sha-forced',
    });
    let resolved = false;
    await act(async () => {
      resolved = await result.current.resolveWriteConflict('overwrite-local');
    });
    expect(resolved).toBe(true);
    expect(mockWriteFile).toHaveBeenLastCalledWith('C:\\notes\\doc.md', '# Local Draft 2', {
      forceOverwrite: true,
    });
    expect(result.current.writeConflict).toBeNull();
    expect(result.current.persistedContent).toBe('# Local Draft 2');
    expect(result.current.saveState).toBe('idle');

    // Trigger another conflict and resolve via keep-external
    mockWriteFile.mockResolvedValueOnce({
      success: false,
      code: 'NOTE_EXTERNAL_CONFLICT',
      conflict: {
        kind: 'external-modified',
        filePath: 'C:\\notes\\doc.md',
        backupPath: 'C:\\notes\\.conflicts\\doc.conflict-2.md',
        diskContent: '# Kept External Content',
        diskSha256: 'sha-kept',
        diskMtimeMs: 5000,
        detectedAt: '2026-12-26T10:05:00.000Z',
      },
    });
    act(() => {
      result.current.updateDraft('C:\\notes\\doc.md', '# Draft to Discard');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(result.current.writeConflict).not.toBeNull();

    await act(async () => {
      await result.current.resolveWriteConflict('keep-external');
    });
    expect(result.current.writeConflict).toBeNull();
    expect(result.current.draftContent).toBe('# Kept External Content');
    expect(result.current.persistedContent).toBe('# Kept External Content');
    expect(result.current.saveState).toBe('idle');
  });
});

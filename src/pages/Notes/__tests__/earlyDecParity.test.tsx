import '@testing-library/jest-dom';
import React from 'react';
import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FileNode } from '../../../global';
import NotesPage from '../index';
import PrototypeFileTree from '../components/FileSidebar/PrototypeFileTree';
import MdxEditorWrapper from '../components/Editor/MdxEditorWrapper';
import {
  NOTES_DOC_WIDTH_DEFAULT,
  NOTES_DOC_WIDTH_STORAGE_KEY,
  clampNotesDocWidth,
  readStoredDocWidth,
} from '../components/Editor/notesEditorDisplayMode';

const {
  duplicateMock,
  exportMarkdownMock,
  readMetaMock,
  writeMetaMock,
  revealMock,
  importMarkdownMock,
  importFolderMock,
  deleteFolderKeepNotesMock,
  undoDeleteMock,
  consumeLastDeleteUndoTokenMock,
  createFileMock,
  deleteNodeMock,
  loadTreeMock,
  openFileMock,
  flushPendingSaveMock,
} = vi.hoisted(() => ({
  duplicateMock: vi.fn(async () => ({ success: true, duplicatedPath: 'C:\\notes\\alpha 副本.md' })),
  exportMarkdownMock: vi.fn(async () => ({ success: true, savedPath: 'D:\\export\\alpha.md' })),
  readMetaMock: vi.fn(async () => ({ success: true, meta: { version: 1 as const, docs: {} } })),
  writeMetaMock: vi.fn(async () => ({ success: true })),
  revealMock: vi.fn(async () => ({ success: true })),
  importMarkdownMock: vi.fn(async () => ({ success: true, importedPath: 'C:\\notes\\demo.md' })),
  importFolderMock: vi.fn(async () => ({ success: true, importedCount: 1, skippedCount: 0, importedPaths: [] })),
  deleteFolderKeepNotesMock: vi.fn(async () => ({ success: true, movedCount: 1, undoToken: 'tok-keep-1' })),
  undoDeleteMock: vi.fn(async () => ({ success: true, restoredPath: 'C:\\notes\\folder', restoredCount: 1 })),
  consumeLastDeleteUndoTokenMock: vi.fn((): string | null => 'tok-del-1'),
  createFileMock: vi.fn(async () => true),
  deleteNodeMock: vi.fn(async () => true),
  loadTreeMock: vi.fn(async () => undefined),
  openFileMock: vi.fn(async () => undefined),
  flushPendingSaveMock: vi.fn(async () => true),
}));

const sampleTree: FileNode[] = [
  {
    key: 'C:\\notes\\folder',
    title: 'folder',
    isLeaf: false,
    type: 'directory',
    children: [
      {
        key: 'C:\\notes\\folder\\sub',
        title: 'sub',
        isLeaf: false,
        type: 'directory',
        children: [
          {
            key: 'C:\\notes\\folder\\sub\\inner.md',
            title: 'inner.md',
            isLeaf: true,
            type: 'file',
          },
        ],
      },
    ],
  },
  {
    key: 'C:\\notes\\alpha.md',
    title: 'alpha.md',
    isLeaf: true,
    type: 'file',
  },
];

const hookState = {
  rootPath: 'C:\\notes',
  fileTree: sampleTree,
  activeFile: 'C:\\notes\\alpha.md' as string | null,
  draftContent: '# Hello',
  persistedContent: '# Hello',
  fileContent: '# Hello',
  isLoading: false,
  isSaving: false,
  saveState: 'idle' as const,
  missingTarget: null,
  writeConflict: null,
  loadTree: loadTreeMock,
  openFile: openFileMock,
  saveFile: vi.fn(),
  updateDraft: vi.fn(),
  flushPendingSave: flushPendingSaveMock,
  recreateMissingTarget: vi.fn(async () => true),
  discardMissingTarget: vi.fn(async () => true),
  resolveWriteConflict: vi.fn(async () => true),
  createFile: createFileMock,
  renameNode: vi.fn(async () => true),
  deleteNode: deleteNodeMock,
  consumeLastDeleteUndoToken: consumeLastDeleteUndoTokenMock,
  deleteFolderKeepNotes: deleteFolderKeepNotesMock,
  undoDelete: undoDeleteMock,
  moveNode: vi.fn(async () => true),
  canBack: false,
  canForward: false,
  back: vi.fn(),
  forward: vi.fn(),
  setFileContent: vi.fn(),
  setRoot: vi.fn(async () => true),
};

vi.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ isDarkMode: false }),
}));

vi.mock('../hooks/useFileSystem', () => ({
  useFileSystem: () => hookState,
}));

vi.mock('../../../services/notes', () => ({
  getNotesAPI: () => ({
    search: vi.fn(async () => ({ success: true, results: [] })),
    reveal: revealMock,
    openPath: vi.fn(async () => ({ success: true })),
    importMarkdown: importMarkdownMock,
    importFolder: importFolderMock,
    duplicate: duplicateMock,
    exportMarkdown: exportMarkdownMock,
    exportPDF: vi.fn(async () => ({ success: true })),
    readMeta: readMetaMock,
    writeMeta: writeMetaMock,
  }),
}));

vi.mock('../components/Editor/NotesUndoRedo', () => ({
  NotesUndoRedo: () => null,
}));

vi.mock('../../../components/markdown/MarkdownReadRenderer', () => ({
  default: ({ markdown }: { markdown: string }) => <div data-testid="reader">{markdown}</div>,
}));

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');
  return {
    MDXEditor: ReactMod.forwardRef((props: { className?: string; contentEditableClassName?: string }, ref) => {
      ReactMod.useImperativeHandle(ref, () => ({
        insertMarkdown: vi.fn(),
        focus: vi.fn(),
        setMarkdown: vi.fn(),
      }), []);
      return ReactMod.createElement('div', {
        'data-testid': 'mdx',
        className: props.className,
        'data-content-editable-class': props.contentEditableClassName,
      }, ReactMod.createElement('div', { className: 'rootContentEditableWrapper' }, ReactMod.createElement('div', { className: 'editor-box' }, 'body')));
    }),
    headingsPlugin: () => ({}),
    listsPlugin: () => ({}),
    quotePlugin: () => ({}),
    thematicBreakPlugin: () => ({}),
    markdownShortcutPlugin: () => ({}),
    toolbarPlugin: () => ({}),
    linkPlugin: () => ({}),
    imagePlugin: () => ({}),
    tablePlugin: () => ({}),
    linkDialogPlugin: () => ({}),
    frontmatterPlugin: () => ({}),
    codeBlockPlugin: () => ({}),
    codeMirrorPlugin: () => ({}),
    directivesPlugin: () => ({}),
    AdmonitionDirectiveDescriptor: {},
    ConditionalContents: ({ options }: { options?: Array<{ fallback?: () => React.ReactNode }> }) =>
      options?.find((item) => typeof item?.fallback === 'function')?.fallback?.() ?? null,
    ChangeCodeMirrorLanguage: () => null,
    UndoRedo: () => null,
    BoldItalicUnderlineToggles: () => null,
    BlockTypeSelect: () => null,
    CodeToggle: () => null,
    CreateLink: () => null,
    InsertImage: () => null,
    InsertTable: () => null,
    InsertThematicBreak: () => null,
    ListsToggle: () => null,
    InsertCodeBlock: () => null,
    InsertAdmonition: () => null,
  };
});

describe('Notes & JournalLibrary early-dec parity (A-14..A-17, B-12..B-15)', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    hookState.fileTree = sampleTree;
    hookState.activeFile = 'C:\\notes\\alpha.md';
    consumeLastDeleteUndoTokenMock.mockReturnValue('tok-del-1');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('A-14: clamps and persists lm-notes-doc-width safely, supports margin drag resize and dblclick reset', () => {
    expect(clampNotesDocWidth(200)).toBe(440);
    expect(clampNotesDocWidth(2400)).toBe(1600);
    expect(clampNotesDocWidth(845.4)).toBe(845);

    localStorage.setItem(NOTES_DOC_WIDTH_STORAGE_KEY, '860');
    expect(readStoredDocWidth()).toBe(860);

    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('storage blocked');
    });
    expect(readStoredDocWidth()).toBe(NOTES_DOC_WIDTH_DEFAULT);
    getItemSpy.mockRestore();

    const { container } = render(
      <AntdApp>
        <MdxEditorWrapper markdown="# test" fileName="C:\\notes\\alpha.md" onChange={() => {}} />
      </AntdApp>,
    );

    const surface = container.querySelector('.notes-editor-surface') as HTMLDivElement;
    const editorBox = container.querySelector('.rootContentEditableWrapper > div') as HTMLDivElement;
    expect(surface).toHaveAttribute('data-doc-width', '860');

    vi.spyOn(surface, 'getBoundingClientRect').mockReturnValue({
      left: 0,
      right: 1200,
      top: 0,
      bottom: 800,
      width: 1200,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    Object.defineProperty(surface, 'clientWidth', { value: 1200, configurable: true });
    vi.spyOn(editorBox, 'getBoundingClientRect').mockReturnValue({
      left: 170,
      right: 1030,
      top: 60,
      bottom: 700,
      width: 860,
      height: 640,
      x: 170,
      y: 60,
      toJSON: () => ({}),
    });

    // Drag right edge +40px -> width grows by +80px to 940px
    fireEvent.pointerDown(surface, { clientX: 1032, button: 0 });
    fireEvent.pointerMove(window, { clientX: 1072 });
    expect(screen.getByTestId('notes-width-badge')).toHaveTextContent('940 px');
    expect(surface).toHaveAttribute('data-doc-width', '940');
    fireEvent.pointerUp(window);
    expect(localStorage.getItem(NOTES_DOC_WIDTH_STORAGE_KEY)).toBe('940');

    // Double-click right margin resets to 720px
    fireEvent.doubleClick(surface, { clientX: 1032 });
    expect(surface).toHaveAttribute('data-doc-width', '720');
    expect(localStorage.getItem(NOTES_DOC_WIDTH_STORAGE_KEY)).toBe('720');
  });

  it('A-15 + B-12: non-empty folder delete opens 2-choice dialog, supports keep-notes and undo toast', async () => {
    render(
      <AntdApp>
        <NotesPage />
      </AntdApp>,
    );

    const folderRow = screen.getByRole('button', { name: 'folder' });
    fireEvent.contextMenu(folderRow);
    fireEvent.click(await screen.findByRole('menuitem', { name: /删除/ }));

    const dialog = await screen.findByTestId('notes-del-folder-dialog');
    expect(dialog).toBeInTheDocument();
    const keepBtn = within(dialog).getByRole('button', { name: /仅删文件夹，笔记移至根目录保留/ });
    expect(within(dialog).getByRole('button', { name: /连同笔记一起删除/ })).toBeInTheDocument();

    fireEvent.click(keepBtn);
    await waitFor(() => {
      expect(deleteFolderKeepNotesMock).toHaveBeenCalledWith('C:\\notes\\folder');
    });

    const toast = await screen.findByTestId('notes-toast');
    expect(toast).toBeVisible();
    const undoBtn = within(toast).getByRole('button', { name: '撤销' });
    readMetaMock.mockClear();
    fireEvent.click(undoBtn);

    await waitFor(() => {
      expect(undoDeleteMock).toHaveBeenCalledWith('tok-keep-1');
      expect(readMetaMock).toHaveBeenCalled();
    });
  });

  it('A-16 + B-13: supports doc star/duplicate/export, folder expand/collapse branch, blank menu, F2 rename, and nested inline create', async () => {
    render(
      <AntdApp>
        <NotesPage />
      </AntdApp>,
    );

    // 1) Root inline folder create supports nested a/b
    fireEvent.click(screen.getByRole('button', { name: '新建文件夹' }));
    const rootFolderInput = screen.getByLabelText('新文件夹名称');
    fireEvent.change(rootFolderInput, { target: { value: '学习/数学' } });
    fireEvent.keyDown(rootFolderInput, { key: 'Enter' });

    await waitFor(() => {
      expect(createFileMock).toHaveBeenNthCalledWith(1, 'C:\\notes\\学习', 'directory');
      expect(createFileMock).toHaveBeenNthCalledWith(2, 'C:\\notes\\学习\\数学', 'directory');
    });

    // 2) Folder "+" opens inline create inside folder (no Modal!)
    createFileMock.mockClear();
    fireEvent.click(screen.getByRole('button', { name: '在folder新建笔记' }));
    const innerInput = screen.getByLabelText('在此目录新建笔记');
    fireEvent.change(innerInput, { target: { value: '章节/第一课' } });
    fireEvent.keyDown(innerInput, { key: 'Enter' });
    await waitFor(() => {
      expect(createFileMock).toHaveBeenCalledWith('C:\\notes\\folder\\章节', 'directory');
      expect(createFileMock).toHaveBeenCalledWith('C:\\notes\\folder\\章节\\第一课.md', 'file');
    });

    // 3) Doc context menu: duplicate & export
    fireEvent.contextMenu(screen.getByText('alpha'));
    fireEvent.click(await screen.findByRole('menuitem', { name: /创建副本/ }));
    await waitFor(() => {
      expect(duplicateMock).toHaveBeenCalledWith('C:\\notes\\alpha.md');
    });

    fireEvent.contextMenu(screen.getByText('alpha'));
    fireEvent.click(await screen.findByRole('menuitem', { name: /导出为 Markdown/ }));
    await waitFor(() => {
      expect(exportMarkdownMock).toHaveBeenCalledWith('C:\\notes\\alpha.md', 'alpha.md');
    });

    // 4) Blank sidebar menu exposes import / expand all / collapse all
    const treeScroll = document.getElementById('notes-tree-scroll') as HTMLElement;
    fireEvent.contextMenu(treeScroll);
    expect(await screen.findByRole('menuitem', { name: /导入 \.md 文件/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /全部展开/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /全部折叠/ })).toBeInTheDocument();
  });

  it('A-16: starts inline rename on F2 for active/focused node in PrototypeFileTree', () => {
    render(
      <AntdApp>
        <PrototypeFileTree
          treeData={sampleTree}
          rootPath="C:\\notes"
          activeFile="C:\\notes\\alpha.md"
          onSelect={vi.fn()}
          onDelete={vi.fn()}
          onMove={vi.fn()}
        />
      </AntdApp>,
    );

    const alphaBtn = screen.getByRole('button', { name: 'alpha' });
    fireEvent.keyDown(alphaBtn, { key: 'F2' });
    expect(screen.getByLabelText('重命名笔记')).toHaveValue('alpha');
  });

  it('A-17: readOnly journal tree exposes safe template/mood/copy/export/reveal menus without delete/drag', async () => {
    const journalHandlers = {
      onApplyTemplate: vi.fn(),
      onSelectMood: vi.fn(),
      onCopyMarkdown: vi.fn(),
      onExportMarkdown: vi.fn(),
      onReveal: vi.fn(),
    };
    const journalTree: FileNode[] = [
      {
        key: 'C:\\Journals\\2026-03',
        title: '2026-03',
        isLeaf: false,
        type: 'directory',
        children: [
          {
            key: 'C:\\Journals\\2026-03\\2026-03-18.md',
            title: '2026-03-18.md',
            isLeaf: true,
            type: 'file',
          },
        ],
      },
    ];

    render(
      <AntdApp>
        <PrototypeFileTree
          treeData={journalTree}
          activeFile="C:\\Journals\\2026-03\\2026-03-18.md"
          readOnly
          journalMenuHandlers={journalHandlers}
          onSelect={vi.fn()}
          onDelete={vi.fn()}
          onMove={vi.fn()}
        />
      </AntdApp>,
    );

    const docRow = screen.getByText('2026-03-18').closest('.notes-doc-row') as HTMLElement;
    expect(docRow).toHaveAttribute('draggable', 'false');

    fireEvent.contextMenu(docRow);
    expect(await screen.findByRole('menuitem', { name: /套用日记模板/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /复制全文/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /导出为 Markdown/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /在文件夹中显示/ })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /删除/ })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('menuitem', { name: /复制全文/ }));
    expect(journalHandlers.onCopyMarkdown).toHaveBeenCalledWith('C:\\Journals\\2026-03\\2026-03-18.md');

    const monthBtn = screen.getByRole('button', { name: '2026-03' });
    fireEvent.contextMenu(monthBtn);
    expect(await screen.findByRole('menuitem', { name: /收起本月/ })).toBeInTheDocument();
  });

  it('B-15: more menu shows width check meta and horizontal small/medium/large font buttons', async () => {
    render(
      <AntdApp>
        <NotesPage />
      </AntdApp>,
    );

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    expect(await screen.findByText('切换栏宽')).toBeInTheDocument();
    expect(screen.getByText('标准宽度')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '小号字' })).toHaveTextContent('小');
    expect(screen.getByRole('button', { name: '中号字' })).toHaveTextContent('中');
    expect(screen.getByRole('button', { name: '大号字' })).toHaveTextContent('大');
  });

  it('preserves newer delete undo toast when an earlier undoDelete settles later', async () => {
    let resolveFirstUndo!: (res: { success: boolean; restoredPath: string; restoredCount: number }) => void;
    undoDeleteMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveFirstUndo = resolve;
      }),
    );

    render(
      <AntdApp>
        <NotesPage />
      </AntdApp>,
    );

    // 1) First folder delete -> shows undo toast with tok-keep-1
    fireEvent.contextMenu(screen.getByRole('button', { name: 'folder' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /删除/ }));
    const dialog1 = await screen.findByTestId('notes-del-folder-dialog');
    fireEvent.click(within(dialog1).getByRole('button', { name: /仅删文件夹，笔记移至根目录保留/ }));
    const toast = await screen.findByTestId('notes-toast');
    expect(toast).toBeVisible();

    // 2) Click Undo -> undoDelete('tok-keep-1') is now in flight
    fireEvent.click(within(toast).getByRole('button', { name: '撤销' }));
    await waitFor(() => {
      expect(undoDeleteMock).toHaveBeenCalledWith('tok-keep-1');
    });

    // 3) While first undo is in flight, a second delete occurs and shows a fresh undo toast (tok-keep-2)
    deleteFolderKeepNotesMock.mockResolvedValueOnce({ success: true, movedCount: 1, undoToken: 'tok-keep-2' });
    fireEvent.contextMenu(screen.getByRole('button', { name: 'folder' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: /删除/ }));
    const dialog2 = await screen.findByTestId('notes-del-folder-dialog');
    fireEvent.click(within(dialog2).getByRole('button', { name: /仅删文件夹，笔记移至根目录保留/ }));
    await waitFor(() => {
      expect(screen.getByTestId('notes-toast')).toBeVisible();
      expect(within(screen.getByTestId('notes-toast')).getByRole('button', { name: '撤销' })).toBeInTheDocument();
    });

    // 4) Earlier undoDelete resolves -> must NOT overwrite the newer undo toast with plain "已撤销删除"
    readMetaMock.mockClear();
    resolveFirstUndo({ success: true, restoredPath: 'C:\\notes\\folder', restoredCount: 1 });
    await waitFor(() => {
      expect(readMetaMock).toHaveBeenCalled();
    });
    expect(screen.getByTestId('notes-toast')).not.toHaveTextContent('已撤销删除');
    expect(within(screen.getByTestId('notes-toast')).getByRole('button', { name: '撤销' })).toBeInTheDocument();
  });

  it('flushes active dirty note before duplicate, deduplicates concurrent duplicate requests, and clears delete undo toast on More menu set-root', async () => {
    const prevElectronAPI = (window as { electronAPI?: unknown }).electronAPI;
    const selectDirectoryMock = vi.fn(async () => ({ canceled: false, dirPath: 'D:\\vault-next' }));
    (window as { electronAPI?: unknown }).electronAPI = {
      selectDirectory: selectDirectoryMock,
    };

    let resolveDuplicate!: (res: { success: boolean; duplicatedPath: string }) => void;
    duplicateMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveDuplicate = resolve;
      }),
    );

    try {
      render(
        <AntdApp>
          <NotesPage />
        </AntdApp>,
      );

      // 1) Duplicate active file flushes pending save first and ignores overlapping duplicate click
      flushPendingSaveMock.mockClear();
      fireEvent.contextMenu(screen.getByText('alpha'));
      fireEvent.click(await screen.findByRole('menuitem', { name: /创建副本/ }));
      await waitFor(() => {
        expect(flushPendingSaveMock).toHaveBeenCalledWith('duplicate');
        expect(duplicateMock).toHaveBeenCalledTimes(1);
      });

      fireEvent.contextMenu(screen.getByText('alpha'));
      fireEvent.click(await screen.findByRole('menuitem', { name: /创建副本/ }));
      expect(duplicateMock).toHaveBeenCalledTimes(1);

      resolveDuplicate({ success: true, duplicatedPath: 'C:\\notes\\alpha 副本.md' });
      await waitFor(() => {
        expect(openFileMock).toHaveBeenCalledWith('C:\\notes\\alpha 副本.md');
      });

      // 2) Delete folder shows undo toast, then More menu "更换笔记主文件夹" switches root and clears the stale undo toast
      fireEvent.contextMenu(screen.getByRole('button', { name: 'folder' }));
      const deleteMenuItems = await screen.findAllByRole('menuitem', { name: /删除/ });
      fireEvent.click(deleteMenuItems[deleteMenuItems.length - 1]!);
      const dialog = await screen.findByTestId('notes-del-folder-dialog');
      fireEvent.click(within(dialog).getByRole('button', { name: /仅删文件夹，笔记移至根目录保留/ }));
      expect(await screen.findByTestId('notes-toast')).toBeVisible();

      fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
      fireEvent.click(await screen.findByText('更换笔记主文件夹'));

      await waitFor(() => {
        expect(selectDirectoryMock).toHaveBeenCalledTimes(1);
        expect(hookState.setRoot).toHaveBeenCalledWith('D:\\vault-next');
      });
      expect(screen.getByTestId('notes-toast')).not.toBeVisible();
    } finally {
      (window as { electronAPI?: unknown }).electronAPI = prevElectronAPI;
    }
  });
});

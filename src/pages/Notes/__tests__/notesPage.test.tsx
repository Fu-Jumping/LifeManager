import '@testing-library/jest-dom';
import { App as AntdApp, message } from 'antd';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NotesPage from '../index';

const searchMock = vi.fn();
const revealMock = vi.fn(async () => ({ success: true }));
const openPathMock = vi.fn(async () => ({ success: true }));
const importMarkdownMock = vi.fn(async () => ({ success: true }));
const exportPDFMock = vi.fn(async () => ({ success: true }));
const readMetaMock = vi.fn<
  () => Promise<{
    success: boolean;
    meta?: { version: 1; docs: Record<string, { tags: string[]; starred?: boolean }> };
    code?: string;
    error?: string;
    warning?: string;
  }>
>(async () => ({ success: true, meta: { version: 1 as const, docs: {} } }));
const writeMetaMock = vi.fn(async () => ({ success: true }));

const hookState = {
  rootPath: 'C:\\notes',
  fileTree: [] as any[],
  activeFile: null as string | null,
  draftContent: '',
  persistedContent: '',
  fileContent: '',
  isLoading: false,
  isSaving: false,
  saveState: 'idle' as 'idle' | 'dirty' | 'saving' | 'error',
  missingTarget: null as { path: string; content: string } | null,
  writeConflict: null as {
    path: string;
    localContent: string;
    conflict: {
      kind: 'external-modified';
      filePath: string;
      backupPath?: string;
      diskContent: string;
      diskSha256: string;
      detectedAt: string;
    };
  } | null,
  loadTree: vi.fn(),
  openFile: vi.fn(),
  saveFile: vi.fn(),
  updateDraft: vi.fn(),
  flushPendingSave: vi.fn(async () => true),
  recreateMissingTarget: vi.fn(async () => true),
  discardMissingTarget: vi.fn(async () => true),
  resolveWriteConflict: vi.fn(async (_choice: 'keep-external' | 'overwrite-local') => true),
  createFile: vi.fn(),
  renameNode: vi.fn(),
  deleteNode: vi.fn(),
  moveNode: vi.fn(),
  canBack: false,
  canForward: false,
  back: vi.fn(),
  forward: vi.fn(),
  setFileContent: vi.fn(),
  setRoot: vi.fn(async () => true),
};

vi.mock('../components/Editor/MdxEditorWrapper', () => ({
  default: ({
    metaBar,
    sessionKey,
    baseDir,
    rootDir,
  }: {
    metaBar?: React.ReactNode;
    sessionKey?: string | number;
    baseDir?: string | null;
    rootDir?: string | null;
  }) => (
    <div
      data-testid="mdx-editor"
      data-session-key={sessionKey}
      data-base-dir={baseDir ?? ''}
      data-root-dir={rootDir ?? ''}
    >
      {metaBar}
    </div>
  ),
}));

vi.mock('../../JournalLibrary/JournalLibraryWorkspace', () => ({
  default: ({ onNavigate }: { onNavigate?: (key: string) => void }) => (
    <div data-testid="journal-workspace">
      <button type="button" onClick={() => onNavigate?.('9')}>
        打开笔记
      </button>
      <button type="button">回到今天</button>
    </div>
  ),
}));

vi.mock('../hooks/useFileSystem', () => ({
  useFileSystem: () => hookState,
}));

vi.mock('../../../services/notes', () => ({
  getNotesAPI: () => ({
    search: searchMock,
    reveal: revealMock,
    openPath: openPathMock,
    importMarkdown: importMarkdownMock,
    exportPDF: exportPDFMock,
    readMeta: readMetaMock,
    writeMeta: writeMetaMock,
  }),
}));

const openSearchBox = () => {
  fireEvent.click(screen.getByRole('button', { name: '展开或收起搜索框' }));
  return screen.getByRole('textbox', { name: '搜索标题或正文' });
};

describe('NotesPage UI', () => {
  beforeEach(() => {
    vi.useRealTimers();
    hookState.rootPath = 'C:\\notes';
    hookState.fileTree = [];
    hookState.activeFile = null;
    hookState.saveState = 'idle';
    hookState.missingTarget = null;
    hookState.writeConflict = null;
    hookState.openFile.mockClear();
    hookState.setRoot.mockClear();
    hookState.setRoot.mockResolvedValue(true);
    hookState.recreateMissingTarget.mockClear();
    hookState.discardMissingTarget.mockClear();
    hookState.resolveWriteConflict.mockClear();
    searchMock.mockReset();
    revealMock.mockClear();
    openPathMock.mockClear();
    importMarkdownMock.mockClear();
    exportPDFMock.mockClear();
    readMetaMock.mockClear();
    writeMetaMock.mockClear();
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn(),
      },
    });
    (window as any).electronAPI = {
      selectMedia: vi.fn(async () => ({
        canceled: false,
        filePaths: ['D:\\vault\\next-root'],
        baseDir: 'D:\\vault\\next-root',
      })),
    };
    localStorage.clear();
  });

  it('renders the library tabs, compact action bar and desktop import affordance', () => {
    const { container } = render(<NotesPage />);

    const tabs = container.querySelector('.notes-lib-tabs');
    expect(tabs).toBeTruthy();
    expect(within(tabs as HTMLElement).getByRole('button', { name: '笔记文档' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(tabs as HTMLElement).getByRole('button', { name: '日记库' })).toHaveAttribute('aria-pressed', 'false');

    const iconBar = container.querySelector('.notes-icon-bar');
    expect(iconBar).toBeTruthy();
    expect(within(iconBar as HTMLElement).getByRole('button', { name: '新建笔记' })).toBeInTheDocument();
    expect(within(iconBar as HTMLElement).getByRole('button', { name: '新建文件夹' })).toBeInTheDocument();
    expect(within(iconBar as HTMLElement).getByRole('button', { name: '仅看收藏星标' })).toBeInTheDocument();
    expect(within(iconBar as HTMLElement).getByRole('button', { name: '展开或收起搜索框' })).toBeInTheDocument();

    const importZone = screen.getByRole('button', { name: '拖拽 .md 文件或文件夹到此处导入' });
    expect(importZone.closest('.notes-import-bar')).toBeTruthy();
    expect(screen.queryByText('未选择笔记')).not.toBeInTheDocument();
  });

  it('switches from the file tree to dedicated search results and opens the selected result', async () => {
    vi.useFakeTimers();
    hookState.fileTree = [
      {
        key: 'C:\\notes\\query-match.md',
        title: 'query-match.md',
        isLeaf: true,
        type: 'file',
      },
      {
        key: 'C:\\notes\\folder',
        title: 'folder',
        isLeaf: false,
        type: 'directory',
        children: [
          {
            key: 'C:\\notes\\folder\\nested.md',
            title: 'nested.md',
            isLeaf: true,
            type: 'file',
          },
        ],
      },
    ];
    searchMock.mockResolvedValue({
      success: true,
      results: [
        {
          path: 'C:\\notes\\query-match.md',
          title: 'query-match.md',
          relativePath: 'query-match.md',
          matchType: 'title',
          excerpt: 'Title hit',
        },
      ],
    });

    render(<NotesPage />);

    expect(screen.getByText('folder')).toBeInTheDocument();

    const searchInput = openSearchBox();
    fireEvent.change(searchInput, { target: { value: 'query' } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(220);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(searchMock).toHaveBeenCalledWith('query', { limit: 50 });
    expect(screen.getByRole('button', { name: /query-match/i })).toBeInTheDocument();
    expect(screen.queryByText('folder')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /query-match/i }));
    expect(hookState.openFile).toHaveBeenCalledWith('C:\\notes\\query-match.md');

    fireEvent.change(searchInput, { target: { value: '' } });
    expect(screen.getByText('folder')).toBeInTheDocument();
  });

  it('shows empty search feedback when no notes match the query', async () => {
    vi.useFakeTimers();
    searchMock.mockResolvedValue({ success: true, results: [] });

    render(<NotesPage />);
    const searchInput = openSearchBox();

    fireEvent.change(searchInput, { target: { value: 'zz' } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(220);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText('没有找到匹配的笔记')).toBeInTheDocument();
    expect(screen.getByText('试试搜索标题、路径或正文内容')).toBeInTheDocument();
  });

  it('renders empty-stage actions for creating and importing notes', () => {
    render(<NotesPage />);

    const emptyStage = document.querySelector('.notes-empty-stage');
    expect(emptyStage).toBeTruthy();
    expect(screen.getByText('还没有笔记文档')).toBeInTheDocument();

    const emptyQueries = within(emptyStage as HTMLElement);
    expect(emptyQueries.getByRole('button', { name: '新建一篇笔记' })).toBeInTheDocument();
    expect(emptyQueries.getByRole('button', { name: '导入 Markdown' })).toBeInTheDocument();
  });

  it('prompts to select an existing note when workspace has files but none is active', () => {
    hookState.fileTree = [
      {
        key: 'C:\\notes\\existing.md',
        title: 'existing.md',
        isLeaf: true,
        type: 'file',
      },
    ];
    hookState.activeFile = null;

    render(<NotesPage />);

    expect(screen.getByText('选择一篇笔记开始写作')).toBeInTheDocument();
    expect(screen.queryByText('还没有笔记文档')).not.toBeInTheDocument();
  });

  it('shows a readable workspace placeholder when no root directory is configured', () => {
    hookState.rootPath = '';

    render(<NotesPage />);

    expect(screen.getByRole('button', { name: '未设置笔记文件夹' })).toBeInTheDocument();
    expect(screen.queryByText('鏈缃伐浣滃尯')).not.toBeInTheDocument();
  });

  it('supports keyboard resizing for the sidebar separator', () => {
    render(<NotesPage />);

    const separator = screen.getByRole('separator', { name: '调整侧栏宽度' });
    expect(separator).toHaveAttribute('tabindex', '0');
    expect(separator).toHaveAttribute('aria-valuenow', '248');

    fireEvent.keyDown(separator, { key: 'ArrowRight' });
    expect(separator).toHaveAttribute('aria-valuenow', '268');
    expect(localStorage.getItem('notesWorkspaceSidebarWidth')).toBe('268');

    fireEvent.keyDown(separator, { key: 'End' });
    expect(separator).toHaveAttribute('aria-valuenow', '420');
    expect(localStorage.getItem('notesWorkspaceSidebarWidth')).toBe('420');
  });

  it('opens workspace details from the stage breadcrumb and exposes full-path actions', async () => {
    hookState.rootPath = 'C:\\Users\\sky\\Documents\\very-long-notes-workspace';
    hookState.activeFile = 'C:\\Users\\sky\\Documents\\very-long-notes-workspace\\active.md';

    render(<NotesPage />);

    const workspaceTrigger = screen.getByRole('button', { name: '主文件夹' });
    expect(workspaceTrigger).toHaveAttribute('title', 'C:\\Users\\sky\\Documents\\very-long-notes-workspace');

    fireEvent.click(workspaceTrigger);

    const workspaceDialog = screen.getByRole('dialog', { name: '笔记位置详情' });
    expect(screen.getByDisplayValue('C:\\Users\\sky\\Documents\\very-long-notes-workspace')).toBeInTheDocument();
    fireEvent.click(within(workspaceDialog).getByRole('button', { name: '复制路径' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('C:\\Users\\sky\\Documents\\very-long-notes-workspace');

    fireEvent.click(within(workspaceDialog).getByRole('button', { name: '在资源管理器中打开' }));
    expect(openPathMock).toHaveBeenCalledWith('C:\\Users\\sky\\Documents\\very-long-notes-workspace');

    fireEvent.click(within(workspaceDialog).getByRole('button', { name: '更换笔记文件夹' }));
    await act(async () => {
      await Promise.resolve();
    });

    expect((window as any).electronAPI.selectMedia).toHaveBeenCalled();
    expect(hookState.setRoot).toHaveBeenCalledWith('D:\\vault\\next-root');
  });

  it('uses readable Chinese copy when note search fails', async () => {
    vi.useFakeTimers();
    searchMock.mockResolvedValue({ success: false, error: '' });
    const messageErrorSpy = vi.spyOn(message, 'error').mockImplementation(() => undefined as any);

    render(<NotesPage />);
    const searchInput = openSearchBox();

    fireEvent.change(searchInput, { target: { value: 'query' } });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(220);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText('没有找到匹配的笔记')).toBeInTheDocument();
    expect(messageErrorSpy).toHaveBeenCalledWith('搜索失败');
  });

  it('keeps search reachable with a keyboard shortcut when the sidebar starts collapsed', async () => {
    localStorage.setItem('notesSidebarCollapsed', 'true');

    render(<NotesPage />);

    fireEvent.keyDown(window, { key: 'f', ctrlKey: true });

    const input = await screen.findByRole('textbox', { name: '搜索标题或正文' });
    await waitFor(() => expect(input).toHaveFocus());
  });

  it('renders a bottom import zone in the sidebar for click and drag import affordance', () => {
    const { container } = render(<NotesPage />);

    const importZone = screen.getByRole('button', { name: '拖拽 .md 文件或文件夹到此处导入' });
    expect(importZone).toBeInTheDocument();
    expect(importZone.closest('.notes-import-bar')).toBeTruthy();

    const railTop = container.querySelector('.notes-rail-top');
    expect(railTop).toBeTruthy();
    expect(within(railTop as HTMLElement).queryByRole('button', { name: '拖拽 .md 文件或文件夹到此处导入' })).not.toBeInTheDocument();
  });

  it('persists note tags through the notes metadata sidecar', async () => {
    hookState.rootPath = 'C:\\notes';
    hookState.activeFile = 'C:\\notes\\active.md';
    hookState.fileTree = [{ key: 'C:\\notes\\active.md', title: 'active.md', isLeaf: true, type: 'file' }];

    render(<NotesPage />);

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('显示标签'));

    const tagInput = await screen.findByRole('textbox', { name: '添加标签' });
    fireEvent.change(tagInput, { target: { value: '学习' } });
    fireEvent.keyDown(tagInput, { key: 'Enter' });

    await waitFor(() => {
      expect(writeMetaMock).toHaveBeenCalledWith({
        version: 1,
        docs: { 'active.md': { tags: ['学习'] } },
        expectedRootPath: 'C:\\notes',
        merge: true,
      });
    });
  });

  it('switches to the journal workspace from the library tab and remembers the mode', async () => {
    const onNavigate = vi.fn();

    render(<NotesPage onNavigate={onNavigate} />);

    fireEvent.click(screen.getByRole('button', { name: '日记库' }));

    expect(await screen.findByTestId('journal-workspace')).toBeInTheDocument();
    expect(onNavigate).toHaveBeenCalledWith('10');
    expect(localStorage.getItem('notesLibraryMode')).toBe('journals');
  });

  it('restores the last opened library mode from storage', async () => {
    localStorage.setItem('notesLibraryMode', 'journals');

    render(<NotesPage />);

    expect(await screen.findByTestId('journal-workspace')).toBeInTheDocument();
  });

  it('lets the unified page switch back to notes from the journal workspace', async () => {
    localStorage.setItem('notesLibraryMode', 'journals');

    render(<NotesPage />);

    fireEvent.click(await screen.findByRole('button', { name: '打开笔记' }));

    expect(screen.queryByTestId('journal-workspace')).not.toBeInTheDocument();
    expect(localStorage.getItem('notesLibraryMode')).toBe('notes');
  });

  it('allows external navigation to force the unified page into journal mode', async () => {
    localStorage.setItem('notesLibraryMode', 'notes');

    render(<NotesPage requestedLibraryMode="journals" />);

    expect(await screen.findByTestId('journal-workspace')).toBeInTheDocument();
  });

  it('clears starredPaths and noteTags on rootPath switch and rebuilds only from the new workspace meta', async () => {
    hookState.rootPath = 'C:\\vault-a';
    hookState.activeFile = 'C:\\vault-a\\a.md';
    hookState.fileTree = [{ key: 'C:\\vault-a\\a.md', title: 'a.md', isLeaf: true, type: 'file' }];
    readMetaMock.mockResolvedValueOnce({
      success: true,
      meta: {
        version: 1 as const,
        docs: {
          'a.md': { tags: ['旧标签'], starred: true },
        },
      },
    });

    const { rerender } = render(<NotesPage />);
    await waitFor(() => {
      expect(screen.getByRole('button', { name: '取消收藏' })).toBeInTheDocument();
    });

    // Switch to vault-b whose meta has empty docs
    hookState.rootPath = 'D:\\vault-b';
    hookState.activeFile = 'D:\\vault-b\\b.md';
    hookState.fileTree = [{ key: 'D:\\vault-b\\b.md', title: 'b.md', isLeaf: true, type: 'file' }];
    readMetaMock.mockResolvedValueOnce({
      success: true,
      meta: { version: 1 as const, docs: {} },
    });

    rerender(<NotesPage />);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: '收藏此文档' })).toBeInTheDocument();
    });

    // Adding a tag in vault-b must never serialize paths from vault-a
    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('显示标签'));
    const tagInput = await screen.findByRole('textbox', { name: '添加标签' });
    fireEvent.change(tagInput, { target: { value: '新标签' } });
    fireEvent.keyDown(tagInput, { key: 'Enter' });

    await waitFor(() => {
      expect(writeMetaMock).toHaveBeenCalledWith({
        version: 1,
        docs: { 'b.md': { tags: ['新标签'] } },
        expectedRootPath: 'D:\\vault-b',
        merge: true,
      });
    });
  });

  it('rejects whitespace-only and illegal segment names in create modal', async () => {
    hookState.createFile.mockClear();
    render(<NotesPage />);

    const iconBar = document.querySelector('.notes-icon-bar') as HTMLElement;
    fireEvent.click(within(iconBar).getByRole('button', { name: '新建笔记' }));

    const nameInput = await screen.findByLabelText('名称');
    fireEvent.change(nameInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: /创\s*建/ }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(hookState.createFile).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: 'dir/bad' } });
    fireEvent.click(screen.getByRole('button', { name: /创\s*建/ }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(hookState.createFile).not.toHaveBeenCalled();

    fireEvent.change(nameInput, { target: { value: '.dotfile' } });
    fireEvent.click(screen.getByRole('button', { name: /创\s*建/ }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(hookState.createFile).not.toHaveBeenCalled();
  });

  it('stops sidebar resize on released buttons, window blur, and unmount', () => {
    const { unmount } = render(<NotesPage />);
    const separator = screen.getByRole('separator', { name: '调整侧栏宽度' });

    fireEvent.mouseDown(separator, { clientX: 248 });
    fireEvent(window, new MouseEvent('mousemove', { clientX: 300, buttons: 1 }));
    expect(separator).toHaveAttribute('aria-valuenow', '300');

    // Moving with mouse button released (buttons: 0) stops resizing
    fireEvent(window, new MouseEvent('mousemove', { clientX: 360, buttons: 0 }));
    expect(separator).toHaveAttribute('aria-valuenow', '300');

    // Subsequent mousemove after blur must not resize
    fireEvent.mouseDown(separator, { clientX: 300 });
    fireEvent(window, new Event('blur'));
    fireEvent(window, new MouseEvent('mousemove', { clientX: 380, buttons: 1 }));
    expect(separator).toHaveAttribute('aria-valuenow', '300');

    // Unmount while dragging cleans up listeners without errors
    fireEvent.mouseDown(separator, { clientX: 300 });
    unmount();
    fireEvent(window, new MouseEvent('mousemove', { clientX: 400, buttons: 1 }));
  });

  it('persists fontFamily, fontSize, and showTags preferences to localStorage', async () => {
    hookState.activeFile = 'C:\\notes\\active.md';
    hookState.fileTree = [{ key: 'C:\\notes\\active.md', title: 'active.md', isLeaf: true, type: 'file' }];
    render(<NotesPage />);

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText(/衬线字体/));

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByRole('button', { name: '大号字' }));

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('显示标签'));

    await waitFor(() => {
      expect(localStorage.getItem('notesWorkspaceFontFamily')).toBe('serif');
      expect(localStorage.getItem('notesWorkspaceFontSize')).toBe('lg');
      expect(localStorage.getItem('notesShowTags')).toBe('true');
    });
  });

  it('gates NotesOutlineRail when activeFile is null and clears search on rootPath switch', async () => {
    localStorage.setItem('notesOutlineOpen', 'true');
    hookState.activeFile = null;
    hookState.rootPath = 'C:\\notes-a';
    const { rerender } = render(<NotesPage />);

    expect(screen.queryByTestId('notes-outline-rail')).not.toBeInTheDocument();

    const searchInput = openSearchBox();
    fireEvent.change(searchInput, { target: { value: '重点' } });
    expect(searchInput).toHaveValue('重点');

    hookState.rootPath = 'C:\\notes-b';
    rerender(<NotesPage />);

    await waitFor(() => {
      expect(screen.queryByPlaceholderText('搜索笔记标题或正文…')).not.toBeInTheDocument();
    });
    expect(openSearchBox()).toHaveValue('');
  });

  it('trims ## prefix, prevents duplicate tags, and guards Enter during IME composition', async () => {
    const infoSpy = vi.spyOn(message, 'info').mockImplementation(() => undefined as any);
    hookState.activeFile = 'C:\\notes\\active.md';
    hookState.fileTree = [{ key: 'C:\\notes\\active.md', title: 'active.md', isLeaf: true, type: 'file' }];
    render(<NotesPage />);

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('显示标签'));

    const tagInput = await screen.findByRole('textbox', { name: '添加标签' });
    fireEvent.change(tagInput, { target: { value: '##工作' } });
    fireEvent.keyDown(tagInput, { key: 'Enter', keyCode: 229 });
    expect(writeMetaMock).not.toHaveBeenCalled();

    fireEvent.keyDown(tagInput, { key: 'Enter' });
    await waitFor(() => {
      expect(writeMetaMock).toHaveBeenCalledWith({
        version: 1,
        docs: { 'active.md': { tags: ['工作'] } },
        expectedRootPath: 'C:\\notes',
        merge: true,
      });
    });

    fireEvent.change(tagInput, { target: { value: '工作' } });
    fireEvent.keyDown(tagInput, { key: 'Enter' });
    expect(infoSpy).toHaveBeenCalledWith('标签「工作」已存在');
  });

  it('guards inline folder Enter during IME composition and submits create note modal on Enter', async () => {
    render(<NotesPage />);

    fireEvent.click(screen.getByRole('button', { name: '新建文件夹' }));
    const folderInput = screen.getByRole('textbox', { name: '新文件夹名称' }) as HTMLInputElement;
    expect(folderInput).toBeTruthy();

    fireEvent.change(folderInput, { target: { value: '新目录' } });
    fireEvent.keyDown(folderInput, { key: 'Enter', keyCode: 229 });
    expect(hookState.createFile).not.toHaveBeenCalled();

    fireEvent.keyDown(folderInput, { key: 'Enter' });
    await waitFor(() => {
      expect(hookState.createFile).toHaveBeenCalledWith('C:\\notes\\新目录', 'directory');
    });

    fireEvent.click(screen.getByRole('button', { name: '新建笔记' }));
    const nameInput = await screen.findByPlaceholderText('输入笔记名称（自动补全 .md）');
    fireEvent.change(nameInput, { target: { value: '回车新建' } });
    fireEvent.keyDown(nameInput, { key: 'Enter', keyCode: 13 });

    await waitFor(() => {
      expect(hookState.createFile).toHaveBeenCalledWith('C:\\notes\\回车新建.md', 'file');
    });
  });

  it('NOTES-1: renders missing-target recovery banner with recreate/discard actions and guards PDF export', async () => {
    const warnSpy = vi.spyOn(message, 'warning').mockImplementation(() => undefined as any);
    hookState.rootPath = 'C:\\notes';
    hookState.activeFile = 'C:\\notes\\gone.md';
    hookState.saveState = 'error';
    hookState.missingTarget = { path: 'C:\\notes\\gone.md', content: 'unsaved draft' };
    hookState.fileTree = [{ key: 'C:\\notes\\gone.md', title: 'gone.md', isLeaf: true, type: 'file' }];

    render(<NotesPage />);

    const banner = screen.getByTestId('notes-missing-target-banner');
    expect(banner).toHaveTextContent('当前笔记文件已在外部被删除或移动');

    // PDF export warns instead of failing cryptically on missing file
    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('导出为 PDF'));
    expect(exportPDFMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('重建并保存'));

    fireEvent.click(within(banner).getByRole('button', { name: '重建并保存' }));
    await waitFor(() => {
      expect(hookState.recreateMissingTarget).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(within(banner).getByRole('button', { name: '放弃修改' }));
    await waitFor(() => {
      expect(hookState.discardMissingTarget).toHaveBeenCalledTimes(1);
    });
  });

  it('NOTES-3: drains pending metadata writes before switching root and blocks star toggles while switch is in flight', async () => {
    hookState.rootPath = 'C:\\vault-a';
    hookState.activeFile = 'C:\\vault-a\\a.md';
    hookState.fileTree = [{ key: 'C:\\vault-a\\a.md', title: 'a.md', isLeaf: true, type: 'file' }];

    let resolveMetaWrite!: (res: { success: boolean }) => void;
    writeMetaMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveMetaWrite = resolve;
      }),
    );

    let resolveSetRoot!: (ok: boolean) => void;
    hookState.setRoot.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveSetRoot = resolve;
      }),
    );

    render(<NotesPage />);
    await waitFor(() => {
      expect(readMetaMock).toHaveBeenCalled();
    });

    // Queue a star write in Workspace A (in flight)
    fireEvent.click(screen.getByRole('button', { name: '收藏此文档' }));
    await waitFor(() => {
      expect(writeMetaMock).toHaveBeenCalledTimes(1);
    });
    expect(writeMetaMock).toHaveBeenCalledWith({
      version: 1,
      docs: { 'a.md': { tags: [], starred: true } },
      expectedRootPath: 'C:\\vault-a',
      merge: true,
    });

    // Trigger workspace root switch -> must wait for queued meta write to finish BEFORE calling setRoot!
    fireEvent.click(screen.getByRole('button', { name: '主文件夹' }));
    const workspaceDialog = screen.getByRole('dialog', { name: '笔记位置详情' });
    fireEvent.click(within(workspaceDialog).getByRole('button', { name: '更换笔记文件夹' }));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hookState.setRoot).not.toHaveBeenCalled();

    // Clicking star while switching root must NOT queue a second stale writeMeta
    fireEvent.click(screen.getByRole('button', { name: '取消收藏' }));
    expect(writeMetaMock).toHaveBeenCalledTimes(1);

    // Complete Workspace A meta write -> now setRoot(Workspace B) is invoked
    await act(async () => {
      resolveMetaWrite({ success: true });
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => {
      expect(hookState.setRoot).toHaveBeenCalledWith('D:\\vault\\next-root');
    });

    await act(async () => {
      resolveSetRoot(true);
      await Promise.resolve();
    });
  });

  it('NOTES-7: early rename and delete before initial readMeta resolves migrate disk metadata without writing stale old paths', async () => {
    // Part A: early rename before initial readMeta finishes
    hookState.rootPath = 'C:\\notes';
    hookState.activeFile = 'C:\\notes\\old.md';
    hookState.fileTree = [
      { key: 'C:\\notes\\old.md', title: 'old.md', isLeaf: true, type: 'file' },
      { key: 'C:\\notes\\other.md', title: 'other.md', isLeaf: true, type: 'file' },
    ];
    hookState.renameNode.mockReset();
    hookState.renameNode.mockResolvedValue(true);

    let resolveInitialMeta!: (res: {
      success: boolean;
      meta: { version: 1; docs: Record<string, { tags: string[]; starred?: boolean }> };
    }) => void;
    readMetaMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveInitialMeta = resolve;
      }),
    );

    const { unmount } = render(<NotesPage />);
    await waitFor(() => {
      expect(readMetaMock).toHaveBeenCalledTimes(1);
    });

    // Rename old.md -> renamed.md BEFORE initial readMeta resolves
    const titleInput = screen.getByLabelText('文档标题');
    fireEvent.change(titleInput, { target: { value: 'renamed' } });
    fireEvent.blur(titleInput);

    await waitFor(() => {
      expect(hookState.renameNode).toHaveBeenCalledWith('C:\\notes\\old.md', 'C:\\notes\\renamed.md');
    });
    expect(writeMetaMock).not.toHaveBeenCalled();

    // Now initial readMeta resolves with stale pre-rename disk snapshot containing 'old.md'
    await act(async () => {
      resolveInitialMeta({
        success: true,
        meta: {
          version: 1,
          docs: {
            'old.md': { tags: ['核心'], starred: true },
            'other.md': { tags: ['保留'] },
          },
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(writeMetaMock).toHaveBeenCalledTimes(1);
    });
    expect(writeMetaMock).toHaveBeenCalledWith({
      version: 1,
      docs: {
        'renamed.md': { tags: ['核心'], starred: true },
        'other.md': { tags: ['保留'] },
      },
      expectedRootPath: 'C:\\notes',
    });
    unmount();

    // Part B: early delete before initial readMeta finishes must not resurrect deleted note metadata
    writeMetaMock.mockClear();
    readMetaMock.mockClear();
    hookState.activeFile = 'C:\\notes\\gone.md';
    hookState.fileTree = [
      { key: 'C:\\notes\\gone.md', title: 'gone.md', isLeaf: true, type: 'file' },
      { key: 'C:\\notes\\keep.md', title: 'keep.md', isLeaf: true, type: 'file' },
    ];
    hookState.deleteNode.mockReset();
    hookState.deleteNode.mockResolvedValue(true);

    let resolveDeleteInitialMeta!: (res: {
      success: boolean;
      meta: { version: 1; docs: Record<string, { tags: string[]; starred?: boolean }> };
    }) => void;
    readMetaMock.mockImplementationOnce(
      () => new Promise((resolve) => {
        resolveDeleteInitialMeta = resolve;
      }),
    );

    render(<NotesPage />);
    await waitFor(() => {
      expect(readMetaMock).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('删除此文档'));
    const confirmDeleteBtn = await screen.findByRole('button', { name: /删\s*除/ });
    fireEvent.click(confirmDeleteBtn);

    await waitFor(() => {
      expect(hookState.deleteNode).toHaveBeenCalledWith('C:\\notes\\gone.md');
    });

    await act(async () => {
      resolveDeleteInitialMeta({
        success: true,
        meta: {
          version: 1,
          docs: {
            'gone.md': { tags: ['已删'], starred: true },
            'keep.md': { tags: ['常驻'] },
          },
        },
      });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(writeMetaMock).toHaveBeenCalledTimes(1);
    });
    expect(writeMetaMock).toHaveBeenCalledWith({
      version: 1,
      docs: {
        'keep.md': { tags: ['常驻'] },
      },
      expectedRootPath: 'C:\\notes',
    });
  });

  it('NT-3: applies 3-row grid modifier class and CSS rule when missing-target recovery banner is visible', async () => {
    hookState.rootPath = 'C:\\notes';
    hookState.activeFile = 'C:\\notes\\gone.md';
    hookState.saveState = 'error';
    hookState.missingTarget = { path: 'C:\\notes\\gone.md', content: 'unsaved draft' };
    hookState.fileTree = [{ key: 'C:\\notes\\gone.md', title: 'gone.md', isLeaf: true, type: 'file' }];

    const { container, rerender } = render(<NotesPage />);
    const centerStage = container.querySelector('#notes-center-stage');
    expect(centerStage).toHaveClass('has-missing-target-banner');

    hookState.missingTarget = null;
    hookState.saveState = 'idle';
    rerender(<NotesPage />);
    expect(centerStage).not.toHaveClass('has-missing-target-banner');

    const fsSpecifier = 'node:fs';
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const css = readFileSync('src/pages/Notes/notes-prototype.css', 'utf8');
    expect(css).toMatch(
      /#page-notes \.notes-center-stage\.has-missing-target-banner,\s*#page-notes \.notes-center-stage:has\(> \[data-testid='notes-missing-target-banner'\]\)\s*\{\s*grid-template-rows:\s*auto auto minmax\(0, 1fr\);/,
    );
  });

  it('NT-9: does not leak pendingPathMigrationRef when renaming an unrelated file or switching across files', async () => {
    hookState.rootPath = 'C:\\notes';
    hookState.activeFile = 'C:\\notes\\a.md';
    hookState.fileTree = [
      { key: 'C:\\notes\\a.md', title: 'a.md', isLeaf: true, type: 'file' },
      { key: 'C:\\notes\\b.md', title: 'b.md', isLeaf: true, type: 'file' },
    ];
    hookState.renameNode.mockReset();
    hookState.renameNode.mockResolvedValue(true);

    const { rerender } = render(<NotesPage />);
    const initialSessionKey = screen.getByTestId('mdx-editor').getAttribute('data-session-key');

    // Rename unrelated file b.md -> c.md while a.md remains active
    fireEvent.contextMenu(screen.getByText('b'));
    fireEvent.click(await screen.findByText('重命名'));
    const renameInput = await screen.findByRole('textbox', { name: '重命名笔记' });
    fireEvent.change(renameInput, { target: { value: 'c' } });
    fireEvent.keyDown(renameInput, { key: 'Enter' });

    await waitFor(() => {
      expect(hookState.renameNode).toHaveBeenCalledWith('C:\\notes\\b.md', 'C:\\notes\\c.md');
    });

    // Later open a new b.md, then switch to c.md -> sessionKey MUST increment (no stale in-place migration reuse)
    hookState.activeFile = 'C:\\notes\\b.md';
    rerender(<NotesPage />);
    const bSessionKey = screen.getByTestId('mdx-editor').getAttribute('data-session-key');
    expect(bSessionKey).not.toBe(initialSessionKey);

    hookState.activeFile = 'C:\\notes\\c.md';
    rerender(<NotesPage />);
    const cSessionKey = screen.getByTestId('mdx-editor').getAttribute('data-session-key');
    expect(cSessionKey).not.toBe(bSessionKey);

    // Renaming the ACTIVE file c.md -> d.md DOES preserve sessionKey (in-place migration)
    hookState.fileTree = [
      { key: 'C:\\notes\\a.md', title: 'a.md', isLeaf: true, type: 'file' },
      { key: 'C:\\notes\\c.md', title: 'c.md', isLeaf: true, type: 'file' },
    ];
    rerender(<NotesPage />);
    fireEvent.contextMenu(screen.getByText('c'));
    fireEvent.click(await screen.findByText('重命名'));
    const activeRenameInput = await screen.findByRole('textbox', { name: '重命名笔记' });
    fireEvent.change(activeRenameInput, { target: { value: 'd' } });
    fireEvent.keyDown(activeRenameInput, { key: 'Enter' });

    await waitFor(() => {
      expect(hookState.renameNode).toHaveBeenCalledWith('C:\\notes\\c.md', 'C:\\notes\\d.md');
    });

    hookState.activeFile = 'C:\\notes\\d.md';
    rerender(<NotesPage />);
    expect(screen.getByTestId('mdx-editor').getAttribute('data-session-key')).toBe(cSessionKey);
  });

  it('T10-06: drains pending metaQueueRef writes before deleteNode and renameNode to prevent resurrecting stale paths', async () => {
    hookState.rootPath = 'C:\\notes';
    hookState.activeFile = 'C:\\notes\\alpha.md';
    hookState.fileTree = [
      { key: 'C:\\notes\\alpha.md', title: 'alpha.md', isLeaf: true, type: 'file' },
      { key: 'C:\\notes\\beta.md', title: 'beta.md', isLeaf: true, type: 'file' },
    ];
    hookState.deleteNode.mockReset();
    hookState.deleteNode.mockResolvedValue(true);
    hookState.renameNode.mockReset();
    hookState.renameNode.mockResolvedValue(true);

    let resolveStarWrite!: (res: { success: boolean }) => void;
    writeMetaMock
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveStarWrite = resolve;
        }),
      )
      .mockResolvedValue({ success: true });

    const { unmount } = render(<AntdApp><NotesPage /></AntdApp>);
    await waitFor(() => {
      expect(readMetaMock).toHaveBeenCalledTimes(1);
    });

    // 1) Star alpha.md (writeMeta #1 stays in flight)
    fireEvent.click(screen.getByRole('button', { name: '收藏此文档' }));
    await waitFor(() => {
      expect(writeMetaMock).toHaveBeenCalledTimes(1);
    });

    // 2) Immediately confirm delete of alpha.md -> deleteNode MUST wait until writeMeta #1 drains!
    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('删除此文档'));
    const dialogs = await screen.findAllByRole('dialog');
    const activeDialog = dialogs[dialogs.length - 1];
    const confirmDeleteBtn = within(activeDialog).getByRole('button', { name: /删\s*除/ });
    fireEvent.click(confirmDeleteBtn);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hookState.deleteNode).not.toHaveBeenCalled();

    await act(async () => {
      resolveStarWrite({ success: true });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(hookState.deleteNode).toHaveBeenCalledWith('C:\\notes\\alpha.md');
    });
    await waitFor(() => {
      expect(writeMetaMock).toHaveBeenLastCalledWith({
        version: 1,
        docs: { 'alpha.md': null },
        expectedRootPath: 'C:\\notes',
        merge: true,
      });
    });
    unmount();

    // 3) Repeat for rename: queue a star write on beta.md, then immediately rename via title blur
    writeMetaMock.mockReset();
    readMetaMock.mockClear();
    hookState.activeFile = 'C:\\notes\\beta.md';
    let resolveRenameStarWrite!: (res: { success: boolean }) => void;
    writeMetaMock
      .mockImplementationOnce(
        () => new Promise((resolve) => {
          resolveRenameStarWrite = resolve;
        }),
      )
      .mockResolvedValue({ success: true });

    render(<NotesPage />);
    await waitFor(() => {
      expect(readMetaMock).toHaveBeenCalledTimes(1);
    });

    fireEvent.click(screen.getByRole('button', { name: '收藏此文档' }));
    await waitFor(() => {
      expect(writeMetaMock).toHaveBeenCalledTimes(1);
    });

    const titleInput = screen.getByLabelText('文档标题');
    fireEvent.change(titleInput, { target: { value: 'beta-renamed' } });
    fireEvent.blur(titleInput);

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(hookState.renameNode).not.toHaveBeenCalled();

    await act(async () => {
      resolveRenameStarWrite({ success: true });
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(hookState.renameNode).toHaveBeenCalledWith('C:\\notes\\beta.md', 'C:\\notes\\beta-renamed.md');
    });
    await waitFor(() => {
      expect(writeMetaMock).toHaveBeenLastCalledWith({
        version: 1,
        docs: { 'beta.md': null, 'beta-renamed.md': { tags: [], starred: true } },
        expectedRootPath: 'C:\\notes',
        merge: true,
      });
    });
  });

  it('T10-08: passes active note baseDir and rootDir to MdxEditorWrapper', () => {
    hookState.rootPath = 'C:\\notes';
    hookState.activeFile = 'C:\\notes\\sub\\daily.md';
    hookState.fileTree = [
      { key: 'C:\\notes\\sub\\daily.md', title: 'daily.md', isLeaf: true, type: 'file' },
    ];

    render(<NotesPage />);
    const editor = screen.getByTestId('mdx-editor');
    expect(editor).toHaveAttribute('data-base-dir', 'C:\\notes\\sub');
    expect(editor).toHaveAttribute('data-root-dir', 'C:\\notes');
  });

  it('AUD-015: renders write-conflict banner with 3 actions, blocks PDF export, and resolves conflict', async () => {
    const warnSpy = vi.spyOn(message, 'warning').mockImplementation(() => undefined as any);
    hookState.rootPath = 'C:\\notes';
    hookState.activeFile = 'C:\\notes\\conflicted.md';
    hookState.saveState = 'error';
    hookState.writeConflict = {
      path: 'C:\\notes\\conflicted.md',
      localContent: 'local draft',
      conflict: {
        kind: 'external-modified',
        filePath: 'C:\\notes\\conflicted.md',
        backupPath: 'C:\\notes\\.conflicts\\conflicted.conflict-20261226.md',
        diskContent: 'external content',
        diskSha256: 'sha-ext',
        detectedAt: '2026-12-26T10:00:00.000Z',
      },
    };
    hookState.fileTree = [{ key: 'C:\\notes\\conflicted.md', title: 'conflicted.md', isLeaf: true, type: 'file' }];

    render(<NotesPage />);
    const banner = screen.getByTestId('notes-write-conflict-banner');
    expect(banner).toHaveTextContent('conflicted.conflict-20261226.md');

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('导出为 PDF'));
    expect(exportPDFMock).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('冲突'));

    fireEvent.click(within(banner).getByRole('button', { name: '查看外部备份' }));
    await waitFor(() => {
      expect(revealMock).toHaveBeenCalledWith('C:\\notes\\.conflicts\\conflicted.conflict-20261226.md');
    });

    fireEvent.click(within(banner).getByRole('button', { name: '保留外部版本' }));
    await waitFor(() => {
      expect(hookState.resolveWriteConflict).toHaveBeenCalledWith('keep-external');
    });

    fireEvent.click(within(banner).getByRole('button', { name: '覆盖为当前草稿' }));
    await waitFor(() => {
      expect(hookState.resolveWriteConflict).toHaveBeenCalledWith('overwrite-local');
    });
  });

  it('AUD-016: refuses to overwrite metadata on tag/star actions when readMeta returns META_UNREADABLE', async () => {
    const warnSpy = vi.spyOn(message, 'warning').mockImplementation(() => undefined as any);
    hookState.rootPath = 'C:\\notes';
    hookState.activeFile = 'C:\\notes\\active.md';
    hookState.fileTree = [{ key: 'C:\\notes\\active.md', title: 'active.md', isLeaf: true, type: 'file' }];
    readMetaMock.mockResolvedValueOnce({
      success: false,
      code: 'META_UNREADABLE',
      error: 'note-meta.json 权限不足',
    });

    render(<NotesPage />);
    await waitFor(() => {
      expect(readMetaMock).toHaveBeenCalledTimes(1);
    });
    expect(warnSpy).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '收藏此文档' }));
    await act(async () => {
      await Promise.resolve();
    });
    expect(writeMetaMock).not.toHaveBeenCalled();
  });

  it('LM-026: opens confirmation PaperModal before switching away from a missingTarget note', async () => {
    hookState.rootPath = 'C:\\notes';
    hookState.activeFile = 'C:\\notes\\deleted.md';
    hookState.missingTarget = { path: 'C:\\notes\\deleted.md', content: '未保存草稿' };
    hookState.fileTree = [
      { key: 'C:\\notes\\deleted.md', title: 'deleted.md', isLeaf: true, type: 'file' },
      { key: 'C:\\notes\\other.md', title: 'other.md', isLeaf: true, type: 'file' },
    ];
    hookState.recreateMissingTarget.mockResolvedValueOnce(true);

    render(<NotesPage />);

    // Click another note in the tree -> must open switch confirm modal instead of calling openFile directly
    fireEvent.click(screen.getByText('other'));
    expect(hookState.openFile).not.toHaveBeenCalled();

    const modal = await screen.findByTestId('notes-missing-target-switch-modal');
    fireEvent.click(within(modal).getByRole('button', { name: '重建并保存，再切换' }));
    await waitFor(() => {
      expect(hookState.recreateMissingTarget).toHaveBeenCalledTimes(1);
      expect(hookState.openFile).toHaveBeenCalledWith('C:\\notes\\other.md');
    });

    // Re-open and test discard option
    hookState.openFile.mockClear();
    fireEvent.click(screen.getByText('other'));
    const modal2 = await screen.findByTestId('notes-missing-target-switch-modal');
    fireEvent.click(within(modal2).getByRole('button', { name: '放弃草稿并切换' }));
    await waitFor(() => {
      expect(hookState.openFile).toHaveBeenCalledWith('C:\\notes\\other.md', true, { discardMissingTarget: true });
    });
  });
});

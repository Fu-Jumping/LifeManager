import '@testing-library/jest-dom';
import { message } from 'antd';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NotesPage from '../index';

const searchMock = vi.fn();
const revealMock = vi.fn(async () => ({ success: true }));
const openPathMock = vi.fn(async () => ({ success: true }));
const importMarkdownMock = vi.fn(async () => ({ success: true }));
const exportPDFMock = vi.fn(async () => ({ success: true }));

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

vi.mock('../components/Editor/MdxEditorWrapper', () => ({
  default: () => <div data-testid="mdx-editor" />,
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
  }),
}));

describe('NotesPage UI', () => {
  beforeEach(() => {
    vi.useRealTimers();
    hookState.rootPath = 'C:\\notes';
    hookState.fileTree = [];
    hookState.activeFile = null;
    hookState.openFile.mockClear();
    hookState.setRoot.mockClear();
    searchMock.mockReset();
    revealMock.mockClear();
    openPathMock.mockClear();
    importMarkdownMock.mockClear();
    exportPDFMock.mockClear();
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
      })),
    };
    localStorage.clear();
  });

  it('renders the top controls, centers search in the topbar, and disables share when no note is active', () => {
    const { container } = render(<NotesPage />);

    expect(screen.getByRole('button', { name: '后退' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '前进' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '分享' })).toBeDisabled();

    const topbarCenter = container.querySelector('.notes-topbar-center');
    const topbarRight = container.querySelector('.notes-topbar-right');
    const sidebarHeader = container.querySelector('.notes-sidebar-header');

    expect(topbarCenter).toBeTruthy();
    expect(within(topbarCenter as HTMLElement).getByRole('textbox', { name: '搜索笔记' })).toBeInTheDocument();
    expect(topbarRight).toBeTruthy();
    expect(within(topbarRight as HTMLElement).getByRole('button', { name: '新建笔记' })).toBeInTheDocument();
    expect(within(topbarRight as HTMLElement).getByRole('button', { name: '导入 Markdown' })).toBeInTheDocument();

    expect(sidebarHeader).toBeTruthy();
    expect(within(sidebarHeader as HTMLElement).queryByRole('textbox', { name: '搜索笔记' })).not.toBeInTheDocument();
    expect(within(sidebarHeader as HTMLElement).queryByRole('button', { name: '新建笔记' })).not.toBeInTheDocument();
    expect(within(sidebarHeader as HTMLElement).queryByRole('button', { name: '导入 Markdown' })).not.toBeInTheDocument();
    expect(screen.queryByText('未选择笔记')).not.toBeInTheDocument();
  });

  it('switches from the file tree to dedicated search results and opens the selected result', async () => {
    vi.useFakeTimers();
    hookState.fileTree = [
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

    fireEvent.change(screen.getByRole('textbox', { name: '搜索笔记' }), {
      target: { value: 'query' },
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(220);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(searchMock).toHaveBeenCalledWith('query', { limit: 50 });
    expect(screen.getByRole('button', { name: /query-match\.md/i })).toBeInTheDocument();
    expect(screen.queryByText('folder')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /query-match\.md/i }));
    expect(hookState.openFile).toHaveBeenCalledWith('C:\\notes\\query-match.md');

    fireEvent.change(screen.getByRole('textbox', { name: '搜索笔记' }), {
      target: { value: '' },
    });

    expect(screen.getByText('folder')).toBeInTheDocument();
  });

  it('shows empty search feedback when no notes match the query', async () => {
    vi.useFakeTimers();
    searchMock.mockResolvedValue({ success: true, results: [] });

    render(<NotesPage />);

    fireEvent.change(screen.getByRole('textbox', { name: '搜索笔记' }), {
      target: { value: 'zz' },
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(220);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText('没有找到匹配的笔记')).toBeInTheDocument();
    expect(screen.getByText('试试搜索标题、路径或正文内容')).toBeInTheDocument();
  });

  it('renders empty-state actions for creating and importing notes', () => {
    render(<NotesPage />);

    const emptyStateCopy = screen.getAllByText(/当前根目录/i).find((node) =>
      node.closest('.notes-empty-card'),
    );
    expect(emptyStateCopy).toBeTruthy();

    const emptyState = emptyStateCopy?.closest('.notes-empty-card');
    expect(emptyState).toBeTruthy();

    const emptyStateQueries = within(emptyState as HTMLElement);
    expect(emptyStateQueries.getByRole('button', { name: '新建笔记' })).toBeInTheDocument();
    expect(emptyStateQueries.getByRole('button', { name: '导入 Markdown' })).toBeInTheDocument();
  });

  it('shows a readable workspace placeholder when no root directory is configured', () => {
    hookState.rootPath = '';

    render(<NotesPage />);

    expect(screen.getByText('未设置工作区')).toBeInTheDocument();
    expect(screen.queryByText('鏈缃伐浣滃尯')).not.toBeInTheDocument();
  });

  it('supports keyboard resizing for the sidebar separator', () => {
    render(<NotesPage />);

    const separator = screen.getByRole('separator', { name: '调整侧栏宽度' });
    expect(separator).toHaveAttribute('tabindex', '0');
    expect(separator).toHaveAttribute('aria-valuenow', '280');

    fireEvent.keyDown(separator, { key: 'ArrowRight' });
    expect(separator).toHaveAttribute('aria-valuenow', '300');
    expect(localStorage.getItem('notesSidebarWidth')).toBe('300');

    fireEvent.keyDown(separator, { key: 'End' });
    expect(separator).toHaveAttribute('aria-valuenow', '380');
    expect(localStorage.getItem('notesSidebarWidth')).toBe('380');
  });

  it('shows the workspace basename in the sidebar and exposes full-path actions in the details panel', async () => {
    hookState.rootPath = 'C:\\Users\\sky\\Documents\\very-long-notes-workspace';
    hookState.activeFile = 'C:\\Users\\sky\\Documents\\very-long-notes-workspace\\active.md';

    const { container } = render(<NotesPage />);

    const sidebarHeader = container.querySelector('.notes-sidebar-header');
    expect(sidebarHeader).toBeTruthy();
    expect(within(sidebarHeader as HTMLElement).getByText('very-long-notes-workspace')).toBeInTheDocument();
    expect(
      within(sidebarHeader as HTMLElement).queryByText('C:\\Users\\sky\\Documents\\very-long-notes-workspace'),
    ).not.toBeInTheDocument();
    expect(within(sidebarHeader as HTMLElement).getByRole('button', { name: '工作区详情' })).toBeInTheDocument();
    expect(within(sidebarHeader as HTMLElement).getByRole('button', { name: '收起侧栏' })).toBeInTheDocument();

    fireEvent.click(within(sidebarHeader as HTMLElement).getByRole('button', { name: '工作区详情' }));

    const workspaceDialog = screen.getByRole('dialog', { name: '工作区详情' });
    expect(sidebarHeader?.contains(workspaceDialog)).toBe(false);
    expect(screen.getByDisplayValue('C:\\Users\\sky\\Documents\\very-long-notes-workspace')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '复制路径' }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith('C:\\Users\\sky\\Documents\\very-long-notes-workspace');

    fireEvent.click(screen.getByRole('button', { name: '在资源管理器中打开' }));
    expect(openPathMock).toHaveBeenCalledWith('C:\\Users\\sky\\Documents\\very-long-notes-workspace');

    fireEvent.click(screen.getByRole('button', { name: '切换工作区' }));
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

    fireEvent.change(screen.getByRole('textbox', { name: '搜索笔记' }), {
      target: { value: 'query' },
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(220);
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByText('搜索失败')).toBeInTheDocument();
    expect(messageErrorSpy).toHaveBeenCalledWith('搜索失败');
  });

  it('keeps search accessible when the sidebar starts collapsed', () => {
    localStorage.setItem('notesSidebarCollapsed', 'true');

    render(<NotesPage />);

    fireEvent.click(screen.getByRole('button', { name: '展开搜索' }));
    expect(screen.getByRole('textbox', { name: '搜索笔记' })).toHaveFocus();
  });

  it('renders a bottom import zone in the sidebar for click and drag import affordance', () => {
    const { container } = render(<NotesPage />);

    const importZone = screen.getByRole('button', { name: '点击或拖曳至此导入markdown' });
    expect(importZone).toBeInTheDocument();
    expect(importZone.closest('.notes-sidebar-import')).toBeTruthy();

    const sidebarHeader = container.querySelector('.notes-sidebar-header');
    expect(sidebarHeader).toBeTruthy();
    expect(within(sidebarHeader as HTMLElement).queryByRole('button', { name: '点击或拖曳至此导入markdown' })).not.toBeInTheDocument();
  });
  it('renders 打开日记库 in the notes top bar', () => {
    const onNavigate = vi.fn();

    render(<NotesPage onNavigate={onNavigate} />);

    const button = screen.getByRole('button', { name: '打开日记库' });
    fireEvent.click(button);

    expect(onNavigate).toHaveBeenCalledWith('10');
  });
  it('switches to the journal workspace from the unified notes page and remembers the mode', async () => {
    render(<NotesPage />);

    fireEvent.click(screen.getByRole('button', { name: '打开日记库' }));

    expect(await screen.findByTestId('journal-workspace')).toBeInTheDocument();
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
});

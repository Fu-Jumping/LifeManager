import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import JournalLibraryWorkspace from './JournalLibraryWorkspace';
import { formatClockTimeByHourCycle, formatDate } from '../../utils/dateFormatting';

const hookState = {
  rootPath: 'G:\\LifeManager\\Journals',
  fileTree: [
    {
      key: 'G:\\LifeManager\\Journals\\2026',
      title: '2026',
      isLeaf: false,
      type: 'directory',
      children: [
        {
          key: 'G:\\LifeManager\\Journals\\2026\\2026-05-10.md',
          title: '2026-05-10.md',
          isLeaf: true,
          type: 'file',
        },
      ],
    },
  ],
  activeFile: 'G:\\LifeManager\\Journals\\2026\\2026-05-10.md',
  fileContent: '# 2026-05-10\n\n今天完成阶段性复盘。',
  isLoading: false,
  saveState: 'idle' as const,
  metaByDate: { '2026-05-10': { mood: '平静', starred: false } } as Record<string, { mood?: string; starred?: boolean }>,
  updateJournalMeta: vi.fn(async () => true),
  openFile: vi.fn(),
  updateDraft: vi.fn(),
  search: vi.fn(async () => []),
  openToday: vi.fn(async () => ({ status: 'opened' })),
  createTodayJournal: vi.fn(async () => true),
  canBack: false,
  canForward: false,
  back: vi.fn(),
  forward: vi.fn(),
  loadTree: vi.fn(),
  openRoot: vi.fn(async () => ({ success: true })),
  reveal: vi.fn(async () => ({ success: true })),
};

vi.mock('../Notes/components/Editor/MdxEditorWrapper', () => ({
  default: ({ fileName }: { fileName: string | null }) => (
    <div data-testid="journal-mdx-editor">
      <div className="notes-editor-surface">
        <div className="notes-toolbar-row" />
      </div>
      <span>{fileName}</span>
    </div>
  ),
}));

vi.mock('./hooks/useJournalLibrary', () => ({
  useJournalLibrary: () => hookState,
}));

describe('JournalLibrary prototype workbench scene', () => {
  beforeEach(() => {
    localStorage.clear();
    hookState.updateJournalMeta.mockClear();
    hookState.updateDraft.mockClear();
  });

  it('uses the 1:1 Notes workbench while preserving journal actions and toast delete notice', async () => {
    const { container } = render(
      <AntdApp>
        <JournalLibraryWorkspace />
      </AntdApp>,
    );

    const scene = await screen.findByTestId('notes-figma-scene');
    expect(scene).toHaveClass('notes-root', 'notes-shell', 'notes-figma-scene', 'journal-paper-scene');
    expect(scene).not.toHaveClass('greenhouse-workspace');
    expect(scene).toHaveAttribute('data-paper-scene', 'journals');
    expect(scene).not.toHaveAttribute('data-background-source');
    expect(scene).not.toHaveAttribute('data-background-asset');

    expect(screen.getByTestId('journal-library-workbench')).toBeInTheDocument();
    const leftRail = container.querySelector('#notes-left-rail');
    expect(leftRail).toBeTruthy();
    expect(leftRail).not.toHaveAttribute('hidden');

    const tabs = container.querySelector('.notes-lib-tabs') as HTMLElement;
    expect(within(tabs).getByRole('button', { name: '笔记文档' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(tabs).getByRole('button', { name: '日记库' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: '新建今日日记' })).toBeInTheDocument();
    expect(container.querySelector('.notes-journal-notice')).toBeNull();
    expect(
      screen.queryByText('当前阶段日记库仍不开放正式删除入口，清空正文只会保留为空白日记。'),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    expect(await screen.findByText('打开日记主文件夹')).toBeInTheDocument();
    fireEvent.click(await screen.findByText('删除'));
    expect(
      await screen.findByText('当前阶段日记库仍不开放正式删除入口，清空正文只会保留为空白日记。'),
    ).toBeInTheDocument();

    for (const testId of [
      'notes-figma-topbar-plant',
      'notes-figma-sidebar-header-plant',
      'notes-figma-sidebar-bottom-decor',
      'notes-figma-editor-title-plant',
      'notes-figma-editor-right-plant',
      'notes-figma-editor-bottom-strip',
      'notes-figma-editor-right-vine',
      'notes-figma-editor-terrarium',
    ]) {
      expect(container.querySelectorAll(`[data-testid="${testId}"]`)).toHaveLength(0);
    }

    for (const image of Array.from(container.querySelectorAll('img'))) {
      expect(image.getAttribute('src') || '').not.toContain('.figma/');
      expect(image.getAttribute('src') || '').not.toContain('figma-greenhouse');
    }
  });

  it('renders the journal tree, search and editor inside the prototype surfaces', async () => {
    const { container } = render(
      <AntdApp>
        <JournalLibraryWorkspace />
      </AntdApp>,
    );

    await screen.findByTestId('notes-figma-scene');
    expect(container.querySelector('.notes-tree-scroll')).toBeTruthy();
    expect(container.querySelector('.notes-tree-root')).toBeTruthy();
    expect(container.querySelector('.notes-folder-row')).toBeTruthy();
    expect(container.querySelector('.notes-doc-row')).toBeTruthy();
    expect(container.querySelector('#notes-center-stage')).toBeTruthy();
    expect(await screen.findByTestId('journal-mdx-editor')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开或收起搜索框' }));
    expect(screen.getByRole('textbox', { name: '搜索标题或正文' })).toBeInTheDocument();
  });

  it('persists mood, star and template actions through real handlers', async () => {
    localStorage.setItem('dailyJournalTemplate', '# 模板');
    render(
      <AntdApp>
        <JournalLibraryWorkspace />
      </AntdApp>,
    );
    await screen.findByTestId('notes-figma-scene');

    fireEvent.click(screen.getByRole('button', { name: '切换当日心情' }));
    const moodOptions = await screen.findAllByText('开心');
    fireEvent.click(moodOptions[moodOptions.length - 1]);
    expect(hookState.updateJournalMeta).toHaveBeenCalledWith('2026-05-10', { mood: '开心' });

    fireEvent.click(screen.getByRole('button', { name: '收藏此日记' }));
    expect(hookState.updateJournalMeta).toHaveBeenCalledWith('2026-05-10', { starred: true });

    fireEvent.click(screen.getByRole('button', { name: '套用或管理日记模板' }));
    const applyItem = await screen.findByText('我的默认模板（默认）');
    fireEvent.click(applyItem);
    expect(hookState.updateDraft).not.toHaveBeenCalled();

    const confirmDialog = await screen.findByRole('dialog');
    fireEvent.click(within(confirmDialog).getByRole('button', { name: '替换当前内容' }));
    await waitFor(() => {
      expect(hookState.updateDraft).toHaveBeenCalledWith(
        'G:\\LifeManager\\Journals\\2026\\2026-05-10.md',
        '# 模板',
      );
    });
  });

  it('opens the journal outline and supports collapsing the mirror sidebar', async () => {
    const { container } = render(
      <AntdApp>
        <JournalLibraryWorkspace />
      </AntdApp>,
    );
    await screen.findByTestId('notes-figma-scene');

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('显示目录大纲'));

    const outline = await screen.findByTestId('notes-outline-rail');
    expect(within(outline).getByText('文档大纲')).toBeInTheDocument();
    expect(within(outline).getByText('2026-05-10')).toBeInTheDocument();
    expect(within(outline).getByTestId('notes-outline-link')).toBeInTheDocument();

    const sidebarToggle = screen.getByRole('button', { name: '展开或收起文档目录' });
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
    expect(sidebarToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');
    fireEvent.click(sidebarToggle);
    expect(container.querySelector('#notes-left-rail')).toHaveAttribute('hidden');
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false');
    expect(sidebarToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left');
  });

  it('renders mood dot with real color in tree, allows 1-char search, shows mood placeholder & filter empty recovery, local time and full more menu', async () => {
    hookState.metaByDate = {
      '2026-05-10': { mood: '开心', starred: true, updatedAt: '2026-12-04T08:00:00.000Z' } as any,
    };
    hookState.fileTree = [
      {
        key: 'G:\\LifeManager\\Journals\\2026',
        title: '2026',
        isLeaf: false,
        type: 'directory',
        children: [
          {
            key: 'G:\\LifeManager\\Journals\\2026\\2026-12\\2026-05-10.md',
            title: '2026-05-10.md',
            isLeaf: true,
            type: 'file',
          },
        ],
      },
    ];
    hookState.activeFile = 'G:\\LifeManager\\Journals\\2026\\2026-12\\2026-05-10.md';

    const { container, rerender } = render(
      <AntdApp>
        <JournalLibraryWorkspace />
      </AntdApp>,
    );
    await screen.findByTestId('notes-figma-scene');

    // 文件树心情彩色圆点 + 心情文字
    const inlineMood = container.querySelector('.notes-journal-mood-inline')!;
    expect(inlineMood).toHaveTextContent('开心');
    const moodDot = inlineMood.querySelector('.notes-mood-dot') as HTMLElement;
    expect(moodDot.style.background).toBe('rgb(217, 139, 22)');

    // 头部路径显示格式化为 2026 / 2026-12（无 raw 反斜杠）
    expect(container.querySelector('.notes-head-path')).toHaveTextContent('2026 / 2026-12');

    // 单字搜索触发 search()
    fireEvent.click(screen.getByRole('button', { name: '展开或收起搜索框' }));
    const searchInput = screen.getByRole('textbox', { name: '搜索标题或正文' });
    fireEvent.change(searchInput, { target: { value: '复' } });
    await waitFor(() => {
      expect(hookState.search).toHaveBeenCalledWith('复', { limit: 50 });
    });
    fireEvent.click(screen.getAllByRole('button', { name: '清空搜索' })[0]);

    // 心情筛选无结果空态 + 恢复全部按钮
    fireEvent.click(container.querySelector('[data-notes-mood="思考"]')!);
    expect(screen.getByText('没有「思考」心情的日记')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '恢复全部' }));
    expect(container.querySelector('.notes-doc-row')).toBeTruthy();

    // 打开大纲校验本地时间格式化（而非原始 UTC 08:00）
    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    expect(await screen.findByText('复制全文')).toBeInTheDocument();
    expect(screen.getByText('导出为 Markdown (.md)')).toBeInTheDocument();
    expect(screen.getByText('打印')).toBeInTheDocument();
    expect(screen.getByText('切换栏宽')).toBeInTheDocument();
    expect(screen.getByText(/衬线字体/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '大号字' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('显示目录大纲'));
    const savedDate = new Date('2026-12-04T08:00:00.000Z');
    const expectedLocalTime = `${formatDate(savedDate)} ${formatClockTimeByHourCycle(savedDate, '24h')}`;
    expect(await screen.findByText(expectedLocalTime)).toBeInTheDocument();

    // 无 mood 时显示「心情」占位而不假冒「平静」
    hookState.metaByDate = {};
    rerender(
      <AntdApp>
        <JournalLibraryWorkspace />
      </AntdApp>,
    );
    const moodBtn = screen.getByRole('button', { name: '切换当日心情' });
    expect(moodBtn).toHaveTextContent('心情');
    expect(moodBtn).not.toHaveTextContent('平静');
  });

  it('does not drop right-click template apply when switching to another journal file before React commits activeFile', async () => {
    localStorage.setItem('dailyJournalTemplate', '# 新模板');
    const prevActive = 'G:\\LifeManager\\Journals\\2026\\2026-05-10.md';
    const otherFile = 'G:\\LifeManager\\Journals\\2026\\2026-05-09.md';
    const readFileMock = vi.fn(async () => ({ success: true, content: '' }));
    vi.doMock('../../services/journalLibrary', () => ({
      getJournalLibraryAPI: () => ({ readFile: readFileMock }),
    }));
    hookState.fileTree = [
      {
        key: 'G:\\LifeManager\\Journals\\2026',
        title: '2026',
        isLeaf: false,
        type: 'directory',
        children: [
          { key: prevActive, title: '2026-05-10.md', isLeaf: true, type: 'file' },
          { key: otherFile, title: '2026-05-09.md', isLeaf: true, type: 'file' },
        ],
      },
    ];
    hookState.activeFile = prevActive;
    hookState.openFile.mockResolvedValueOnce(true);
    hookState.updateDraft.mockReturnValue(true);

    render(
      <AntdApp>
        <JournalLibraryWorkspace />
      </AntdApp>,
    );
    await screen.findByTestId('notes-figma-scene');

    fireEvent.contextMenu(screen.getByText('2026-05-09'));
    const submenuTrigger = await screen.findByText('套用日记模板');
    fireEvent.mouseEnter(submenuTrigger);
    fireEvent.click(await screen.findByText('我的默认模板（默认）'));

    await waitFor(() => {
      expect(hookState.openFile).toHaveBeenCalledWith(otherFile);
      expect(hookState.updateDraft).toHaveBeenCalledWith(otherFile, '# 新模板');
    });
    vi.doUnmock('../../services/journalLibrary');
  });
});

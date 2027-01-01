import '@testing-library/jest-dom';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NotesPage from '../index';

const { editorPropsSpy, searchSpy, readMetaSpy, writeMetaSpy } = vi.hoisted(() => ({
  editorPropsSpy: vi.fn(),
  searchSpy: vi.fn(async () => ({ success: true, results: [] })),
  readMetaSpy: vi.fn(async () => ({
    success: true,
    meta: {
      version: 1 as const,
      docs: {
        '本周工作安排\\寒假计划.md': { tags: ['重要'], starred: true },
      },
    },
  })),
  writeMetaSpy: vi.fn(async () => ({ success: true })),
}));

const hookState = {
  rootPath: 'G:\\LifeManager\\Notes',
  fileTree: [
    {
      key: 'G:\\LifeManager\\Notes\\本周工作安排',
      title: '本周工作安排',
      isLeaf: false,
      type: 'directory',
      children: [
        {
          key: 'G:\\LifeManager\\Notes\\本周工作安排\\寒假计划.md',
          title: '寒假计划.md',
          isLeaf: true,
          type: 'file',
        },
      ],
    },
  ],
  activeFile: 'G:\\LifeManager\\Notes\\本周工作安排\\寒假计划.md',
  draftContent: '# 寒假计划\n\n## 工具软件(全部完成)\n\n## 考试复习',
  persistedContent: '# 寒假计划',
  fileContent: '# 寒假计划',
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
  default: (props: { fileName: string | null }) => {
    editorPropsSpy(props);
    return (
      <div data-testid="mdx-editor">
        <div className="notes-editor-surface">
          <div className="notes-toolbar-row" />
        </div>
      </div>
    );
  },
}));

vi.mock('../hooks/useFileSystem', () => ({
  useFileSystem: () => hookState,
}));

vi.mock('../../../services/notes', () => ({
  getNotesAPI: () => ({
    search: searchSpy,
    reveal: vi.fn(async () => ({ success: true })),
    openPath: vi.fn(async () => ({ success: true })),
    importMarkdown: vi.fn(async () => ({ success: true })),
    exportPDF: vi.fn(async () => ({ success: true })),
    readMeta: readMetaSpy,
    writeMeta: writeMetaSpy,
  }),
}));

const readNotesPrototypeCss = async (): Promise<string> => {
  const fsSpecifier = 'node:fs';
  const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
  return readFileSync('src/pages/Notes/notes-prototype.css', 'utf8');
};

describe('Notes prototype workbench scene', () => {
  beforeEach(() => {
    localStorage.clear();
    editorPropsSpy.mockClear();
    searchSpy.mockClear();
    readMetaSpy.mockClear();
    writeMetaSpy.mockClear();
    hookState.renameNode.mockReset();
    hookState.renameNode.mockResolvedValue(true);
  });

  it('renders the 1:1 prototype workbench: library rail, stage head, MDX editor and no greenhouse assets', async () => {
    const { container } = render(<NotesPage />);

    const scene = await screen.findByTestId('notes-figma-scene');
    expect(scene).toHaveClass('notes-root', 'notes-shell', 'notes-figma-scene');
    expect(scene).not.toHaveClass('greenhouse-workspace');
    expect(scene).toHaveAttribute('data-paper-scene', 'notes');
    expect(scene).not.toHaveAttribute('data-background-source');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect(scene).toHaveStyle({ height: '100%', overflow: 'hidden' });

    const workbench = screen.getByTestId('notes-workbench');
    expect(workbench).toHaveClass('wb-workbench', 'notes-workbench');
    expect(workbench).toHaveAttribute('data-outline-open', 'false');

    const leftRail = container.querySelector('#notes-left-rail');
    expect(leftRail).toBeTruthy();
    expect(leftRail).not.toHaveAttribute('hidden');
    const sidebarToggle = screen.getByRole('button', { name: '展开或收起文档目录' });
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
    expect(sidebarToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');
    fireEvent.click(sidebarToggle);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false');
    expect(sidebarToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left');
    fireEvent.click(sidebarToggle);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
    expect(sidebarToggle.querySelector('svg')).toHaveAttribute('data-figma-icon', 'sidebar-left-filled');
    expect(container.querySelector('.notes-lib-tabs')).toBeTruthy();
    expect(container.querySelector('.notes-icon-bar')).toBeTruthy();
    expect(container.querySelector('.notes-import-bar')).toBeTruthy();
    expect(container.querySelector('.notes-folder-row')).toBeTruthy();
    expect(container.querySelector('.notes-doc-row')).toBeTruthy();

    const stageHead = container.querySelector('.notes-stage-head');
    expect(stageHead).toBeTruthy();
    expect(container.querySelector('#notes-center-stage')).toBeTruthy();
    expect(await screen.findByTestId('mdx-editor')).toBeInTheDocument();
    expect(editorPropsSpy).toHaveBeenCalledWith(expect.objectContaining({
      showTitlebar: false,
      fileName: hookState.activeFile,
    }));

    expect(container.querySelector('.notes-right-rail')).toBeNull();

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

  it('opens the real outline from the stage-head more menu and closes it again', async () => {
    render(<NotesPage />);
    await screen.findByTestId('notes-figma-scene');

    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('显示目录大纲'));

    const outline = await screen.findByTestId('notes-outline-rail');
    expect(outline).toHaveClass('wb-right-rail', 'notes-right-rail');
    expect(outline).toHaveTextContent('文档大纲');
    expect(outline).toHaveTextContent('寒假计划');
    expect(screen.getByTestId('notes-workbench')).toHaveAttribute('data-outline-open', 'true');

    fireEvent.click(screen.getByRole('button', { name: '收起目录大纲' }));
    await waitFor(() => {
      expect(screen.queryByTestId('notes-outline-rail')).not.toBeInTheDocument();
    });
  });

  it('keeps the prototype CSS contract with paper tokens and symmetric L-shell stage padding', async () => {
    render(<NotesPage />);
    await screen.findByTestId('notes-figma-scene');

    const css = await readNotesPrototypeCss();
    expect(css).toContain('Extracted 1:1 from docs/design/2026-11-29-decarding-prototype.html');
    expect(css).toContain('#page-notes .notes-workbench');
    expect(css).toContain('grid-template-columns:');
    expect(css).toContain('#page-notes .notes-left-rail');
    expect(css).toContain('#page-notes .notes-stage-head');
    expect(css).toMatch(/#page-notes \.notes-stage-head\s*\{[\s\S]*?padding:\s*10px 14px;/);
    expect(css).toMatch(/#page-notes \.notes-right-rail\s*\{[\s\S]*?padding:\s*14px 12px 76px;/);
    expect(css).not.toContain('134px');
    expect(css).not.toContain('254px');
    expect(css).toContain('#page-notes .notes-center-stage');
    expect(css).toContain('.notes-right-rail');
    expect(css).toContain('.notes-doc-scroll');
    expect(css).toContain('.notes-import-bar');
    expect(css).toContain('var(--lm-paper-bg');
    expect(css).toContain('var(--n-bg)');
    expect(css).not.toContain('figma-greenhouse');
    expect(css).not.toContain('calendar-figma-');

    // P0-10, P0-11 & P2-1 CSS contracts: narrow=720px vs wide=100%, left rail position: relative, resize handle inside rail
    expect(css).toMatch(/#page-notes \.notes-left-rail\s*\{[\s\S]*position:\s*relative;/);
    expect(css).toMatch(/#page-notes \.notes-sidebar-resize\s*\{[\s\S]*inset-inline-end:\s*0;[\s\S]*inline-size:\s*6px;/);
    expect(css).toMatch(/#page-notes \.notes-editor-surface--narrow \.notes-mdxeditor \[class\*='rootContentEditableWrapper'\] > :first-child\s*\{[\s\S]*max-width:\s*var\(--notes-doc-max-width,\s*720px\);/);
    expect(css).toMatch(/#page-notes \.notes-editor-surface--wide \.notes-mdxeditor \[class\*='rootContentEditableWrapper'\] > :first-child\s*\{[\s\S]*max-width:\s*100%;/);
    expect(css).toMatch(/#page-notes \.notes-mdxeditor \.notes-editor-content-body--wide > \*\s*\{[\s\S]*max-width:\s*100%;/);
    expect(css).toMatch(/#page-notes \.notes-journal-rail-bar \.notes-icon-bar__btn\s*\{[\s\S]*flex:\s*none;[\s\S]*inline-size:\s*28px;/);
    expect(css).toMatch(/#page-notes \.notes-center-stage:not\(:has\(\.mdxeditor-toolbar\)\):not\(:has\(\[class\*='toolbarRoot'\]\)\) \.notes-stage-head\s*\{[\s\S]*border-block-end:\s*1px solid var\(--n-line\);/);
    expect(css).toMatch(/#page-notes button,[\s\S]*#page-notes select\s*\{[\s\S]*font-family:\s*var\(--lm-paper-font\);/);
    expect(css).toMatch(/#page-notes \.notes-empty-stage__actions \.ant-btn,[\s\S]*border-radius:\s*8px !important;/);
  });

  it('supports single-character Chinese search, blank area context menu on #notes-tree-scroll, move-to-root, and meta migration on titlebar rename', async () => {
    searchSpy.mockResolvedValueOnce({
      success: true,
      results: [
        {
          path: 'G:\\LifeManager\\Notes\\本周工作安排\\寒假计划.md',
          title: '寒假计划.md',
          relativePath: '本周工作安排\\寒假计划.md',
          matchType: 'title',
          excerpt: '寒假计划',
        },
      ],
    } as any);

    const { container } = render(<NotesPage />);
    await screen.findByTestId('notes-figma-scene');

    // 等元数据加载完，确保 starred + tags 已读入
    await waitFor(() => {
      expect(readMetaSpy).toHaveBeenCalled();
      expect(screen.getByRole('button', { name: '取消收藏' })).toBeInTheDocument();
    });

    // 1 个汉字搜索不再被 < 2 拦截
    fireEvent.click(screen.getByRole('button', { name: '展开或收起搜索框' }));
    const searchInput = screen.getByRole('textbox', { name: '搜索标题或正文' });
    fireEvent.change(searchInput, { target: { value: '寒' } });
    await waitFor(() => {
      expect(searchSpy).toHaveBeenCalledWith('寒', { limit: 50 });
    });
    expect(await screen.findByText('搜索结果 1 条')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '清空搜索' }));

    // 中栏标题框重命名迁移 tags 与 starred
    const titleInput = container.querySelector('#notes-title-input') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: '春季计划' } });
    fireEvent.blur(titleInput);

    await waitFor(() => {
      expect(hookState.renameNode).toHaveBeenCalledWith(
        'G:\\LifeManager\\Notes\\本周工作安排\\寒假计划.md',
        'G:\\LifeManager\\Notes\\本周工作安排\\春季计划.md',
      );
      expect(writeMetaSpy).toHaveBeenCalledWith({
        version: 1,
        docs: {
          '本周工作安排\\寒假计划.md': null,
          '本周工作安排\\春季计划.md': { tags: ['重要'], starred: true },
        },
        expectedRootPath: 'G:\\LifeManager\\Notes',
        merge: true,
      });
    });

    // 空白区右键菜单挂在 #notes-tree-scroll
    const treeScroll = container.querySelector('#notes-tree-scroll')!;
    fireEvent.contextMenu(treeScroll);
    expect(await screen.findByText('刷新')).toBeInTheDocument();

    // 文件「移动到」子菜单包含「主文件夹」
    const docMoreBtn = container.querySelector('.notes-doc-more')!;
    fireEvent.click(docMoreBtn);
    const moveMenu = await screen.findByText('移动到');
    fireEvent.mouseEnter(moveMenu);
    expect(await screen.findByText('主文件夹')).toBeInTheDocument();
  });

  it('keeps editor sessionKey stable during in-place title rename and changes it on file switch', async () => {
    hookState.activeFile = 'G:\\LifeManager\\Notes\\本周工作安排\\寒假计划.md';
    const { container, rerender } = render(<NotesPage />);
    await screen.findByTestId('notes-figma-scene');

    const initialSessionKey = editorPropsSpy.mock.calls.at(-1)?.[0]?.sessionKey;
    expect(initialSessionKey).toBeTruthy();

    // Simulate in-place titlebar rename updating activeFile
    const titleInput = container.querySelector('#notes-title-input') as HTMLInputElement;
    fireEvent.change(titleInput, { target: { value: '春季计划' } });
    fireEvent.blur(titleInput);

    await waitFor(() => {
      expect(hookState.renameNode).toHaveBeenCalledWith(
        'G:\\LifeManager\\Notes\\本周工作安排\\寒假计划.md',
        'G:\\LifeManager\\Notes\\本周工作安排\\春季计划.md',
      );
    });

    hookState.activeFile = 'G:\\LifeManager\\Notes\\本周工作安排\\春季计划.md';
    rerender(<NotesPage />);

    const afterRenameSessionKey = editorPropsSpy.mock.calls.at(-1)?.[0]?.sessionKey;
    expect(afterRenameSessionKey).toBe(initialSessionKey);

    // Switching to another file increments sessionKey
    hookState.activeFile = 'G:\\LifeManager\\Notes\\其他文档.md';
    rerender(<NotesPage />);

    const afterSwitchSessionKey = editorPropsSpy.mock.calls.at(-1)?.[0]?.sessionKey;
    expect(afterSwitchSessionKey).not.toBe(initialSessionKey);
  });

  it('keeps dark CodeMirror overrides, visible narrow save status, outline overflow, and popup bridges in live CSS', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const notesCss = readFileSync('src/pages/Notes/notes.css', 'utf8');
    const exportPrintCss = readFileSync('src/pages/Notes/notes-export-print.css', 'utf8');
    const prototypeCss = readFileSync('src/pages/Notes/notes-prototype.css', 'utf8');
    expect(prototypeCss).toContain("html[data-color-mode='dark'] #page-notes [class*='codeMirrorWrapper']");
    expect(prototypeCss).not.toMatch(/@container\s*\(\s*inline-size\s*<\s*1060px\s*\)\s*\{\s*\.notes-save-status\s*\{\s*display:\s*none;/);
    expect(prototypeCss).toMatch(/\.notes-right-rail\s*\{[^}]*overflow:\s*hidden/);
    expect(prototypeCss).toContain('.notes-sidebar-resize:focus-visible::after');
    // NHS-02 / NHS-03 / NHS-05 / NHS-07 / NHS-09 / NHS-12 regression guards
    expect(prototypeCss).toMatch(/#page-notes \.notes-outline-link\s*\{[^}]*flex:\s*none;/);
    expect(prototypeCss).toMatch(/#page-notes \.notes-outline-list\s*\{[^}]*padding-inline-end:\s*10px;/);
    expect(prototypeCss).toMatch(/#page-notes \.notes-tree-scroll\s*\{[^}]*padding-inline-end:\s*10px;/);
    expect(prototypeCss).toMatch(/#page-notes \.notes-statusbar\s*\{[^}]*padding:\s*5px 62px 5px 14px;/);
    expect(prototypeCss).toMatch(/@container\s+notes-stage\s*\(\s*inline-size\s*>=\s*1060px\s*\)\s*\{\s*#page-notes \.notes-workbench:has\(#notes-right-rail:not\(\[hidden\]\)\) \.notes-statusbar\s*\{\s*padding-inline-end:\s*14px;/);
    expect(prototypeCss).toContain('#page-notes .notes-tag-add-btn:focus-visible');
    expect(prototypeCss).toContain('#page-notes .notes-toast__undo:focus-visible');
    expect(prototypeCss).toContain('#page-notes .notes-toolbar-scroll-btn:focus-visible');
    expect(prototypeCss).toMatch(/#page-notes \.notes-mdxeditor \.mdxeditor-toolbar:has\(\.notes-toolbar-scroll-wrap\) > \*[\s\S]*?min-inline-size:\s*0;/);
    expect(prototypeCss).toMatch(/#page-notes \.notes-mdxeditor \.notes-editor-content-body\s*\{[^}]*padding:\s*4px 0 12px;/);
    expect(prototypeCss).toMatch(/\.notes-tree-children \.notes-tree-children \.notes-tree-children \.notes-tree-children\s*\{/);
    const readRendererCss = readFileSync('src/components/markdown/MarkdownReadRenderer.css', 'utf8');
    expect(notesCss).toContain('.tok-invalid');
    expect(notesCss).toContain('.tok-variableName.tok-definition');
    expect(readRendererCss).toContain('.tok-propertyName');
    expect(readRendererCss).toContain('.tok-operator');
    expect(readRendererCss).toContain('.tok-invalid');
    expect(notesCss).toContain('.mdxeditor-popup-container');
    expect(notesCss).toContain('--basePageBg');
    expect(notesCss).not.toContain('.mdxeditor-popup-container [class*="content"]');
    expect(notesCss).toContain("./notes-export-print.css");
    expect(exportPrintCss).toMatch(/@media print\s*\{[\s\S]*--lm-paper-bg:/);
  });
});

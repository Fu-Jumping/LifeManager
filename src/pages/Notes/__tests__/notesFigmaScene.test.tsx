import '@testing-library/jest-dom';
import { render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import NotesPage from '../index';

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
  default: ({ fileName }: { fileName: string | null }) => (
    <div data-testid="mdx-editor">
      <div className="notes-titlebar">
        <div>{fileName}</div>
      </div>
      <div className="notes-editor-surface">
        <div className="notes-toolbar-row" />
      </div>
    </div>
  ),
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

const readNotesCss = async (): Promise<string> => {
  const fsSpecifier = 'node:fs';
  const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);

  return readFileSync('src/pages/Notes/notes.css', 'utf8');
};

const getCssBlock = (cssText: string, selectorPattern: RegExp): string => {
  const match = cssText.match(selectorPattern);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
};

describe('Notes paper workbench scene', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders a full-bleed paper scene with topbar, file tree, editor and no greenhouse assets', async () => {
    const { container } = render(<NotesPage />);

    const scene = await screen.findByTestId('notes-figma-scene');
    expect(scene).toHaveClass('notes-paper-scene');
    // 负向守卫：确认已删除的温室素材/装饰类名不再出现。
    expect(scene).not.toHaveClass('greenhouse-workspace');
    expect(scene).toHaveAttribute('data-paper-scene', 'notes');
    expect(scene).not.toHaveAttribute('data-background-source');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect(scene).toHaveStyle({ height: '100%', overflow: 'hidden' });

    expect(container.querySelector('.notes-paper-stage')).toBeTruthy();
    const topbar = container.querySelector('.notes-figma-topbar');
    expect(topbar).toBeTruthy();
    expect(container.querySelector('.notes-figma-topbar__search')).toBeTruthy();
    expect(container.querySelector('.notes-figma-topbar__actions')).toBeTruthy();
    expect(within(topbar as HTMLElement).getByRole('textbox', { name: '搜索笔记' })).toBeInTheDocument();
    expect(within(topbar as HTMLElement).getByRole('button', { name: '新建笔记' })).toBeInTheDocument();

    expect(container.querySelector('.notes-sidebar')).toBeTruthy();
    expect(container.querySelector('.notes-tree')).toBeTruthy();
    expect(container.querySelector('.notes-editor')).toBeTruthy();
    expect(await screen.findByTestId('mdx-editor')).toBeInTheDocument();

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
      // 负向守卫：确认已删除的温室素材路径不再出现。
      expect(image.getAttribute('src') || '').not.toContain('figma-greenhouse');
    }
  });

  it('paints the warm-white 1500px workbench with a short paper fade-in', async () => {
    render(<NotesPage />);
    await screen.findByTestId('notes-figma-scene');

    const notesCss = await readNotesCss();
    const sceneBlock = getCssBlock(
      notesCss,
      /\.notes-root\.notes-paper-scene\s*\{([\s\S]*?)\n\}/,
    );
    expect(sceneBlock).toContain('background: var(--notes-bg)');
    expect(sceneBlock).toContain('font-family: var(--lm-paper-font)');
    expect(sceneBlock).toContain('animation: notes-paper-enter var(--lm-paper-motion-base)');

    const stageBlock = getCssBlock(notesCss, /\.notes-paper-stage\s*\{([\s\S]*?)\n\}/);
    expect(stageBlock).toContain('width: min(calc(100% - 32px), 1500px)');
    expect(stageBlock).toContain('margin: 0 auto');
    expect(stageBlock).toContain('height: 100%');

    expect(notesCss).toContain('@keyframes notes-paper-enter');
    expect(notesCss).not.toContain('garden-ground');
    expect(notesCss).not.toContain('--notes-glass-condensation');
    expect(notesCss).not.toContain('--lm-material-blur');
    expect(notesCss).not.toContain('backdrop-filter: blur(');
  });

  it('uses paper surfaces for the topbar, tree, selection, drag feedback and editor panel', async () => {
    render(<NotesPage />);
    await screen.findByTestId('notes-figma-scene');

    const notesCss = await readNotesCss();

    const topbarBlock = getCssBlock(
      notesCss,
      /\.notes-paper-scene \.notes-topbar\s*\{([\s\S]*?)\n\}/,
    );
    expect(topbarBlock).toContain('background: var(--notes-surface)');
    expect(topbarBlock).toContain('border-radius: var(--notes-radius)');
    expect(topbarBlock).toContain('box-shadow: none');

    const shellBlock = getCssBlock(
      notesCss,
      /\.notes-paper-scene \.notes-shell\s*\{([\s\S]*?)\n\}/,
    );
    expect(shellBlock).toContain('overflow: hidden');
    expect(shellBlock).toContain('gap: 12px');

    expect(notesCss).toContain(
      '.notes-paper-scene .notes-tree .ant-tree-node-content-wrapper.ant-tree-node-selected {',
    );
    expect(notesCss).toContain('background: var(--notes-accent-soft);');
    expect(notesCss).toContain(
      '.notes-paper-scene .notes-tree .ant-tree-treenode.notes-drop-folder-node > .ant-tree-node-content-wrapper {',
    );
    expect(notesCss).toContain('box-shadow: inset 0 0 0 1px var(--notes-accent);');

    const editorBlock = getCssBlock(
      notesCss,
      /\.notes-paper-scene \.notes-editor\s*\{([\s\S]*?)\n\}/,
    );
    expect(editorBlock).toContain('background: var(--notes-surface)');
    expect(editorBlock).toContain('border-radius: var(--notes-radius)');
    expect(editorBlock).toContain('box-shadow: none');

    const editorTokenBlock = getCssBlock(
      notesCss,
      /\.notes-paper-scene \.notes-mdxeditor:not\(\.dark-theme\)\s*\{([\s\S]*?)\n\}/,
    );
    expect(editorTokenBlock).toContain('--notes-editor-tooltip-bg: var(--notes-surface)');
    expect(editorTokenBlock).toContain('--notes-editor-panel-bg: var(--notes-surface)');
  });

  it('keeps the paper empty state, import affordance and reduced-motion contract', async () => {
    render(<NotesPage />);
    await screen.findByTestId('notes-figma-scene');

    const notesCss = await readNotesCss();
    expect(notesCss).toMatch(
      /\.notes-paper-scene \.notes-empty-card\s*\{[\s\S]*border-radius:\s*var\(--notes-radius\)\s*;/,
    );
    expect(notesCss).toContain('transition: opacity 140ms ease, transform 180ms ease;');
    expect(notesCss).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.notes-root\.notes-paper-scene/);
    expect(notesCss).toMatch(
      /\.notes-paper-scene \.notes-figma-editor__terrarium\s*\{[\s\S]*display:\s*none\s*!important\s*;/,
    );
  });

  it('defines a compact responsive topbar contract without horizontal clipping', async () => {
    render(<NotesPage />);
    await screen.findByTestId('notes-figma-scene');

    const notesCss = await readNotesCss();
    expect(notesCss).toMatch(
      /@media \(max-width:\s*960px\)\s*\{[\s\S]*\.notes-paper-scene \.notes-topbar\s*\{[\s\S]*flex-wrap:\s*wrap\s*;/,
    );
    expect(notesCss).toMatch(
      /@media \(max-width:\s*960px\)\s*\{[\s\S]*\.notes-paper-scene \.notes-topbar-center\s*\{[\s\S]*order:\s*3\s*;/,
    );
    expect(notesCss).toMatch(
      /@media \(max-width:\s*960px\)\s*\{[\s\S]*\.notes-paper-scene \.notes-topbar-search\.ant-input-affix-wrapper\s*\{[\s\S]*min-width:\s*min\(100%,\s*280px\)\s*;/,
    );
  });
});

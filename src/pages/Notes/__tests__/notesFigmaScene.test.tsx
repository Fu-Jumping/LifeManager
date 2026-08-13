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

const readIndexCss = async (): Promise<string> => {
  const fsSpecifier = 'node:fs';
  const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);

  return readFileSync('src/index.css', 'utf8');
};

const getCssBlock = (cssText: string, selectorPattern: RegExp): string => {
  const match = cssText.match(selectorPattern);
  expect(match).not.toBeNull();
  return match?.[1] ?? '';
};

describe('Notes Figma greenhouse scene', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders the full-bleed Figma scene with topbar, sidebar, and editor bitmap assets', async () => {
    const { container } = render(<NotesPage />);

    const scene = await screen.findByTestId('notes-figma-scene');
    expect(scene).toHaveClass('notes-figma-scene');
    expect(scene).not.toHaveClass('greenhouse-workspace');
    expect(scene).toHaveStyle({ height: '100%', overflow: 'hidden' });
    expect(scene).toHaveAttribute('data-background-source', 'app-shared-greenhouse');
    expect(scene).toHaveAttribute('data-background-asset', 'daily-summary-garden/garden-ground.png');

    const topbar = container.querySelector('.notes-figma-topbar');
    expect(topbar).toBeTruthy();
    expect(within(topbar as HTMLElement).getByTestId('notes-figma-topbar-plant')).toHaveAttribute(
      'src',
      expect.stringContaining('mpjtg4m6-nl901fm.png'),
    );
    expect(container.querySelector('.notes-figma-topbar__search')).toBeTruthy();
    expect(container.querySelector('.notes-figma-topbar__actions')).toBeTruthy();

    expect(screen.getByTestId('notes-figma-sidebar-header-plant')).toHaveAttribute(
      'src',
      expect.stringContaining('mpjtg4m6-n5zabe2.png'),
    );
    expect(screen.getAllByTestId('notes-figma-sidebar-bottom-decor')).toHaveLength(3);

    expect(screen.getByTestId('notes-figma-editor-title-plant')).toHaveAttribute(
      'src',
      expect.stringContaining('mpjtg4m6-n5zabe2.png'),
    );
    expect(screen.getByTestId('notes-figma-editor-right-plant')).toHaveAttribute(
      'src',
      expect.stringContaining('mpjtg4m6-we1xh68.png'),
    );
    expect(screen.getByTestId('notes-figma-editor-bottom-strip')).toHaveAttribute(
      'src',
      expect.stringContaining('mpjtg4m6-k02gqhv.png'),
    );
    expect(screen.getByTestId('notes-figma-editor-right-vine')).toHaveAttribute(
      'src',
      expect.stringContaining('mpjtg4m6-t5fb76f.png'),
    );
    expect(screen.getByTestId('notes-figma-editor-terrarium')).toHaveAttribute(
      'src',
      expect.stringContaining('mpjtg4m6-riccuck.png'),
    );

    for (const image of Array.from(container.querySelectorAll('img'))) {
      expect(image.getAttribute('src') || '').not.toContain('.figma/');
    }
  });

  it('keeps the sidebar bottom decor aligned to the Figma frame without clipping the vines', async () => {
    render(<NotesPage />);

    await screen.findByTestId('notes-figma-scene');

    const notesCss = await readNotesCss();
    expect(notesCss).toMatch(
      /\.notes-root\.notes-figma-scene \.notes-shell,\s*\.notes-greenhouse \.notes-sidebar\.notes-figma-sidebar\s*\{[^}]*overflow:\s*visible;/m,
    );
    expect(notesCss).toContain('--notes-sidebar-decor-outset: clamp(27px, 8.44%, 32px);');
    expect(notesCss).toContain('--notes-sidebar-decor-right-spill: clamp(14px, 4.49%, 17px);');
    expect(notesCss).toContain('left: calc(-1 * var(--notes-sidebar-decor-outset));');
    expect(notesCss).toContain(
      'width: calc(100% + var(--notes-sidebar-decor-outset) + var(--notes-sidebar-decor-right-spill));',
    );
    expect(notesCss).toContain('right: var(--notes-sidebar-decor-can-right);');
  });

  it('uses the shared greenhouse background and layered Notes glass shell without glassing content rows', async () => {
    render(<NotesPage />);

    await screen.findByTestId('notes-figma-scene');

    const notesCss = await readNotesCss();
    const indexCss = await readIndexCss();
    expect(notesCss).toContain('--notes-greenhouse-stone-top-offset: var(--greenhouse-stone-top-offset);');
    expect(notesCss).toContain('--notes-glass-condensation-mist: var(--greenhouse-glass-condensation-mist);');
    expect(notesCss).toContain('--notes-glass-condensation-droplets: var(--greenhouse-glass-condensation-droplets);');
    expect(notesCss).toContain('--notes-glass-condensation-streaks: var(--greenhouse-glass-condensation-streaks);');
    expect(notesCss).toContain('padding: 10px var(--greenhouse-page-inset) var(--notes-greenhouse-stone-top-offset);');
    expect(notesCss).toContain('--notes-glass-mist-topbar: -244px -118px;');
    expect(notesCss).toContain('--notes-glass-mist-sidebar: 154px -176px;');
    expect(notesCss).toContain('--notes-glass-mist-editor: -136px 92px;');
    expect(notesCss).not.toContain('--notes-glass-mist-topbar: 154px -176px;');

    const sceneBlock = getCssBlock(
      notesCss,
      /\.notes-root\.notes-figma-scene\s*\{([\s\S]*?)\n\}/,
    );
    expect(sceneBlock).toContain('background: transparent;');
    expect(sceneBlock).not.toContain('mpjtg4m6-szdcp2g');
    expect(notesCss).not.toMatch(/\.notes-root\.notes-figma-scene::before\s*\{[\s\S]*linear-gradient\(180deg,\s*rgba\(255,\s*255,\s*250/);
    expect(notesCss).not.toMatch(/\.notes-root\.notes-figma-scene::before\s*\{[\s\S]*garden-ground/);
    expect(indexCss).not.toMatch(/\.lm-page-viewport--shared-greenhouse::after\s*\{[\s\S]*rgba\(255,\s*255,\s*255/);

    const topbarBlock = getCssBlock(
      notesCss,
      /\.notes-greenhouse \.notes-topbar\s*\{([\s\S]*?)\n\}/,
    );
    expect(topbarBlock).toContain('min-height: 78px;');
    expect(topbarBlock).toContain('padding: 14px clamp(18px, 1.8vw, 28px);');
    expect(topbarBlock).toContain('var(--notes-glass-condensation-mist)');
    expect(topbarBlock).toContain('var(--notes-glass-condensation-droplets)');
    expect(topbarBlock).toContain('var(--notes-glass-condensation-streaks)');
    expect(topbarBlock).toContain('backdrop-filter: blur(var(--notes-glass-blur))');
    expect(topbarBlock).toContain('inset 0 2px 0 var(--notes-glass-top-highlight)');

    const searchBlock = getCssBlock(
      notesCss,
      /\.notes-greenhouse \.notes-topbar-search\.ant-input-affix-wrapper\s*\{([\s\S]*?)\n\}/,
    );
    expect(searchBlock).toContain('height: 46px;');

    const topbarActionBlock = getCssBlock(
      notesCss,
      /\.notes-greenhouse \.notes-topbar-action\.ant-btn\s*\{([\s\S]*?)\n\}/,
    );
    expect(topbarActionBlock).toContain('height: 46px;');

    const sideAndEditorBlock = getCssBlock(
      notesCss,
      /\.notes-greenhouse \.notes-sidebar,\s*\.notes-greenhouse \.notes-editor\s*\{([\s\S]*?)\n\}/,
    );
    expect(sideAndEditorBlock).toContain('var(--notes-glass-condensation-mist)');
    expect(sideAndEditorBlock).toContain('var(--notes-glass-condensation-droplets)');
    expect(sideAndEditorBlock).toContain('var(--notes-glass-condensation-streaks)');
    expect(sideAndEditorBlock).toContain('background-position: center, center, var(--notes-glass-mist-position)');
    expect(sideAndEditorBlock).toContain('backdrop-filter: blur(var(--notes-glass-blur))');

    const treeRowBlock = getCssBlock(notesCss, /\.notes-tree-node-row\s*\{([\s\S]*?)\n\}/);
    expect(treeRowBlock).not.toContain('--notes-glass-condensation');
    expect(treeRowBlock).not.toContain('backdrop-filter');

    const searchResultBlock = getCssBlock(notesCss, /\.notes-search-result\s*\{([\s\S]*?)\n\}/);
    expect(searchResultBlock).not.toContain('--notes-glass-condensation');
    expect(searchResultBlock).not.toContain('backdrop-filter');

    const editorContentBlock = getCssBlock(
      notesCss,
      /\.notes-greenhouse \.notes-empty-card,\s*\.notes-greenhouse \.notes-editor-surface--narrow \.notes-mdxeditor \[class\*='rootContentEditableWrapper'\] > div:first-child,\s*\.notes-greenhouse \.notes-editor-surface--wide \.notes-mdxeditor \[class\*='rootContentEditableWrapper'\] > div:first-child\s*\{([\s\S]*?)\n\}/,
    );
    expect(editorContentBlock).toContain('background: rgba(255, 254, 248, 0.8) !important;');
    expect(editorContentBlock).not.toContain('--notes-glass-condensation');
    expect(editorContentBlock).not.toContain('backdrop-filter');

    const buttonFeedbackBlock = getCssBlock(
      notesCss,
      /\.notes-greenhouse \.notes-topbar-action\.ant-btn::after,\s*\.notes-greenhouse \.notes-topbar-btn\.ant-btn::after,[\s\S]*?\.notes-greenhouse \.notes-rail-btn\.ant-btn::after\s*\{([\s\S]*?)\n\}/,
    );
    expect(buttonFeedbackBlock).toContain('radial-gradient(circle');
    expect(buttonFeedbackBlock).toContain('transition: transform 560ms');
    expect(notesCss).toContain('@media (prefers-reduced-motion: reduce)');
  });

  it('animates the Notes sidebar shell between collapsed and expanded states', async () => {
    render(<NotesPage />);

    await screen.findByTestId('notes-figma-scene');

    const notesCss = await readNotesCss();
    const sidebarBlock = getCssBlock(
      notesCss,
      /\.notes-figma-sidebar\s*\{([\s\S]*?)\n\}/,
    );
    expect(sidebarBlock).toContain('transition: width 520ms');
    expect(sidebarBlock).toContain('flex-basis 520ms');

    const collapsedBlock = getCssBlock(
      notesCss,
      /\.notes-figma-sidebar\.is-collapsed\s*\{([\s\S]*?)\n\}/,
    );
    expect(collapsedBlock).toContain('flex-basis: 72px;');
    expect(collapsedBlock).toContain('width: 72px !important;');

    const contentMotionBlock = getCssBlock(
      notesCss,
      /\.notes-figma-sidebar \.notes-sidebar-content,\s*\.notes-figma-sidebar \.notes-sidebar-import,\s*\.notes-figma-sidebar \.notes-sidebar-header,\s*\.notes-figma-sidebar \.notes-sidebar-resize\s*\{([\s\S]*?)\n\}/,
    );
    expect(contentMotionBlock).toContain('transition: opacity 360ms');
    expect(contentMotionBlock).toContain('transform 420ms');

    const railMotionBlock = getCssBlock(
      notesCss,
      /\.notes-figma-sidebar \.notes-sidebar-rail\s*\{([\s\S]*?)\n\}/,
    );
    expect(railMotionBlock).toContain('animation: notes-sidebar-rail-enter 420ms');
    expect(notesCss).toContain('@keyframes notes-sidebar-rail-enter');

    const reducedMotionBlock = getCssBlock(
      notesCss,
      /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/,
    );
    expect(reducedMotionBlock).toContain('.notes-figma-sidebar');
    expect(reducedMotionBlock).toContain('transition: none');
    expect(notesCss).toMatch(
      /@media \(prefers-reduced-motion: reduce\)[\s\S]*\.notes-figma-sidebar \.notes-sidebar-rail\s*\{[\s\S]*animation:\s*none\s*;/,
    );
  });

  it('keeps greenhouse navigation and import affordances visible', async () => {
    const notesCss = await readNotesCss();

    expect(notesCss).toMatch(
      /\.notes-greenhouse \.notes-topbar-left\s*\{[\s\S]*display:\s*inline-flex\s*;/,
    );
    expect(notesCss).not.toMatch(
      /\.notes-greenhouse \.notes-topbar-left\s*\{[\s\S]*display:\s*none\s*;/,
    );
    expect(notesCss).toMatch(
      /\.notes-figma-sidebar \.notes-sidebar-import\s*\{[\s\S]*display:\s*flex\s*;/,
    );
    expect(notesCss).not.toMatch(
      /\.notes-figma-sidebar \.notes-sidebar-import\s*\{[\s\S]*display:\s*none\s*;/,
    );
  });

  it('defines a compact responsive topbar contract for narrow greenhouse widths', async () => {
    const notesCss = await readNotesCss();

    expect(notesCss).toMatch(
      /@media \(max-width:\s*960px\)\s*\{[\s\S]*\.notes-greenhouse \.notes-topbar\s*\{[\s\S]*flex-wrap:\s*wrap\s*;/,
    );
    expect(notesCss).toMatch(
      /@media \(max-width:\s*960px\)\s*\{[\s\S]*\.notes-greenhouse \.notes-topbar-center\s*\{[\s\S]*order:\s*3\s*;/,
    );
    expect(notesCss).toMatch(
      /@media \(max-width:\s*960px\)\s*\{[\s\S]*\.notes-greenhouse \.notes-topbar-search\.ant-input-affix-wrapper\s*\{[\s\S]*min-width:\s*min\(100%,\s*280px\)\s*;/,
    );
  });
});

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

describe('Notes Figma greenhouse scene', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('renders the full-bleed Figma scene with topbar, sidebar, and editor bitmap assets', async () => {
    const { container } = render(<NotesPage />);

    const scene = await screen.findByTestId('notes-figma-scene');
    expect(scene).toHaveClass('notes-figma-scene');
    expect(scene).toHaveStyle({ height: '100%', overflow: 'hidden' });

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
});

import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import JournalLibraryWorkspace from './JournalLibraryWorkspace';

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
      <div className="notes-titlebar">{fileName}</div>
      <div className="notes-editor-surface">
        <div className="notes-toolbar-row" />
      </div>
    </div>
  ),
}));

vi.mock('./hooks/useJournalLibrary', () => ({
  useJournalLibrary: () => hookState,
}));

describe('JournalLibrary Figma greenhouse scene', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('uses the shared Notes Figma scene while preserving journal actions and runtime assets', async () => {
    const { container } = render(<JournalLibraryWorkspace />);

    const scene = await screen.findByTestId('notes-figma-scene');
    expect(scene).toHaveClass('journal-greenhouse');
    expect(scene).not.toHaveClass('greenhouse-workspace');
    expect(scene).toHaveAttribute('data-background-source', 'app-shared-greenhouse');
    expect(scene).toHaveAttribute('data-background-asset', 'daily-summary-garden/garden-ground.png');
    expect(screen.getByTestId('journal-library-workspace')).toBeInTheDocument();

    expect(screen.getByRole('button', { name: '打开笔记' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '回到今天' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '打开日记库根目录' })).toBeInTheDocument();

    expect(screen.getByTestId('notes-figma-topbar-plant')).toHaveAttribute(
      'src',
      expect.stringContaining('mpjtg4m6-nl901fm.png'),
    );
    expect(screen.getAllByTestId('notes-figma-sidebar-bottom-decor')).toHaveLength(3);
    expect(screen.getByTestId('notes-figma-editor-right-plant')).toHaveAttribute(
      'src',
      expect.stringContaining('mpjtg4m6-we1xh68.png'),
    );
    expect(screen.getByTestId('notes-figma-editor-bottom-strip')).toHaveAttribute(
      'src',
      expect.stringContaining('mpjtg4m6-k02gqhv.png'),
    );

    for (const image of Array.from(container.querySelectorAll('img'))) {
      expect(image.getAttribute('src') || '').not.toContain('.figma/');
    }
  });
});

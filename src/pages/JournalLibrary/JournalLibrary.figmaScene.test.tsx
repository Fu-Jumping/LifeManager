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

describe('JournalLibrary paper workbench scene', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('uses the paper Notes scene while preserving journal actions and the mirror note', async () => {
    const { container } = render(<JournalLibraryWorkspace />);

    const scene = await screen.findByTestId('notes-figma-scene');
    expect(scene).toHaveClass('notes-paper-scene');
    expect(scene).toHaveClass('journal-paper-scene');
    // 负向守卫：确认已删除的温室素材/装饰类名不再出现。
    expect(scene).not.toHaveClass('greenhouse-workspace');
    expect(scene).toHaveAttribute('data-paper-scene', 'journals');
    expect(scene).not.toHaveAttribute('data-background-source');
    expect(scene).not.toHaveAttribute('data-background-asset');
    expect(screen.getByTestId('journal-library-workspace')).toBeInTheDocument();
    expect(container.querySelector('.notes-paper-stage')).toBeTruthy();

    expect(screen.getByRole('button', { name: '打开笔记' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '回到今天' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '打开日记库根目录' })).toBeInTheDocument();
    expect(screen.getByText('日记库')).toBeInTheDocument();
    expect(
      screen.getByText('当前阶段日记库仍不开放正式删除入口，清空正文只会保留为空白日记。'),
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
      // 负向守卫：确认已删除的温室素材路径不再出现。
      expect(image.getAttribute('src') || '').not.toContain('figma-greenhouse');
    }
  });

  it('renders the journal tree, search and editor inside paper surfaces', async () => {
    const { container } = render(<JournalLibraryWorkspace />);

    await screen.findByTestId('notes-figma-scene');
    expect(container.querySelector('.notes-sidebar')).toBeTruthy();
    expect(container.querySelector('.notes-tree')).toBeTruthy();
    expect(container.querySelector('.notes-editor')).toBeTruthy();
    expect(await screen.findByTestId('journal-mdx-editor')).toBeInTheDocument();
  });
});

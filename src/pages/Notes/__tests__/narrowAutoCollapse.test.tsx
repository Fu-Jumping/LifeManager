import '@testing-library/jest-dom';
import { App as AntdApp } from 'antd';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import NotesPage from '../index';
import JournalLibraryWorkspace from '../../JournalLibrary/JournalLibraryWorkspace';
import { SHARED_WORKSPACE_KEYS } from '../utils/workspacePreferences';

const notesHookState = {
  rootPath: 'C:\\Notes',
  fileTree: [
    {
      key: 'C:\\Notes\\目录甲',
      title: '目录甲',
      isLeaf: false,
      type: 'directory',
      children: [
        {
          key: 'C:\\Notes\\目录甲\\测试笔记.md',
          title: '测试笔记.md',
          isLeaf: true,
          type: 'file',
        },
      ],
    },
  ],
  activeFile: 'C:\\Notes\\目录甲\\测试笔记.md',
  draftContent: '# 测试笔记\n\n## 小节一',
  persistedContent: '# 测试笔记\n\n## 小节一',
  fileContent: '# 测试笔记\n\n## 小节一',
  isLoading: false,
  isSaving: false,
  saveState: 'idle' as const,
  loadTree: vi.fn(),
  openFile: vi.fn(),
  saveFile: vi.fn(),
  updateDraft: vi.fn(),
  flushPendingSave: vi.fn(async () => true),
  createFile: vi.fn(),
  renameNode: vi.fn(async () => true),
  deleteNode: vi.fn(async () => true),
  moveNode: vi.fn(async () => true),
  canBack: false,
  canForward: false,
  back: vi.fn(),
  forward: vi.fn(),
  setFileContent: vi.fn(),
  setRoot: vi.fn(),
};

vi.mock('../components/Editor/MdxEditorWrapper', () => ({
  default: () => <div data-testid="mock-mdx-editor" />,
}));

vi.mock('../hooks/useFileSystem', () => ({
  useFileSystem: () => notesHookState,
}));

vi.mock('../../../services/notes', () => ({
  getNotesAPI: () => ({
    search: vi.fn(async () => ({ success: true, results: [] })),
    reveal: vi.fn(async () => ({ success: true })),
    openPath: vi.fn(async () => ({ success: true })),
    importMarkdown: vi.fn(async () => ({ success: true })),
    exportPDF: vi.fn(async () => ({ success: true })),
    readMeta: vi.fn(async () => ({ success: true, meta: { version: 1 as const, docs: {} } })),
    writeMeta: vi.fn(async () => ({ success: true })),
  }),
}));

vi.mock('../../../services/journalLibrary', () => ({
  getJournalLibraryAPI: () => ({
    readDir: vi.fn(async () => ({
      success: true,
      tree: [
        {
          key: 'C:\\Journals\\2026',
          title: '2026',
          isLeaf: false,
          type: 'directory',
          children: [
            {
              key: 'C:\\Journals\\2026\\2026-12-29.md',
              title: '2026-12-29.md',
              isLeaf: true,
              type: 'file',
            },
          ],
        },
      ],
    })),
    readFile: vi.fn(async () => ({ success: true, content: '# 今日日记\n\n## 回顾' })),
    writeFile: vi.fn(async () => ({ success: true })),
    search: vi.fn(async () => ({ success: true, results: [] })),
    getRoot: vi.fn(async () => 'C:\\Journals'),
    openRoot: vi.fn(async () => ({ success: true })),
    openPath: vi.fn(async () => ({ success: true })),
    reveal: vi.fn(async () => ({ success: true })),
    upsertEntry: vi.fn(async () => ({ success: true })),
    getMeta: vi.fn(async () => ({ success: true, meta: null })),
    updateMeta: vi.fn(async () => ({ success: true })),
  }),
}));

describe('Notes and JournalLibrary narrow (<1060px) auto-collapse and wide restore', () => {
  const OriginalRO = globalThis.ResizeObserver;
  const origRect = HTMLElement.prototype.getBoundingClientRect;
  let currentWidth = 1280;
  let observers: Array<{ callback: ResizeObserverCallback }> = [];

  const resizeStage = (width: number) => {
    currentWidth = width;
    act(() => {
      observers.forEach(({ callback }) => {
        callback([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver);
      });
    });
  };

  beforeEach(() => {
    localStorage.clear();
    currentWidth = 1280;
    observers = [];

    HTMLElement.prototype.getBoundingClientRect = function mockNotesRect() {
      if (this.getAttribute?.('data-testid') === 'notes-figma-scene') {
        return {
          x: 0, y: 0, top: 0, bottom: 800, left: 0, right: currentWidth, width: currentWidth, height: 800, toJSON: () => ({}),
        } as DOMRect;
      }
      return origRect.call(this);
    };

    globalThis.ResizeObserver = class {
      private callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        observers.push({ callback });
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    globalThis.ResizeObserver = OriginalRO;
    HTMLElement.prototype.getBoundingClientRect = origRect;
  });

  it('NotesPage auto-collapses both left directory rail and right outline rail below 1060px without polluting localStorage', async () => {
    localStorage.setItem(SHARED_WORKSPACE_KEYS.sidebarCollapsed, 'false');
    localStorage.setItem(SHARED_WORKSPACE_KEYS.outlineOpen, 'true');

    render(
      <AntdApp>
        <NotesPage />
      </AntdApp>,
    );

    const workbench = await screen.findByTestId('notes-workbench');
    const sidebarToggle = screen.getByRole('button', { name: '展开或收起文档目录' });
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
    expect(workbench).toHaveAttribute('data-outline-open', 'true');

    // 缩窄到 < 1060px：左右双栏同时自动折叠，且持久化偏好保持原样
    resizeStage(960);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false');
    expect(workbench).toHaveAttribute('data-outline-open', 'false');
    expect(localStorage.getItem(SHARED_WORKSPACE_KEYS.sidebarCollapsed)).toBe('false');
    expect(localStorage.getItem(SHARED_WORKSPACE_KEYS.outlineOpen)).toBe('true');

    // 窄屏临时展开左栏后点遮罩收起：不得覆盖 localStorage
    fireEvent.click(sidebarToggle);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(document.getElementById('notes-rail-backdrop') as HTMLButtonElement);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false');
    expect(localStorage.getItem(SHARED_WORKSPACE_KEYS.sidebarCollapsed)).toBe('false');

    // 拉回宽屏 (>= 1060px)：左右双栏均恢复原本宽屏展开状态
    resizeStage(1280);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
    expect(workbench).toHaveAttribute('data-outline-open', 'true');

    // 窄窗手动打开右侧大纲后点选大纲标题：浮层大纲自动收起且不改写 localStorage
    resizeStage(960);
    expect(workbench).toHaveAttribute('data-outline-open', 'false');
    fireEvent.click(screen.getByRole('button', { name: '更多排版与文档设置' }));
    fireEvent.click(await screen.findByText('显示目录大纲'));
    expect(workbench).toHaveAttribute('data-outline-open', 'true');
    fireEvent.click(await screen.findByRole('button', { name: /小节一/ }));
    expect(workbench).toHaveAttribute('data-outline-open', 'false');
    expect(localStorage.getItem(SHARED_WORKSPACE_KEYS.outlineOpen)).toBe('true');
  });

  it('JournalLibraryWorkspace auto-collapses both left rail and right outline rail below 1060px and restores on widen', async () => {
    localStorage.setItem(SHARED_WORKSPACE_KEYS.sidebarCollapsed, 'false');
    localStorage.setItem(SHARED_WORKSPACE_KEYS.outlineOpen, 'true');

    render(
      <AntdApp>
        <JournalLibraryWorkspace />
      </AntdApp>,
    );

    const workbench = await screen.findByTestId('journal-library-workbench');
    const sidebarToggle = screen.getByRole('button', { name: '展开或收起文档目录' });
    await waitFor(() => {
      expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
    });

    // 若自动选中了日记文件，则验证大纲栏同步折叠与恢复；否则至少验证左栏与持久化不被污染
    resizeStage(960);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false');
    expect(workbench).toHaveAttribute('data-outline-open', 'false');
    expect(localStorage.getItem(SHARED_WORKSPACE_KEYS.sidebarCollapsed)).toBe('false');
    expect(localStorage.getItem(SHARED_WORKSPACE_KEYS.outlineOpen)).toBe('true');

    fireEvent.click(sidebarToggle);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(document.getElementById('notes-rail-backdrop') as HTMLButtonElement);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false');
    expect(localStorage.getItem(SHARED_WORKSPACE_KEYS.sidebarCollapsed)).toBe('false');

    resizeStage(1280);
    expect(sidebarToggle).toHaveAttribute('aria-expanded', 'true');
  });
});

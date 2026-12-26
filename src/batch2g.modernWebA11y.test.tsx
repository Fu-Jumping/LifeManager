import React, { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { App as AntdApp } from 'antd';
import dayjs from 'dayjs';
import { PaperModal } from './components/paper';
import ProgressTaskItem from './components/ProgressTaskItem';
import CalendarInspector from './pages/Calendar/components/CalendarInspector';
import { ThemeProvider } from './context/ThemeProvider';
import type { Course, Task } from './types';

const fsModule = process.getBuiltinModule('fs');
const pathModule = process.getBuiltinModule('path');

const readWorkspaceFile = (relPath: string): string => {
  if (!fsModule || !pathModule) {
    throw new Error('Node builtin fs/path unavailable');
  }
  return fsModule.readFileSync(pathModule.resolve(process.cwd(), relPath), 'utf8');
};

describe('Batch 2G — Modern Web CSS, Focus Management & Accessibility', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  describe('AUD-113: Global CSS Preserves :focus-visible on SVGs and Recharts Focusables', () => {
    it('does not globally strip svg:focus-visible and restores Recharts :focus-visible outline', () => {
      const indexCss = readWorkspaceFile('src/index.css');

      expect(indexCss).not.toMatch(/svg:focus,\s*svg:focus-visible\s*\{[^}]*outline:\s*none\s*!important/s);
      expect(indexCss).toMatch(/\.recharts-wrapper[\s\S]*:focus:not\(:focus-visible\)/);
      expect(indexCss).toMatch(/\.recharts-[\s\S]*:focus-visible\s*\{[^}]*var\(--lm-paper-accent\)/s);
    });
  });

  describe('AUD-131: ChatMermaidBlock <dialog> Modal, Focus Trap, overscroll-behavior & CSS Sanitization', () => {
    it('uses native <dialog> with aria-labelledby, traps Tab/Shift+Tab, preserves hex colors in rewriteSvgIds, and strips CSS backslash-escaped dangerous rules', async () => {
      vi.resetModules();

      const svgFixture = [
        '<svg id="m1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 60">',
        '<style>',
        '#m1 .node { fill: #abcdef; stroke: #123456; background-image: \\75\\72\\6c(https://evil.example/a.png); }',
        '@media screen { #m1 .edge { color: #ff00aa; } }',
        '</style>',
        '<g id="m1-group"><rect width="20" height="20" /></g>',
        '</svg>',
      ].join('');

      vi.doMock('mermaid', () => ({
        default: {
          initialize: vi.fn(),
          parse: vi.fn(async () => true),
          render: vi.fn(async () => ({ svg: svgFixture })),
        },
      }));

      const { ChatMermaidBlock } = await import('./components/AIAssistant/ChatMermaidBlock');
      const showModalSpy = vi.fn(function (this: HTMLDialogElement) {
        this.setAttribute('open', '');
      });
      const closeSpy = vi.fn(function (this: HTMLDialogElement) {
        this.removeAttribute('open');
      });
      if (typeof HTMLDialogElement !== 'undefined') {
        HTMLDialogElement.prototype.showModal = showModalSpy;
        HTMLDialogElement.prototype.close = closeSpy;
      }

      render(<ChatMermaidBlock source={'graph TD\nA-->B'} closed={true} />);

      const zoomBtn = await screen.findByRole('button', { name: '放大查看图表' });
      const canvas = document.querySelector('.aiwb-mermaid__canvas')!;
      const styleText = canvas.querySelector('style')?.textContent ?? '';

      // Hex colors must remain intact while #m1 selector is rewritten
      expect(styleText).toContain('#abcdef');
      expect(styleText).toContain('#123456');
      expect(styleText).toContain('#ff00aa');
      // Escaped url(...) must be stripped
      expect(styleText.toLowerCase()).not.toContain('evil.example');
      expect(styleText.toLowerCase()).not.toContain('\\75\\72\\6c');

      fireEvent.click(zoomBtn);

      const dialogEl = await screen.findByRole('dialog');
      expect(dialogEl.tagName.toLowerCase()).toBe('dialog');
      const labelledBy = dialogEl.getAttribute('aria-labelledby');
      expect(labelledBy).toBeTruthy();
      const titleEl = document.getElementById(labelledBy!);
      expect(titleEl?.tagName.toLowerCase()).toBe('h2');
      expect(titleEl?.textContent).toBe('图表预览');

      const closeBtn = screen.getByRole('button', { name: '关闭预览' });
      expect(document.activeElement).toBe(closeBtn);

      // Focus trap keeps Tab inside modal dialog
      fireEvent.keyDown(dialogEl, { key: 'Tab' });
      expect(dialogEl.contains(document.activeElement)).toBe(true);
      fireEvent.keyDown(dialogEl, { key: 'Tab', shiftKey: true });
      expect(dialogEl.contains(document.activeElement)).toBe(true);

      // CSS overscroll-behavior: contain & h2 margin: 0
      const richCss = readWorkspaceFile('src/components/AIAssistant/chatRichContent.css');
      expect(richCss).toMatch(/\.aiwb-mermaid__modal[^}]*overscroll-behavior:\s*contain/s);
      expect(richCss).toMatch(/\.aiwb-mermaid__modal-body[^}]*overscroll-behavior:\s*contain/s);
      expect(richCss).toMatch(/\.aiwb-mermaid__modal-title\s*\{[^}]*margin:\s*0/s);

      vi.doUnmock('mermaid');
    });
  });

  describe('AUD-200: PaperModal Heading Semantics & Trigger Focusability Restore', () => {
    it('renders PaperModal title as <h2> and avoids restoring focus onto a disabled trigger', () => {
      vi.useFakeTimers();
      const paperModalCss = readWorkspaceFile('src/components/paper/PaperModal.css');
      expect(paperModalCss).toMatch(/\.paper-modal__title\s*\{[^}]*margin:\s*0/s);

      const Harness: React.FC = () => {
        const [open, setOpen] = useState(false);
        const [disableTrigger, setDisableTrigger] = useState(false);
        return (
          <AntdApp>
            <button
              type="button"
              disabled={disableTrigger}
              onClick={() => setOpen(true)}
            >
              打开弹窗
            </button>
            <button
              type="button"
              onClick={() => setDisableTrigger(true)}
            >
              禁用触发器
            </button>
            <PaperModal open={open} title="语义标题" onClose={() => setOpen(false)}>
              <button type="button" onClick={() => setDisableTrigger(true)}>
                内部禁用触发器
              </button>
            </PaperModal>
          </AntdApp>
        );
      };

      render(<Harness />);
      const trigger = screen.getByRole('button', { name: '打开弹窗' });
      trigger.focus();
      fireEvent.click(trigger);

      const heading = screen.getByRole('heading', { level: 2, name: '语义标题' });
      expect(heading.classList.contains('paper-modal__title')).toBe(true);

      // Move focus inside modal (like real click), disable the original trigger, then close modal
      const innerDisableBtn = screen.getByRole('button', { name: '内部禁用触发器' });
      innerDisableBtn.focus();
      fireEvent.click(innerDisableBtn);
      const closeBtn = screen.getByRole('button', { name: '关闭弹窗' });
      closeBtn.focus();
      fireEvent.click(closeBtn);

      act(() => {
        vi.advanceTimersByTime(600);
      });

      expect(document.activeElement).not.toBe(trigger);
    });
  });

  describe('AUD-201: ProgressTaskItem Clickable Title Uses Semantic <button type="button">', () => {
    it('renders non-compact title as <button type="button"> and dispatches open-task-detail', () => {
      const task: Task = {
        id: 'prog-1',
        title: '阅读技术书籍',
        status: 'todo',
        quadrant: 'q2',
        scene: 'study',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: '2026-12-20T00:00:00Z',
        updatedAt: '2026-12-20T00:00:00Z',
        progressConfig: {
          type: 'count',
          total: 10,
          unit: '章',
        },
      };

      const dispatchSpy = vi.fn();
      window.addEventListener('open-task-detail', dispatchSpy);

      render(
        <AntdApp>
          <ProgressTaskItem
            task={task}
            onUpdate={vi.fn()}
            onStartFocus={vi.fn()}
          />
        </AntdApp>,
      );

      const titleBtn = screen.getByRole('button', { name: '阅读技术书籍' });
      expect(titleBtn.tagName.toLowerCase()).toBe('button');
      expect(titleBtn.getAttribute('type')).toBe('button');

      fireEvent.click(titleBtn);
      expect(dispatchSpy).toHaveBeenCalledTimes(1);
      window.removeEventListener('open-task-detail', dispatchSpy);
    });
  });

  describe('AUD-202: CalendarInspector Label Association, MarkdownReadRenderer Task Checkbox Aria-Label & Notes Hidden File Input', () => {
    it('associates CalendarInspector course note <textarea> with <label htmlFor>', () => {
      const course: Course = {
        id: 'course-1',
        name: '线性代数',
        teacher: '张教授',
        color: '#2A8851',
        semesterId: 'sem-1',
        schedule: [{ id: 'sched-1', dayOfWeek: 1, startTime: '08:00', endTime: '09:40', location: '一教 101', weekType: 'all', startWeek: 1, endWeek: 16 }],
        note: '每周交作业',
        createdAt: '2026-12-01T00:00:00Z',
        updatedAt: '2026-12-01T00:00:00Z',
      };

      const weekStart = dayjs('2026-12-21');
      const weekDays = Array.from({ length: 7 }, (_, i) => weekStart.add(i, 'day'));

      render(
        <CalendarInspector
          open={true}
          weekDays={weekDays}
          weekNum={1}
          startHour={7}
          endHour={23}
          courses={[course]}
          weekTasks={[]}
          allTasks={[]}
          courseExceptions={[]}
          layers={{
            courses: true,
            study: true,
            work: true,
            life: true,
          }}
          selected={{ type: 'course', id: 'course-1' }}
          onClose={vi.fn()}
          onSelect={vi.fn()}
          onCourseEdit={vi.fn()}
          onCourseDetail={vi.fn()}
          onCourseUpdate={vi.fn()}
          onToggleCourseSkip={vi.fn()}
          onStartFocusCourse={vi.fn()}
          onTaskEdit={vi.fn()}
          onTaskOpen={vi.fn()}
          onTaskCheck={vi.fn()}
          onTaskRename={vi.fn()}
          onTaskSceneChange={vi.fn()}
          onTaskUnslot={vi.fn()}
          onStartFocus={vi.fn()}
          onQuickSchedule={vi.fn()}
          onOpenWeeklyReview={vi.fn()}
        />,
      );

      const textarea = screen.getByLabelText('课程长期备注');
      expect(textarea.tagName.toLowerCase()).toBe('textarea');
    });

    it('adds aria-label to MarkdownReadRenderer fallback readonly task checkboxes', async () => {
      vi.resetModules();
      vi.doMock('./components/markdown/markdownRendererPlugins', () => ({
        createMarkdownReadPlugins: () => [],
      }));
      vi.doMock('@mdxeditor/editor', () => ({
        MDXEditor: ({ onError }: { onError?: (err: { error: string }) => void }) => {
          React.useEffect(() => {
            onError?.({ error: 'force fallback' });
          }, [onError]);
          return <div />;
        },
      }));

      const { default: MarkdownReadRenderer } = await import('./components/markdown/MarkdownReadRenderer');

      render(
        <ThemeProvider>
          <MarkdownReadRenderer markdown={'- [ ] 待办任务 A\n- [x] 已完成任务 B'} />
        </ThemeProvider>,
      );

      expect(await screen.findByRole('checkbox', { name: /待办任务 A/ })).toBeInTheDocument();
      expect(await screen.findByRole('checkbox', { name: /已完成任务 B/ })).toBeInTheDocument();

      vi.doUnmock('./components/markdown/markdownRendererPlugins');
      vi.doUnmock('@mdxeditor/editor');
    });

    it('marks NotesPage hidden file input with aria-hidden="true" and tabIndex={-1}', async () => {
      vi.resetModules();
      Object.defineProperty(window, 'notesAPI', {
        configurable: true,
        writable: true,
        value: {
          readDir: vi.fn(async () => ({ ok: true, tree: [] })),
          listTree: vi.fn(async () => ({ ok: true, tree: [] })),
          getMeta: vi.fn(async () => ({ ok: true, meta: { pinned: [], favorites: [] } })),
          read: vi.fn(async () => ({ ok: false })),
          onChanged: vi.fn(() => vi.fn()),
        },
      });
      Object.defineProperty(window, 'electronAPI', {
        configurable: true,
        writable: true,
        value: {
          getDB: vi.fn(async () => ({ settings: {} })),
          dbSubscribeUpdated: vi.fn(() => vi.fn()),
          externalAgentGetLeaseState: vi.fn(async () => ({ mode: 'idle' })),
          externalAgentSubscribeLeaseState: vi.fn(() => vi.fn()),
        },
      });

      const { default: NotesPage } = await import('./pages/Notes');
      const { container } = render(
        <ThemeProvider>
          <AntdApp>
            <NotesPage libraryMode="notes" />
          </AntdApp>
        </ThemeProvider>,
      );

      await waitFor(() => {
        const fileInput = container.querySelector<HTMLInputElement>('input[type="file"]');
        expect(fileInput).not.toBeNull();
        expect(fileInput!.getAttribute('aria-hidden')).toBe('true');
        expect(fileInput!.tabIndex).toBe(-1);
      });
    });
  });

  describe('AUD-204: Reduced Motion Support Across index.html, index.css, notes-prototype.css & BlockEditor.css', () => {
    it('defines @media (prefers-reduced-motion: reduce) in all 4 targets and removes legacy -webkit-animation on .loader', () => {
      const indexHtml = readWorkspaceFile('index.html');
      const indexCss = readWorkspaceFile('src/index.css');
      const notesPrototypeCss = readWorkspaceFile('src/pages/Notes/notes-prototype.css');
      const blockEditorCss = readWorkspaceFile('src/components/BlockEditor/BlockEditor.css');

      expect(indexHtml).toMatch(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
      expect(indexCss).toMatch(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)[\s\S]*\.loader/s);
      expect(indexCss).not.toContain('-webkit-animation');
      expect(indexCss).not.toContain('@-webkit-keyframes');
      expect(notesPrototypeCss).toMatch(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
      expect(blockEditorCss).toMatch(/@media\s*\(\s*prefers-reduced-motion:\s*reduce\s*\)/);
    });
  });
});

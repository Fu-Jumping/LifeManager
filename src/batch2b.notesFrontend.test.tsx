import React from 'react';
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const nodeFs = (
  process as unknown as {
    getBuiltinModule: (moduleName: 'fs') => {
      readFileSync: (filePath: string, encoding: 'utf8') => string;
    };
  }
).getBuiltinModule('fs');

const mdxSpies = vi.hoisted(() => ({
  linkPluginSpy: vi.fn((_opts?: { validateUrl?: unknown }) => ({})),
  triggerOnChange: null as null | ((next: string, initialNormalize?: boolean) => void),
  triggerOnError: null as null | ((payload: { error: string; source: string }) => void),
}));

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');
  const noopPlugin = () => ({});
  const Stub = () => null;

  const MockMDXEditor = ReactMod.forwardRef<
    { setMarkdown: (md: string) => void; getMarkdown: () => string; insertMarkdown: (md: string) => void },
    {
      markdown?: string;
      contentEditableClassName?: string;
      onChange?: (next: string, initialNormalize?: boolean) => void;
      onError?: (payload: { error: string; source: string }) => void;
    }
  >(({ markdown = '', contentEditableClassName, onChange, onError }, ref) => {
    const latestMarkdownRef = ReactMod.useRef(markdown);

    ReactMod.useImperativeHandle(ref, () => ({
      setMarkdown: (md: string) => {
        latestMarkdownRef.current = md;
      },
      getMarkdown: () => latestMarkdownRef.current,
      insertMarkdown: () => undefined,
    }));

    ReactMod.useEffect(() => {
      latestMarkdownRef.current = markdown;
      mdxSpies.triggerOnChange = onChange ?? null;
      mdxSpies.triggerOnError = onError ?? null;
      if (markdown.includes('__TRIGGER_MDX_ERROR__')) {
        onError?.({ error: 'Mock parse failure', source: markdown });
      }
      return () => {
        mdxSpies.triggerOnChange = null;
        mdxSpies.triggerOnError = null;
      };
    }, [markdown, onChange, onError]);

    return ReactMod.createElement(
      'div',
      { className: 'mdxeditor' },
      ReactMod.createElement(
        'div',
        {
          className: ['mdxeditor-root-contenteditable', contentEditableClassName].filter(Boolean).join(' '),
          'data-testid': 'mock-mdx-contenteditable',
        },
        markdown,
      ),
    );
  });
  MockMDXEditor.displayName = 'MockMDXEditor';

  return {
    MDXEditor: MockMDXEditor,
    AdmonitionDirectiveDescriptor: {},
    BoldItalicUnderlineToggles: Stub,
    ChangeCodeMirrorLanguage: Stub,
    CodeToggle: Stub,
    ConditionalContents: Stub,
    CreateLink: Stub,
    InsertAdmonition: Stub,
    InsertCodeBlock: Stub,
    InsertImage: Stub,
    InsertTable: Stub,
    InsertThematicBreak: Stub,
    ListsToggle: Stub,
    codeBlockPlugin: noopPlugin,
    codeMirrorPlugin: noopPlugin,
    directivesPlugin: noopPlugin,
    frontmatterPlugin: noopPlugin,
    headingsPlugin: noopPlugin,
    imagePlugin: noopPlugin,
    linkDialogPlugin: noopPlugin,
    linkPlugin: mdxSpies.linkPluginSpy,
    listsPlugin: noopPlugin,
    markdownShortcutPlugin: noopPlugin,
    quotePlugin: noopPlugin,
    tablePlugin: noopPlugin,
    thematicBreakPlugin: noopPlugin,
    toolbarPlugin: noopPlugin,
  };
});

import * as htmlSanitizeModule from './utils/htmlSanitize';
import {
  sanitizeHtmlDomTree,
  sanitizeMarkdownHtml,
} from './utils/htmlSanitize';
import { isSafeExternalLinkUrl } from './utils/urlUtils';
import { createMarkdownReadPlugins } from './components/markdown/markdownRendererPlugins';
import MarkdownReadRenderer from './components/markdown/MarkdownReadRenderer';
import NotesEditableMdxSurface from './pages/Notes/components/Editor/NotesEditableMdxSurface';
import NotesOutlineRail from './pages/Notes/components/Outline/NotesOutlineRail';
import MdxEditorWrapper from './pages/Notes/components/Editor/MdxEditorWrapper';
import { parseNotesOutline, scrollToOutlineHeading } from './pages/Notes/utils/outline';
import { useFileSystem } from './pages/Notes/hooks/useFileSystem';
import { useJournalLibrary } from './pages/JournalLibrary/hooks/useJournalLibrary';
import type { JournalLibraryAPI, NotesAPI } from './global';

const flushMicrotasks = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (window as { notesAPI?: NotesAPI }).notesAPI;
  delete (window as { journalLibraryAPI?: JournalLibraryAPI }).journalLibraryAPI;
  localStorage.clear();
});

describe('Wave 2 Batch 2B — Frontend Notes & JournalLibrary', () => {
  describe('AUD-080: 大纲 YAML frontmatter 判定、镜像宽度与滚动边距', () => {
    it('treats leading --- ... --- with # Title as headings rather than YAML frontmatter, while skipping valid YAML frontmatter', () => {
      const hrWithHeading = ['---', '# Title', '---', '## Subtitle'].join('\n');
      const outline1 = parseNotesOutline(hrWithHeading);
      expect(outline1.map((h) => h.text)).toEqual(['Title', 'Subtitle']);

      // Indented ATX heading (1-3 leading spaces) inside --- ... --- must also parse as heading, not YAML frontmatter
      const hrWithIndentedHeading = ['---', ' # Title', '---', '## Subtitle'].join('\n');
      const outlineIndented = parseNotesOutline(hrWithIndentedHeading);
      expect(outlineIndented.map((h) => h.text)).toEqual(['Title', 'Subtitle']);

      const yamlFrontmatter = ['---', 'title: Test', 'tags: [a, b]', '---', '# Body'].join('\n');
      const outline2 = parseNotesOutline(yamlFrontmatter);
      expect(outline2.map((h) => h.text)).toEqual(['Body']);
    });

    it('measures textarea line top using content-box without border drift, preserves paddingTop, and avoids giant TextNodes for >100KB prefixes', () => {
      const container = document.createElement('div');
      const textarea = document.createElement('textarea');
      textarea.className = 'notes-editor-source';
      const prefix = `${'a'.repeat(110_000)}\n`;
      textarea.value = `${prefix}# Deep Heading\n`;

      Object.defineProperty(textarea, 'clientWidth', { value: 400, configurable: true });
      Object.defineProperty(textarea, 'clientHeight', { value: 200, configurable: true });
      Object.defineProperty(textarea, 'scrollHeight', { value: 1200, configurable: true });
      textarea.setSelectionRange = vi.fn();
      textarea.focus = vi.fn();
      container.appendChild(textarea);
      document.body.appendChild(container);

      vi.spyOn(window, 'getComputedStyle').mockImplementation((el) => {
        if (el === textarea) {
          return {
            boxSizing: 'border-box',
            width: '404px',
            paddingTop: '24px',
            paddingBottom: '24px',
            paddingLeft: '16px',
            paddingRight: '16px',
            borderTopWidth: '2px',
            borderRightWidth: '2px',
            borderBottomWidth: '2px',
            borderLeftWidth: '2px',
            fontFamily: 'monospace',
            fontSize: '14px',
            lineHeight: '24px',
            letterSpacing: '0px',
            tabSize: '2',
            fontWeight: '400',
            fontStyle: 'normal',
          } as unknown as CSSStyleDeclaration;
        }
        return {} as CSSStyleDeclaration;
      });

      const appendedMirrors: HTMLElement[] = [];
      const origAppendChild = document.body.appendChild.bind(document.body);
      vi.spyOn(document.body, 'appendChild').mockImplementation(<T extends Node>(node: T): T => {
        if (node instanceof HTMLElement && node.tagName === 'DIV') {
          appendedMirrors.push(node);
        }
        return origAppendChild(node);
      });

      // Normal prefix (<100KB) -> verify mirror boxSizing/padding/border
      textarea.value = 'Line 0\nLine 1\n# Short Heading\n';
      scrollToOutlineHeading(container, { level: 1, text: 'Short Heading', occurrenceIndex: 0 });
      expect(appendedMirrors).toHaveLength(1);
      const mirror = appendedMirrors[0]!;
      expect(mirror.style.boxSizing).toBe('content-box');
      expect(mirror.style.width).toBe('368px');
      expect(parseFloat(mirror.style.paddingLeft || '0')).toBe(0);
      expect(parseFloat(mirror.style.paddingRight || '0')).toBe(0);
      expect(parseFloat(mirror.style.borderLeftWidth || '0')).toBe(0);
      expect(mirror.style.paddingTop).toBe('24px');

      // Large prefix (>100KB) -> must NOT insert a >100KB single TextNode into DOM
      appendedMirrors.length = 0;
      textarea.value = `${prefix}# Deep Heading\n`;
      scrollToOutlineHeading(container, { level: 1, text: 'Deep Heading', occurrenceIndex: 0 });
      for (const m of appendedMirrors) {
        expect(m.textContent?.length ?? 0).toBeLessThan(100_000);
      }

      container.remove();
    });

    it('sets scroll-margin-block-start: 16px on headings in notes editor prose and markdown read prose stylesheets', () => {
      const notesCss = nodeFs.readFileSync('src/pages/Notes/notes-prototype.css', 'utf8');
      const readCss = nodeFs.readFileSync('src/components/markdown/MarkdownReadRenderer.css', 'utf8');

      expect(notesCss).toMatch(/\.notes-editor-content-body\s+h1[\s\S]*?scroll-margin-block-start:\s*16px/);
      expect(readCss).toMatch(/\.markdown-read-prose\s+h1[\s\S]*?scroll-margin-block-start:\s*16px/);
    });
  });

  describe('AUD-114: HTML/Markdown 清洗与链接校验加固', () => {
    it('does not let a backtick inside an HTML attribute shield script/event injection', () => {
      const payload = '<a title="`" onclick="alert(1)">x</a> `<script>alert(1)</script>';
      const sanitized = sanitizeMarkdownHtml(payload);
      expect(sanitized.toLowerCase()).not.toContain('onclick');
      expect(sanitized.toLowerCase()).not.toContain('<script');
    });

    it('strips user-supplied UI classes & data-tool-cell, enforces DOM tag/attr rules inside preserved UI containers, and does not exempt .mdxeditor-toolbar inside editable root', () => {
      const userSpoof = sanitizeMarkdownHtml(
        '<div class="imagePlaceholder cm-editor mdxeditor-toolbar editImageToolbar custom" data-tool-cell="1">safe</div>',
      );
      expect(userSpoof).not.toContain('imagePlaceholder');
      expect(userSpoof).not.toContain('cm-editor');
      expect(userSpoof).not.toContain('mdxeditor-toolbar');
      expect(userSpoof).not.toContain('editImageToolbar');
      expect(userSpoof).not.toContain('data-tool-cell');

      const host = document.createElement('div');
      host.innerHTML = [
        '<div class="imagePlaceholder" data-tool-cell="1">',
        '<style>body{display:none}</style>',
        '<form action="https://evil.test"><input type="text" autofocus><meta http-equiv="refresh"><link rel="stylesheet"><base href="https://evil.test"></form>',
        '<a href="javascript:alert(1)" formaction="javascript:alert(1)">bad</a>',
        '</div>',
        '<div class="mdxeditor-root-contenteditable">',
        '<div class="mdxeditor-toolbar"><style>p{color:red}</style><a href="javascript:alert(2)">bad2</a></div>',
        '</div>',
      ].join('');

      sanitizeHtmlDomTree(host);

      expect(host.querySelector('style')).toBeNull();
      expect(host.querySelector('form')).toBeNull();
      expect(host.querySelector('input')).toBeNull();
      expect(host.querySelector('meta')).toBeNull();
      expect(host.querySelector('link')).toBeNull();
      expect(host.querySelector('base')).toBeNull();
      expect(host.querySelector('[autofocus]')).toBeNull();
      expect(host.querySelector('[formaction]')).toBeNull();
      for (const anchor of Array.from(host.querySelectorAll('a'))) {
        expect(anchor.getAttribute('href') ?? '').not.toMatch(/javascript:/i);
      }
    });

    it('escapes <, >, and single quotes in rebuilt attribute values such as style', () => {
      const sanitized = sanitizeMarkdownHtml('<div style="font-family: &lt;img src=x onerror=1&gt;">hi</div>');
      const styleMatch = sanitized.match(/style="([^"]*)"/i);
      expect(styleMatch).not.toBeNull();
      const attrRaw = styleMatch![1]!;
      expect(attrRaw).not.toContain('<');
      expect(attrRaw).not.toContain('>');
      expect(attrRaw).not.toContain("'");
    });

    it('passes validateUrl: isSafeExternalLinkUrl to linkPlugin in createMarkdownReadPlugins', () => {
      mdxSpies.linkPluginSpy.mockClear();
      createMarkdownReadPlugins();
      expect(mdxSpies.linkPluginSpy).toHaveBeenCalledTimes(1);
      const arg = mdxSpies.linkPluginSpy.mock.calls[0]?.[0] as { validateUrl?: unknown } | undefined;
      expect(arg?.validateUrl).toBe(isSafeExternalLinkUrl);
      expect(isSafeExternalLinkUrl('javascript:alert(1)')).toBe(false);
      expect(isSafeExternalLinkUrl('https://example.com')).toBe(true);
    });
  });

  describe('AUD-132: 大文档编辑与只读渲染增量优化', () => {
    it('skips redundant sanitizeMarkdownHtml on internal typing echoes and debounces large-doc outline & stats', () => {
      const sanitizeSpy = vi.spyOn(htmlSanitizeModule, 'sanitizeMarkdownHtml');
      const editorRef = React.createRef<never>();
      const onChange = vi.fn();

      const { rerender } = render(
        <NotesEditableMdxSurface
          markdown="# Initial"
          fileName="test.md"
          displayMode="narrow"
          isDarkMode={false}
          editorRef={editorRef}
          onPasteCapture={vi.fn()}
          onChange={onChange}
        />,
      );
      const initialCalls = sanitizeSpy.mock.calls.length;

      // Internal typing echo from MDXEditor -> parent feeds back the exact same string
      act(() => {
        mdxSpies.triggerOnChange?.('# Updated via typing');
      });
      expect(onChange).toHaveBeenCalledWith('# Updated via typing');

      rerender(
        <NotesEditableMdxSurface
          markdown="# Updated via typing"
          fileName="test.md"
          displayMode="narrow"
          isDarkMode={false}
          editorRef={editorRef}
          onPasteCapture={vi.fn()}
          onChange={onChange}
        />,
      );
      expect(sanitizeSpy.mock.calls.length).toBe(initialCalls);

      // Large document (>16KB) debounces outline & char count by ~200ms after initial mount
      vi.useFakeTimers();
      const bigBody = 'x '.repeat(9000);
      const largeDoc1 = `# Heading One\n\n${bigBody}`;
      const largeDoc2 = `# Heading One\n\n## Heading Two\n\n${bigBody}`;

      const { rerender: rerenderOutline, unmount: unmountOutline } = render(
        <NotesOutlineRail
          markdown={largeDoc1}
          onSelectHeading={vi.fn()}
          documentKey="large.md"
        />,
      );
      expect(screen.getByText('Heading One')).toBeInTheDocument();

      rerenderOutline(
        <NotesOutlineRail
          markdown={largeDoc2}
          onSelectHeading={vi.fn()}
          documentKey="large.md"
        />,
      );
      // Before debounce expires, Heading Two is not yet recomputed
      expect(screen.queryByText('Heading Two')).not.toBeInTheDocument();

      act(() => {
        vi.advanceTimersByTime(250);
      });
      expect(screen.getByText('Heading Two')).toBeInTheDocument();
      unmountOutline();

      // MdxEditorWrapper char count also debounces for >16KB documents
      const { rerender: rerenderWrapper } = render(
        <MdxEditorWrapper
          markdown={largeDoc1}
          fileName="large.md"
          sessionKey="large.md"
          onChange={vi.fn()}
        />,
      );
      const initialCharText = screen.getByText(/字符:/).textContent;
      rerenderWrapper(
        <MdxEditorWrapper
          markdown={`${largeDoc1} EXTRA_CHARS_12345`}
          fileName="large.md"
          sessionKey="large.md"
          onChange={vi.fn()}
        />,
      );
      expect(screen.getByText(/字符:/).textContent).toBe(initialCharText);
      act(() => {
        vi.advanceTimersByTime(250);
      });
      expect(screen.getByText(/字符:/).textContent).not.toBe(initialCharText);
    });

    it('avoids full-tree querySelectorAll on unrelated attribute mutations while sanitizing added dangerous nodes immediately', async () => {
      const sanitizeDomSpy = vi.spyOn(htmlSanitizeModule, 'sanitizeHtmlDomTree');
      const { container } = render(<MarkdownReadRenderer markdown="Hello world" />);
      const rootEl = container.querySelector('.markdown-read-prose') as HTMLElement;
      expect(rootEl).not.toBeNull();

      const callsAfterMount = sanitizeDomSpy.mock.calls.length;
      const contentEl = container.querySelector('.mdxeditor-root-contenteditable') as HTMLElement;
      expect(contentEl).not.toBeNull();

      // Unrelated attribute flip should NOT trigger full-tree sanitizeHtmlDomTree
      await act(async () => {
        contentEl.setAttribute('data-selection', 'range-1');
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(sanitizeDomSpy.mock.calls.length).toBe(callsAfterMount);

      // Adding dangerous <img src="javascript:alert(1)"> must be sanitized immediately
      await act(async () => {
        const img = document.createElement('img');
        img.setAttribute('src', 'javascript:alert(1)');
        contentEl.appendChild(img);
        await new Promise((r) => setTimeout(r, 30));
      });

      const insertedImg = contentEl.querySelector('img');
      expect(insertedImg?.getAttribute('src') ?? '').not.toMatch(/javascript:/i);
    });
  });

  describe('AUD-163: Notes 与 JournalLibrary 切换文件读盘期间草稿防丢', () => {
    it('useFileSystem flushes draft edits made on A while readFile(B) is pending instead of dropping them', async () => {
      let resolveReadB!: (val: { success: boolean; content?: string; sha256?: string; mtimeMs?: number }) => void;
      const readBPromise = new Promise<{ success: boolean; content?: string; sha256?: string; mtimeMs?: number }>(
        (resolve) => {
          resolveReadB = resolve;
        },
      );

      const writes: Array<{ path: string; content: string }> = [];
      const mockNotesApi: NotesAPI = {
        readDir: vi.fn(async () => ({
          success: true,
          rootPath: 'C:/Notes',
          data: [
            { key: 'C:/Notes/a.md', title: 'a.md', isLeaf: true, type: 'file' as const },
            { key: 'C:/Notes/b.md', title: 'b.md', isLeaf: true, type: 'file' as const },
          ],
        })),
        readFile: vi.fn(async (filePath: string) => {
          if (filePath.endsWith('a.md')) {
            return { success: true, content: 'Initial A', sha256: 'sha-a', mtimeMs: 100 };
          }
          return readBPromise;
        }),
        writeFile: vi.fn(async (filePath: string, content: string) => {
          writes.push({ path: filePath, content });
          return { success: true, sha256: `sha-${writes.length}`, mtimeMs: 200 };
        }),
        create: vi.fn(async () => ({ success: true })),
        rename: vi.fn(async () => ({ success: true })),
        delete: vi.fn(async () => ({ success: true })),
        undoDelete: vi.fn(async () => ({ success: true })),
        deleteFolderKeepNotes: vi.fn(async () => ({ success: true, movedCount: 0 })),
        duplicate: vi.fn(async () => ({ success: true })),
        exportMarkdown: vi.fn(async () => ({ success: true, canceled: true })),
        importFolder: vi.fn(async () => ({ success: true, importedCount: 0, skippedCount: 0, importedPaths: [] })),
        move: vi.fn(async () => ({ success: true })),
        reveal: vi.fn(async () => ({ success: true })),
        openPath: vi.fn(async () => ({ success: true })),
        importMarkdown: vi.fn(async () => ({ success: true })),
        getRoot: vi.fn(async () => 'C:/Notes'),
        setRoot: vi.fn(async () => ({ success: true, rootPath: 'C:/Notes' })),
        exportPDF: vi.fn(async () => ({ success: true })),
        search: vi.fn(async () => ({ success: true, results: [] })),
        readMeta: vi.fn(async () => ({ success: true, meta: { version: 1 as const, docs: {} } })),
        writeMeta: vi.fn(async () => ({ success: true })),
      };
      (window as { notesAPI?: NotesAPI }).notesAPI = mockNotesApi;

      const { result } = renderHook(() => useFileSystem());
      await flushMicrotasks();

      await act(async () => {
        await result.current.openFile('C:/Notes/a.md');
      });
      expect(result.current.activeFile).toBe('C:/Notes/a.md');

      // Start opening B, leaving readFile(B) pending
      let openBPromise!: Promise<boolean>;
      act(() => {
        openBPromise = result.current.openFile('C:/Notes/b.md');
      });

      // Edit A while B is still loading
      act(() => {
        result.current.updateDraft('C:/Notes/a.md', 'new edit on A during readB');
      });

      // Resolve readFile(B)
      await act(async () => {
        resolveReadB({ success: true, content: 'Content B', sha256: 'sha-b', mtimeMs: 101 });
        await openBPromise;
      });

      expect(writes.some((w) => w.path === 'C:/Notes/a.md' && w.content === 'new edit on A during readB')).toBe(true);
      expect(result.current.activeFile).toBe('C:/Notes/b.md');
      expect(result.current.draftContent).toBe('Content B');
    });

    it('useJournalLibrary flushes draft edits made on A while readFile(B) is pending instead of dropping them', async () => {
      let resolveReadB!: (val: { success: boolean; content?: string }) => void;
      const readBPromise = new Promise<{ success: boolean; content?: string }>((resolve) => {
        resolveReadB = resolve;
      });

      const writes: Array<{ path: string; content: string }> = [];
      const mockJournalApi: JournalLibraryAPI = {
        readDir: vi.fn(async () => ({
          success: true,
          rootPath: 'C:/Journals',
          todayDate: '2026-05-10',
          data: [
            {
              key: '2026',
              title: '2026',
              isLeaf: false,
              type: 'directory' as const,
              children: [
                {
                  key: '2026/2026-05',
                  title: '2026-05',
                  isLeaf: false,
                  type: 'directory' as const,
                  children: [
                    { key: 'C:/Journals/2026/2026-05/2026-05-09.md', title: '2026-05-09.md', isLeaf: true, type: 'file' as const },
                    { key: 'C:/Journals/2026/2026-05/2026-05-10.md', title: '2026-05-10.md', isLeaf: true, type: 'file' as const },
                  ],
                },
              ],
            },
          ],
        })),
        readFile: vi.fn(async (filePath: string) => {
          if (filePath.endsWith('2026-05-09.md')) {
            return { success: true, content: 'Journal A' };
          }
          return readBPromise;
        }),
        writeFile: vi.fn(async (filePath: string, content: string) => {
          writes.push({ path: filePath, content });
          return { success: true };
        }),
        upsertEntry: vi.fn(async () => ({ success: true })),
        getMeta: vi.fn(async () => ({ success: true, meta: {} })),
        updateMeta: vi.fn(async () => ({ success: true })),
        search: vi.fn(async () => ({ success: true, results: [] })),
        getRoot: vi.fn(async () => 'C:/Journals'),
        openRoot: vi.fn(async () => ({ success: true })),
        openPath: vi.fn(async () => ({ success: true })),
        reveal: vi.fn(async () => ({ success: true })),
      };
      (window as { journalLibraryAPI?: JournalLibraryAPI }).journalLibraryAPI = mockJournalApi;

      const { result } = renderHook(() => useJournalLibrary());
      await flushMicrotasks();

      await act(async () => {
        await result.current.openFile('C:/Journals/2026/2026-05/2026-05-09.md');
      });
      expect(result.current.activeFile).toBe('C:/Journals/2026/2026-05/2026-05-09.md');

      let openBPromise!: Promise<boolean>;
      act(() => {
        openBPromise = result.current.openFile('C:/Journals/2026/2026-05/2026-05-10.md');
      });

      act(() => {
        result.current.updateDraft('C:/Journals/2026/2026-05/2026-05-09.md', 'journal edit during readB');
      });

      await act(async () => {
        resolveReadB({ success: true, content: 'Journal B' });
        await openBPromise;
      });

      expect(
        writes.some(
          (w) => w.path === 'C:/Journals/2026/2026-05/2026-05-09.md' && w.content === 'journal edit during readB',
        ),
      ).toBe(true);
      expect(result.current.activeFile).toBe('C:/Journals/2026/2026-05/2026-05-10.md');
      expect(result.current.draftContent).toBe('Journal B');
    });
  });

  describe('AUD-190: 降级纯文本编辑保留原始输入并保持 parseError 横幅', () => {
    it('preserves raw markdown verbatim in fallback textarea when typing <script or unfinished HTML without stripping', () => {
      const editorRef = React.createRef<never>();
      const Harness: React.FC = () => {
        const [md, setMd] = React.useState('__TRIGGER_MDX_ERROR__ initial');
        return (
          <NotesEditableMdxSurface
            markdown={md}
            fileName="fallback.md"
            displayMode="narrow"
            isDarkMode={false}
            editorRef={editorRef}
            onPasteCapture={vi.fn()}
            onChange={setMd}
          />
        );
      };

      render(<Harness />);
      const textarea = screen.getByLabelText('兼容纯文本编辑') as HTMLTextAreaElement;
      expect(textarea.value).toBe('__TRIGGER_MDX_ERROR__ initial');

      fireEvent.change(textarea, {
        target: { value: '__TRIGGER_MDX_ERROR__ <script mid-line <input' },
      });

      expect(textarea.value).toBe('__TRIGGER_MDX_ERROR__ <script mid-line <input');
      // Error banner stays mounted until user retries or switches mode
      expect(screen.getByText(/已自动切换为纯文本兼容编辑/)).toBeInTheDocument();
    });
  });
});

import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { message } from 'antd';
import { CLEAR_HISTORY_COMMAND } from 'lexical';
import { parseNotesOutline } from '../utils/outline';
import { isDescendantPath, isExactSamePath } from '../utils/path';
import { countMarkdownVisibleChars, stripMarkdownToPlainText } from '../../../utils/markdownPlainText';

const mdxState = vi.hoisted(() => ({
  setMarkdown: vi.fn(),
  insertMarkdown: vi.fn(),
  focus: vi.fn(),
  dispatchCommand: vi.fn(),
  mountCount: 0,
  linkDialogParams: undefined as undefined | { onClickLinkCallback?: (url: string) => void },
  toolbarContents: undefined as undefined | (() => React.ReactNode),
  lastProps: null as null | {
    markdown?: string;
    onChange?: (markdown: string, initialMarkdownNormalize?: boolean) => void;
    onError?: (payload: { error: string; source: string }) => void;
  },
}));

vi.mock('../components/Editor/NotesUndoRedoContext', async () => {
  const ReactMod = await import('react');
  return {
    NotesHistoryStateProvider: ({
      children,
      activeEditorRef,
    }: {
      children: React.ReactNode;
      activeEditorRef?: React.MutableRefObject<{ dispatchCommand?: typeof mdxState.dispatchCommand } | null>;
    }) => {
      ReactMod.useLayoutEffect(() => {
        if (activeEditorRef) {
          activeEditorRef.current = { dispatchCommand: mdxState.dispatchCommand };
        }
      }, [activeEditorRef]);
      return ReactMod.createElement(ReactMod.Fragment, null, children);
    },
  };
});

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');
  const noopPlugin = () => ({});
  const Stub = () => null;
  const MDXEditor = ReactMod.forwardRef((props: {
    markdown: string;
    onChange?: (markdown: string, initialMarkdownNormalize?: boolean) => void;
    onError?: (payload: { error: string; source: string }) => void;
  }, ref) => {
    mdxState.lastProps = props;
    ReactMod.useEffect(() => {
      mdxState.mountCount += 1;
    }, []);
    ReactMod.useImperativeHandle(ref, () => ({
      setMarkdown: mdxState.setMarkdown,
      insertMarkdown: mdxState.insertMarkdown,
      focus: mdxState.focus,
      getMarkdown: () => props.markdown,
    }));
    const toolbarNode = mdxState.toolbarContents ? mdxState.toolbarContents() : null;
    return ReactMod.createElement(
      'div',
      { 'data-testid': 'mock-mdx-surface', className: 'mdxeditor-root-contenteditable' },
      toolbarNode,
    );
  });
  return {
    MDXEditor,
    AdmonitionDirectiveDescriptor: {},
    BoldItalicUnderlineToggles: Stub,
    ChangeCodeMirrorLanguage: Stub,
    codeBlockPlugin: noopPlugin,
    codeMirrorPlugin: noopPlugin,
    CodeToggle: Stub,
    ConditionalContents: Stub,
    CreateLink: Stub,
    directivesPlugin: noopPlugin,
    frontmatterPlugin: noopPlugin,
    headingsPlugin: noopPlugin,
    imagePlugin: noopPlugin,
    InsertAdmonition: Stub,
    InsertCodeBlock: Stub,
    InsertImage: Stub,
    InsertTable: Stub,
    InsertThematicBreak: Stub,
    linkDialogPlugin: (params?: { onClickLinkCallback?: (url: string) => void }) => {
      mdxState.linkDialogParams = params;
      return {};
    },
    linkPlugin: noopPlugin,
    listsPlugin: noopPlugin,
    ListsToggle: Stub,
    markdownShortcutPlugin: noopPlugin,
    quotePlugin: noopPlugin,
    tablePlugin: noopPlugin,
    thematicBreakPlugin: noopPlugin,
    toolbarPlugin: (params?: { toolbarContents?: () => React.ReactNode }) => {
      mdxState.toolbarContents = params?.toolbarContents;
      return {};
    },
  };
});

import NotesEditableMdxSurface from '../components/Editor/NotesEditableMdxSurface';
import MdxEditorWrapper from '../components/Editor/MdxEditorWrapper';
import { ThemeContext } from '../../../context/ThemeContext';

describe('Round 4 Slice E — Notes Editor, Outline & Path Hardening', () => {
  it('N-10: isExactSamePath preserves case for Windows renames and isDescendantPath handles drive roots', () => {
    expect(isExactSamePath('C:\\notes\\note.md', 'C:\\notes\\Note.md')).toBe(false);
    expect(isExactSamePath('C:\\notes\\note.md', 'C:\\notes\\note.md')).toBe(true);
    expect(isDescendantPath('D:\\note.md', 'D:\\')).toBe(true);
    expect(isDescendantPath('/note.md', '/')).toBe(true);
  });

  it('N-15: parseNotesOutline preserves underscores, C#, inline code, and 4-backtick fences', () => {
    const markdown = [
      '## fetch_user_profile',
      '## C#',
      '## `a_b`',
      '````md',
      '```js',
      '# not a heading',
      '```',
      '````',
      '## Closing ##',
    ].join('\n');
    const items = parseNotesOutline(markdown);
    expect(items.map((item) => item.text)).toEqual([
      'fetch_user_profile',
      'C#',
      'a_b',
      'Closing',
    ]);
  });

  it('N-04/N-07: skips setMarkdown while hidden, ignores initialMarkdownNormalize, and shows Source Mode switch on parse error', () => {
    mdxState.setMarkdown.mockClear();
    const onChange = vi.fn();
    const onSwitchToSourceMode = vi.fn();
    const ref = React.createRef<never>();

    const { rerender } = render(
      <NotesEditableMdxSurface
        markdown="初始"
        fileName="C:\\notes\\a.md"
        hidden
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={onChange}
        onSwitchToSourceMode={onSwitchToSourceMode}
      />,
    );

    rerender(
      <NotesEditableMdxSurface
        markdown="<div"
        fileName="C:\\notes\\a.md"
        hidden
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={onChange}
        onSwitchToSourceMode={onSwitchToSourceMode}
      />,
    );
    expect(mdxState.setMarkdown).not.toHaveBeenCalled();

    mdxState.lastProps?.onChange?.('规范化后文本', true);
    expect(onChange).not.toHaveBeenCalled();

    rerender(
      <NotesEditableMdxSurface
        markdown="正常文本"
        fileName="C:\\notes\\a.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={onChange}
        onSwitchToSourceMode={onSwitchToSourceMode}
      />,
    );
    expect(mdxState.setMarkdown).toHaveBeenCalledWith('正常文本');

    mdxState.lastProps?.onError?.({ error: 'Unexpected EOF', source: '<div' });
    // React state update from direct mock callback triggers alert button.
    rerender(
      <NotesEditableMdxSurface
        markdown="正常文本"
        fileName="C:\\notes\\a.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={onChange}
        onSwitchToSourceMode={onSwitchToSourceMode}
      />,
    );
    const switchBtn = screen.getByRole('button', { name: '切换至源码模式' });
    fireEvent.click(switchBtn);
    expect(onSwitchToSourceMode).toHaveBeenCalledTimes(1);
  });

  it('N-08: does not intercept plain-text markdown paste inside CodeMirror code blocks', () => {
    mdxState.insertMarkdown.mockClear();
    const { container } = render(
      <ThemeContext.Provider value={{
        currentTheme: 'light',
        isDarkMode: false,
        colorModePref: 'light',
        tempColorOverride: null,
        setColorModePref: vi.fn(),
        toggleTempColorMode: vi.fn(),
        setTheme: vi.fn(),
      } as never}>
        <MdxEditorWrapper
          markdown="x"
          fileName="C:\\notes\\code.md"
          onChange={vi.fn()}
          isSaving={false}
        />
      </ThemeContext.Provider>,
    );
    const surface = container.querySelector('.notes-editor-surface-inner') as HTMLElement;
    const cmContent = document.createElement('div');
    cmContent.className = 'cm-content';
    surface.appendChild(cmContent);

    const notPrevented = fireEvent.paste(cmContent, {
      clipboardData: {
        getData: (type: string) => (type === 'text/plain' ? '# python comment\n- flag' : ''),
      },
    });
    expect(notPrevented).toBe(true);
    expect(mdxState.insertMarkdown).not.toHaveBeenCalled();
  });

  it('NOTES-6: keeps parse error banner on whitespace-only source edit and remounts MDXEditor cleanly on real recovery', () => {
    mdxState.setMarkdown.mockClear();
    mdxState.mountCount = 0;
    const onChange = vi.fn();
    const ref = React.createRef<never>();

    const { rerender } = render(
      <NotesEditableMdxSurface
        markdown="Hello <foo>"
        fileName="C:\\notes\\broken.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={onChange}
        onSwitchToSourceMode={vi.fn()}
      />,
    );
    expect(mdxState.mountCount).toBe(1);

    // 1) Syntax error fires -> alert banner is visible
    act(() => {
      mdxState.lastProps?.onError?.({ error: 'Unexpected token <foo>', source: 'Hello <foo>' });
    });
    expect(screen.getByRole('alert')).toHaveTextContent('Unexpected token <foo>');

    // 2) Switch to Source mode, add only trailing whitespace/newline, then return to WYSIWYG
    rerender(
      <NotesEditableMdxSurface
        markdown={'Hello <foo>   \n'}
        fileName="C:\\notes\\broken.md"
        hidden
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={onChange}
        onSwitchToSourceMode={vi.fn()}
      />,
    );
    rerender(
      <NotesEditableMdxSurface
        markdown={'Hello <foo>   \n'}
        fileName="C:\\notes\\broken.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={onChange}
        onSwitchToSourceMode={vi.fn()}
      />,
    );

    // Banner must NOT disappear on whitespace-only edit (matching @mdxeditor/editor trim() filter)
    expect(screen.getByRole('alert')).toHaveTextContent('Unexpected token <foo>');
    expect(mdxState.setMarkdown).not.toHaveBeenCalled();
    expect(mdxState.mountCount).toBe(1);

    // 3) Switch back to Source mode, actually fix the syntax, and return to WYSIWYG
    rerender(
      <NotesEditableMdxSurface
        markdown="Hello fixed"
        fileName="C:\\notes\\broken.md"
        hidden
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={onChange}
        onSwitchToSourceMode={vi.fn()}
      />,
    );
    rerender(
      <NotesEditableMdxSurface
        markdown="Hello fixed"
        fileName="C:\\notes\\broken.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={onChange}
        onSwitchToSourceMode={vi.fn()}
      />,
    );

    // Banner clears and MDXEditor cleanly remounts to guarantee internal error state is reset
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(mdxState.mountCount).toBe(2);
    expect(mdxState.lastProps?.markdown).toBe('Hello fixed');

    // Subsequent WYSIWYG edits propagate normally
    act(() => {
      mdxState.lastProps?.onChange?.('Hello fixed edited', false);
    });
    expect(onChange).toHaveBeenCalledWith('Hello fixed edited');
  });

  it('NT-1: broken-markdown paste never overwrites/autosaves the note and remounts MDXEditor cleanly in both callback orders', () => {
    const warnSpy = vi.spyOn(message, 'warning').mockImplementation(() => undefined as never);
    try {
      const originalNote = '# 原有完整笔记\n\n这里是很重要的历史正文内容。';
      const brokenSnippet = '# TODO\n- Check Array<string> return type';
      const onChange = vi.fn();
      mdxState.mountCount = 0;
      mdxState.insertMarkdown.mockReset();

      // Order A: onError fires before onChange(snippet, false) synchronously inside insertMarkdown
      mdxState.insertMarkdown.mockImplementation((snippet: string) => {
        mdxState.lastProps?.onError?.({ error: 'Unexpected token <string>', source: snippet });
        mdxState.lastProps?.onChange?.(snippet, false);
      });

      const { container } = render(
        <ThemeContext.Provider value={{
          currentTheme: 'light',
          isDarkMode: false,
          colorModePref: 'light',
          tempColorOverride: null,
          setColorModePref: vi.fn(),
          toggleTempColorMode: vi.fn(),
          setTheme: vi.fn(),
        } as never}>
          <MdxEditorWrapper
            markdown={originalNote}
            fileName="C:\\notes\\important.md"
            onChange={onChange}
            isSaving={false}
          />
        </ThemeContext.Provider>,
      );
      expect(mdxState.mountCount).toBe(1);

      const editable = container.querySelector('.mdxeditor-root-contenteditable') as HTMLElement;
      fireEvent.paste(editable, {
        clipboardData: {
          getData: (type: string) => (type === 'text/plain' ? brokenSnippet : ''),
        },
      });

      // Original document must NOT be overwritten with only the pasted snippet,
      // and per MD-11 paste failure MUST NOT destroy/remount the whole editor instance.
      expect(onChange).not.toHaveBeenCalled();
      expect(mdxState.mountCount).toBe(1);
      expect(mdxState.lastProps?.markdown).toBe(originalNote);
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('源码模式'));

      // Subsequent WYSIWYG edits after clean fallback still save normally
      act(() => {
        mdxState.lastProps?.onChange?.(`${originalNote}\n新增一行`, false);
      });
      expect(onChange).toHaveBeenCalledWith(`${originalNote}\n新增一行`);

      // Order B: onChange(snippet, false) fires BEFORE onError synchronously inside insertMarkdown
      onChange.mockClear();
      warnSpy.mockClear();
      mdxState.insertMarkdown.mockImplementation((snippet: string) => {
        mdxState.lastProps?.onChange?.(snippet, false);
        mdxState.lastProps?.onError?.({ error: 'Unexpected token <张三>', source: snippet });
      });

      const brokenSnippet2 = '- 联系人：<张三>';
      const editableAfterRemount = container.querySelector('.mdxeditor-root-contenteditable') as HTMLElement;
      fireEvent.paste(editableAfterRemount, {
        clipboardData: {
          getData: (type: string) => (type === 'text/plain' ? brokenSnippet2 : ''),
        },
      });

      expect(onChange).not.toHaveBeenCalled();
      expect(mdxState.mountCount).toBe(1);
      expect(warnSpy).toHaveBeenCalledTimes(1);

      // Outside paste: paired onChange echoing error payload source must neither clear alert nor propagate
      act(() => {
        mdxState.lastProps?.onError?.({ error: 'Parse error', source: '<broken>' });
        mdxState.lastProps?.onChange?.('<broken>', false);
      });
      expect(screen.getByRole('alert')).toHaveTextContent('Parse error');
      expect(onChange).not.toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
      mdxState.insertMarkdown.mockReset();
    }
  });

  it('NT-2: linkDialogPlugin onClickLinkCallback opens only http/https/mailto and blocks hash, javascript:, and file: links', () => {
    const openSpy = vi.spyOn(window, 'open').mockImplementation(() => null);
    try {
      mdxState.linkDialogParams = undefined;
      const ref = React.createRef<never>();
      render(
        <NotesEditableMdxSurface
          markdown="正文"
          fileName="C:\\notes\\links.md"
          hidden={false}
          displayMode="narrow"
          isDarkMode={false}
          editorRef={ref}
          onPasteCapture={vi.fn()}
          onChange={vi.fn()}
        />,
      );

      const callback = (mdxState.linkDialogParams as { onClickLinkCallback?: (url: string) => void } | undefined)?.onClickLinkCallback;
      expect(typeof callback).toBe('function');

      callback?.('https://example.com/docs');
      expect(openSpy).toHaveBeenLastCalledWith('https://example.com/docs', '_blank', 'noopener,noreferrer');

      callback?.('mailto:test@example.com');
      expect(openSpy).toHaveBeenLastCalledWith('mailto:test@example.com', '_blank', 'noopener,noreferrer');
      expect(openSpy).toHaveBeenCalledTimes(2);

      // Hash anchors and unsafe protocols must never trigger window.open
      callback?.('#heading-1');
      callback?.('javascript:alert(1)');
      callback?.('file:///C:/app/dist/index.html');
      callback?.('data:text/html,<script>alert(1)</script>');
      expect(openSpy).toHaveBeenCalledTimes(2);

      // Capture-phase guard blocks unsafe links inside .mdxeditor-popup-container
      const popup = document.createElement('div');
      popup.className = 'mdxeditor-popup-container';
      const unsafeAnchor = document.createElement('a');
      unsafeAnchor.setAttribute('href', 'file:///C:/app/dist/index.html');
      popup.appendChild(unsafeAnchor);
      document.body.appendChild(popup);
      try {
        const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
        unsafeAnchor.dispatchEvent(clickEvent);
        expect(clickEvent.defaultPrevented).toBe(true);
      } finally {
        popup.remove();
      }
    } finally {
      openSpy.mockRestore();
    }
  });

  it('NT-8: parse error alert banner uses defined --lm-paper-danger tokens without undefined --lm-ds-danger-base', () => {
    const ref = React.createRef<never>();
    render(
      <NotesEditableMdxSurface
        markdown="Hello <bad>"
        fileName="C:\\notes\\danger-token.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={vi.fn()}
      />,
    );

    act(() => {
      mdxState.lastProps?.onError?.({ error: 'Unexpected token', source: 'Hello <bad>' });
    });

    const alertEl = screen.getByRole('alert');
    expect(alertEl.style.border).toContain('var(--lm-paper-danger)');
    expect(alertEl.style.background).toContain('var(--lm-paper-danger-soft)');
    expect(alertEl.getAttribute('style') ?? '').not.toContain('--lm-ds-danger-base');
  });

  it('NT-8b: frontmatter validation error alert uses defined --lm-paper-danger without undefined --lm-ds-danger-base', () => {
    const ref = React.createRef<never>();
    render(
      <NotesEditableMdxSurface
        markdown={'---\ntitle: 测试\n---\n正文内容'}
        fileName="C:\\notes\\frontmatter-danger.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '查看 / 编辑' }));
    const yamlEditor = screen.getByRole('textbox', { name: '文档属性头 YAML' });
    fireEvent.change(yamlEditor, { target: { value: 'title: 测试\n---\ninvalid' } });

    const alertEl = screen.getByRole('alert');
    expect(alertEl).toHaveTextContent('属性头内部不能包含单独的 --- 或 ... 分隔行');
    expect(alertEl.getAttribute('style') ?? '').toContain('var(--lm-paper-danger)');
    expect(alertEl.getAttribute('style') ?? '').not.toContain('--lm-ds-danger-base');
  });

  it('NT-10: clears Lexical undo history when unhiding after markdown changed while hidden in Preview/Source mode', () => {
    mdxState.setMarkdown.mockClear();
    mdxState.dispatchCommand.mockClear();
    const ref = React.createRef<never>();

    const { rerender } = render(
      <NotesEditableMdxSurface
        markdown="v1"
        fileName="C:\\notes\\undo.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={vi.fn()}
      />,
    );

    // Switch to Preview/Source (hidden=true) and receive external update v2
    rerender(
      <NotesEditableMdxSurface
        markdown="v2"
        fileName="C:\\notes\\undo.md"
        hidden
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={vi.fn()}
      />,
    );
    expect(mdxState.setMarkdown).not.toHaveBeenCalled();
    expect(mdxState.dispatchCommand).not.toHaveBeenCalled();

    // Return to WYSIWYG (hidden=false): setMarkdown + CLEAR_HISTORY_COMMAND must both run
    rerender(
      <NotesEditableMdxSurface
        markdown="v2"
        fileName="C:\\notes\\undo.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={vi.fn()}
      />,
    );
    expect(mdxState.setMarkdown).toHaveBeenCalledWith('v2');
    expect(mdxState.dispatchCommand).toHaveBeenCalledWith(CLEAR_HISTORY_COMMAND, undefined);

    // Toggling hidden without any markdown change preserves undo history
    mdxState.dispatchCommand.mockClear();
    rerender(
      <NotesEditableMdxSurface
        markdown="v2"
        fileName="C:\\notes\\undo.md"
        hidden
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={vi.fn()}
      />,
    );
    rerender(
      <NotesEditableMdxSurface
        markdown="v2"
        fileName="C:\\notes\\undo.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={vi.fn()}
      />,
    );
    expect(mdxState.dispatchCommand).not.toHaveBeenCalled();
  });

  it('T10-05: falls back to editable sanitized plain-text editor on parse error and keeps autosaving', () => {
    mdxState.mountCount = 0;
    const onChange = vi.fn();
    const ref = React.createRef<never>();

    render(
      <NotesEditableMdxSurface
        markdown={'<script>alert(1)</script>Hello <foo>'}
        fileName="C:\\notes\\fallback.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={onChange}
      />,
    );

    act(() => {
      mdxState.lastProps?.onError?.({ error: 'Unexpected EOF', source: 'Hello <foo>' });
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Unexpected EOF');
    const fallbackEditor = screen.getByRole('textbox', { name: '兼容纯文本编辑' }) as HTMLTextAreaElement;
    expect(fallbackEditor.value).toBe('<script>alert(1)</script>Hello <foo>');

    fireEvent.change(fallbackEditor, { target: { value: 'Hello <foo> fixed\n<script>bad()</script>' } });
    expect(onChange).toHaveBeenCalledWith('Hello <foo> fixed\n<script>bad()</script>');
    expect(mdxState.mountCount).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: '重试可视化编辑' }));
    expect(screen.queryByRole('textbox', { name: '兼容纯文本编辑' })).not.toBeInTheDocument();
    expect(mdxState.mountCount).toBe(2);
  });

  it('T10-08: preserves relative <img> tags within rootDir while stripping out-of-root traversal and XSS payloads in NotesEditableMdxSurface', () => {
    const ref = React.createRef<never>();
    render(
      <NotesEditableMdxSurface
        markdown={[
          '<img src="./images/inside.png" width="200" onerror="alert(1)" />',
          '<img src="../../outside.png" />',
          '<script>alert(1)</script>',
        ].join('\n')}
        fileName="C:\\notes\\sub\\doc.md"
        baseDir="C:\\notes\\sub"
        rootDir="C:\\notes"
        hidden={false}
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        onPasteCapture={vi.fn()}
        onChange={vi.fn()}
      />,
    );

    const passedMarkdown = mdxState.lastProps?.markdown ?? '';
    expect(passedMarkdown).toContain('./images/inside.png');
    expect(passedMarkdown).not.toContain('onerror');
    expect(passedMarkdown).not.toContain('outside.png');
    expect(passedMarkdown).not.toContain('<script>');
  });

  it('Round 3: keeps pasted --- blocks as body markdown, keeps empty frontmatter draft open with validation error, clears draft on remove, and collapses frontmatter panel on file switch', () => {
    mdxState.insertMarkdown.mockClear();
    const onChange = vi.fn();
    const ref = React.createRef<never>();
    const safeInsertRef: React.MutableRefObject<((md: string) => boolean) | null> = { current: null };

    const { rerender } = render(
      <NotesEditableMdxSurface
        markdown={'---\ntitle: 笔记A\n---\n正文A'}
        fileName="C:\\notes\\a.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        safeInsertMarkdownRef={safeInsertRef}
        onPasteCapture={vi.fn()}
        onChange={onChange}
      />,
    );

    // 1) Pasting markdown delimited by --- must NOT be split into an lm-frontmatter code block
    act(() => {
      safeInsertRef.current?.('---\ntitle: 粘贴片段\n---\n正文片段');
    });
    expect(mdxState.insertMarkdown).toHaveBeenCalledTimes(1);
    expect(String(mdxState.insertMarkdown.mock.calls[0]?.[0] ?? '')).not.toContain('lm-frontmatter');

    // 2) Expanding frontmatter and clearing YAML keeps the textarea open with a validation message
    fireEvent.click(screen.getByRole('button', { name: '查看 / 编辑' }));
    const yamlEditor = screen.getByRole('textbox', { name: '文档属性头 YAML' }) as HTMLTextAreaElement;
    fireEvent.change(yamlEditor, { target: { value: '   ' } });
    expect(screen.getByRole('alert')).toHaveTextContent('属性头不能为空，如需删除请点击「移除」');
    expect(screen.getByRole('textbox', { name: '文档属性头 YAML' })).toHaveValue('   ');
    expect(onChange).not.toHaveBeenCalled();

    // 3) Switching to another note collapses the frontmatter editor and clears draft/error
    rerender(
      <NotesEditableMdxSurface
        markdown={'---\ntitle: 笔记B\n---\n正文B'}
        fileName="C:\\notes\\b.md"
        hidden={false}
        displayMode="narrow"
        isDarkMode={false}
        editorRef={ref}
        safeInsertMarkdownRef={safeInsertRef}
        onPasteCapture={vi.fn()}
        onChange={onChange}
      />,
    );
    expect(screen.queryByRole('textbox', { name: '文档属性头 YAML' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    // 4) Clicking 移除 after an invalid edit clears draft/error and emits body only
    fireEvent.click(screen.getByRole('button', { name: '查看 / 编辑' }));
    fireEvent.change(screen.getByRole('textbox', { name: '文档属性头 YAML' }), {
      target: { value: 'title: 笔记B\n---\nbad' },
    });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '移除' }));
    expect(onChange).toHaveBeenCalledWith('正文B');
    expect(screen.queryByRole('textbox', { name: '文档属性头 YAML' })).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('Round 4: outline skips YAML # comments inside valid frontmatter while keeping HR-wrapped headings and markdownPlainText preserves HR-wrapped prose', () => {
    const withCommentFm = parseNotesOutline('---\n# 笔记元数据\ntitle: 周报\n---\n# 正文标题\n## 小节');
    expect(withCommentFm.map((item) => [item.level, item.text])).toEqual([
      [1, '正文标题'],
      [2, '小节'],
    ]);

    const withHrHeading = parseNotesOutline('---\n# 第一章\n---\n# 第二章');
    expect(withHrHeading.map((item) => [item.level, item.text])).toEqual([
      [1, '第一章'],
      [1, '第二章'],
    ]);

    const hrProse = '---\n今天去公园散步了\n---\n晚上看电影';
    expect(stripMarkdownToPlainText(hrProse)).toBe('今天去公园散步了 晚上看电影');
    expect(countMarkdownVisibleChars(hrProse)).toBe(13);
  });
});

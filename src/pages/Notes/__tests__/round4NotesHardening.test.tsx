import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { parseNotesOutline } from '../utils/outline';
import { isDescendantPath, isExactSamePath } from '../utils/path';

const mdxState = vi.hoisted(() => ({
  setMarkdown: vi.fn(),
  insertMarkdown: vi.fn(),
  focus: vi.fn(),
  mountCount: 0,
  lastProps: null as null | {
    markdown?: string;
    onChange?: (markdown: string, initialMarkdownNormalize?: boolean) => void;
    onError?: (payload: { error: string; source: string }) => void;
  },
}));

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
    return ReactMod.createElement('div', { 'data-testid': 'mock-mdx-surface', className: 'mdxeditor-root-contenteditable' });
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
    linkDialogPlugin: noopPlugin,
    linkPlugin: noopPlugin,
    listsPlugin: noopPlugin,
    ListsToggle: Stub,
    markdownShortcutPlugin: noopPlugin,
    quotePlugin: noopPlugin,
    tablePlugin: noopPlugin,
    thematicBreakPlugin: noopPlugin,
    toolbarPlugin: noopPlugin,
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
});

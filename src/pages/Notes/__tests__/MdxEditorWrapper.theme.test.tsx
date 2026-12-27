import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MdxEditorWrapper from '../components/Editor/MdxEditorWrapper';

let isDarkMode = true;
const mdxEditorMethods = {
  insertMarkdown: vi.fn(),
  focus: vi.fn(),
  setMarkdown: vi.fn(),
};

vi.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ isDarkMode }),
}));

vi.mock('../../../components/markdown/MarkdownReadRenderer', () => ({
  default: ({ markdown, displayMode }: { markdown: string; displayMode?: string }) =>
    React.createElement('section', {
      'data-testid': 'markdown-read-renderer',
      'data-display-mode': displayMode,
      'data-markdown': markdown,
    }),
}));

vi.mock('../components/Editor/NotesUndoRedo', () => ({
  NotesUndoRedo: () => null,
}));

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');
  return {
    MDXEditor: ReactMod.forwardRef((props: any, ref) => {
      ReactMod.useImperativeHandle(ref, () => mdxEditorMethods, []);
      return ReactMod.createElement('div', {
        'data-testid': 'mdx',
        className: props.className,
        'data-content-editable-class': props.contentEditableClassName,
        'data-has-translation': typeof props.translation === 'function' ? 'true' : 'false',
      });
    }),
    headingsPlugin: () => ({}),
    listsPlugin: () => ({}),
    quotePlugin: () => ({}),
    thematicBreakPlugin: () => ({}),
    markdownShortcutPlugin: () => ({}),
    toolbarPlugin: () => ({}),
    linkPlugin: () => ({}),
    imagePlugin: () => ({}),
    tablePlugin: () => ({}),
    linkDialogPlugin: () => ({}),
    frontmatterPlugin: () => ({}),
    codeBlockPlugin: () => ({}),
    codeMirrorPlugin: () => ({}),
    directivesPlugin: () => ({}),
    AdmonitionDirectiveDescriptor: {},
    ConditionalContents: ({ options }: any) => {
      const fallback = options?.find((item: any) => typeof item?.fallback === 'function');
      return fallback?.fallback?.() ?? null;
    },
    ChangeCodeMirrorLanguage: () => null,
    UndoRedo: () => null,
    BoldItalicUnderlineToggles: () => null,
    BlockTypeSelect: () => null,
    CodeToggle: () => null,
    CreateLink: () => null,
    InsertImage: () => null,
    InsertTable: () => null,
    InsertThematicBreak: () => null,
    ListsToggle: () => null,
    InsertCodeBlock: () => null,
    InsertAdmonition: () => null,
  };
});

describe('MdxEditorWrapper theme and state binding', () => {
  beforeEach(() => {
    mdxEditorMethods.insertMarkdown.mockReset();
    mdxEditorMethods.focus.mockReset();
    mdxEditorMethods.setMarkdown.mockReset();
  });

  it('adds the dark theme class when the app theme is dark', () => {
    isDarkMode = true;
    render(<MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByTestId('mdx')).toHaveClass('dark-theme');
  });

  it('passes the notes content editable class down to MDXEditor', () => {
    isDarkMode = true;
    render(<MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByTestId('mdx')).toHaveAttribute(
      'data-content-editable-class',
      'mdxeditor-content-editable notes-editor-content-body notes-editor-content-body--narrow',
    );
  });

  it('passes the Notes translation function down to MDXEditor', () => {
    isDarkMode = true;
    render(<MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByTestId('mdx')).toHaveAttribute('data-has-translation', 'true');
  });

  it('resets preview mode when the file changes', () => {
    isDarkMode = true;
    const { rerender } = render(<MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);
    fireEvent.click(screen.getByRole('button', { name: '实时排版' }));
    fireEvent.click(screen.getByText('实时预览'));
    expect(screen.getByRole('button', { name: '实时预览' })).toBeInTheDocument();

    rerender(<MdxEditorWrapper markdown="y" fileName="C:\\notes\\b.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByRole('button', { name: '实时排版' })).toBeInTheDocument();
  });

  it('keeps the title input and character counter in sync with the current file', () => {
    isDarkMode = true;
    const { rerender } = render(<MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByDisplayValue('a')).toBeInTheDocument();
    expect(screen.getByText(/字符: 3/)).toBeInTheDocument();

    rerender(<MdxEditorWrapper markdown="123456" fileName="C:\\notes\\b.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByDisplayValue('b')).toBeInTheDocument();
    expect(screen.getByText(/字符: 6/)).toBeInTheDocument();
  });

  it('syncs the body class used by dark-mode portal content', () => {
    isDarkMode = true;
    const { rerender, unmount } = render(<MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);
    expect(document.body.classList.contains('notes-mdxeditor-dark-mode')).toBe(true);

    isDarkMode = false;
    rerender(<MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);
    expect(document.body.classList.contains('notes-mdxeditor-dark-mode')).toBe(false);

    unmount();
    expect(document.body.classList.contains('notes-mdxeditor-dark-mode')).toBe(false);
  });

  it('binds the save indicator to the explicit save state labels', () => {
    isDarkMode = true;
    const { rerender } = render(
      <MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} saveState="dirty" isSaving={false} />,
    );
    expect(screen.getAllByText('未保存').length).toBeGreaterThan(0);

    rerender(<MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} saveState="saving" isSaving={false} />);
    expect(screen.getAllByText('保存中').length).toBeGreaterThan(0);

    rerender(<MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} saveState="error" isSaving={false} />);
    expect(screen.getAllByText('保存失败').length).toBeGreaterThan(0);
  });

  it('rolls the local title back when rename fails', async () => {
    isDarkMode = true;
    const onRename = vi.fn(async () => false);

    render(
      <MdxEditorWrapper
        markdown="x"
        fileName="C:\\notes\\a.md"
        onChange={() => {}}
        onRename={onRename}
        isSaving={false}
      />,
    );

    const titleInput = screen.getByDisplayValue('a');
    fireEvent.change(titleInput, { target: { value: 'renamed' } });
    fireEvent.blur(titleInput);

    await waitFor(() => {
      expect(onRename).toHaveBeenCalledWith('renamed');
      expect(screen.getByDisplayValue('a')).toBeInTheDocument();
    });
  });

  it('renders a fixed title when title editing is disabled', () => {
    isDarkMode = true;
    render(
      <MdxEditorWrapper
        markdown="x"
        fileName="C:\\journals\\2026-03-18.md"
        onChange={() => {}}
        isSaving={false}
        titleEditable={false}
      />,
    );

    expect(screen.getByText('2026-03-18')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('2026-03-18')).not.toBeInTheDocument();
  });

  it('uses MarkdownReadRenderer in preview mode without passing editor onChange', () => {
    isDarkMode = true;
    const onChange = vi.fn();
    const { container } = render(
      <MdxEditorWrapper markdown="# 只读" fileName="C:\\notes\\a.md" onChange={onChange} isSaving={false} />,
    );

    fireEvent.click(screen.getByRole('button', { name: '实时排版' }));
    fireEvent.click(screen.getByText('实时预览'));

    expect(screen.getByTestId('markdown-read-renderer')).toHaveAttribute('data-markdown', '# 只读');
    expect(screen.getByTestId('mdx')).not.toBeVisible();
    expect(container.querySelector('.notes-editor-surface-inner')).toHaveAttribute('hidden');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('intercepts Markdown-like plain text paste and inserts markdown through the editor methods', () => {
    isDarkMode = true;
    const { container } = render(
      <MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />,
    );

    const surface = container.querySelector('.notes-editor-surface-inner');
    expect(surface).toBeTruthy();

    const result = fireEvent.paste(surface as Element, {
      clipboardData: {
        getData: (type: string) => {
          if (type === 'text/plain') {
            return '# 标题\n\n- [ ] 待办';
          }
          return '';
        },
      },
    });

    expect(result).toBe(false);
    expect(mdxEditorMethods.focus).toHaveBeenCalled();
    expect(mdxEditorMethods.insertMarkdown).toHaveBeenCalledWith('# 标题\n\n- [ ] 待办');
  });

  it('prefers Markdown-like plain text over rich HTML clipboard content (MD-11)', () => {
    isDarkMode = true;
    const { container } = render(
      <MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />,
    );

    const surface = container.querySelector('.notes-editor-surface-inner');
    expect(surface).toBeTruthy();

    const result = fireEvent.paste(surface as Element, {
      clipboardData: {
        getData: (type: string) => {
          if (type === 'text/plain') {
            return '# 标题\n\n- 列表项';
          }
          if (type === 'text/html') {
            return '<h1>标题</h1><ul><li>列表项</li></ul>';
          }
          return '';
        },
      },
    });

    expect(result).toBe(false);
    expect(mdxEditorMethods.insertMarkdown).toHaveBeenCalledWith('# 标题\n\n- 列表项');
  });

  it('syncs external markdown updates (e.g. applying a journal template) into the live MDXEditor instance', () => {
    isDarkMode = false;
    const { rerender } = render(
      <MdxEditorWrapper markdown="旧正文" fileName="C:\\Journals\\2026-12-05.md" onChange={() => {}} isSaving={false} />,
    );
    expect(mdxEditorMethods.setMarkdown).not.toHaveBeenCalled();

    rerender(
      <MdxEditorWrapper markdown={'# 今日模板\n\n- 重点'} fileName="C:\\Journals\\2026-12-05.md" onChange={() => {}} isSaving={false} />,
    );
    expect(mdxEditorMethods.setMarkdown).toHaveBeenCalledWith('# 今日模板\n\n- 重点');
  });

  it('counts non-whitespace characters consistently with NotesOutlineRail in the statusbar', () => {
    isDarkMode = false;
    const { container } = render(
      <MdxEditorWrapper markdown={'你好 世界\n第二行'} fileName="C:\\notes\\count.md" onChange={() => {}} isSaving={false} />,
    );

    expect(container.querySelector('.notes-statusbar')).toHaveTextContent('字符: 7 · 约 1 分钟');
  });

  it('preserves view mode when fileName changes via in-place rename with stable sessionKey', () => {
    isDarkMode = false;
    const { rerender } = render(
      <MdxEditorWrapper
        sessionKey="session-1"
        markdown="# 正文"
        fileName="C:\\notes\\old.md"
        onChange={() => {}}
        isSaving={false}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '实时排版' }));
    fireEvent.click(screen.getByText('Markdown 源码'));
    expect(screen.getByLabelText('Markdown 源码')).toBeInTheDocument();

    // In-place rename updates fileName while keeping sessionKey unchanged
    rerender(
      <MdxEditorWrapper
        sessionKey="session-1"
        markdown="# 正文"
        fileName="C:\\notes\\new.md"
        onChange={() => {}}
        isSaving={false}
      />,
    );

    expect(screen.getByDisplayValue('new')).toBeInTheDocument();
    expect(screen.getByLabelText('Markdown 源码')).toBeInTheDocument();
  });
});

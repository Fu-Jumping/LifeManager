import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import MdxEditorWrapper from '../components/Editor/MdxEditorWrapper';

let isDarkMode = true;
vi.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ isDarkMode }),
}));

vi.mock('../components/Editor/NotesUndoRedo', () => ({
  NotesUndoRedo: () => null,
}));

vi.mock('../components/Editor/NotesHeadingTrigger', () => ({
  NotesHeadingTrigger: () =>
    React.createElement('button', {
      type: 'button',
      className: 'notes-toolbar-heading-trigger',
      'aria-label': '段落样式：段落',
    }),
}));

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');
  return {
    MDXEditor: (props: any) =>
      ReactMod.createElement('div', {
        'data-testid': 'mdx',
        className: props.className,
        'data-content-editable-class': props.contentEditableClassName,
        'data-has-translation': typeof props.translation === 'function' ? 'true' : 'false',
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
    fireEvent.click(screen.getByRole('button', { name: '实时预览' }));
    expect(screen.getByRole('button', { name: '编辑模式' })).toBeInTheDocument();

    rerender(<MdxEditorWrapper markdown="y" fileName="C:\\notes\\b.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByRole('button', { name: '实时预览' })).toBeInTheDocument();
  });

  it('keeps the title input and character counter in sync with the current file', () => {
    isDarkMode = true;
    const { rerender } = render(<MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByDisplayValue('a')).toBeInTheDocument();
    expect(screen.getByText('字符: 3')).toBeInTheDocument();

    rerender(<MdxEditorWrapper markdown="123456" fileName="C:\\notes\\b.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByDisplayValue('b')).toBeInTheDocument();
    expect(screen.getByText('字符: 6')).toBeInTheDocument();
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
    expect(screen.getByText('未保存')).toBeInTheDocument();

    rerender(<MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} saveState="saving" isSaving={false} />);
    expect(screen.getByText('保存中')).toBeInTheDocument();

    rerender(<MdxEditorWrapper markdown="x" fileName="C:\\notes\\a.md" onChange={() => {}} saveState="error" isSaving={false} />);
    expect(screen.getByText('保存失败')).toBeInTheDocument();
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
});

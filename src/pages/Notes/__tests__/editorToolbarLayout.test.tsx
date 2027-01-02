import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import MdxEditorWrapper from '../components/Editor/MdxEditorWrapper';

const testState = vi.hoisted(() => ({
  currentBlockTypeSignal: Symbol('currentBlockType'),
  applyBlockTypeSignal: Symbol('applyBlockType'),
  readOnlySignal: Symbol('readOnly'),
  currentBlockType: 'paragraph',
  readOnly: false,
  capturedMdxEditorProps: null as Record<string, any> | null,
  publishedBlockTypes: [] as string[],
}));

const interpolate = (template: string, interpolations?: Record<string, unknown>) =>
  template.replace(/\{\{(\w+)\}\}/g, (_, key) => String(interpolations?.[key] ?? ''));

vi.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ isDarkMode: false }),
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
  NotesUndoRedo: () => React.createElement('div', { 'data-testid': 'notes-undo-redo' }),
}));

vi.mock('@mdxeditor/gurx', () => ({
  useCellValue: (signal: unknown) => {
    if (signal === testState.currentBlockTypeSignal) return testState.currentBlockType;
    if (signal === testState.readOnlySignal) return testState.readOnly;
    return undefined;
  },
  usePublisher: (signal: unknown) => (value: string) => {
    if (signal === testState.applyBlockTypeSignal) {
      testState.publishedBlockTypes.push(value);
    }
  },
}));

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');

  return {
    currentBlockType$: testState.currentBlockTypeSignal,
    applyBlockType$: testState.applyBlockTypeSignal,
    readOnly$: testState.readOnlySignal,
    useTranslation: () =>
      testState.capturedMdxEditorProps?.translation ??
      ((_: string, defaultValue: string, interpolations?: Record<string, unknown>) =>
        interpolate(defaultValue, interpolations)),
    MDXEditor: ReactMod.forwardRef((props: any, ref) => {
      ReactMod.useImperativeHandle(ref, () => ({ insertMarkdown: vi.fn(), focus: vi.fn() }), []);
      testState.capturedMdxEditorProps = props;
      return ReactMod.createElement(
        'div',
        { className: props.className, 'data-testid': 'mdx-root' },
        ReactMod.createElement(
          'div',
          { className: 'mdxeditor-toolbar', 'data-testid': 'mdx-toolbar' },
          props.plugins?.[props.plugins.length - 1]?.toolbarContents?.(),
        ),
        ReactMod.createElement('div', {
          className: props.contentEditableClassName,
          'data-testid': 'mdx-content',
        }),
      );
    }),
    headingsPlugin: () => ({}),
    listsPlugin: () => ({}),
    quotePlugin: () => ({}),
    thematicBreakPlugin: () => ({}),
    markdownShortcutPlugin: () => ({}),
    toolbarPlugin: (cfg: any) => cfg,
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
    ChangeCodeMirrorLanguage: () => ReactMod.createElement('button', { type: 'button' }, 'lang'),
    UndoRedo: () => ReactMod.createElement('button', { type: 'button' }, 'undo'),
    BoldItalicUnderlineToggles: () =>
      ReactMod.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'mock-bold',
        },
        'bold',
      ),
    BlockTypeSelect: () => null,
    CodeToggle: () => ReactMod.createElement('button', { type: 'button' }, 'code'),
    CreateLink: () => ReactMod.createElement('button', { type: 'button' }, 'link'),
    InsertImage: () =>
      ReactMod.createElement(
        'button',
        {
          type: 'button',
          'data-testid': 'mock-image',
        },
        'image',
      ),
    InsertTable: () => ReactMod.createElement('button', { type: 'button' }, 'table'),
    InsertThematicBreak: () => ReactMod.createElement('button', { type: 'button' }, 'hr'),
    ListsToggle: () => ReactMod.createElement('button', { type: 'button' }, 'list'),
    InsertCodeBlock: () => ReactMod.createElement('button', { type: 'button' }, 'codeblock'),
    InsertAdmonition: () => ReactMod.createElement('button', { type: 'button' }, 'admonition'),
  };
});

describe('Notes toolbar layout', () => {
  beforeEach(() => {
    testState.currentBlockType = 'paragraph';
    testState.readOnly = false;
    testState.capturedMdxEditorProps = null;
    testState.publishedBlockTypes = [];
    localStorage.clear();
  });

  it('renders the Notes toolbar shell with dedicated paragraph, quote, and heading controls', () => {
    render(<MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);

    expect(screen.getByTestId('mdx-root')).toHaveClass('notes-mdxeditor');
    expect(screen.getByTestId('mdx-toolbar').querySelector('.notes-toolbar-row')).toBeInTheDocument();
    expect(screen.getByTestId('mdx-toolbar').querySelector('.notes-toolbar-button')).toBeInTheDocument();
    expect(screen.getByTestId('mdx-toolbar').querySelector('.notes-toolbar-blocktype-group')).toBeInTheDocument();

    const paragraphButton = screen.getByRole('button', { name: '段落' });
    const quoteButton = screen.getByRole('button', { name: '引用' });
    const headingButton = screen.getByRole('button', { name: '标题级别' });

    expect(paragraphButton).toBeInTheDocument();
    expect(quoteButton).toBeInTheDocument();
    expect(headingButton).toBeInTheDocument();
    expect(paragraphButton).not.toHaveAttribute('title');
    expect(quoteButton).not.toHaveAttribute('title');
    expect(headingButton).not.toHaveAttribute('title');
    expect(screen.getByTestId('mdx-toolbar').querySelector('.notes-toolbar-heading-trigger')).toBeInTheDocument();
  });

  it('passes a translation prop to MDXEditor and resolves toolbar labels in Chinese without DOM patching', () => {
    render(<MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);

    expect(typeof testState.capturedMdxEditorProps?.translation).toBe('function');
    expect(testState.capturedMdxEditorProps?.translation('toolbar.bold', 'Bold')).toBe('加粗');
    expect(testState.capturedMdxEditorProps?.translation('toolbar.image', 'Insert image')).toBe('插入图片');
    expect(
      testState.capturedMdxEditorProps?.translation('toolbar.undo', 'Undo {{shortcut}}', { shortcut: 'Ctrl+Z' }),
    ).toBe('撤回 Ctrl+Z');
    expect(testState.capturedMdxEditorProps?.translation('toolbar.blockTypeSelect.headingLevel', 'Heading level')).toBe(
      '标题级别',
    );
    expect(screen.getByRole('button', { name: '段落' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '引用' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标题级别' })).toBeInTheDocument();
  });

  it('updates the paragraph, quote, and heading selected state when the current block type changes', () => {
    const { container, rerender } = render(
      <MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />,
    );

    let paragraphButton = screen.getByRole('button', { name: '段落' });
    let quoteButton = screen.getByRole('button', { name: '引用' });
    let headingTrigger = screen.getByRole('button', { name: '标题级别' });
    expect(paragraphButton).toHaveAttribute('data-state', 'on');
    expect(quoteButton).toHaveAttribute('data-state', 'off');
    expect(headingTrigger).toHaveAttribute('data-state', 'off');
    expect(container.querySelector('.notes-heading-trigger-badge')).not.toBeInTheDocument();
    expect(headingTrigger.querySelector('svg[data-figma-icon="heading"]')).toBeInTheDocument();

    testState.currentBlockType = 'quote';
    rerender(<MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);

    paragraphButton = screen.getByRole('button', { name: '段落' });
    quoteButton = screen.getByRole('button', { name: '引用' });
    headingTrigger = screen.getByRole('button', { name: '标题级别' });
    expect(paragraphButton).toHaveAttribute('data-state', 'off');
    expect(quoteButton).toHaveAttribute('data-state', 'on');
    expect(headingTrigger).toHaveAttribute('data-state', 'off');
    expect(container.querySelector('.notes-heading-trigger-badge')).not.toBeInTheDocument();
    expect(headingTrigger.querySelector('svg[data-figma-icon="heading"]')).toBeInTheDocument();

    testState.currentBlockType = 'h2';
    rerender(<MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);

    paragraphButton = screen.getByRole('button', { name: '段落' });
    quoteButton = screen.getByRole('button', { name: '引用' });
    headingTrigger = screen.getByRole('button', { name: /标题级别/ });
    expect(paragraphButton).toHaveAttribute('data-state', 'off');
    expect(quoteButton).toHaveAttribute('data-state', 'off');
    expect(headingTrigger).toHaveAttribute('data-state', 'on');
    expect(container.querySelector('.notes-heading-trigger-badge')).not.toBeInTheDocument();
    expect(headingTrigger.querySelector('svg[data-figma-icon="heading-2"]')).toBeInTheDocument();

    testState.currentBlockType = 'h3';
    rerender(<MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);

    headingTrigger = screen.getByRole('button', { name: /标题级别/ });
    expect(headingTrigger).toHaveAttribute('data-state', 'on');
    expect(container.querySelector('.notes-heading-trigger-badge')).not.toBeInTheDocument();
    expect(headingTrigger.querySelector('svg[data-figma-icon="heading-3"]')).toBeInTheDocument();
  });

  it('publishes paragraph and quote block type changes through applyBlockType$', () => {
    render(<MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);

    fireEvent.click(screen.getByRole('button', { name: '段落' }));
    fireEvent.click(screen.getByRole('button', { name: '引用' }));

    expect(testState.publishedBlockTypes).toEqual(['paragraph', 'quote']);
  });

  it('shows the relative path context and keeps preview controls in the statusbar', () => {
    const { container } = render(
      <MdxEditorWrapper
        markdown="abc"
        fileName="C:\\notes\\projects\\a.md"
        relativePath="projects/a.md"
        onChange={() => {}}
        isSaving={false}
      />,
    );

    expect(screen.getByText('projects/a.md')).toBeInTheDocument();

    const titlebar = container.querySelector('.notes-titlebar');
    expect(titlebar).toBeTruthy();
    expect(within(titlebar as HTMLElement).queryByRole('button', { name: '实时预览' })).not.toBeInTheDocument();

    const statusbar = container.querySelector('.notes-statusbar');
    expect(statusbar).toBeTruthy();
    expect(statusbar).toHaveTextContent(/字符: 3/);
    expect(within(statusbar as HTMLElement).getByRole('button', { name: '实时排版' })).toBeInTheDocument();
    expect(within(statusbar as HTMLElement).getByText('已自动保存')).toBeInTheDocument();
  });

  it('renders a distinct content panel and persists narrow or wide display mode in localStorage', () => {
    const { container } = render(
      <MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />,
    );

    const statusbar = container.querySelector('.notes-statusbar');
    const surface = container.querySelector('.notes-editor-surface');
    expect(statusbar).toBeTruthy();
    expect(surface).toBeTruthy();

    const contentBody = screen.getByTestId('mdx-content');
    expect(contentBody).toHaveClass('notes-editor-content-body');
    expect(contentBody).toHaveClass('notes-editor-content-body--narrow');
    expect(surface).toHaveClass('notes-editor-surface--narrow');
    expect(localStorage.getItem('notesEditorDisplayMode')).toBe('narrow');

    fireEvent.click(within(statusbar as HTMLElement).getByRole('button', { name: '实时排版' }));
    fireEvent.click(screen.getByText('标准宽度'));

    expect(contentBody).toHaveClass('notes-editor-content-body--wide');
    expect(surface).toHaveClass('notes-editor-surface--wide');
    expect(localStorage.getItem('notesEditorDisplayMode')).toBe('wide');
  });

  it('keeps the editor chrome stretched to the full right-side container width', () => {
    const { container } = render(
      <MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />,
    );

    const pane = container.querySelector('.notes-editor-pane');
    expect(pane).toBeTruthy();
    expect(pane).toHaveStyle({
      width: '100%',
      minWidth: '0',
      flex: '1 1 auto',
    });
  });

  it('hides the edit toolbar when preview mode uses the read renderer', () => {
    render(<MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByTestId('mdx-toolbar')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '实时排版' }));
    fireEvent.click(screen.getByText('实时预览'));

    expect(screen.getByTestId('markdown-read-renderer')).toBeInTheDocument();
    expect(screen.getByTestId('mdx-toolbar')).not.toBeVisible();
  });

  it('forwards readOnly to MDXEditor and disables block type controls when locked', () => {
    testState.readOnly = true;
    render(<MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} readOnly />);

    expect(testState.capturedMdxEditorProps?.readOnly).toBe(true);
    const paragraphButton = screen.getByRole('button', { name: '段落' });
    const quoteButton = screen.getByRole('button', { name: '引用' });
    const headingButton = screen.getByRole('button', { name: '标题级别' });
    expect(paragraphButton).toBeDisabled();
    expect(quoteButton).toBeDisabled();
    expect(headingButton).toBeDisabled();

    fireEvent.click(paragraphButton);
    fireEvent.click(quoteButton);
    expect(testState.publishedBlockTypes).toEqual([]);
  });
});

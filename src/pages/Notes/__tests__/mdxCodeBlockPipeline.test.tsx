import '@testing-library/jest-dom';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import MdxEditorWrapper from '../components/Editor/MdxEditorWrapper';
import { notesCodeMirrorExtensions } from '../components/Editor/notesCodeMirrorExtensions';

const codeMirrorPluginSpy = vi.fn<(cfg: { codeBlockLanguages?: Record<string, string>; codeMirrorExtensions?: unknown[] }) => Record<string, unknown>>(() => ({}));
const codeBlockPluginSpy = vi.fn<(cfg: unknown) => Record<string, unknown>>(() => ({}));

vi.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ isDarkMode: false }),
}));

vi.mock('../../../components/markdown/MarkdownReadRenderer', () => ({
  default: () => null,
}));

vi.mock('../components/Editor/NotesUndoRedo', () => ({
  NotesUndoRedo: () => null,
}));

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');
  return {
    MDXEditor: ReactMod.forwardRef((props: any, ref) => {
      ReactMod.useImperativeHandle(ref, () => ({ insertMarkdown: vi.fn(), focus: vi.fn() }), []);
      return ReactMod.createElement(
        'div',
        { className: props.className, 'data-testid': 'mdx-root' },
        ReactMod.createElement(
          'div',
          { className: 'mdxeditor-toolbar', 'data-testid': 'mdx-toolbar' },
          props.plugins?.[props.plugins.length - 1]?.toolbarContents?.()
        )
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
    codeBlockPlugin: (cfg: any) => codeBlockPluginSpy(cfg),
    codeMirrorPlugin: (cfg: any) => codeMirrorPluginSpy(cfg),
    directivesPlugin: () => ({}),
    AdmonitionDirectiveDescriptor: {},
    readOnly$: Symbol('readOnly'),
    ConditionalContents: ({ options }: any) => {
      const codeblock = options?.find((item: any) => typeof item?.when === 'function' && item.when({ editorType: 'codeblock' }));
      if (codeblock?.contents) return codeblock.contents();
      const fallback = options?.find((item: any) => typeof item?.fallback === 'function');
      return fallback?.fallback?.() ?? null;
    },
    ChangeCodeMirrorLanguage: () => ReactMod.createElement('button', { type: 'button' }, 'lang'),
    UndoRedo: () => ReactMod.createElement('button', { type: 'button' }, 'undo'),
    BoldItalicUnderlineToggles: () => null,
    BlockTypeSelect: () => null,
    CodeToggle: () => ReactMod.createElement('button', { type: 'button' }, 'inline-code'),
    CreateLink: () => null,
    InsertImage: () => null,
    InsertTable: () => null,
    InsertThematicBreak: () => null,
    ListsToggle: () => null,
    InsertCodeBlock: () => ReactMod.createElement('button', { type: 'button' }, 'codeblock'),
    InsertAdmonition: () => null,
  };
});

describe('MdxEditor 代码块链路', () => {
  it('启用 codeBlock + codeMirror 插件并传入语言映射', () => {
    codeMirrorPluginSpy.mockClear();
    codeBlockPluginSpy.mockClear();
    render(<MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);
    expect(codeBlockPluginSpy.mock.calls.length).toBeGreaterThan(0);
    expect(codeMirrorPluginSpy.mock.calls.length).toBeGreaterThan(0);
    const lastCall = codeMirrorPluginSpy.mock.calls[codeMirrorPluginSpy.mock.calls.length - 1][0];
    expect(lastCall?.codeBlockLanguages?.ts).toBe('TypeScript');
    expect(lastCall?.codeMirrorExtensions).toBe(notesCodeMirrorExtensions);
    expect(lastCall?.codeMirrorExtensions?.length).toBeGreaterThan(0);
  });

  it('代码块聚焦时显示语言切换控件', () => {
    render(<MdxEditorWrapper markdown="abc" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByText('lang')).toBeInTheDocument();
  });
});


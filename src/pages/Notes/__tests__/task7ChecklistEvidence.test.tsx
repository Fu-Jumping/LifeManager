import '@testing-library/jest-dom';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useCellValue, usePublisher } from '@mdxeditor/gurx';
import MdxEditorWrapper from '../components/Editor/MdxEditorWrapper';
import FileTree from '../components/FileSidebar/FileTree';
import notesCss from '../notes.css.snapshot.txt?raw';

vi.mock('@mdxeditor/gurx', () => ({
  useCellValue: vi.fn(() => 'paragraph'),
  usePublisher: vi.fn(() => vi.fn()),
}));

vi.mock('../../../context/ThemeContext', () => ({
  useTheme: () => ({ isDarkMode: false }),
}));

vi.mock('../components/Editor/NotesUndoRedo', () => ({
  NotesUndoRedo: () => null,
}));

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');

  const renderChecklist = (markdown: string) => {
    if (!markdown.includes('- [')) {
      return null;
    }

    const items = markdown
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('- ['));

    return ReactMod.createElement(
      'ul',
      { className: 'contains-task-list', 'data-testid': 'mock-task-list' },
      items.map((line, index) => {
        const checked = line.startsWith('- [x]') || line.startsWith('- [X]');
        const content = line.replace(/^- \[[ xX]\]\s*/, '');

        if (content.includes('|')) {
          const [firstLine, secondLine] = content.split('|');
          return ReactMod.createElement(
            'li',
            { className: 'task-list-item', key: `${line}-${index}` },
            ReactMod.createElement('input', { type: 'checkbox', checked, readOnly: true }),
            ReactMod.createElement(
              'div',
              { className: 'mock-task-copy' },
              ReactMod.createElement('p', null, firstLine),
              ReactMod.createElement('p', null, secondLine),
            ),
          );
        }

        return ReactMod.createElement(
          'li',
          { className: 'task-list-item', key: `${line}-${index}` },
          ReactMod.createElement('input', { type: 'checkbox', checked, readOnly: true }),
          ReactMod.createElement('p', null, content),
        );
      }),
    );
  };

  return {
    currentBlockType$: Symbol('currentBlockType'),
    applyBlockType$: Symbol('applyBlockType'),
    useTranslation: () => (key: string, defaultValue: string) => {
      if (key === 'toolbar.blockTypeSelect.headingLevel') return '标题级别';
      if (key === 'toolbar.blockTypes.paragraph') return '段落';
      if (key === 'toolbar.blockTypes.quote') return '引用';
      return defaultValue;
    },
    MDXEditor: ReactMod.forwardRef((props: any, ref) => {
      ReactMod.useImperativeHandle(ref, () => ({ insertMarkdown: vi.fn(), focus: vi.fn() }), []);
      return ReactMod.createElement(
        'div',
        { className: props.className, 'data-testid': 'mdx-root' },
        ReactMod.createElement(
          'div',
          { className: 'mdxeditor-toolbar', 'data-testid': 'mdx-toolbar' },
          props.plugins?.[props.plugins.length - 1]?.toolbarContents?.(),
        ),
        ReactMod.createElement(
          'div',
          { className: 'mdxeditor-content-editable', 'data-testid': 'mdx-content' },
          renderChecklist(props.markdown),
        ),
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
    ChangeCodeMirrorLanguage: () => null,
    UndoRedo: () => null,
    BoldItalicUnderlineToggles: () => null,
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

describe('Task7: Notes checklist evidence', () => {
  it('keeps the light-mode editor structure readable', () => {
    render(<MdxEditorWrapper markdown="正文内容" fileName="C:\\notes\\a.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByDisplayValue('a')).toBeInTheDocument();
    expect(screen.getByTestId('mdx-root')).toHaveClass('notes-mdxeditor');
    expect(screen.getByTestId('mdx-root')).not.toHaveClass('dark-theme');
    expect(screen.getByTestId('mdx-content')).toHaveClass('mdxeditor-content-editable');
  });

  it('keeps the toolbar structure stable with dedicated block type controls', () => {
    vi.mocked(useCellValue).mockReturnValue('paragraph');
    vi.mocked(usePublisher).mockReturnValue(vi.fn());

    const { container } = render(<MdxEditorWrapper markdown="内容" fileName="C:\\notes\\b.md" onChange={() => {}} isSaving={false} />);
    expect(screen.getByTestId('mdx-toolbar')).toBeInTheDocument();
    expect(container.querySelector('.notes-toolbar-row')).toBeInTheDocument();
    expect(container.querySelector('.notes-toolbar-blocktype-group')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '段落' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '引用' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '标题级别' })).toBeInTheDocument();
  });

  it('keeps the file tree row structure stable without relying on inline style text', () => {
    const { container } = render(
      <FileTree
        treeData={[
          { key: 'C:\\notes\\folder', title: 'folder', isLeaf: false, type: 'directory', children: [] } as any,
        ]}
        activeFile={null}
        onSelect={() => {}}
        onRename={() => {}}
        onDelete={() => {}}
        onMove={() => {}}
      />,
    );
    expect(container.querySelector('.notes-tree-node-row')).toBeInTheDocument();
    expect(container.querySelector('.notes-tree-node-label')).toHaveTextContent('folder');
    expect(container.querySelector('.notes-tree-action-slot')).toBeInTheDocument();
  });

  it('renders checklist fixtures for both direct and wrapped task copy rows', () => {
    render(
      <MdxEditorWrapper
        markdown={`- [ ] 单行任务\n- [x] 多行任务第一行|多行任务第二行`}
        fileName="C:\\notes\\tasks.md"
        onChange={() => {}}
        isSaving={false}
      />,
    );

    const taskList = screen.getByTestId('mock-task-list');
    const taskItems = taskList.querySelectorAll('.task-list-item');
    expect(taskItems).toHaveLength(2);
    expect(taskItems[0]?.querySelector(':scope > p')).toHaveTextContent('单行任务');
    expect(taskItems[1]?.querySelector(':scope > div > p')).toHaveTextContent('多行任务第一行');
    expect(taskItems[1]?.querySelectorAll(':scope > div > p')).toHaveLength(2);
  });

  it('keeps the dark-mode checklist evidence for tooltip, popup scroll, and inline code tokens', () => {
    expect(notesCss).toMatch(/\.notes-mdxeditor-dark-mode\s+\.mdxeditor-popup-container\s+\[role="tooltip"\]/);
    expect(notesCss).toMatch(/\.mdxeditor-select-content\s*\{[\s\S]*overflow-y:\s*auto\s*;/);
    expect(notesCss).toMatch(/\.mdxeditor-content-editable\s+:not\(pre\)\s*>\s*code,\s*\.notes-mdxeditor\s+\.mdxeditor-content-editable\s+\[class\*='_code_'\]\s*\{/);
    expect(notesCss).toMatch(/background-color:\s*var\(--notes-inline-code-bg\)\s*;/);
    expect(notesCss).toMatch(/ul\.contains-task-list\s*\{/);
    expect(notesCss).toMatch(/--notes-task-line-box:\s*28px\s*;/);
    expect(notesCss).toMatch(/--notes-task-checkbox-optical-offset:\s*3px\s*;/);
    expect(notesCss).toMatch(/\.task-list-item\s*\{[\s\S]*min-height:\s*var\(--notes-task-line-box\)\s*;/);
    expect(notesCss).toMatch(/\.task-list-item\s*>\s*div\s*\{[\s\S]*min-width:\s*0\s*;/);
    expect(notesCss).toMatch(/\.task-list-item\s*>\s*p,\s*[\s\S]*\.task-list-item\s*>\s*div\s*>\s*p\s*\{/);
    expect(notesCss).toMatch(/top:\s*calc\(\(var\(--notes-task-line-box\)\s*-\s*var\(--notes-task-checkbox-size\)\)\s*\/\s*2/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.ant-tree-switcher\s*\{[\s\S]*padding:\s*0\s*!important\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.notes-tree-switcher-shell\s*\{[\s\S]*place-items:\s*center\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.notes-tree-switcher-glyph\s*\{[\s\S]*width:\s*12px\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.notes-tree-switcher-icon\s+svg\s*\{[\s\S]*width:\s*12px\s*;[\s\S]*height:\s*12px\s*;/);
    expect(notesCss).toMatch(/\.notes-tree\s+\.ant-tree-treenode\.notes-drop-folder-node\s*>\s*\.ant-tree-node-content-wrapper/);
  });
});

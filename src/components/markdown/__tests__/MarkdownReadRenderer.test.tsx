import '@testing-library/jest-dom';
import React from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import MarkdownReadRenderer from '../MarkdownReadRenderer';
import {
  markdownCompatibilityFixtures,
  markdownCompatibilityFixtureText,
} from '../markdownFixtures';
import { markdownCodeBlockLanguages } from '../markdownRendererPlugins';

const mdxEditorProps = vi.hoisted(() => ({
  latest: null as Record<string, unknown> | null,
}));

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');
  return {
    MDXEditor: (props: Record<string, unknown>) => {
      mdxEditorProps.latest = props;
      return ReactMod.createElement('article', {
        'data-testid': 'mdx-readonly',
        className: props.className as string,
        'data-read-only': String(props.readOnly),
        'data-content-class': props.contentEditableClassName as string,
      });
    },
    headingsPlugin: () => ({ name: 'headings' }),
    listsPlugin: () => ({ name: 'lists' }),
    quotePlugin: () => ({ name: 'quote' }),
    thematicBreakPlugin: () => ({ name: 'thematicBreak' }),
    linkPlugin: () => ({ name: 'link' }),
    linkDialogPlugin: () => ({ name: 'linkDialog' }),
    imagePlugin: () => ({ name: 'image' }),
    tablePlugin: () => ({ name: 'table' }),
    frontmatterPlugin: () => ({ name: 'frontmatter' }),
    codeBlockPlugin: (cfg: unknown) => ({ name: 'codeBlock', cfg }),
    codeMirrorPlugin: (cfg: unknown) => ({ name: 'codeMirror', cfg }),
    directivesPlugin: (cfg: unknown) => ({ name: 'directives', cfg }),
    AdmonitionDirectiveDescriptor: {},
  };
});

describe('markdown compatibility fixtures', () => {
  it('covers the required markdown compatibility groups', () => {
    const ids = markdownCompatibilityFixtures.map((fixture) => fixture.id);
    expect(ids).toEqual([
      'headings-and-paragraphs',
      'lists-and-tasks',
      'table-code-and-quote',
      'links-images-and-long-text',
      'nested-markdown',
      'obsidian-typora-vscode-ai-samples',
      'math-boundary',
    ]);
  });

  it('marks math as unsupported instead of claiming formula support', () => {
    const math = markdownCompatibilityFixtures.find((fixture) => fixture.id === 'math-boundary');
    expect(math?.status).toBe('unsupported');
    expect(math?.expectations).toContain('math-not-formally-supported');
  });

  it('builds one combined fixture document without mutating markdown samples', () => {
    expect(markdownCompatibilityFixtureText).toContain('fixture:headings-and-paragraphs');
    expect(markdownCompatibilityFixtureText).toContain('[[未正式支持的 Wikilink]]');
    expect(markdownCompatibilityFixtureText).toContain('$$');
  });
});

describe('MarkdownReadRenderer', () => {
  it('renders MDXEditor as read-only and never exposes onChange', () => {
    render(<MarkdownReadRenderer markdown="# 标题" displayMode="wide" />);
    expect(screen.getByTestId('mdx-readonly')).toHaveAttribute('data-read-only', 'true');
    expect(screen.getByTestId('mdx-readonly')).toHaveAttribute(
      'data-content-class',
      'markdown-read-prose markdown-read-prose--wide',
    );
    expect(mdxEditorProps.latest).not.toHaveProperty('onChange');
  });

  it('calls onRendered after markdown is rendered', () => {
    const onRendered = vi.fn();
    const { rerender } = render(<MarkdownReadRenderer markdown="A" onRendered={onRendered} />);
    expect(onRendered).toHaveBeenCalledTimes(1);
    rerender(<MarkdownReadRenderer markdown="B" onRendered={onRendered} />);
    expect(onRendered).toHaveBeenCalledTimes(2);
  });

  it('keeps the shared code block language map for read rendering', () => {
    expect(markdownCodeBlockLanguages.ts).toBe('TypeScript');
    expect(markdownCodeBlockLanguages.md).toBe('Markdown');
    expect(markdownCodeBlockLanguages.bash).toBe('Bash');
  });
});

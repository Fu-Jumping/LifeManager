import '@testing-library/jest-dom';
import React from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ThemeContext, type ThemeContextType } from '../../../context/ThemeContext';
import MarkdownReadRenderer from '../MarkdownReadRenderer';
import {
  markdownCompatibilityFixtures,
  markdownCompatibilityFixtureText,
} from '../markdownFixtures';
import { markdownCodeBlockLanguages } from '../markdownRendererPlugins';

const mdxEditorProps = vi.hoisted(() => ({
  latest: null as Record<string, unknown> | null,
  setMarkdown: vi.fn(),
}));

vi.mock('@mdxeditor/editor', async () => {
  const ReactMod = await import('react');
  return {
    MDXEditor: ReactMod.forwardRef((props: Record<string, unknown>, ref: React.ForwardedRef<unknown>) => {
      mdxEditorProps.latest = props;
      ReactMod.useImperativeHandle(ref, () => ({
        setMarkdown: mdxEditorProps.setMarkdown,
      }));
      const markdown = String(props.markdown ?? '');

      return ReactMod.createElement(
        'article',
        {
          'data-testid': 'mdx-readonly',
          className: props.className as string,
          'data-read-only': String(props.readOnly),
          'data-content-class': props.contentEditableClassName as string,
        },
        markdown.includes('unsafe-resource-fixture')
          ? ReactMod.createElement(
              ReactMod.Fragment,
              null,
              ReactMod.createElement('a', { href: 'javascript:alert(1)' }, 'bad link'),
              ReactMod.createElement('a', { href: 'https://example.com' }, 'external link'),
              ReactMod.createElement('img', { src: 'javascript:alert(1)', alt: 'bad image' }),
              ReactMod.createElement('img', { src: 'https://example.com/image.png', alt: 'safe image' }),
            )
          : null,
      );
    }),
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

  it('sanitizes rendered links and images without mutating markdown', async () => {
    render(<MarkdownReadRenderer markdown="unsafe-resource-fixture" />);

    const badLink = await screen.findByText('bad link');
    const externalLink = screen.getByText('external link');
    const images = screen.getAllByRole('img');

    await waitFor(() => {
      expect(badLink).not.toHaveAttribute('href');
      expect(externalLink).toHaveAttribute('href', 'https://example.com');
      expect(externalLink).toHaveAttribute('target', '_blank');
      expect(externalLink).toHaveAttribute('rel', 'noopener noreferrer');
      expect(images[0]).not.toHaveAttribute('src');
      expect(images[1]).toHaveAttribute('src', 'https://example.com/image.png');
    });
    expect(mdxEditorProps.latest?.markdown).toBe('unsafe-resource-fixture');
  });

  it('keeps the shared code block language map for read rendering', () => {
    expect(markdownCodeBlockLanguages.ts).toBe('TypeScript');
    expect(markdownCodeBlockLanguages.md).toBe('Markdown');
    expect(markdownCodeBlockLanguages.bash).toBe('Bash');
  });

  it('disables lazy loading and waits for valid images to load or error before calling onRendered in export mode', async () => {
    const onRendered = vi.fn();
    render(
      <MarkdownReadRenderer
        markdown="unsafe-resource-fixture"
        variant="export"
        onRendered={onRendered}
      />,
    );

    const images = screen.getAllByRole('img');
    // Unsafe image has src removed; safe image has eager loading and is still pending
    expect(images[0]).not.toHaveAttribute('src');
    expect(images[1]).toHaveAttribute('src', 'https://example.com/image.png');
    expect(images[1]).toHaveAttribute('loading', 'eager');
    expect(onRendered).not.toHaveBeenCalled();

    // Firing error/load on the valid image settles and triggers onRendered
    fireEvent.error(images[1]);
    await waitFor(() => {
      expect(onRendered).toHaveBeenCalledTimes(1);
    });
  });

  it('adds dark-theme class in app mode when isDarkMode is true and omits it in export mode', () => {
    const darkTheme: ThemeContextType = {
      currentTheme: 'emerald',
      resolvedTheme: 'emerald',
      isDarkMode: true,
      userTheme: 'emerald',
      colorModePref: 'dark',
      resolvedColorMode: 'dark',
      themeAccent: 'emerald',
      themeTimeAuto: false,
      tempColorOverride: null,
      setAppearanceMode: async () => undefined,
      setThemeAccent: async () => undefined,
      setThemeTimeAuto: async () => undefined,
      toggleTempColorMode: async () => ({ mode: 'dark', message: '', isTempOverride: false }),
    };

    const { rerender } = render(
      <ThemeContext.Provider value={darkTheme}>
        <MarkdownReadRenderer markdown="# Dark" />
      </ThemeContext.Provider>,
    );
    expect(screen.getByTestId('mdx-readonly')).toHaveClass('markdown-read-renderer__mdx', 'dark-theme');

    rerender(
      <ThemeContext.Provider value={darkTheme}>
        <MarkdownReadRenderer markdown="# Export" variant="export" />
      </ThemeContext.Provider>,
    );
    expect(screen.getByTestId('mdx-readonly')).not.toHaveClass('dark-theme');
  });

  it('syncs updated markdown prop via MDXEditorMethods.setMarkdown', () => {
    mdxEditorProps.setMarkdown.mockClear();
    const { rerender } = render(<MarkdownReadRenderer markdown="Initial" />);
    expect(mdxEditorProps.setMarkdown).not.toHaveBeenCalled();

    rerender(<MarkdownReadRenderer markdown="Updated content" />);
    expect(mdxEditorProps.setMarkdown).toHaveBeenCalledWith('Updated content');
  });

  it('bridges MDXEditor tokens with --lm-paper-* and strips the legacy greenhouse card shadow', async () => {
    const fsSpecifier = ['node', 'fs'].join(':');
    const { readFileSync } = await import(/* @vite-ignore */ fsSpecifier);
    const markdownReadRendererCss = readFileSync('src/components/markdown/MarkdownReadRenderer.css', 'utf8');
    expect(markdownReadRendererCss).toContain('.markdown-read-renderer:not(.markdown-read-renderer--export) .markdown-read-renderer__mdx');
    expect(markdownReadRendererCss).toContain('--baseTextContrast: var(--lm-paper-text)');
    expect(markdownReadRendererCss).toContain('var(--notes-content-font');
    expect(markdownReadRendererCss).toContain('var(--notes-content-size');
    expect(markdownReadRendererCss).toContain('var(--notes-doc-max-width');
    expect(markdownReadRendererCss).not.toContain('#31421f');
    expect(markdownReadRendererCss).not.toContain('border-radius: 18px');
  });
});

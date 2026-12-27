import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import BlockEditor from '../../components/BlockEditor/BlockEditor';
import { ExportMarkdownContent } from '../../components/summary-export/ExportMarkdownContent';
import { getExportPalette } from '../../components/summary-export/exportThemeTokens';
import HomeJournalCard from '../../pages/home/HomeJournalCard';
import { parseMarkdown, serializeMarkdown } from '../markdownUtils';

vi.mock('../../hooks/useScrollEdgeFade', () => ({
  useScrollEdgeFade: () => ({ ref: { current: null } }),
}));

describe('Batch 3B AUD-210: BlockEditor markdown round-trip & safe callers', () => {
  it.each([
    {
      name: 'blockquote and bare blockquote',
      markdown: '> 引用段落\n> \n普通段落',
    },
    {
      name: 'italic, strikethrough, inline code, bold, and safe link',
      markdown: '包含 **粗体**、*斜体*、~~删除线~~、`代码 *不变*` 和 [官网](https://example.com/docs)',
    },
    {
      name: 'blockquote combined with inline styles',
      markdown: '> 引用里的 *斜体* 和 ~~删除线~~ 以及 [链接](https://example.com)',
    },
  ])('round-trips $name through parseMarkdown and serializeMarkdown', ({ markdown }) => {
    const blocks = parseMarkdown(markdown);
    expect(serializeMarkdown(blocks)).toBe(markdown);
  });

  it('preserves query-string ampersands across 2-pass round-trip without double-escaping to &amp;', () => {
    const original = '[query](https://example.com/?a=1&b=2)';
    const pass1 = serializeMarkdown(parseMarkdown(original));
    expect(pass1).toBe(original);
    const pass2 = serializeMarkdown(parseMarkdown(pass1));
    expect(pass2).toBe(original);
    expect(pass2).not.toContain('&amp;b=2');
  });

  it('does not parse formatting inside inline code backticks', () => {
    const blocks = parseMarkdown('`[not-a-link](https://example.com) **not-bold** *not-italic* ~~not-del~~`');
    expect(blocks[0]?.type).toBe('p');
    expect(blocks[0]?.content).toContain('<code>');
    expect(blocks[0]?.content).not.toContain('<a ');
    expect(blocks[0]?.content).not.toContain('<strong>');
    expect(blocks[0]?.content).not.toContain('<em>');
    expect(blocks[0]?.content).not.toContain('<del>');
    expect(serializeMarkdown(blocks)).toBe(
      '`[not-a-link](https://example.com) **not-bold** *not-italic* ~~not-del~~`',
    );
  });

  it.each([
    'javascript:alert(1)',
    '//evil.example.com/phish',
    '/etc/passwd',
    'data:text/html,<script>alert(1)</script>',
  ])('refuses to convert unsafe link target %s into <a>', (unsafeHref) => {
    const parsed = parseMarkdown(`[点击](${unsafeHref})`);
    expect(parsed[0]?.content).not.toContain('<a ');
    expect(parsed[0]?.content).not.toContain('href=');

    const serialized = serializeMarkdown([
      { id: 'b1', type: 'p', content: `<a href="${unsafeHref}">点击</a>` },
    ]);
    expect(serialized).toBe('点击');
  });

  it('attribute-escapes special characters in safe href and prevents nested <a> links', () => {
    const parsed = parseMarkdown(
      '[外层 [内层](https://inner.example.com)](https://example.com/?a="1"&b=>2)',
    );
    const html = parsed[0]?.content ?? '';
    const anchorCount = (html.match(/<a\b/g) ?? []).length;
    expect(anchorCount).toBeLessThanOrEqual(1);
    if (anchorCount === 1) {
      expect(html).not.toMatch(/<a\b[^>]*>.*<a\b/);
      expect(html).toContain('rel="noopener noreferrer"');
    }

    const escapedHrefBlocks = parseMarkdown('[安全](https://example.com/path?q="quoted")');
    expect(escapedHrefBlocks[0]?.content).not.toContain('href="https://example.com/path?q="quoted""');
  });

  it('preserves raw inline markdown strings when inlineMode is raw', () => {
    const md = '> **粗体** *斜体* ~~删除~~ `code` [链接](https://example.com)';
    const blocks = parseMarkdown(md, { inlineMode: 'raw' });
    expect(blocks[0]?.type).toBe('blockquote');
    expect(blocks[0]?.content).toBe('**粗体** *斜体* ~~删除~~ `code` [链接](https://example.com)');
  });

  it('supports > shortcut in BlockEditor and splits blockquote into paragraph on Enter', () => {
    const onChange = vi.fn();
    const { container } = render(
      React.createElement(BlockEditor, { value: '普通内容', onChange }),
    );
    const editable = container.querySelector('[contenteditable="true"]') as HTMLElement | null;
    expect(editable).not.toBeNull();

    editable!.textContent = '> 引用开头';
    fireEvent.input(editable!);
    expect(onChange).toHaveBeenLastCalledWith('> 引用开头');

    const quoteEl = container.querySelector('[contenteditable="true"]') as HTMLElement | null;
    expect(quoteEl).not.toBeNull();
    fireEvent.keyDown(quoteEl!, { key: 'Enter' });
    expect(onChange.mock.calls.at(-1)?.[0]).toContain('\n');
    const serializedAfterEnter = onChange.mock.calls.at(-1)?.[0] as string;
    expect(serializedAfterEnter.startsWith('> ')).toBe(true);
    expect(serializedAfterEnter.split('\n')[1]?.startsWith('> ')).toBe(false);
  });

  it('renders blockquote (including bare >) and inline tags in ExportMarkdownContent', () => {
    const palette = getExportPalette('emerald', 'light');
    const { container } = render(
      React.createElement(ExportMarkdownContent, {
        markdown: '> 引用行\n>\n包含 *斜体*、~~删除~~、`行内代码` 和 [链接](https://example.com)',
        palette,
      }),
    );

    const quotes = container.querySelectorAll('blockquote');
    expect(quotes.length).toBe(1);
    expect(quotes[0]?.textContent).toContain('引用行');
    expect(container.querySelector('em')?.textContent).toBe('斜体');
    expect(container.querySelector('del')?.textContent).toBe('删除');
    expect(container.querySelector('code')?.textContent).toBe('行内代码');
    const anchor = container.querySelector('a');
    expect(anchor?.getAttribute('href')).toBe('https://example.com');
    expect(anchor?.textContent).toBe('链接');
  });

  it('renders blockquote and inline tags cleanly in HomeJournalCard modal-open preview without raw HTML tags', () => {
    const { container } = render(
      React.createElement(HomeJournalCard, {
        view: {
          value: '> 今日引用\n>\n包含 *斜体*、~~删除~~、`代码`、[链接](https://example.com)',
          chars: 40,
          updatedLabel: '10:00',
        },
        modalOpen: true,
        onChange: vi.fn(),
        onExpand: vi.fn(),
        onExport: vi.fn(),
        onClear: vi.fn(),
        onTemplate: vi.fn(),
      }),
    );

    const preview = screen.getByTestId('home-journal-preview');
    expect(preview.textContent).not.toContain('<em>');
    expect(preview.textContent).not.toContain('<del>');
    expect(preview.textContent).not.toContain('<code>');
    expect(preview.textContent).not.toContain('<a ');
    expect(container.querySelectorAll('blockquote').length).toBeGreaterThanOrEqual(2);
    expect(container.querySelector('em')?.textContent).toBe('斜体');
    expect(container.querySelector('del')?.textContent).toBe('删除');
    expect(container.querySelector('code')?.textContent).toBe('代码');
    expect(container.querySelector('a')?.getAttribute('href')).toBe('https://example.com');
  });
});

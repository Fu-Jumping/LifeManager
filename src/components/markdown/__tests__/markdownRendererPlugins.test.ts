import { describe, expect, it, vi } from 'vitest';
import { toMarkdown } from 'mdast-util-to-markdown';

vi.mock('@mdxeditor/editor', () => {
  const noop = () => ({});
  return {
    AdmonitionDirectiveDescriptor: {},
    codeBlockPlugin: noop,
    codeMirrorPlugin: noop,
    directivesPlugin: noop,
    frontmatterPlugin: noop,
    headingsPlugin: noop,
    imagePlugin: noop,
    linkDialogPlugin: noop,
    linkPlugin: noop,
    listsPlugin: noop,
    quotePlugin: noop,
    tablePlugin: noop,
    thematicBreakPlugin: noop,
  };
});

import {
  normalizeMarkdownForMdxEditor,
  restoreMarkdownAfterMdxSerialize,
} from '../markdownRendererPlugins';
import { sanitizeMarkdownHtml } from '../../../utils/htmlSanitize';

const simulateRoundTrip = (markdown: string): string => {
  const normalized = normalizeMarkdownForMdxEditor(markdown, { preserveComments: true });
  const serialized = toMarkdown({
    type: 'root',
    children: [{ type: 'paragraph', children: [{ type: 'text', value: normalized }] }],
  }).trimEnd();
  return restoreMarkdownAfterMdxSerialize(serialized);
};

describe('LM-027: normalizeMarkdownForMdxEditor / restoreMarkdownAfterMdxSerialize safety', () => {
  it.each([
    '$$\\{1, 2, 3\\}$$',
    '$my\\_var$',
    '$A \\& B$',
    '$$\\[a, b\\]$$',
    '$x \\* y$',
  ])('preserves LaTeX escapes verbatim for %s under direct restore', (formula) => {
    expect(restoreMarkdownAfterMdxSerialize(formula)).toBe(formula);
  });

  it('preserves LaTeX escapes when mdast-util-to-markdown double-escapes backslashes', () => {
    expect(restoreMarkdownAfterMdxSerialize('$$\\\\{1, 2, 3\\\\}$$')).toBe('$$\\{1, 2, 3\\}$$');
    expect(restoreMarkdownAfterMdxSerialize('$my\\\\\\_var$')).toBe('$my\\_var$');
    expect(restoreMarkdownAfterMdxSerialize('$A \\\\& B$')).toBe('$A \\& B$');
    expect(restoreMarkdownAfterMdxSerialize('$$\\\\\\[a, b\\\\]$$')).toBe('$$\\[a, b\\]$$');
  });

  it('keeps user-escaped HTML tags escaped and intact through sanitizeMarkdownHtml', () => {
    const escapedScript = '\\<script\\>alert(1)\\</script\\>';
    const restoredScript = restoreMarkdownAfterMdxSerialize(escapedScript);
    expect(restoredScript).toBe(escapedScript);
    expect(sanitizeMarkdownHtml(restoredScript)).toContain('alert(1)');
    expect(sanitizeMarkdownHtml(restoredScript)).not.toContain('<script>');

    const fromToMarkdown = '\\\\\\<script\\\\>alert(1)\\\\\\</script\\\\>';
    expect(restoreMarkdownAfterMdxSerialize(fromToMarkdown)).toBe(escapedScript);

    const escapedImg = '\\<img src=x\\>';
    expect(restoreMarkdownAfterMdxSerialize(escapedImg)).toBe(escapedImg);
    expect(restoreMarkdownAfterMdxSerialize('\\\\\\<img src=x\\\\>')).toBe(escapedImg);

    const escapedDiv = '\\<div\\>sample\\</div\\>';
    expect(restoreMarkdownAfterMdxSerialize(escapedDiv)).toBe(escapedDiv);
  });

  it('still restores auto-escaped non-HTML bare angle brackets cleanly', () => {
    expect(restoreMarkdownAfterMdxSerialize('Array\\<string>')).toBe('Array<string>');
    expect(restoreMarkdownAfterMdxSerialize('\\<待办>')).toBe('<待办>');
    expect(restoreMarkdownAfterMdxSerialize('x \\< 10')).toBe('x < 10');
  });

  it('does not turn literal ‹!-- text --› into an HTML comment while round-tripping real comments', () => {
    const literalChars = '保留符号 ‹!-- not a comment --› 正文';
    expect(simulateRoundTrip(literalChars)).toBe(literalChars);

    const realComment = '前文 <!-- real comment --> 后文';
    const normalized = normalizeMarkdownForMdxEditor(realComment, { preserveComments: true });
    expect(normalized).not.toContain('<!--');
    expect(restoreMarkdownAfterMdxSerialize(normalized)).toBe(realComment);
  });
});

import '@testing-library/jest-dom';
import { describe, expect, it } from 'vitest';
import { markdownPasteFixtures } from '../markdownPasteFixtures';
import { isMarkdownLikePlainText, markdownPastePolicy } from '../markdownPastePolicy';

describe('markdownPastePolicy', () => {
  it('classifies the shared clipboard fixtures as expected', () => {
    for (const fixture of markdownPasteFixtures) {
      expect(markdownPastePolicy(fixture.input)).toMatchObject(fixture.expected);
    }
  });

  it('recognizes the Markdown-like plain text signals used by common editors and AI tools', () => {
    expect(isMarkdownLikePlainText('# 标题\n\n正文')).toBe(true);
    expect(isMarkdownLikePlainText('- 列表\n- [x] 任务')).toBe(true);
    expect(isMarkdownLikePlainText('| 名称 | 说明 |\n| --- | --- |\n| A | B |')).toBe(true);
    expect(isMarkdownLikePlainText('> [!NOTE]\n> callout')).toBe(true);
    expect(isMarkdownLikePlainText('[[wikilink]]')).toBe(true);
    expect(isMarkdownLikePlainText('普通纯文本')).toBe(false);
  });

  it('keeps HTML clipboard paths on the default browser route even when the plain text looks Markdown-like', () => {
    const decision = markdownPastePolicy({
      plainText: '# 标题\n\n- 列表项',
      htmlText: '<h1>标题</h1><ul><li>列表项</li></ul>',
    });

    expect(decision).toMatchObject({
      shouldIntercept: false,
      shouldAllowDefault: true,
      insertMarkdown: null,
      source: null,
      reason: 'html-path-allowed',
    });
  });
});

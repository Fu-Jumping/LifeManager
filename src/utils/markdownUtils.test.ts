import { describe, it, expect } from 'vitest';
import {
  extractMarkdownImageSources,
  parseMarkdown,
  serializeMarkdown,
  type Block,
} from './markdownUtils';

describe('markdownUtils', () => {
  describe('parseMarkdown', () => {
    it('parses headings', () => {
      const input = '# H1\n## H2\n### H3';
      const blocks = parseMarkdown(input);
      expect(blocks).toHaveLength(3);
      expect(blocks[0].type).toBe('h1');
      expect(blocks[0].content).toBe('H1');
      expect(blocks[1].type).toBe('h2');
      expect(blocks[1].content).toBe('H2');
      expect(blocks[2].type).toBe('h3');
      expect(blocks[2].content).toBe('H3');
    });

    it('parses lists', () => {
      const input = '- Item 1\n* Item 2\n1. Item 3';
      const blocks = parseMarkdown(input);
      expect(blocks).toHaveLength(3);
      expect(blocks[0].type).toBe('ul');
      expect(blocks[0].content).toBe('Item 1');
      expect(blocks[1].type).toBe('ul');
      expect(blocks[1].content).toBe('Item 2');
      expect(blocks[2].type).toBe('ol');
      expect(blocks[2].content).toBe('Item 3');
    });

    it('parses checkboxes', () => {
      const input = '- [ ] Unchecked\n- [x] Checked\n- [X] Uppercase';
      const blocks = parseMarkdown(input);
      expect(blocks).toHaveLength(3);
      expect(blocks[0].type).toBe('checkbox');
      expect(blocks[0].checked).toBe(false);
      expect(blocks[0].content).toBe('Unchecked');
      expect(blocks[1].type).toBe('checkbox');
      expect(blocks[1].checked).toBe(true);
      expect(blocks[1].content).toBe('Checked');
      expect(blocks[2].type).toBe('checkbox');
      expect(blocks[2].checked).toBe(true);
      expect(blocks[2].content).toBe('Uppercase');
    });

    it('normalizes CRLF and CR line endings before splitting blocks', () => {
      const input = '# Title\r\n- [X] Done\r\nParagraph\rLast line';
      const blocks = parseMarkdown(input);
      expect(blocks.map((b) => [b.type, b.content, b.checked])).toEqual([
        ['h1', 'Title', undefined],
        ['checkbox', 'Done', true],
        ['p', 'Paragraph', undefined],
        ['p', 'Last line', undefined],
      ]);
    });

    it('parses images', () => {
      const input = '![Alt](http://example.com/img.png)';
      const blocks = parseMarkdown(input);
      expect(blocks).toHaveLength(1);
      expect(blocks[0].type).toBe('image');
      expect(blocks[0].alt).toBe('Alt');
      expect(blocks[0].src).toBe('http://example.com/img.png');
    });

    it('T04-08: parses angle-bracketed paths with spaces, quoted titles, nested parens, and trailing whitespace', () => {
      const input = [
        '![图1](<C:\\my pic.png>)',
        '![图2](C:\\a.png "note")',
        "  ![图3](<C:\\dir name\\b.png> 'caption')  ",
        '![图4](https://example.com/file_(1).png "t")',
        '![图5](https://example.com/a.png) 后续文字',
      ].join('\n');

      const blocks = parseMarkdown(input);
      expect(blocks).toHaveLength(5);
      expect(blocks[0]).toMatchObject({ type: 'image', alt: '图1', src: 'C:\\my pic.png' });
      expect(blocks[1]).toMatchObject({ type: 'image', alt: '图2', src: 'C:\\a.png' });
      expect(blocks[2]).toMatchObject({ type: 'image', alt: '图3', src: 'C:\\dir name\\b.png' });
      expect(blocks[3]).toMatchObject({ type: 'image', alt: '图4', src: 'https://example.com/file_(1).png' });
      expect(blocks[4].type).toBe('p');
    });

    it('parses bold text inline', () => {
      const input = 'Text with **bold** content';
      const blocks = parseMarkdown(input);
      expect(blocks[0].content).toBe('Text with <strong>bold</strong> content');
    });
    
    it('handles empty input', () => {
      const blocks = parseMarkdown('');
      expect(blocks).toHaveLength(1);
      expect(blocks[0].type).toBe('p');
    });

    it('escapes HTML entities', () => {
      const input = '<script>alert(1)</script>';
      const blocks = parseMarkdown(input);
      expect(blocks[0].content).toBe('&lt;script&gt;alert(1)&lt;/script&gt;');
    });

    it('performance: parses large input quickly', () => {
      const line = '- [ ] Task item with **bold** text\n';
      const input = line.repeat(1000).trim();
      const start = performance.now();
      const blocks = parseMarkdown(input);
      const end = performance.now();
      expect(blocks).toHaveLength(1000);
      expect(end - start).toBeLessThan(100); 
    });

    it('parses GFM tables as structured table blocks and preserves callouts and wikilinks', () => {
      const input = ['> [!NOTE]', 'wikilink: [[未正式支持]]', '| 名称 | 说明 |', '| --- | --- |', '| A | B |'].join('\n');
      const blocks = parseMarkdown(input);

      expect(blocks.map((block) => block.type)).toEqual(['blockquote', 'p', 'table']);
      expect(blocks[0].content).toBe('[!NOTE]');
      expect(blocks[1].content).toBe('wikilink: [[未正式支持]]');
      expect(blocks[2].tableRows).toEqual([
        ['名称', '说明'],
        ['A', 'B'],
      ]);
      expect(serializeMarkdown(blocks)).toContain('wikilink: [[未正式支持]]');
      expect(serializeMarkdown(blocks)).toContain('| 名称 | 说明 |');
    });
  });

  describe('serializeMarkdown', () => {
    it('serializes headings', () => {
      const blocks: Block[] = [
        { id: '1', type: 'h1', content: 'H1' },
        { id: '2', type: 'h2', content: 'H2' },
        { id: '3', type: 'h3', content: 'H3' }
      ];
      expect(serializeMarkdown(blocks)).toBe('# H1\n## H2\n### H3');
    });

    it('serializes lists', () => {
      const blocks: Block[] = [
        { id: '1', type: 'ul', content: 'Item 1' },
        { id: '2', type: 'ol', content: 'Item 2' }
      ];
      expect(serializeMarkdown(blocks)).toBe('- Item 1\n1. Item 2');
    });

    it('serializes checkboxes', () => {
        const blocks: Block[] = [
            { id: '1', type: 'checkbox', content: 'Task', checked: true },
            { id: '2', type: 'checkbox', content: 'Task 2', checked: false }
        ];
        expect(serializeMarkdown(blocks)).toBe('- [x] Task\n- [ ] Task 2');
    });

    it('serializes images', () => {
        const blocks: Block[] = [
            { id: '1', type: 'image', content: '', alt: 'Alt', src: 'url' }
        ];
        expect(serializeMarkdown(blocks)).toBe('![Alt](url)');
    });

    it('serializes bold text', () => {
      const blocks: Block[] = [
        { id: '1', type: 'p', content: 'Text <strong>bold</strong>' },
        { id: '2', type: 'p', content: 'Text <b>bold</b>' }
      ];
      expect(serializeMarkdown(blocks)).toBe('Text **bold**\nText **bold**');
    });

    it('decodes entities without polluting literal <tag> angle brackets into &lt;&gt; on round-trip', () => {
      const blocks: Block[] = [
        { id: '1', type: 'p', content: '&lt;script&gt;alert(1)&lt;/script&gt;' },
        { id: '2', type: 'p', content: 'Array&lt;string&gt; and &lt;div' },
        { id: '3', type: 'p', content: '1 &lt; 2 and &quot;AT&amp;T&quot; &#039;ok&#039;' },
        { id: '4', type: 'p', content: '&gt; [!NOTE]' },
      ];
      expect(serializeMarkdown(blocks)).toBe([
        '<script>alert(1)</script>',
        'Array<string> and <div',
        '1 < 2 and "AT&T" \'ok\'',
        '> [!NOTE]',
      ].join('\n'));
    });

    it('T10-05: preserves inline italic, strikethrough, code, safe links, and avoids double-escaping on round-trip', () => {
      const blocks: Block[] = [
        {
          id: '1',
          type: 'p',
          content: '<em>斜体</em> <i style="x:1">i</i> <del>删</del> <code>fn()</code> <a href="https://example.com">官网</a> <a href="javascript:alert(1)">坏链</a> <span style="font-style: italic">样式斜体</span>',
        },
        {
          id: '2',
          type: 'p',
          content: '<strong><em>粗斜</em></strong>',
        },
      ];
      expect(serializeMarkdown(blocks)).toBe([
        '*斜体* *i* ~~删~~ `fn()` [官网](https://example.com) 坏链 *样式斜体*',
        '***粗斜***',
      ].join('\n'));

      const roundTripped = parseMarkdown('Array&lt;string&gt; &amp; Array\\<number>');
      expect(roundTripped[0]?.content).toBe('Array&amp;lt;string&amp;gt; &amp;amp; Array&lt;number&gt;');
      expect(serializeMarkdown(roundTripped)).toBe('Array&lt;string&gt; &amp; Array<number>');
    });
  });

  describe('extractMarkdownImageSources', () => {
    it('returns local and remote markdown image sources in order', () => {
      const markdown = [
        '![Local](D:\\\\Exports\\\\cover.png)',
        '![File](file:///D:/Exports/journal.png)',
        '![LifeManager](lifemanager-file:///D:/Exports/journal.png)',
        '![Remote](https://example.com/cover.png)',
      ].join('\n');

      expect(extractMarkdownImageSources(markdown)).toEqual([
        'D:\\\\Exports\\\\cover.png',
        'file:///D:/Exports/journal.png',
        'lifemanager-file:///D:/Exports/journal.png',
        'https://example.com/cover.png',
      ]);
    });

    it('returns an empty array for empty markdown', () => {
      expect(extractMarkdownImageSources('')).toEqual([]);
    });

    it('AUD-066: continues scanning after unclosed ![ sequences', () => {
      expect(extractMarkdownImageSources('![unclosed\n![ok](a.png)')).toEqual(['a.png']);
    });
  });

  describe('AUD-066 linear-time serialization', () => {
    it('completes 50,000 <br> tags and 2,000 unclosed <a> tags in < 100ms without backtracking stalls', () => {
      const manyBreaks: Block[] = [{ id: '1', type: 'p', content: `${'<br>'.repeat(50_000)}x${'<br>'.repeat(100)}` }];
      const t0 = performance.now();
      const serializedBreaks = serializeMarkdown(manyBreaks);
      const t1 = performance.now();
      expect(t1 - t0).toBeLessThan(100);
      expect(serializedBreaks.endsWith('x')).toBe(true);
      expect(serializedBreaks.length).toBe(50_001);

      const unclosedLinks: Block[] = [{ id: '2', type: 'p', content: `${'<a href="a">'.repeat(2_000)}x` }];
      const t2 = performance.now();
      const serializedLinks = serializeMarkdown(unclosedLinks);
      const t3 = performance.now();
      expect(t3 - t2).toBeLessThan(100);
      expect(serializedLinks).toBe('x');

      const repeatedLt: Block[] = [{ id: '3', type: 'p', content: `${'<'.repeat(50_000)}>` }];
      const t4 = performance.now();
      const serializedLt = serializeMarkdown(repeatedLt);
      const t5 = performance.now();
      expect(t5 - t4).toBeLessThan(100);
      expect(typeof serializedLt).toBe('string');

      const repeatedAttrQuote: Block[] = [{ id: '4', type: 'p', content: `${'<a href="'.repeat(10_000)}"` }];
      const t6 = performance.now();
      const serializedAttrQuote = serializeMarkdown(repeatedAttrQuote);
      const t7 = performance.now();
      expect(t7 - t6).toBeLessThan(100);
      expect(typeof serializedAttrQuote).toBe('string');
    });
  });
});

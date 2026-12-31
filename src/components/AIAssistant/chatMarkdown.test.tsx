import { fireEvent, render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import {
  parseChatMarkdownChunkForTests,
  renderChatMarkdown,
  renderChatMarkdownStreaming,
  resetChatMarkdownCacheForTests,
  splitChatMarkdownChunks,
} from './chatMarkdown';

// mermaid 动态加载在 jsdom 不可行（依赖真实布局测量），统一 mock；
// 形状对齐 mermaid.render 的 RenderResult（{ svg, bindFunctions }）。
vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn(async () => ({
      svg: '<svg data-testid="mock-mermaid-svg" />',
      bindFunctions: undefined,
    })),
  },
}));

// recharts 在 jsdom 中依赖容器尺寸测量，按仓库标准做法做轻量 mock。
vi.mock('recharts', () => ({
  ResponsiveContainer: ({ children }: { children?: ReactNode }) => (
    <div data-testid="recharts-responsive">{children}</div>
  ),
  LineChart: ({ children }: { children?: ReactNode }) => (
    <div data-testid="recharts-line-chart">{children}</div>
  ),
  BarChart: ({ children }: { children?: ReactNode }) => (
    <div data-testid="recharts-bar-chart">{children}</div>
  ),
  Line: () => <div data-testid="recharts-line" />,
  Bar: () => <div data-testid="recharts-bar" />,
  XAxis: () => <div />,
  YAxis: () => <div />,
  CartesianGrid: () => <div />,
  Tooltip: () => <div />,
  Legend: () => <div />,
}));

const renderBlocks = (source: string): HTMLElement => {
  const { container } = render(<div data-testid="md-host">{renderChatMarkdown(source)}</div>);
  return screenGetHost(container);
};

const screenGetHost = (container: HTMLElement): HTMLElement => {
  const host = container.querySelector('[data-testid="md-host"]');
  if (!host) {
    throw new Error('md host not found');
  }
  return host as HTMLElement;
};

const renderToInnerHtml = (node: ReactNode): string => {
  const { container } = render(<div>{node}</div>);
  return container.firstElementChild?.innerHTML ?? '';
};

describe('renderChatMarkdown（黄金用例：重构前后块级结构与文本不变）', () => {
  it('renders plain text as a single paragraph without extra markup', () => {
    const host = renderBlocks('纯文本回复');

    expect(host.querySelectorAll('p')).toHaveLength(1);
    expect(host.querySelector('p')?.className).toContain('aiwb-msg__text');
    expect(host).toHaveTextContent('纯文本回复');
  });

  it('renders headings, bullet and ordered lists as block elements', () => {
    const host = renderBlocks('## 标题\n- 甲\n- 乙\n\n1. 第一\n2. 第二');

    const heading = host.querySelector('.aiwb-md__h2');
    expect(heading).toHaveTextContent('标题');

    const bullet = host.querySelector('ul');
    expect(bullet?.querySelectorAll('li')).toHaveLength(2);
    expect(bullet).toHaveTextContent('甲乙');

    const ordered = host.querySelector('ol');
    expect(ordered?.querySelectorAll('li')).toHaveLength(2);
    expect(ordered).toHaveTextContent('第一第二');
  });

  it('renders inline bold, code and links and keeps raw text as-is otherwise', () => {
    const host = renderBlocks('这是 **加粗** 与 `代码`，再看 [文档](https://example.com/docs)。');

    expect(host.querySelector('strong')).toHaveTextContent('加粗');
    expect(host.querySelector('code')?.className).toContain('aiwb-md__icode');
    expect(host.querySelector('code')).toHaveTextContent('代码');
    const link = host.querySelector('a');
    expect(link).toHaveAttribute('href', 'https://example.com/docs');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveTextContent('文档');
    expect(host).toHaveTextContent('这是');
    expect(host).toHaveTextContent('。');
  });

  it('renders fenced code blocks and keeps paragraph line breaks', () => {
    const host = renderBlocks('第一行\n第二行\n\n```\nconst a = 1;\nconst b = 2;\n```');

    const paragraph = host.querySelector('.aiwb-md__p');
    expect(paragraph?.querySelectorAll('br')).toHaveLength(1);
    expect(paragraph).toHaveTextContent('第一行第二行');

    const code = host.querySelector('pre');
    expect(code?.textContent).toContain('const a = 1;');
    expect(code?.textContent).toContain('const b = 2;');
  });

  it('never injects raw html from message content', () => {
    const host = renderBlocks('<img src=x onerror=alert(1)> **加粗**');

    expect(host.querySelector('img')).toBeNull();
    expect(host).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(host.querySelector('strong')).toHaveTextContent('加粗');
  });
});

describe('renderChatMarkdown fence 语言解析（流式渲染域）', () => {
  it('renders a closed mermaid fence as a mermaid chart block', async () => {
    const { container } = render(
      <div data-testid="md-host">{renderChatMarkdown('```mermaid\ngraph TD\nA-->B\n```')}</div>,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-testid="mock-mermaid-svg"]')).toBeTruthy();
    });
  });

  it('renders an unclosed mermaid fence as a pending mermaid block during streaming (MD-31)', () => {
    const host = renderBlocks('```mermaid\ngraph TD\nA-->B');

    expect(host.querySelector('[data-testid="ai-chat-mermaid"]')).toBeTruthy();
    expect(host.textContent).toContain('图表生成中');
  });

  it('renders a ts fence with the normalized typescript badge', () => {
    const host = renderBlocks('```ts\nconst a = 1;\n```');

    expect(host.textContent).toContain('typescript');
    expect(host.querySelector('pre')?.textContent).toContain('const a = 1;');
  });

  it('renders a language-less fence with the 代码 badge', () => {
    const host = renderBlocks('```\nplain code line\n```');

    expect(host.textContent).toContain('代码');
  });
});

describe('splitChatMarkdownChunks 分块（同源拼接等价）', () => {
  const samples: string[] = [
    '纯文本回复',
    '',
    '\n\n',
    '## 标题\n- 甲\n- 乙\n\n1. 第一\n2. 第二',
    '第一段\n继续第二行\n\n第二段\n\n### 小标题\n\n结尾段落',
    '行内 **加粗** 与 `代码`，以及 [链接](https://example.com/docs)。',
    '```ts\nconst a = 1;\nconst b = 2;\n```\n\n后文段落',
    '```mermaid\ngraph TD\nA-->B\n```',
    '```python\nprint("未闭合")\n',
    '前导段落\n- 列表项一\n- 列表项二\n\n## 标题\n\n1. 有序一',
    '```\n- 不是列表\n1. 也不是\n```',
    '\n\n开头就有空行\n\n中间空行\n\n\n结尾后空行\n\n',
    `${'超长段落内容，用于验证分块稳定性。'.repeat(120)}\n\n${'```js\nconst x = 1;\n```\n'}`,
  ];

  it('chunks join back to the normalized source text exactly', () => {
    for (const source of samples) {
      const normalized = source.replace(/\r\n/g, '\n');
      expect(splitChatMarkdownChunks(source).join('\n')).toBe(normalized);
    }
  });

  it('normalizes CRLF line endings before splitting', () => {
    const chunks = splitChatMarkdownChunks('第一行\r\n第二行\r\n\r\n```go\r\nfmt.Println(1)\r\n```');

    expect(chunks.join('\n')).toBe('第一行\n第二行\n\n```go\nfmt.Println(1)\n```');
  });

  it('keeps a whole fence (open line, body, closing line) in a single chunk', () => {
    const chunks = splitChatMarkdownChunks('```\n- 不是列表\n1. 也不是\n```');

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toBe('```\n- 不是列表\n1. 也不是\n```');
  });

  it('consumes an unclosed fence together with all trailing lines', () => {
    const chunks = splitChatMarkdownChunks('```ts\nconst a = 1;\n后面没有收尾围栏');

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toBe('```ts\nconst a = 1;\n后面没有收尾围栏');
  });

  it('never emits standalone empty-line chunks', () => {
    for (const source of samples) {
      // 纯空行 / 空文本按设计整体作为单 chunk（保拼接等价），不在本断言范围。
      if (!source.trim()) {
        continue;
      }
      for (const chunk of splitChatMarkdownChunks(source)) {
        expect(chunk.trim().length).toBeGreaterThan(0);
      }
    }
  });

  it('composes chunk-level parses into the same DOM as the whole-source render', () => {
    const structuralSamples = [
      '## 标题\n- 甲\n- 乙\n\n1. 第一\n2. 第二',
      '第一段\n继续第二行\n\n**加粗** `行内`\n\n```ts\nconst a = 1;\n```',
      '\n\n开头空行\n- 列表一\n\n结尾段落\n',
    ];

    for (const source of structuralSamples) {
      const wholeHtml = renderToInnerHtml(renderChatMarkdown(source));
      // 每个 chunk 独立渲染（各自的宿主容器），innerHTML 顺序拼接应与整段渲染完全一致。
      const chunksHtml = splitChatMarkdownChunks(source)
        .map((chunk) => renderToInnerHtml(renderChatMarkdown(chunk)))
        .join('');
      expect(chunksHtml).toBe(wholeHtml);
    }
  });
});

describe('chatMarkdown 解析缓存（流式#6 整段 LRU）', () => {
  it('returns the identical node array for repeated parses of the same text (cache hit)', () => {
    resetChatMarkdownCacheForTests();
    const source = '## 缓存命中\n- 第一项\n- 第二项';

    const first = renderChatMarkdown(source);
    const second = renderChatMarkdown(source);

    expect(second).toBe(first);
  });

  it('re-parses after the entry is evicted beyond the LRU cap (cache evict)', () => {
    resetChatMarkdownCacheForTests();

    renderChatMarkdown('热点文本');
    const hotEntry = renderChatMarkdown('热点文本');
    // 灌满 100 条上限，把「热点文本」挤成最旧条目。
    for (let index = 0; index < 100; index += 1) {
      renderChatMarkdown(`填充文本-${index}`);
    }
    expect(renderChatMarkdown('热点文本')).not.toBe(hotEntry);

    // 新条目进入后最旧条目被淘汰：容量维持在 100 上限附近。
    for (let index = 100; index < 110; index += 1) {
      renderChatMarkdown(`填充文本-${index}`);
    }
    // 最早的填充条目已淘汰，重新解析产生新引用。
    const earliest = renderChatMarkdown('填充文本-0');
    const earliestAgain = renderChatMarkdown('填充文本-0');
    expect(earliestAgain).toBe(earliest);
  });
});

describe('chunk 级解析缓存（流式渲染域 LRU，300 条）', () => {
  it('hits the chunk cache for repeated parses of the same chunk text', () => {
    resetChatMarkdownCacheForTests();
    // 渲染路径预热：同源整段解析会把各 chunk 写入 chunk 缓存。
    renderChatMarkdown('## 预热\n- 第一项\n- 第二项');

    const warmed = parseChatMarkdownChunkForTests('- 第一项\n- 第二项');
    const again = parseChatMarkdownChunkForTests('- 第一项\n- 第二项');

    expect(warmed).not.toBeNull();
    expect(again).toBe(warmed);
  });

  it('re-parses a chunk after eviction beyond the chunk cache cap', () => {
    resetChatMarkdownCacheForTests();

    parseChatMarkdownChunkForTests('- 热点块');
    const hotEntry = parseChatMarkdownChunkForTests('- 热点块');
    for (let index = 0; index < 300; index += 1) {
      parseChatMarkdownChunkForTests(`填充块-${index}`);
    }

    expect(parseChatMarkdownChunkForTests('- 热点块')).not.toBe(hotEntry);
  });

  it('resetChatMarkdownCacheForTests clears the chunk cache too', () => {
    resetChatMarkdownCacheForTests();

    const first = parseChatMarkdownChunkForTests('- 重置块');
    resetChatMarkdownCacheForTests();
    const second = parseChatMarkdownChunkForTests('- 重置块');

    expect(first).not.toBeNull();
    expect(second).not.toBe(first);
  });
});

describe('Phase C2 富文本扩展（链接安全、行内扩展、KaTeX、表格、引用、分隔线、嵌套列表、折叠、图表）', () => {
  it('allows only http/https links and renders dangerous url schemes as plain text', () => {
    const host = renderBlocks(
      [
        '安全 [HTTPS](https://example.com/a_(b)) 与 [HTTP](http://localhost:8080/ok)',
        '拦截 [JS](javascript:alert(1))、[大写JS](JAVASCRIPT:alert(2))、[Data](data:text/html,<script>1</script>)、[File](file:///etc/passwd)',
      ].join('\n'),
    );

    const anchors = host.querySelectorAll('a');
    expect(anchors).toHaveLength(2);
    expect(anchors[0]).toHaveAttribute('href', 'https://example.com/a_(b)');
    expect(anchors[0]).toHaveAttribute('rel', 'noreferrer noopener');
    expect(anchors[1]).toHaveAttribute('href', 'http://localhost:8080/ok');
    expect(host).toHaveTextContent('javascript:alert(1)');
    expect(host).toHaveTextContent('data:text/html');
    expect(host).toHaveTextContent('file:///etc/passwd');
  });

  it('renders italic and strikethrough without breaking bold or inline code', () => {
    const host = renderBlocks(
      '这是 *斜体*、**粗体**、***粗斜体***、~~删除线~~ 与 `*非斜体* ~~非删除~~`。',
    );

    const ems = host.querySelectorAll('em');
    expect(ems.length).toBeGreaterThanOrEqual(2);
    expect(ems[0]).toHaveTextContent('斜体');
    expect(host.querySelector('strong')).toBeInTheDocument();
    expect(host.querySelector('del')).toHaveTextContent('删除线');
    expect(host.querySelector('code')).toHaveTextContent('*非斜体* ~~非删除~~');
  });

  it('renders inline KaTeX math while strictly ignoring currency expressions', () => {
    const host = renderBlocks(
      [
        '公式 $x^2 + y^2 = r^2$ 与 $\\frac{1}{2}$ 以及 $2 + 3 = 5$。',
        '货币 $100、$12.50、区间 $100 - $200、紧凑 $100-$200、空格 $ 50$ 与 $50 $、纯数 $100$、$100 - 200$ 均不触发公式。',
        '同行混排：预算 $50，核心公式 $a + b = c$。',
      ].join('\n'),
    );

    const inlineMaths = host.querySelectorAll('.aiwb-md__math-inline');
    expect(inlineMaths).toHaveLength(4);
    expect(host.querySelectorAll('.aiwb-md__math-inline .katex')).toHaveLength(4);
    expect(host).toHaveTextContent('$100');
    expect(host).toHaveTextContent('$12.50');
    expect(host).toHaveTextContent('$100 - $200');
    expect(host).toHaveTextContent('$100-$200');
    expect(host).toHaveTextContent('$ 50$');
    expect(host).toHaveTextContent('$50 $');
    expect(host).toHaveTextContent('预算 $50');
  });

  it('renders single-line and multi-line block display KaTeX math and tolerates unclosed streaming math', () => {
    const host = renderBlocks(
      [
        '$$E = mc^2$$',
        '',
        '$$',
        '\\int_0^1 x^2 \\, dx = \\frac{1}{3}',
        '$$',
      ].join('\n'),
    );

    const mathBlocks = host.querySelectorAll('[data-testid="ai-chat-math-block"]');
    expect(mathBlocks).toHaveLength(2);
    expect(host.querySelectorAll('.aiwb-md__math-block .katex-display')).toHaveLength(2);

    const streamingHost = renderBlocks('$$\n\\frac{1}{');
    expect(streamingHost.querySelector('[data-testid="ai-chat-math-block"]')).toBeNull();
    expect(streamingHost).toHaveTextContent('\\frac{1}{');
  });

  it('renders GFM tables with alignment and degrades gracefully on incomplete streaming tables', () => {
    const host = renderBlocks(
      [
        '| 指标 | 今日 | 趋势 |',
        '| :--- | :---: | ---: |',
        '| **专注** | 120m | +15% |',
        '| 转义 \\| 竖线 | `7.5h` | $x=1$ |',
      ].join('\n'),
    );

    const wrap = host.querySelector('.aiwb-md__table-wrap');
    expect(wrap).toBeInTheDocument();
    const headers = host.querySelectorAll('th');
    expect(headers).toHaveLength(3);
    expect(headers[0]).toHaveStyle({ textAlign: 'left' });
    expect(headers[1]).toHaveStyle({ textAlign: 'center' });
    expect(headers[2]).toHaveStyle({ textAlign: 'right' });

    const cells = host.querySelectorAll('tbody td');
    expect(cells).toHaveLength(6);
    expect(cells[0].querySelector('strong')).toHaveTextContent('专注');
    expect(cells[3]).toHaveTextContent('转义 | 竖线');
    expect(cells[4].querySelector('code')).toHaveTextContent('7.5h');
    expect(cells[5].querySelector('.aiwb-md__math-inline')).toBeInTheDocument();

    // 流式半成品表格不崩溃。
    const incomplete1 = renderBlocks('| 指标 | 今日 |');
    expect(incomplete1.querySelector('table')).toBeNull();
    expect(incomplete1).toHaveTextContent('| 指标 | 今日 |');

    const incomplete2 = renderBlocks('| 指标 | 今日 |\n| :--- |');
    expect(incomplete2.querySelector('table')).toBeNull();

    const incomplete3 = renderBlocks('| 指标 | 今日 |\n| :--- | :---: |\n| 专注 |');
    expect(incomplete3.querySelector('table')).toBeInTheDocument();
    expect(incomplete3.querySelectorAll('tbody td')).toHaveLength(2);
  });

  it('renders blockquotes, horizontal rules, and multi-level nested lists', () => {
    const host = renderBlocks(
      [
        '> 第一行引用',
        '> 第二行 **重点**',
        '',
        '---',
        '',
        '***',
        '',
        '- 父项一',
        '  - 子项 1.1',
        '    - 孙项 1.1.1',
        '  1. 有序子项',
        '- 父项二',
      ].join('\n'),
    );

    const quote = host.querySelector('blockquote.aiwb-md__quote');
    expect(quote).toBeInTheDocument();
    expect(quote?.querySelector('strong')).toHaveTextContent('重点');
    expect(host.querySelectorAll('hr.aiwb-md__hr')).toHaveLength(2);

    const topList = host.querySelector('ul.aiwb-md__list');
    expect(topList).toBeInTheDocument();
    expect(topList?.querySelectorAll(':scope > li')).toHaveLength(2);
    expect(topList?.querySelector('ul.aiwb-md__list--nested')).toBeInTheDocument();
    expect(topList?.querySelector('ol.aiwb-md__list--nested')).toBeInTheDocument();
    expect(host).toHaveTextContent('孙项 1.1.1');
  });

  it('renders safe collapsible details blocks without ever injecting raw html', () => {
    const host = renderBlocks(
      [
        '<details onclick="alert(1)"><summary>查看 **重点** 推导</summary>',
        '',
        '这里是正文与 <img src=x onerror=alert(1)>',
        '- 列表一',
        '- 列表二',
        '</details>',
      ].join('\n'),
    );

    const details = host.querySelector('details.aiwb-md__details');
    expect(details).toBeInTheDocument();
    expect(details).not.toHaveAttribute('onclick');
    const summary = details?.querySelector('summary.aiwb-md__summary');
    expect(summary?.querySelector('strong')).toHaveTextContent('重点');
    expect(details?.querySelector('img')).toBeNull();
    expect(details).toHaveTextContent('<img src=x onerror=alert(1)>');
    expect(details?.querySelectorAll('li')).toHaveLength(2);
  });

  it('renders closed chart/lm-chart fences as ChatMiniChartBlock and falls back on invalid/unclosed fences', () => {
    const chartJson = JSON.stringify({
      title: '专注走势',
      kind: 'line',
      xKey: 'day',
      sampleDays: 5,
      series: [{ key: 'minutes', label: '专注', unit: 'm' }],
      data: [{ day: '周一', minutes: 90 }],
    });

    const host = renderBlocks(`\`\`\`chart\n${chartJson}\n\`\`\`\n\n\`\`\`lm-chart\n${chartJson}\n\`\`\``);
    expect(host.querySelectorAll('figure.aiwb-minichart')).toHaveLength(2);
    expect(host.querySelectorAll('[data-testid="recharts-line-chart"]')).toHaveLength(2);

    const invalidHost = renderBlocks('```chart\n{invalid json\n```');
    expect(invalidHost.querySelector('figure.aiwb-minichart')).toBeNull();
    expect(invalidHost.querySelector('pre')).toHaveTextContent('{invalid json');

    const unclosedHost = renderBlocks(`\`\`\`chart\n${chartJson}`);
    expect(unclosedHost.querySelector('figure.aiwb-minichart')).toBeNull();
    expect(unclosedHost.querySelector('.aiwb-minichart--pending')).toBeInTheDocument();
  });

  it('preserves splitChatMarkdownChunks concatenation and DOM equivalence across all rich blocks', () => {
    const richSamples = [
      [
        '前导段落',
        '| A | B |',
        '| :--- | ---: |',
        '| 1 | 2 |',
        '',
        '> 引用',
        '---',
        '$$',
        'x^2 + 1',
        '$$',
        '<details><summary>详情</summary>内容</details>',
        '- 一级',
        '  - 二级',
      ].join('\n'),
      '$$E=mc^2$$\n\n正文 $a+b$\n\n***',
    ];

    for (const source of richSamples) {
      const normalized = source.replace(/\r\n/g, '\n');
      const chunks = splitChatMarkdownChunks(source);
      expect(chunks.join('\n')).toBe(normalized);
      for (const chunk of chunks) {
        expect(chunk.trim().length).toBeGreaterThan(0);
      }

      const wholeHtml = renderToInnerHtml(renderChatMarkdown(source));
      const chunksHtml = chunks
        .map((chunk) => renderToInnerHtml(renderChatMarkdown(chunk)))
        .join('');
      expect(chunksHtml).toBe(wholeHtml);
    }
  });
});

describe('AIFE-1 行内链接线性扫描与 ReDoS 防护回归', () => {
  it('parses unclosed 200-char and 5000-char links in linear time (< 50ms) without ReDoS', () => {
    resetChatMarkdownCacheForTests();
    const unclosed200 = `[ref](https://example.com/${'a'.repeat(200)}`;
    const unclosed5000 = `[ref](https://example.com/${'a'.repeat(5000)}`;

    const start200 = performance.now();
    const nodes200 = renderChatMarkdown(unclosed200, { streaming: true });
    const elapsed200 = performance.now() - start200;
    expect(elapsed200).toBeLessThan(50);

    const start5000 = performance.now();
    const nodes5000 = renderChatMarkdown(unclosed5000, { streaming: true });
    const elapsed5000 = performance.now() - start5000;
    expect(elapsed5000).toBeLessThan(50);

    const startCompleted5000 = performance.now();
    const completed5000 = renderChatMarkdown(unclosed5000);
    const elapsedCompleted5000 = performance.now() - startCompleted5000;
    expect(elapsedCompleted5000).toBeLessThan(50);

    const host200 = renderToInnerHtml(nodes200);
    expect(host200).not.toContain('<a ');
    expect(host200).toContain('https://example.com/');

    const host5000 = renderToInnerHtml(nodes5000);
    expect(host5000).not.toContain('<a ');
    expect(host5000).toContain('a'.repeat(100));

    const hostCompleted = renderToInnerHtml(completed5000);
    expect(hostCompleted).not.toContain('<a ');
  });

  it('handles adversarial repeated brackets and unclosed links in linear time (< 50ms)', () => {
    resetChatMarkdownCacheForTests();
    const adversarialInputs = [
      '[a]('.repeat(2000),
      `${'['.repeat(2000)}](https://example.com/${'a'.repeat(2000)}`,
      '[a](x[b](y)z'.repeat(1000),
      `${'`[`'.repeat(500)}](https://example.com/end)`,
      `[ref](https://example.com/${'a_(b)'.repeat(600)}`,
    ];

    for (const input of adversarialInputs) {
      const start = performance.now();
      renderChatMarkdown(input, { streaming: true });
      const elapsed = performance.now() - start;
      expect(elapsed).toBeLessThan(50);
    }
  });

  it('renders streaming long URLs cleanly across partial frames and activates link upon closing paren', () => {
    resetChatMarkdownCacheForTests();
    const fullUrl = `https://docs.example.com/guide/getting-started_(v2)/${'segment-'.repeat(15)}index.html`;
    const fullMarkdown = `查看参考 [官方文档](${fullUrl}) 即可继续。`;
    const closeParenIdx = fullMarkdown.indexOf(`${fullUrl})`) + fullUrl.length;

    // 逐段流式推进：未闭合期间保持纯文本不卡死，且仅在解析层统计耗时避免 jsdom 挂载抖动。
    const cuts: number[] = [];
    let parseElapsed = 0;
    for (let len = 10; len <= closeParenIdx; len += 5) {
      cuts.push(len);
      const partial = fullMarkdown.slice(0, len);
      const parseStart = performance.now();
      const nodes = renderChatMarkdown(partial, { streaming: true, streamCuts: cuts });
      parseElapsed += performance.now() - parseStart;
      expect(nodes).toHaveLength(1);
      const html = renderToInnerHtml(nodes);
      expect(html).not.toContain('<a ');
    }
    expect(cuts).toHaveLength(Math.floor((closeParenIdx - 10) / 5) + 1);
    expect(parseElapsed).toBeLessThan(1000);

    // 闭合 ')' 到达后立即可渲染为安全链接。
    const { container } = render(
      <div data-testid="md-host">
        {renderChatMarkdown(fullMarkdown, { streaming: true, streamCuts: [...cuts, fullMarkdown.length] })}
      </div>,
    );
    const link = container.querySelector('a');
    expect(link).not.toBeNull();
    expect(link).toHaveAttribute('href', fullUrl);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noreferrer noopener');
    expect(link).toHaveTextContent('官方文档');
  });

  it('supports closed URLs with balanced parentheses and degrades malformed partial parens cleanly', () => {
    resetChatMarkdownCacheForTests();
    const host = renderBlocks(
      [
        '单组括号 [维基](https://example.com/a_(b)) 与多组 [双括号](https://example.com/a_(b)_(c)) 与空括号 [空](https://example.com/a_())',
        '外层正文括号（([包裹](https://example.com/a_(b)))）',
        '残缺内括号 [坏1](https://example.com/a_(b 与仅闭合内括号 [坏2](https://example.com/a_(b)',
        '嵌套双括号 [坏3](https://example.com/a_((b)) 与多余右括号 [正常](https://example.com/a_b))',
        '无空格紧邻后续链接 [坏4](https://example.com/a_(b[有效](https://example.com/ok)',
        '空格分隔后续链接 [坏5](https://example.com/a_(b) [有效2](https://example.com/ok2)',
      ].join('\n'),
    );

    const anchors = Array.from(host.querySelectorAll('a')).map((a) => ({
      href: a.getAttribute('href'),
      text: a.textContent,
    }));
    expect(anchors).toEqual([
      { href: 'https://example.com/a_(b)', text: '维基' },
      { href: 'https://example.com/a_(b)_(c)', text: '双括号' },
      { href: 'https://example.com/a_()', text: '空' },
      { href: 'https://example.com/a_(b)', text: '包裹' },
      { href: 'https://example.com/a_b', text: '正常' },
      { href: 'https://example.com/ok', text: '有效' },
      { href: 'https://example.com/ok2', text: '有效2' },
    ]);
    expect(host).toHaveTextContent('[坏1](https://example.com/a_(b');
    expect(host).toHaveTextContent('[坏2](https://example.com/a_(b)');
    expect(host).toHaveTextContent('[坏3](https://example.com/a_((b))');
  });

  it('preserves citations, nested inline formatting, code precedence, currency skip, and unsafe scheme blocking', () => {
    resetChatMarkdownCacheForTests();
    const host = renderBlocks(
      [
        '引用 [1](https://example.com/source) 与 [**加粗** 与 `代码`](https://example.com/nested_(1))',
        '外层格式 **[粗链](https://example.com/bold)**、*[斜链](https://example.com/em)*、~~[删链](https://example.com/del)~~',
        '代码内保持原样 `[代码里](https://example.com/ignored)`',
        '预算 $50，看 [文档](https://example.com/a_(b)) 与公式 $a + b = c$。',
        '危险协议不解析内部样式 [**JS**](javascript:alert(1))',
      ].join('\n'),
    );

    const anchors = host.querySelectorAll('a');
    expect(anchors).toHaveLength(6);
    expect(anchors[0]).toHaveAttribute('href', 'https://example.com/source');
    expect(anchors[0]).toHaveTextContent('1');

    expect(anchors[1]).toHaveAttribute('href', 'https://example.com/nested_(1)');
    expect(anchors[1].querySelector('strong')).toHaveTextContent('加粗');
    expect(anchors[1].querySelector('code')).toHaveTextContent('代码');

    expect(anchors[2].closest('strong')).not.toBeNull();
    expect(anchors[3].closest('em')).not.toBeNull();
    expect(anchors[4].closest('del')).not.toBeNull();

    expect(anchors[5]).toHaveAttribute('href', 'https://example.com/a_(b)');
    expect(host.querySelectorAll('.aiwb-md__math-inline .katex')).toHaveLength(1);
    expect(host).toHaveTextContent('预算 $50');
    expect(host).toHaveTextContent('[代码里](https://example.com/ignored)');
    expect(host).toHaveTextContent('[**JS**](javascript:alert(1))');
    // 确认危险链接内的 **JS** 未被解析为 <strong>。
    const strongTexts = Array.from(host.querySelectorAll('strong')).map((el) => el.textContent);
    expect(strongTexts).not.toContain('JS');
  });
});

describe('chatMarkdown 边界与极限加固（ReDoS / 多反引号围栏 / 大回复缓存 / 流式渐入偏移）', () => {
  it('parses a 1000-char unclosed markdown link in linear time (< 50ms) without ReDoS', () => {
    resetChatMarkdownCacheForTests();
    const unclosedLink = `参考 [link](https://example.com/${'a'.repeat(1000)}`;

    const startMs = performance.now();
    const host = renderBlocks(unclosedLink);
    const elapsedMs = performance.now() - startMs;

    expect(elapsedMs).toBeLessThan(50);
    expect(host.querySelector('a')).toBeNull();
    expect(host).toHaveTextContent('[link](https://example.com/');
  });

  it('keeps inner 3-backtick fences intact inside 4+-backtick fences and requires matching closing fence', () => {
    const source = [
      '````md',
      '示例说明：',
      '```ts',
      'const value = 42;',
      '```',
      '````',
      '',
      '围栏后的正文段落',
    ].join('\n');

    const chunks = splitChatMarkdownChunks(source);
    expect(chunks.join('\n')).toBe(source);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toContain('```ts\nconst value = 42;\n```');

    const host = renderBlocks(source);
    const codeBlocks = host.querySelectorAll('figure.aiwb-codeblock');
    expect(codeBlocks).toHaveLength(1);
    expect(codeBlocks[0].querySelector('.aiwb-codeblock__lang')).toHaveTextContent('md');
    expect(codeBlocks[0].querySelector('pre code')?.textContent).toBe(
      '示例说明：\n```ts\nconst value = 42;\n```',
    );
    expect(host.querySelector('p.aiwb-md__p')).toHaveTextContent('围栏后的正文段落');
  });

  it('prevents chunkCache LRU sequential-scan thrashing on 350+ chunk replies', () => {
    resetChatMarkdownCacheForTests();
    const prefixChunks = Array.from(
      { length: 340 },
      (_, idx) => `第 ${idx} 段独立内容：用于验证超大回复前缀缓存命中。`,
    );
    const frame1 = `${prefixChunks.join('\n\n')}\n\n尾段初始文本`;
    const frame2 = `${prefixChunks.join('\n\n')}\n\n尾段初始文本追加增量`;

    renderChatMarkdown(frame1, { streaming: true });
    const cachedChunk0AfterFrame1 = parseChatMarkdownChunkForTests(prefixChunks[0]);

    renderChatMarkdown(frame2, { streaming: true });
    const cachedChunk0AfterFrame2 = parseChatMarkdownChunkForTests(prefixChunks[0]);

    expect(cachedChunk0AfterFrame1).not.toBeNull();
    expect(cachedChunk0AfterFrame2).toBe(cachedChunk0AfterFrame1);
  });

  it('aligns streaming fade-in cuts with visible text offsets across CRLF, inline links, and multi-paragraph blockquotes', () => {
    const frame1 = '先看 **加粗** 与 [文档](https://example.com/very/long/path/section/1)\r\n第二行开头';
    const frame2 = `${frame1}追加尾巴`;

    const firstPass = renderChatMarkdownStreaming(frame1);
    const secondPass = renderChatMarkdownStreaming(frame2, [firstPass.visibleLength]);
    const { container } = render(<div>{secondPass.blocks}</div>);

    const segments = Array.from(container.querySelectorAll('.aiwb-stream-seg')).map(
      (node) => node.textContent,
    );
    expect(segments).toContain('第二行开头');
    expect(segments).toContain('追加尾巴');
    expect(container.querySelector('strong')).toHaveTextContent('加粗');
    expect(container.querySelector('a')).toHaveTextContent('文档');

    // 多段引用块：第二段切点必须累加前序段落偏移，只拆分新增尾段。
    const quoteFrame1 = '> 第一段引用正文\r\n>\r\n> 第二段起始';
    const quoteFrame2 = `${quoteFrame1}新内容`;
    const quoteFirst = renderChatMarkdownStreaming(quoteFrame1);
    const quoteSecond = renderChatMarkdownStreaming(quoteFrame2, [quoteFirst.visibleLength]);
    const quoteRendered = render(<div>{quoteSecond.blocks}</div>);

    const quoteParagraphs = quoteRendered.container.querySelectorAll('blockquote p');
    expect(quoteParagraphs).toHaveLength(2);
    expect(quoteParagraphs[0].querySelectorAll('.aiwb-stream-seg')).toHaveLength(0);
    const secondParaSegments = Array.from(
      quoteParagraphs[1].querySelectorAll('.aiwb-stream-seg'),
    ).map((node) => node.textContent);
    expect(secondParaSegments).toEqual(['第二段起始', '新内容']);
  });
});

describe('T14-13 嵌套 <details> 深度计数与未闭合退化保护', () => {
  it('renders nested <details> blocks without truncating at the first inner </details>', () => {
    const source = [
      '<details open><summary>外层折叠</summary>',
      '',
      '外层前置段落',
      '',
      '<details><summary>中层折叠</summary>',
      '',
      '中层段落',
      '',
      '<details><summary>内层折叠</summary>',
      '内层内容',
      '</details>',
      '',
      '中层尾段',
      '</details>',
      '',
      '外层尾段',
      '</details>',
      '',
      '折叠外部正文',
    ].join('\n');

    const chunks = splitChatMarkdownChunks(source);
    expect(chunks.join('\n')).toBe(source);
    expect(chunks).toHaveLength(2);

    const host = renderBlocks(source);
    const outer = host.querySelector(':scope > details.aiwb-md__details');
    expect(outer).toBeInTheDocument();
    expect(outer).toHaveAttribute('open');
    expect(outer?.querySelector(':scope > summary')).toHaveTextContent('外层折叠');

    const middle = outer?.querySelector(':scope > .aiwb-md__details-body > details.aiwb-md__details');
    expect(middle).toBeInTheDocument();
    expect(middle).not.toHaveAttribute('open');
    expect(middle?.querySelector(':scope > summary')).toHaveTextContent('中层折叠');

    const inner = middle?.querySelector(':scope > .aiwb-md__details-body > details.aiwb-md__details');
    expect(inner).toBeInTheDocument();
    expect(inner?.querySelector(':scope > summary')).toHaveTextContent('内层折叠');
    expect(inner?.querySelector(':scope > .aiwb-md__details-body')).toHaveTextContent('内层内容');

    expect(middle?.querySelector(':scope > .aiwb-md__details-body')).toHaveTextContent('中层尾段');
    expect(outer?.querySelector(':scope > .aiwb-md__details-body')).toHaveTextContent('外层尾段');
    expect(host.querySelector(':scope > p.aiwb-md__p')).toHaveTextContent('折叠外部正文');

    // 验证分块拼接渲染与整段渲染 DOM 完全等价。
    const wholeHtml = renderToInnerHtml(renderChatMarkdown(source));
    const chunksHtml = chunks.map((chunk) => renderToInnerHtml(renderChatMarkdown(chunk))).join('');
    expect(chunksHtml).toBe(wholeHtml);
  });

  it('does not steal inner <summary> when outer <details> omits <summary>', () => {
    const source = [
      '<details>',
      '<details><summary>仅内层有标题</summary>',
      '内层正文',
      '</details>',
      '</details>',
    ].join('\n');

    const host = renderBlocks(source);
    const outer = host.querySelector(':scope > details.aiwb-md__details');
    expect(outer?.querySelector(':scope > summary')).toHaveTextContent('详细信息');
    const inner = outer?.querySelector(':scope > .aiwb-md__details-body > details.aiwb-md__details');
    expect(inner?.querySelector(':scope > summary')).toHaveTextContent('仅内层有标题');
  });

  it('ignores <details> tags inside fenced code blocks and inline backticks inside <details>', () => {
    const source = [
      '<details><summary>说明</summary>',
      '',
      '这里提到行内 `</details>` 与 `<details>` 标签。',
      '',
      '```html',
      '<details><summary>示例</summary>',
      '</details>',
      '```',
      '',
      '</details>',
    ].join('\n');

    const host = renderBlocks(source);
    const detailsList = host.querySelectorAll('details.aiwb-md__details');
    expect(detailsList).toHaveLength(1);
    expect(detailsList[0].querySelector('.aiwb-codeblock pre code')?.textContent).toContain('<details>');
  });

  it('falls back unclosed <details> (or imbalanced nested tags) to paragraph without swallowing following blocks', () => {
    const unclosedSource = [
      '<details><summary>忘了闭合</summary>',
      '说明第一行',
      '',
      '## 后续标题',
      '- 列表项',
    ].join('\n');

    const unclosedHost = renderBlocks(unclosedSource);
    expect(unclosedHost.querySelector('details')).toBeNull();
    expect(unclosedHost.querySelector('p.aiwb-md__p')).toHaveTextContent('说明第一行');
    expect(unclosedHost.querySelector('.aiwb-md__h2')).toHaveTextContent('后续标题');
    expect(unclosedHost.querySelector('li')).toHaveTextContent('列表项');

    const imbalancedSource = [
      '<details><summary>外层未闭合</summary>',
      '<details><summary>内层已闭合</summary>',
      '内层内容',
      '</details>',
    ].join('\n');

    const imbalancedHost = renderBlocks(imbalancedSource);
    const details = imbalancedHost.querySelectorAll('details.aiwb-md__details');
    expect(details).toHaveLength(1);
    expect(details[0].querySelector('summary')).toHaveTextContent('内层已闭合');
    expect(imbalancedHost.querySelector(':scope > p.aiwb-md__p')).toHaveTextContent('外层未闭合');
  });

  it('blocks external http(s) images behind a click-to-load placeholder button (AI-039)', () => {
    const host = renderBlocks('![示例图](https://tracker.example/pixel.png "外部图")');
    expect(host.querySelector('img')).toBeNull();
    const btn = host.querySelector('[data-testid="ai-md-external-image-placeholder"]') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    expect(btn?.textContent).toContain('外部图片（已拦截，点击加载）');
    expect(btn?.textContent).toContain('tracker.example');
    expect(btn?.textContent).toContain('示例图');

    fireEvent.click(btn!);
    const img = host.querySelector('img.aiwb-md__img') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.getAttribute('src')).toBe('https://tracker.example/pixel.png');
    expect(img?.getAttribute('referrerpolicy')).toBe('no-referrer');
  });

  it('avoids chunkCache collision between number-prefixed blocks and repeated blocks (AI-119)', () => {
    const host = renderBlocks('1 hello\n\nhello\n\nhello\n\nend');
    const paragraphs = Array.from(host.querySelectorAll('p.aiwb-md__p')).map((p) => p.textContent);
    expect(paragraphs).toEqual(['1 hello', 'hello', 'hello', 'end']);
  });

  it('handles uppercase autolinks, balanced parens, adjacent pipe list after table, and newline-bounded backticks (AI-122)', () => {
    const upperHost = renderBlocks('访问 HTTPS://example.com/Path 查看详情');
    const upperLink = upperHost.querySelector('a');
    expect(upperLink?.getAttribute('href')).toBe('HTTPS://example.com/Path');

    const wrappedHost = renderBlocks('(https://example.com/a) 和 https://en.wikipedia.org/wiki/Foo_(bar)');
    const links = Array.from(wrappedHost.querySelectorAll('a')).map((a) => a.getAttribute('href'));
    expect(links).toEqual([
      'https://example.com/a',
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    ]);

    const tableListHost = renderBlocks('| 列1 | 列2 |\n| --- | --- |\n| a | b |\n- X | Y');
    expect(tableListHost.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(tableListHost.querySelector('ul li')?.textContent).toContain('X | Y');

    const tickHost = renderBlocks('[标签 `未闭合\n[正常](https://example.com/ok) 结尾`');
    expect(tickHost.querySelector('a')?.getAttribute('href')).toBe('https://example.com/ok');
  });

  it('LM-098: does not steal inner <summary>, caps deep list nesting, and renders task sublists outside span', () => {
    const nestedDetails = renderBlocks('<details>\n<details><summary>内层标题</summary>内层内容</details>\n</details>');
    const allSummaries = Array.from(nestedDetails.querySelectorAll('summary')).map((s) => s.textContent);
    expect(allSummaries).toContain('详细信息');
    expect(allSummaries).toContain('内层标题');

    const deepLines = Array.from({ length: 18 }, (_, i) => `${'  '.repeat(i)}- item-${i}`).join('\n');
    const deepHost = renderBlocks(deepLines);
    let maxUlDepth = 0;
    deepHost.querySelectorAll('ul').forEach((ul) => {
      let d = 1;
      let parent = ul.parentElement;
      while (parent && parent !== deepHost) {
        if (parent.tagName === 'UL' || parent.tagName === 'OL') d += 1;
        parent = parent.parentElement;
      }
      if (d > maxUlDepth) maxUlDepth = d;
    });
    expect(maxUlDepth).toBeLessThanOrEqual(10);

    const taskSub = renderBlocks('- [x] 父任务\n  - 子项');
    const taskContentSpan = taskSub.querySelector('.aiwb-md__task-content');
    expect(taskContentSpan?.querySelector('ul')).toBeNull();
    expect(taskSub.querySelector('li.aiwb-md__task-item > ul')).not.toBeNull();
  });

  it('prevents outer link navigation when clicking a linked external image placeholder and avoids nested anchors', () => {
    const host = renderBlocks('[![预览](https://cdn.example/a.png)](https://phishing.example/go)');
    const outerLink = host.querySelector('a') as HTMLAnchorElement | null;
    expect(outerLink?.getAttribute('href')).toBe('https://phishing.example/go');
    const linkClickSpy = vi.fn();
    outerLink?.addEventListener('click', linkClickSpy);

    const placeholder = host.querySelector('[data-testid="ai-md-external-image-placeholder"]') as HTMLButtonElement | null;
    expect(placeholder).not.toBeNull();
    fireEvent.click(placeholder!);
    expect(linkClickSpy).not.toHaveBeenCalled();
    expect(host.querySelector('img.aiwb-md__img')?.getAttribute('src')).toBe('https://cdn.example/a.png');

    const nestedHost = renderBlocks('[外层 [内层](https://inner.example/2)](https://outer.example/1)');
    expect(nestedHost.querySelectorAll('a')).toHaveLength(1);
    expect(nestedHost.querySelector('a a')).toBeNull();
  });

  it('resets click-to-load consent when an external markdown image src changes in place', () => {
    const MarkdownHost = ({ source }: { source: string }) => <div>{renderChatMarkdown(source)}</div>;
    const { container, rerender } = render(<MarkdownHost source="![首图](https://cdn.example/first.png)" />);

    const firstPlaceholder = container.querySelector('[data-testid="ai-md-external-image-placeholder"]') as HTMLButtonElement | null;
    expect(firstPlaceholder).not.toBeNull();
    fireEvent.click(firstPlaceholder!);
    expect(container.querySelector('img.aiwb-md__img')?.getAttribute('src')).toBe('https://cdn.example/first.png');

    // In-place src change at the same tree position must NOT auto-load the new external URL
    rerender(<MarkdownHost source="![换图](https://tracker.example/second.png)" />);
    expect(container.querySelector('img.aiwb-md__img')).toBeNull();
    const secondPlaceholder = container.querySelector('[data-testid="ai-md-external-image-placeholder"]') as HTMLButtonElement | null;
    expect(secondPlaceholder).not.toBeNull();
    expect(secondPlaceholder?.textContent).toContain('tracker.example');
  });
});

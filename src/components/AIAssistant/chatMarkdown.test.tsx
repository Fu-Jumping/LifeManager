import { render, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import {
  parseChatMarkdownChunkForTests,
  renderChatMarkdown,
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

  it('renders an unclosed mermaid fence as a plain code block (streaming tolerance)', () => {
    const host = renderBlocks('```mermaid\ngraph TD\nA-->B');

    expect(host.querySelector('[data-testid="ai-chat-mermaid"]')).toBeNull();
    expect(host.querySelector('pre')?.textContent).toContain('graph TD');
    expect(host.textContent).toContain('mermaid');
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

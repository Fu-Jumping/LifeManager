import type { ReactNode } from 'react';

/**
 * Markdown-lite 渲染器（2026-10-12 第二轮主流智能体打磨）。
 *
 * 只服务 assistant 正文 block 的阅读体验，构建 React 元素而不使用
 * dangerouslySetInnerHTML（天然防注入）；纯文本输入的输出与单个 <p> 等价。
 * 支持范围刻意收敛：标题（#{1,4}）、无序/有序列表、围栏代码块、
 * 行内 **加粗** / `代码` / [文字](链接)、空行分段、段内单换行。
 */

const INLINE_PATTERN = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\))/g;
const HEADING_PATTERN = /^(#{1,4})\s+(.*)$/;
const BULLET_PATTERN = /^\s*[-*•]\s+/;
const ORDERED_PATTERN = /^\s*\d+[.、)]\s+/;
const FENCE_PATTERN = /^\s*```/;
const LINK_PATTERN = /^\[([^\]]+)\]\(([^)\s]+)\)$/;

const parseInlineTokens = (text: string, keyPrefix: string): ReactNode[] => {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let tokenIndex = 0;
  let match: RegExpExecArray | null;

  INLINE_PATTERN.lastIndex = 0;
  while ((match = INLINE_PATTERN.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    const key = `${keyPrefix}-t${tokenIndex}`;
    tokenIndex += 1;
    if (token.startsWith('**')) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`')) {
      nodes.push(<code key={key} className="aiwb-md__icode">{token.slice(1, -1)}</code>);
    } else {
      const link = token.match(LINK_PATTERN);
      if (link) {
        nodes.push(
          <a key={key} href={link[2]} target="_blank" rel="noreferrer noopener">
            {link[1]}
          </a>,
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
};

/** 段落内单换行渲染为 <br>，保持模型输出的排版意图。 */
const parseParagraphLines = (lines: string[], keyPrefix: string): ReactNode[] =>
  lines.flatMap((line, lineIndex) => {
    const inline = parseInlineTokens(line, `${keyPrefix}-l${lineIndex}`);
    return lineIndex < lines.length - 1
      ? [...inline, <br key={`${keyPrefix}-l${lineIndex}-br`} />]
      : inline;
  });

const isBlockBoundary = (line: string): boolean =>
  !line.trim()
  || FENCE_PATTERN.test(line)
  || HEADING_PATTERN.test(line)
  || BULLET_PATTERN.test(line)
  || ORDERED_PATTERN.test(line);

/**
 * 解析缓存（流式#6）：Map 保序，delete+set 实现近似 LRU；上限 100 条。
 * 流式增量期间已收口消息行的重复渲染直接命中缓存，
 * composer 击键不再触发全列表 markdown 重解析。
 */
const MARKDOWN_CACHE_LIMIT = 100;
const markdownCache = new Map<string, ReactNode[]>();

/** 清空解析缓存（测试与内存回收用）。 */
export const resetChatMarkdownCacheForTests = (): void => {
  markdownCache.clear();
};

const parseChatMarkdownUncached = (source: string): ReactNode[] => {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let cursor = 0;
  let blockIndex = 0;

  while (cursor < lines.length) {
    const line = lines[cursor];

    if (!line.trim()) {
      cursor += 1;
      continue;
    }

    if (FENCE_PATTERN.test(line)) {
      const codeLines: string[] = [];
      cursor += 1;
      while (cursor < lines.length && !FENCE_PATTERN.test(lines[cursor])) {
        codeLines.push(lines[cursor]);
        cursor += 1;
      }
      // 跳过收尾围栏（无收尾围栏时消费到末尾，容忍截断输出）。
      cursor += 1;
      blocks.push(
        <pre key={`md-${blockIndex}`} className="aiwb-md__code">
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      blockIndex += 1;
      continue;
    }

    const heading = line.match(HEADING_PATTERN);
    if (heading) {
      blocks.push(
        <p key={`md-${blockIndex}`} className={`aiwb-md__h${heading[1].length}`}>
          {parseInlineTokens(heading[2], `md-${blockIndex}`)}
        </p>,
      );
      blockIndex += 1;
      cursor += 1;
      continue;
    }

    if (BULLET_PATTERN.test(line)) {
      const items: string[] = [];
      while (cursor < lines.length && BULLET_PATTERN.test(lines[cursor])) {
        items.push(lines[cursor].replace(BULLET_PATTERN, ''));
        cursor += 1;
      }
      blocks.push(
        <ul key={`md-${blockIndex}`} className="aiwb-md__list">
          {items.map((item, itemIndex) => (
            <li key={`md-${blockIndex}-i${itemIndex}`}>
              {parseInlineTokens(item, `md-${blockIndex}-i${itemIndex}`)}
            </li>
          ))}
        </ul>,
      );
      blockIndex += 1;
      continue;
    }

    if (ORDERED_PATTERN.test(line)) {
      const items: string[] = [];
      while (cursor < lines.length && ORDERED_PATTERN.test(lines[cursor])) {
        items.push(lines[cursor].replace(ORDERED_PATTERN, ''));
        cursor += 1;
      }
      blocks.push(
        <ol key={`md-${blockIndex}`} className="aiwb-md__list aiwb-md__list--ordered">
          {items.map((item, itemIndex) => (
            <li key={`md-${blockIndex}-i${itemIndex}`}>
              {parseInlineTokens(item, `md-${blockIndex}-i${itemIndex}`)}
            </li>
          ))}
        </ol>,
      );
      blockIndex += 1;
      continue;
    }

    const paragraphLines: string[] = [];
    while (cursor < lines.length && !isBlockBoundary(lines[cursor])) {
      paragraphLines.push(lines[cursor]);
      cursor += 1;
    }
    if (paragraphLines.length > 0) {
      blocks.push(
        <p key={`md-${blockIndex}`} className="aiwb-msg__text aiwb-md__p">
          {parseParagraphLines(paragraphLines, `md-${blockIndex}`)}
        </p>,
      );
      blockIndex += 1;
    }
  }

  return blocks;
};

/** 将一段 markdown 源文本解析为块级 React 元素数组（带 LRU 解析缓存）。 */
export const renderChatMarkdown = (source: string): ReactNode[] => {
  const cached = markdownCache.get(source);
  if (cached) {
    // 命中即重置为最新（Map 迭代序 = 插入序，delete+set 实现近似 LRU）。
    markdownCache.delete(source);
    markdownCache.set(source, cached);
    return cached;
  }

  const nodes = parseChatMarkdownUncached(source);
  markdownCache.set(source, nodes);
  if (markdownCache.size > MARKDOWN_CACHE_LIMIT) {
    // 淘汰最旧条目。
    const oldestKey = markdownCache.keys().next().value;
    if (oldestKey !== undefined) {
      markdownCache.delete(oldestKey);
    }
  }
  return nodes;
};

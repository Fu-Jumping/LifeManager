import { cloneElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { ChatCodeBlock } from './ChatCodeBlock';
import { ChatMermaidBlock } from './ChatMermaidBlock';

/**
 * Markdown-lite 渲染器（2026-10-17 流式渲染域重构）。
 *
 * 只服务 assistant 正文 block 的阅读体验：标题（#{1,4}）、无序/有序列表、
 * 围栏代码块（mermaid 且闭合走图表渲染，其余走代码卡片）、行内 **加粗** /
 * `代码` / [文字](链接)、空行分段、段内单换行。
 *
 * 流式分块设计：先按与旧「逐块消费」循环完全一致的块边界把源文本切分为
 * 自包含 chunk（splitChatMarkdownChunks，拼接 == 归一化后源文本），再对每个
 * chunk 独立解析并按 chunk 文本做 LRU 缓存（chunkCache）。流式增量期间稳定
 * 前缀的 chunk 全部命中缓存，每次 flush 只解析尾部新增 chunk，消除整段
 * O(n²) 重解析；整段缓存保留，收口消息的重复渲染零成本。
 */

const INLINE_PATTERN = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\))/g;
const HEADING_PATTERN = /^(#{1,4})\s+(.*)$/;
const BULLET_PATTERN = /^\s*[-*•]\s+/;
const ORDERED_PATTERN = /^\s*\d+[.、)]\s+/;
const FENCE_PATTERN = /^\s*```/;
const LINK_PATTERN = /^\[([^\]]+)\]\(([^)\s]+)\)$/;
/** 围栏开栏行语言解析：``` 后到行尾的首个非空白词（小写归一），无词返回 null。 */
const FENCE_LANGUAGE_PATTERN = /^\s*```\s*(\S+)/;

const parseFenceLanguage = (fenceLine: string): string | null => {
  const match = fenceLine.match(FENCE_LANGUAGE_PATTERN);
  return match ? match[1].toLowerCase() : null;
};

const normalizeSourceLines = (source: string): string[] =>
  source.replace(/\r\n/g, '\n').split('\n');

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
 * 按块边界切分源文本为自包含 chunk（块级解析的最小单元）：
 * - fence 块整体一个 chunk（含开栏行与收尾围栏行；未闭合时消费到文本末尾）；
 * - 连续 bullet / ordered 列表行各为一个 chunk；标题单行为一个 chunk；
 * - 段落 = 连续非边界行一个 chunk；
 * - 空行不单独成 chunk：归属前一个 chunk 尾部（首块之前则挂到该块 chunk 头部），
 *   文本尾部空行归属最后一个 chunk；纯空行 / 空文本整体作为单 chunk。
 * 保证 chunks 拼接 == 归一化（\r\n→\n）后的源文本，且逐 chunk 解析结果
 * 与旧整段解析完全一致。
 */
export const splitChatMarkdownChunks = (source: string): string[] => {
  const lines = normalizeSourceLines(source);
  const chunkLinesList: string[][] = [];
  let pendingEmptyLines: string[] = [];
  let cursor = 0;

  while (cursor < lines.length) {
    const line = lines[cursor];

    if (!line.trim()) {
      pendingEmptyLines.push(line);
      cursor += 1;
      continue;
    }

    let currentChunkLines: string[];
    if (FENCE_PATTERN.test(line)) {
      // 无前序 chunk 时，块前空行挂到本 chunk 头部（解析时空行同样被跳过）。
      currentChunkLines = pendingEmptyLines;
      pendingEmptyLines = [];
      currentChunkLines.push(line);
      cursor += 1;
      while (cursor < lines.length && !FENCE_PATTERN.test(lines[cursor])) {
        currentChunkLines.push(lines[cursor]);
        cursor += 1;
      }
      // 收尾围栏行（未闭合时上面循环已消费到末尾，此处不再消费）。
      if (cursor < lines.length) {
        currentChunkLines.push(lines[cursor]);
        cursor += 1;
      }
    } else {
      const previousChunk = chunkLinesList[chunkLinesList.length - 1];
      if (previousChunk) {
        previousChunk.push(...pendingEmptyLines);
        currentChunkLines = [];
      } else {
        currentChunkLines = pendingEmptyLines;
      }
      pendingEmptyLines = [];
      // 按与旧实现一致的消费规则收集本 chunk 的行（cursor 仍停在块首行）。
      if (HEADING_PATTERN.test(line)) {
        currentChunkLines.push(line);
        cursor += 1;
      } else if (BULLET_PATTERN.test(line)) {
        while (cursor < lines.length && BULLET_PATTERN.test(lines[cursor])) {
          currentChunkLines.push(lines[cursor]);
          cursor += 1;
        }
      } else if (ORDERED_PATTERN.test(line)) {
        while (cursor < lines.length && ORDERED_PATTERN.test(lines[cursor])) {
          currentChunkLines.push(lines[cursor]);
          cursor += 1;
        }
      } else {
        while (cursor < lines.length && !isBlockBoundary(lines[cursor])) {
          currentChunkLines.push(lines[cursor]);
          cursor += 1;
        }
      }
    }
    chunkLinesList.push(currentChunkLines);
  }

  if (chunkLinesList.length === 0) {
    return [lines.join('\n')];
  }
  if (pendingEmptyLines.length > 0) {
    chunkLinesList[chunkLinesList.length - 1].push(...pendingEmptyLines);
    pendingEmptyLines = [];
  }
  return chunkLinesList.map((chunkLines) => chunkLines.join('\n'));
};

/** 整段渲染缓存（Map 保序，delete+set 近似 LRU；上限 100 条）：收口消息整段直接命中。 */
const MARKDOWN_CACHE_LIMIT = 100;
const markdownCache = new Map<string, ReactNode[]>();

/** chunk 级解析缓存（上限 300 条）：流式稳定前缀的块不再随每次 flush 重解析。 */
const CHUNK_CACHE_LIMIT = 300;
const chunkCache = new Map<string, ReactElement>();

/** 清空两级解析缓存（测试与内存回收用）。 */
export const resetChatMarkdownCacheForTests = (): void => {
  markdownCache.clear();
  chunkCache.clear();
};

/**
 * 解析单个自包含 chunk（容忍块前空行），产出 0/1 个块级元素。
 * 元素内部 key 用固定前缀 md-c；组合层以 cloneElement 统一覆盖为位置 key，
 * 因此同一 chunk 的缓存元素可跨位置安全复用（兄弟间不会重复 key）。
 */
const parseChatChunkUncached = (chunk: string): ReactElement | null => {
  const lines = chunk.split('\n');
  let cursor = 0;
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
      const closed = cursor < lines.length;
      // 跳过收尾围栏（无收尾围栏时消费到末尾，容忍截断输出）。
      cursor += 1;
      const language = parseFenceLanguage(line);
      if (language === 'mermaid' && closed) {
        return <ChatMermaidBlock key="md-c" source={codeLines.join('\n')} />;
      }
      return (
        <ChatCodeBlock
          key="md-c"
          code={codeLines.join('\n')}
          language={language ?? undefined}
          closed={closed}
        />
      );
    }

    const heading = line.match(HEADING_PATTERN);
    if (heading) {
      return (
        <p key="md-c" className={`aiwb-md__h${heading[1].length}`}>
          {parseInlineTokens(heading[2], 'md-c')}
        </p>
      );
    }

    if (BULLET_PATTERN.test(line)) {
      const items: string[] = [];
      while (cursor < lines.length && BULLET_PATTERN.test(lines[cursor])) {
        items.push(lines[cursor].replace(BULLET_PATTERN, ''));
        cursor += 1;
      }
      return (
        <ul key="md-c" className="aiwb-md__list">
          {items.map((item, itemIndex) => (
            <li key={`md-c-i${itemIndex}`}>
              {parseInlineTokens(item, `md-c-i${itemIndex}`)}
            </li>
          ))}
        </ul>
      );
    }

    if (ORDERED_PATTERN.test(line)) {
      const items: string[] = [];
      while (cursor < lines.length && ORDERED_PATTERN.test(lines[cursor])) {
        items.push(lines[cursor].replace(ORDERED_PATTERN, ''));
        cursor += 1;
      }
      return (
        <ol key="md-c" className="aiwb-md__list aiwb-md__list--ordered">
          {items.map((item, itemIndex) => (
            <li key={`md-c-i${itemIndex}`}>
              {parseInlineTokens(item, `md-c-i${itemIndex}`)}
            </li>
          ))}
        </ol>
      );
    }

    const paragraphLines: string[] = [];
    while (cursor < lines.length && !isBlockBoundary(lines[cursor])) {
      paragraphLines.push(lines[cursor]);
      cursor += 1;
    }
    if (paragraphLines.length > 0) {
      return (
        <p key="md-c" className="aiwb-msg__text aiwb-md__p">
          {parseParagraphLines(paragraphLines, 'md-c')}
        </p>
      );
    }
  }
  return null;
};

const parseChunkWithCache = (cacheKey: string, chunk: string): ReactElement | null => {
  const cached = chunkCache.get(cacheKey);
  if (cached) {
    // 命中即重置为最新（Map 迭代序 = 插入序，delete+set 实现近似 LRU）。
    chunkCache.delete(cacheKey);
    chunkCache.set(cacheKey, cached);
    return cached;
  }

  const parsed = parseChatChunkUncached(chunk);
  if (parsed) {
    chunkCache.set(cacheKey, parsed);
    if (chunkCache.size > CHUNK_CACHE_LIMIT) {
      // 淘汰最旧条目。
      const oldestKey = chunkCache.keys().next().value;
      if (oldestKey !== undefined) {
        chunkCache.delete(oldestKey);
      }
    }
  }
  return parsed;
};

/**
 * 仅供测试观察 chunk 级解析缓存：同一 chunk 文本二次解析命中缓存时返回同一
 * 引用。与 renderChatMarkdown 走同一条缓存路径（出现序号 0 时缓存键即 chunk 文本）。
 */
export const parseChatMarkdownChunkForTests = (chunk: string): ReactElement | null =>
  parseChunkWithCache(chunk, chunk);

/** 将一段 markdown 源文本解析为块级 React 元素数组（整段 + chunk 两级 LRU 缓存）。 */
export const renderChatMarkdown = (source: string): ReactNode[] => {
  const cached = markdownCache.get(source);
  if (cached) {
    markdownCache.delete(source);
    markdownCache.set(source, cached);
    return cached;
  }

  const chunks = splitChatMarkdownChunks(source);
  const blocks: ReactNode[] = [];
  // 同一渲染内重复 chunk 用出现序号区分缓存键：缓存元素不跨位置共享
  // （避免兄弟重复 key），跨 flush 的稳定前缀 chunk 仍命中缓存。
  const occurrenceCounts = new Map<string, number>();
  for (const chunk of chunks) {
    const occurrence = occurrenceCounts.get(chunk) ?? 0;
    occurrenceCounts.set(chunk, occurrence + 1);
    const parsed = parseChunkWithCache(
      occurrence === 0 ? chunk : `${occurrence} ${chunk}`,
      chunk,
    );
    if (parsed) {
      // 位置 key 与旧实现的 md-${blockIndex} 编号方式一致。
      blocks.push(cloneElement(parsed, { key: `md-${blocks.length}` }));
    }
  }

  markdownCache.set(source, blocks);
  if (markdownCache.size > MARKDOWN_CACHE_LIMIT) {
    // 淘汰最旧条目。
    const oldestKey = markdownCache.keys().next().value;
    if (oldestKey !== undefined) {
      markdownCache.delete(oldestKey);
    }
  }
  return blocks;
};

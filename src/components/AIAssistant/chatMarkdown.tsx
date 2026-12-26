import { cloneElement, isValidElement } from 'react';
import type { CSSProperties, ReactElement, ReactNode } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import { ChatCodeBlock } from './ChatCodeBlock';
import { ChatMermaidBlock } from './ChatMermaidBlock';
import { ChatMiniChartBlock, parseAgentMiniChartSpec } from './ChatMiniChartBlock';
import './chatRichContent.css';

/**
 * Markdown-lite 渲染器（流式渲染域 + Phase C2 富文本扩展）。
 *
 * 支持：标题（#{1,4}）、多级嵌套无序/有序列表、GFM 表格（列对齐与横向滚动）、
 * 引用块（>）、水平分隔线（--- / ***）、可折叠详情（<details><summary>）、
 * 块级/行内 KaTeX 数学公式（带严格货币误判守卫）、围栏代码块（mermaid 图表、
 * chart/lm-chart Recharts 迷你图表、其余语法高亮代码卡片）、行内 **加粗** /
 * *斜体* / ~~删除线~~ / `代码` / 安全 http(s) [文字](链接)。
 *
 * 安全红线：绝不注入 markdown 原文中的原始 HTML（如 <img onerror=...> 保持
 * 纯文本字面量），唯一允许的 innerHTML 仅存在于隔离的 KaTeX 数学节点内
 * （trust: false, strict: 'ignore', throwOnError: false）。
 *
 * 流式分块设计：splitChatMarkdownChunks 将源文本切分为自包含 chunk
 * （chunks.join('\n') === source.replace(/\r\n/g, '\n') 恒成立），配合
 * chunkCache（300 条）与 markdownCache（100 条）两级 LRU 缓存。
 */

const INLINE_TOKEN_SOURCE = [
  '`[^`\\n]+`',
  '\\*\\*\\*(?!\\s)[^*\\n]+?(?<!\\s)\\*\\*\\*',
  '\\*\\*(?!\\s)(?:[^*\\n]|\\*(?!\\*))+?(?<!\\s)\\*\\*',
  '(?<!\\*)\\*(?!\\*)(?!\\s)[^*\\n]+?(?<!\\s)\\*(?!\\*)',
  '~~(?!\\s)[^~\\n]+?(?<!\\s)~~',
  '(?<!\\\\)(?<!\\$)\\$(?!\\$)(?!\\s)(?:[^$\\n\\\\]|\\\\.)+?(?<!\\s)(?<!\\\\)\\$(?!\\$)(?!\\d)',
].join('|');

const WHITESPACE_CHAR_PATTERN = /\s/;

interface ScannedInlineLink {
  start: number;
  end: number;
  label: string;
  url: string;
}

interface InlineLinkScanResult {
  link: ScannedInlineLink | null;
  nextSearchFloor: number;
}

const isWhitespaceChar = (ch: string): boolean => {
  const code = ch.charCodeAt(0);
  if (
    code === 32
    || code === 9
    || code === 10
    || code === 13
    || code === 12
    || code === 11
  ) {
    return true;
  }
  if (code < 128) {
    return false;
  }
  return WHITESPACE_CHAR_PATTERN.test(ch);
};

/**
 * 线性 O(N) 无回溯扫描 `[label](url)` 行内链接：
 * - 支持 URL 内单层平衡括号（如 `https://example.com/a_(b)`、`a_(b)_(c)`），杜绝嵌套量词指数回溯；
 * - 仅在 `[fromIndex, maxStartExclusive)` 区间内寻找首个有效链接起点，
 *   并推进单调游标 `nextSearchFloor` 跳过已确认无法闭合的 `[` 位置。
 */
const findNextInlineLinkBefore = (
  text: string,
  fromIndex: number,
  maxStartExclusive: number,
): InlineLinkScanResult => {
  const len = text.length;
  let searchPos = fromIndex;

  while (searchPos < maxStartExclusive) {
    const openBracket = text.indexOf('[', searchPos);
    if (openBracket === -1) {
      return { link: null, nextSearchFloor: len };
    }
    if (openBracket >= maxStartExclusive) {
      return { link: null, nextSearchFloor: openBracket };
    }

    let closeBracket = -1;
    let newlinePos = -1;
    for (let i = openBracket + 1; i < len; i += 1) {
      const ch = text[i];
      if (ch === ']') {
        closeBracket = i;
        break;
      }
      if (ch === '\n') {
        newlinePos = i;
        break;
      }
    }

    if (closeBracket === -1) {
      if (newlinePos === -1) {
        return { link: null, nextSearchFloor: len };
      }
      searchPos = newlinePos + 1;
      continue;
    }

    // 空标签 `[]` 或 `]` 后未紧跟 `(`：该区间内其余 `[` 共享同一首个 `]`，均不可闭合。
    if (
      closeBracket === openBracket + 1
      || closeBracket + 1 >= len
      || text[closeBracket + 1] !== '('
    ) {
      searchPos = closeBracket + 1;
      continue;
    }

    const urlStart = closeBracket + 2;
    let parenDepth = 0;
    let closeParen = -1;

    for (let i = urlStart; i < len; i += 1) {
      const ch = text[i];
      if (isWhitespaceChar(ch)) {
        break;
      }
      if (ch === '(') {
        if (parenDepth >= 1) {
          break;
        }
        parenDepth = 1;
      } else if (ch === ')') {
        if (parenDepth === 1) {
          parenDepth = 0;
        } else {
          if (i > urlStart) {
            closeParen = i;
          }
          break;
        }
      }
    }

    if (closeParen !== -1) {
      return {
        link: {
          start: openBracket,
          end: closeParen + 1,
          label: text.slice(openBracket + 1, closeBracket),
          url: text.slice(urlStart, closeParen),
        },
        nextSearchFloor: closeParen + 1,
      };
    }

    // URL 未闭合或非法：同区间内 `[` 共享同一 `closeBracket` 与 `(`，安全推进到 `closeBracket + 1`。
    searchPos = closeBracket + 1;
  }

  return { link: null, nextSearchFloor: Math.max(fromIndex, searchPos) };
};
const HEADING_PATTERN = /^(#{1,4})\s+(.*)$/;
const HR_PATTERN = /^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/;
const BLOCKQUOTE_PATTERN = /^\s*>\s?(.*)$/;
const BULLET_LINE_PATTERN = /^(\s*)[-*•]\s+(.*)$/;
const ORDERED_LINE_PATTERN = /^(\s*)\d+[.、)]\s+(.*)$/;
const FENCE_OPEN_PATTERN = /^\s*(`{3,})/;
const FENCE_CLOSE_PATTERN = /^\s*(`{3,})\s*$/;
/** 围栏开栏行语言解析：3 个及以上反引号后到行尾的首个非空白词（小写归一），无词返回 null。 */
const FENCE_LANGUAGE_PATTERN = /^\s*`{3,}\s*(\S+)/;

const SINGLE_LINE_MATH_BLOCK_PATTERN = /^\s*\$\$(.+)\$\$\s*$/;
const MULTI_LINE_MATH_OPEN_PATTERN = /^\s*\$\$(?!.*\$\$)/;
const MULTI_LINE_MATH_CLOSE_PATTERN = /\$\$\s*$/;

const DETAILS_OPEN_PATTERN = /^\s*<details(\s[^>]*)?>/i;
const DETAILS_OPEN_TAG_AT_START = /^<details(?:\s[^>]*)?>/i;
const DETAILS_CLOSE_TAG_AT_START = /^<\/details\s*>/i;
const DETAILS_EXTRACT_PATTERN = /^\s*<details((?:\s[^>]*)?)>([\s\S]*)<\/details>\s*$/i;
const SUMMARY_EXTRACT_PATTERN = /^\s*<summary(?:\s[^>]*)?>([\s\S]*?)<\/summary>/i;

interface DetailsLineScanResult {
  depth: number;
  closedAtEnd: boolean;
  sawCloseTag: boolean;
}

/**
 * 逐字符扫描单行内的 `<details>` / `</details>` 开闭标签深度，
 * 跳过行内反引号代码片段（如 `` `<details>` ``），防止代码字面量干扰层级配对。
 */
const scanDetailsTagsOnLine = (
  line: string,
  initialDepth: number,
): DetailsLineScanResult => {
  let depth = initialDepth;
  let sawCloseTag = false;
  let i = 0;

  while (i < line.length) {
    const ch = line[i];
    if (ch === '`') {
      let tickCount = 1;
      while (i + tickCount < line.length && line[i + tickCount] === '`') {
        tickCount += 1;
      }
      const fenceToken = '`'.repeat(tickCount);
      const closeTickIdx = line.indexOf(fenceToken, i + tickCount);
      if (closeTickIdx !== -1) {
        i = closeTickIdx + tickCount;
        continue;
      }
      i += tickCount;
      continue;
    }

    if (ch === '<') {
      const rest = line.slice(i);
      const openMatch = rest.match(DETAILS_OPEN_TAG_AT_START);
      if (openMatch) {
        depth += 1;
        i += openMatch[0].length;
        continue;
      }
      const closeMatch = rest.match(DETAILS_CLOSE_TAG_AT_START);
      if (closeMatch) {
        sawCloseTag = true;
        depth -= 1;
        i += closeMatch[0].length;
        if (depth <= 0) {
          const closedAtEnd = depth === 0 && line.slice(i).trim() === '';
          return {
            depth,
            closedAtEnd,
            sawCloseTag,
          };
        }
        continue;
      }
    }

    i += 1;
  }

  return {
    depth,
    closedAtEnd: false,
    sawCloseTag,
  };
};

/**
 * 从 `startIndex`（已匹配 `DETAILS_OPEN_PATTERN`）向下计数 `<details>`/`</details>` 嵌套深度，
 * 忽略围栏代码块与行内代码中的字面量标签；返回完整闭合行下标，未闭合或尾随非空白返回 `-1`。
 */
const findDetailsBlockEnd = (
  lines: string[],
  startIndex: number,
): { endIndex: number; sawCloseTag: boolean } => {
  let depth = 0;
  let sawCloseTag = false;
  let activeFenceLength = 0;

  for (let idx = startIndex; idx < lines.length; idx += 1) {
    const currentLine = lines[idx];
    if (idx > startIndex) {
      if (activeFenceLength > 0) {
        if (isFenceCloseLine(currentLine, activeFenceLength)) {
          activeFenceLength = 0;
        }
        continue;
      }
      const fenceOpenLength = getFenceOpenLength(currentLine);
      if (fenceOpenLength > 0) {
        activeFenceLength = fenceOpenLength;
        continue;
      }
    }

    const scan = scanDetailsTagsOnLine(currentLine, depth);
    depth = scan.depth;
    if (scan.sawCloseTag) {
      sawCloseTag = true;
    }
    if (scan.closedAtEnd) {
      return { endIndex: idx, sawCloseTag };
    }
    if (depth <= 0) {
      return { endIndex: -1, sawCloseTag };
    }
  }

  return { endIndex: -1, sawCloseTag };
};

const TABLE_SEPARATOR_CELL_PATTERN = /^:?-{1,}:?$/;

const PURE_NUMBER_OR_RANGE_PATTERN =
  /^\d+(?:[.,]\d+)?(?:\s*[-~～]\s*\d+(?:[.,]\d+)?)?$/;
const CURRENCY_GROUPED_NUMBER_PATTERN = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;
const CURRENCY_WITH_PROSE_PATTERN =
  /^\d+(?:[.,]\d+)?\s*(?:[,，。；：！？、]|[\u4e00-\u9fff])/;

const MAX_INLINE_DEPTH = 3;
const MAX_NESTED_BLOCK_DEPTH = 4;

type TableAlign = 'left' | 'center' | 'right' | undefined;
type ListKind = 'bullet' | 'ordered';

interface ParsedListLine {
  kind: ListKind;
  indent: number;
  text: string;
}

interface ListItemNode {
  text: string;
  children: ListNode[];
}

interface ListNode {
  kind: ListKind;
  indent: number;
  items: ListItemNode[];
}

const getFenceOpenLength = (line: string): number => {
  const match = line.match(FENCE_OPEN_PATTERN);
  return match ? match[1].length : 0;
};

const isFenceCloseLine = (line: string, openLength: number): boolean => {
  const match = line.match(FENCE_CLOSE_PATTERN);
  return Boolean(match && match[1].length >= openLength);
};

const parseFenceLanguage = (fenceLine: string): string | null => {
  const match = fenceLine.match(FENCE_LANGUAGE_PATTERN);
  return match ? match[1].toLowerCase() : null;
};

const normalizeSourceLines = (source: string): string[] =>
  source.replace(/\r\n/g, '\n').split('\n');

const HTTP_PROTOCOL_PREFIX_PATTERN = /^https?:/i;

const isSafeHttpUrl = (rawUrl: string): boolean => {
  if (!HTTP_PROTOCOL_PREFIX_PATTERN.test(rawUrl)) {
    return false;
  }
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const pushTextNode = (nodes: ReactNode[], chunk: string): void => {
  if (!chunk) {
    return;
  }
  const lastIdx = nodes.length - 1;
  if (lastIdx >= 0 && typeof nodes[lastIdx] === 'string') {
    nodes[lastIdx] = `${nodes[lastIdx] as string}${chunk}`;
  } else {
    nodes.push(chunk);
  }
};

const isRejectedCurrencyMathExpr = (expr: string): boolean => {
  if (!expr || expr.trim() !== expr) {
    return true;
  }
  return (
    PURE_NUMBER_OR_RANGE_PATTERN.test(expr)
    || CURRENCY_GROUPED_NUMBER_PATTERN.test(expr)
    || CURRENCY_WITH_PROSE_PATTERN.test(expr)
  );
};

const renderSafeKatexHtml = (tex: string, displayMode: boolean): string | null => {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
      maxSize: 20,
    });
  } catch {
    return null;
  }
};

const renderKatexInline = (tex: string, key: string): ReactElement => {
  const html = renderSafeKatexHtml(tex, false);
  if (html === null) {
    return (
      <code key={key} className="aiwb-md__icode">
        {tex}
      </code>
    );
  }
  return (
    <span
      key={key}
      className="aiwb-md__math-inline"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

const renderKatexBlock = (tex: string, key: string): ReactElement => {
  const html = renderSafeKatexHtml(tex, true);
  if (html === null) {
    return (
      <p key={key} className="aiwb-msg__text aiwb-md__p">
        {tex}
      </p>
    );
  }
  return (
    <div
      key={key}
      className="aiwb-md__math-block"
      data-testid="ai-chat-math-block"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
};

const parseInlineTokens = (
  text: string,
  keyPrefix: string,
  depth = 0,
): ReactNode[] => {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let linkSearchFloor = 0;
  let tokenIndex = 0;

  const pattern = new RegExp(INLINE_TOKEN_SOURCE, 'g');
  let nextRegexMatch: RegExpExecArray | null = pattern.exec(text);

  while (lastIndex < text.length) {
    if (nextRegexMatch !== null && nextRegexMatch.index < lastIndex) {
      pattern.lastIndex = lastIndex;
      nextRegexMatch = pattern.exec(text);
    }

    const maxLinkStart = nextRegexMatch !== null ? nextRegexMatch.index : text.length;
    const linkStartFrom = Math.max(lastIndex, linkSearchFloor);
    let linkMatch: ScannedInlineLink | null = null;
    if (linkStartFrom < maxLinkStart) {
      const scanResult = findNextInlineLinkBefore(text, linkStartFrom, maxLinkStart);
      linkSearchFloor = Math.max(linkSearchFloor, scanResult.nextSearchFloor);
      linkMatch = scanResult.link;
    }

    if (linkMatch !== null) {
      const key = `${keyPrefix}-t${tokenIndex}`;
      tokenIndex += 1;
      if (linkMatch.start > lastIndex) {
        pushTextNode(nodes, text.slice(lastIndex, linkMatch.start));
      }
      if (isSafeHttpUrl(linkMatch.url)) {
        nodes.push(
          <a key={key} href={linkMatch.url} target="_blank" rel="noreferrer noopener">
            {depth < MAX_INLINE_DEPTH
              ? parseInlineTokens(linkMatch.label, key, depth + 1)
              : linkMatch.label}
          </a>,
        );
      } else {
        pushTextNode(nodes, text.slice(linkMatch.start, linkMatch.end));
      }
      lastIndex = linkMatch.end;
      continue;
    }

    if (nextRegexMatch === null) {
      break;
    }

    const match = nextRegexMatch;
    const token = match[0];
    const key = `${keyPrefix}-t${tokenIndex}`;
    tokenIndex += 1;

    if (token.startsWith('$')) {
      const expr = token.slice(1, -1);
      if (isRejectedCurrencyMathExpr(expr)) {
        // 仅跳过当前开头的 '$'，以免遮蔽同一行后续合法的 $...$ 公式。
        pushTextNode(nodes, text.slice(lastIndex, match.index + 1));
        lastIndex = match.index + 1;
        pattern.lastIndex = lastIndex;
        nextRegexMatch = pattern.exec(text);
        continue;
      }
      if (match.index > lastIndex) {
        pushTextNode(nodes, text.slice(lastIndex, match.index));
      }
      nodes.push(renderKatexInline(expr, key));
      lastIndex = match.index + token.length;
      nextRegexMatch = pattern.exec(text);
      continue;
    }

    if (match.index > lastIndex) {
      pushTextNode(nodes, text.slice(lastIndex, match.index));
    }

    if (token.startsWith('`')) {
      nodes.push(
        <code key={key} className="aiwb-md__icode">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('***')) {
      const inner = token.slice(3, -3);
      nodes.push(
        <strong key={key}>
          <em>
            {depth < MAX_INLINE_DEPTH
              ? parseInlineTokens(inner, key, depth + 1)
              : inner}
          </em>
        </strong>,
      );
    } else if (token.startsWith('**')) {
      const inner = token.slice(2, -2);
      nodes.push(
        <strong key={key}>
          {depth < MAX_INLINE_DEPTH
            ? parseInlineTokens(inner, key, depth + 1)
            : inner}
        </strong>,
      );
    } else if (token.startsWith('*')) {
      const inner = token.slice(1, -1);
      nodes.push(
        <em key={key}>
          {depth < MAX_INLINE_DEPTH
            ? parseInlineTokens(inner, key, depth + 1)
            : inner}
        </em>,
      );
    } else if (token.startsWith('~~')) {
      const inner = token.slice(2, -2);
      nodes.push(
        <del key={key} className="aiwb-md__del">
          {depth < MAX_INLINE_DEPTH
            ? parseInlineTokens(inner, key, depth + 1)
            : inner}
        </del>,
      );
    }

    lastIndex = match.index + token.length;
    nextRegexMatch = pattern.exec(text);
  }

  if (lastIndex < text.length) {
    pushTextNode(nodes, text.slice(lastIndex));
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

const measureIndentWidth = (leadingWhitespace: string): number => {
  let width = 0;
  for (const ch of leadingWhitespace) {
    width += ch === '\t' ? 2 : 1;
  }
  return width;
};

const parseListLine = (line: string): ParsedListLine | null => {
  const bullet = line.match(BULLET_LINE_PATTERN);
  if (bullet) {
    return {
      kind: 'bullet',
      indent: measureIndentWidth(bullet[1]),
      text: bullet[2],
    };
  }
  const ordered = line.match(ORDERED_LINE_PATTERN);
  if (ordered) {
    return {
      kind: 'ordered',
      indent: measureIndentWidth(ordered[1]),
      text: ordered[2],
    };
  }
  return null;
};

const isSingleLineMathBlock = (line: string): boolean => {
  const match = line.match(SINGLE_LINE_MATH_BLOCK_PATTERN);
  return Boolean(match && !match[1].includes('$$') && match[1].trim().length > 0);
};

const isMultiLineMathOpen = (line: string): boolean =>
  MULTI_LINE_MATH_OPEN_PATTERN.test(line);

const parseTableCells = (line: string): string[] => {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      current += '|';
      i += 1;
    } else if (ch === '|') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
};

const parseSeparatorAlignments = (
  separatorLine: string,
  expectedCount: number,
): TableAlign[] | null => {
  if (!separatorLine.includes('|')) {
    return null;
  }
  const cells = parseTableCells(separatorLine);
  if (cells.length !== expectedCount || expectedCount === 0) {
    return null;
  }
  const alignments: TableAlign[] = [];
  for (const cell of cells) {
    if (!TABLE_SEPARATOR_CELL_PATTERN.test(cell)) {
      return null;
    }
    const leftColon = cell.startsWith(':');
    const rightColon = cell.endsWith(':');
    if (leftColon && rightColon) {
      alignments.push('center');
    } else if (rightColon) {
      alignments.push('right');
    } else if (leftColon) {
      alignments.push('left');
    } else {
      alignments.push(undefined);
    }
  }
  return alignments;
};

const isCandidateTableHeader = (line: string): boolean =>
  Boolean(line.trim())
  && line.includes('|')
  && getFenceOpenLength(line) === 0
  && !HEADING_PATTERN.test(line)
  && !BLOCKQUOTE_PATTERN.test(line)
  && !HR_PATTERN.test(line)
  && parseListLine(line) === null
  && !DETAILS_OPEN_PATTERN.test(line)
  && !isSingleLineMathBlock(line)
  && !isMultiLineMathOpen(line);

const isTableStart = (lines: string[], index: number): boolean => {
  if (index + 1 >= lines.length) {
    return false;
  }
  const headerLine = lines[index];
  if (!isCandidateTableHeader(headerLine)) {
    return false;
  }
  const headerCells = parseTableCells(headerLine);
  if (headerCells.length === 0) {
    return false;
  }
  return parseSeparatorAlignments(lines[index + 1], headerCells.length) !== null;
};

const isTableBodyRow = (line: string): boolean =>
  Boolean(line.trim())
  && line.includes('|')
  && getFenceOpenLength(line) === 0
  && !HEADING_PATTERN.test(line)
  && !BLOCKQUOTE_PATTERN.test(line)
  && !HR_PATTERN.test(line)
  && parseListLine(line) === null
  && !DETAILS_OPEN_PATTERN.test(line)
  && !isSingleLineMathBlock(line)
  && !isMultiLineMathOpen(line);

const isBlockBoundary = (
  lines: string[],
  index: number,
  depth = 0,
): boolean => {
  const line = lines[index];
  return (
    !line.trim()
    || getFenceOpenLength(line) > 0
    || isSingleLineMathBlock(line)
    || isMultiLineMathOpen(line)
    || (depth < MAX_NESTED_BLOCK_DEPTH && DETAILS_OPEN_PATTERN.test(line))
    || HEADING_PATTERN.test(line)
    || HR_PATTERN.test(line)
    || BLOCKQUOTE_PATTERN.test(line)
    || isTableStart(lines, index)
    || parseListLine(line) !== null
  );
};

const splitLinesIntoChunkArrays = (lines: string[], depth = 0): string[][] => {
  const chunkLinesList: string[][] = [];
  let pendingEmptyLines: string[] = [];
  let cursor = 0;
  let noMoreDetailsClose = false;

  while (cursor < lines.length) {
    const line = lines[cursor];

    if (!line.trim()) {
      pendingEmptyLines.push(line);
      cursor += 1;
      continue;
    }

    let currentChunkLines: string[];
    const fenceOpenLength = getFenceOpenLength(line);
    const detailsScan =
      fenceOpenLength === 0
      && !noMoreDetailsClose
      && depth < MAX_NESTED_BLOCK_DEPTH
      && DETAILS_OPEN_PATTERN.test(line)
        ? findDetailsBlockEnd(lines, cursor)
        : null;
    if (detailsScan && !detailsScan.sawCloseTag) {
      noMoreDetailsClose = true;
    }

    if (fenceOpenLength > 0) {
      currentChunkLines = pendingEmptyLines;
      pendingEmptyLines = [];
      currentChunkLines.push(line);
      cursor += 1;
      while (cursor < lines.length && !isFenceCloseLine(lines[cursor], fenceOpenLength)) {
        currentChunkLines.push(lines[cursor]);
        cursor += 1;
      }
      if (cursor < lines.length) {
        currentChunkLines.push(lines[cursor]);
        cursor += 1;
      }
    } else if (isMultiLineMathOpen(line)) {
      currentChunkLines = pendingEmptyLines;
      pendingEmptyLines = [];
      currentChunkLines.push(line);
      cursor += 1;
      while (cursor < lines.length) {
        const mathLine = lines[cursor];
        currentChunkLines.push(mathLine);
        cursor += 1;
        if (MULTI_LINE_MATH_CLOSE_PATTERN.test(mathLine)) {
          break;
        }
      }
    } else if (detailsScan && detailsScan.endIndex !== -1) {
      currentChunkLines = pendingEmptyLines;
      pendingEmptyLines = [];
      for (let i = cursor; i <= detailsScan.endIndex; i += 1) {
        currentChunkLines.push(lines[i]);
      }
      cursor = detailsScan.endIndex + 1;
    } else {
      const previousChunk = chunkLinesList[chunkLinesList.length - 1];
      if (previousChunk) {
        previousChunk.push(...pendingEmptyLines);
        currentChunkLines = [];
      } else {
        currentChunkLines = pendingEmptyLines;
      }
      pendingEmptyLines = [];

      if (isSingleLineMathBlock(line)) {
        currentChunkLines.push(line);
        cursor += 1;
      } else if (HEADING_PATTERN.test(line) || HR_PATTERN.test(line)) {
        currentChunkLines.push(line);
        cursor += 1;
      } else if (BLOCKQUOTE_PATTERN.test(line)) {
        while (cursor < lines.length && BLOCKQUOTE_PATTERN.test(lines[cursor])) {
          currentChunkLines.push(lines[cursor]);
          cursor += 1;
        }
      } else if (isTableStart(lines, cursor)) {
        currentChunkLines.push(lines[cursor], lines[cursor + 1]);
        cursor += 2;
        while (cursor < lines.length && isTableBodyRow(lines[cursor])) {
          currentChunkLines.push(lines[cursor]);
          cursor += 1;
        }
      } else {
        const firstList = parseListLine(line);
        if (firstList) {
          const baseIndent = firstList.indent;
          const topKind = firstList.kind;
          while (cursor < lines.length) {
            const nextList = parseListLine(lines[cursor]);
            if (!nextList) {
              break;
            }
            if (nextList.indent < baseIndent + 2 && nextList.kind !== topKind) {
              break;
            }
            currentChunkLines.push(lines[cursor]);
            cursor += 1;
          }
        } else {
          currentChunkLines.push(lines[cursor]);
          cursor += 1;
          while (
            cursor < lines.length
            && !isBlockBoundary(lines, cursor, depth)
          ) {
            currentChunkLines.push(lines[cursor]);
            cursor += 1;
          }
        }
      }
    }

    chunkLinesList.push(currentChunkLines);
  }

  if (chunkLinesList.length === 0) {
    return [lines];
  }
  if (pendingEmptyLines.length > 0) {
    chunkLinesList[chunkLinesList.length - 1].push(...pendingEmptyLines);
    pendingEmptyLines = [];
  }
  return chunkLinesList;
};

/**
 * 按块边界切分源文本为自包含 chunk（块级解析的最小单元）：
 * 保证 chunks.join('\n') === source.replace(/\r\n/g, '\n') 恒成立，且不产生独立空行 chunk。
 */
export const splitChatMarkdownChunks = (source: string): string[] => {
  const lines = normalizeSourceLines(source);
  return splitLinesIntoChunkArrays(lines, 0).map((chunkLines) =>
    chunkLines.join('\n'),
  );
};

/** 整段渲染缓存（Map 保序，delete+set 近似 LRU；上限 100 条）：收口消息整段直接命中。 */
const MARKDOWN_CACHE_LIMIT = 100;
const markdownCache = new Map<string, ReactNode[]>();

/** chunk 级解析缓存（上限 300 条）：流式稳定前缀的块不再随每次 flush 重解析。 */
const CHUNK_CACHE_LIMIT = 300;
const chunkCache = new Map<string, ReactElement>();

/** 清空两级解析缓存（测试与数据库重置内存回收用）。 */
export const clearChatMarkdownCaches = (): void => {
  markdownCache.clear();
  chunkCache.clear();
};

/** 清空两级解析缓存（兼容既有测试导出名）。 */
export const resetChatMarkdownCacheForTests = clearChatMarkdownCaches;

const buildNestedListTree = (listLines: ParsedListLine[]): ListNode => {
  const first = listLines[0];
  const root: ListNode = {
    kind: first.kind,
    indent: first.indent,
    items: [{ text: first.text, children: [] }],
  };
  const stack: ListNode[] = [root];

  for (let i = 1; i < listLines.length; i += 1) {
    const entry = listLines[i];

    while (stack.length > 1 && entry.indent < stack[stack.length - 1].indent) {
      stack.pop();
    }

    const current = stack[stack.length - 1];
    if (entry.indent >= current.indent + 2 && current.items.length > 0) {
      const parentItem = current.items[current.items.length - 1];
      const childList: ListNode = {
        kind: entry.kind,
        indent: entry.indent,
        items: [{ text: entry.text, children: [] }],
      };
      parentItem.children.push(childList);
      stack.push(childList);
      continue;
    }

    if (entry.kind !== current.kind && stack.length > 1) {
      stack.pop();
      const parentList = stack[stack.length - 1];
      const parentItem = parentList.items[parentList.items.length - 1];
      const siblingList: ListNode = {
        kind: entry.kind,
        indent: entry.indent,
        items: [{ text: entry.text, children: [] }],
      };
      parentItem.children.push(siblingList);
      stack.push(siblingList);
      continue;
    }

    current.items.push({ text: entry.text, children: [] });
  }

  return root;
};

const renderListNode = (
  node: ListNode,
  key: string,
  nested = false,
): ReactElement => {
  const classNames = ['aiwb-md__list'];
  if (node.kind === 'ordered') {
    classNames.push('aiwb-md__list--ordered');
  }
  if (nested) {
    classNames.push('aiwb-md__list--nested');
  }
  const className = classNames.join(' ');
  const children = node.items.map((item, itemIndex) => {
    const itemKey = `${key}-i${itemIndex}`;
    return (
      <li key={itemKey}>
        {parseInlineTokens(item.text, itemKey)}
        {item.children.map((child, childIndex) =>
          renderListNode(child, `${itemKey}-sub${childIndex}`, true),
        )}
      </li>
    );
  });

  return node.kind === 'ordered' ? (
    <ol key={key} className={className}>
      {children}
    </ol>
  ) : (
    <ul key={key} className={className}>
      {children}
    </ul>
  );
};

const stripBlankOuterLines = (raw: string): string => {
  const lines = raw.replace(/\r\n/g, '\n').split('\n');
  while (lines.length > 0 && !lines[0].trim()) {
    lines.shift();
  }
  while (lines.length > 0 && !lines[lines.length - 1].trim()) {
    lines.pop();
  }
  if (lines.length === 1) {
    return lines[0].trim();
  }
  return lines.join('\n');
};

const parseInnerMarkdownBlocks = (
  innerSource: string,
  keyPrefix: string,
  depth: number,
): ReactElement[] => {
  const lines = normalizeSourceLines(innerSource);
  const subChunks = splitLinesIntoChunkArrays(lines, depth).map((chunkLines) =>
    chunkLines.join('\n'),
  );
  const elements: ReactElement[] = [];
  for (const subChunk of subChunks) {
    const parsed = parseChatChunkUncached(subChunk, depth);
    if (parsed) {
      elements.push(
        cloneElement(parsed, { key: `${keyPrefix}-b${elements.length}` }),
      );
    }
  }
  return elements;
};

/**
 * 解析单个自包含 chunk（容忍块前空行），产出 0/1 个块级元素。
 * 元素内部 key 用固定前缀 md-c；组合层以 cloneElement 统一覆盖为位置 key，
 * 因此同一 chunk 的缓存元素可跨位置安全复用（兄弟间不会重复 key）。
 */
const parseChatChunkUncached = (
  chunk: string,
  depth = 0,
): ReactElement | null => {
  const lines = chunk.split('\n');
  let cursor = 0;
  while (cursor < lines.length) {
    const line = lines[cursor];

    if (!line.trim()) {
      cursor += 1;
      continue;
    }

    const fenceOpenLength = getFenceOpenLength(line);
    if (fenceOpenLength > 0) {
      const codeLines: string[] = [];
      cursor += 1;
      while (cursor < lines.length && !isFenceCloseLine(lines[cursor], fenceOpenLength)) {
        codeLines.push(lines[cursor]);
        cursor += 1;
      }
      const closed = cursor < lines.length;
      cursor += 1;
      const language = parseFenceLanguage(line);
      const rawBody = codeLines.join('\n');

      if (language === 'mermaid' && closed) {
        return <ChatMermaidBlock key="md-c" source={rawBody} />;
      }
      if ((language === 'chart' || language === 'lm-chart') && closed) {
        const spec = parseAgentMiniChartSpec(rawBody);
        if (spec !== null) {
          return <ChatMiniChartBlock key="md-c" spec={spec} />;
        }
      }
      return (
        <ChatCodeBlock
          key="md-c"
          code={rawBody}
          language={language ?? undefined}
          closed={closed}
        />
      );
    }

    const singleMath = line.match(SINGLE_LINE_MATH_BLOCK_PATTERN);
    if (singleMath && !singleMath[1].includes('$$') && singleMath[1].trim().length > 0) {
      return renderKatexBlock(singleMath[1].trim(), 'md-c');
    }

    if (isMultiLineMathOpen(line)) {
      const mathLines: string[] = [line];
      cursor += 1;
      let closed = false;
      while (cursor < lines.length) {
        const nextLine = lines[cursor];
        mathLines.push(nextLine);
        cursor += 1;
        if (MULTI_LINE_MATH_CLOSE_PATTERN.test(nextLine)) {
          closed = true;
          break;
        }
      }
      if (!closed) {
        return (
          <p key="md-c" className="aiwb-msg__text aiwb-md__p">
            {mathLines.join('\n')}
          </p>
        );
      }
      const innerMathLines = [...mathLines];
      innerMathLines[0] = innerMathLines[0].replace(/^\s*\$\$/, '');
      const lastIdx = innerMathLines.length - 1;
      innerMathLines[lastIdx] = innerMathLines[lastIdx].replace(/\$\$\s*$/, '');
      const tex = innerMathLines.join('\n').trim();
      if (!tex) {
        return (
          <p key="md-c" className="aiwb-msg__text aiwb-md__p">
            {mathLines.join('\n')}
          </p>
        );
      }
      return renderKatexBlock(tex, 'md-c');
    }

    if (depth < MAX_NESTED_BLOCK_DEPTH && DETAILS_OPEN_PATTERN.test(line)) {
      const detailsScan = findDetailsBlockEnd(lines, cursor);
      if (detailsScan.endIndex !== -1) {
        const detailLines = lines.slice(cursor, detailsScan.endIndex + 1);
        cursor = detailsScan.endIndex + 1;
        const rawDetailBlock = detailLines.join('\n');
        const extracted = rawDetailBlock.match(DETAILS_EXTRACT_PATTERN);
        if (!extracted) {
          return (
            <p key="md-c" className="aiwb-msg__text aiwb-md__p">
              {parseParagraphLines(detailLines, 'md-c')}
            </p>
          );
        }

        const openAttrs = extracted[1] ?? '';
        const isOpen = /\bopen\b/i.test(openAttrs);
        const innerRaw = extracted[2] ?? '';
        const summaryMatch = innerRaw.match(SUMMARY_EXTRACT_PATTERN);
        const summaryText = (summaryMatch?.[1] ?? '详细信息').trim() || '详细信息';
        const bodyRaw = stripBlankOuterLines(
          summaryMatch ? innerRaw.replace(summaryMatch[0], '') : innerRaw,
        );

        return (
          <details
            key="md-c"
            className="aiwb-md__details"
            open={isOpen || undefined}
          >
            <summary className="aiwb-md__summary">
              {parseInlineTokens(summaryText, 'md-c-sum')}
            </summary>
            {bodyRaw ? (
              <div className="aiwb-md__details-body">
                {parseInnerMarkdownBlocks(bodyRaw, 'md-c-body', depth + 1)}
              </div>
            ) : null}
          </details>
        );
      }
    }

    const heading = line.match(HEADING_PATTERN);
    if (heading) {
      return (
        <p key="md-c" className={`aiwb-md__h${heading[1].length}`}>
          {parseInlineTokens(heading[2], 'md-c')}
        </p>
      );
    }

    if (HR_PATTERN.test(line)) {
      return <hr key="md-c" className="aiwb-md__hr" />;
    }

    if (BLOCKQUOTE_PATTERN.test(line)) {
      const quoteLines: string[] = [];
      while (cursor < lines.length && BLOCKQUOTE_PATTERN.test(lines[cursor])) {
        const match = lines[cursor].match(BLOCKQUOTE_PATTERN);
        quoteLines.push(match ? match[1] : '');
        cursor += 1;
      }
      const innerSource = stripBlankOuterLines(quoteLines.join('\n'));
      if (!innerSource) {
        return <blockquote key="md-c" className="aiwb-md__quote" />;
      }
      return (
        <blockquote key="md-c" className="aiwb-md__quote">
          {depth < MAX_NESTED_BLOCK_DEPTH ? (
            parseInnerMarkdownBlocks(innerSource, 'md-c-q', depth + 1)
          ) : (
            <p className="aiwb-msg__text aiwb-md__p">
              {parseParagraphLines(quoteLines, 'md-c-q')}
            </p>
          )}
        </blockquote>
      );
    }

    if (isTableStart(lines, cursor)) {
      const headerCells = parseTableCells(lines[cursor]);
      const alignments =
        parseSeparatorAlignments(lines[cursor + 1], headerCells.length) ?? [];
      cursor += 2;
      const bodyRows: string[][] = [];
      while (cursor < lines.length && isTableBodyRow(lines[cursor])) {
        bodyRows.push(parseTableCells(lines[cursor]));
        cursor += 1;
      }

      return (
        <div key="md-c" className="aiwb-md__table-wrap">
          <table className="aiwb-md__table">
            <thead>
              <tr>
                {headerCells.map((cell, colIndex) => {
                  const align = alignments[colIndex];
                  const style: CSSProperties | undefined = align
                    ? { textAlign: align }
                    : undefined;
                  return (
                    <th key={`md-c-th-${colIndex}`} style={style}>
                      {parseInlineTokens(cell, `md-c-th-${colIndex}`)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            {bodyRows.length > 0 ? (
              <tbody>
                {bodyRows.map((row, rowIndex) => (
                  <tr key={`md-c-tr-${rowIndex}`}>
                    {headerCells.map((_, colIndex) => {
                      const align = alignments[colIndex];
                      const style: CSSProperties | undefined = align
                        ? { textAlign: align }
                        : undefined;
                      return (
                        <td
                          key={`md-c-td-${rowIndex}-${colIndex}`}
                          style={style}
                        >
                          {parseInlineTokens(
                            row[colIndex] ?? '',
                            `md-c-td-${rowIndex}-${colIndex}`,
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            ) : null}
          </table>
        </div>
      );
    }

    const firstList = parseListLine(line);
    if (firstList) {
      const baseIndent = firstList.indent;
      const topKind = firstList.kind;
      const listEntries: ParsedListLine[] = [];
      while (cursor < lines.length) {
        const nextList = parseListLine(lines[cursor]);
        if (!nextList) {
          break;
        }
        if (nextList.indent < baseIndent + 2 && nextList.kind !== topKind) {
          break;
        }
        listEntries.push(nextList);
        cursor += 1;
      }
      const tree = buildNestedListTree(listEntries);
      return renderListNode(tree, 'md-c', false);
    }

    const paragraphLines: string[] = [lines[cursor]];
    cursor += 1;
    while (cursor < lines.length && !isBlockBoundary(lines, cursor, depth)) {
      paragraphLines.push(lines[cursor]);
      cursor += 1;
    }
    return (
      <p key="md-c" className="aiwb-msg__text aiwb-md__p">
        {parseParagraphLines(paragraphLines, 'md-c')}
      </p>
    );
  }
  return null;
};

const parseChunkWithCache = (
  cacheKey: string,
  chunk: string,
  cacheLimit = CHUNK_CACHE_LIMIT,
): ReactElement | null => {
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
    while (chunkCache.size > cacheLimit) {
      const oldestKey = chunkCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      chunkCache.delete(oldestKey);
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

/** 流式活跃尾块最多保留的渐入分段数：超过后旧前缀已完全显形，自动合并为普通文本防 DOM 膨胀。 */
const MAX_STREAM_TAIL_SEGMENTS = 12;

/**
 * UTF-16 代理对安全地按真实帧推进切点（cuts）切分活跃尾块纯文本：
 * - 单次整段到达时保持单个完整节点（不拆散整句，也不破坏文本匹配）；
 * - 逐帧流式追加时仅为最新到达的增量片段包裹 `.aiwb-stream-seg`，并以绝对字符偏移为 key 防闪烁；
 * - 早于最近 MAX_STREAM_TAIL_SEGMENTS 帧的已显形前缀自动合回纯文本，保持轻量 DOM。
 */
const splitTextByStreamCuts = (
  text: string,
  textBaseOffset: number,
  cuts: readonly number[] | undefined,
): ReactNode[] => {
  if (!text) {
    return [];
  }
  const textEndOffset = textBaseOffset + text.length;
  const relevantCuts: number[] = [];
  if (cuts && cuts.length > 0) {
    for (const cut of cuts) {
      if (cut > textBaseOffset && cut < textEndOffset) {
        if (relevantCuts.length === 0 || relevantCuts[relevantCuts.length - 1] !== cut) {
          relevantCuts.push(cut);
        }
      }
    }
  }

  if (relevantCuts.length === 0) {
    return [
      <span key={`seg-${textBaseOffset}`} className="aiwb-stream-seg">
        {text}
      </span>,
    ];
  }

  const tailStartIndex = Math.max(0, relevantCuts.length - (MAX_STREAM_TAIL_SEGMENTS - 1));
  const nodes: ReactNode[] = [];
  let cursor = 0;

  if (tailStartIndex > 0) {
    let prefixEnd = relevantCuts[tailStartIndex - 1] - textBaseOffset;
    if (prefixEnd > 0 && prefixEnd < text.length) {
      const lastCode = text.charCodeAt(prefixEnd - 1);
      if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
        prefixEnd += 1;
      }
      nodes.push(text.slice(0, prefixEnd));
      cursor = prefixEnd;
    }
  }

  for (let i = tailStartIndex; i < relevantCuts.length; i += 1) {
    let end = relevantCuts[i] - textBaseOffset;
    if (end <= cursor || end >= text.length) {
      continue;
    }
    const lastCode = text.charCodeAt(end - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      end += 1;
    }
    if (end <= cursor) {
      continue;
    }
    nodes.push(
      <span key={`seg-${textBaseOffset + cursor}`} className="aiwb-stream-seg">
        {text.slice(cursor, end)}
      </span>,
    );
    cursor = end;
  }

  if (cursor < text.length) {
    nodes.push(
      <span key={`seg-${textBaseOffset + cursor}`} className="aiwb-stream-seg">
        {text.slice(cursor)}
      </span>,
    );
  }
  return nodes;
};

const flattenReactNodes = (children: ReactNode): ReactNode[] => {
  const result: ReactNode[] = [];
  const walk = (node: ReactNode) => {
    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item);
      }
    } else if (node !== null && node !== undefined && typeof node !== 'boolean') {
      result.push(node);
    }
  };
  walk(children);
  return result;
};

/**
 * 计算与 decorateStreamingTailBlock 完全一致的可见字符偏移长度：
 * 行内语法（**加粗** / [文字](链接) / `代码`）只按渲染后的可见文本计量，
 * 列表项与引用块内子块分别按相同步长累加，避免 streamCuts 与节点偏移错位。
 */
const measureStreamingNodeLength = (node: ReactNode): number => {
  if (typeof node === 'string') {
    return node.length;
  }
  if (typeof node === 'number') {
    return String(node).length;
  }
  if (Array.isArray(node)) {
    return node.reduce<number>((sum, item) => sum + measureStreamingNodeLength(item), 0);
  }
  if (isValidElement(node)) {
    if (node.type === 'br') {
      return 1;
    }
    const props = node.props as { children?: ReactNode };
    if (node.type === 'ul' || node.type === 'ol') {
      const items = flattenReactNodes(props.children);
      let total = 0;
      for (const item of items) {
        if (isValidElement(item) && item.type === 'li') {
          const liProps = item.props as { children?: ReactNode };
          total += measureStreamingNodeLength(liProps.children) + 1;
        } else {
          total += measureStreamingNodeLength(item);
        }
      }
      return total;
    }
    if (node.type === 'blockquote') {
      const inner = flattenReactNodes(props.children);
      let total = 0;
      for (let idx = 0; idx < inner.length; idx += 1) {
        total += measureStreamingNodeLength(inner[idx]);
        if (idx < inner.length - 1) {
          total += 1;
        }
      }
      return total;
    }
    return props.children !== undefined ? measureStreamingNodeLength(props.children) : 1;
  }
  return 0;
};

const decorateStreamingContainerChildren = (
  children: ReactNode,
  baseOffset: number,
  cuts: readonly number[] | undefined,
): { nodes: ReactNode[]; nextOffset: number } => {
  const flat = flattenReactNodes(children);
  let offset = baseOffset;
  const nextChildren: ReactNode[] = [];
  for (const child of flat) {
    if (typeof child === 'string') {
      if (child.length > 0) {
        nextChildren.push(...splitTextByStreamCuts(child, offset, cuts));
        offset += child.length;
      }
    } else if (isValidElement(child) && (child.type === 'ul' || child.type === 'ol')) {
      const decorated = decorateStreamingTailBlock(child, offset, cuts);
      nextChildren.push(decorated.element);
      offset = decorated.nextOffset;
    } else {
      nextChildren.push(child);
      offset += measureStreamingNodeLength(child);
    }
  }
  return { nodes: nextChildren, nextOffset: offset };
};

/** 仅装饰流式活跃尾块的段落/列表纯文本节点，不触碰代码块、KaTeX 公式与链接内部结构。 */
const decorateStreamingTailBlock = (
  element: ReactElement,
  chunkBaseOffset: number,
  cuts: readonly number[] | undefined,
): { element: ReactElement; nextOffset: number } => {
  const props = element.props as { className?: string; children?: ReactNode };
  if (element.type === 'p') {
    if (props.className?.includes('aiwb-md__math')) {
      return {
        element,
        nextOffset: chunkBaseOffset + measureStreamingNodeLength(element),
      };
    }
    const { nodes, nextOffset } = decorateStreamingContainerChildren(
      props.children,
      chunkBaseOffset,
      cuts,
    );
    return {
      element: cloneElement(element, undefined, nodes),
      nextOffset,
    };
  }
  if (element.type === 'ul' || element.type === 'ol') {
    const items = flattenReactNodes(props.children);
    let offset = chunkBaseOffset;
    const nextItems = items.map((item) => {
      if (isValidElement(item) && item.type === 'li') {
        const liProps = item.props as { children?: ReactNode };
        const res = decorateStreamingContainerChildren(liProps.children, offset, cuts);
        offset = res.nextOffset + 1;
        return cloneElement(item, undefined, res.nodes);
      }
      offset += measureStreamingNodeLength(item);
      return item;
    });
    return {
      element: cloneElement(element, undefined, nextItems),
      nextOffset: offset,
    };
  }
  if (element.type === 'blockquote') {
    const inner = flattenReactNodes(props.children);
    let offset = chunkBaseOffset;
    const nextInner = inner.map((child, idx) => {
      if (idx === inner.length - 1 && isValidElement(child)) {
        const res = decorateStreamingTailBlock(child, offset, cuts);
        offset = res.nextOffset;
        return res.element;
      }
      offset += measureStreamingNodeLength(child) + (idx < inner.length - 1 ? 1 : 0);
      return child;
    });
    return {
      element: cloneElement(element, undefined, nextInner),
      nextOffset: offset,
    };
  }
  return {
    element,
    nextOffset: chunkBaseOffset + measureStreamingNodeLength(element),
  };
};

/**
 * 流式渲染专用入口：一次解析同时返回块级元素与可见文本总长度（用于帧间 streamCuts 对齐）。
 */
export const renderChatMarkdownStreaming = (
  source: string,
  streamCuts?: readonly number[],
): { blocks: ReactNode[]; visibleLength: number } => {
  const normalizedSource = source.replace(/\r\n/g, '\n');
  const chunks = splitChatMarkdownChunks(normalizedSource);
  const chunkCacheLimit = Math.max(CHUNK_CACHE_LIMIT, chunks.length + 64);
  const blocks: ReactNode[] = [];
  const occurrenceCounts = new Map<string, number>();
  const lastChunkIndex = chunks.length - 1;
  let visibleOffset = 0;

  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    const occurrence = occurrenceCounts.get(chunk) ?? 0;
    occurrenceCounts.set(chunk, occurrence + 1);

    if (index === lastChunkIndex) {
      const parsed = parseChatChunkUncached(chunk);
      if (parsed) {
        const { element, nextOffset } = decorateStreamingTailBlock(
          parsed,
          visibleOffset,
          streamCuts,
        );
        blocks.push(cloneElement(element, { key: `md-${blocks.length}` }));
        visibleOffset = nextOffset;
      }
      continue;
    }

    const parsed = parseChunkWithCache(
      occurrence === 0 ? chunk : `${occurrence} ${chunk}`,
      chunk,
      chunkCacheLimit,
    );
    if (parsed) {
      blocks.push(cloneElement(parsed, { key: `md-${blocks.length}` }));
      visibleOffset += measureStreamingNodeLength(parsed) + 1;
    }
  }

  return { blocks, visibleLength: visibleOffset };
};

/** 将一段 markdown 源文本解析为块级 React 元素数组（整段 + chunk 两级 LRU 缓存；streaming 模式仅对活跃尾块注入渐入分段）。 */
export const renderChatMarkdown = (
  source: string,
  options?: { streaming?: boolean; streamCuts?: readonly number[] },
): ReactNode[] => {
  const streaming = options?.streaming === true;
  if (streaming) {
    return renderChatMarkdownStreaming(source, options?.streamCuts).blocks;
  }

  const cached = markdownCache.get(source);
  if (cached) {
    markdownCache.delete(source);
    markdownCache.set(source, cached);
    return cached;
  }

  const chunks = splitChatMarkdownChunks(source);
  const chunkCacheLimit = Math.max(CHUNK_CACHE_LIMIT, chunks.length + 64);
  const blocks: ReactNode[] = [];
  const occurrenceCounts = new Map<string, number>();

  for (let index = 0; index < chunks.length; index += 1) {
    const chunk = chunks[index];
    const occurrence = occurrenceCounts.get(chunk) ?? 0;
    occurrenceCounts.set(chunk, occurrence + 1);

    const parsed = parseChunkWithCache(
      occurrence === 0 ? chunk : `${occurrence} ${chunk}`,
      chunk,
      chunkCacheLimit,
    );
    if (parsed) {
      blocks.push(cloneElement(parsed, { key: `md-${blocks.length}` }));
    }
  }

  markdownCache.set(source, blocks);
  if (markdownCache.size > MARKDOWN_CACHE_LIMIT) {
    const oldestKey = markdownCache.keys().next().value;
    if (oldestKey !== undefined) {
      markdownCache.delete(oldestKey);
    }
  }
  return blocks;
};

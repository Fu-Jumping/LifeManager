import React from 'react';
import { decodeCommonHtmlEntities } from '../../utils/markdownPlainText';
import { isSafeExternalLinkUrl, isSafeImageSrc, resolveLocalMediaDisplayUrl } from '../../utils/urlUtils';
import { buildExportRootCssVars, type ExportPalette } from './exportThemeTokens';
import { ExportCheckmarkSvg } from './exportSvgCharts';
import './SummaryExport.css';

const ESCAPABLE_MARKDOWN_CHARS = '\\`*_{}[]()#+-.!~<>|&=$';
const WORD_CHAR_RE = /[\p{L}\p{N}_]/u;
const WHITESPACE_RE = /\s/;
const AUTOLINK_RE = /^https?:\/\/[^\s<>]+/i;
const TRAILING_AUTOLINK_PUNCT_RE = /[.,;:!?'"，。；：！？、）》】」』]+$/;

type TableAlign = 'left' | 'center' | 'right' | undefined;

type ParsedBlock =
  | { kind: 'heading'; key: string; level: 1 | 2 | 3 | 4 | 5 | 6; text: string }
  | { kind: 'paragraph'; key: string; lines: string[] }
  | { kind: 'blockquote'; key: string; rawLines: string[] }
  | { kind: 'code'; key: string; language?: string; code: string }
  | { kind: 'hr'; key: string }
  | { kind: 'table'; key: string; headers: string[]; alignments: TableAlign[]; rows: string[][] }
  | { kind: 'image'; key: string; alt: string; src: string; title?: string }
  | { kind: 'list'; key: string; list: ParsedList }
  | { kind: 'spacer'; key: string };

interface ParsedListItem {
  key: string;
  text: string;
  checked?: boolean;
  children: ParsedList[];
}

interface ParsedList {
  ordered: boolean;
  start: number;
  indent: number;
  items: ParsedListItem[];
}

interface ParsedListLine {
  ordered: boolean;
  start: number;
  indent: number;
  text: string;
  checked?: boolean;
}

const isEscapedAt = (text: string, index: number): boolean => {
  let slashCount = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) {
    slashCount += 1;
  }
  return slashCount % 2 === 1;
};

const isWhitespace = (ch: string | undefined): boolean => {
  if (!ch) return true;
  return WHITESPACE_RE.test(ch);
};

const isWordChar = (ch: string | undefined): boolean => {
  if (!ch) return false;
  return WORD_CHAR_RE.test(ch);
};

const countLeadingIndent = (rawLine: string): number => {
  let width = 0;
  for (const ch of rawLine) {
    if (ch === ' ') width += 1;
    else if (ch === '\t') width += 2;
    else break;
  }
  return width;
};

const parseFenceOpen = (line: string): { char: '`' | '~'; length: number; language?: string } | null => {
  const match = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return null;
  const marker = match[1]!;
  const info = match[2] ?? '';
  const char = marker[0] as '`' | '~';
  // CommonMark §4.5: backtick fence info strings cannot contain backticks.
  if (char === '`' && info.includes('`')) {
    return null;
  }
  const language = info.trim().split(/\s+/)[0] || undefined;
  return { char, length: marker.length, language };
};

const isFenceClose = (line: string, char: '`' | '~', openLength: number): boolean => {
  const match = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(line);
  return Boolean(match && match[1]![0] === char && match[1]!.length >= openLength);
};

const isHorizontalRule = (line: string): boolean => {
  const trimmed = line.trim();
  if (!trimmed) return false;
  return /^(?:-\s*){3,}$|^(?:\*\s*){3,}$|^(?:_\s*){3,}$/.test(trimmed);
};

const parseHeading = (line: string): { level: 1 | 2 | 3 | 4 | 5 | 6; text: string } | null => {
  const match = /^\s{0,3}(#{1,6})\s+(.*)$/.exec(line);
  if (!match) return null;
  return {
    level: match[1]!.length as 1 | 2 | 3 | 4 | 5 | 6,
    text: match[2]!.replace(/\s+#+\s*$/, '').trim(),
  };
};

const parseListLine = (line: string): ParsedListLine | null => {
  if (isHorizontalRule(line)) return null;
  const indent = countLeadingIndent(line);
  const taskMatch = /^\s*[-*+]\s+\[([ xX])\](?:\s+(.*)|$)/.exec(line);
  if (taskMatch) {
    return {
      ordered: false,
      start: 1,
      indent,
      checked: taskMatch[1]!.toLowerCase() === 'x',
      text: taskMatch[2] ?? '',
    };
  }
  const bulletMatch = /^\s*[-*+]\s+(.*)$/.exec(line);
  if (bulletMatch) {
    return {
      ordered: false,
      start: 1,
      indent,
      text: bulletMatch[1] ?? '',
    };
  }
  const orderedTaskMatch = /^\s*(\d+)[.)]\s+\[([ xX])\](?:\s+(.*)|$)/.exec(line);
  if (orderedTaskMatch) {
    return {
      ordered: true,
      start: Number.parseInt(orderedTaskMatch[1]!, 10) || 1,
      indent,
      checked: orderedTaskMatch[2]!.toLowerCase() === 'x',
      text: orderedTaskMatch[3] ?? '',
    };
  }
  const orderedMatch = /^\s*(\d+)[.)]\s+(.*)$/.exec(line);
  if (orderedMatch) {
    return {
      ordered: true,
      start: Number.parseInt(orderedMatch[1]!, 10) || 1,
      indent,
      text: orderedMatch[2] ?? '',
    };
  }
  return null;
};

const parseStandaloneImage = (line: string): { alt: string; src: string; title?: string } | null => {
  const trimmed = line.trim();
  if (!trimmed.startsWith('![')) return null;
  const parsed = parseMarkdownLinkOrImageAt(trimmed, 0, true);
  if (!parsed || parsed.endIndex !== trimmed.length) return null;
  return {
    alt: parsed.label,
    src: parsed.rawUrl,
    ...(parsed.title ? { title: parsed.title } : {}),
  };
};

const splitTableCells = (line: string): string[] => {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith('|') && !isEscapedAt(trimmed, trimmed.length - 1)) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = '';
  let i = 0;
  while (i < trimmed.length) {
    const ch = trimmed[i]!;
    if (ch === '`') {
      const spanEnd = findClosingCodeSpanEnd(trimmed, i);
      if (spanEnd > i) {
        current += trimmed.slice(i, spanEnd);
        i = spanEnd;
        continue;
      }
    }
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      current += '|';
      i += 2;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      i += 1;
      continue;
    }
    current += ch;
    i += 1;
  }
  cells.push(current.trim());
  return cells;
};

const parseTableAlignments = (separatorLine: string, expectedCols: number): TableAlign[] | null => {
  if (!separatorLine.includes('|')) return null;
  const cells = splitTableCells(separatorLine);
  if (cells.length !== expectedCols || expectedCols === 0) return null;
  const alignments: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{1,}:?$/.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    if (left && right) alignments.push('center');
    else if (right) alignments.push('right');
    else if (left) alignments.push('left');
    else alignments.push(undefined);
  }
  return alignments;
};

const isTableHeaderCandidate = (line: string): boolean => (
  Boolean(line.trim())
  && line.includes('|')
  && !parseFenceOpen(line)
  && !parseHeading(line)
  && !/^\s*>/.test(line)
  && !isHorizontalRule(line)
  && !parseListLine(line)
);

const isTableStartAt = (lines: string[], index: number): boolean => {
  if (index + 1 >= lines.length) return false;
  if (!isTableHeaderCandidate(lines[index]!)) return false;
  const headerCells = splitTableCells(lines[index]!);
  if (headerCells.length === 0) return false;
  return parseTableAlignments(lines[index + 1]!, headerCells.length) !== null;
};

const isTableBodyRow = (line: string): boolean => (
  Boolean(line.trim())
  && line.includes('|')
  && !parseFenceOpen(line)
  && !parseHeading(line)
  && !/^\s*>/.test(line)
  && !isHorizontalRule(line)
);

const findClosingCodeSpanEnd = (text: string, openIndex: number): number => {
  let tickCount = 0;
  while (openIndex + tickCount < text.length && text[openIndex + tickCount] === '`') {
    tickCount += 1;
  }
  if (tickCount === 0) return -1;
  const startContent = openIndex + tickCount;
  let cursor = startContent;
  while (cursor < text.length) {
    if (text[cursor] === '`') {
      let runLen = 0;
      while (cursor + runLen < text.length && text[cursor + runLen] === '`') {
        runLen += 1;
      }
      if (runLen === tickCount) {
        return cursor + runLen;
      }
      cursor += runLen;
      continue;
    }
    if (text[cursor] === '\n') {
      return -1;
    }
    cursor += 1;
  }
  return -1;
};

const normalizeCodeSpanContent = (raw: string): string => {
  if (raw.length >= 2 && raw.startsWith(' ') && raw.endsWith(' ') && raw.trim().length > 0) {
    return raw.slice(1, -1);
  }
  return raw;
};

const parseMarkdownLinkOrImageAt = (
  text: string,
  openIndex: number,
  isImage: boolean,
): { label: string; rawUrl: string; title?: string; endIndex: number } | null => {
  const bracketStart = isImage ? openIndex + 1 : openIndex;
  if (isImage && text[openIndex] !== '!') return null;
  if (text[bracketStart] !== '[') return null;

  let bracketDepth = 0;
  let closeBracket = -1;
  for (let i = bracketStart; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\n') return null;
    if (ch === '`' && !isEscapedAt(text, i)) {
      const spanEnd = findClosingCodeSpanEnd(text, i);
      if (spanEnd > i) {
        i = spanEnd - 1;
        continue;
      }
    }
    if (ch === '[' && !isEscapedAt(text, i)) {
      bracketDepth += 1;
    } else if (ch === ']' && !isEscapedAt(text, i)) {
      bracketDepth -= 1;
      if (bracketDepth === 0) {
        closeBracket = i;
        break;
      }
    }
  }

  if (closeBracket < 0 || text[closeBracket + 1] !== '(') {
    return null;
  }
  if (!isImage && closeBracket <= bracketStart + 1) {
    return null;
  }

  const label = text.slice(bracketStart + 1, closeBracket);
  let i = closeBracket + 2;
  while (i < text.length && isWhitespace(text[i]) && text[i] !== '\n') {
    i += 1;
  }
  if (i >= text.length || text[i] === '\n') return null;

  let rawUrl = '';
  if (text[i] === '<') {
    const closeAngle = text.indexOf('>', i + 1);
    if (closeAngle < 0) return null;
    rawUrl = text.slice(i + 1, closeAngle).trim();
    i = closeAngle + 1;
  } else {
    const urlStart = i;
    let parenDepth = 0;
    while (i < text.length) {
      const ch = text[i]!;
      if (ch === '\n') return null;
      if (ch === '\\' && i + 1 < text.length) {
        i += 2;
        continue;
      }
      if (ch === '(') {
        parenDepth += 1;
        i += 1;
        continue;
      }
      if (ch === ')') {
        if (parenDepth === 0) {
          break;
        }
        parenDepth -= 1;
        i += 1;
        continue;
      }
      if (isWhitespace(ch)) {
        break;
      }
      i += 1;
    }
    rawUrl = text.slice(urlStart, i);
  }

  if (!rawUrl && !isImage) {
    return null;
  }

  while (i < text.length && isWhitespace(text[i]) && text[i] !== '\n') {
    i += 1;
  }

  let title: string | undefined;
  if (text[i] === '"' || text[i] === "'") {
    const quote = text[i]!;
    let titleEnd = -1;
    for (let j = i + 1; j < text.length; j += 1) {
      const ch = text[j]!;
      if (ch === '\n') return null;
      if (ch === quote && !isEscapedAt(text, j)) {
        titleEnd = j;
        break;
      }
    }
    if (titleEnd < 0) return null;
    title = decodeCommonHtmlEntities(text.slice(i + 1, titleEnd).replace(/\\(["'\\])/g, '$1'));
    i = titleEnd + 1;
    while (i < text.length && isWhitespace(text[i]) && text[i] !== '\n') {
      i += 1;
    }
  }

  if (text[i] !== ')') {
    return null;
  }

  return {
    label,
    rawUrl: decodeCommonHtmlEntities(rawUrl.replace(/\\([()\\])/g, '$1')),
    ...(title ? { title } : {}),
    endIndex: i + 1,
  };
};

const canOpenMarker = (text: string, index: number, marker: '*' | '_' | '~', len: number): boolean => {
  const after = text[index + len];
  if (!after || isWhitespace(after) || after === '\n') {
    return false;
  }
  if (marker === '_') {
    const before = text[index - 1];
    if (isWordChar(before)) {
      return false;
    }
  }
  return true;
};

const canCloseMarker = (text: string, index: number, marker: '*' | '_' | '~', len: number): boolean => {
  const before = text[index - 1];
  if (!before || isWhitespace(before) || before === '\n') {
    return false;
  }
  if (marker === '_') {
    const after = text[index + len];
    if (isWordChar(after)) {
      return false;
    }
  }
  return true;
};

const skipAtomicInlineAt = (text: string, index: number): number => {
  const ch = text[index];
  if (ch === '`' && !isEscapedAt(text, index)) {
    const spanEnd = findClosingCodeSpanEnd(text, index);
    if (spanEnd > index) return spanEnd;
  }
  if (ch === '!' && text[index + 1] === '[' && !isEscapedAt(text, index)) {
    const img = parseMarkdownLinkOrImageAt(text, index, true);
    if (img) return img.endIndex;
  }
  if (ch === '[' && !isEscapedAt(text, index)) {
    const link = parseMarkdownLinkOrImageAt(text, index, false);
    if (link) return link.endIndex;
  }
  return -1;
};

const findClosingDoubleMarker = (text: string, from: number, marker: '*' | '_' | '~'): number => {
  for (let i = from; i <= text.length - 2; i += 1) {
    const ch = text[i]!;
    if (ch === '\n') return -1;
    const skipTo = skipAtomicInlineAt(text, i);
    if (skipTo > i) {
      i = skipTo - 1;
      continue;
    }
    if (ch === marker && text[i + 1] === marker && !isEscapedAt(text, i)) {
      // Handle `**bold *italic***`: closing triple belongs to inner italic + outer bold.
      if (i > from && text[i + 2] === marker && (marker === '*' || marker === '_')) {
        if (canCloseMarker(text, i + 1, marker, 2)) {
          return i + 1;
        }
      }
      if (i > from && canCloseMarker(text, i, marker, 2)) {
        return i;
      }
    }
  }
  return -1;
};

const findClosingSingleMarker = (text: string, from: number, marker: '*' | '_'): number => {
  for (let i = from; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\n') return -1;
    const skipTo = skipAtomicInlineAt(text, i);
    if (skipTo > i) {
      i = skipTo - 1;
      continue;
    }
    if (ch === marker && !isEscapedAt(text, i)) {
      if (text[i + 1] === marker) {
        // Skip balanced inner strong span `**...**` inside italic `*a **b** c*`.
        const innerClose = findClosingDoubleMarker(text, i + 2, marker);
        if (innerClose > i + 2) {
          i = innerClose + 1;
          continue;
        }
        i += 1;
        continue;
      }
      if (i > from && canCloseMarker(text, i, marker, 1)) {
        return i;
      }
    }
  }
  return -1;
};

const findClosingTripleMarker = (text: string, from: number, marker: '*' | '_'): number => {
  for (let i = from; i <= text.length - 3; i += 1) {
    const ch = text[i]!;
    if (ch === '\n') return -1;
    const skipTo = skipAtomicInlineAt(text, i);
    if (skipTo > i) {
      i = skipTo - 1;
      continue;
    }
    if (
      ch === marker
      && text[i + 1] === marker
      && text[i + 2] === marker
      && !isEscapedAt(text, i)
      && i > from
      && canCloseMarker(text, i, marker, 3)
    ) {
      return i;
    }
  }
  return -1;
};

const ExportAllowExternalImagesContext = React.createContext(false);

const ExportImageElement: React.FC<{
  rawSrc: string;
  baseDir?: string;
  alt: string;
  title?: string;
  inline?: boolean;
}> = ({ rawSrc, baseDir, alt, title, inline = false }) => {
  const allowExternalImages = React.useContext(ExportAllowExternalImagesContext);
  const resolvedSrc = resolveExportImageSrc(rawSrc, baseDir, allowExternalImages);
  const [loadFailed, setLoadFailed] = React.useState(false);

  React.useEffect(() => {
    setLoadFailed(false);
  }, [resolvedSrc]);

  if (!resolvedSrc) {
    if (inline) return <>{alt ? `[图片：${alt}]` : '[图片]'}</>;
    return null;
  }
  if (loadFailed) {
    if (inline) {
      return <>{alt ? `[图片无法加载：${alt}]` : '[图片无法加载]'}</>;
    }
    return (
      <figure className="lm-export-md__image lm-export-md__image--broken" data-image-fallback="true">
        <figcaption>{alt ? `图片无法加载：${alt}` : '图片无法加载'}</figcaption>
      </figure>
    );
  }
  if (inline) {
    return (
      <img
        className="lm-export-md__inline-img"
        src={resolvedSrc}
        alt={alt}
        title={title}
        crossOrigin="anonymous"
        onError={() => setLoadFailed(true)}
      />
    );
  }
  return (
    <figure className="lm-export-md__image">
      <img
        src={resolvedSrc}
        alt={alt}
        title={title}
        crossOrigin="anonymous"
        onError={() => setLoadFailed(true)}
      />
      {alt ? <figcaption>{alt}</figcaption> : null}
    </figure>
  );
};

const resolveExportImageSrc = (
  rawSrc: string,
  baseDir?: string,
  allowExternalImages = false,
): string | null => {
  const trimmed = rawSrc.trim();
  if (!trimmed) return null;
  if (!allowExternalImages && /^https?:\/\//i.test(trimmed)) return null;
  const resolved = resolveLocalMediaDisplayUrl(trimmed, baseDir ? { baseDir } : undefined);
  if (!resolved || !isSafeImageSrc(resolved)) return null;
  if (!allowExternalImages && /^https?:\/\//i.test(resolved)) return null;
  return resolved;
};

const renderInlineMarkdownNodes = (
  text: string,
  options?: { allowLinks?: boolean; keyPrefix?: string; baseDir?: string },
): React.ReactNode[] => {
  const allowLinks = options?.allowLinks ?? true;
  const keyPrefix = options?.keyPrefix ?? 'md';
  const baseDir = options?.baseDir;
  const nodes: React.ReactNode[] = [];
  let plainBuffer = '';
  let tokenIndex = 0;
  let cursor = 0;

  const flushPlain = () => {
    if (plainBuffer) {
      nodes.push(decodeCommonHtmlEntities(plainBuffer));
      plainBuffer = '';
    }
  };

  while (cursor < text.length) {
    const ch = text[cursor]!;

    // Backslash escape
    if (ch === '\\' && cursor + 1 < text.length && ESCAPABLE_MARKDOWN_CHARS.includes(text[cursor + 1]!)) {
      plainBuffer += text[cursor + 1]!;
      cursor += 2;
      continue;
    }

    // Inline code (multi-backtick safe; no backslash escaping inside code spans)
    if (ch === '`') {
      const spanEnd = findClosingCodeSpanEnd(text, cursor);
      if (spanEnd > cursor) {
        let tickCount = 0;
        while (cursor + tickCount < text.length && text[cursor + tickCount] === '`') {
          tickCount += 1;
        }
        flushPlain();
        const rawCode = text.slice(cursor + tickCount, spanEnd - tickCount);
        nodes.push(
          <code key={`${keyPrefix}-code-${tokenIndex}`}>
            {normalizeCodeSpanContent(rawCode)}
          </code>,
        );
        tokenIndex += 1;
        cursor = spanEnd;
        continue;
      }
    }

    // Inline `<br>` / `<br/>`
    if (ch === '<') {
      const brMatch = /^<br\s*\/?>/i.exec(text.slice(cursor));
      if (brMatch) {
        flushPlain();
        nodes.push(<br key={`${keyPrefix}-br-${tokenIndex}`} />);
        tokenIndex += 1;
        cursor += brMatch[0].length;
        continue;
      }
      // Angle-bracket autolink `<https://...>`
      const autoAngleMatch = /^<(https?:\/\/[^\s<>]+)>/i.exec(text.slice(cursor));
      if (autoAngleMatch && allowLinks) {
        const url = decodeCommonHtmlEntities(autoAngleMatch[1]!);
        if (isSafeExternalLinkUrl(url)) {
          flushPlain();
          nodes.push(
            <a
              key={`${keyPrefix}-ang-${tokenIndex}`}
              href={url}
              target="_blank"
              rel="noopener noreferrer"
            >
              {url}
            </a>,
          );
          tokenIndex += 1;
          cursor += autoAngleMatch[0].length;
          continue;
        }
      }
    }

    // Inline image `![alt](url "title")` — never fall through to `!<a href>`
    if (ch === '!' && text[cursor + 1] === '[') {
      const parsedImg = parseMarkdownLinkOrImageAt(text, cursor, true);
      if (parsedImg) {
        flushPlain();
        const decodedAlt = decodeCommonHtmlEntities(parsedImg.label);
        nodes.push(
          <ExportImageElement
            key={`${keyPrefix}-img-${tokenIndex}`}
            rawSrc={parsedImg.rawUrl}
            baseDir={baseDir}
            alt={decodedAlt}
            title={parsedImg.title}
            inline
          />,
        );
        tokenIndex += 1;
        cursor = parsedImg.endIndex;
        continue;
      }
    }

    // Links `[label](url "title")`
    if (allowLinks && ch === '[') {
      const parsedLink = parseMarkdownLinkOrImageAt(text, cursor, false);
      if (parsedLink) {
        flushPlain();
        const trimmedUrl = parsedLink.rawUrl.trim();
        const labelNodes = renderInlineMarkdownNodes(parsedLink.label, {
          allowLinks: false,
          keyPrefix: `${keyPrefix}-link-${tokenIndex}`,
          baseDir,
        });
        if (isSafeExternalLinkUrl(trimmedUrl)) {
          nodes.push(
            <a
              key={`${keyPrefix}-a-${tokenIndex}`}
              href={trimmedUrl}
              title={parsedLink.title}
              target="_blank"
              rel="noopener noreferrer"
            >
              {labelNodes}
            </a>,
          );
        } else {
          nodes.push(
            <React.Fragment key={`${keyPrefix}-txt-${tokenIndex}`}>{labelNodes}</React.Fragment>,
          );
        }
        tokenIndex += 1;
        cursor = parsedLink.endIndex;
        continue;
      }
    }

    // Bare autolinks `https://...` or `http://...`
    if (allowLinks && (ch === 'h' || ch === 'H')) {
      const prevChar = cursor > 0 ? text[cursor - 1] : undefined;
      if (!prevChar || !isWordChar(prevChar)) {
        const autoMatch = AUTOLINK_RE.exec(text.slice(cursor));
        if (autoMatch) {
          const rawMatched = autoMatch[0]!;
          const cleanedUrl = rawMatched.replace(TRAILING_AUTOLINK_PUNCT_RE, '');
          if (cleanedUrl && isSafeExternalLinkUrl(cleanedUrl)) {
            flushPlain();
            nodes.push(
              <a
                key={`${keyPrefix}-url-${tokenIndex}`}
                href={cleanedUrl}
                target="_blank"
                rel="noopener noreferrer"
              >
                {cleanedUrl}
              </a>,
            );
            tokenIndex += 1;
            cursor += cleanedUrl.length;
            continue;
          }
        }
      }
    }

    // Triple emphasis `***...***` or `___...___` (plus `***bold** italic*`)
    if ((ch === '*' || ch === '_') && text[cursor + 1] === ch && text[cursor + 2] === ch) {
      if (canOpenMarker(text, cursor, ch, 3)) {
        const closeTriple = findClosingTripleMarker(text, cursor + 3, ch);
        const closeDouble = findClosingDoubleMarker(text, cursor + 3, ch);
        if (closeDouble > cursor + 3 && (closeTriple < 0 || closeDouble < closeTriple)) {
          const closeSingle = findClosingSingleMarker(text, closeDouble + 2, ch);
          if (closeSingle > closeDouble + 2) {
            flushPlain();
            const boldPart = text.slice(cursor + 3, closeDouble);
            const tailPart = text.slice(closeDouble + 2, closeSingle);
            nodes.push(
              <em key={`${keyPrefix}-combo-${tokenIndex}`}>
                <strong>
                  {renderInlineMarkdownNodes(boldPart, { allowLinks, keyPrefix: `${keyPrefix}-cb-${tokenIndex}`, baseDir })}
                </strong>
                {renderInlineMarkdownNodes(tailPart, { allowLinks, keyPrefix: `${keyPrefix}-ct-${tokenIndex}`, baseDir })}
              </em>,
            );
            tokenIndex += 1;
            cursor = closeSingle + 1;
            continue;
          }
        }
        if (closeTriple > cursor + 3) {
          flushPlain();
          const inner = text.slice(cursor + 3, closeTriple);
          nodes.push(
            <strong key={`${keyPrefix}-be-${tokenIndex}`}>
              <em>
                {renderInlineMarkdownNodes(inner, { allowLinks, keyPrefix: `${keyPrefix}-be-${tokenIndex}`, baseDir })}
              </em>
            </strong>,
          );
          tokenIndex += 1;
          cursor = closeTriple + 3;
          continue;
        }
      }
    }

    // Strong `**...**` or `__...__`
    if ((ch === '*' || ch === '_') && text[cursor + 1] === ch && text[cursor + 2] !== ch) {
      if (canOpenMarker(text, cursor, ch, 2)) {
        const closePair = findClosingDoubleMarker(text, cursor + 2, ch);
        if (closePair > cursor + 2) {
          flushPlain();
          const inner = text.slice(cursor + 2, closePair);
          nodes.push(
            <strong key={`${keyPrefix}-strong-${tokenIndex}`}>
              {renderInlineMarkdownNodes(inner, {
                allowLinks,
                keyPrefix: `${keyPrefix}-strong-${tokenIndex}`,
                baseDir,
              })}
            </strong>,
          );
          tokenIndex += 1;
          cursor = closePair + 2;
          continue;
        }
      }
    }

    // Strikethrough `~~...~~`
    if (ch === '~' && text[cursor + 1] === '~') {
      if (canOpenMarker(text, cursor, '~', 2)) {
        const closePair = findClosingDoubleMarker(text, cursor + 2, '~');
        if (closePair > cursor + 2) {
          flushPlain();
          const inner = text.slice(cursor + 2, closePair);
          nodes.push(
            <del key={`${keyPrefix}-del-${tokenIndex}`}>
              {renderInlineMarkdownNodes(inner, {
                allowLinks,
                keyPrefix: `${keyPrefix}-del-${tokenIndex}`,
                baseDir,
              })}
            </del>,
          );
          tokenIndex += 1;
          cursor = closePair + 2;
          continue;
        }
      }
    }

    // Emphasis `*...*` or `_..._`
    if ((ch === '*' || ch === '_') && text[cursor + 1] !== ch) {
      if (canOpenMarker(text, cursor, ch, 1)) {
        const closeSingle = findClosingSingleMarker(text, cursor + 1, ch);
        if (closeSingle > cursor + 1) {
          flushPlain();
          const inner = text.slice(cursor + 1, closeSingle);
          nodes.push(
            <em key={`${keyPrefix}-em-${tokenIndex}`}>
              {renderInlineMarkdownNodes(inner, {
                allowLinks,
                keyPrefix: `${keyPrefix}-em-${tokenIndex}`,
                baseDir,
              })}
            </em>,
          );
          tokenIndex += 1;
          cursor = closeSingle + 1;
          continue;
        }
      }
    }

    plainBuffer += ch;
    cursor += 1;
  }

  flushPlain();
  return nodes;
};

const buildNestedList = (listLines: ParsedListLine[], keyPrefix: string): ParsedList => {
  const first = listLines[0]!;
  let itemSeq = 0;
  const makeItem = (entry: ParsedListLine): ParsedListItem => ({
    key: `${keyPrefix}-li-${(itemSeq += 1)}`,
    text: entry.text,
    ...(entry.checked !== undefined ? { checked: entry.checked } : {}),
    children: [],
  });

  const root: ParsedList = {
    ordered: first.ordered,
    start: first.start,
    indent: first.indent,
    items: [makeItem(first)],
  };
  const stack: ParsedList[] = [root];

  for (let i = 1; i < listLines.length; i += 1) {
    const entry = listLines[i]!;
    while (stack.length > 1 && entry.indent < stack[stack.length - 1]!.indent) {
      stack.pop();
    }
    const current = stack[stack.length - 1]!;
    if (entry.indent >= current.indent + 2 && current.items.length > 0) {
      const parentItem = current.items[current.items.length - 1]!;
      const childList: ParsedList = {
        ordered: entry.ordered,
        start: entry.start,
        indent: entry.indent,
        items: [makeItem(entry)],
      };
      parentItem.children.push(childList);
      stack.push(childList);
      continue;
    }
    if (entry.ordered !== current.ordered && stack.length > 1) {
      stack.pop();
      const parentList = stack[stack.length - 1]!;
      const parentItem = parentList.items[parentList.items.length - 1]!;
      const siblingList: ParsedList = {
        ordered: entry.ordered,
        start: entry.start,
        indent: entry.indent,
        items: [makeItem(entry)],
      };
      parentItem.children.push(siblingList);
      stack.push(siblingList);
      continue;
    }
    current.items.push(makeItem(entry));
  }
  return root;
};

const parseExportBlocks = (markdown: string, keyPrefix = 'b'): ParsedBlock[] => {
  const lines = String(markdown ?? '').replace(/\r\n?/g, '\n').split('\n');
  const blocks: ParsedBlock[] = [];
  let cursor = 0;
  let seq = 0;
  const nextKey = (tag: string) => `${keyPrefix}-${tag}-${(seq += 1)}`;

  while (cursor < lines.length) {
    const line = lines[cursor]!;

    if (!line.trim()) {
      // Preserve intentional spacing between paragraphs lightly without exploding blank blocks.
      if (blocks.length > 0 && blocks[blocks.length - 1]!.kind !== 'spacer') {
        blocks.push({ kind: 'spacer', key: nextKey('sp') });
      }
      cursor += 1;
      continue;
    }

    const fenceOpen = parseFenceOpen(line);
    if (fenceOpen) {
      const codeLines: string[] = [];
      cursor += 1;
      while (cursor < lines.length && !isFenceClose(lines[cursor]!, fenceOpen.char, fenceOpen.length)) {
        codeLines.push(lines[cursor]!);
        cursor += 1;
      }
      if (cursor < lines.length) {
        cursor += 1;
      }
      blocks.push({
        kind: 'code',
        key: nextKey('code'),
        language: fenceOpen.language,
        code: codeLines.join('\n'),
      });
      continue;
    }

    const heading = parseHeading(line);
    if (heading) {
      blocks.push({ kind: 'heading', key: nextKey(`h${heading.level}`), level: heading.level, text: heading.text });
      cursor += 1;
      continue;
    }

    if (isHorizontalRule(line)) {
      blocks.push({ kind: 'hr', key: nextKey('hr') });
      cursor += 1;
      continue;
    }

    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (cursor < lines.length && /^\s*>\s?/.test(lines[cursor]!)) {
        quoteLines.push(lines[cursor]!.replace(/^\s*>\s?/, ''));
        cursor += 1;
      }
      if (quoteLines.some((item) => item.trim().length > 0)) {
        blocks.push({ kind: 'blockquote', key: nextKey('bq'), rawLines: quoteLines });
      }
      continue;
    }

    if (isTableStartAt(lines, cursor)) {
      const headers = splitTableCells(lines[cursor]!);
      const alignments = parseTableAlignments(lines[cursor + 1]!, headers.length) ?? [];
      cursor += 2;
      const rows: string[][] = [];
      while (cursor < lines.length && isTableBodyRow(lines[cursor]!)) {
        rows.push(splitTableCells(lines[cursor]!));
        cursor += 1;
      }
      blocks.push({ kind: 'table', key: nextKey('tbl'), headers, alignments, rows });
      continue;
    }

    const standaloneImg = parseStandaloneImage(line);
    if (standaloneImg) {
      blocks.push({ kind: 'image', key: nextKey('img'), ...standaloneImg });
      cursor += 1;
      continue;
    }

    const firstListLine = parseListLine(line);
    if (firstListLine) {
      const listLines: ParsedListLine[] = [firstListLine];
      cursor += 1;
      while (cursor < lines.length) {
        const nextList = parseListLine(lines[cursor]!);
        if (!nextList) break;
        if (nextList.indent < firstListLine.indent + 2 && nextList.ordered !== firstListLine.ordered) {
          break;
        }
        listLines.push(nextList);
        cursor += 1;
      }
      const listKey = nextKey('list');
      blocks.push({ kind: 'list', key: listKey, list: buildNestedList(listLines, listKey) });
      continue;
    }

    const paragraphLines: string[] = [line];
    cursor += 1;
    while (cursor < lines.length) {
      const peek = lines[cursor]!;
      if (
        !peek.trim()
        || parseFenceOpen(peek)
        || parseHeading(peek)
        || isHorizontalRule(peek)
        || /^\s*>\s?/.test(peek)
        || isTableStartAt(lines, cursor)
        || parseStandaloneImage(peek)
        || parseListLine(peek)
      ) {
        break;
      }
      paragraphLines.push(peek);
      cursor += 1;
    }
    blocks.push({ kind: 'paragraph', key: nextKey('p'), lines: paragraphLines });
  }

  // Drop trailing spacers
  while (blocks.length > 0 && blocks[blocks.length - 1]!.kind === 'spacer') {
    blocks.pop();
  }
  return blocks;
};

const renderParagraphLines = (
  lines: string[],
  keyPrefix: string,
  baseDir?: string,
): React.ReactNode[] =>
  lines.flatMap((line, idx) => {
    const inlineNodes = renderInlineMarkdownNodes(line, {
      keyPrefix: `${keyPrefix}-l${idx}`,
      baseDir,
    });
    return idx < lines.length - 1
      ? [...inlineNodes, <br key={`${keyPrefix}-br-${idx}`} />]
      : inlineNodes;
  });

const renderParsedList = (
  list: ParsedList,
  palette: ExportPalette,
  baseDir?: string,
  nested = false,
): React.ReactNode => {
  const allTasks = list.items.every((item) => item.checked !== undefined);
  if (allTasks && !nested) {
    return (
      <div className="lm-export-md__task-group" key={list.items[0]?.key ?? 'tasks'}>
        {list.items.map((item) => (
          <div key={item.key} className="lm-export-md__task-wrap">
            <div
              className={`lm-export-md__task${item.checked ? ' is-done' : ''}`}
              data-markdown-task-checked={item.checked ? 'true' : 'false'}
            >
              <span
                className={`lm-export-task-check${item.checked ? ' is-done' : ''}`}
                aria-hidden="true"
                style={
                  item.checked
                    ? { borderColor: palette.accent, background: palette.accent }
                    : undefined
                }
              >
                {item.checked ? (
                  <ExportCheckmarkSvg color={palette.onAccent} size={11} strokeWidth={3.2} />
                ) : null}
              </span>
              <p>{renderInlineMarkdownNodes(item.text, { keyPrefix: item.key, baseDir })}</p>
            </div>
            {item.children.map((child, childIdx) => (
              <div className="lm-export-md__sublist" key={`${item.key}-sub-${childIdx}`}>
                {renderParsedList(child, palette, baseDir, true)}
              </div>
            ))}
          </div>
        ))}
      </div>
    );
  }

  const ListTag = list.ordered ? 'ol' : 'ul';
  const startAttr = list.ordered && list.start > 1 ? { start: list.start } : {};
  return (
    <ListTag
      className={`lm-export-md__list${nested ? ' lm-export-md__list--nested' : ''}`}
      key={list.items[0]?.key ?? 'list'}
      {...startAttr}
    >
      {list.items.map((item) => (
        <li key={item.key} className={item.checked !== undefined ? 'lm-export-md__task-li' : undefined}>
          {item.checked !== undefined ? (
            <span
              className={`lm-export-task-check lm-export-task-check--inline${item.checked ? ' is-done' : ''}`}
              aria-hidden="true"
              style={
                item.checked
                  ? { borderColor: palette.accent, background: palette.accent }
                  : undefined
              }
            >
              {item.checked ? (
                <ExportCheckmarkSvg color={palette.onAccent} size={10} strokeWidth={3.2} />
              ) : null}
            </span>
          ) : null}
          {item.checked !== undefined ? (
            <span className={item.checked ? 'lm-export-md__task-li-done' : undefined}>
              {renderInlineMarkdownNodes(item.text, { keyPrefix: item.key, baseDir })}
            </span>
          ) : (
            renderInlineMarkdownNodes(item.text, { keyPrefix: item.key, baseDir })
          )}
          {item.children.map((child, childIdx) => (
            <React.Fragment key={`${item.key}-c-${childIdx}`}>
              {renderParsedList(child, palette, baseDir, true)}
            </React.Fragment>
          ))}
        </li>
      ))}
    </ListTag>
  );
};

const MAX_BLOCK_RECURSION_DEPTH = 8;

const renderExportBlocks = (
  blocks: ParsedBlock[],
  palette: ExportPalette,
  baseDir?: string,
  depth = 0,
): React.ReactNode[] =>
  blocks.map((block): React.ReactNode => {
    switch (block.kind) {
      case 'spacer':
        return depth > 0 ? null : <div className="lm-export-md__spacer" key={block.key} />;
      case 'hr':
        return <hr className="lm-export-md__hr" key={block.key} />;
      case 'code':
        return (
          <pre
            className="lm-export-md__pre"
            key={block.key}
            data-language={block.language || undefined}
          >
            <code>{block.code}</code>
          </pre>
        );
      case 'heading': {
        const content = renderInlineMarkdownNodes(block.text, { keyPrefix: block.key, baseDir });
        if (block.level === 1) return <h1 key={block.key}>{content}</h1>;
        if (block.level === 2) return <h2 key={block.key}>{content}</h2>;
        if (block.level === 3) return <h3 key={block.key}>{content}</h3>;
        if (block.level === 4) return <h4 key={block.key}>{content}</h4>;
        if (block.level === 5) return <h5 key={block.key}>{content}</h5>;
        return <h6 key={block.key}>{content}</h6>;
      }
      case 'blockquote': {
        if (depth >= MAX_BLOCK_RECURSION_DEPTH) {
          return (
            <blockquote key={block.key}>
              <p>{renderParagraphLines(block.rawLines, `${block.key}-deep`, baseDir)}</p>
            </blockquote>
          );
        }
        const innerBlocks = parseExportBlocks(block.rawLines.join('\n'), `${block.key}-bq`);
        return (
          <blockquote key={block.key}>
            {renderExportBlocks(innerBlocks, palette, baseDir, depth + 1)}
          </blockquote>
        );
      }
      case 'table': {
        const colCount = block.headers.length;
        const tableClass = colCount >= 4
          ? 'lm-export-md__table lm-export-md__table--dense'
          : 'lm-export-md__table';
        return (
          <div className="lm-export-md__table-wrap" key={block.key} data-col-count={colCount}>
            <table className={tableClass} data-col-count={colCount}>
              <thead>
                <tr>
                  {block.headers.map((header, colIdx) => (
                    <th
                      key={`${block.key}-th-${colIdx}`}
                      style={block.alignments[colIdx] ? { textAlign: block.alignments[colIdx] } : undefined}
                    >
                      {renderInlineMarkdownNodes(header, { keyPrefix: `${block.key}-th-${colIdx}`, baseDir })}
                    </th>
                  ))}
                </tr>
              </thead>
              {block.rows.length > 0 ? (
                <tbody>
                  {block.rows.map((row, rowIdx) => (
                    <tr key={`${block.key}-tr-${rowIdx}`}>
                      {block.headers.map((_, colIdx) => (
                        <td
                          key={`${block.key}-td-${rowIdx}-${colIdx}`}
                          style={block.alignments[colIdx] ? { textAlign: block.alignments[colIdx] } : undefined}
                        >
                          {renderInlineMarkdownNodes(row[colIdx] ?? '', {
                            keyPrefix: `${block.key}-td-${rowIdx}-${colIdx}`,
                            baseDir,
                          })}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              ) : null}
            </table>
          </div>
        );
      }
      case 'image': {
        const decodedAlt = decodeCommonHtmlEntities(block.alt);
        return (
          <ExportImageElement
            key={block.key}
            rawSrc={block.src}
            baseDir={baseDir}
            alt={decodedAlt}
            title={block.title}
          />
        );
      }
      case 'list':
        return renderParsedList(block.list, palette, baseDir);
      case 'paragraph':
      default:
        return (
          <p key={block.key}>
            {renderParagraphLines(block.lines, block.key, baseDir)}
          </p>
        );
    }
  });

export const ExportMarkdownContent: React.FC<{
  markdown: string;
  palette: ExportPalette;
  className?: string;
  baseDir?: string;
  compact?: boolean;
  useInlinePaletteVars?: boolean;
  allowExternalImages?: boolean;
}> = ({
  markdown,
  palette,
  className,
  baseDir,
  compact = false,
  useInlinePaletteVars = false,
  allowExternalImages = false,
}) => {
  const blocks = React.useMemo(() => parseExportBlocks(markdown), [markdown]);
  const elements = renderExportBlocks(blocks, palette, baseDir, 0);

  const classes = [
    'lm-export-md',
    compact ? 'lm-export-md--compact' : '',
    className ?? '',
  ].filter(Boolean).join(' ');

  return (
    <ExportAllowExternalImagesContext.Provider value={allowExternalImages}>
      <div
        className={classes}
        data-color-mode={useInlinePaletteVars ? palette.colorMode : undefined}
        style={useInlinePaletteVars ? buildExportRootCssVars(palette) : undefined}
      >
        {elements}
      </div>
    </ExportAllowExternalImagesContext.Provider>
  );
};

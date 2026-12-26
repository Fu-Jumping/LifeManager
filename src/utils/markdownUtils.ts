import { v4 as uuidv4 } from 'uuid';
import { isSafeExternalLinkUrl } from './urlUtils';

export type BlockType = 'p' | 'h1' | 'h2' | 'h3' | 'blockquote' | 'ul' | 'ol' | 'checkbox' | 'image';

export interface Block {
  id: string;
  type: BlockType;
  content: string; // HTML string for inline styles (bold, italic, del, code, links)
  checked?: boolean; // For checkbox
  src?: string; // For image
  alt?: string; // For image
}

export interface ParseMarkdownOptions {
  inlineMode?: 'html' | 'raw';
}

const escapeHtmlPreservingEntities = (text: string): string => (
  text.replace(
    /\\+([<>])|&(lt|gt|amp|quot|#0?39);|[&<>"']/g,
    (match, escapedBracket: string | undefined, entity: string | undefined) => {
      if (escapedBracket) {
        const slashes = match.slice(0, -1);
        const remainingSlashes = slashes.length % 2 === 1 ? slashes.slice(0, -1) : slashes;
        return `${remainingSlashes}${escapedBracket === '<' ? '&lt;' : '&gt;'}`;
      }
      if (entity) {
        const lower = entity.toLowerCase();
        if (lower === 'lt') return '&lt;';
        if (lower === 'gt') return '&gt;';
        if (lower === 'amp') return '&amp;';
        if (lower === 'quot') return '&quot;';
        return '&#039;';
      }
      switch (match) {
        case '&':
          return '&amp;';
        case '<':
          return '&lt;';
        case '>':
          return '&gt;';
        case '"':
          return '&quot;';
        case "'":
          return '&#039;';
        default:
          return match;
      }
    },
  )
);

const escapeHtmlAttribute = (value: string): string => (
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
);

const findUnescapedBacktick = (text: string, from: number): number => {
  for (let i = from; i < text.length; i += 1) {
    if (text[i] === '`') {
      let slashCount = 0;
      for (let j = i - 1; j >= 0 && text[j] === '\\'; j -= 1) {
        slashCount += 1;
      }
      if (slashCount % 2 === 0) {
        return i;
      }
    }
  }
  return -1;
};

const buildLinkBracketMatchMap = (text: string): Map<number, number> => {
  const matches = new Map<number, number>();
  const bracketStack: number[] = [];
  let hasMoreBackticks = text.includes('`');

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\\' && i + 1 < text.length) {
      i += 1;
      continue;
    }
    if (ch === '`' && hasMoreBackticks) {
      const closeTick = findUnescapedBacktick(text, i + 1);
      if (closeTick < 0) {
        hasMoreBackticks = false;
      } else if (closeTick > i + 1) {
        i = closeTick;
        continue;
      }
    }
    if (ch === '[') {
      bracketStack.push(i);
    } else if (ch === ']' && bracketStack.length > 0) {
      const openIdx = bracketStack.pop()!;
      if (text[i + 1] === '(') {
        matches.set(openIdx, i);
      }
    }
  }

  return matches;
};

const parseInlineMarkdownLinkUrl = (
  text: string,
  urlStart: number,
  lastCloseParenIdx: number,
): { rawUrl: string; endIndex: number } | null => {
  if (urlStart >= text.length || urlStart > lastCloseParenIdx) {
    return null;
  }

  if (text[urlStart] === '<') {
    let closeAngle = -1;
    for (let i = urlStart + 1; i < text.length; i += 1) {
      const ch = text[i]!;
      if (ch === '\n') return null;
      if (ch === '\\' && i + 1 < text.length) {
        i += 1;
        continue;
      }
      if (ch === '>') {
        closeAngle = i;
        break;
      }
    }
    if (closeAngle < 0) return null;
    let afterAngle = closeAngle + 1;
    while (afterAngle < text.length && (text[afterAngle] === ' ' || text[afterAngle] === '\t')) {
      afterAngle += 1;
    }
    if (text[afterAngle] !== ')') return null;
    return {
      rawUrl: text.slice(urlStart + 1, closeAngle).trim(),
      endIndex: afterAngle + 1,
    };
  }

  let depth = 0;
  for (let i = urlStart; i <= lastCloseParenIdx; i += 1) {
    const ch = text[i]!;
    if (ch === '\n' || isAsciiWhitespace(ch)) {
      return null;
    }
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      if (depth === 0) {
        if (i === urlStart) return null;
        return {
          rawUrl: text.slice(urlStart, i).trim(),
          endIndex: i + 1,
        };
      }
      depth -= 1;
    }
  }

  return null;
};

type MarkdownInlineDelimKind = 'strong' | 'em' | 'del';

type MarkdownInlineToken =
  | { type: 'text'; value: string }
  | { type: 'rawHtml'; html: string }
  | {
      type: 'delim';
      kind: MarkdownInlineDelimKind;
      raw: string;
      canOpen: boolean;
      canClose: boolean;
      nonWsAtToken: number;
    };

const processInlineHtml = (
  text: string,
  options?: { allowLinks?: boolean },
): string => {
  if (!text) return '';

  const allowLinks = options?.allowLinks ?? true;
  const linkBracketMatch = allowLinks && text.includes('](')
    ? buildLinkBracketMatchMap(text)
    : null;
  const lastCloseParenIdx = linkBracketMatch && linkBracketMatch.size > 0
    ? text.lastIndexOf(')')
    : -1;
  let hasMoreBackticks = text.includes('`');

  const tokens: MarkdownInlineToken[] = [];
  let plainBuf = '';
  let nonWsCounter = 0;
  const activeOpenStack: MarkdownInlineDelimKind[] = [];
  const activeOpenCounts: Record<MarkdownInlineDelimKind, number> = {
    strong: 0,
    em: 0,
    del: 0,
  };

  const flushPlain = () => {
    if (plainBuf) {
      if (!isAllWhitespace(plainBuf)) {
        nonWsCounter += 1;
      }
      tokens.push({ type: 'text', value: plainBuf });
      plainBuf = '';
    }
  };

  const pushRawHtml = (html: string) => {
    flushPlain();
    nonWsCounter += 1;
    tokens.push({ type: 'rawHtml', html });
  };

  const pushDelim = (
    kind: MarkdownInlineDelimKind,
    raw: string,
    canOpen: boolean,
    canClose: boolean,
  ) => {
    flushPlain();
    tokens.push({
      type: 'delim',
      kind,
      raw,
      canOpen,
      canClose,
      nonWsAtToken: nonWsCounter,
    });
    if (canClose && activeOpenCounts[kind] > 0) {
      while (activeOpenStack.length > 0) {
        const popped = activeOpenStack.pop()!;
        activeOpenCounts[popped] -= 1;
        if (popped === kind) break;
      }
    } else if (canOpen) {
      activeOpenStack.push(kind);
      activeOpenCounts[kind] += 1;
    }
  };

  let cursor = 0;
  while (cursor < text.length) {
    const ch = text[cursor]!;

    if (ch === '\\' && cursor + 1 < text.length) {
      const next = text[cursor + 1]!;
      if (next === '\\') {
        plainBuf += '\\\\';
        cursor += 2;
        continue;
      }
      if (next === '<' || next === '>') {
        pushRawHtml(next === '<' ? '&lt;' : '&gt;');
        cursor += 2;
        continue;
      }
      if (next === '*' || next === '~' || next === '`' || next === '[' || next === ']') {
        plainBuf += next;
        cursor += 2;
        continue;
      }
      plainBuf += ch;
      cursor += 1;
      continue;
    }

    if (ch === '`' && hasMoreBackticks) {
      const closeTick = findUnescapedBacktick(text, cursor + 1);
      if (closeTick < 0) {
        hasMoreBackticks = false;
      } else if (closeTick > cursor + 1) {
        const codeInner = text.slice(cursor + 1, closeTick);
        pushRawHtml(`<code>${escapeHtmlPreservingEntities(codeInner)}</code>`);
        cursor = closeTick + 1;
        continue;
      }
      plainBuf += ch;
      cursor += 1;
      continue;
    }

    if (linkBracketMatch && ch === '[') {
      const closeBracket = linkBracketMatch.get(cursor);
      if (closeBracket !== undefined && closeBracket > cursor + 1) {
        const label = text.slice(cursor + 1, closeBracket);
        const parsedUrl = parseInlineMarkdownLinkUrl(text, closeBracket + 2, lastCloseParenIdx);
        if (parsedUrl && label.trim().length > 0) {
          if (isSafeExternalLinkUrl(parsedUrl.rawUrl)) {
            const safeHref = escapeHtmlAttribute(parsedUrl.rawUrl);
            const labelHtml = processInlineHtml(label, { allowLinks: false });
            pushRawHtml(`<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${labelHtml}</a>`);
          } else {
            pushRawHtml(escapeHtmlPreservingEntities(text.slice(cursor, parsedUrl.endIndex)));
          }
          cursor = parsedUrl.endIndex;
          continue;
        }
      }
      plainBuf += ch;
      cursor += 1;
      continue;
    }

    if (ch === '~' && text[cursor + 1] === '~') {
      let runEnd = cursor + 2;
      while (runEnd < text.length && text[runEnd] === '~') {
        runEnd += 1;
      }
      const runLen = runEnd - cursor;
      if (runLen === 2) {
        pushDelim('del', '~~', cursor + 2 < text.length, cursor > 0);
      } else {
        plainBuf += text.slice(cursor, runEnd);
      }
      cursor = runEnd;
      continue;
    }

    if (ch === '*') {
      let runEnd = cursor + 1;
      while (runEnd < text.length && text[runEnd] === '*') {
        runEnd += 1;
      }
      const runLen = runEnd - cursor;
      const prevCh = cursor > 0 ? text[cursor - 1]! : '';
      const nextCh = runEnd < text.length ? text[runEnd]! : '';
      const hasPrevNonWs = prevCh !== '' && !isAsciiWhitespace(prevCh);
      const hasNextNonWs = nextCh !== '' && !isAsciiWhitespace(nextCh);

      if (runLen === 1) {
        pushDelim('em', '*', hasNextNonWs, hasPrevNonWs);
      } else if (runLen === 2) {
        pushDelim('strong', '**', nextCh !== '', prevCh !== '');
      } else if (runLen === 3) {
        const canCloseStar = hasPrevNonWs;
        const canOpenStar = hasNextNonWs;
        if (canCloseStar && (activeOpenCounts.strong > 0 || activeOpenCounts.em > 0)) {
          if (activeOpenCounts.strong > 0 && activeOpenCounts.em > 0) {
            let emLastIdx = -1;
            let strongLastIdx = -1;
            for (let s = activeOpenStack.length - 1; s >= 0; s -= 1) {
              if (emLastIdx < 0 && activeOpenStack[s] === 'em') emLastIdx = s;
              if (strongLastIdx < 0 && activeOpenStack[s] === 'strong') strongLastIdx = s;
              if (emLastIdx >= 0 && strongLastIdx >= 0) break;
            }
            if (emLastIdx >= strongLastIdx) {
              pushDelim('em', '*', false, true);
              pushDelim('strong', '**', false, true);
            } else {
              pushDelim('strong', '**', false, true);
              pushDelim('em', '*', false, true);
            }
          } else if (activeOpenCounts.strong > 0) {
            pushDelim('strong', '**', false, true);
            if (canOpenStar) {
              pushDelim('em', '*', true, false);
            } else {
              plainBuf += '*';
            }
          } else {
            pushDelim('em', '*', false, true);
            if (nextCh !== '') {
              pushDelim('strong', '**', true, false);
            } else {
              plainBuf += '**';
            }
          }
        } else if (canOpenStar) {
          pushDelim('strong', '**', true, false);
          pushDelim('em', '*', true, false);
        } else {
          plainBuf += '***';
        }
      } else {
        plainBuf += text.slice(cursor, runEnd);
      }
      cursor = runEnd;
      continue;
    }

    plainBuf += ch;
    cursor += 1;
  }

  flushPlain();

  const pairedTo = new Int32Array(tokens.length).fill(-1);
  const openStack: number[] = [];
  const openCounts: Record<MarkdownInlineDelimKind, number> = {
    strong: 0,
    em: 0,
    del: 0,
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.type !== 'delim') continue;

    if (tok.canClose && openCounts[tok.kind] > 0) {
      while (openStack.length > 0) {
        const poppedIdx = openStack.pop()!;
        const poppedTok = tokens[poppedIdx] as Extract<MarkdownInlineToken, { type: 'delim' }>;
        openCounts[poppedTok.kind] -= 1;
        if (poppedTok.kind === tok.kind) {
          if (tok.nonWsAtToken > poppedTok.nonWsAtToken) {
            pairedTo[poppedIdx] = i;
            pairedTo[i] = poppedIdx;
          }
          break;
        }
      }
      continue;
    }

    if (tok.canOpen) {
      openStack.push(i);
      openCounts[tok.kind] += 1;
    }
  }

  let out = '';
  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.type === 'text') {
      out += escapeHtmlPreservingEntities(tok.value);
    } else if (tok.type === 'rawHtml') {
      out += tok.html;
    } else if (pairedTo[i] < 0) {
      out += tok.raw;
    } else if (pairedTo[i] > i) {
      out += `<${tok.kind}>`;
    } else {
      out += `</${tok.kind}>`;
    }
  }

  return out;
};

export const parseMarkdown = (
  markdown: string,
  options?: ParseMarkdownOptions,
): Block[] => {
  if (!markdown) return [{ id: uuidv4(), type: 'p', content: '' }];

  const inlineMode = options?.inlineMode ?? 'html';
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];

  // Regex patterns
  const patterns = {
    h1: /^#\s+(.*)$/,
    h2: /^##\s+(.*)$/,
    h3: /^###\s+(.*)$/,
    blockquote: /^>\s?(.*)$/,
    ul: /^[-*]\s+(.*)$/,
    ol: /^\d+\.\s+(.*)$/,
    checkbox: /^- \[([ xX])\]\s+(.*)$/,
  };

  const processInline = (text: string): string => (
    inlineMode === 'raw' ? text : processInlineHtml(text)
  );

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed === '') {
       // Empty line -> Empty paragraph? Or skip?
       // Usually empty lines in markdown separate blocks.
       // In block editor, an empty line is an empty paragraph block.
       blocks.push({ id: uuidv4(), type: 'p', content: '' });
       continue;
    }

    let match;
    
    // H1
    if ((match = line.match(patterns.h1))) {
      blocks.push({ id: uuidv4(), type: 'h1', content: processInline(match[1]) });
      continue;
    }
    
    // H2
    if ((match = line.match(patterns.h2))) {
      blocks.push({ id: uuidv4(), type: 'h2', content: processInline(match[1]) });
      continue;
    }
    
    // H3
    if ((match = line.match(patterns.h3))) {
      blocks.push({ id: uuidv4(), type: 'h3', content: processInline(match[1]) });
      continue;
    }

    // Blockquote
    if ((match = line.match(patterns.blockquote))) {
      blocks.push({ id: uuidv4(), type: 'blockquote', content: processInline(match[1]) });
      continue;
    }
    
    // Checkbox
    if ((match = line.match(patterns.checkbox))) {
      blocks.push({ 
        id: uuidv4(), 
        type: 'checkbox', 
        content: processInline(match[2]), 
        checked: match[1].toLowerCase() === 'x' 
      });
      continue;
    }

    // UL
    if ((match = line.match(patterns.ul))) {
      blocks.push({ id: uuidv4(), type: 'ul', content: processInline(match[1]) });
      continue;
    }
    
    // OL
    if ((match = line.match(patterns.ol))) {
      blocks.push({ id: uuidv4(), type: 'ol', content: processInline(match[1]) });
      continue;
    }
    
    // Image (reuse extractMarkdownImageSources target parsing for <...>, titles, nested parens, whitespace)
    if (trimmed.startsWith('![')) {
      const parsedImage = parseMarkdownImageAt(trimmed, 0);
      if (parsedImage && parsedImage.closed && parsedImage.endIndex === trimmed.length) {
        blocks.push({
          id: uuidv4(),
          type: 'image',
          content: '',
          alt: parsedImage.alt,
          src: parsedImage.src,
        });
        continue;
      }
    }

    // Default: Paragraph
    blocks.push({ id: uuidv4(), type: 'p', content: processInline(line) });
  }

  return blocks.length > 0 ? blocks : [{ id: uuidv4(), type: 'p', content: '' }];
};

const decodeSerializedEntitiesPreservingAngleTags = (value: string): string => {
  const result = value.replace(/&nbsp;/g, ' ');
  let openEscapedTag = false;

  return result.replace(
    /&(lt|gt|quot|#0?39|amp);/gi,
    (full, entityName: string, offset: number, source: string) => {
      const lower = entityName.toLowerCase();
      if (lower === 'lt') {
        const nextChar = source[offset + full.length] ?? '';
        if (nextChar && !/\s/.test(nextChar)) {
          openEscapedTag = true;
          return '&lt;';
        }
        return '<';
      }
      if (lower === 'gt') {
        if (openEscapedTag) {
          openEscapedTag = false;
          return '&gt;';
        }
        return '>';
      }
      if (lower === 'quot') return '"';
      if (lower === '#039' || lower === '#39') return "'";
      if (lower === 'amp') {
        const after = source.slice(offset + full.length, offset + full.length + 6);
        if (/^(?:lt|gt|quot|amp|#0?39);/i.test(after)) {
          return '&amp;';
        }
        return '&';
      }
      return full;
    },
  );
};

type InlineTagKind = 'span' | 'code' | 'a' | 'del' | 'em' | 'strong';
type SpanInlineStyle = 'strong' | 'em' | 'del';

type InlineToken =
  | { type: 'text'; value: string }
  | { type: 'br' }
  | { type: 'other-tag' }
  | {
      type: 'open';
      kind: InlineTagKind;
      href?: string;
      spanStyles?: SpanInlineStyle[];
    }
  | { type: 'close'; kind: InlineTagKind };

const isAsciiWhitespace = (ch: string): boolean => (
  ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v'
);

const isAllWhitespace = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    if (!isAsciiWhitespace(value[i]!)) {
      return false;
    }
  }
  return true;
};

const isAsciiLetterCode = (code: number): boolean => (
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
);

const isTagNameCharCode = (code: number): boolean => (
  isAsciiLetterCode(code) || (code >= 48 && code <= 57) || code === 45
);

const isAttrNameCharCode = (code: number): boolean => (
  isAsciiLetterCode(code) || (code >= 48 && code <= 57) || code === 45 || code === 95 || code === 58 || code === 46
);

const matchesCssKeywordPrefix = (val: string, keyword: string): boolean => {
  if (!val.startsWith(keyword)) return false;
  if (val.length === keyword.length) return true;
  const next = val[keyword.length]!;
  return isAsciiWhitespace(next) || next === '!';
};

const parseSpanInlineStyles = (rawStyle: string | undefined): SpanInlineStyle[] => {
  if (!rawStyle) return [];
  const styles: SpanInlineStyle[] = [];
  const lower = rawStyle.toLowerCase();
  const declarations = lower.split(';');
  for (let i = 0; i < declarations.length; i += 1) {
    const decl = declarations[i]!;
    const colonIdx = decl.indexOf(':');
    if (colonIdx <= 0) continue;
    const prop = decl.slice(0, colonIdx).trim();
    const val = decl.slice(colonIdx + 1).trim();
    if (!val) continue;

    if (prop === 'font-weight') {
      if (
        (matchesCssKeywordPrefix(val, 'bold')
          || matchesCssKeywordPrefix(val, '600')
          || matchesCssKeywordPrefix(val, '700')
          || matchesCssKeywordPrefix(val, '800')
          || matchesCssKeywordPrefix(val, '900'))
        && !styles.includes('strong')
      ) {
        styles.push('strong');
      }
    } else if (prop === 'font-style') {
      if (matchesCssKeywordPrefix(val, 'italic') && !styles.includes('em')) {
        styles.push('em');
      }
    } else if (prop === 'text-decoration' || prop === 'text-decoration-line') {
      if (val.includes('line-through') && !styles.includes('del')) {
        styles.push('del');
      }
    }
  }
  return styles;
};

interface ParsedInlineTagResult {
  tagName: string;
  isClosing: boolean;
  selfClosing: boolean;
  href?: string;
  style?: string;
  endIndex: number;
}

interface InlineTagScanLimits {
  lastGtIdx: number;
  lastDoubleQuoteIdx: number;
  lastSingleQuoteIdx: number;
}

const parseInlineTagAt = (
  input: string,
  ltIdx: number,
  limits: InlineTagScanLimits,
): ParsedInlineTagResult | null => {
  const len = input.length;
  const isClosing = ltIdx + 1 < len && input[ltIdx + 1] === '/';
  let pos = ltIdx + (isClosing ? 2 : 1);

  if (pos >= len || !isAsciiLetterCode(input.charCodeAt(pos))) {
    return null;
  }

  const nameStart = pos;
  while (pos < len && isTagNameCharCode(input.charCodeAt(pos))) {
    pos += 1;
  }
  const tagName = input.slice(nameStart, pos).toLowerCase();

  if (pos >= len || pos > limits.lastGtIdx) {
    return null;
  }

  const boundary = input[pos]!;
  if (boundary !== '>' && boundary !== '/' && !isAsciiWhitespace(boundary)) {
    return null;
  }

  let href: string | undefined;
  let style: string | undefined;
  let selfClosing = false;

  while (pos < len) {
    while (pos < len && isAsciiWhitespace(input[pos]!)) {
      pos += 1;
    }
    if (pos >= len || pos > limits.lastGtIdx) {
      return null;
    }

    const ch = input[pos]!;
    if (ch === '>') {
      return { tagName, isClosing, selfClosing, href, style, endIndex: pos + 1 };
    }
    if (ch === '/') {
      if (pos + 1 < len && input[pos + 1] === '>') {
        selfClosing = true;
        return { tagName, isClosing, selfClosing, href, style, endIndex: pos + 2 };
      }
      pos += 1;
      continue;
    }
    if (ch === '<') {
      // Unclosed '<' before another '<': abort in O(1) so malformed '<a <a ...' stays strictly linear.
      return null;
    }

    if (!isAttrNameCharCode(input.charCodeAt(pos))) {
      pos += 1;
      continue;
    }

    const attrStart = pos;
    while (pos < len && isAttrNameCharCode(input.charCodeAt(pos))) {
      pos += 1;
    }
    const attrName = input.slice(attrStart, pos).toLowerCase();

    while (pos < len && isAsciiWhitespace(input[pos]!)) {
      pos += 1;
    }
    if (pos >= len || pos > limits.lastGtIdx) {
      return null;
    }
    if (input[pos] !== '=') {
      continue;
    }

    pos += 1;
    while (pos < len && isAsciiWhitespace(input[pos]!)) {
      pos += 1;
    }
    if (pos >= len || pos > limits.lastGtIdx) {
      return null;
    }

    let attrVal = '';
    const quoteOrVal = input[pos]!;
    if (quoteOrVal === '"' || quoteOrVal === "'") {
      const lastQuoteIdx = quoteOrVal === '"' ? limits.lastDoubleQuoteIdx : limits.lastSingleQuoteIdx;
      if (pos + 1 > lastQuoteIdx) {
        return null;
      }
      const closeQuote = input.indexOf(quoteOrVal, pos + 1);
      if (closeQuote < 0 || closeQuote >= limits.lastGtIdx) {
        return null;
      }
      attrVal = input.slice(pos + 1, closeQuote);
      pos = closeQuote + 1;
    } else {
      const valStart = pos;
      while (pos < len && !isAsciiWhitespace(input[pos]!) && input[pos] !== '>' && input[pos] !== '<') {
        pos += 1;
      }
      if (pos >= len || input[pos] === '<') {
        return null;
      }
      attrVal = input.slice(valStart, pos);
    }

    if (!isClosing) {
      if (attrName === 'href' && tagName === 'a' && href === undefined) {
        href = attrVal;
      } else if (attrName === 'style' && tagName === 'span' && style === undefined) {
        style = attrVal;
      }
    }
  }

  return null;
};

const tokenizeInlineHtml = (input: string): InlineToken[] => {
  const tokens: InlineToken[] = [];
  const len = input.length;
  const lastGtIdx = input.lastIndexOf('>');
  if (lastGtIdx < 0) {
    return [{ type: 'text', value: input }];
  }

  const limits: InlineTagScanLimits = {
    lastGtIdx,
    lastDoubleQuoteIdx: input.lastIndexOf('"'),
    lastSingleQuoteIdx: input.lastIndexOf("'"),
  };

  let cursor = 0;

  while (cursor < len) {
    if (cursor >= lastGtIdx) {
      tokens.push({ type: 'text', value: input.slice(cursor) });
      break;
    }
    const ltIdx = input.indexOf('<', cursor);
    if (ltIdx < 0) {
      tokens.push({ type: 'text', value: input.slice(cursor) });
      break;
    }
    if (ltIdx > cursor) {
      tokens.push({ type: 'text', value: input.slice(cursor, ltIdx) });
    }

    if (ltIdx > lastGtIdx) {
      tokens.push({ type: 'text', value: input.slice(ltIdx) });
      break;
    }

    const parsed = parseInlineTagAt(input, ltIdx, limits);
    if (!parsed) {
      tokens.push({ type: 'text', value: '<' });
      cursor = ltIdx + 1;
      continue;
    }

    const { tagName, isClosing, selfClosing, href, style, endIndex } = parsed;
    if (tagName === 'br') {
      tokens.push(isClosing ? { type: 'other-tag' } : { type: 'br' });
    } else if (selfClosing && !isClosing) {
      tokens.push({ type: 'other-tag' });
    } else if (tagName === 'span') {
      tokens.push(
        isClosing
          ? { type: 'close', kind: 'span' }
          : { type: 'open', kind: 'span', spanStyles: parseSpanInlineStyles(style) },
      );
    } else if (tagName === 'code') {
      tokens.push({ type: isClosing ? 'close' : 'open', kind: 'code' });
    } else if (tagName === 'a') {
      if (isClosing) {
        tokens.push({ type: 'close', kind: 'a' });
      } else if (href !== undefined) {
        tokens.push({ type: 'open', kind: 'a', href });
      } else {
        tokens.push({ type: 'other-tag' });
      }
    } else if (tagName === 'del' || tagName === 's' || tagName === 'strike') {
      tokens.push({ type: isClosing ? 'close' : 'open', kind: 'del' });
    } else if (tagName === 'em' || tagName === 'i') {
      tokens.push({ type: isClosing ? 'close' : 'open', kind: 'em' });
    } else if (tagName === 'strong' || tagName === 'b') {
      tokens.push({ type: isClosing ? 'close' : 'open', kind: 'strong' });
    } else {
      tokens.push({ type: 'other-tag' });
    }

    cursor = endIndex;
  }

  return tokens;
};

const decodeBasicHtmlEntities = (value: string): string => (
  value.replace(/&(lt|gt|quot|#0?39|amp);/gi, (full, entityName: string) => {
    switch (entityName.toLowerCase()) {
      case 'lt':
        return '<';
      case 'gt':
        return '>';
      case 'quot':
        return '"';
      case '#039':
      case '#39':
        return "'";
      case 'amp':
        return '&';
      default:
        return full;
    }
  })
);

const serializeInlineHtmlLinear = (rawContent: string): string => {
  if (!rawContent) return '';
  if (!rawContent.includes('<')) {
    return rawContent;
  }

  const tokens = tokenizeInlineHtml(rawContent);
  const pairedTo = new Int32Array(tokens.length).fill(-1);
  const openStack: number[] = [];
  const openCounts: Record<InlineTagKind, number> = {
    span: 0,
    code: 0,
    a: 0,
    del: 0,
    em: 0,
    strong: 0,
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.type === 'open') {
      openStack.push(i);
      openCounts[tok.kind] += 1;
    } else if (tok.type === 'close') {
      if (openCounts[tok.kind] === 0) {
        continue;
      }
      while (openStack.length > 0) {
        const poppedIdx = openStack.pop()!;
        const poppedTok = tokens[poppedIdx] as Extract<InlineToken, { type: 'open' }>;
        openCounts[poppedTok.kind] -= 1;
        if (poppedTok.kind === tok.kind) {
          const isUnstyledSpan = poppedTok.kind === 'span' && (!poppedTok.spanStyles || poppedTok.spanStyles.length === 0);
          if (!isUnstyledSpan) {
            pairedTo[poppedIdx] = i;
            pairedTo[i] = poppedIdx;
          }
          break;
        }
      }
    }
  }

  const rootSegments: Array<{ kind: 'text'; value: string } | { kind: 'br' }> = [];
  const frameStack: Array<{ openTok: Extract<InlineToken, { type: 'open' }>; parts: string[] }> = [];

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.type === 'text') {
      if (frameStack.length > 0) {
        frameStack[frameStack.length - 1]!.parts.push(tok.value);
      } else {
        rootSegments.push({ kind: 'text', value: tok.value });
      }
      continue;
    }

    if (tok.type === 'br') {
      if (frameStack.length === 0) {
        rootSegments.push({ kind: 'br' });
      }
      continue;
    }

    if (tok.type === 'open' && pairedTo[i] >= 0) {
      frameStack.push({ openTok: tok, parts: [] });
      continue;
    }

    if (tok.type === 'close' && pairedTo[i] >= 0) {
      const frame = frameStack.pop();
      if (!frame) continue;
      const inner = frame.parts.join('');
      let formatted = '';

      switch (frame.openTok.kind) {
        case 'code':
          formatted = inner.trim() ? `\`${inner}\`` : '';
          break;
        case 'a': {
          const cleaned = inner.trim();
          if (cleaned) {
            const href = decodeBasicHtmlEntities(frame.openTok.href ?? '').trim();
            formatted = isSafeExternalLinkUrl(href) ? `[${cleaned}](${href})` : cleaned;
          }
          break;
        }
        case 'del':
          formatted = inner.trim() ? `~~${inner}~~` : '';
          break;
        case 'em':
          formatted = inner.trim() ? `*${inner}*` : '';
          break;
        case 'strong':
          formatted = inner.trim() ? `**${inner}**` : '';
          break;
        case 'span': {
          if (inner.trim()) {
            let wrapped = inner;
            const styles = frame.openTok.spanStyles ?? [];
            for (let sIdx = styles.length - 1; sIdx >= 0; sIdx -= 1) {
              const styleKind = styles[sIdx]!;
              if (styleKind === 'strong') wrapped = `**${wrapped}**`;
              else if (styleKind === 'em') wrapped = `*${wrapped}*`;
              else if (styleKind === 'del') wrapped = `~~${wrapped}~~`;
            }
            formatted = wrapped;
          }
          break;
        }
      }

      if (formatted) {
        if (frameStack.length > 0) {
          frameStack[frameStack.length - 1]!.parts.push(formatted);
        } else {
          rootSegments.push({ kind: 'text', value: formatted });
        }
      }
    }
  }

  let end = rootSegments.length;
  while (end > 0) {
    let scan = end - 1;
    while (
      scan >= 0
      && rootSegments[scan]!.kind === 'text'
      && isAllWhitespace((rootSegments[scan] as { kind: 'text'; value: string }).value)
    ) {
      scan -= 1;
    }
    if (scan >= 0 && rootSegments[scan]!.kind === 'br') {
      end = scan;
      continue;
    }
    break;
  }

  let out = '';
  for (let i = 0; i < end; i += 1) {
    const seg = rootSegments[i]!;
    out += seg.kind === 'br' ? ' ' : seg.value;
  }
  return out;
};

export const serializeMarkdown = (blocks: Block[]): string => {
  return blocks.map(block => {
    // Process inline HTML -> Markdown with a linear O(N) token scanner.
    let content = serializeInlineHtmlLinear(block.content || '');

    // Preserve safe escaping of literal <tag angle-bracket text while decoding plain-text entities.
    content = decodeSerializedEntitiesPreservingAngleTags(content);

    const normalized = content.trim().toLowerCase();
    if (normalized === '<br>' || normalized === '<br/>' || normalized === '<br />') {
      content = '';
    }

    switch (block.type) {
      case 'h1':
        return `# ${content}`;
      case 'h2':
        return `## ${content}`;
      case 'h3':
        return `### ${content}`;
      case 'blockquote':
        return `> ${content}`;
      case 'ul':
        return `- ${content}`;
      case 'ol':
        return `1. ${content}`; // We just use 1. for all, markdown renders it correctly
      case 'checkbox':
        return `- [${block.checked ? 'x' : ' '}] ${content}`;
      case 'image':
        return `![${block.alt || ''}](${block.src || ''})`;
      case 'p':
      default:
        return content;
    }
  }).join('\n');
};

interface ParsedMarkdownImage {
  alt: string;
  src: string;
  endIndex: number;
  closed: boolean;
}

const skipQuotedTitleToClosingParen = (markdown: string, quoteStartIndex: number): number => {
  const quoteChar = markdown[quoteStartIndex];
  let cursor = quoteStartIndex + 1;
  while (cursor < markdown.length) {
    const ch = markdown[cursor]!;
    if (ch === '\\' && cursor + 1 < markdown.length) {
      cursor += 2;
      continue;
    }
    if (ch === quoteChar) {
      cursor += 1;
      break;
    }
    cursor += 1;
  }
  while (cursor < markdown.length && /\s/.test(markdown[cursor]!)) {
    cursor += 1;
  }
  return markdown[cursor] === ')' ? cursor : -1;
};

const parseMarkdownImageAt = (markdown: string, bangIndex: number): ParsedMarkdownImage | null => {
  if (!markdown.startsWith('![', bangIndex)) {
    return null;
  }
  const closeBracket = markdown.indexOf('](', bangIndex + 2);
  if (closeBracket < 0) {
    return null;
  }

  const alt = markdown.slice(bangIndex + 2, closeBracket);
  let pos = closeBracket + 2;
  while (pos < markdown.length && /\s/.test(markdown[pos]!)) {
    pos += 1;
  }

  if (markdown[pos] === '<') {
    const closeAngle = markdown.indexOf('>', pos + 1);
    if (closeAngle > pos) {
      const angleSrc = markdown.slice(pos + 1, closeAngle).trim();
      let afterAngle = closeAngle + 1;
      while (afterAngle < markdown.length && /\s/.test(markdown[afterAngle]!)) {
        afterAngle += 1;
      }
      let closeParen = -1;
      if (markdown[afterAngle] === ')') {
        closeParen = afterAngle;
      } else if (markdown[afterAngle] === '"' || markdown[afterAngle] === "'") {
        closeParen = skipQuotedTitleToClosingParen(markdown, afterAngle);
      } else {
        closeParen = markdown.indexOf(')', afterAngle);
      }
      return {
        alt,
        src: angleSrc,
        endIndex: closeParen >= 0 ? closeParen + 1 : closeAngle + 1,
        closed: closeParen >= 0,
      };
    }
  }

  let depth = 0;
  let endPos = pos;
  let hitCloseParen = false;
  let titleQuoteStart = -1;

  while (endPos < markdown.length) {
    const ch = markdown[endPos]!;
    if (ch === '(') {
      depth += 1;
    } else if (ch === ')') {
      if (depth === 0) {
        hitCloseParen = true;
        break;
      }
      depth -= 1;
    } else if ((ch === '"' || ch === "'") && endPos > pos && /\s/.test(markdown[endPos - 1]!)) {
      titleQuoteStart = endPos;
      break;
    }
    endPos += 1;
  }

  const rawCandidate = markdown.slice(pos, endPos).trim();
  if (hitCloseParen) {
    return {
      alt,
      src: rawCandidate,
      endIndex: endPos + 1,
      closed: true,
    };
  }

  if (titleQuoteStart >= 0) {
    const closeParen = skipQuotedTitleToClosingParen(markdown, titleQuoteStart);
    if (closeParen >= 0) {
      return {
        alt,
        src: rawCandidate,
        endIndex: closeParen + 1,
        closed: true,
      };
    }
  }

  const nextParen = markdown.indexOf(')', endPos);
  return {
    alt,
    src: rawCandidate,
    endIndex: nextParen >= 0 ? nextParen + 1 : endPos + 1,
    closed: nextParen >= 0,
  };
};

export const extractMarkdownImageSources = (markdown: string): string[] => {
  if (!markdown) {
    return [];
  }

  const sources: string[] = [];
  let cursor = 0;

  while (cursor < markdown.length) {
    const bangIndex = markdown.indexOf('![', cursor);
    if (bangIndex < 0) break;
    const parsed = parseMarkdownImageAt(markdown, bangIndex);
    if (!parsed) {
      cursor = bangIndex + 2;
      continue;
    }
    if (parsed.src) {
      sources.push(parsed.src);
    }
    cursor = Math.max(parsed.endIndex, bangIndex + 2);
  }

  return sources;
};

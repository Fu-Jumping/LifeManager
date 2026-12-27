import { v4 as uuidv4 } from 'uuid';
import { isSafeExternalLinkUrl } from './urlUtils';

export type BlockType =
  | 'p'
  | 'h1'
  | 'h2'
  | 'h3'
  | 'h4'
  | 'h5'
  | 'h6'
  | 'blockquote'
  | 'ul'
  | 'ol'
  | 'checkbox'
  | 'image'
  | 'code'
  | 'hr'
  | 'table';

export type TableAlignment = 'left' | 'center' | 'right' | null;

export interface Block {
  id: string;
  type: BlockType;
  content: string; // HTML string for inline styles (in 'html' mode) or raw text (in 'raw' mode / 'code' / 'table')
  checked?: boolean; // For checkbox
  src?: string; // For image
  alt?: string; // For image
  title?: string; // For image title
  indent?: number; // Nested list indentation level (2 spaces = 1 level)
  listMarker?: '-' | '*' | '+'; // Original unordered/checkbox marker
  orderedNumber?: number; // Explicit ordered list number
  codeLanguage?: string; // For fenced code blocks
  codeFence?: '```' | '~~~'; // For fenced code blocks
  codeFenceLength?: number; // >= 3
  hrRaw?: string; // Original horizontal rule syntax
  tableRows?: string[][]; // Header row + body rows (raw inline markdown per cell)
  tableAlignments?: TableAlignment[]; // Per-column alignment
}

export interface ParseMarkdownOptions {
  inlineMode?: 'html' | 'raw';
}

const ASCII_PUNCTUATION_RE = /[\\!"#$%&'()*+,\-./:;<=>?@[\]^_`{|}~]/;

const isAsciiWhitespace = (ch: string): boolean => (
  ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v'
);

const isMarkdownWhitespace = (ch: string): boolean => (
  isAsciiWhitespace(ch) || ch === '\u00A0' || /\s/.test(ch)
);

const isWordChar = (ch: string): boolean => (
  Boolean(ch) && /[\p{L}\p{N}_]/u.test(ch)
);

const isAsciiPunctuation = (ch: string): boolean => (
  ch.length === 1 && ASCII_PUNCTUATION_RE.test(ch)
);

const isAllWhitespace = (value: string): boolean => {
  for (let i = 0; i < value.length; i += 1) {
    if (!isMarkdownWhitespace(value[i]!)) {
      return false;
    }
  }
  return true;
};

const escapeHtmlText = (text: string): string => (
  text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;')
);

const escapeHtmlAttribute = (value: string): string => escapeHtmlText(value);

const decodeHtmlEntitiesOnce = (value: string): string => (
  value
    .replace(/&nbsp;/gi, ' ')
    .replace(/&(lt|gt|quot|#0?39|amp);/gi, (full, entityName: string) => {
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

const findClosingBacktickRun = (text: string, openStart: number, runLength: number): number => {
  let i = openStart + runLength;
  while (i < text.length) {
    if (text[i] === '`') {
      let len = 1;
      while (i + len < text.length && text[i + len] === '`') {
        len += 1;
      }
      if (len === runLength) {
        return i;
      }
      i += len;
      continue;
    }
    i += 1;
  }
  return -1;
};

const countBacktickRunAt = (text: string, index: number): number => {
  let len = 0;
  while (index + len < text.length && text[index + len] === '`') {
    len += 1;
  }
  return len;
};

const normalizeCodeSpanContent = (inner: string): string => {
  if (inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && /[^ ]/.test(inner)) {
    return inner.slice(1, -1);
  }
  return inner;
};

interface ParsedMarkdownImage {
  alt: string;
  src: string;
  title?: string;
  endIndex: number;
  closed: boolean;
}

const readQuotedOrParenTitle = (
  markdown: string,
  startIndex: number,
): { title: string; closeParen: number } | null => {
  const openChar = markdown[startIndex]!;
  const closeChar = openChar === '(' ? ')' : openChar;
  let cursor = startIndex + 1;
  let title = '';

  while (cursor < markdown.length) {
    const ch = markdown[cursor]!;
    if (ch === '\\' && cursor + 1 < markdown.length) {
      const next = markdown[cursor + 1]!;
      title += isAsciiPunctuation(next) ? next : ch + next;
      cursor += 2;
      continue;
    }
    if (ch === closeChar) {
      cursor += 1;
      while (cursor < markdown.length && isMarkdownWhitespace(markdown[cursor]!)) {
        cursor += 1;
      }
      if (markdown[cursor] === ')') {
        return { title, closeParen: cursor };
      }
      return null;
    }
    title += ch;
    cursor += 1;
  }
  return null;
};

const findClosingBracketEscaped = (text: string, openBracketIdx: number): number => {
  let depth = 0;
  for (let i = openBracketIdx; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\\' && i + 1 < text.length) {
      i += 1;
      continue;
    }
    if (ch === '`') {
      const runLen = countBacktickRunAt(text, i);
      const closeIdx = findClosingBacktickRun(text, i, runLen);
      if (closeIdx >= 0) {
        i = closeIdx + runLen - 1;
        continue;
      }
      i += runLen - 1;
      continue;
    }
    if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        return i;
      }
    }
  }
  return -1;
};

const parseDestinationAndOptionalTitle = (
  text: string,
  urlStart: number,
  lastCloseParenIdx: number,
): { rawUrl: string; title?: string; endIndex: number; closed: boolean } | null => {
  if (urlStart >= text.length) return null;
  let pos = urlStart;
  while (pos < text.length && (text[pos] === ' ' || text[pos] === '\t')) {
    pos += 1;
  }
  if (pos >= text.length || pos > lastCloseParenIdx) {
    return null;
  }

  if (text[pos] === '<') {
    let closeAngle = -1;
    for (let i = pos + 1; i < text.length; i += 1) {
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
    const rawUrl = text.slice(pos + 1, closeAngle).trim();
    let afterAngle = closeAngle + 1;
    while (afterAngle < text.length && isMarkdownWhitespace(text[afterAngle]!)) {
      afterAngle += 1;
    }
    if (text[afterAngle] === ')') {
      return { rawUrl, endIndex: afterAngle + 1, closed: true };
    }
    if (text[afterAngle] === '"' || text[afterAngle] === "'" || text[afterAngle] === '(') {
      const parsedTitle = readQuotedOrParenTitle(text, afterAngle);
      if (parsedTitle) {
        return {
          rawUrl,
          title: parsedTitle.title,
          endIndex: parsedTitle.closeParen + 1,
          closed: true,
        };
      }
    }
    return null;
  }

  let depth = 0;
  let endPos = pos;
  while (endPos <= lastCloseParenIdx && endPos < text.length) {
    const ch = text[endPos]!;
    if (ch === '\n') return null;
    if (ch === '\\' && endPos + 1 < text.length) {
      endPos += 2;
      continue;
    }
    if (ch === '(') {
      depth += 1;
      endPos += 1;
      continue;
    }
    if (ch === ')') {
      if (depth === 0) {
        if (endPos === pos) return null;
        return {
          rawUrl: text.slice(pos, endPos).trim(),
          endIndex: endPos + 1,
          closed: true,
        };
      }
      depth -= 1;
      endPos += 1;
      continue;
    }
    if (isMarkdownWhitespace(ch)) {
      const rawUrl = text.slice(pos, endPos).trim();
      if (!rawUrl) return null;
      let afterWs = endPos;
      while (afterWs < text.length && isMarkdownWhitespace(text[afterWs]!)) {
        afterWs += 1;
      }
      if (text[afterWs] === ')') {
        return { rawUrl, endIndex: afterWs + 1, closed: true };
      }
      if (text[afterWs] === '"' || text[afterWs] === "'" || text[afterWs] === '(') {
        const parsedTitle = readQuotedOrParenTitle(text, afterWs);
        if (parsedTitle) {
          return {
            rawUrl,
            title: parsedTitle.title,
            endIndex: parsedTitle.closeParen + 1,
            closed: true,
          };
        }
      }
      return null;
    }
    endPos += 1;
  }

  return null;
};

const skipQuotedTitleToClosingParen = (markdown: string, quoteStartIndex: number): { title: string; closeParen: number } | null => (
  readQuotedOrParenTitle(markdown, quoteStartIndex)
);

const parseMarkdownImageAt = (markdown: string, bangIndex: number): ParsedMarkdownImage | null => {
  if (!markdown.startsWith('![', bangIndex)) {
    return null;
  }
  const closeBracket = findClosingBracketEscaped(markdown, bangIndex + 1);
  if (closeBracket < 0 || markdown[closeBracket + 1] !== '(') {
    return null;
  }

  const alt = markdown.slice(bangIndex + 2, closeBracket).replace(/\\([\\!"#$%&'()*+,\-./:;<=>?@[\]^_`{|}~])/g, '$1');
  let pos = closeBracket + 2;
  while (pos < markdown.length && isMarkdownWhitespace(markdown[pos]!)) {
    pos += 1;
  }

  if (markdown[pos] === '<') {
    const closeAngle = markdown.indexOf('>', pos + 1);
    if (closeAngle > pos) {
      const angleSrc = markdown.slice(pos + 1, closeAngle).trim();
      let afterAngle = closeAngle + 1;
      while (afterAngle < markdown.length && isMarkdownWhitespace(markdown[afterAngle]!)) {
        afterAngle += 1;
      }
      let closeParen = -1;
      let title: string | undefined;
      if (markdown[afterAngle] === ')') {
        closeParen = afterAngle;
      } else if (markdown[afterAngle] === '"' || markdown[afterAngle] === "'" || markdown[afterAngle] === '(') {
        const parsedTitle = skipQuotedTitleToClosingParen(markdown, afterAngle);
        if (parsedTitle) {
          closeParen = parsedTitle.closeParen;
          title = parsedTitle.title;
        }
      } else {
        closeParen = markdown.indexOf(')', afterAngle);
      }
      return {
        alt,
        src: angleSrc,
        ...(title !== undefined ? { title } : {}),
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
    } else if ((ch === '"' || ch === "'" || ch === '(') && endPos > pos && isMarkdownWhitespace(markdown[endPos - 1]!)) {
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
    const parsedTitle = skipQuotedTitleToClosingParen(markdown, titleQuoteStart);
    if (parsedTitle) {
      return {
        alt,
        src: rawCandidate,
        title: parsedTitle.title,
        endIndex: parsedTitle.closeParen + 1,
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

const buildLinkBracketMatchMap = (text: string): Map<number, number> => {
  const matches = new Map<number, number>();
  const bracketStack: Array<{ index: number; isImage: boolean }> = [];

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\\' && i + 1 < text.length) {
      i += 1;
      continue;
    }
    if (ch === '`') {
      const runLen = countBacktickRunAt(text, i);
      const closeTick = findClosingBacktickRun(text, i, runLen);
      if (closeTick >= 0) {
        i = closeTick + runLen - 1;
        continue;
      }
      i += runLen - 1;
      continue;
    }
    if (ch === '[') {
      const prev = i > 0 ? text[i - 1] : '';
      let bangSlashes = 0;
      if (prev === '!') {
        for (let k = i - 2; k >= 0 && text[k] === '\\'; k -= 1) {
          bangSlashes += 1;
        }
      }
      const isImage = prev === '!' && bangSlashes % 2 === 0;
      bracketStack.push({ index: i, isImage });
    } else if (ch === ']' && bracketStack.length > 0) {
      const popped = bracketStack.pop()!;
      if (!popped.isImage && text[i + 1] === '(') {
        matches.set(popped.index, i);
      }
    }
  }

  return matches;
};

const trimAutolinkTrailingPunctuation = (rawUrl: string): string => {
  let url = rawUrl;
  while (url.length > 0) {
    const last = url[url.length - 1]!;
    if (/[.,;:!?。，；：！？）】』》、"'<>]/.test(last)) {
      url = url.slice(0, -1);
      continue;
    }
    if (last === ')') {
      let openCount = 0;
      let closeCount = 0;
      for (let i = 0; i < url.length; i += 1) {
        if (url[i] === '(') openCount += 1;
        else if (url[i] === ')') closeCount += 1;
      }
      if (closeCount > openCount) {
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return url;
};

const buildAnchorHtml = (href: string, labelHtml: string): string => {
  const safeHref = escapeHtmlAttribute(href);
  const needsNewTab = /^https?:\/\//i.test(href);
  if (needsNewTab) {
    return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer">${labelHtml}</a>`;
  }
  return `<a href="${safeHref}">${labelHtml}</a>`;
};

const unescapeMarkdownPunctuation = (value: string): string => (
  value.replace(/\\([\\!"#$%&'()*+,\-./:;<=>?@[\]^_`{|}~])/g, '$1')
);

type InlineParseNode =
  | { type: 'text'; value: string }
  | { type: 'rawHtml'; html: string }
  | {
      type: 'delim';
      char: '*' | '_' | '~';
      origCount: number;
      count: number;
      canOpen: boolean;
      canClose: boolean;
    };

const renderDelimTokensWithEmphasis = (nodes: InlineParseNode[]): string => {
  const out: Array<string | InlineParseNode> = [...nodes];

  // Track opener search bounds per (char, origCount % 3) to keep worst-case strictly linear/bounded
  const openersBottom = new Map<string, number>();

  for (let closerIdx = 0; closerIdx < out.length; closerIdx += 1) {
    const closerItem = out[closerIdx];
    if (typeof closerItem === 'string' || closerItem.type !== 'delim' || !closerItem.canClose) {
      continue;
    }

    while (closerItem.count > 0) {
      if (closerItem.char === '~' && closerItem.count < 2) break;

      const bottomKey = `${closerItem.char}:${closerItem.origCount % 3}:${closerItem.canOpen ? 1 : 0}`;
      const lowerBound = openersBottom.get(bottomKey) ?? -1;
      let matchedOpenerIdx = -1;

      for (let openerIdx = closerIdx - 1; openerIdx > lowerBound; openerIdx -= 1) {
        const openerItem = out[openerIdx];
        if (typeof openerItem === 'string' || openerItem.type !== 'delim') continue;
        if (openerItem.char !== closerItem.char || !openerItem.canOpen || openerItem.count <= 0) continue;

        if (closerItem.char === '~') {
          if (openerItem.count === 2 && closerItem.count === 2) {
            matchedOpenerIdx = openerIdx;
            break;
          }
          continue;
        }

        // CommonMark rule of 3 for emphasis delimiters
        if (
          (openerItem.canClose || closerItem.canOpen)
          && (openerItem.origCount + closerItem.origCount) % 3 === 0
          && (openerItem.origCount % 3 !== 0 || closerItem.origCount % 3 !== 0)
        ) {
          continue;
        }

        matchedOpenerIdx = openerIdx;
        break;
      }

      if (matchedOpenerIdx < 0) {
        openersBottom.set(bottomKey, closerIdx - 1);
        break;
      }

      const openerItem = out[matchedOpenerIdx] as Extract<InlineParseNode, { type: 'delim' }>;
      const useCount = closerItem.char === '~'
        ? 2
        : (openerItem.count >= 2 && closerItem.count >= 2 ? 2 : 1);

      const tagName = closerItem.char === '~'
        ? 'del'
        : useCount === 2 ? 'strong' : 'em';

      openerItem.count -= useCount;
      closerItem.count -= useCount;

      const openTag = `<${tagName}>`;
      const closeTag = `</${tagName}>`;

      // Remove any unmatched inner delimiters strictly between opener and closer
      for (let k = matchedOpenerIdx + 1; k < closerIdx; k += 1) {
        const mid = out[k];
        if (typeof mid !== 'string' && mid.type === 'delim') {
          out[k] = mid.char.repeat(mid.count);
        }
      }

      // Splice open/close markers cleanly right inside the delimiter pair
      out.splice(closerIdx, 0, closeTag);
      out.splice(matchedOpenerIdx + 1, 0, openTag);
      closerIdx += 2;
    }
  }

  let html = '';
  for (let i = 0; i < out.length; i += 1) {
    const item = out[i]!;
    if (typeof item === 'string') {
      html += item;
    } else if (item.type === 'text') {
      html += escapeHtmlText(item.value);
    } else if (item.type === 'rawHtml') {
      html += item.html;
    } else if (item.count > 0) {
      html += item.char.repeat(item.count);
    }
  }

  // Collapse redundant same-tag double wrapping like <strong><strong>foo</strong></strong> (from ****foo****)
  return html
    .replace(/<strong><strong>([\s\S]*?)<\/strong><\/strong>/g, '<strong>$1</strong>')
    .replace(/<em><em>([\s\S]*?)<\/em><\/em>/g, '<em>$1</em>')
    .replace(/<del><del>([\s\S]*?)<\/del><\/del>/g, '<del>$1</del>');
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

  const nodes: InlineParseNode[] = [];
  let plainBuf = '';

  const flushPlain = () => {
    if (plainBuf) {
      nodes.push({ type: 'text', value: plainBuf });
      plainBuf = '';
    }
  };

  const pushRawHtml = (html: string) => {
    flushPlain();
    nodes.push({ type: 'rawHtml', html });
  };

  let cursor = 0;
  while (cursor < text.length) {
    const ch = text[cursor]!;

    // CommonMark backslash escape (outside code spans)
    if (ch === '\\' && cursor + 1 < text.length) {
      const next = text[cursor + 1]!;
      if (isAsciiPunctuation(next)) {
        if (next === '<' || next === '>') {
          pushRawHtml(next === '<' ? '&lt;' : '&gt;');
        } else if (next === '\\') {
          plainBuf += '\\';
        } else {
          // Emit escaped punctuation via rawHtml text node so emphasis/link parser won't re-match it
          pushRawHtml(escapeHtmlText(next));
        }
        cursor += 2;
        continue;
      }
      plainBuf += ch;
      cursor += 1;
      continue;
    }

    // Multi-backtick inline code spans (backslash is NOT an escape inside code!)
    if (ch === '`') {
      const runLen = countBacktickRunAt(text, cursor);
      const closeTick = findClosingBacktickRun(text, cursor, runLen);
      if (closeTick >= 0) {
        const rawInner = text.slice(cursor + runLen, closeTick);
        const codeInner = normalizeCodeSpanContent(rawInner);
        pushRawHtml(`<code>${escapeHtmlText(codeInner)}</code>`);
        cursor = closeTick + runLen;
        continue;
      }
      plainBuf += '`'.repeat(runLen);
      cursor += runLen;
      continue;
    }

    // Inline image ![alt](url) — keep literal instead of turning into !<a href>
    if (ch === '!' && text[cursor + 1] === '[') {
      const parsedImage = parseMarkdownImageAt(text, cursor);
      if (parsedImage && parsedImage.closed) {
        pushRawHtml(escapeHtmlText(text.slice(cursor, parsedImage.endIndex)));
        cursor = parsedImage.endIndex;
        continue;
      }
    }

    // Markdown inline links [label](url "title")
    if (linkBracketMatch && ch === '[') {
      const closeBracket = linkBracketMatch.get(cursor);
      if (closeBracket !== undefined && closeBracket > cursor + 1) {
        const label = text.slice(cursor + 1, closeBracket);
        const parsedUrl = parseDestinationAndOptionalTitle(text, closeBracket + 2, lastCloseParenIdx);
        if (parsedUrl && label.trim().length > 0) {
          const decodedUrl = unescapeMarkdownPunctuation(parsedUrl.rawUrl);
          if (isSafeExternalLinkUrl(decodedUrl)) {
            const labelHtml = processInlineHtml(label, { allowLinks: false });
            pushRawHtml(buildAnchorHtml(decodedUrl, labelHtml));
          } else {
            pushRawHtml(escapeHtmlText(text.slice(cursor, parsedUrl.endIndex)));
          }
          cursor = parsedUrl.endIndex;
          continue;
        }
      }
      plainBuf += ch;
      cursor += 1;
      continue;
    }

    // Angle-bracket autolinks <https://...> or <http://...> or <mailto:...>
    if (allowLinks && ch === '<') {
      const autoAngleMatch = /^<(https?:\/\/[^\s<>]+|mailto:[^\s<>]+)>/i.exec(text.slice(cursor));
      if (autoAngleMatch) {
        const rawTarget = autoAngleMatch[1]!;
        if (isSafeExternalLinkUrl(rawTarget)) {
          pushRawHtml(buildAnchorHtml(rawTarget, escapeHtmlText(rawTarget)));
          cursor += autoAngleMatch[0].length;
          continue;
        }
      }
    }

    // Bare HTTP/HTTPS autolinks
    if (allowLinks && (ch === 'h' || ch === 'H')) {
      const prevCh = cursor > 0 ? text[cursor - 1]! : '';
      const validBoundary = !prevCh || !/[a-zA-Z0-9._/:@-]/.test(prevCh);
      if (validBoundary) {
        const rest = text.slice(cursor);
        const bareMatch = /^https?:\/\/[^\s<>"'`]+/i.exec(rest);
        if (bareMatch) {
          const url = trimAutolinkTrailingPunctuation(bareMatch[0]);
          if (url && isSafeExternalLinkUrl(url)) {
            pushRawHtml(buildAnchorHtml(url, escapeHtmlText(url)));
            cursor += url.length;
            continue;
          }
        }
      }
    }

    // Strikethrough ~~
    if (ch === '~' && text[cursor + 1] === '~') {
      let runEnd = cursor + 2;
      while (runEnd < text.length && text[runEnd] === '~') {
        runEnd += 1;
      }
      const runLen = runEnd - cursor;
      if (runLen === 2) {
        const prevCh = cursor > 0 ? text[cursor - 1]! : '';
        const nextCh = runEnd < text.length ? text[runEnd]! : '';
        const hasPrevNonWs = prevCh !== '' && !isMarkdownWhitespace(prevCh);
        const hasNextNonWs = nextCh !== '' && !isMarkdownWhitespace(nextCh);
        flushPlain();
        nodes.push({
          type: 'delim',
          char: '~',
          origCount: 2,
          count: 2,
          canOpen: hasNextNonWs,
          canClose: hasPrevNonWs,
        });
      } else {
        plainBuf += text.slice(cursor, runEnd);
      }
      cursor = runEnd;
      continue;
    }

    // Emphasis * / ** / *** / **** and _ / __ / ___
    if (ch === '*' || ch === '_') {
      let runEnd = cursor + 1;
      while (runEnd < text.length && text[runEnd] === ch) {
        runEnd += 1;
      }
      const runLen = runEnd - cursor;
      const prevCh = cursor > 0 ? text[cursor - 1]! : '';
      const nextCh = runEnd < text.length ? text[runEnd]! : '';
      const prevIsWs = prevCh === '' || isMarkdownWhitespace(prevCh);
      const nextIsWs = nextCh === '' || isMarkdownWhitespace(nextCh);
      const prevIsPunct = isAsciiPunctuation(prevCh);
      const nextIsPunct = isAsciiPunctuation(nextCh);

      const leftFlanking = !nextIsWs && (!nextIsPunct || prevIsWs || prevIsPunct);
      const rightFlanking = !prevIsWs && (!prevIsPunct || nextIsWs || nextIsPunct);

      let canOpen = leftFlanking;
      let canClose = rightFlanking;
      if (ch === '_') {
        // CommonMark intraword underscore rule: avoid italicizing foo_bar_baz
        const prevWord = isWordChar(prevCh);
        const nextWord = isWordChar(nextCh);
        canOpen = leftFlanking && (!rightFlanking || prevIsPunct || !prevWord);
        canClose = rightFlanking && (!leftFlanking || nextIsPunct || !nextWord);
      }

      if ((canOpen || canClose) && runLen <= 4) {
        flushPlain();
        nodes.push({
          type: 'delim',
          char: ch,
          origCount: runLen,
          count: runLen,
          canOpen,
          canClose,
        });
      } else {
        plainBuf += ch.repeat(runLen);
      }
      cursor = runEnd;
      continue;
    }

    plainBuf += ch;
    cursor += 1;
  }

  flushPlain();
  return renderDelimTokensWithEmphasis(nodes);
};

const computeIndentLevel = (leadingWhitespace: string): number => {
  let spaces = 0;
  for (let i = 0; i < leadingWhitespace.length; i += 1) {
    spaces += leadingWhitespace[i] === '\t' ? 2 : 1;
  }
  return Math.min(6, Math.floor(spaces / 2));
};

const splitTableRowCells = (row: string): string[] => {
  let trimmed = row.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !isEscapedAt(trimmed, trimmed.length - 1)) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = '';
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (ch === '\\' && i + 1 < trimmed.length) {
      if (trimmed[i + 1] === '|') {
        current += '|';
        i += 1;
        continue;
      }
      current += ch + trimmed[i + 1]!;
      i += 1;
      continue;
    }
    if (ch === '`') {
      const runLen = countBacktickRunAt(trimmed, i);
      const closeTick = findClosingBacktickRun(trimmed, i, runLen);
      if (closeTick >= 0) {
        current += trimmed.slice(i, closeTick + runLen);
        i = closeTick + runLen - 1;
        continue;
      }
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
};

const isEscapedAt = (text: string, index: number): boolean => {
  let slashCount = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) {
    slashCount += 1;
  }
  return slashCount % 2 === 1;
};

const parseTableSeparatorRow = (line: string): TableAlignment[] | null => {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return null;
  if (!/^\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)*\|?$/.test(trimmed)) return null;
  const cells = splitTableRowCells(trimmed);
  if (cells.length === 0) return null;
  const alignments: TableAlignment[] = [];
  for (const cell of cells) {
    const spec = cell.trim();
    if (!/^:?-{1,}:?$/.test(spec)) return null;
    if (spec.startsWith(':') && spec.endsWith(':')) alignments.push('center');
    else if (spec.endsWith(':')) alignments.push('right');
    else if (spec.startsWith(':')) alignments.push('left');
    else alignments.push(null);
  }
  return alignments;
};

const isHorizontalRuleLine = (line: string): boolean => (
  /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)
);

const matchFencedCodeOpen = (
  line: string,
): { fence: '```' | '~~~'; length: number; language: string } | null => {
  const backtickMatch = /^ {0,3}(`{3,})([^`]*)$/.exec(line);
  if (backtickMatch) {
    return {
      fence: '```',
      length: backtickMatch[1]!.length,
      language: backtickMatch[2]!.trim(),
    };
  }
  const tildeMatch = /^ {0,3}(~{3,})(.*)$/.exec(line);
  if (tildeMatch) {
    return {
      fence: '~~~',
      length: tildeMatch[1]!.length,
      language: tildeMatch[2]!.trim(),
    };
  }
  return null;
};

const isFencedCodeClose = (line: string, fence: '```' | '~~~', minLength: number): boolean => {
  const ch = fence[0]!;
  const regex = new RegExp(`^ {0,3}${ch}{${minLength},}[ \\t]*$`);
  return regex.test(line);
};

export const parseMarkdown = (
  markdown: string,
  options?: ParseMarkdownOptions,
): Block[] => {
  if (!markdown) return [{ id: uuidv4(), type: 'p', content: '' }];

  const inlineMode = options?.inlineMode ?? 'html';
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];

  const processInline = (text: string): string => (
    inlineMode === 'raw' ? text : processInlineHtml(text)
  );

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (trimmed === '') {
      blocks.push({ id: uuidv4(), type: 'p', content: '' });
      continue;
    }

    // 1. Fenced code block (``` or ~~~)
    const fenceOpen = matchFencedCodeOpen(line);
    if (fenceOpen) {
      const codeLines: string[] = [];
      let j = i + 1;
      while (j < lines.length) {
        if (isFencedCodeClose(lines[j]!, fenceOpen.fence, fenceOpen.length)) {
          break;
        }
        codeLines.push(lines[j]!);
        j += 1;
      }
      blocks.push({
        id: uuidv4(),
        type: 'code',
        content: codeLines.join('\n'),
        codeLanguage: fenceOpen.language,
        codeFence: fenceOpen.fence,
        codeFenceLength: fenceOpen.length,
      });
      i = j;
      continue;
    }

    // 2. GFM Table (header row with | followed by separator row)
    if (line.includes('|') && i + 1 < lines.length) {
      const alignments = parseTableSeparatorRow(lines[i + 1]!);
      if (alignments) {
        const headerCells = splitTableRowCells(line);
        const colCount = Math.max(headerCells.length, alignments.length);
        const normalizeRow = (cells: string[]): string[] => {
          const out = cells.slice(0, colCount);
          while (out.length < colCount) out.push('');
          return out;
        };
        const normalizedAlignments = alignments.slice(0, colCount);
        while (normalizedAlignments.length < colCount) normalizedAlignments.push(null);

        const rawLines = [line, lines[i + 1]!];
        const tableRows: string[][] = [normalizeRow(headerCells)];
        let j = i + 2;
        while (j < lines.length) {
          const nextLine = lines[j]!;
          if (
            nextLine.trim() === ''
            || !nextLine.includes('|')
            || matchFencedCodeOpen(nextLine)
            || isHorizontalRuleLine(nextLine)
          ) {
            break;
          }
          rawLines.push(nextLine);
          tableRows.push(normalizeRow(splitTableRowCells(nextLine)));
          j += 1;
        }
        blocks.push({
          id: uuidv4(),
          type: 'table',
          content: rawLines.join('\n'),
          tableRows,
          tableAlignments: normalizedAlignments,
        });
        i = j - 1;
        continue;
      }
    }

    // 3. Headings H1-H6
    const headingMatch = /^ {0,3}(#{1,6})[ \t]+(.*)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1]!.length as 1 | 2 | 3 | 4 | 5 | 6;
      const type = `h${level}` as BlockType;
      blocks.push({ id: uuidv4(), type, content: processInline(headingMatch[2]!) });
      continue;
    }

    // 4. Horizontal rule (CHECK BEFORE unordered lists so `* * *` / `- - -` aren't eaten!)
    if (isHorizontalRuleLine(line)) {
      blocks.push({
        id: uuidv4(),
        type: 'hr',
        content: '',
        hrRaw: trimmed,
      });
      continue;
    }

    // 5. Blockquote
    const quoteMatch = /^ {0,3}>[ \t]?(.*)$/.exec(line);
    if (quoteMatch) {
      blocks.push({ id: uuidv4(), type: 'blockquote', content: processInline(quoteMatch[1]!) });
      continue;
    }

    // 6. Checkbox (- [ ] / * [ ] / + [ ], including empty trailing "- [ ]" without space!)
    const checkboxMatch = /^([ \t]*)([-*+])[ \t]+\[([ xX])\](?:[ \t]+(.*)|[ \t]*)$/.exec(line);
    if (checkboxMatch) {
      const indent = computeIndentLevel(checkboxMatch[1]!);
      const listMarker = checkboxMatch[2]! as '-' | '*' | '+';
      const checked = checkboxMatch[3]!.toLowerCase() === 'x';
      const body = checkboxMatch[4] ?? '';
      blocks.push({
        id: uuidv4(),
        type: 'checkbox',
        content: processInline(body),
        checked,
        ...(indent > 0 ? { indent } : {}),
        ...(listMarker !== '-' ? { listMarker } : {}),
      });
      continue;
    }

    // 7. Unordered list (- / * / +, including empty trailing "-" without space!)
    const ulMatch = /^([ \t]*)([-*+])(?:[ \t]+(.*)|[ \t]*)$/.exec(line);
    if (ulMatch) {
      const indent = computeIndentLevel(ulMatch[1]!);
      const listMarker = ulMatch[2]! as '-' | '*' | '+';
      const body = ulMatch[3] ?? '';
      blocks.push({
        id: uuidv4(),
        type: 'ul',
        content: processInline(body),
        ...(indent > 0 ? { indent } : {}),
        ...(listMarker !== '-' ? { listMarker } : {}),
      });
      continue;
    }

    // 8. Ordered list (preserve explicit number and indent)
    const olMatch = /^([ \t]*)(\d+)[.)][ \t]+(.*)$/.exec(line);
    if (olMatch) {
      const indent = computeIndentLevel(olMatch[1]!);
      const orderedNumber = Number.parseInt(olMatch[2]!, 10);
      blocks.push({
        id: uuidv4(),
        type: 'ol',
        content: processInline(olMatch[3]!),
        orderedNumber: Number.isFinite(orderedNumber) ? orderedNumber : 1,
        ...(indent > 0 ? { indent } : {}),
      });
      continue;
    }

    // 9. Standalone image block
    if (trimmed.startsWith('![')) {
      const parsedImage = parseMarkdownImageAt(trimmed, 0);
      if (parsedImage && parsedImage.closed && parsedImage.endIndex === trimmed.length) {
        blocks.push({
          id: uuidv4(),
          type: 'image',
          content: '',
          alt: parsedImage.alt,
          src: parsedImage.src,
          ...(parsedImage.title !== undefined ? { title: parsedImage.title } : {}),
        });
        continue;
      }
    }

    // 10. Default: Paragraph
    blocks.push({ id: uuidv4(), type: 'p', content: processInline(line) });
  }

  return blocks.length > 0 ? blocks : [{ id: uuidv4(), type: 'p', content: '' }];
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

const wrapWithPreservedWhitespace = (inner: string, open: string, close: string): string => {
  if (!inner.trim()) return inner;
  const leadMatch = /^[\s\u00A0]*/.exec(inner);
  const trailMatch = /[\s\u00A0]*$/.exec(inner);
  const lead = leadMatch ? leadMatch[0] : '';
  const trail = trailMatch ? trailMatch[0] : '';
  const core = inner.slice(lead.length, inner.length - trail.length);
  return `${lead}${open}${core}${close}${trail}`;
};

const formatInlineCodeForMarkdown = (code: string): string => {
  if (!code) return '';
  if (!code.includes('`')) return `\`${code}\``;
  // Pick shortest backtick run length not occurring inside `code`
  let fenceLen = 2;
  while (code.includes('`'.repeat(fenceLen))) {
    fenceLen += 1;
  }
  const fence = '`'.repeat(fenceLen);
  const needsPadding = code.startsWith('`') || code.endsWith('`') || (code.startsWith(' ') && code.endsWith(' '));
  return needsPadding ? `${fence} ${code} ${fence}` : `${fence}${code}${fence}`;
};

const escapeMarkdownPlainTextForRoundTrip = (decodedText: string): string => {
  if (!decodedText) return '';
  let out = decodedText;

  // Preserve backslash runs and backslashes directly before syntax characters or EOL
  out = out.replace(/\\+/g, (slashes, offset: number, source: string) => {
    if (slashes.length >= 2) {
      return '\\\\'.repeat(slashes.length);
    }
    const next = source[offset + 1] ?? '';
    if (next === '' || /[*~`[\]<>]/.test(next)) {
      return '\\\\';
    }
    return slashes;
  });

  // Escape literal * runs only when they look like emphasis delimiters (adjacent to non-whitespace)
  if (out.includes('*')) {
    out = out.replace(/(\*+)/g, (run, _g, offset: number, source: string) => {
      const prev = offset > 0 ? source[offset - 1]! : '';
      const next = offset + run.length < source.length ? source[offset + run.length]! : '';
      const prevNonWs = prev !== '' && !isMarkdownWhitespace(prev);
      const nextNonWs = next !== '' && !isMarkdownWhitespace(next);
      if (prevNonWs || nextNonWs) {
        return '\\*'.repeat(run.length);
      }
      return run;
    });
  }

  // Escape literal ~~ runs so they do not turn into strikethrough on reload
  if (out.includes('~~')) {
    out = out.replace(/~~/g, '\\~\\~');
  }

  // Escape literal backticks in plain text outside code spans
  if (out.includes('`')) {
    out = out.replace(/`/g, '\\`');
  }

  // Escape literal _ only when flanking a non-word boundary where CommonMark could emphasize it
  if (out.includes('_') && /(?<!\p{L})(?:_+[^\s_]|[^\s_]_+)(?!\p{L})/u.test(out)) {
    const hasOpeningUnderscore = /(?:^|[\s\p{P}])_+[^\s_]/u.test(out);
    const hasClosingUnderscore = /[^\s_]_+(?:$|[\s\p{P}])/u.test(out);
    if (hasOpeningUnderscore && hasClosingUnderscore) {
      out = out.replace(/(^|[\s\p{P}])(_+)(?=[^\s_])|(?<=[^\s_])(_+)(?=$|[\s\p{P}])/gu, (m, lead: string | undefined, openRun: string | undefined, closeRun: string | undefined) => {
        if (openRun) return `${lead ?? ''}${'\\_'.repeat(openRun.length)}`;
        if (closeRun) return '\\_'.repeat(closeRun.length);
        return m;
      });
    }
  }

  // Escape literal [ before ]( if it is plain text (so literal [a](b) doesn't convert to link),
  // while leaving inline image syntax ![alt](url) untouched.
  if (out.includes('](')) {
    out = out.replace(/(?<!!)\[([^[\]\n]+)\]\(/g, '\\[$1](');
  }

  return out;
};

const serializeInlineHtmlLinear = (rawContent: string): string => {
  if (!rawContent) return '';
  if (!rawContent.includes('<')) {
    return escapeMarkdownPlainTextForRoundTrip(decodeHtmlEntitiesOnce(rawContent));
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
  const frameStack: Array<{
    openTok: Extract<InlineToken, { type: 'open' }>;
    parts: string[];
    insideCode: boolean;
    directChildKinds: Set<InlineTagKind>;
  }> = [];

  const getActiveStyleCount = (kind: InlineTagKind): number => {
    let count = 0;
    for (let s = 0; s < frameStack.length; s += 1) {
      if (frameStack[s]!.openTok.kind === kind) count += 1;
    }
    return count;
  };

  for (let i = 0; i < tokens.length; i += 1) {
    const tok = tokens[i]!;
    if (tok.type === 'text') {
      const topFrame = frameStack[frameStack.length - 1];
      const decoded = decodeHtmlEntitiesOnce(tok.value);
      const serialized = topFrame?.insideCode
        ? decoded
        : escapeMarkdownPlainTextForRoundTrip(decoded);
      if (topFrame) {
        topFrame.parts.push(serialized);
      } else {
        rootSegments.push({ kind: 'text', value: serialized });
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
      const parentFrame = frameStack[frameStack.length - 1];
      if (parentFrame) {
        parentFrame.directChildKinds.add(tok.kind);
      }
      frameStack.push({
        openTok: tok,
        parts: [],
        insideCode: Boolean(parentFrame?.insideCode) || tok.kind === 'code',
        directChildKinds: new Set<InlineTagKind>(),
      });
      continue;
    }

    if (tok.type === 'close' && pairedTo[i] >= 0) {
      const frame = frameStack.pop();
      if (!frame) continue;
      const inner = frame.parts.join('');
      let formatted = '';

      switch (frame.openTok.kind) {
        case 'code':
          formatted = inner.trim() ? formatInlineCodeForMarkdown(inner) : inner;
          break;
        case 'a': {
          const cleaned = inner.trim();
          if (cleaned) {
            const href = decodeHtmlEntitiesOnce(frame.openTok.href ?? '').trim();
            if (!isSafeExternalLinkUrl(href)) {
              formatted = cleaned;
            } else if (cleaned === href && /^https?:\/\//i.test(href)) {
              formatted = href;
            } else {
              formatted = `[${cleaned}](${href})`;
            }
          }
          break;
        }
        case 'del':
          formatted = getActiveStyleCount('del') > 0
            ? inner
            : wrapWithPreservedWhitespace(inner, '~~', '~~');
          break;
        case 'em':
          formatted = getActiveStyleCount('em') > 0
            ? inner
            : wrapWithPreservedWhitespace(inner, '*', '*');
          break;
        case 'strong':
          formatted = getActiveStyleCount('strong') > 0
            ? inner
            : wrapWithPreservedWhitespace(inner, '**', '**');
          break;
        case 'span': {
          if (inner.trim()) {
            let wrapped = inner;
            const styles = frame.openTok.spanStyles ?? [];
            for (let sIdx = styles.length - 1; sIdx >= 0; sIdx -= 1) {
              const styleKind = styles[sIdx]!;
              if (styleKind === 'strong') wrapped = wrapWithPreservedWhitespace(wrapped, '**', '**');
              else if (styleKind === 'em') wrapped = wrapWithPreservedWhitespace(wrapped, '*', '*');
              else if (styleKind === 'del') wrapped = wrapWithPreservedWhitespace(wrapped, '~~', '~~');
            }
            formatted = wrapped;
          } else {
            formatted = inner;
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

const formatTableForMarkdown = (block: Block): string => {
  const rows = block.tableRows;
  if (!rows || rows.length === 0) return block.content || '';
  const colCount = Math.max(
    block.tableAlignments?.length ?? 0,
    ...rows.map((r) => r.length),
  );
  if (colCount <= 0) return block.content || '';

  const escapeCell = (cell: string): string => cell.replace(/\|/g, '\\|');
  const formatRow = (row: string[]): string => {
    const padded: string[] = [];
    for (let c = 0; c < colCount; c += 1) {
      padded.push(escapeCell(row[c] ?? ''));
    }
    return `| ${padded.join(' | ')} |`;
  };
  const alignments = block.tableAlignments ?? [];
  const sepCells: string[] = [];
  for (let c = 0; c < colCount; c += 1) {
    const align = alignments[c] ?? null;
    if (align === 'left') sepCells.push(':---');
    else if (align === 'center') sepCells.push(':---:');
    else if (align === 'right') sepCells.push('---:');
    else sepCells.push('---');
  }
  const lines = [formatRow(rows[0]!), `| ${sepCells.join(' | ')} |`];
  for (let r = 1; r < rows.length; r += 1) {
    lines.push(formatRow(rows[r]!));
  }
  return lines.join('\n');
};

const formatImageForMarkdown = (block: Block): string => {
  const alt = block.alt || '';
  const rawSrc = block.src || '';
  const needsAngle = /\s/.test(rawSrc);
  const formattedSrc = needsAngle ? `<${rawSrc}>` : rawSrc;
  if (block.title !== undefined && block.title.length > 0) {
    const escapedTitle = block.title.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `![${alt}](${formattedSrc} "${escapedTitle}")`;
  }
  return `![${alt}](${formattedSrc})`;
};

export const serializeMarkdown = (blocks: Block[]): string => {
  const olCounters = new Map<number, number>();

  return blocks.map((block) => {
    const indent = Math.max(0, block.indent ?? 0);
    const indentPrefix = indent > 0 ? '  '.repeat(indent) : '';

    if (block.type !== 'ol') {
      olCounters.clear();
    } else {
      // Clear deeper nested counters when stepping back out
      for (const level of Array.from(olCounters.keys())) {
        if (level > indent) olCounters.delete(level);
      }
    }

    if (block.type === 'code') {
      const fenceChar = block.codeFence === '~~~' ? '~' : '`';
      const minLen = Math.max(3, block.codeFenceLength ?? 3);
      const longestInnerFence = (() => {
        const re = new RegExp(`${fenceChar}{${minLen},}`, 'g');
        let maxLen = minLen - 1;
        let m: RegExpExecArray | null;
        while ((m = re.exec(block.content || '')) !== null) {
          if (m[0].length > maxLen) maxLen = m[0].length;
        }
        return maxLen;
      })();
      const fence = fenceChar.repeat(Math.max(minLen, longestInnerFence + 1));
      const lang = block.codeLanguage || '';
      const body = block.content || '';
      return body.length > 0 ? `${fence}${lang}\n${body}\n${fence}` : `${fence}${lang}\n${fence}`;
    }

    if (block.type === 'hr') {
      return block.hrRaw || '---';
    }

    if (block.type === 'table') {
      return formatTableForMarkdown(block);
    }

    if (block.type === 'image') {
      return formatImageForMarkdown(block);
    }

    const content = serializeInlineHtmlLinear(block.content || '');

    switch (block.type) {
      case 'h1':
        return `# ${content}`;
      case 'h2':
        return `## ${content}`;
      case 'h3':
        return `### ${content}`;
      case 'h4':
        return `#### ${content}`;
      case 'h5':
        return `##### ${content}`;
      case 'h6':
        return `###### ${content}`;
      case 'blockquote':
        return `> ${content}`;
      case 'ul': {
        const marker = block.listMarker ?? '-';
        return `${indentPrefix}${marker} ${content}`;
      }
      case 'ol': {
        let num: number;
        if (typeof block.orderedNumber === 'number' && Number.isFinite(block.orderedNumber)) {
          num = block.orderedNumber;
        } else {
          const prevNum = olCounters.get(indent);
          num = prevNum !== undefined ? prevNum + 1 : 1;
        }
        olCounters.set(indent, num);
        return `${indentPrefix}${num}. ${content}`;
      }
      case 'checkbox': {
        const marker = block.listMarker ?? '-';
        return `${indentPrefix}${marker} [${block.checked ? 'x' : ' '}] ${content}`;
      }
      case 'p':
      default:
        return content;
    }
  }).join('\n');
};

export const extractMarkdownImageSources = (markdown: string): string[] => {
  if (!markdown) {
    return [];
  }

  const sources: string[] = [];
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  let activeFence: { fence: '```' | '~~~'; length: number } | null = null;

  for (const line of lines) {
    if (activeFence) {
      if (isFencedCodeClose(line, activeFence.fence, activeFence.length)) {
        activeFence = null;
      }
      continue;
    }

    const fenceOpen = matchFencedCodeOpen(line);
    if (fenceOpen) {
      activeFence = { fence: fenceOpen.fence, length: fenceOpen.length };
      continue;
    }

    let cursor = 0;
    while (cursor < line.length) {
      const ch = line[cursor]!;
      if (ch === '\\' && cursor + 1 < line.length) {
        cursor += 2;
        continue;
      }
      if (ch === '`') {
        const runLen = countBacktickRunAt(line, cursor);
        const closeTick = findClosingBacktickRun(line, cursor, runLen);
        if (closeTick >= 0) {
          cursor = closeTick + runLen;
          continue;
        }
        cursor += runLen;
        continue;
      }
      if (ch === '!' && line[cursor + 1] === '[') {
        const parsed = parseMarkdownImageAt(line, cursor);
        if (!parsed) {
          cursor += 2;
          continue;
        }
        if (parsed.src) {
          sources.push(parsed.src);
        }
        cursor = Math.max(parsed.endIndex, cursor + 2);
        continue;
      }
      cursor += 1;
    }
  }

  return sources;
};

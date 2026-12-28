import {
  isSafeExternalLinkUrl,
  isSafeImageSrc,
  resolveLocalMediaDisplayUrl,
  type LocalMediaResolveOptions,
} from './urlUtils';

const stripAsciiControlChars = (value: string, stripWhitespace = false): string => {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if ((code >= 0 && code <= 31) || code === 127) {
      continue;
    }
    if (stripWhitespace && /\s/.test(value[i]!)) {
      continue;
    }
    out += value[i]!;
  }
  return out;
};

/**
 * 必须连同标签体内容一并整块移除的高危标签（全部小写）。
 */
export const DANGEROUS_DROP_ELEMENT_TAGS = new Set<string>([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'applet',
  'noscript',
  'template',
  'foreignobject',
  'title',
  'head',
  'textarea',
  'select',
  'option',
  'optgroup',
  'datalist',
  'animate',
  'set',
  'animatetransform',
  'animatemotion',
  'handler',
  'noembed',
  'noframes',
  'xmp',
  'plaintext',
]);

/**
 * 仅用于 Markdown 文本层净化的额外整块丢弃标签（含 svg/math），
 * 避免直接加入 DANGEROUS_DROP_ELEMENT_TAGS 而误删 Mermaid、KaTeX 公式及编辑器工具栏图标。
 */
const MARKDOWN_DROP_ELEMENT_TAGS = new Set<string>([
  ...DANGEROUS_DROP_ELEMENT_TAGS,
  'svg',
  'math',
]);

/**
 * 必须剥除标签本身的危险控制/表单/元信息标签（全部小写）。
 */
export const DANGEROUS_STRIP_TAG_ONLY = new Set<string>([
  'base',
  'meta',
  'link',
  'form',
  'input',
  'button',
  'fieldset',
  'output',
  'area',
  'map',
  'param',
  'frameset',
  'frame',
  'marquee',
  'isindex',
  'keygen',
  'menuitem',
]);

const DANGEROUS_ATTR_NAMES = new Set<string>([
  'autofocus',
  'formaction',
  'action',
  'srcdoc',
  'ping',
  'dynsrc',
  'lowsrc',
  'background',
  'fscommand',
  'seeksegmenttime',
]);

const UNSAFE_PROTOCOL_SNIFF_RE = /^(?:javascript|vbscript|data):/i;
const SAFE_INLINE_STYLE_PROPERTIES = new Set<string>([
  'color',
  'background-color',
  'text-align',
  'font-weight',
  'font-style',
  'font-size',
  'font-family',
  'text-decoration',
  'line-height',
  'white-space',
  'width',
  'height',
  'max-width',
  'min-width',
  'margin',
  'margin-top',
  'margin-right',
  'margin-bottom',
  'margin-left',
  'padding',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'border',
  'border-top',
  'border-right',
  'border-bottom',
  'border-left',
  'border-radius',
  'vertical-align',
]);

const DANGEROUS_STYLE_VALUE_RE = /url\s*\(|expression\s*\(|@import|behavior\s*:|-moz-binding|javascript\s*:|vbscript\s*:/i;

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  colon: ':',
  tab: '\t',
  newline: '\n',
  nbsp: ' ',
};

export const decodeHtmlEntities = (value: string): string => {
  if (!value.includes('&')) return value;
  return value.replace(
    /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z]+));?/g,
    (full, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (hex) {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : full;
      }
      if (dec) {
        const code = Number.parseInt(dec, 10);
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : full;
      }
      if (named) {
        const replacement = NAMED_HTML_ENTITIES[named.toLowerCase()];
        return replacement ?? full;
      }
      return full;
    },
  );
};

const normalizeUrlForSafetyCheck = (rawValue: string): string => (
  stripAsciiControlChars(decodeHtmlEntities(String(rawValue ?? ''))).trim()
);

const isExplicitlyDangerousProtocol = (rawValue: string): boolean => {
  const collapsed = stripAsciiControlChars(decodeHtmlEntities(String(rawValue ?? '')), true);
  if (!UNSAFE_PROTOCOL_SNIFF_RE.test(collapsed)) {
    return false;
  }
  if (/^data:/i.test(collapsed)) {
    return !isSafeImageSrc(collapsed);
  }
  return true;
};

export const isSafeSanitizedHref = (rawHref?: string | null): boolean => {
  const normalized = normalizeUrlForSafetyCheck(String(rawHref ?? ''));
  if (!normalized) return false;
  const collapsed = stripAsciiControlChars(normalized, true);
  if (UNSAFE_PROTOCOL_SNIFF_RE.test(collapsed)) {
    return false;
  }
  return isSafeExternalLinkUrl(normalized);
};

export const isSafeSanitizedMediaSrc = (
  rawSrc?: string | null,
  mediaResolveOptions?: LocalMediaResolveOptions,
): boolean => {
  const normalized = normalizeUrlForSafetyCheck(String(rawSrc ?? ''));
  if (!normalized) return false;
  const collapsed = stripAsciiControlChars(normalized, true);
  if (/^(?:javascript|vbscript):/i.test(collapsed)) {
    return false;
  }
  if (/^data:/i.test(collapsed)) {
    return isSafeImageSrc(collapsed);
  }
  const resolved = resolveLocalMediaDisplayUrl(normalized, mediaResolveOptions);
  return isSafeImageSrc(resolved);
};

export const sanitizeInlineStyle = (
  rawStyle?: string | null,
  allowedProperties: Set<string> = SAFE_INLINE_STYLE_PROPERTIES,
): string | null => {
  const raw = String(rawStyle ?? '').trim();
  if (!raw) return null;

  const cleaned = decodeHtmlEntities(raw)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\\([0-9a-fA-F]{1,6}\s?|.)/g, '$1');

  if (DANGEROUS_STYLE_VALUE_RE.test(cleaned)) {
    return null;
  }

  const safeDeclarations: string[] = [];
  for (const part of cleaned.split(';')) {
    const colonIdx = part.indexOf(':');
    if (colonIdx <= 0) continue;
    const prop = part.slice(0, colonIdx).trim().toLowerCase();
    const val = part.slice(colonIdx + 1).trim();
    if (!prop || !val) continue;
    if (!allowedProperties.has(prop)) continue;
    if (DANGEROUS_STYLE_VALUE_RE.test(val)) continue;
    safeDeclarations.push(`${prop}: ${val}`);
  }

  return safeDeclarations.length > 0 ? safeDeclarations.join('; ') : null;
};

const isDangerousAttrName = (name: string): boolean => {
  const lower = name.toLowerCase();
  return lower.startsWith('on') || DANGEROUS_ATTR_NAMES.has(lower);
};

const isSafeSrcsetValue = (
  rawValue: string,
  mediaResolveOptions?: LocalMediaResolveOptions,
): boolean => {
  const candidates = rawValue
    .split(',')
    .map((entry) => entry.trim().split(/\s+/)[0] ?? '')
    .filter(Boolean);
  if (candidates.length === 0) return false;
  return candidates.every((candidate) => isSafeSanitizedMediaSrc(candidate, mediaResolveOptions));
};

interface ParsedTagAttribute {
  name: string;
  value: string | null;
  quote: '"' | "'" | '{' | '`' | '' ;
  raw: string;
}

interface ParsedHtmlTag {
  tagName: string;
  isClosing: boolean;
  selfClosing: boolean;
  attributes: ParsedTagAttribute[];
  endIndex: number;
}

const isTagNameChar = (ch: string): boolean => /[a-zA-Z0-9:-]/.test(ch);
const isAttrNameChar = (ch: string): boolean => /[a-zA-Z0-9_.:-]/.test(ch);
const isAsciiAlpha = (ch: string): boolean => /[a-zA-Z]/.test(ch);
const isAsciiIdentChar = (ch: string): boolean => /[a-zA-Z0-9_]/.test(ch);

const parseHtmlTagAt = (
  input: string,
  startIndex: number,
  lastGtIdx = input.length - 1,
  failedAttrPosCache?: Set<number>,
  unclosedBracePositions?: Set<number>,
): ParsedHtmlTag | null => {
  if (input[startIndex] !== '<') return null;

  // 排除泛型表达式如 Array<string>
  if (startIndex > 0 && isAsciiIdentChar(input[startIndex - 1]!)) {
    return null;
  }

  let pos = startIndex + 1;
  let isClosing = false;
  if (input[pos] === '/') {
    isClosing = true;
    pos += 1;
  }

  if (pos >= input.length || !isAsciiAlpha(input[pos]!)) {
    return null;
  }

  const nameStart = pos;
  while (pos < input.length && isTagNameChar(input[pos]!)) {
    pos += 1;
  }
  const tagName = input.slice(nameStart, pos);

  if (pos >= input.length || pos > lastGtIdx) {
    return null;
  }
  const afterName = input[pos]!;
  if (!/[\s/>]/.test(afterName)) {
    return null;
  }

  const attributes: ParsedTagAttribute[] = [];
  let selfClosing = false;
  const visitedAttrPositions: number[] = [];
  const fail = (): null => {
    if (failedAttrPosCache) {
      for (let idx = 0; idx < visitedAttrPositions.length; idx += 1) {
        failedAttrPosCache.add(visitedAttrPositions[idx]!);
      }
    }
    return null;
  };

  while (pos < input.length) {
    if (pos > lastGtIdx || failedAttrPosCache?.has(pos)) {
      return fail();
    }
    visitedAttrPositions.push(pos);

    while (pos < input.length && /[\s/]/.test(input[pos]!)) {
      if (input[pos] === '/' && input[pos + 1] === '>') {
        selfClosing = true;
        return {
          tagName,
          isClosing,
          selfClosing,
          attributes,
          endIndex: pos + 2,
        };
      }
      pos += 1;
    }

    if (pos >= input.length || pos > lastGtIdx || failedAttrPosCache?.has(pos)) {
      return fail();
    }
    visitedAttrPositions.push(pos);

    if (input[pos] === '>') {
      return {
        tagName,
        isClosing,
        selfClosing,
        attributes,
        endIndex: pos + 1,
      };
    }

    const attrStart = pos;
    if (!isAttrNameChar(input[pos]!)) {
      // 跳过异常符号避免死循环
      pos += 1;
      continue;
    }

    while (pos < input.length && isAttrNameChar(input[pos]!)) {
      pos += 1;
    }
    const attrName = input.slice(attrStart, pos);

    while (pos < input.length && /\s/.test(input[pos]!)) {
      pos += 1;
    }

    if (pos >= input.length || pos > lastGtIdx) {
      return fail();
    }

    if (input[pos] !== '=') {
      attributes.push({
        name: attrName,
        value: null,
        quote: '',
        raw: input.slice(attrStart, pos).trim(),
      });
      continue;
    }

    pos += 1; // skip '='
    while (pos < input.length && /\s/.test(input[pos]!)) {
      pos += 1;
    }

    if (pos >= input.length || pos > lastGtIdx) {
      return fail();
    }

    const opener = input[pos]!;
    if (opener === '"' || opener === "'" || opener === '`') {
      const valStart = pos + 1;
      const closeQuote = input.indexOf(opener, valStart);
      if (closeQuote < 0 || closeQuote >= lastGtIdx) {
        return fail();
      }
      const value = input.slice(valStart, closeQuote);
      pos = closeQuote + 1;
      attributes.push({
        name: attrName,
        value,
        quote: opener,
        raw: input.slice(attrStart, pos),
      });
      continue;
    }

    if (opener === '{') {
      if (unclosedBracePositions?.has(pos)) {
        return fail();
      }
      const braceStack: number[] = [pos];
      pos += 1;
      const valStart = pos;
      let depth = 1;
      let inStr: string | null = null;
      while (pos < input.length && pos < lastGtIdx && depth > 0) {
        const ch = input[pos]!;
        if (inStr) {
          if (ch === '\\' && pos + 1 < input.length) {
            pos += 2;
            continue;
          }
          if (ch === inStr) {
            inStr = null;
          }
        } else if (ch === '"' || ch === "'" || ch === '`') {
          inStr = ch;
        } else if (ch === '{') {
          depth += 1;
          braceStack.push(pos);
        } else if (ch === '}') {
          depth -= 1;
          braceStack.pop();
          if (depth === 0) {
            break;
          }
        }
        pos += 1;
      }
      if (depth !== 0 || pos >= lastGtIdx) {
        if (unclosedBracePositions) {
          for (let bIdx = 0; bIdx < braceStack.length; bIdx += 1) {
            unclosedBracePositions.add(braceStack[bIdx]!);
          }
        }
        return fail();
      }
      const value = input.slice(valStart, pos);
      pos += 1;
      attributes.push({
        name: attrName,
        value,
        quote: '{',
        raw: input.slice(attrStart, pos),
      });
      continue;
    }

    const valStart = pos;
    while (pos < input.length && !/[\s>]/.test(input[pos]!)) {
      if (input[pos] === '/' && input[pos + 1] === '>') {
        break;
      }
      pos += 1;
    }
    const value = input.slice(valStart, pos);
    attributes.push({
      name: attrName,
      value,
      quote: '',
      raw: input.slice(attrStart, pos),
    });
  }

  return fail();
};

const findClosingTagStart = (input: string, fromIndex: number, tagNameLower: string): number => {
  const len = input.length;
  for (let i = fromIndex; i < len; i += 1) {
    if (input[i] !== '<' || input[i + 1] !== '/') {
      continue;
    }
    let pos = i + 2;
    while (pos < len && /\s/.test(input[pos]!)) {
      pos += 1;
    }
    const nameStart = pos;
    while (pos < len && isTagNameChar(input[pos]!)) {
      pos += 1;
    }
    if (input.slice(nameStart, pos).toLowerCase() === tagNameLower) {
      while (pos < len && /\s/.test(input[pos]!)) {
        pos += 1;
      }
      if (input[pos] === '>') {
        return i;
      }
    }
  }
  return -1;
};

const findClosingTagEnd = (input: string, closingTagStart: number): number => {
  const gt = input.indexOf('>', closingTagStart + 2);
  return gt >= 0 ? gt + 1 : input.length;
};

const RESERVED_UI_CLASS_TOKENS = new Set<string>([
  'cm-editor',
  'mdxeditor-toolbar',
]);

const isReservedUiClassToken = (token: string): boolean => (
  RESERVED_UI_CLASS_TOKENS.has(token)
  || token.includes('imagePlaceholder')
  || token.includes('editImageToolbar')
);

const stripReservedUiClasses = (rawClassValue: string): { cleaned: string; changed: boolean } => {
  const tokens = rawClassValue.split(/\s+/).filter(Boolean);
  const kept = tokens.filter((token) => !isReservedUiClassToken(token));
  if (kept.length === tokens.length) {
    return { cleaned: rawClassValue, changed: false };
  }
  return { cleaned: kept.join(' '), changed: true };
};

const escapeAttributeValue = (value: string): string => (
  value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
);

const sanitizeTagAttributes = (
  tagNameLower: string,
  attributes: ParsedTagAttribute[],
  mediaResolveOptions?: LocalMediaResolveOptions,
): { changed: boolean; kept: ParsedTagAttribute[]; dropTag: boolean } => {
  let changed = false;
  const kept: ParsedTagAttribute[] = [];
  let imgHadSrc = false;
  let imgKeptSafeSrc = false;
  let imgAlt = '';

  for (const attr of attributes) {
    const attrLower = attr.name.toLowerCase();

    if (isDangerousAttrName(attrLower) || attrLower === 'data-tool-cell') {
      changed = true;
      continue;
    }

    if (attr.quote === '{') {
      // MDX JSX 表达式属性仅允许纯数字宽高，阻止内联 JS 表达式执行。
      if ((attrLower === 'width' || attrLower === 'height') && /^\d+$/.test((attr.value ?? '').trim())) {
        kept.push(attr);
      } else {
        changed = true;
      }
      continue;
    }

    const attrVal = attr.value ?? '';

    if (attrLower === 'href' || attrLower === 'xlink:href') {
      if (!isSafeSanitizedHref(attrVal)) {
        changed = true;
        continue;
      }
      kept.push(attr);
      continue;
    }

    if (attrLower === 'src' || attrLower === 'poster') {
      if (tagNameLower === 'img' && attrLower === 'src') {
        imgHadSrc = true;
        if (!isSafeSanitizedMediaSrc(attrVal, mediaResolveOptions)) {
          changed = true;
          continue;
        }
        imgKeptSafeSrc = true;
        kept.push(attr);
        continue;
      }
      if (!isSafeSanitizedMediaSrc(attrVal, mediaResolveOptions)) {
        changed = true;
        continue;
      }
      kept.push(attr);
      continue;
    }

    if (attrLower === 'srcset') {
      if (!isSafeSrcsetValue(attrVal, mediaResolveOptions)) {
        changed = true;
        continue;
      }
      kept.push(attr);
      continue;
    }

    if (attrLower === 'class') {
      const { cleaned, changed: classChanged } = stripReservedUiClasses(attrVal);
      if (classChanged) {
        changed = true;
        if (cleaned) {
          kept.push({
            name: attr.name,
            value: cleaned,
            quote: '"',
            raw: `${attr.name}="${escapeAttributeValue(cleaned)}"`,
          });
        }
        continue;
      }
      kept.push(attr);
      continue;
    }

    if (attrLower === 'style') {
      const safeStyle = sanitizeInlineStyle(attrVal);
      if (!safeStyle) {
        changed = true;
        continue;
      }
      const needsReescape = (
        safeStyle !== attrVal
        || /[<>]/.test(safeStyle)
        || (attr.quote !== '' && safeStyle.includes(attr.quote))
      );
      if (needsReescape) {
        changed = true;
        kept.push({
          name: attr.name,
          value: safeStyle,
          quote: '"',
          raw: `${attr.name}="${escapeAttributeValue(safeStyle)}"`,
        });
        continue;
      }
      kept.push(attr);
      continue;
    }

    if (tagNameLower === 'img' && attrLower === 'alt') {
      imgAlt = attrVal;
    }

    kept.push(attr);
  }

  if (tagNameLower === 'img' && imgHadSrc && !imgKeptSafeSrc) {
    // <img> 含不安全 src（如 javascript: / x / data:text/html）时移除整个标签避免破图或插件抛错。
    void imgAlt;
    return { changed: true, kept: [], dropTag: true };
  }

  return { changed, kept, dropTag: false };
};

const rebuildHtmlTag = (tag: ParsedHtmlTag, kept: ParsedTagAttribute[]): string => {
  if (tag.isClosing) {
    return `</${tag.tagName}>`;
  }
  const attrsStr = kept
    .map((attr) => {
      if (attr.value === null) {
        return attr.name;
      }
      return attr.raw || `${attr.name}="${escapeAttributeValue(attr.value)}"`;
    })
    .join(' ');
  const suffix = tag.selfClosing ? ' />' : '>';
  return attrsStr ? `<${tag.tagName} ${attrsStr}${suffix}` : `<${tag.tagName}${suffix}`;
};

const sanitizeMarkdownLinksAndAutolinks = (segment: string): string => {
  let out = '';
  let i = 0;
  const len = segment.length;
  const lastGtIdx = segment.lastIndexOf('>');
  const lastCloseBracketIdx = segment.lastIndexOf(']');
  const lastCloseParenIdx = segment.lastIndexOf(')');

  // Pre-match '[' -> ']' and '(' -> ')' per line in a single O(N) pass so unclosed brackets/parens stay linear.
  let matchingCloseBracket: Map<number, number> | null = null;
  let matchingCloseParen: Map<number, number> | null = null;
  if (lastCloseBracketIdx >= 0 && segment.includes('[')) {
    matchingCloseBracket = new Map<number, number>();
    const bracketStack: number[] = [];
    const parenStack: number[] = [];
    if (lastCloseParenIdx >= 0 && segment.includes('(')) {
      matchingCloseParen = new Map<number, number>();
    }
    for (let j = 0; j < len; j += 1) {
      const c = segment[j]!;
      if (c === '\\' && j + 1 < len) {
        j += 1;
        continue;
      }
      if (c === '\n') {
        bracketStack.length = 0;
        parenStack.length = 0;
        continue;
      }
      if (c === '[') {
        bracketStack.push(j);
      } else if (c === ']' && bracketStack.length > 0) {
        matchingCloseBracket.set(bracketStack.pop()!, j);
      } else if (matchingCloseParen) {
        if (c === '(') {
          parenStack.push(j);
        } else if (c === ')' && parenStack.length > 0) {
          matchingCloseParen.set(parenStack.pop()!, j);
        }
      }
    }
  }

  while (i < len) {
    const ch = segment[i]!;

    // 自动链接 <javascript:...> / <vbscript:...> / <data:...>
    if (ch === '<' && i < lastGtIdx) {
      let closeAngle = i + 1;
      while (
        closeAngle < len
        && segment[closeAngle] !== '>'
        && segment[closeAngle] !== '<'
        && segment[closeAngle] !== '\n'
      ) {
        closeAngle += 1;
      }
      if (closeAngle > i + 1 && closeAngle < len && segment[closeAngle] === '>') {
        const inner = segment.slice(i + 1, closeAngle);
        if (isExplicitlyDangerousProtocol(inner)) {
          i = closeAngle + 1;
          continue;
        }
      }
    }

    // Markdown 图片 ![alt](url) 与链接 [label](url)
    const isImage = ch === '!' && segment[i + 1] === '[';
    if ((isImage || ch === '[') && i < lastCloseBracketIdx) {
      const openBracket = isImage ? i + 1 : i;
      const closeBracket = matchingCloseBracket?.get(openBracket) ?? -1;

      if (closeBracket > openBracket && segment[closeBracket + 1] === '(') {
        const openParen = closeBracket + 1;
        let pos = closeBracket + 2;
        while (pos < len && (segment[pos] === ' ' || segment[pos] === '\t')) {
          pos += 1;
        }
        let target = '';
        let closeParen = -1;

        if (segment[pos] === '<' && pos < lastGtIdx) {
          let endAngle = pos + 1;
          while (
            endAngle < len
            && segment[endAngle] !== '>'
            && segment[endAngle] !== '<'
            && segment[endAngle] !== '\n'
          ) {
            endAngle += 1;
          }
          if (endAngle > pos && endAngle < len && segment[endAngle] === '>') {
            target = segment.slice(pos + 1, endAngle).trim();
            let tail = endAngle + 1;
            while (tail < len && segment[tail] !== ')' && segment[tail] !== '\n') {
              tail += 1;
            }
            if (segment[tail] === ')') {
              closeParen = tail;
            }
          }
        } else if (openParen < lastCloseParenIdx) {
          const matchedParen = matchingCloseParen?.get(openParen) ?? -1;
          if (matchedParen > pos) {
            closeParen = matchedParen;
            let firstSpace = -1;
            for (let scan = pos; scan < closeParen; scan += 1) {
              const c = segment[scan]!;
              if (c === '\\' && scan + 1 < closeParen) {
                scan += 1;
                continue;
              }
              if (c === ' ' || c === '\t') {
                firstSpace = scan;
                break;
              }
            }
            target = segment.slice(pos, firstSpace >= 0 ? firstSpace : closeParen).trim();
          }
        }

        if (closeParen > closeBracket + 1 && target && isExplicitlyDangerousProtocol(target)) {
          const label = segment.slice(openBracket + 1, closeBracket);
          out += label;
          i = closeParen + 1;
          continue;
        }
      }
    }

    out += ch;
    i += 1;
  }

  // 清理引用式链接定义中的危险协议：[ref]: javascript:alert(1)
  return out.replace(
    /^([ \t]{0,3}\[[^\]]+\]:[ \t]*)<?([^\s>\n]+)>?([^\n]*)$/gm,
    (full, prefix: string, url: string, rest: string) => (
      isExplicitlyDangerousProtocol(url) ? `${prefix}#${rest}` : full
    ),
  );
};

const sanitizeNonCodeMarkdownOnce = (
  segment: string,
  mediaResolveOptions?: LocalMediaResolveOptions,
): string => {
  const withSafeLinks = sanitizeMarkdownLinksAndAutolinks(segment);
  let out = '';
  let i = 0;
  const len = withSafeLinks.length;
  const lastGtIdx = withSafeLinks.lastIndexOf('>');
  const failedAttrPosCache = new Set<number>();
  const unclosedBracePositions = new Set<number>();

  while (i < len) {
    const nextLt = withSafeLinks.indexOf('<', i);
    if (nextLt < 0) {
      out += withSafeLinks.slice(i);
      break;
    }
    if (nextLt > i) {
      out += withSafeLinks.slice(i, nextLt);
      i = nextLt;
    }

    const parsed = i <= lastGtIdx
      ? parseHtmlTagAt(withSafeLinks, i, lastGtIdx, failedAttrPosCache, unclosedBracePositions)
      : null;
    if (!parsed) {
      // 检查未闭合的高危前缀（例如 `<script>alert(1)` 缺少闭合标签或 `<input autofocus onfocus=alert(1)` 缺少 `>`）
      const unclosedMatch = /^<\/?([a-zA-Z][a-zA-Z0-9:-]*)(?=[\s/>]|$)/.exec(withSafeLinks.slice(i, i + 128));
      if (unclosedMatch) {
        const tagLower = unclosedMatch[1]!.toLowerCase();
        if (MARKDOWN_DROP_ELEMENT_TAGS.has(tagLower) || DANGEROUS_STRIP_TAG_ONLY.has(tagLower)) {
          // 仅转义未闭合起始尖括号，保留同一行与后续正文，避免 `<title` / `<select` 等普通文本截断文档
          out += '&lt;';
          i += 1;
          continue;
        }
      }
      out += withSafeLinks[i]!;
      i += 1;
      continue;
    }

    const tagLower = parsed.tagName.toLowerCase();

    if (MARKDOWN_DROP_ELEMENT_TAGS.has(tagLower)) {
      if (parsed.isClosing || parsed.selfClosing) {
        i = parsed.endIndex;
        continue;
      }
      const closeStart = findClosingTagStart(withSafeLinks, parsed.endIndex, tagLower);
      if (closeStart >= 0) {
        i = findClosingTagEnd(withSafeLinks, closeStart);
      } else {
        // 未闭合的高危标签：仅在真正危险的可执行容器（script/style/iframe/object/embed/applet）上丢弃当前行；
        // 对普通文档/模板里常见词（如 <title>、<select>、<template>、<set>）仅转义起始 `<`，绝不静默删空后半篇全文。
        const executableTags = new Set(['script', 'style', 'iframe', 'object', 'embed', 'applet']);
        if (executableTags.has(tagLower)) {
          const lineEnd = withSafeLinks.indexOf('\n', parsed.endIndex);
          i = lineEnd >= 0 ? lineEnd : len;
        } else {
          out += '&lt;';
          i += 1;
        }
      }
      continue;
    }

    if (DANGEROUS_STRIP_TAG_ONLY.has(tagLower)) {
      i = parsed.endIndex;
      continue;
    }

    if (parsed.isClosing) {
      out += withSafeLinks.slice(i, parsed.endIndex);
      i = parsed.endIndex;
      continue;
    }

    const { changed, kept, dropTag } = sanitizeTagAttributes(tagLower, parsed.attributes, mediaResolveOptions);
    if (dropTag) {
      i = parsed.endIndex;
      continue;
    }

    if (changed) {
      out += rebuildHtmlTag(parsed, kept);
    } else {
      out += withSafeLinks.slice(i, parsed.endIndex);
    }
    i = parsed.endIndex;
  }

  return out;
};

const sanitizeNonCodeMarkdownSegment = (
  segment: string,
  mediaResolveOptions?: LocalMediaResolveOptions,
): string => {
  let current = segment;
  for (let pass = 0; pass < 5; pass += 1) {
    const next = sanitizeNonCodeMarkdownOnce(current, mediaResolveOptions);
    if (next === current) {
      return next;
    }
    current = next;
  }
  return current;
};

/**
 * 在 CommonMark 围栏代码块与行内代码 span 之外执行线性 O(N) 文本转换。
 * 严格遵循 CommonMark §4.5（最多 3 个前导空格；反引号围栏 info 字符串不可含反引号）。
 */
export const transformMarkdownOutsideCode = (
  markdown: string,
  transformer: (nonCodeSegment: string) => string,
  options?: { skipHtmlTags?: boolean },
): string => {
  if (!markdown) return markdown;

  const lines = markdown.split(/(\r?\n)/);
  const resultParts: string[] = [];
  let plainBuffer = '';
  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLen = 0;

  const flushPlainBuffer = () => {
    if (!plainBuffer) return;
    if (!plainBuffer.includes('`')) {
      resultParts.push(transformer(plainBuffer));
      plainBuffer = '';
      return;
    }

    const runsByLength = new Map<number, number[]>();
    for (let i = 0; i < plainBuffer.length;) {
      if (plainBuffer[i] === '`') {
        let runLen = 1;
        while (i + runLen < plainBuffer.length && plainBuffer[i + runLen] === '`') {
          runLen += 1;
        }
        let list = runsByLength.get(runLen);
        if (!list) {
          list = [];
          runsByLength.set(runLen, list);
        }
        list.push(i);
        i += runLen;
      } else {
        i += 1;
      }
    }

    const ptrByLength = new Map<number, number>();
    const skipHtmlTags = options?.skipHtmlTags === true;
    const lastGtIdx = skipHtmlTags ? plainBuffer.lastIndexOf('>') : -1;
    const failedAttrPosCache = new Set<number>();
    const unclosedBracePositions = new Set<number>();
    let cursor = 0;
    let nonCode = '';
    while (cursor < plainBuffer.length) {
      const ch = plainBuffer[cursor]!;
      if (ch === '\\' && cursor + 1 < plainBuffer.length) {
        nonCode += plainBuffer.slice(cursor, cursor + 2);
        cursor += 2;
        continue;
      }
      if (skipHtmlTags && ch === '<' && cursor <= lastGtIdx) {
        const parsed = parseHtmlTagAt(
          plainBuffer,
          cursor,
          lastGtIdx,
          failedAttrPosCache,
          unclosedBracePositions,
        );
        if (parsed) {
          nonCode += plainBuffer.slice(cursor, parsed.endIndex);
          cursor = parsed.endIndex;
          continue;
        }
      }
      if (ch === '`') {
        let ticks = 1;
        while (cursor + ticks < plainBuffer.length && plainBuffer[cursor + ticks] === '`') {
          ticks += 1;
        }
        const positions = runsByLength.get(ticks);
        let closeIdx = -1;
        if (positions) {
          let ptr = ptrByLength.get(ticks) ?? 0;
          while (ptr < positions.length && positions[ptr]! <= cursor) {
            ptr += 1;
          }
          if (ptr < positions.length) {
            closeIdx = positions[ptr]!;
            ptr += 1;
          }
          ptrByLength.set(ticks, ptr);
        }
        if (closeIdx >= 0) {
          if (nonCode) {
            resultParts.push(transformer(nonCode));
            nonCode = '';
          }
          resultParts.push(plainBuffer.slice(cursor, closeIdx + ticks));
          cursor = closeIdx + ticks;
          continue;
        }
        nonCode += plainBuffer.slice(cursor, cursor + ticks);
        cursor += ticks;
        continue;
      }
      const nextTick = plainBuffer.indexOf('`', cursor + 1);
      const nextLt = skipHtmlTags && cursor <= lastGtIdx ? plainBuffer.indexOf('<', cursor + 1) : -1;
      const nextBs = plainBuffer.indexOf('\\', cursor + 1);
      let nextStop = plainBuffer.length;
      if (nextTick >= 0 && nextTick < nextStop) nextStop = nextTick;
      if (nextLt >= 0 && nextLt < nextStop) nextStop = nextLt;
      if (nextBs >= 0 && nextBs < nextStop) nextStop = nextBs;
      nonCode += plainBuffer.slice(cursor, nextStop);
      cursor = nextStop;
    }
    if (nonCode) {
      resultParts.push(transformer(nonCode));
    }
    plainBuffer = '';
  };

  for (let idx = 0; idx < lines.length; idx += 2) {
    const line = lines[idx] ?? '';
    const eol = lines[idx + 1] ?? '';

    if (!activeFenceChar) {
      const fenceMatch = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (fenceMatch) {
        const fenceToken = fenceMatch[1]!;
        const infoString = fenceMatch[2] ?? '';
        // CommonMark §4.5: backtick code fence info strings cannot contain backtick characters.
        if (fenceToken[0] === '`' && infoString.includes('`')) {
          plainBuffer += line + eol;
          continue;
        }
        flushPlainBuffer();
        activeFenceChar = fenceToken[0] as '`' | '~';
        activeFenceLen = fenceToken.length;
        resultParts.push(line + eol);
        continue;
      }
      plainBuffer += line + eol;
    } else {
      resultParts.push(line + eol);
      let startIdx = 0;
      while (startIdx < 3 && startIdx < line.length && line[startIdx] === ' ') {
        startIdx += 1;
      }
      let fenceCount = 0;
      while (startIdx + fenceCount < line.length && line[startIdx + fenceCount] === activeFenceChar) {
        fenceCount += 1;
      }
      let isClosingFence = fenceCount >= activeFenceLen;
      if (isClosingFence) {
        for (let k = startIdx + fenceCount; k < line.length; k += 1) {
          if (line[k] !== ' ' && line[k] !== '\t') {
            isClosingFence = false;
            break;
          }
        }
      }
      if (isClosingFence) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
    }
  }

  flushPlainBuffer();
  return resultParts.join('');
};

/**
 * 清洗 Markdown 原文中的高危原始 HTML 标签、内联事件（`on*`）、`autofocus` 与危险 URI，
 * 同时完整保留围栏代码块（``` / ~~~）、行内代码（`...`）、普通文本尖括号及安全元素。
 */
export const sanitizeMarkdownHtml = (
  markdown: string,
  mediaResolveOptions?: LocalMediaResolveOptions,
): string => (
  transformMarkdownOutsideCode(
    markdown,
    (nonCodeSegment) => sanitizeNonCodeMarkdownSegment(nonCodeSegment, mediaResolveOptions),
    { skipHtmlTags: true },
  )
);

const MDX_BROKEN_IMAGE_MARKER = 'imgLoadError';

const isMdxBrokenImageDataUri = (rawSrc: string): boolean => {
  const trimmed = rawSrc.trim();
  return trimmed.startsWith('data:image/svg+xml') && trimmed.includes(MDX_BROKEN_IMAGE_MARKER);
};

export interface SanitizeDomOptions {
  /** 是否处于 PDF/文档导出模式（影响 img loading 属性）。 */
  isExportMode?: boolean;
  /** 命中此选择器的容器及其内部编辑器 UI 节点保留标签结构（仍剥离 `on*` 属性）。 */
  preserveUiSelector?: string;
  /** 是否校验并规范化 img/a 等元素，默认为 true。 */
  normalizeMediaAndLinks?: boolean;
  /** 解析相对路径本地图片所需的笔记目录与根目录边界。 */
  mediaResolveOptions?: LocalMediaResolveOptions;
}

const ALL_DANGEROUS_DOM_TAGS = new Set<string>([
  ...DANGEROUS_DROP_ELEMENT_TAGS,
  ...DANGEROUS_STRIP_TAG_ONLY,
]);

const DEFAULT_PRESERVE_UI_SELECTOR = [
  '.mdxeditor-toolbar',
  '[data-tool-cell]',
  '.cm-editor',
  '.cm-search',
  '.cm-panels',
  '[class*="codeMirrorToolbar"]',
  '[class*="tableEditor"] tfoot',
  '[class*="editImageToolbar"]',
  '[class*="imagePlaceholder"]',
  'li.task-list-item > input[type="checkbox"][disabled]',
].join(', ');

const PRESERVED_UI_INTERACTIVE_TAGS = new Set<string>([
  'button',
  'select',
  'option',
  'optgroup',
]);

const SANITIZED_DOM_ATTR_NAMES = new Set<string>([
  'href',
  'xlink:href',
  'src',
  'srcset',
  'poster',
  'style',
]);

export const isSanitizableDomAttribute = (attrName: string | null): boolean => {
  if (!attrName) return false;
  const lower = attrName.toLowerCase();
  return (
    SANITIZED_DOM_ATTR_NAMES.has(lower)
    || lower.startsWith('on')
    || DANGEROUS_ATTR_NAMES.has(lower)
  );
};

const isCodeMirrorInternalLayoutNode = (element: HTMLElement): boolean => (
  Boolean(element.closest('.cm-editor'))
  && (
    element.classList.contains('cm-cursor')
    || element.classList.contains('cm-selectionBackground')
    || element.classList.contains('cm-gutterElement')
    || element.classList.contains('cm-scroller')
    || element.classList.contains('cm-content')
    || element.classList.contains('cm-tooltip')
  )
);

const hasDangerousInlineStyleValue = (rawStyle: string): boolean => {
  const cleaned = decodeHtmlEntities(rawStyle)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\\([0-9a-fA-F]{1,6}\s?|.)/g, '$1');
  return DANGEROUS_STYLE_VALUE_RE.test(cleaned);
};

const sanitizeDomElements = (
  root: HTMLElement,
  elements: HTMLElement[],
  options: SanitizeDomOptions = {},
): HTMLImageElement[] => {
  const {
    isExportMode = false,
    preserveUiSelector = DEFAULT_PRESERVE_UI_SELECTOR,
    normalizeMediaAndLinks = true,
    mediaResolveOptions,
  } = options;

  const validImages: HTMLImageElement[] = [];

  for (const element of elements) {
    if (!element.parentNode || !root.contains(element)) continue;

    const tagLower = element.tagName.toLowerCase();
    const isTaskCheckbox = (
      tagLower === 'input'
      && element.matches('li.task-list-item > input[type="checkbox"][disabled]')
    );
    const matchedUiContainer = preserveUiSelector ? element.closest(preserveUiSelector) : null;
    const isInsideContentEditable = Boolean(element.closest('.mdxeditor-root-contenteditable'));
    const isToolbarInsideEditable = Boolean(
      isInsideContentEditable
      && element.closest('.mdxeditor-toolbar'),
    );
    const isAllowedInteractiveUi = Boolean(
      matchedUiContainer
      && !isToolbarInsideEditable
      && (
        !isInsideContentEditable
        || Boolean(
          element.closest(
            '[data-tool-cell], [class*="editImageToolbar"], [class*="codeMirrorToolbar"], [class*="tableEditor"] tfoot, .cm-search, .cm-panels',
          ),
        )
      ),
    );

    // 无论是否为编辑器 UI 节点，一律剥离任何原生 HTML `on*` 事件属性与危险控制属性
    for (const attrName of Array.from(element.getAttributeNames())) {
      const lower = attrName.toLowerCase();
      if (lower.startsWith('on') || DANGEROUS_ATTR_NAMES.has(lower)) {
        element.removeAttribute(attrName);
      }
    }

    if (ALL_DANGEROUS_DOM_TAGS.has(tagLower)) {
      if (isTaskCheckbox) {
        // 合法任务列表复选框继续走下方属性/样式清洗，不被移除
      } else if (isAllowedInteractiveUi && PRESERVED_UI_INTERACTIVE_TAGS.has(tagLower)) {
        // 合法编辑器交互控件保留标签，仍继续走下方属性/链接/样式清洗
      } else {
        element.remove();
        continue;
      }
    }

    if (!normalizeMediaAndLinks) {
      continue;
    }

    if (element.hasAttribute('href')) {
      const href = element.getAttribute('href') || '';
      if (!isSafeSanitizedHref(href)) {
        element.removeAttribute('href');
        element.removeAttribute('target');
        element.removeAttribute('rel');
      } else if (tagLower === 'a') {
        try {
          const parsed = new URL(href.trim());
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            element.setAttribute('target', '_blank');
            element.setAttribute('rel', 'noopener noreferrer');
          }
        } catch {
          // # 锚点无需 target
        }
      }
    }

    if (element.hasAttribute('xlink:href')) {
      const xlinkHref = element.getAttribute('xlink:href') || '';
      if (!isSafeSanitizedHref(xlinkHref)) {
        element.removeAttribute('xlink:href');
      }
    }

    if (tagLower === 'img') {
      const img = element as HTMLImageElement;
      if (img.hasAttribute('src')) {
        const rawSrc = img.getAttribute('src') || '';
        if (isMdxBrokenImageDataUri(rawSrc)) {
          img.removeAttribute('src');
          img.setAttribute('data-lm-image-broken', 'true');
          continue;
        }
        const resolvedSrc = resolveLocalMediaDisplayUrl(rawSrc, mediaResolveOptions);
        if (!isSafeImageSrc(resolvedSrc)) {
          img.removeAttribute('src');
          img.removeAttribute('srcset');
          continue;
        }
        if (resolvedSrc !== rawSrc) {
          img.setAttribute('src', resolvedSrc);
        }
        img.setAttribute('loading', isExportMode ? 'eager' : 'lazy');
        img.setAttribute('referrerpolicy', 'no-referrer');
        validImages.push(img);
      }
      if (img.hasAttribute('srcset') && !isSafeSrcsetValue(img.getAttribute('srcset') || '', mediaResolveOptions)) {
        img.removeAttribute('srcset');
      }
      continue;
    }

    if (element.hasAttribute('src')) {
      const src = element.getAttribute('src') || '';
      if (!isSafeSanitizedMediaSrc(src, mediaResolveOptions)) {
        element.removeAttribute('src');
      }
    }

    if (element.hasAttribute('poster')) {
      const poster = element.getAttribute('poster') || '';
      if (!isSafeSanitizedMediaSrc(poster, mediaResolveOptions)) {
        element.removeAttribute('poster');
      }
    }

    if (element.hasAttribute('srcset')) {
      const srcset = element.getAttribute('srcset') || '';
      if (!isSafeSrcsetValue(srcset, mediaResolveOptions)) {
        element.removeAttribute('srcset');
      }
    }

    if (element.hasAttribute('style')) {
      const rawStyle = element.getAttribute('style') || '';
      if (isCodeMirrorInternalLayoutNode(element)) {
        if (hasDangerousInlineStyleValue(rawStyle)) {
          element.removeAttribute('style');
        }
      } else {
        const safeStyle = sanitizeInlineStyle(rawStyle);
        if (!safeStyle) {
          element.removeAttribute('style');
        } else if (safeStyle !== rawStyle) {
          element.setAttribute('style', safeStyle);
        }
      }
    }
  }

  return validImages;
};

/**
 * 对已挂载的 DOM 容器执行严格白名单清洗：
 * - 移除危险元素（script/iframe/object/embed/applet/base/meta/link/style/form/input/textarea/select/button/foreignObject 等）
 * - 移除全部 `on*` 内联事件属性、`autofocus`、`formaction`、`action`、`srcdoc`、`ping`、`background`
 * - 校验 `href`/`xlink:href`/`src`/`poster`/`srcset` 与内联 `style`
 * - 返回当前容器内仍保留的有效 `<img>` 元素列表供导出等待器使用
 */
export const sanitizeHtmlDomTree = (
  root: HTMLElement,
  options: SanitizeDomOptions = {},
): HTMLImageElement[] => {
  const elements = Array.from(root.querySelectorAll<HTMLElement>('*'));
  return sanitizeDomElements(root, elements, options);
};

export const sanitizeHtmlDomSubtrees = (
  root: HTMLElement,
  subtreeTargets: HTMLElement[],
  attrOnlyTargets: HTMLElement[],
  options: SanitizeDomOptions = {},
): HTMLImageElement[] => {
  const elementSet = new Set<HTMLElement>();
  for (const target of subtreeTargets) {
    if (!root.contains(target)) continue;
    elementSet.add(target);
    for (const child of Array.from(target.querySelectorAll<HTMLElement>('*'))) {
      elementSet.add(child);
    }
  }
  for (const target of attrOnlyTargets) {
    if (root.contains(target)) {
      elementSet.add(target);
    }
  }
  if (elementSet.size === 0) {
    return [];
  }
  return sanitizeDomElements(root, Array.from(elementSet), options);
};

interface MdxJsxAttributeLike {
  type?: string;
  name?: string;
  value?: unknown;
}

interface MdxNodeLike {
  type?: string;
  name?: string;
  value?: string;
  attributes?: MdxJsxAttributeLike[];
}

interface MdxPluginContextLike {
  realmPlugin?: (spec: { init: (realm: unknown) => void }) => () => unknown;
  addImportVisitor$?: unknown;
  addComposerChild$?: unknown;
  activeEditor$?: unknown;
  rootEditor$?: unknown;
  GenericHTMLNode?: unknown;
  ImageNode?: unknown;
}

interface RealmLike {
  pub: (cell: unknown, value: unknown) => void;
  getValue: (cell: unknown) => unknown;
  sub: (cell: unknown, cb: (value: unknown) => void) => void;
}

interface GenericHtmlNodeLike {
  getTag?: () => string;
  getAttributes?: () => MdxJsxAttributeLike[];
  updateAttributes?: (attrs: MdxJsxAttributeLike[]) => void;
  remove?: () => void;
}

interface ImageNodeLike {
  getSrc?: () => string;
  getRest?: () => MdxJsxAttributeLike[];
  remove?: () => void;
}

interface LexicalEditorLike {
  registerNodeTransform?: (
    klass: unknown,
    transform: (node: GenericHtmlNodeLike) => void,
  ) => () => void;
}

const sanitizeMdxAttributes = (
  tagLower: string,
  attrs: MdxJsxAttributeLike[] | undefined,
  mediaResolveOptions?: LocalMediaResolveOptions,
): { kept: MdxJsxAttributeLike[]; dropNode: boolean } => {
  if (!Array.isArray(attrs)) {
    return { kept: [], dropNode: false };
  }

  const kept: MdxJsxAttributeLike[] = [];
  let imgHadSrc = false;
  let imgKeptSafeSrc = false;

  for (const attr of attrs) {
    if (!attr || attr.type !== 'mdxJsxAttribute' || typeof attr.name !== 'string') {
      continue;
    }
    const attrLower = attr.name.toLowerCase();
    if (isDangerousAttrName(attrLower) || attrLower === 'data-tool-cell') {
      continue;
    }

    const strVal = typeof attr.value === 'string' ? attr.value : null;

    if (attr.value !== null && strVal === null) {
      // 阻止 JSX 表达式属性执行代码
      continue;
    }

    if (attrLower === 'class' && strVal !== null) {
      const { cleaned, changed: classChanged } = stripReservedUiClasses(strVal);
      if (classChanged) {
        if (cleaned) {
          kept.push({ ...attr, value: cleaned });
        }
      } else {
        kept.push(attr);
      }
      continue;
    }

    if (attrLower === 'href' || attrLower === 'xlink:href') {
      if (strVal !== null && isSafeSanitizedHref(strVal)) {
        kept.push(attr);
      }
      continue;
    }

    if (attrLower === 'src' || attrLower === 'poster') {
      if (tagLower === 'img' && attrLower === 'src') {
        imgHadSrc = true;
        if (strVal !== null && isSafeSanitizedMediaSrc(strVal, mediaResolveOptions)) {
          imgKeptSafeSrc = true;
          kept.push(attr);
        }
        continue;
      }
      if (strVal !== null && isSafeSanitizedMediaSrc(strVal, mediaResolveOptions)) {
        kept.push(attr);
      }
      continue;
    }

    if (attrLower === 'srcset') {
      if (strVal !== null && isSafeSrcsetValue(strVal, mediaResolveOptions)) {
        kept.push(attr);
      }
      continue;
    }

    if (attrLower === 'style' && strVal !== null) {
      const safeStyle = sanitizeInlineStyle(strVal);
      if (safeStyle) {
        kept.push({ ...attr, value: safeStyle });
      }
      continue;
    }

    kept.push(attr);
  }

  if (tagLower === 'img' && imgHadSrc && !imgKeptSafeSrc) {
    return { kept: [], dropNode: true };
  }

  return { kept, dropNode: false };
};

const readOptionalModuleExport = <T = unknown>(mod: unknown, key: string): T | undefined => {
  if (!mod || typeof mod !== 'object') return undefined;
  try {
    return (mod as Record<string, unknown>)[key] as T | undefined;
  } catch {
    return undefined;
  }
};

/**
 * 为 `@mdxeditor/editor` 创建运行时 AST + Lexical 节点净化插件（兼容单测 mock 环境）。
 * 在 MDAST 导入与 Lexical 节点变换两个阶段拦截高危 HTML 标签与 `on*` / 危险 URI 属性，
 * 防止 `GenericHTMLNode.createDOM()` 或 `MdastHtmlImageVisitor` 在挂载前创建危险节点。
 */
export type MediaResolveOptionsInput =
  | LocalMediaResolveOptions
  | (() => LocalMediaResolveOptions | undefined);

export const createSafeMdxHtmlPlugin = (
  mdxModule: unknown,
  mediaResolveOptions?: MediaResolveOptionsInput,
): unknown | null => {
  const getResolveOptions = () => (
    typeof mediaResolveOptions === 'function' ? mediaResolveOptions() : mediaResolveOptions
  );
  const realmPluginFn = readOptionalModuleExport<MdxPluginContextLike['realmPlugin']>(mdxModule, 'realmPlugin');
  const addImportVisitorCell = readOptionalModuleExport(mdxModule, 'addImportVisitor$');
  const rootEditorCell = readOptionalModuleExport(mdxModule, 'rootEditor$');
  const GenericHTMLNodeClass = readOptionalModuleExport(mdxModule, 'GenericHTMLNode');
  const ImageNodeClass = readOptionalModuleExport(mdxModule, 'ImageNode');

  if (typeof realmPluginFn !== 'function' || !addImportVisitorCell) {
    return null;
  }

  const pluginFactory = realmPluginFn({
    init(rawRealm) {
      const realm = rawRealm as RealmLike;
      const safeHtmlImportVisitor = {
        priority: 100,
        testNode(node: MdxNodeLike) {
          if (!node) return false;
          if (node.type === 'mdxJsxTextElement' || node.type === 'mdxJsxFlowElement') {
            return true;
          }
          return node.type === 'html';
        },
        visitNode({
          mdastNode,
          actions,
        }: {
          mdastNode: MdxNodeLike;
          actions: { nextVisitor: () => void };
        }) {
          const resolveOptions = getResolveOptions();
          if (mdastNode.type === 'html') {
            const rawHtml = String(mdastNode.value ?? '').trim();
            if (!rawHtml) return;
            const sanitized = sanitizeMarkdownHtml(rawHtml, resolveOptions).trim();
            if (!sanitized) {
              return;
            }
            mdastNode.value = sanitized;
            actions.nextVisitor();
            return;
          }

          const tagLower = String(mdastNode.name ?? '').toLowerCase();
          if (ALL_DANGEROUS_DOM_TAGS.has(tagLower)) {
            return;
          }

          const { kept, dropNode } = sanitizeMdxAttributes(tagLower, mdastNode.attributes, resolveOptions);
          if (dropNode) {
            return;
          }
          mdastNode.attributes = kept;
          actions.nextVisitor();
        },
      };

      realm.pub(addImportVisitorCell, safeHtmlImportVisitor);

      if (rootEditorCell && (GenericHTMLNodeClass || ImageNodeClass)) {
        const attachTransform = (rawEditor: unknown) => {
          const editor = rawEditor as LexicalEditorLike | null | undefined;
          if (!editor || typeof editor.registerNodeTransform !== 'function') return;

          if (GenericHTMLNodeClass) {
            editor.registerNodeTransform(GenericHTMLNodeClass, (node) => {
              const resolveOptions = getResolveOptions();
              const tagLower = String(node.getTag?.() ?? '').toLowerCase();
              if (ALL_DANGEROUS_DOM_TAGS.has(tagLower)) {
                node.remove?.();
                return;
              }
              const currentAttrs = node.getAttributes?.() ?? [];
              const { kept, dropNode } = sanitizeMdxAttributes(tagLower, currentAttrs, resolveOptions);
              if (dropNode) {
                node.remove?.();
                return;
              }
              if (kept.length !== currentAttrs.length) {
                node.updateAttributes?.(kept);
              } else {
                for (let idx = 0; idx < kept.length; idx += 1) {
                  if (kept[idx]?.value !== currentAttrs[idx]?.value) {
                    node.updateAttributes?.(kept);
                    break;
                  }
                }
              }
            });
          }

          if (ImageNodeClass) {
            editor.registerNodeTransform(ImageNodeClass, (rawImgNode) => {
              const imgNode = rawImgNode as unknown as ImageNodeLike;
              const src = String(imgNode.getSrc?.() ?? '');
              if (src && isExplicitlyDangerousProtocol(src)) {
                imgNode.remove?.();
                return;
              }
              const restAttrs = imgNode.getRest?.();
              if (Array.isArray(restAttrs) && restAttrs.some((attr) => (
                typeof attr?.name === 'string' && isDangerousAttrName(attr.name)
              ))) {
                imgNode.remove?.();
              }
            });
          }
        };

        const existingEditor = realm.getValue(rootEditorCell);
        if (existingEditor) {
          attachTransform(existingEditor);
        }
        realm.sub(rootEditorCell, attachTransform);
      }
    },
  });

  return pluginFactory();
};

const SAFE_BLOCK_INLINE_TYPOGRAPHY_STYLE_PROPERTIES = new Set<string>([
  'font-weight',
  'font-style',
  'text-decoration',
  'text-decoration-line',
  'vertical-align',
]);

const ALLOWED_BLOCK_INLINE_TAGS = new Set<string>([
  'strong',
  'b',
  'em',
  'i',
  'del',
  's',
  'strike',
  'code',
  'a',
  'br',
  'span',
]);

const BLOCK_INLINE_DROP_CONTAINER_TAGS = new Set<string>([
  ...DANGEROUS_DROP_ELEMENT_TAGS,
  'svg',
  'math',
  'noembed',
  'noframes',
  'xmp',
  'plaintext',
]);

/**
 * 清洗 BlockEditor 行内 HTML（基于惰性 DOMParser，不触发脚本或图片加载事件）：
 * - 仅保留安全行内标签（strong/b/em/i/del/s/strike/code/a/br/span）
 * - 仅允许 `span` 携带安全排版内联样式，`a` 仅保留安全 href（http/https/mailto/#）
 * - 整块移除高危容器标签，其余非白名单标签剥离标签保留安全文本与子节点
 */
export const sanitizeBlockInlineHtml = (rawHtml: string): string => {
  const input = String(rawHtml ?? '');
  if (!input) return '';

  if (typeof DOMParser === 'undefined') {
    return sanitizeMarkdownHtml(input).replace(/<[^>]+>/g, '');
  }

  const doc = new DOMParser().parseFromString(input, 'text/html');
  const body = doc.body;
  if (!body) return '';

  const outContainer = doc.createElement('div');

  const appendSanitizedNodes = (sourceParent: Node, targetParent: Node): void => {
    for (const child of Array.from(sourceParent.childNodes)) {
      if (child.nodeType === 3) {
        targetParent.appendChild(doc.createTextNode(child.nodeValue ?? ''));
        continue;
      }

      if (child.nodeType !== 1) {
        continue;
      }

      const el = child as Element;
      const tagLower = el.tagName.toLowerCase();

      if (BLOCK_INLINE_DROP_CONTAINER_TAGS.has(tagLower)) {
        continue;
      }

      if (!ALLOWED_BLOCK_INLINE_TAGS.has(tagLower)) {
        appendSanitizedNodes(el, targetParent);
        continue;
      }

      if (tagLower === 'br') {
        targetParent.appendChild(doc.createElement('br'));
        continue;
      }

      if (tagLower === 'span') {
        const safeStyle = sanitizeInlineStyle(
          el.getAttribute('style'),
          SAFE_BLOCK_INLINE_TYPOGRAPHY_STYLE_PROPERTIES,
        );
        if (!safeStyle) {
          appendSanitizedNodes(el, targetParent);
          continue;
        }
        const safeSpan = doc.createElement('span');
        safeSpan.setAttribute('style', safeStyle);
        appendSanitizedNodes(el, safeSpan);
        targetParent.appendChild(safeSpan);
        continue;
      }

      if (tagLower === 'a') {
        const normalizedHref = normalizeUrlForSafetyCheck(String(el.getAttribute('href') ?? ''));
        if (!normalizedHref || !isSafeSanitizedHref(normalizedHref)) {
          appendSanitizedNodes(el, targetParent);
          continue;
        }
        const safeAnchor = doc.createElement('a');
        safeAnchor.setAttribute('href', normalizedHref);
        try {
          const parsed = new URL(normalizedHref);
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            safeAnchor.setAttribute('target', '_blank');
            safeAnchor.setAttribute('rel', 'noopener noreferrer');
          }
        } catch {
          // # 锚点或 mailto: 无需 target
        }
        appendSanitizedNodes(el, safeAnchor);
        targetParent.appendChild(safeAnchor);
        continue;
      }

      const safeInline = doc.createElement(tagLower);
      appendSanitizedNodes(el, safeInline);
      targetParent.appendChild(safeInline);
    }
  };

  appendSanitizedNodes(body, outContainer);
  return outContainer.innerHTML;
};

/**
 * 基于惰性 DOMParser 计算行内 HTML 清洗后的纯文本长度（不触发任何 DOM 资源加载或事件）。
 */
export const getPlainTextLengthFromHtml = (rawHtml: string): number => {
  const input = String(rawHtml ?? '');
  if (!input) return 0;

  const sanitized = sanitizeBlockInlineHtml(input);
  if (!sanitized) return 0;

  if (typeof DOMParser !== 'undefined') {
    const doc = new DOMParser().parseFromString(sanitized, 'text/html');
    return doc.body?.textContent?.length ?? 0;
  }

  return decodeHtmlEntities(sanitized.replace(/<[^>]+>/g, '')).length;
};

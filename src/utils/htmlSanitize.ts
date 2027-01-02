import {
  isSafeExternalLinkUrl,
  isSafeImageSrc,
  localMediaSourceToFilePath,
  resolveLocalMediaDisplayUrl,
  type LocalMediaResolveOptions,
} from './urlUtils';

const isWhitespaceCode = (code: number): boolean => (
  code === 32 || (code >= 9 && code <= 13) || code === 160
);

const isAsciiAlphaCode = (code: number): boolean => (
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122)
);

const isTagNameCharCode = (code: number): boolean => (
  isAsciiAlphaCode(code)
  || (code >= 48 && code <= 57)
  || code === 45 // '-'
  || code === 58 // ':'
);

const isAttrNameCharCode = (code: number): boolean => (
  isTagNameCharCode(code)
  || code === 95 // '_'
  || code === 46 // '.'
);

const stripAsciiControlChars = (value: string, stripWhitespace = false): string => {
  let firstBad = -1;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      code <= 31
      || code === 127
      || (stripWhitespace && (isWhitespaceCode(code) || (code > 127 && /\s/.test(value[i]!))))
    ) {
      firstBad = i;
      break;
    }
  }
  if (firstBad < 0) return value;

  let out = value.slice(0, firstBad);
  for (let i = firstBad; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 31 || code === 127) {
      continue;
    }
    if (stripWhitespace && (isWhitespaceCode(code) || (code > 127 && /\s/.test(value[i]!)))) {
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
  'desc',
  'title',
  'head',
  'textarea',
  'select',
  'option',
  'optgroup',
  'datalist',
  'animate',
  'animatecolor',
  'set',
  'animatetransform',
  'animatemotion',
  'discard',
  'feimage',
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

const DANGEROUS_STYLE_VALUE_RE = /url\s*\(|image-set\s*\(|-webkit-image-set\s*\(|expression\s*\(|@import|behavior\s*:|-moz-binding|javascript\s*:|vbscript\s*:|data\s*:/i;
const SAFE_HREF_SCHEME_PREFIX_RE = /^(?:https?|mailto):/i;
const SAFE_SVG_LOCAL_FRAGMENT_RE = /^#[a-zA-Z0-9_.:-]+$/;
const MARKDOWN_BACKSLASH_PUNCT_RE = /\\([!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~])/g;
const EXECUTABLE_UNCLOSED_DROP_TAGS = new Set<string>([
  'script',
  'style',
  'iframe',
  'object',
  'embed',
  'applet',
]);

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
        if (code === 0) return '\0';
        return Number.isFinite(code) && code > 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : full;
      }
      if (dec) {
        const code = Number.parseInt(dec, 10);
        if (code === 0) return '\0';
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

const unescapeMarkdownBackslashPunctuation = (rawValue: string): string => (
  rawValue.includes('\\') ? rawValue.replace(MARKDOWN_BACKSLASH_PUNCT_RE, '$1') : rawValue
);

const isSafeSvgLocalFragmentHref = (rawHref?: string | null): boolean => {
  const normalized = normalizeUrlForSafetyCheck(String(rawHref ?? ''));
  return SAFE_SVG_LOCAL_FRAGMENT_RE.test(normalized);
};

export const isSafeSanitizedHref = (rawHref?: string | null): boolean => {
  const normalized = normalizeUrlForSafetyCheck(String(rawHref ?? ''));
  if (!normalized) return false;
  if (normalized.charCodeAt(0) === 35) return true;
  const collapsed = stripAsciiControlChars(normalized, true);
  if (UNSAFE_PROTOCOL_SNIFF_RE.test(collapsed)) {
    return false;
  }
  // 仅 http:/https:/mailto: 可通过 isSafeExternalLinkUrl，先做前缀快筛避免对无效字符串批量抛 new URL() 异常。
  if (!SAFE_HREF_SCHEME_PREFIX_RE.test(normalized)) {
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
  if (/^(?:lifemanager-file|file):/i.test(collapsed) && !localMediaSourceToFilePath(normalized, mediaResolveOptions)) {
    return false;
  }
  const resolved = resolveLocalMediaDisplayUrl(normalized, mediaResolveOptions);
  return isSafeImageSrc(resolved);
};

const decodeCssEscapes = (value: string): string => {
  if (!value.includes('\\')) return value;
  return value.replace(
    /\\(?:([0-9a-fA-F]{1,6})[ \t\r\n\f]?|([^\r\n\f]))/g,
    (full, hex: string | undefined, escaped: string | undefined) => {
      if (hex) {
        const code = Number.parseInt(hex, 16);
        if (Number.isFinite(code) && code > 0 && code <= 0x10ffff) {
          return String.fromCodePoint(code);
        }
        return '';
      }
      return escaped ?? full;
    },
  );
};

const normalizeCssForSafetyCheck = (rawStyle: string): string => {
  let current = stripAsciiControlChars(decodeHtmlEntities(rawStyle));
  for (let pass = 0; pass < 3; pass += 1) {
    const next = stripAsciiControlChars(
      decodeCssEscapes(current.replace(/\/\*[\s\S]*?\*\//g, '')),
    );
    if (next === current) {
      return next;
    }
    current = next;
  }
  return current;
};

export const sanitizeInlineStyle = (
  rawStyle?: string | null,
  allowedProperties: Set<string> = SAFE_INLINE_STYLE_PROPERTIES,
): string | null => {
  const raw = String(rawStyle ?? '').trim();
  if (!raw) return null;

  const cleaned = normalizeCssForSafetyCheck(raw);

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
    if (val.includes('\\') || val.includes('/*') || DANGEROUS_STYLE_VALUE_RE.test(val)) continue;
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
  quote: '"' | "'" | '{' | '';
  raw: string;
}

interface ParsedHtmlTag {
  tagName: string;
  isClosing: boolean;
  selfClosing: boolean;
  attributes: ParsedTagAttribute[];
  endIndex: number;
}

const parseHtmlTagAt = (
  input: string,
  startIndex: number,
  lastGtIdx = input.length - 1,
  failedAttrPosCache?: Set<number>,
  unclosedBracePositions?: Set<number>,
): ParsedHtmlTag | null => {
  const len = input.length;
  if (input.charCodeAt(startIndex) !== 60 /* '<' */) return null;

  let pos = startIndex + 1;
  let isClosing = false;
  if (pos < len && input.charCodeAt(pos) === 47 /* '/' */) {
    isClosing = true;
    pos += 1;
  }

  if (pos >= len || !isAsciiAlphaCode(input.charCodeAt(pos))) {
    return null;
  }

  const nameStart = pos;
  while (pos < len && isTagNameCharCode(input.charCodeAt(pos))) {
    pos += 1;
  }
  const tagName = input.slice(nameStart, pos);

  if (pos >= len || pos > lastGtIdx) {
    return null;
  }
  const afterNameCode = input.charCodeAt(pos);
  if (
    afterNameCode !== 62 /* '>' */
    && afterNameCode !== 47 /* '/' */
    && !isWhitespaceCode(afterNameCode)
    && !(afterNameCode > 127 && /\s/.test(input[pos]!))
  ) {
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

  while (pos < len) {
    if (pos > lastGtIdx || failedAttrPosCache?.has(pos)) {
      return fail();
    }
    visitedAttrPositions.push(pos);

    while (pos < len) {
      const code = input.charCodeAt(pos);
      if (code === 47 /* '/' */) {
        if (pos + 1 < len && input.charCodeAt(pos + 1) === 62 /* '>' */) {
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
        continue;
      }
      if (isWhitespaceCode(code) || (code > 127 && /\s/.test(input[pos]!))) {
        pos += 1;
        continue;
      }
      break;
    }

    if (pos >= len || pos > lastGtIdx || failedAttrPosCache?.has(pos)) {
      return fail();
    }
    visitedAttrPositions.push(pos);

    if (input.charCodeAt(pos) === 62 /* '>' */) {
      return {
        tagName,
        isClosing,
        selfClosing,
        attributes,
        endIndex: pos + 1,
      };
    }

    const attrStart = pos;
    if (!isAttrNameCharCode(input.charCodeAt(pos))) {
      // 跳过异常符号避免死循环
      pos += 1;
      continue;
    }

    while (pos < len && isAttrNameCharCode(input.charCodeAt(pos))) {
      pos += 1;
    }
    const attrName = input.slice(attrStart, pos);

    while (pos < len) {
      const code = input.charCodeAt(pos);
      if (isWhitespaceCode(code) || (code > 127 && /\s/.test(input[pos]!))) {
        pos += 1;
      } else {
        break;
      }
    }

    if (pos >= len || pos > lastGtIdx) {
      return fail();
    }

    if (input.charCodeAt(pos) !== 61 /* '=' */) {
      attributes.push({
        name: attrName,
        value: null,
        quote: '',
        raw: attrName,
      });
      continue;
    }

    pos += 1; // skip '='
    while (pos < len) {
      const code = input.charCodeAt(pos);
      if (isWhitespaceCode(code) || (code > 127 && /\s/.test(input[pos]!))) {
        pos += 1;
      } else {
        break;
      }
    }

    if (pos >= len || pos > lastGtIdx) {
      return fail();
    }

    const opener = input[pos]!;
    if (opener === '"' || opener === "'") {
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
      let inStr = 0;
      while (pos < len && pos < lastGtIdx && depth > 0) {
        const code = input.charCodeAt(pos);
        if (inStr !== 0) {
          if (code === 92 /* '\\' */ && pos + 1 < len) {
            pos += 2;
            continue;
          }
          if (code === inStr) {
            inStr = 0;
          }
        } else if (code === 34 /* '"' */ || code === 39 /* "'" */ || code === 96 /* '`' */) {
          inStr = code;
        } else if (code === 123 /* '{' */) {
          depth += 1;
          braceStack.push(pos);
        } else if (code === 125 /* '}' */) {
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
    while (pos < len) {
      const code = input.charCodeAt(pos);
      if (code === 62 /* '>' */ || isWhitespaceCode(code) || (code > 127 && /\s/.test(input[pos]!))) {
        break;
      }
      if (code === 47 /* '/' */ && pos + 1 < len && input.charCodeAt(pos + 1) === 62 /* '>' */) {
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
  let i = fromIndex;
  while (i < len) {
    const lt = input.indexOf('</', i);
    if (lt < 0) return -1;
    let pos = lt + 2;
    while (pos < len && isWhitespaceCode(input.charCodeAt(pos))) {
      pos += 1;
    }
    const nameStart = pos;
    while (pos < len && isTagNameCharCode(input.charCodeAt(pos))) {
      pos += 1;
    }
    if (pos > nameStart && input.slice(nameStart, pos).toLowerCase() === tagNameLower) {
      while (pos < len && isWhitespaceCode(input.charCodeAt(pos))) {
        pos += 1;
      }
      if (pos < len && input.charCodeAt(pos) === 62 /* '>' */) {
        return lt;
      }
    }
    i = lt + 2;
  }
  return -1;
};

const findClosingTagEnd = (input: string, closingTagStart: number): number => {
  const gt = input.indexOf('>', closingTagStart + 2);
  return gt >= 0 ? gt + 1 : input.length;
};

const RESERVED_UI_CLASS_TOKENS = new Set<string>([
  'cm-editor',
  'cm-search',
  'cm-panels',
  'mdxeditor-toolbar',
]);

const isReservedUiClassToken = (token: string): boolean => (
  RESERVED_UI_CLASS_TOKENS.has(token)
  || token.includes('imagePlaceholder')
  || token.includes('editImageToolbar')
  || token.includes('codeMirrorToolbar')
  || token.includes('tableEditor')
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
      const safeHref = tagNameLower === 'use'
        ? isSafeSvgLocalFragmentHref(attrVal)
        : tagNameLower === 'image'
          ? isSafeSanitizedMediaSrc(attrVal, mediaResolveOptions)
          : isSafeSanitizedHref(attrVal);
      if (!safeHref) {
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

const collectParagraphBreakOffsets = (text: string): number[] => {
  const breaks: number[] = [];
  const len = text.length;
  let searchFrom = 0;
  while (searchFrom < len) {
    const nl = text.indexOf('\n', searchFrom);
    if (nl < 0) break;
    let p = nl + 1;
    while (p < len) {
      const code = text.charCodeAt(p);
      if (code === 32 /* ' ' */ || code === 9 /* '\t' */ || code === 62 /* '>' */) {
        p += 1;
      } else {
        break;
      }
    }
    if (
      p < len
      && (
        text.charCodeAt(p) === 10 /* '\n' */
        || (text.charCodeAt(p) === 13 /* '\r' */ && p + 1 < len && text.charCodeAt(p + 1) === 10)
      )
    ) {
      breaks.push(nl > 0 && text.charCodeAt(nl - 1) === 13 ? nl - 1 : nl);
      searchFrom = p;
    } else {
      searchFrom = p > nl ? p : nl + 1;
    }
  }
  return breaks;
};

const computeInlineCodeSpanEnds = (
  text: string,
  skipHtmlTags: boolean,
): Map<number, number> | null => {
  if (!text.includes('`')) {
    return null;
  }

  const bufLen = text.length;
  const runsByLength = new Map<number, number[]>();
  for (let i = 0; i < bufLen;) {
    if (text.charCodeAt(i) === 96 /* '`' */) {
      let runLen = 1;
      while (i + runLen < bufLen && text.charCodeAt(i + runLen) === 96) {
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
  const paragraphBreaks = collectParagraphBreakOffsets(text);
  let paragraphBreakPtr = 0;
  const lastGtIdx = skipHtmlTags ? text.lastIndexOf('>') : -1;
  const lastCommentCloseIdx = skipHtmlTags ? text.lastIndexOf('-->') : -1;
  const failedAttrPosCache = new Set<number>();
  const unclosedBracePositions = new Set<number>();
  let nextTickCache = text.indexOf('`');
  let nextLtCache = skipHtmlTags ? text.indexOf('<') : -1;
  let nextBsCache = text.indexOf('\\');
  let spans: Map<number, number> | null = null;
  let cursor = 0;

  while (cursor < bufLen) {
    const chCode = text.charCodeAt(cursor);
    if (chCode === 92 /* '\\' */ && cursor + 1 < bufLen) {
      cursor += 2;
      continue;
    }
    if (skipHtmlTags && chCode === 60 /* '<' */) {
      if (text.startsWith('<!--', cursor)) {
        if (cursor + 2 <= lastCommentCloseIdx) {
          const commentClose = text.indexOf('-->', cursor + 2);
          if (commentClose >= 0) {
            cursor = commentClose + 3;
            continue;
          }
        }
        // Unclosed HTML comment extends to end of document: no inline code spans inside.
        cursor = bufLen;
        break;
      }
      if (cursor <= lastGtIdx) {
        const parsed = parseHtmlTagAt(
          text,
          cursor,
          lastGtIdx,
          failedAttrPosCache,
          unclosedBracePositions,
        );
        if (parsed) {
          cursor = parsed.endIndex;
          continue;
        }
      }
    }
    if (chCode === 96 /* '`' */) {
      let ticks = 1;
      while (cursor + ticks < bufLen && text.charCodeAt(cursor + ticks) === 96) {
        ticks += 1;
      }
      while (
        paragraphBreakPtr < paragraphBreaks.length
        && paragraphBreaks[paragraphBreakPtr]! <= cursor
      ) {
        paragraphBreakPtr += 1;
      }
      const paragraphEnd = paragraphBreakPtr < paragraphBreaks.length
        ? paragraphBreaks[paragraphBreakPtr]!
        : bufLen;
      const positions = runsByLength.get(ticks);
      let closeIdx = -1;
      if (positions) {
        let ptr = ptrByLength.get(ticks) ?? 0;
        while (ptr < positions.length && positions[ptr]! <= cursor) {
          ptr += 1;
        }
        if (ptr < positions.length && positions[ptr]! < paragraphEnd) {
          closeIdx = positions[ptr]!;
          ptr += 1;
        }
        ptrByLength.set(ticks, ptr);
      }
      if (closeIdx >= 0) {
        if (!spans) spans = new Map<number, number>();
        spans.set(cursor, closeIdx + ticks);
        cursor = closeIdx + ticks;
        continue;
      }
      cursor += ticks;
      continue;
    }
    const searchFrom = cursor + 1;
    if (nextTickCache >= 0 && nextTickCache < searchFrom) {
      nextTickCache = text.indexOf('`', searchFrom);
    }
    if (nextLtCache >= 0 && nextLtCache < searchFrom) {
      nextLtCache = skipHtmlTags ? text.indexOf('<', searchFrom) : -1;
    }
    if (nextBsCache >= 0 && nextBsCache < searchFrom) {
      nextBsCache = text.indexOf('\\', searchFrom);
    }
    let nextStop = bufLen;
    if (nextTickCache >= 0 && nextTickCache < nextStop) nextStop = nextTickCache;
    if (nextLtCache >= 0 && nextLtCache < nextStop) nextStop = nextLtCache;
    if (nextBsCache >= 0 && nextBsCache < nextStop) nextStop = nextBsCache;
    cursor = nextStop;
  }

  return spans;
};

const transformOutsideInlineCodeSpans = (
  text: string,
  transformer: (nonCodeSegment: string) => string,
  skipHtmlTags: boolean,
  precomputedSpans?: Map<number, number> | null,
): string => {
  if (!text) return text;
  const spans = precomputedSpans !== undefined
    ? precomputedSpans
    : computeInlineCodeSpanEnds(text, skipHtmlTags);
  if (!spans || spans.size === 0) {
    return transformer(text);
  }
  const parts: string[] = [];
  let lastEmit = 0;
  for (const [start, end] of spans.entries()) {
    if (start > lastEmit) {
      parts.push(transformer(text.slice(lastEmit, start)));
    }
    parts.push(text.slice(start, end));
    lastEmit = end;
  }
  if (lastEmit < text.length) {
    parts.push(transformer(text.slice(lastEmit)));
  }
  return parts.join('');
};

const sanitizeMarkdownLinksAndAutolinks = (
  segment: string,
  skipInlineCode = false,
  precomputedInlineCodeSpans?: Map<number, number> | null,
): string => {
  const hasLt = segment.includes('<');
  const hasOpenBracket = segment.includes('[');
  if (!hasLt && !hasOpenBracket) {
    return segment;
  }

  const len = segment.length;
  const inlineCodeSpans = !skipInlineCode
    ? null
    : (precomputedInlineCodeSpans !== undefined
        ? precomputedInlineCodeSpans
        : computeInlineCodeSpanEnds(segment, true));
  const lastGtIdx = hasLt ? segment.lastIndexOf('>') : -1;
  const hasInlineLinkCandidate = hasOpenBracket && segment.includes('](');
  const lastCloseBracketIdx = hasInlineLinkCandidate ? segment.lastIndexOf(']') : -1;
  const lastCloseParenIdx = hasInlineLinkCandidate ? segment.lastIndexOf(')') : -1;

  // Pre-match '[' -> ']' per paragraph (cleared on blank lines) in a single O(N) pass,
  // skipping inline code spans so labels like [`click`](javascript:alert(1)) or [a `]` b](javascript:alert(1)) match cleanly.
  let matchingCloseBracket: Map<number, number> | null = null;
  if (hasInlineLinkCandidate && lastCloseBracketIdx >= 0) {
    matchingCloseBracket = new Map<number, number>();
    const bracketStack: number[] = [];
    let lineHasNonSpace = false;
    for (let j = 0; j < len; j += 1) {
      const spanEnd = inlineCodeSpans?.get(j);
      if (spanEnd !== undefined) {
        lineHasNonSpace = true;
        j = spanEnd - 1;
        continue;
      }
      const code = segment.charCodeAt(j);
      if (code === 92 /* '\\' */ && j + 1 < len) {
        lineHasNonSpace = true;
        j += 1;
        continue;
      }
      if (code === 10 /* '\n' */) {
        if (!lineHasNonSpace) {
          bracketStack.length = 0;
        }
        lineHasNonSpace = false;
        continue;
      }
      if (code !== 32 && code !== 9 && code !== 13) {
        lineHasNonSpace = true;
      }
      if (code === 91 /* '[' */) {
        bracketStack.push(j);
      } else if (code === 93 /* ']' */ && bracketStack.length > 0) {
        matchingCloseBracket.set(bracketStack.pop()!, j);
      }
    }
  }

  const unclosedBareParenPositions = new Set<number>();
  const failedTitleStartPositions = new Set<number>();

  // Skip spaces/tabs/CR and single newlines without crossing a blank line.
  const skipInlineLinkWhitespace = (start: number): { pos: number; hadSpace: boolean; hitBlankLine: boolean } => {
    let p = start;
    let hadSpace = false;
    let newlineCount = 0;
    while (p < len) {
      const c = segment.charCodeAt(p);
      if (c === 32 || c === 9 || c === 13) {
        hadSpace = true;
        p += 1;
      } else if (c === 10 /* '\n' */) {
        hadSpace = true;
        newlineCount += 1;
        if (newlineCount >= 2) {
          return { pos: p, hadSpace, hitBlankLine: true };
        }
        p += 1;
      } else {
        break;
      }
    }
    return { pos: p, hadSpace, hitBlankLine: false };
  };

  // After a link destination, locate the closing ')' supporting optional CommonMark titles in "...", '...', or (...).
  const findInlineLinkCloseParen = (afterDest: number): number => {
    if (afterDest >= len || afterDest > lastCloseParenIdx) return -1;
    const ws1 = skipInlineLinkWhitespace(afterDest);
    if (ws1.hitBlankLine || ws1.pos >= len) return -1;
    let tail = ws1.pos;
    if (segment.charCodeAt(tail) === 41 /* ')' */) {
      return tail;
    }
    if (!ws1.hadSpace) {
      return -1;
    }
    const openerCode = segment.charCodeAt(tail);
    if (openerCode !== 34 /* '"' */ && openerCode !== 39 /* "'" */ && openerCode !== 40 /* '(' */) {
      return -1;
    }
    if (failedTitleStartPositions.has(tail)) {
      return -1;
    }
    const titleStart = tail;
    const closerCode = openerCode === 40 ? 41 : openerCode;
    tail += 1;
    let lineHasNonSpace = true;
    let closed = false;
    while (tail < len && tail <= lastCloseParenIdx) {
      const c = segment.charCodeAt(tail);
      if (c === 92 /* '\\' */ && tail + 1 < len) {
        lineHasNonSpace = true;
        tail += 2;
        continue;
      }
      if (c === 10 /* '\n' */) {
        if (!lineHasNonSpace) {
          break;
        }
        lineHasNonSpace = false;
        tail += 1;
        continue;
      }
      if (c !== 32 && c !== 9 && c !== 13) {
        lineHasNonSpace = true;
      }
      if (openerCode === 40 && c === 40) {
        break;
      }
      if (c === closerCode) {
        closed = true;
        tail += 1;
        break;
      }
      tail += 1;
    }
    if (!closed) {
      failedTitleStartPositions.add(titleStart);
      return -1;
    }
    const ws2 = skipInlineLinkWhitespace(tail);
    if (ws2.hitBlankLine || ws2.pos >= len) {
      return -1;
    }
    return segment.charCodeAt(ws2.pos) === 41 /* ')' */ ? ws2.pos : -1;
  };

  let outParts: string[] | null = null;
  let lastEmit = 0;
  let i = 0;
  const hasInlineCodeSpans = Boolean(inlineCodeSpans && inlineCodeSpans.size > 0);
  let nextTickIdx = hasInlineCodeSpans ? segment.indexOf('`') : -1;

  while (i < len) {
    if (hasInlineCodeSpans) {
      const spanEnd = inlineCodeSpans!.get(i);
      if (spanEnd !== undefined) {
        i = spanEnd;
        continue;
      }
    }

    if (!hasInlineLinkCandidate) {
      if (lastGtIdx < 0 || i >= lastGtIdx) {
        break;
      }
      const nextLt = segment.indexOf('<', i);
      if (nextLt < 0 || nextLt >= lastGtIdx) {
        break;
      }
      if (hasInlineCodeSpans) {
        if (nextTickIdx >= 0 && nextTickIdx < i) {
          nextTickIdx = segment.indexOf('`', i);
        }
        if (nextTickIdx >= 0 && nextTickIdx < nextLt) {
          i = inlineCodeSpans!.get(nextTickIdx) ?? (nextTickIdx + 1);
          continue;
        }
      }
      i = nextLt;
    } else {
      const code = segment.charCodeAt(i);
      if (code !== 60 /* '<' */ && code !== 91 /* '[' */ && code !== 33 /* '!' */) {
        const nextLt = hasLt && i < lastGtIdx ? segment.indexOf('<', i + 1) : -1;
        const nextBr = i < lastCloseBracketIdx ? segment.indexOf('[', i + 1) : -1;
        let nextStop = len;
        if (nextLt >= 0 && nextLt < nextStop) nextStop = nextLt;
        if (nextBr >= 0) {
          const candidate = nextBr > i && segment.charCodeAt(nextBr - 1) === 33 /* '!' */ ? nextBr - 1 : nextBr;
          if (candidate < nextStop) nextStop = candidate;
        }
        if (hasInlineCodeSpans) {
          if (nextTickIdx >= 0 && nextTickIdx <= i) {
            nextTickIdx = segment.indexOf('`', i + 1);
          }
          if (nextTickIdx >= 0 && nextTickIdx < nextStop) {
            nextStop = nextTickIdx;
          }
        }
        i = nextStop;
        continue;
      }
    }

    const code = segment.charCodeAt(i);

    // 自动链接 <javascript:...> / <vbscript:...> / <data:...>
    if (code === 60 /* '<' */ && i < lastGtIdx) {
      let closeAngle = i + 1;
      while (closeAngle < len) {
        const c = segment.charCodeAt(closeAngle);
        if (c === 62 /* '>' */ || c === 60 /* '<' */ || c === 10 /* '\n' */) {
          break;
        }
        closeAngle += 1;
      }
      if (closeAngle > i + 1 && closeAngle < len && segment.charCodeAt(closeAngle) === 62 /* '>' */) {
        const inner = segment.slice(i + 1, closeAngle);
        if (isExplicitlyDangerousProtocol(inner)) {
          if (!outParts) outParts = [];
          if (i > lastEmit) outParts.push(segment.slice(lastEmit, i));
          i = closeAngle + 1;
          lastEmit = i;
          continue;
        }
      }
    }

    // Markdown 图片 ![alt](url) 与链接 [label](url)
    const isImage = code === 33 /* '!' */ && i + 1 < len && segment.charCodeAt(i + 1) === 91 /* '[' */;
    if (hasInlineLinkCandidate && (isImage || code === 91 /* '[' */) && i < lastCloseBracketIdx) {
      const openBracket = isImage ? i + 1 : i;
      const closeBracket = matchingCloseBracket?.get(openBracket) ?? -1;

      if (closeBracket > openBracket && closeBracket + 1 < len && segment.charCodeAt(closeBracket + 1) === 40 /* '(' */) {
        const openParen = closeBracket + 1;
        const leadWs = skipInlineLinkWhitespace(closeBracket + 2);
        const pos = leadWs.pos;
        let target = '';
        let closeParen = -1;

        if (!leadWs.hitBlankLine && pos < len && segment.charCodeAt(pos) === 60 /* '<' */ && pos < lastGtIdx) {
          let endAngle = pos + 1;
          while (endAngle < len) {
            const c = segment.charCodeAt(endAngle);
            if (c === 92 /* '\\' */ && endAngle + 1 < len && segment.charCodeAt(endAngle + 1) !== 10) {
              endAngle += 2;
              continue;
            }
            if (c === 62 /* '>' */ || c === 60 /* '<' */ || c === 10 /* '\n' */) {
              break;
            }
            endAngle += 1;
          }
          if (endAngle > pos && endAngle < len && segment.charCodeAt(endAngle) === 62 /* '>' */) {
            target = segment.slice(pos + 1, endAngle).trim();
            if (target && isExplicitlyDangerousProtocol(unescapeMarkdownBackslashPunctuation(target))) {
              closeParen = findInlineLinkCloseParen(endAngle + 1);
            }
          }
        } else if (!leadWs.hitBlankLine && openParen < lastCloseParenIdx && !unclosedBareParenPositions.has(openParen)) {
          let scan = pos;
          const openStack: number[] = [openParen];
          let destValid = true;
          while (scan < len) {
            const c = segment.charCodeAt(scan);
            if (c === 92 /* '\\' */ && scan + 1 < len && segment.charCodeAt(scan + 1) !== 10) {
              scan += 2;
              continue;
            }
            if (c <= 32 || c === 127) {
              break;
            }
            if (c === 40 /* '(' */) {
              openStack.push(scan);
              scan += 1;
              continue;
            }
            if (c === 41 /* ')' */) {
              if (openStack.length === 1) {
                break;
              }
              openStack.pop();
              scan += 1;
              continue;
            }
            scan += 1;
          }
          if (openStack.length !== 1) {
            destValid = false;
            const markLimit = scan >= len || scan > lastCloseParenIdx
              ? openStack.length
              : openStack.length - 1;
            for (let sIdx = 0; sIdx < markLimit; sIdx += 1) {
              unclosedBareParenPositions.add(openStack[sIdx]!);
            }
          }
          if (destValid && scan > pos) {
            target = segment.slice(pos, scan).trim();
            if (target && isExplicitlyDangerousProtocol(unescapeMarkdownBackslashPunctuation(target))) {
              closeParen = scan < len && segment.charCodeAt(scan) === 41 /* ')' */
                ? scan
                : findInlineLinkCloseParen(scan);
            }
          }
        }

        if (
          closeParen > closeBracket + 1
          && target
          && isExplicitlyDangerousProtocol(unescapeMarkdownBackslashPunctuation(target))
        ) {
          const label = segment.slice(openBracket + 1, closeBracket);
          if (!outParts) outParts = [];
          if (i > lastEmit) outParts.push(segment.slice(lastEmit, i));
          outParts.push(label);
          i = closeParen + 1;
          lastEmit = i;
          continue;
        }
      }
    }

    i += 1;
  }

  let out: string;
  if (outParts) {
    if (lastEmit < len) outParts.push(segment.slice(lastEmit));
    out = outParts.join('');
  } else {
    out = segment;
  }

  if (!out.includes(']:')) {
    return out;
  }

  // 清理引用式链接定义中的危险协议（含转义方括号 `\]`、反斜杠转义、尖括号内空格/制表符与换行后的目标）：[ref]: javascript:alert(1)
  const outCodeSpans = !skipInlineCode
    ? null
    : (out === segment ? inlineCodeSpans : computeInlineCodeSpanEnds(out, true));
  const outCodeSpanIntervals = outCodeSpans && outCodeSpans.size > 0
    ? Array.from(outCodeSpans.entries())
    : null;
  let spanIntervalCursor = 0;
  const isOffsetInsideCodeSpan = (offset: number): boolean => {
    if (!outCodeSpanIntervals) return false;
    while (
      spanIntervalCursor < outCodeSpanIntervals.length
      && outCodeSpanIntervals[spanIntervalCursor]![1] <= offset
    ) {
      spanIntervalCursor += 1;
    }
    if (spanIntervalCursor >= outCodeSpanIntervals.length) return false;
    const [spanStart, spanEnd] = outCodeSpanIntervals[spanIntervalCursor]!;
    return offset >= spanStart && offset < spanEnd;
  };

  return out.replace(
    /^([ \t]{0,3}(?:>[ \t]*|(?:[-*+]|\d{1,9}[.)])[ \t]+)*\[(?:\\.|[^[\]\\\r\n]|\r?\n(?![ \t]*(?:>[ \t]*)*\r?\n))+\]:[ \t]*(?:\r?\n[ \t]{0,3}(?:>[ \t]*)*)?)(?:<([^<>\r\n]+)>|([^\s<>\r\n]+))([^\r\n]*)$/gm,
    (full, prefix: string, angleUrl: string | undefined, bareUrl: string | undefined, rest: string, offset: number) => {
      if (isOffsetInsideCodeSpan(offset)) {
        return full;
      }
      const url = angleUrl ?? bareUrl ?? '';
      return isExplicitlyDangerousProtocol(unescapeMarkdownBackslashPunctuation(url)) ? `${prefix}#${rest}` : full;
    },
  );
};

const extractUnclosedTagNameLowerAt = (input: string, startIndex: number): string | null => {
  const len = input.length;
  let pos = startIndex + 1;
  if (pos < len && input.charCodeAt(pos) === 47 /* '/' */) {
    pos += 1;
  }
  if (pos >= len || !isAsciiAlphaCode(input.charCodeAt(pos))) {
    return null;
  }
  const nameStart = pos;
  while (pos < len && isTagNameCharCode(input.charCodeAt(pos))) {
    pos += 1;
  }
  if (pos < len) {
    const nextCode = input.charCodeAt(pos);
    if (
      nextCode !== 47 /* '/' */
      && nextCode !== 62 /* '>' */
      && !isWhitespaceCode(nextCode)
      && !(nextCode > 127 && /\s/.test(input[pos]!))
    ) {
      return null;
    }
  }
  return input.slice(nameStart, pos).toLowerCase();
};

const sanitizeHtmlTagsOnce = (
  segment: string,
  mediaResolveOptions?: LocalMediaResolveOptions,
): string => {
  const firstLt = segment.indexOf('<');
  if (firstLt < 0) {
    return segment;
  }

  const len = segment.length;
  const lastGtIdx = segment.lastIndexOf('>');
  const failedAttrPosCache = new Set<number>();
  const unclosedBracePositions = new Set<number>();
  const outParts: string[] = [];
  let hasChanges = false;
  let lastEmit = 0;
  let i = firstLt;

  const pushChange = (start: number, replacement?: string) => {
    hasChanges = true;
    if (start > lastEmit) {
      outParts.push(segment.slice(lastEmit, start));
    }
    if (replacement) {
      outParts.push(replacement);
    }
  };

  while (i < len) {
    const nextLt = segment.indexOf('<', i);
    if (nextLt < 0) {
      break;
    }
    i = nextLt;

    const parsed = i <= lastGtIdx
      ? parseHtmlTagAt(segment, i, lastGtIdx, failedAttrPosCache, unclosedBracePositions)
      : null;
    if (!parsed) {
      // 检查未闭合的高危前缀（例如 `<script>alert(1)` 缺少闭合标签或 `<input autofocus onfocus=alert(1)` 缺少 `>`）
      const tagLower = extractUnclosedTagNameLowerAt(segment, i);
      if (tagLower && (MARKDOWN_DROP_ELEMENT_TAGS.has(tagLower) || DANGEROUS_STRIP_TAG_ONLY.has(tagLower))) {
        // 仅转义未闭合起始尖括号，保留同一行与后续正文，避免 `<title` / `<select` 等普通文本截断文档
        pushChange(i, '&lt;');
        i += 1;
        lastEmit = i;
        continue;
      }
      i += 1;
      continue;
    }

    const tagLower = parsed.tagName.toLowerCase();

    if (MARKDOWN_DROP_ELEMENT_TAGS.has(tagLower)) {
      if (parsed.isClosing || parsed.selfClosing) {
        pushChange(i);
        i = parsed.endIndex;
        lastEmit = i;
        continue;
      }
      const closeStart = findClosingTagStart(segment, parsed.endIndex, tagLower);
      if (closeStart >= 0) {
        pushChange(i);
        i = findClosingTagEnd(segment, closeStart);
        lastEmit = i;
      } else {
        // 未闭合的高危标签：仅在真正危险的可执行容器（script/style/iframe/object/embed/applet）上丢弃当前行；
        // 对普通文档/模板里常见词（如 <title>、<select>、<template>、<set>）仅转义起始 `<`，绝不静默删空后半篇全文。
        if (EXECUTABLE_UNCLOSED_DROP_TAGS.has(tagLower)) {
          pushChange(i);
          const lineEnd = segment.indexOf('\n', parsed.endIndex);
          i = lineEnd >= 0 ? lineEnd : len;
          lastEmit = i;
        } else {
          pushChange(i, '&lt;');
          i += 1;
          lastEmit = i;
        }
      }
      continue;
    }

    if (DANGEROUS_STRIP_TAG_ONLY.has(tagLower)) {
      pushChange(i);
      i = parsed.endIndex;
      lastEmit = i;
      continue;
    }

    if (parsed.isClosing) {
      i = parsed.endIndex;
      continue;
    }

    const { changed, kept, dropTag } = sanitizeTagAttributes(tagLower, parsed.attributes, mediaResolveOptions);
    if (dropTag) {
      pushChange(i);
      i = parsed.endIndex;
      lastEmit = i;
      continue;
    }

    if (changed) {
      pushChange(i, rebuildHtmlTag(parsed, kept));
      i = parsed.endIndex;
      lastEmit = i;
    } else {
      i = parsed.endIndex;
    }
  }

  if (!hasChanges) {
    return segment;
  }
  if (lastEmit < len) {
    outParts.push(segment.slice(lastEmit));
  }
  return outParts.join('');
};

const MAX_MARKDOWN_SANITIZE_PASSES = 12;

const sanitizeNonFencedMarkdownChunk = (
  chunk: string,
  mediaResolveOptions?: LocalMediaResolveOptions,
): string => {
  if (!chunk.includes('<') && !chunk.includes('[')) {
    return chunk;
  }
  let current = chunk;
  for (let pass = 0; pass < MAX_MARKDOWN_SANITIZE_PASSES; pass += 1) {
    const preSpans = computeInlineCodeSpanEnds(current, true);
    const afterLinks = sanitizeMarkdownLinksAndAutolinks(current, true, preSpans);
    const next = transformOutsideInlineCodeSpans(
      afterLinks,
      (seg) => sanitizeHtmlTagsOnce(seg, mediaResolveOptions),
      true,
      afterLinks === current ? preSpans : undefined,
    );
    if (next === current) {
      return next;
    }
    current = next;
  }
  // Fail-closed：超安全轮次仍未收敛时转义潜在标签与链接起始符，阻止深层嵌套拼装绕过。
  return current.replace(/</g, '&lt;').replace(/\[/g, '&#91;');
};

const transformMarkdownOutsideFences = (
  markdown: string,
  transformer: (nonFencedChunk: string) => string,
): string => {
  if (!markdown) return markdown;

  const lines = markdown.split(/(\r?\n)/);
  const resultParts: string[] = [];
  let plainBuffer = '';
  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLen = 0;

  const flushPlainBuffer = () => {
    if (!plainBuffer) return;
    resultParts.push(transformer(plainBuffer));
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
 * 在 CommonMark 围栏代码块与行内代码 span 之外执行线性 O(N) 文本转换。
 * 严格遵循 CommonMark §4.5（最多 3 个前导空格；反引号围栏 info 字符串不可含反引号）。
 */
export const transformMarkdownOutsideCode = (
  markdown: string,
  transformer: (nonCodeSegment: string) => string,
  options?: { skipHtmlTags?: boolean },
): string => {
  if (!markdown) return markdown;
  const skipHtmlTags = options?.skipHtmlTags === true;
  return transformMarkdownOutsideFences(markdown, (chunk) => (
    transformOutsideInlineCodeSpans(chunk, transformer, skipHtmlTags)
  ));
};

/**
 * 清洗 Markdown 原文中的高危原始 HTML 标签、内联事件（`on*`）、`autofocus` 与危险 URI，
 * 同时完整保留围栏代码块（``` / ~~~）、行内代码（`...`）、普通文本尖括号及安全元素。
 */
export const sanitizeMarkdownHtml = (
  markdown: string,
  mediaResolveOptions?: LocalMediaResolveOptions,
): string => (
  transformMarkdownOutsideFences(
    markdown,
    (nonFencedChunk) => sanitizeNonFencedMarkdownChunk(nonFencedChunk, mediaResolveOptions),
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
  const cleaned = normalizeCssForSafetyCheck(rawStyle);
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

    for (const attr of Array.from(element.attributes)) {
      const nameLower = attr.name.toLowerCase();
      const localLower = (attr.localName || attr.name).toLowerCase();
      if (nameLower !== 'href' && nameLower !== 'xlink:href' && localLower !== 'href') {
        continue;
      }
      const hrefVal = attr.value || '';
      const isSafe = tagLower === 'use'
        ? isSafeSvgLocalFragmentHref(hrefVal)
        : tagLower === 'image'
          ? isSafeSanitizedMediaSrc(hrefVal, mediaResolveOptions)
          : isSafeSanitizedHref(hrefVal);
      if (!isSafe) {
        element.removeAttributeNode(attr);
        if (nameLower === 'href') {
          element.removeAttribute('target');
          element.removeAttribute('rel');
        }
      } else if (tagLower === 'a' && nameLower === 'href') {
        try {
          const parsed = new URL(hrefVal.trim());
          if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
            element.setAttribute('target', '_blank');
            element.setAttribute('rel', 'noopener noreferrer');
          }
        } catch {
          // # 锚点无需 target
        }
      }
    }

    if (tagLower === 'img') {
      const img = element as HTMLImageElement;
      if (img.hasAttribute('src')) {
        const rawSrc = img.getAttribute('src') || '';
        if (isMdxBrokenImageDataUri(rawSrc)) {
          img.removeAttribute('src');
          img.removeAttribute('srcset');
          img.setAttribute('data-lm-image-broken', 'true');
        } else {
          const normalizedSrc = normalizeUrlForSafetyCheck(rawSrc);
          const collapsedSrc = stripAsciiControlChars(normalizedSrc, true);
          const isLocalScheme = /^(?:lifemanager-file|file):/i.test(collapsedSrc);
          const resolvedSrc = resolveLocalMediaDisplayUrl(rawSrc, mediaResolveOptions);
          if (
            (isLocalScheme && !localMediaSourceToFilePath(normalizedSrc, mediaResolveOptions))
            || !isSafeImageSrc(resolvedSrc)
          ) {
            img.removeAttribute('src');
            img.removeAttribute('srcset');
          } else {
            if (resolvedSrc !== rawSrc) {
              img.setAttribute('src', resolvedSrc);
            }
            img.setAttribute('loading', isExportMode ? 'eager' : 'lazy');
            img.setAttribute('referrerpolicy', 'no-referrer');
            validImages.push(img);
          }
        }
      }
      if (img.hasAttribute('srcset') && !isSafeSrcsetValue(img.getAttribute('srcset') || '', mediaResolveOptions)) {
        img.removeAttribute('srcset');
      }
    } else {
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
      const safeHref = strVal !== null && (
        tagLower === 'use'
          ? isSafeSvgLocalFragmentHref(strVal)
          : tagLower === 'image'
            ? isSafeSanitizedMediaSrc(strVal, mediaResolveOptions)
            : isSafeSanitizedHref(strVal)
      );
      if (safeHref) {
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
          if (ALL_DANGEROUS_DOM_TAGS.has(tagLower) || MARKDOWN_DROP_ELEMENT_TAGS.has(tagLower)) {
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
              if (ALL_DANGEROUS_DOM_TAGS.has(tagLower) || MARKDOWN_DROP_ELEMENT_TAGS.has(tagLower)) {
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
        const rawHref = stripAsciiControlChars(String(el.getAttribute('href') ?? '')).trim();
        if (!rawHref || !isSafeSanitizedHref(rawHref)) {
          appendSanitizedNodes(el, targetParent);
          continue;
        }
        const safeAnchor = doc.createElement('a');
        safeAnchor.setAttribute('href', rawHref);
        try {
          const parsed = new URL(rawHref);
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

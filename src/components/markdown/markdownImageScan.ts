import { decodeHtmlEntities } from '../../utils/htmlSanitize';
import {
  isSafeImageSrc,
  resolveLocalMediaDisplayUrl,
  type LocalMediaResolveOptions,
} from '../../utils/urlUtils';

export const isWhitespaceChar = (ch: string): boolean => (
  ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v'
);

export interface ScannedBracketTarget {
  end: number;
  label: string;
  target: string;
  title?: string;
}

/**
 * 线性 O(N) 扫描 `[label](target)` 或 `![alt](target)`，支持 `<url>` 与单层平衡括号，无回溯风险。
 */
export const scanMarkdownBracketTarget = (
  text: string,
  openBracketIndex: number,
): ScannedBracketTarget | null => {
  const len = text.length;
  if (text[openBracketIndex] !== '[') {
    return null;
  }

  let closeBracket = -1;
  let bracketDepth = 0;
  for (let i = openBracketIndex + 1; i < len; i += 1) {
    const ch = text[i]!;
    if (ch === '\\' && i + 1 < len) {
      i += 1;
      continue;
    }
    if (ch === '\n') {
      return null;
    }
    if (ch === '[') {
      bracketDepth += 1;
      continue;
    }
    if (ch === ']') {
      if (bracketDepth === 0) {
        closeBracket = i;
        break;
      }
      bracketDepth -= 1;
    }
  }

  if (closeBracket < 0 || closeBracket + 1 >= len || text[closeBracket + 1] !== '(') {
    return null;
  }

  const label = text.slice(openBracketIndex + 1, closeBracket);
  let pos = closeBracket + 2;
  while (pos < len && isWhitespaceChar(text[pos]!)) {
    pos += 1;
  }
  if (pos >= len) {
    return null;
  }

  if (text[pos] === '<') {
    const closeAngle = text.indexOf('>', pos + 1);
    if (closeAngle < 0) {
      return null;
    }
    const target = text.slice(pos + 1, closeAngle).trim();
    let tail = closeAngle + 1;
    while (tail < len && isWhitespaceChar(text[tail]!)) {
      tail += 1;
    }
    let title: string | undefined;
    if (tail < len && (text[tail] === '"' || text[tail] === "'")) {
      const quote = text[tail]!;
      let titleEnd = tail + 1;
      while (titleEnd < len && text[titleEnd] !== quote) {
        if (text[titleEnd] === '\\' && titleEnd + 1 < len) {
          titleEnd += 2;
          continue;
        }
        titleEnd += 1;
      }
      if (titleEnd < len && text[titleEnd] === quote) {
        title = text.slice(tail + 1, titleEnd);
        tail = titleEnd + 1;
        while (tail < len && isWhitespaceChar(text[tail]!)) {
          tail += 1;
        }
      }
    }
    if (tail < len && text[tail] === ')') {
      return { end: tail + 1, label, target, title };
    }
    return null;
  }

  let parenDepth = 0;
  let endPos = pos;
  let targetEnd = -1;
  let title: string | undefined;
  while (endPos < len) {
    const ch = text[endPos]!;
    if (ch === '\n') {
      return null;
    }
    if (ch === '\\' && endPos + 1 < len) {
      endPos += 2;
      continue;
    }
    if (ch === '(') {
      parenDepth += 1;
      endPos += 1;
      continue;
    }
    if (ch === ')') {
      if (parenDepth === 0) {
        const target = text.slice(pos, targetEnd >= 0 ? targetEnd : endPos).trim();
        return { end: endPos + 1, label, target, title };
      }
      parenDepth -= 1;
      endPos += 1;
      continue;
    }
    if ((ch === '"' || ch === "'") && endPos > pos && isWhitespaceChar(text[endPos - 1]!)) {
      targetEnd = endPos;
      const quote = ch;
      let titleEnd = endPos + 1;
      while (titleEnd < len && text[titleEnd] !== quote) {
        if (text[titleEnd] === '\\' && titleEnd + 1 < len) {
          titleEnd += 2;
          continue;
        }
        if (text[titleEnd] === '\n') {
          return null;
        }
        titleEnd += 1;
      }
      if (titleEnd >= len) {
        return null;
      }
      title = text.slice(endPos + 1, titleEnd);
      endPos = titleEnd + 1;
      while (endPos < len && isWhitespaceChar(text[endPos]!)) {
        endPos += 1;
      }
      if (endPos < len && text[endPos] === ')') {
        const target = text.slice(pos, targetEnd).trim();
        return { end: endPos + 1, label, target, title };
      }
      return null;
    }
    endPos += 1;
  }

  return null;
};

export interface ParsedHtmlImgTag {
  end: number;
  src: string;
  alt: string;
  title?: string;
  width?: number;
  height?: number;
}

export const parseSafeHtmlImgTagAt = (text: string, startIndex: number): ParsedHtmlImgTag | null => {
  if (
    text[startIndex] !== '<'
    || text.slice(startIndex + 1, startIndex + 4).toLowerCase() !== 'img'
  ) {
    return null;
  }
  const afterTagName = text[startIndex + 4];
  if (!afterTagName || (!isWhitespaceChar(afterTagName) && afterTagName !== '/' && afterTagName !== '>')) {
    return null;
  }

  let quote: string | null = null;
  let closeIndex = -1;
  for (let i = startIndex + 4; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '\n') {
      return null;
    }
    if (quote) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === '>') {
      closeIndex = i;
      break;
    }
  }

  if (closeIndex < 0) {
    return null;
  }

  const tagBody = text.slice(startIndex + 4, closeIndex);
  const attrs = new Map<string, string>();
  const attrPattern = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null = attrPattern.exec(tagBody);
  while (match !== null) {
    const name = match[1]!.toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? '';
    attrs.set(name, value);
    match = attrPattern.exec(tagBody);
  }

  const src = (attrs.get('src') ?? '').trim();
  if (!src) {
    return null;
  }

  const parseDim = (raw: string | undefined): number | undefined => {
    if (!raw) return undefined;
    const numeric = Number.parseInt(raw.trim(), 10);
    return Number.isFinite(numeric) && numeric > 0 ? numeric : undefined;
  };

  return {
    end: closeIndex + 1,
    src,
    alt: attrs.get('alt') ?? '',
    title: attrs.get('title') || undefined,
    width: parseDim(attrs.get('width')),
    height: parseDim(attrs.get('height')),
  };
};

export const stripCodeFencesAndInlineCode = (
  markdown: string,
): { text: string; refDefs: Map<string, string> } => {
  const normalized = markdown.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const keptLines: string[] = [];
  const refDefs = new Map<string, string>();

  let activeFenceChar: '`' | '~' | null = null;
  let activeFenceLen = 0;

  for (const line of lines) {
    const trimmedStart = line.trimStart();
    if (!activeFenceChar) {
      const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmedStart);
      if (fenceMatch) {
        activeFenceChar = fenceMatch[1]![0] as '`' | '~';
        activeFenceLen = fenceMatch[1]!.length;
        continue;
      }

      const refMatch = /^\s{0,3}\[([^\]]+)\]:\s*<?([^\s>]+)>?/.exec(line);
      if (refMatch) {
        const key = refMatch[1]!.trim().toLowerCase();
        const url = refMatch[2]!.trim();
        if (key && url) {
          refDefs.set(key, url);
        }
        continue;
      }

      keptLines.push(line);
    } else {
      const closeFenceMatch = new RegExp(`^${activeFenceChar}{${activeFenceLen},}\\s*$`).exec(trimmedStart);
      if (closeFenceMatch) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
    }
  }

  // 清除行内代码 `...`（支持多反引号定界符），避免把示例代码里的图片语法当成真实图片。
  const joined = keptLines.join('\n');
  let out = '';
  let i = 0;
  while (i < joined.length) {
    if (joined[i] === '`') {
      let ticks = 1;
      while (i + ticks < joined.length && joined[i + ticks] === '`') {
        ticks += 1;
      }
      const delimiter = '`'.repeat(ticks);
      const closeIdx = joined.indexOf(delimiter, i + ticks);
      if (closeIdx >= 0) {
        out += ' ';
        i = closeIdx + ticks;
        continue;
      }
    }
    out += joined[i]!;
    i += 1;
  }

  return { text: out, refDefs };
};

/**
 * 轻量提取 Markdown 中的图片候选地址（包含 `![alt](src)`、引用式图片与 `<img src="...">`），
 * 自动排除围栏代码块与行内代码中的示例语法。
 */
export const extractSafeMarkdownImageCandidates = (markdown: string): string[] => {
  if (!markdown || !markdown.trim()) {
    return [];
  }

  const { text, refDefs } = stripCodeFencesAndInlineCode(markdown);
  const rawSources: string[] = [];

  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === '\\' && i + 1 < text.length) {
      i += 2;
      continue;
    }

    if (ch === '!' && i + 1 < text.length && text[i + 1] === '[') {
      const scanned = scanMarkdownBracketTarget(text, i + 1);
      if (scanned) {
        if (scanned.target) {
          rawSources.push(scanned.target);
        }
        i = scanned.end;
        continue;
      }

      // 引用式图片：![alt][ref] 或 ![alt][]
      const closeAlt = text.indexOf(']', i + 2);
      if (closeAlt > i + 1 && text[closeAlt + 1] === '[') {
        const closeRef = text.indexOf(']', closeAlt + 2);
        if (closeRef > closeAlt + 1) {
          const refKey = (text.slice(closeAlt + 2, closeRef).trim() || text.slice(i + 2, closeAlt).trim()).toLowerCase();
          const target = refDefs.get(refKey);
          if (target) {
            rawSources.push(target);
          }
          i = closeRef + 1;
          continue;
        }
      }
    }

    if (ch === '<') {
      const imgTag = parseSafeHtmlImgTagAt(text, i);
      if (imgTag) {
        const decodedSrc = decodeHtmlEntities(imgTag.src).trim();
        if (decodedSrc) {
          rawSources.push(decodedSrc);
        }
        i = imgTag.end;
        continue;
      }
    }

    i += 1;
  }

  return rawSources;
};

const normalizeImageCandidatePath = (rawSrc: string): string => {
  const trimmed = rawSrc.trim();
  if (!trimmed) return '';
  if (/^(?:https?:|data:|blob:|lifemanager-file:|file:|mailto:|#)/i.test(trimmed)) {
    return trimmed;
  }
  return trimmed.replace(/\\/g, '/');
};

/**
 * 提取 Markdown 中预期渲染的安全图片地址列表（经本地展示 URL 解析与安全校验）。
 * 自动跳过仍含未编码空白且未走 `<url>` 包裹的相对图片路径，避免 PDF 等待器空等 5 秒超时（MD-08）。
 */
export const extractExpectedSafeImageSources = (
  markdown: string,
  mediaResolveOptions?: LocalMediaResolveOptions,
): string[] => {
  const rawSources = extractSafeMarkdownImageCandidates(markdown);
  const safeSources: string[] = [];
  for (const rawSrc of rawSources) {
    const normalizedSrc = normalizeImageCandidatePath(rawSrc);
    if (!normalizedSrc) continue;
    const isRemoteOrScheme = /^(?:https?:|data:|lifemanager-file:|file:)/i.test(normalizedSrc);
    const resolved = resolveLocalMediaDisplayUrl(
      isRemoteOrScheme ? normalizedSrc : normalizedSrc.replace(/ /g, '%20'),
      mediaResolveOptions,
    );
    if (isSafeImageSrc(resolved)) {
      safeSources.push(resolved);
    }
  }
  return safeSources;
};

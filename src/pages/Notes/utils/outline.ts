export type NotesOutlineItem = {
  level: 1 | 2 | 3 | 4;
  text: string;
  occurrenceIndex?: number;
};

const isYamlFrontmatterLine = (line: string): boolean => {
  if (!line.trim()) {
    return true;
  }
  if (/^ {0,3}#{1,6}\s/.test(line)) {
    return false;
  }
  return (
    /^\s+/.test(line)
    || /^\s*#/.test(line)
    || /^[^:\s#][^:]*:(?:\s|$)/.test(line)
    || /^["'][^"']+["']\s*:/.test(line)
    || /^-\s*(?:\S.*)?$/.test(line)
  );
};

const getContentStartLineIndex = (lines: string[]): number => {
  if (lines[0]?.trim() !== '---') {
    return 0;
  }

  let hasNonEmptyContent = false;
  for (let index = 1; index < lines.length; index += 1) {
    const trimmed = lines[index].trim();
    if (trimmed === '---' || trimmed === '...') {
      return hasNonEmptyContent ? index + 1 : 0;
    }
    if (!isYamlFrontmatterLine(lines[index])) {
      return 0;
    }
    if (trimmed.length > 0) {
      hasNonEmptyContent = true;
    }
  }

  return 0;
};

const getDomHeadingLevel = (node: HTMLElement): 1 | 2 | 3 | 4 | null => {
  const match = node.tagName.match(/^H([1-6])$/i);
  if (!match) return null;
  return Math.min(Number(match[1]), 4) as 1 | 2 | 3 | 4;
};

const stripEmphasisOutsideCode = (value: string): string => {
  const segments = value.split(/(`+[^`]*?`+)/g);
  return segments
    .map((segment) => {
      if (segment.startsWith('`') && segment.endsWith('`') && segment.length >= 2) {
        return segment.slice(segment.match(/^`+/)![0].length, segment.length - segment.match(/`+$/)![0].length);
      }
      return segment
        .replace(/(\*\*|__)(?=\S)([\s\S]*?\S)\1/g, '$2')
        .replace(/~~(?=\S)([\s\S]*?\S)~~/g, '$1')
        .replace(/\*(?=\S)([^*]*?\S)\*/g, '$1')
        .replace(/(?<![\w])_(?=\S)([^_]*?\S)_(?![\w])/g, '$1');
    })
    .join('');
};

const normalizeHeadingText = (value: string): string => stripEmphasisOutsideCode(
  value
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1'),
)
  .replace(/\s+/g, ' ')
  .trim();

const matchOpeningFence = (line: string): { char: '`' | '~'; length: number } | null => {
  const match = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
  if (!match) return null;
  const marker = match[1];
  const char = marker[0] as '`' | '~';
  const info = match[2];
  if (char === '`' && info.includes('`')) return null;
  return { char, length: marker.length };
};

const isClosingFence = (line: string, opening: { char: '`' | '~'; length: number }): boolean => {
  const match = line.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
  if (!match) return false;
  const marker = match[1];
  return marker[0] === opening.char && marker.length >= opening.length;
};

const matchAtxHeading = (line: string): { level: 1 | 2 | 3 | 4; rawText: string } | null => {
  const match = line.match(/^ {0,3}(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/);
  if (!match) return null;
  return {
    level: Math.min(match[1].length, 4) as 1 | 2 | 3 | 4,
    rawText: match[2],
  };
};

export const parseNotesOutline = (markdown: string): NotesOutlineItem[] => {
  if (!markdown) return [];

  const lines = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const outline: NotesOutlineItem[] = [];
  const seenCounts = new Map<string, number>();
  let openFence: { char: '`' | '~'; length: number } | null = null;
  let index = getContentStartLineIndex(lines);

  for (; index < lines.length; index += 1) {
    const line = lines[index];
    if (openFence) {
      if (isClosingFence(line, openFence)) {
        openFence = null;
      }
      continue;
    }

    const fence = matchOpeningFence(line);
    if (fence) {
      openFence = fence;
      continue;
    }

    const headingMatch = matchAtxHeading(line);
    if (!headingMatch) continue;

    const level = headingMatch.level;
    const text = normalizeHeadingText(headingMatch.rawText);
    if (text) {
      const key = `${level}:${text}`;
      const occurrenceIndex = seenCounts.get(key) ?? 0;
      seenCounts.set(key, occurrenceIndex + 1);
      outline.push({ level, text, occurrenceIndex });
    }
  }

  return outline;
};

export const countNotesCharacters = (markdown: string): number => (
  markdown ? markdown.replace(/\s/g, '').length : 0
);

export const findOutlineHeadingNode = (
  root: ParentNode | null,
  heading: NotesOutlineItem,
): HTMLElement | null => {
  if (!root) return null;
  const headingNodes = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'))
    .filter((node) => !node.closest('[hidden]'));
  const sameLevelNodes = headingNodes.filter((node) => getDomHeadingLevel(node) === heading.level);
  const exactMatches = sameLevelNodes.filter(
    (node) => (node.textContent?.replace(/\s+/g, ' ').trim() ?? '') === heading.text,
  );
  const matches = exactMatches.length > 0
    ? exactMatches
    : sameLevelNodes.filter(
        (node) => (node.textContent?.replace(/\s+/g, ' ').trim() ?? '').startsWith(heading.text),
      );
  const targetOccurrence = heading.occurrenceIndex ?? 0;
  return matches[targetOccurrence] ?? matches[0] ?? null;
};

const findSourceHeadingMatch = (
  markdown: string,
  heading: NotesOutlineItem,
): { lineIndex: number; totalLines: number; lineStartOffset: number; lineEndOffset: number } | null => {
  if (!markdown) return null;
  const normalized = markdown.replace(/^\uFEFF/, '');
  const rawLines = normalized.split(/\r\n|\r|\n/);
  const offsets: Array<{ start: number; end: number; text: string }> = [];
  let cursor = 0;
  for (let i = 0; i < rawLines.length; i += 1) {
    const lineText = rawLines[i];
    const start = cursor;
    const end = start + lineText.length;
    offsets.push({ start, end, text: lineText });
    cursor = end;
    if (normalized.slice(cursor, cursor + 2) === '\r\n') cursor += 2;
    else if (normalized[cursor] === '\n' || normalized[cursor] === '\r') cursor += 1;
  }

  let index = getContentStartLineIndex(rawLines);
  const targetOccurrence = heading.occurrenceIndex ?? 0;
  let matchedCount = 0;

  let openFence: { char: '`' | '~'; length: number } | null = null;
  for (; index < rawLines.length; index += 1) {
    const line = rawLines[index];
    if (openFence) {
      if (isClosingFence(line, openFence)) openFence = null;
      continue;
    }
    const fence = matchOpeningFence(line);
    if (fence) {
      openFence = fence;
      continue;
    }

    const headingMatch = matchAtxHeading(line);
    if (!headingMatch) continue;
    const level = headingMatch.level;
    const text = normalizeHeadingText(headingMatch.rawText);
    if (level === heading.level && text === heading.text) {
      if (matchedCount === targetOccurrence) {
        return {
          lineIndex: index,
          totalLines: rawLines.length,
          lineStartOffset: offsets[index].start,
          lineEndOffset: offsets[index].end,
        };
      }
      matchedCount += 1;
    }
  }

  return null;
};

const LARGE_TEXTAREA_MIRROR_PREFIX_LIMIT = 100_000;

const measureMonospaceCharWidth = (
  computed: CSSStyleDeclaration,
): number => {
  const fontSize = Number.parseFloat(computed.fontSize || '') || 13.5;
  const fallbackWidth = fontSize * 0.6;
  if (typeof document === 'undefined') {
    return fallbackWidth;
  }

  const probe = document.createElement('span');
  probe.style.position = 'absolute';
  probe.style.top = '-9999px';
  probe.style.left = '-9999px';
  probe.style.visibility = 'hidden';
  probe.style.pointerEvents = 'none';
  probe.style.whiteSpace = 'pre';
  probe.style.fontFamily = computed.fontFamily;
  probe.style.fontSize = computed.fontSize;
  probe.style.fontWeight = computed.fontWeight;
  probe.style.fontStyle = computed.fontStyle;
  probe.style.letterSpacing = computed.letterSpacing;
  probe.textContent = '0000000000';

  document.body.appendChild(probe);
  try {
    const measured = probe.getBoundingClientRect().width / 10;
    return Number.isFinite(measured) && measured > 0 ? measured : fallbackWidth;
  } finally {
    probe.remove();
  }
};

const estimateLargePrefixTop = (
  prefixText: string,
  contentWidth: number,
  paddingTop: number,
  computed: CSSStyleDeclaration,
): number => {
  const fontSize = Number.parseFloat(computed.fontSize || '') || 13.5;
  const lineHeight = Number.parseFloat(computed.lineHeight || '') || fontSize * 1.8;
  const charWidth = measureMonospaceCharWidth(computed);
  const charsPerLine = Math.max(1, Math.floor(contentWidth / charWidth));

  let visualLines = 0;
  let lineCols = 0;
  for (let idx = 0; idx < prefixText.length; idx += 1) {
    const code = prefixText.charCodeAt(idx);
    if (code === 10 || (code === 13 && prefixText.charCodeAt(idx + 1) !== 10)) {
      visualLines += Math.max(1, Math.ceil(lineCols / charsPerLine));
      lineCols = 0;
    } else if (code !== 13) {
      lineCols += code > 0x2e7f ? 2 : 1;
    }
  }
  if (lineCols > 0) {
    visualLines += Math.max(1, Math.ceil(lineCols / charsPerLine));
  }

  return paddingTop + visualLines * lineHeight;
};

const measureTextareaLineTop = (
  textarea: HTMLTextAreaElement,
  prefixText: string,
): number | null => {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }

  const computed = window.getComputedStyle(textarea);
  const paddingTop = Number.parseFloat(computed.paddingTop || '') || 0;
  const paddingRight = Number.parseFloat(computed.paddingRight || '') || 0;
  const paddingLeft = Number.parseFloat(computed.paddingLeft || '') || 0;
  const rawWidth = textarea.clientWidth > 0
    ? textarea.clientWidth
    : Number.parseFloat(computed.width || '');
  if (!Number.isFinite(rawWidth) || rawWidth <= 0) {
    return null;
  }

  const contentWidth = textarea.clientWidth > 0
    ? Math.max(1, textarea.clientWidth - paddingLeft - paddingRight)
    : Math.max(
        1,
        computed.boxSizing === 'border-box'
          ? rawWidth
            - paddingLeft
            - paddingRight
            - (Number.parseFloat(computed.borderLeftWidth || '') || 0)
            - (Number.parseFloat(computed.borderRightWidth || '') || 0)
          : rawWidth,
      );

  if (prefixText.length > LARGE_TEXTAREA_MIRROR_PREFIX_LIMIT) {
    return estimateLargePrefixTop(prefixText, contentWidth, paddingTop, computed);
  }

  const mirror = document.createElement('div');
  mirror.style.position = 'absolute';
  mirror.style.top = '-9999px';
  mirror.style.left = '-9999px';
  mirror.style.visibility = 'hidden';
  mirror.style.pointerEvents = 'none';
  mirror.style.whiteSpace = 'pre-wrap';
  mirror.style.wordWrap = 'break-word';
  mirror.style.overflowWrap = 'break-word';
  mirror.style.boxSizing = 'content-box';
  mirror.style.width = `${contentWidth}px`;
  mirror.style.paddingTop = computed.paddingTop;
  mirror.style.paddingRight = '0';
  mirror.style.paddingBottom = computed.paddingBottom;
  mirror.style.paddingLeft = '0';
  mirror.style.borderWidth = '0';
  mirror.style.fontFamily = computed.fontFamily;
  mirror.style.fontSize = computed.fontSize;
  mirror.style.fontWeight = computed.fontWeight;
  mirror.style.fontStyle = computed.fontStyle;
  mirror.style.lineHeight = computed.lineHeight;
  mirror.style.letterSpacing = computed.letterSpacing;
  mirror.style.tabSize = computed.tabSize;

  mirror.appendChild(document.createTextNode(prefixText));
  const marker = document.createElement('span');
  marker.textContent = '\u200b';
  mirror.appendChild(marker);

  document.body.appendChild(mirror);
  try {
    const markerTop = marker.offsetTop;
    return markerTop > 0 ? markerTop : null;
  } finally {
    mirror.remove();
  }
};

export const scrollToOutlineHeading = (
  root: ParentNode | null,
  heading: NotesOutlineItem,
): boolean => {
  const target = findOutlineHeadingNode(root, heading);
  if (target) {
    target.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return true;
  }

  const sourceTextarea = root?.querySelector<HTMLTextAreaElement>('textarea.notes-editor-source');
  if (sourceTextarea) {
    const match = findSourceHeadingMatch(sourceTextarea.value, heading);
    if (!match) return false;
    const computed = typeof window !== 'undefined' ? window.getComputedStyle(sourceTextarea) : null;
    const lineHeight = Number.parseFloat(computed?.lineHeight || '') || 24;
    const paddingTop = Number.parseFloat(computed?.paddingTop || '') || 24;
    const mirrorTop = measureTextareaLineTop(
      sourceTextarea,
      sourceTextarea.value.slice(0, match.lineStartOffset),
    );
    const desiredTop = mirrorTop !== null
      ? Math.max(0, mirrorTop - 16)
      : Math.max(0, paddingTop + (match.lineIndex * lineHeight) - 16);
    const maxScroll = Math.max(0, sourceTextarea.scrollHeight - sourceTextarea.clientHeight);
    sourceTextarea.scrollTop = maxScroll > 0
      ? Math.min(maxScroll, desiredTop)
      : desiredTop;
    sourceTextarea.focus({ preventScroll: true });
    sourceTextarea.setSelectionRange(match.lineStartOffset, match.lineEndOffset);
    return true;
  }

  return false;
};

export type NotesOutlineItem = {
  level: 1 | 2 | 3 | 4;
  text: string;
};

const normalizeHeadingText = (value: string): string => value
  .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/[*_~`]/g, '')
  .replace(/\s+/g, ' ')
  .trim();

export const parseNotesOutline = (markdown: string): NotesOutlineItem[] => {
  if (!markdown) return [];

  const lines = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  const outline: NotesOutlineItem[] = [];
  let fenceMarker: '```' | '~~~' | null = null;
  let index = 0;

  if (lines[0]?.trim() === '---') {
    index = 1;
    while (index < lines.length && lines[index].trim() !== '---') {
      index += 1;
    }
    index += 1;
  }

  for (; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = line.match(/^\s*(```|~~~)/);

    if (fenceMatch) {
      const marker = fenceMatch[1] as '```' | '~~~';
      if (fenceMarker === marker) {
        fenceMarker = null;
      } else if (!fenceMarker) {
        fenceMarker = marker;
      }
      continue;
    }

    if (fenceMarker) continue;

    const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!headingMatch) continue;

    const level = Math.min(headingMatch[1].length, 4) as 1 | 2 | 3 | 4;
    const text = normalizeHeadingText(headingMatch[2]);
    if (text) {
      outline.push({ level, text });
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
  const headingNodes = Array.from(root.querySelectorAll<HTMLElement>('h1, h2, h3, h4, h5, h6'));
  return headingNodes.find((node) => {
    const text = node.textContent?.replace(/\s+/g, ' ').trim() ?? '';
    return text === heading.text || text.startsWith(heading.text);
  }) ?? null;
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

  let index = 0;
  if (rawLines[0]?.trim() === '---') {
    index = 1;
    while (index < rawLines.length && rawLines[index].trim() !== '---') {
      index += 1;
    }
    index += 1;
  }

  let fenceMarker: '```' | '~~~' | null = null;
  for (; index < rawLines.length; index += 1) {
    const line = rawLines[index];
    const fenceMatch = line.match(/^\s*(```|~~~)/);
    if (fenceMatch) {
      const marker = fenceMatch[1] as '```' | '~~~';
      if (fenceMarker === marker) fenceMarker = null;
      else if (!fenceMarker) fenceMarker = marker;
      continue;
    }
    if (fenceMarker) continue;

    const headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
    if (!headingMatch) continue;
    const level = Math.min(headingMatch[1].length, 4) as 1 | 2 | 3 | 4;
    const text = normalizeHeadingText(headingMatch[2]);
    if (level === heading.level && text === heading.text) {
      return {
        lineIndex: index,
        totalLines: rawLines.length,
        lineStartOffset: offsets[index].start,
        lineEndOffset: offsets[index].end,
      };
    }
  }

  return null;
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
    const desiredTop = Math.max(0, paddingTop + (match.lineIndex * lineHeight) - 16);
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

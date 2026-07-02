export type MarkdownPasteSource = 'text/markdown' | 'text/plain' | null;

export type MarkdownPasteReason =
  | 'explicit-markdown'
  | 'markdown-like-plain-text'
  | 'html-path-allowed'
  | 'plain-text-not-markdown-like'
  | 'empty-clipboard';

export interface MarkdownPasteClipboardSnapshot {
  markdownText?: string | null;
  plainText?: string | null;
  htmlText?: string | null;
}

export interface MarkdownPasteDecision {
  shouldIntercept: boolean;
  shouldAllowDefault: boolean;
  insertMarkdown: string | null;
  source: MarkdownPasteSource;
  reason: MarkdownPasteReason;
}

const hasVisibleText = (value: string | null | undefined) => Boolean(value && value.trim().length > 0);

const hasTableStructure = (text: string): boolean => {
  const lines = text.split(/\r?\n/);
  const hasRow = lines.some((line) => /^\s*\|.+\|\s*$/.test(line));
  const hasSeparator = lines.some((line) =>
    /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line),
  );
  return hasRow && hasSeparator;
};

const markdownBlockSignals = [
  /^\s{0,3}#{1,6}\s+\S/,
  /^\s{0,3}>\s+\S/,
  /^\s{0,3}> \[![^\]]+\]/,
  /^\s{0,3}(?:[-*+])\s+\S/,
  /^\s{0,3}\d+\.\s+\S/,
  /^\s{0,3}-\s\[(?: |x|X)\]\s+\S/,
  /^\s{0,3}(?:`{3,}|~{3,})\s*$/,
  /^\s{0,3}(?:---+|\*\*\*+|___+)\s*$/,
  /!\[[^\]]*]\([^)]+\)/,
  /\[[^\]]+]\([^)]+\)/,
  /\[\[[^\]]+\]\]/,
  /`[^`\n]+`/,
];

export const isMarkdownLikePlainText = (text: string): boolean => {
  if (!text.trim()) {
    return false;
  }

  if (hasTableStructure(text)) {
    return true;
  }

  const lines = text.split(/\r?\n/);
  return lines.some((line) => markdownBlockSignals.some((pattern) => pattern.test(line)));
};

export const markdownPastePolicy = ({
  markdownText,
  plainText,
  htmlText,
}: MarkdownPasteClipboardSnapshot): MarkdownPasteDecision => {
  if (hasVisibleText(markdownText)) {
    return {
      shouldIntercept: true,
      shouldAllowDefault: false,
      insertMarkdown: markdownText ?? '',
      source: 'text/markdown',
      reason: 'explicit-markdown',
    };
  }

  if (hasVisibleText(htmlText)) {
    return {
      shouldIntercept: false,
      shouldAllowDefault: true,
      insertMarkdown: null,
      source: null,
      reason: 'html-path-allowed',
    };
  }

  if (hasVisibleText(plainText) && isMarkdownLikePlainText(plainText ?? '')) {
    return {
      shouldIntercept: true,
      shouldAllowDefault: false,
      insertMarkdown: plainText ?? '',
      source: 'text/plain',
      reason: 'markdown-like-plain-text',
    };
  }

  return {
    shouldIntercept: false,
    shouldAllowDefault: true,
    insertMarkdown: null,
    source: null,
    reason: hasVisibleText(plainText) ? 'plain-text-not-markdown-like' : 'empty-clipboard',
  };
};

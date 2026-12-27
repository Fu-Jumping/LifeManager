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
  // 支持单列表格与短横线分隔行（含 MDXEditor 自己导出的 `| --- |` / `| - |`）
  const hasSeparator = lines.some((line) =>
    /^\s*\|?(?:\s*:?-{1,}:?\s*\|)+\s*:?-{1,}:?\s*\|?\s*$/.test(line)
    || /^\s*\|\s*:?-{1,}:?\s*\|\s*$/.test(line),
  );
  return hasRow && hasSeparator;
};

const markdownBlockSignals = [
  /^\s{0,3}#{1,6}\s+\S/,
  /^\s{0,3}>\s+\S/,
  /^\s{0,3}>\s*\[![^\]]+\]/,
  /^\s{0,3}(?:[-*+])\s+\S/,
  /^\s{0,3}\d+\.\s+\S/,
  /^\s{0,3}[-*+]\s\[(?: |x|X)\]\s*\S*/,
  /^\s{0,3}(?:`{3,}|~{3,})(?:[^\n`~]*)$/,
  /^\s{0,3}(?:---+|\*\*\*+|___+)\s*$/,
  /^\s{0,3}:::[A-Za-z]/,
  /!\[[^\]]*]\([^)]+\)/,
  /\[[^\]]+]\([^)]+\)/,
  /\[\[[^\]]+\]\]/,
  /`[^`\n]+`/,
  /\*\*[^*\n]+\*\*/,
  /__[^_\n]+__/,
  /~~[^~\n]+~~/,
  /==[^=\n]+==/,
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

  // MD-11: VS Code / Cursor / GitHub 复制常同时携带 text/html 与 Markdown text/plain；
  // 当纯文本本身具有明确 Markdown 结构时优先按纯 Markdown 解析，避免粘进异色 HTML 底块。
  if (hasVisibleText(plainText) && isMarkdownLikePlainText(plainText ?? '')) {
    return {
      shouldIntercept: true,
      shouldAllowDefault: false,
      insertMarkdown: plainText ?? '',
      source: 'text/plain',
      reason: 'markdown-like-plain-text',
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

  return {
    shouldIntercept: false,
    shouldAllowDefault: true,
    insertMarkdown: null,
    source: null,
    reason: hasVisibleText(plainText) ? 'plain-text-not-markdown-like' : 'empty-clipboard',
  };
};

const NAMED_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
};

export const decodeCommonHtmlEntities = (input: string): string => (
  String(input ?? '').replace(/&(?:amp|lt|gt|quot|#39|apos|nbsp);|&#(\d+);|&#x([0-9a-fA-F]+);/g, (match, dec, hex) => {
    if (NAMED_ENTITIES[match] !== undefined) {
      return NAMED_ENTITIES[match];
    }
    if (dec) {
      const code = Number.parseInt(dec, 10);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)) {
        return String.fromCodePoint(code);
      }
    }
    if (hex) {
      const code = Number.parseInt(hex, 16);
      if (Number.isFinite(code) && code > 0 && code <= 0x10ffff && (code < 0xd800 || code > 0xdfff)) {
        return String.fromCodePoint(code);
      }
    }
    return match;
  })
);

const YAML_FRONTMATTER_BLOCK_RE = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

export const isYamlFrontmatterKeyLine = (line: string): boolean => (
  /^[^:\s#][^:]*:(?:\s|$)/.test(line)
  || /^["'][^"']+["']\s*:/.test(line)
);

export const isYamlFrontmatterCandidateLine = (line: string): boolean => {
  if (!line.trim()) {
    return true;
  }
  if (/^ {0,3}#{2,6}\s/.test(line)) {
    return false;
  }
  return (
    /^\s+/.test(line)
    || /^\s*#/.test(line)
    || isYamlFrontmatterKeyLine(line)
    || /^-\s*(?:\S.*)?$/.test(line)
  );
};

export const isYamlFrontmatterLines = (lines: string[]): boolean => (
  lines.length > 0
  && lines.some((line) => isYamlFrontmatterKeyLine(line))
  && lines.every((line) => isYamlFrontmatterCandidateLine(line))
);

export const stripYamlFrontmatter = (input: string): string => {
  const source = String(input ?? '');
  const match = YAML_FRONTMATTER_BLOCK_RE.exec(source);
  if (!match) return source;
  const yamlContent = match[1] ?? '';
  if (!yamlContent.trim()) return source;
  const lines = yamlContent.split(/\r?\n/);
  if (!isYamlFrontmatterLines(lines)) return source;
  return source.slice(match[0].length);
};

const stripFrontmatter = (input: string): string => stripYamlFrontmatter(input);

const stripInlineMarkdownSyntax = (input: string): string => {
  let text = input;
  // 图片：保留 alt 文本，空 alt 显示可读占位（支持路径内配对括号如 photo_(1).png）
  text = text.replace(/!\[([^\]]*)\]\((?:[^()\\]|\\.|(?:\([^)]*\)))*\)/g, (_m, alt: string) => {
    const cleanAlt = alt.trim();
    return cleanAlt ? `[图片：${cleanAlt}]` : '[图片]';
  });
  // 行内链接：保留显示文本
  text = text.replace(/\[([^\]]+)\]\((?:[^()\\]|\\.|(?:\([^)]*\)))*\)/g, '$1');
  // 双向链接：[[目标|别名]] 或 [[目标]]
  text = text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_m, target: string, alias?: string) => (
    (alias ?? target).trim()
  ));
  // 行内代码：保留内容
  text = text.replace(/(`+)([^`]+?)\1/g, '$2');
  // HTML 标签（如 <br>、<mark> 等）
  text = text.replace(/<br\s*\/?>/gi, ' ');
  text = text.replace(/<\/?[a-zA-Z][a-zA-Z0-9:-]*(?:\s[^<>]*)?>/g, '');
  // 粗体、斜体、删除线、高亮
  text = text.replace(/(\*\*\*|___)(.+?)\1/g, '$2');
  text = text.replace(/(\*\*|__)(.+?)\1/g, '$2');
  text = text.replace(/~~(.+?)~~/g, '$1');
  text = text.replace(/==(.+?)==/g, '$1');
  text = text.replace(/(?<!\\)\*([^*\n]+?)(?<!\\)\*/g, '$1');
  text = text.replace(/(?<![\w\\])_([^_\n]+?)_(?!\w)/g, '$1');
  // 常见转义符号还原
  text = text.replace(/\\([\\`*_{}[\]()#+\-.!~<>|&=$])/g, '$1');
  // 常见 HTML 实体还原
  text = decodeCommonHtmlEntities(text);
  return text;
};

/**
 * 将 Markdown 文本剥离为面向用户展示的纯文本摘要（任务表、看板、记忆卡片、检索摘录、专注记录等共用）。
 */
export const stripMarkdownToPlainText = (
  markdown: string | null | undefined,
  options: { preserveLineBreaks?: boolean } = {},
): string => {
  if (!markdown) return '';
  const withoutFrontmatter = stripFrontmatter(String(markdown));
  const rawLines = withoutFrontmatter.split(/\r?\n/);
  const outputLines: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      const marker = fenceMatch[1]!;
      const char = marker[0]!;
      const len = marker.length;
      if (!inFence) {
        inFence = true;
        fenceChar = char;
        fenceLen = len;
        continue;
      }
      if (char === fenceChar && len >= fenceLen && trimmed.slice(len).trim().length === 0) {
        inFence = false;
        continue;
      }
    }

    if (inFence) {
      const codeLine = trimmed;
      if (codeLine) {
        outputLines.push(codeLine);
      }
      continue;
    }

    if (!trimmed) {
      continue;
    }

    // 分割线
    if (/^(?:[-*_]\s*){3,}$/.test(trimmed)) {
      continue;
    }

    // 表格分隔行
    if (/^\|?[\s:-]+\|[\s|:-]*$/.test(trimmed) && trimmed.includes('-')) {
      continue;
    }

    // 表格数据行
    if (trimmed.includes('|') && /^\s*\|?.+\|.+\|?\s*$/.test(trimmed)) {
      const cells = trimmed
        .replace(/^\|/, '')
        .replace(/\|$/, '')
        .split('|')
        .map((cell) => stripInlineMarkdownSyntax(cell.trim()))
        .filter(Boolean);
      if (cells.length > 0) {
        outputLines.push(cells.join(' · '));
      }
      continue;
    }

    let line = trimmed;
    // 剥离引用前缀
    line = line.replace(/^(?:>\s*)+/, '');
    // 剥离 Callout 标记
    if (/^\[![A-Za-z-]+\]\s*$/.test(line)) {
      continue;
    }
    // 剥离 ATX 标题
    line = line.replace(/^#{1,6}\s+/, '');
    // 剥离任务清单 / 无序 / 有序列表前缀
    line = line.replace(/^[-*+]\s+\[[ xX]\]\s*/, '');
    line = line.replace(/^[-*+]\s+/, '');
    line = line.replace(/^\d+[.)]\s+/, '');

    const stripped = stripInlineMarkdownSyntax(line).replace(/\s+/g, ' ').trim();
    if (stripped) {
      outputLines.push(stripped);
    }
  }

  if (options.preserveLineBreaks) {
    return outputLines.join('\n').trim();
  }
  return outputLines.join(' ').replace(/\s+/g, ' ').trim();
};

/**
 * 统计剥离 Markdown 语法标记后的真实可见正文字符数（不计入空白符、图片 URL 或 base64 编码）。
 */
export const countMarkdownVisibleChars = (markdown: string | null | undefined): number => {
  const plain = stripMarkdownToPlainText(markdown);
  if (!plain) return 0;
  // 去掉所有空白符后按 Unicode 码点计数（避免 emoji 代理对算作 2 字）
  const compact = plain.replace(/\s+/g, '').replace(/\[图片(?:：[^\]]*)?\]/g, '');
  return Array.from(compact).length;
};

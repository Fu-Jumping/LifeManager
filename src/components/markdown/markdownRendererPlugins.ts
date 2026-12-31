import React from 'react';
import * as mdxEditorModule from '@mdxeditor/editor';
import {
  AdmonitionDirectiveDescriptor,
  codeBlockPlugin,
  codeMirrorPlugin,
  directivesPlugin,
  frontmatterPlugin,
  headingsPlugin,
  imagePlugin,
  linkDialogPlugin,
  linkPlugin,
  listsPlugin,
  quotePlugin,
  tablePlugin,
  thematicBreakPlugin,
  type CodeBlockEditorDescriptor,
  type CodeBlockEditorProps,
} from '@mdxeditor/editor';
import { notesCodeMirrorExtensions } from '../../pages/Notes/components/Editor/notesCodeMirrorExtensions';
import { createLocalImagePreviewHandler } from './localImagePreview';
import { isSafeExternalLinkUrl, type LocalMediaResolveOptions } from '../../utils/urlUtils';
import { isYamlFrontmatterLines } from '../../utils/markdownPlainText';

export const markdownCodeBlockLanguages: Record<string, string> = {
  '': 'Plain text',
  txt: 'Plain text',
  text: 'Plain text',
  plaintext: 'Plain text',
  plain: 'Plain text',
  ts: 'TypeScript',
  typescript: 'TypeScript',
  mts: 'TypeScript',
  cts: 'TypeScript',
  tsx: 'TSX',
  js: 'JavaScript',
  javascript: 'JavaScript',
  mjs: 'JavaScript',
  cjs: 'JavaScript',
  jsx: 'JSX',
  json: 'JSON',
  jsonc: 'JSONC',
  json5: 'JSON5',
  md: 'Markdown',
  markdown: 'Markdown',
  mdx: 'MDX',
  css: 'CSS',
  scss: 'SCSS',
  sass: 'Sass',
  less: 'Less',
  html: 'HTML',
  htm: 'HTML',
  xml: 'XML',
  svg: 'SVG',
  vue: 'Vue',
  svelte: 'Svelte',
  bash: 'Bash',
  sh: 'Shell',
  shell: 'Shell',
  zsh: 'Zsh',
  fish: 'Fish',
  powershell: 'PowerShell',
  ps1: 'PowerShell',
  pwsh: 'PowerShell',
  bat: 'Batch',
  cmd: 'CMD',
  sql: 'SQL',
  mysql: 'MySQL',
  postgres: 'PostgreSQL',
  postgresql: 'PostgreSQL',
  sqlite: 'SQLite',
  yaml: 'YAML',
  yml: 'YAML',
  toml: 'TOML',
  ini: 'INI',
  cfg: 'Config',
  conf: 'Config',
  env: 'Env',
  properties: 'Properties',
  py: 'Python',
  python: 'Python',
  java: 'Java',
  cpp: 'C++',
  cc: 'C++',
  cxx: 'C++',
  hpp: 'C++ Header',
  c: 'C',
  h: 'C Header',
  cs: 'C#',
  csharp: 'C#',
  dotnet: 'C#',
  go: 'Go',
  golang: 'Go',
  rs: 'Rust',
  rust: 'Rust',
  php: 'PHP',
  rb: 'Ruby',
  ruby: 'Ruby',
  swift: 'Swift',
  kt: 'Kotlin',
  kotlin: 'Kotlin',
  kts: 'Kotlin',
  dockerfile: 'Dockerfile',
  docker: 'Dockerfile',
  makefile: 'Makefile',
  make: 'Makefile',
  cmake: 'CMake',
  diff: 'Diff',
  patch: 'Patch',
  log: 'Log',
  mermaid: 'Mermaid',
  latex: 'LaTeX',
  tex: 'TeX',
  math: 'Math',
  graphql: 'GraphQL',
  gql: 'GraphQL',
  r: 'R',
  lua: 'Lua',
  perl: 'Perl',
  scala: 'Scala',
  dart: 'Dart',
  elixir: 'Elixir',
  erlang: 'Erlang',
  haskell: 'Haskell',
  zig: 'Zig',
  nix: 'Nix',
  http: 'HTTP',
  nginx: 'Nginx',
  prisma: 'Prisma',
  proto: 'Protobuf',
  protobuf: 'Protobuf',
  csv: 'CSV',
  tsv: 'TSV',
  regex: 'Regex',
  asm: 'Assembly',
  assembly: 'Assembly',
  wasm: 'WebAssembly',
  clojure: 'Clojure',
  fsharp: 'F#',
  groovy: 'Groovy',
  objc: 'Objective-C',
  'objective-c': 'Objective-C',
  solidity: 'Solidity',
  terraform: 'Terraform',
  hcl: 'HCL',
};

export const DEFAULT_MDX_TO_MARKDOWN_OPTIONS = {
  bullet: '-' as const,
  listItemIndent: 'one' as const,
  rule: '-' as const,
  emphasis: '*' as const,
  strong: '*' as const,
  fence: '`' as const,
};

interface CodeBlockContextLike {
  setCode?: (code: string) => void;
  lexicalNode?: {
    remove?: () => void;
    getLanguage?: () => string;
  };
  parentEditor?: {
    update?: (fn: () => void) => void;
  };
}

const resolveUseCodeBlockEditorContext = (): (() => CodeBlockContextLike) => {
  const fn = (mdxEditorModule as { useCodeBlockEditorContext?: () => CodeBlockContextLike })
    .useCodeBlockEditorContext;
  return typeof fn === 'function' ? fn : () => ({});
};

export const createFallbackCodeBlockEditorDescriptor = (
  options: { readOnly?: boolean } = {},
): CodeBlockEditorDescriptor => {
  const FallbackEditor: React.FC<CodeBlockEditorProps> = ({ code, language, meta }) => {
    const useContextFn = resolveUseCodeBlockEditorContext();
    const ctx = useContextFn();
    const displayLang = (language ?? '').trim() || 'text';
    const displayMeta = (meta ?? '').trim();
    const readOnly = options.readOnly === true || !ctx.setCode;

    return React.createElement(
      'div',
      {
        className: 'lm-fallback-codeblock',
        'data-code-lang': displayLang,
        'data-code-meta': displayMeta || undefined,
      },
      React.createElement(
        'div',
        { className: 'lm-fallback-codeblock__header' },
        React.createElement('span', { className: 'lm-fallback-codeblock__lang' }, displayLang),
        displayMeta
          ? React.createElement('span', { className: 'lm-fallback-codeblock__meta' }, displayMeta)
          : null,
      ),
      readOnly
        ? React.createElement(
            'pre',
            { className: 'lm-fallback-codeblock__pre' },
            React.createElement('code', null, code),
          )
        : React.createElement('textarea', {
            className: 'lm-fallback-codeblock__textarea',
            value: code,
            spellCheck: false,
            rows: Math.max(2, code.split('\n').length),
            'aria-label': `代码块（${displayLang}）`,
            onChange: (event: React.ChangeEvent<HTMLTextAreaElement>) => {
              ctx.setCode?.(event.target.value);
            },
            onKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
              event.stopPropagation();
            },
          }),
    );
  };

  return {
    priority: -10,
    match: () => true,
    Editor: FallbackEditor,
  };
};

/**
 * 低优先级兜底代码块描述符（MD-02）：
 * 承接大写语言、未知语言别名、带 meta 信息的代码围栏，防止 MDXEditor 抛出 UnrecognizedMarkdownConstructError，
 * 并完整保留原始 language 与 meta 字段。
 */
export const fallbackCodeBlockEditorDescriptor: CodeBlockEditorDescriptor =
  createFallbackCodeBlockEditorDescriptor({ readOnly: false });

const readOnlyFallbackCodeBlockEditorDescriptor: CodeBlockEditorDescriptor =
  createFallbackCodeBlockEditorDescriptor({ readOnly: true });

export interface ParsedFrontmatterResult {
  hasFrontmatter: boolean;
  rawBlock: string;
  yamlContent: string;
  body: string;
  isValidYamlObject: boolean;
  entries: Array<{ key: string; value: string }>;
  error: string | null;
}

const FRONTMATTER_BLOCK_RE = /^(\uFEFF?)---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(\r?\n|$)/;

const stripInlineYamlComment = (value: string): string => {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    if (ch === '\\' && quote === '"' && i + 1 < value.length) {
      i += 1;
      continue;
    }
    if (ch === '"' || ch === "'") {
      if (!quote) quote = ch;
      else if (quote === ch) quote = null;
      continue;
    }
    if (ch === '#' && !quote && (i === 0 || /\s/.test(value[i - 1]!))) {
      return value.slice(0, i).trimEnd();
    }
  }
  return value.trimEnd();
};

const hasUnescapedInnerColon = (unquotedValue: string): boolean => {
  const trimmed = unquotedValue.trim();
  if (!trimmed || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    return false;
  }
  // 与 js-yaml 一致：未加引号的标量值内若出现 `: ` 或结尾 `:`，会在 FrontmatterEditor 中抛出 YAMLException
  return /:\s|:$/.test(trimmed);
};

const parseStrictFrontmatterEntries = (
  yamlContent: string,
): { ok: true; entries: Array<{ key: string; value: string }> } | { ok: false; error: string } => {
  const lines = yamlContent.split(/\r?\n/);
  const entries: Array<{ key: string; value: string }> = [];
  let activeKey: string | null = null;
  let activeItems: string[] = [];

  const flushActiveList = () => {
    if (activeKey !== null) {
      entries.push({ key: activeKey, value: activeItems.join(', ') });
      activeKey = null;
      activeItems = [];
    }
  };

  for (const rawLine of lines) {
    const stripped = stripInlineYamlComment(rawLine).trimEnd();
    if (!stripped.trim()) {
      continue;
    }

    const listMatch = /^[ \t]+-[ \t]+(.*)$/.exec(stripped);
    if (listMatch) {
      if (activeKey === null) {
        return { ok: false, error: '属性头顶层不是键值对映射' };
      }
      const itemVal = listMatch[1]!.trim();
      activeItems.push(itemVal.replace(/^(['"])(.*)\1$/, '$2'));
      continue;
    }

    if (/^[ \t]*-[ \t]+/.test(stripped)) {
      return { ok: false, error: '属性头是数组而非键值对' };
    }

    if (/^[ \t]+/.test(stripped)) {
      if (activeKey === null) {
        return { ok: false, error: '属性头缩进格式异常' };
      }
      activeItems.push(stripped.trim());
      continue;
    }

    flushActiveList();

    const kvMatch = /^([A-Za-z0-9_.\u4e00-\u9fa5-]+|"[^"]+"|'[^']+')[ \t]*:(.*)$/.exec(stripped);
    if (!kvMatch) {
      return { ok: false, error: `无法解析属性头行：${stripped.trim()}` };
    }
    const key = kvMatch[1]!.replace(/^(['"])(.*)\1$/, '$2');
    const rawValue = (kvMatch[2] ?? '').trim();

    if (!rawValue) {
      activeKey = key;
      activeItems = [];
      continue;
    }

    if (
      (rawValue.startsWith('"') && (!rawValue.endsWith('"') || rawValue.length < 2))
      || (rawValue.startsWith("'") && (!rawValue.endsWith("'") || rawValue.length < 2))
    ) {
      return { ok: false, error: `属性头引号未闭合：${key}` };
    }

    const isQuoted =
      (rawValue.startsWith('"') && rawValue.endsWith('"'))
      || (rawValue.startsWith("'") && rawValue.endsWith("'"));
    if (!isQuoted && hasUnescapedInnerColon(rawValue)) {
      return { ok: false, error: `属性头值包含未转义冒号：${key}` };
    }

    const cleanVal = isQuoted
      ? rawValue.slice(1, -1)
      : rawValue.startsWith('[') && rawValue.endsWith(']')
        ? rawValue.slice(1, -1).split(',').map((s) => s.trim().replace(/^(['"])(.*)\1$/, '$2')).filter(Boolean).join(', ')
        : rawValue;
    entries.push({ key, value: cleanVal });
  }

  flushActiveList();
  if (entries.length === 0) {
    return { ok: false, error: '属性头仅包含注释或为空' };
  }
  return { ok: true, entries };
};

export const splitMarkdownFrontmatter = (markdown: string): ParsedFrontmatterResult => {
  const source = String(markdown ?? '');
  const match = FRONTMATTER_BLOCK_RE.exec(source);
  if (!match) {
    return {
      hasFrontmatter: false,
      rawBlock: '',
      yamlContent: '',
      body: source,
      isValidYamlObject: false,
      entries: [],
      error: null,
    };
  }
  const rawBlock = match[0];
  const yamlContent = match[2] ?? '';
  const body = source.slice(rawBlock.length);

  if (!yamlContent.trim()) {
    return {
      hasFrontmatter: false,
      rawBlock: '',
      yamlContent: '',
      body: source,
      isValidYamlObject: false,
      entries: [],
      error: null,
    };
  }

  const lines = yamlContent.split(/\r?\n/);
  if (!isYamlFrontmatterLines(lines)) {
    return {
      hasFrontmatter: false,
      rawBlock: '',
      yamlContent: '',
      body: source,
      isValidYamlObject: false,
      entries: [],
      error: null,
    };
  }

  const parsed = parseStrictFrontmatterEntries(yamlContent);
  if (!parsed.ok) {
    return {
      hasFrontmatter: true,
      rawBlock,
      yamlContent,
      body,
      isValidYamlObject: false,
      entries: [],
      error: parsed.error,
    };
  }

  return {
    hasFrontmatter: true,
    rawBlock,
    yamlContent,
    body,
    isValidYamlObject: true,
    entries: parsed.entries,
    error: null,
  };
};

const KNOWN_ADMONITION_TYPES = new Set(['note', 'tip', 'info', 'caution', 'danger']);
const SAFE_HTML_TAGS = new Set([
  'a', 'abbr', 'b', 'blockquote', 'br', 'code', 'del', 'details', 'div', 'em',
  'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'i', 'img', 'ins', 'kbd', 'li',
  'mark', 'ol', 'p', 'pre', 'q', 's', 'small', 'source', 'span', 'strong',
  'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'tfoot', 'th', 'thead',
  'tr', 'u', 'ul', 'wbr', 'figure', 'figcaption',
]);
const VOID_HTML_TAGS = new Set(['br', 'hr', 'img', 'wbr', 'source']);

const COMMENT_SENTINEL_ESC = '\uE000';
const COMMENT_SENTINEL_ESC_ENCODED = '\uE000\uE002';
const COMMENT_OPEN_SENTINEL = '\uE000LM_HTML_COMMENT_OPEN\uE001';
const COMMENT_CLOSE_SENTINEL = '\uE000LM_HTML_COMMENT_CLOSE\uE001';

const HTML_TAG_NAMES_KEEP_ESCAPED = new Set([
  ...SAFE_HTML_TAGS,
  'script', 'style', 'iframe', 'object', 'embed', 'applet', 'svg', 'math',
  'form', 'input', 'button', 'textarea', 'select', 'option', 'link', 'meta',
  'base', 'frame', 'frameset', 'noscript', 'template', 'audio', 'video',
  'canvas', 'portal', 'dialog', 'marquee', 'body', 'head', 'html', 'title',
  'section', 'article', 'nav', 'header', 'footer', 'main', 'aside', 'label',
  'fieldset', 'legend', 'datalist', 'output', 'progress', 'meter', 'path',
  'rect', 'circle', 'g', 'defs', 'use', 'foreignobject',
]);

const escapeMathForMdx = (expr: string): string => (
  expr.replace(/\\([{}&[\]*_^<>])/g, (_m, ch: string) => {
    if (ch === '_' || ch === '*' || ch === '[' || ch === '<') {
      return `\\\\\\${ch}`;
    }
    return `\\\\${ch}`;
  })
);

import { transformMarkdownOutsideCode } from '../../utils/htmlSanitize';

const restoreMathFromMdx = (expr: string): string => (
  expr
    .replace(/\\\\\\([_*[<])/g, '\\$1')
    .replace(/\\\\([{}&\]^>])/g, '\\$1')
);

const isEscapedDollarAt = (text: string, index: number): boolean => {
  let slashCount = 0;
  for (let i = index - 1; i >= 0 && text[i] === '\\'; i -= 1) {
    slashCount += 1;
  }
  return slashCount % 2 === 1;
};

const protectMathSegments = (
  segment: string,
  transformer: (expr: string) => string,
): { text: string; slots: string[] } => {
  if (!segment.includes('$')) {
    return { text: segment, slots: [] };
  }
  const slots: string[] = [];
  const stash = (open: string, expr: string, close: string): string => {
    const idx = slots.length;
    slots.push(`${open}${transformer(expr)}${close}`);
    return `\uE000LM_MATH_${idx}\uE001`;
  };

  let out = '';
  let i = 0;
  const len = segment.length;
  while (i < len) {
    const dollarIdx = segment.indexOf('$', i);
    if (dollarIdx < 0) {
      out += segment.slice(i);
      break;
    }
    if (dollarIdx > i) {
      out += segment.slice(i, dollarIdx);
    }
    if (isEscapedDollarAt(segment, dollarIdx)) {
      if (segment[dollarIdx + 1] === '$') {
        out += '$$';
        i = dollarIdx + 2;
      } else {
        out += '$';
        i = dollarIdx + 1;
      }
      continue;
    }
    if (segment[dollarIdx + 1] === '$') {
      let closeIdx = -1;
      let scan = dollarIdx + 2;
      while (scan < len - 1) {
        const nextPair = segment.indexOf('$$', scan);
        if (nextPair < 0) break;
        if (!isEscapedDollarAt(segment, nextPair)) {
          closeIdx = nextPair;
          break;
        }
        scan = nextPair + 1;
      }
      if (closeIdx > dollarIdx + 2 && segment.slice(dollarIdx + 2, closeIdx).trim().length > 0) {
        out += stash('$$', segment.slice(dollarIdx + 2, closeIdx), '$$');
        i = closeIdx + 2;
        continue;
      }
      out += '$$';
      i = dollarIdx + 2;
      continue;
    }

    // Inline math `$...$`: single line, skip escaped `\$`, allow trailing even-backslash `\\$`.
    let closeIdx = -1;
    for (let j = dollarIdx + 1; j < len; j += 1) {
      const ch = segment[j];
      if (ch === '\n' || ch === '\r') break;
      if (ch === '$' && !isEscapedDollarAt(segment, j)) {
        if (segment[j + 1] === '$') break;
        closeIdx = j;
        break;
      }
    }
    if (closeIdx > dollarIdx + 1) {
      const expr = segment.slice(dollarIdx + 1, closeIdx);
      const nextChar = segment[closeIdx + 1] ?? '';
      if (!/^\s|\s$/.test(expr) && !/\d/.test(nextChar)) {
        out += stash('$', expr, '$');
        i = closeIdx + 1;
        continue;
      }
    }

    out += '$';
    i = dollarIdx + 1;
  }

  return { text: out, slots };
};

const unprotectMathSegments = (text: string, slots: string[]): string => (
  text.replace(/\uE000LM_MATH_(\d+)\uE001/g, (_m, rawIdx: string) => (
    slots[Number(rawIdx)] ?? ''
  ))
);

const encodeRelativeImageUrlForMdx = (rawUrl: string): string => {
  const trimmed = rawUrl.trim();
  if (!trimmed) return trimmed;
  if (/^(?:https?:|data:|blob:|lifemanager-file:|file:|mailto:|#)/i.test(trimmed)) {
    return trimmed;
  }
  const normalizedSlashes = trimmed.replace(/\\/g, '/');
  return normalizedSlashes.replace(/ /g, '%20');
};

const normalizeNonCodeInlineAndTags = (
  segment: string,
  preserveComments: boolean,
): string => {
  // 1. 先转义字面哨兵字符，再保护（编辑态）或剥离（阅读/导出态）HTML 注释 <!-- ... -->。
  let out = preserveComments
    ? segment
        .replaceAll(COMMENT_SENTINEL_ESC, COMMENT_SENTINEL_ESC_ENCODED)
        .replace(/<!--([\s\S]*?)-->/g, `${COMMENT_OPEN_SENTINEL}$1${COMMENT_CLOSE_SENTINEL}`)
    : segment.replace(/<!--[\s\S]*?-->/g, '');

  // 1b. 保护 LaTeX 公式中的合法反斜杠转义（\{ \} \_ \& \[ \] \* \^ \< \>），避免 CommonMark 吞掉反斜杠。
  const protectedMath = protectMathSegments(out, escapeMathForMdx);
  out = protectedMath.text;

  // 2. 自动链接 <https://...> / <http://...> / <mailto:...> -> [url](url)
  out = out.replace(/<((?:https?:\/\/|mailto:)[^\s<>]+)>/gi, (_m, url: string) => {
    const label = url.replace(/^mailto:/i, '');
    return `[${label}](${url})`;
  });

  // 3. 规范化 Markdown 图片中的 Windows 反斜杠与未编码空格
  out = out.replace(/!\[([^\]]*)\]\(([^)\n]+)\)/g, (_m, alt: string, rawInner: string) => {
    const inner = rawInner.trim();
    if (inner.startsWith('<') && inner.endsWith('>')) {
      const target = encodeRelativeImageUrlForMdx(inner.slice(1, -1));
      return `![${alt}](${target})`;
    }
    const titleMatch = /^(.+?)\s+("[^"]*"|'[^']*')$/.exec(inner);
    if (titleMatch) {
      return `![${alt}](${encodeRelativeImageUrlForMdx(titleMatch[1]!)} ${titleMatch[2]})`;
    }
    return `![${alt}](${encodeRelativeImageUrlForMdx(inner)})`;
  });

  // 4. 规范化 HTML5 自闭合标签 (<br>, <hr>, <img ...>) 并转义非白名单裸尖括号（Array<T>、<待办>、x<10）
  // 预索引每种闭合标签的最后出现位置，避免重复 slice 与正则回溯（O(N)）
  const lastCloseIndexByTag = new Map<string, number>();
  const closeScanRe = /<\/([A-Za-z][A-Za-z0-9:-]*)\s*>/g;
  let closeScanMatch: RegExpExecArray | null;
  while ((closeScanMatch = closeScanRe.exec(out)) !== null) {
    lastCloseIndexByTag.set(closeScanMatch[1]!.toLowerCase(), closeScanMatch.index);
  }
  const tagAtCursorRe = /<(\/?)([A-Za-z][A-Za-z0-9:-]*)(\s[^<>]*?)?(\/?)>/y;

  let result = '';
  let i = 0;
  while (i < out.length) {
    const ch = out[i]!;
    if (ch === '\\' && i + 1 < out.length) {
      result += out.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (ch === '<') {
      const next = out[i + 1];
      if (!next || next === ' ') {
        result += '\\<';
        i += 1;
        continue;
      }
      // 检测完整 HTML 标签候选 <tag ...> 或 </tag>（sticky y 标志免除 out.slice(i)）
      tagAtCursorRe.lastIndex = i;
      const tagMatch = tagAtCursorRe.exec(out);
      if (tagMatch) {
        const isClosing = tagMatch[1] === '/';
        const tagName = tagMatch[2]!;
        const lower = tagName.toLowerCase();
        const rawAttrs = tagMatch[3] ?? '';
        const isSelfClosing = tagMatch[4] === '/';
        const fullMatch = tagMatch[0];

        if (SAFE_HTML_TAGS.has(lower)) {
          if (VOID_HTML_TAGS.has(lower)) {
            if (isClosing) {
              i += fullMatch.length;
              continue;
            }
            let cleanedAttrs = rawAttrs;
            if (lower === 'img') {
              cleanedAttrs = rawAttrs.replace(
                /(\bsrc\s*=\s*)(["'])([^"']+)\2/i,
                (_am, prefix: string, quote: string, srcVal: string) => (
                  `${prefix}${quote}${encodeRelativeImageUrlForMdx(srcVal)}${quote}`
                ),
              );
            }
            result += `<${lower}${cleanedAttrs}${isSelfClosing ? '/' : ' /'}>`;
            i += fullMatch.length;
            continue;
          }
          // 若是成对标签但文档片段内找不到对应闭合标签，则转义 `<` 避免严格 MDX JSX 崩溃。
          if (!isClosing && !isSelfClosing) {
            const lastCloseIdx = lastCloseIndexByTag.get(lower);
            if (lastCloseIdx === undefined || lastCloseIdx < i + fullMatch.length) {
              result += `\\<${out.slice(i + 1, i + fullMatch.length)}`;
              i += fullMatch.length;
              continue;
            }
          }
          result += fullMatch;
          i += fullMatch.length;
          continue;
        }
        // 非已知 HTML 标签（如 <T>, <Button>, <待办>）转义 `<`
        result += `\\<${fullMatch.slice(1)}`;
        i += fullMatch.length;
        continue;
      }

      // 如 <待办>、<姓名>、x<10 等无法匹配 ASCII 标签的裸尖括号
      result += '\\<';
      i += 1;
      continue;
    }
    result += ch;
    i += 1;
  }

  // 5. 对行首未知的 container directive（如 :::warning）安全降级为 :::caution 或普通文本，防止崩溃
  result = result.replace(/^([ \t]*:::)[ \t]*([A-Za-z][A-Za-z0-9_-]*)/gm, (_m, prefix: string, name: string) => {
    const lower = name.toLowerCase();
    if (KNOWN_ADMONITION_TYPES.has(lower)) {
      return `${prefix}${lower}`;
    }
    if (lower === 'warning' || lower === 'warn') {
      return `${prefix}caution`;
    }
    if (lower === 'error' || lower === 'important') {
      return `${prefix}danger`;
    }
    return `\\${prefix}${name}`;
  });

  return unprotectMathSegments(result, protectedMath.slots);
};

const transformOutsideCode = (
  markdown: string,
  transformer: (nonCodeSegment: string) => string,
): string => transformMarkdownOutsideCode(markdown, transformer);

const convertReferenceLinks = (markdown: string): string => {
  const refDefs = new Map<string, string>();
  const lines = markdown.split(/\r?\n/);
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  for (const line of lines) {
    const trimmed = line.trimStart();
    const fence = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceChar = fence[1]![0]!;
        fenceLen = fence[1]!.length;
      } else if (fence[1]![0] === fenceChar && fence[1]!.length >= fenceLen && trimmed.slice(fence[1]!.length).trim() === '') {
        inFence = false;
      }
      continue;
    }
    if (inFence) continue;
    const defMatch = /^\s{0,3}\[([^\]]+)\]:\s*<?([^\s>]+)>?(?:\s+["'][^"']*["'])?\s*$/.exec(line);
    if (defMatch) {
      refDefs.set(defMatch[1]!.trim().toLowerCase(), defMatch[2]!.trim());
    }
  }
  if (refDefs.size === 0) return markdown;
  return transformOutsideCode(markdown, (seg) => (
    seg.replace(/(!?)\[([^\]]+)\]\[([^\]]*)\]/g, (full, bang: string, label: string, ref: string) => {
      const key = (ref.trim() || label.trim()).toLowerCase();
      const target = refDefs.get(key);
      return target ? `${bang}[${label}](${target})` : full;
    })
  ));
};

/**
 * 送入 MDXEditor 前的兼容性预处理（MD-03 / MD-04 / MD-08）：
 * - 严格跳过围栏代码块与行内代码；
 * - 拦截畸形或仅含注释的 YAML Frontmatter，防止 FrontmatterEditor 崩溃；
 * - 保留 HTML 注释、转换自闭合 void 标签与自动链接、规范化 Windows 图片路径与空格；
 * - 转义裸尖括号与未知指令，防止严格 MDX 解析整篇崩溃。
 */
export const normalizeMarkdownForMdxEditor = (
  markdown: string,
  options: { preserveComments?: boolean; splitFrontmatter?: boolean } = {},
): string => {
  if (!markdown) return markdown;
  const preserveComments = options.preserveComments !== false;
  const shouldSplitFrontmatter = options.splitFrontmatter !== false;
  const fm = shouldSplitFrontmatter
    ? splitMarkdownFrontmatter(markdown)
    : {
        hasFrontmatter: false,
        rawBlock: '',
        yamlContent: '',
        body: markdown,
        isValidYamlObject: false,
        entries: [],
        error: null,
      };
  let workingBody = fm.body;
  let prefix = '';

  if (fm.hasFrontmatter) {
    if (fm.isValidYamlObject) {
      prefix = fm.rawBlock;
    } else {
      // 将畸形或纯注释 frontmatter 转义为安全保留区块，避免 FrontmatterEditor Object.entries 崩溃
      const safeYaml = fm.yamlContent.trimEnd();
      prefix = safeYaml
        ? `\`\`\`yaml lm-frontmatter\n${safeYaml}\n\`\`\`\n\n`
        : '';
    }
  }

  workingBody = convertReferenceLinks(workingBody);
  workingBody = transformOutsideCode(
    workingBody,
    (seg) => normalizeNonCodeInlineAndTags(seg, preserveComments),
  );
  return `${prefix}${workingBody}`;
};

const restoreNonCodeSegment = (segment: string): string => {
  let out = segment;

  // 1. 先保护数学公式，防止后续通用反斜杠清理误伤公式内的 \&、\=、\_、\{、\} 等语法。
  const protectedMath = protectMathSegments(out, restoreMathFromMdx);
  out = protectedMath.text;

  // 2. 还原无意义的过度转义符号（MD-06）
  // 链接/URL 内被误转义的 =、&、_
  out = out.replace(/\]\(([^)\n]+)\)/g, (_m, inner: string) => (
    `](${inner.replace(/\\([=&_~:])/g, '$1')})`
  ));

  // 双向链接 [[...]]
  out = out.replace(/\\\[\[([^\]]+?)\\\]\]/g, '[[$1]]');
  out = out.replace(/\[\[([^\]]+?)\\\]\]/g, '[[$1]]');
  out = out.replace(/\\\[\[([^\]]+?)\]\]/g, '[[$1]]');

  // Callout > [!NOTE]
  out = out.replace(/^([ \t]*>[ \t]*)\\\[!([A-Za-z-]+)\]/gm, '$1[!$2]');

  // 任务清单空项 / 勾选框被过度转义（如 * \[ ] 或 - \[ ] ）
  out = out.replace(/^([ \t]*)[*-][ \t]+\\\[([ xX])\]([ \t]*)/gm, '$1- [$2] ');

  // 还原 mdast-util-to-markdown 对用户刻意转义标签（如 \<script\>）的多重反斜杠
  out = out.replace(/\\\\\\</g, '\\<').replace(/\\\\>/g, '\\>');

  // 常见普通符号过度转义：=、&、~数字、间隔乘号、:emoji:
  out = out.replace(/\\([=&])/g, '$1');
  // 仅对非 HTML 标签且未配对显式 `\>` 的裸尖括号（如 Array\<string>、\<待办>、x \< 10）还原 `<`，
  // 保留用户刻意转义的 `\<script\>`、`\<img src=x\>`，防止被 sanitizeMarkdownHtml 误删。
  out = out.replace(/\\<(?!\/?[A-Za-z][A-Za-z0-9:-]*\b|[^>\n]*\\>)/g, '<');
  out = out.replace(/\\<(\/?)([A-Za-z][A-Za-z0-9:-]*)(?=[\s/>]|$)/g, (full, slash: string, tagName: string, offset: number, source: string) => {
    if (HTML_TAG_NAMES_KEEP_ESCAPED.has(tagName.toLowerCase())) {
      return full;
    }
    const rest = source.slice(offset + full.length);
    const closeIdx = rest.search(/\\?>|\n/);
    if (closeIdx >= 0 && rest.slice(closeIdx, closeIdx + 2) === '\\>') {
      return full;
    }
    return `<${slash}${tagName}`;
  });
  out = out.replace(/\\~(?=\d)/g, '~');
  out = out.replace(/(\s)\\\*(\s)/g, '$1*$2');
  out = out.replace(/\\:([a-zA-Z0-9_+-]+):/g, ':$1:');

  // 统一无序列表项前缀为 `- `（保护水平分割线）
  out = out.replace(/^([ \t]*)\*([ \t]+)(?!\*)/gm, '$1-$2');

  // 3. 还原数学公式与被保护的 HTML 注释，最后反转义字面哨兵字符。
  out = unprotectMathSegments(out, protectedMath.slots);
  out = out.replace(
    new RegExp(`${COMMENT_OPEN_SENTINEL}([\\s\\S]*?)${COMMENT_CLOSE_SENTINEL}`, 'g'),
    '<!--$1-->',
  );
  out = out.replaceAll(COMMENT_SENTINEL_ESC_ENCODED, COMMENT_SENTINEL_ESC);

  return out;
};

/**
 * MDXEditor 序列化后的还原后处理（MD-06）：
 * - 严格跳过围栏代码块与行内代码；
 * - 还原 HTML 注释、URL `=`/`&`、LaTeX 公式、`[[双链]]`、Callout、任务清单与裸尖括号；
 * - 消除 `mdast-util-to-markdown` 造成的过度反斜杠污染。
 */
export const restoreMarkdownAfterMdxSerialize = (markdown: string): string => {
  if (!markdown) return markdown;
  const restored = transformOutsideCode(markdown, restoreNonCodeSegment);
  // 还原畸形 frontmatter 保护围栏（若存在）
  return restored.replace(
    /^```yaml lm-frontmatter\r?\n([\s\S]*?)\r?\n```(?:\r?\n){1,2}/,
    '---\n$1\n---\n',
  );
};

export const createMarkdownReadPlugins = (
  getResolveOptions?: () => LocalMediaResolveOptions | undefined,
) => [
  headingsPlugin(),
  listsPlugin(),
  quotePlugin(),
  thematicBreakPlugin(),
  linkPlugin({ validateUrl: isSafeExternalLinkUrl }),
  linkDialogPlugin(),
  imagePlugin({ imagePreviewHandler: createLocalImagePreviewHandler(getResolveOptions) }),
  tablePlugin(),
  frontmatterPlugin(),
  codeBlockPlugin({
    defaultCodeBlockLanguage: 'txt',
    codeBlockEditorDescriptors: [readOnlyFallbackCodeBlockEditorDescriptor],
  }),
  codeMirrorPlugin({
    codeBlockLanguages: markdownCodeBlockLanguages,
    autoLoadLanguageSupport: true,
    codeMirrorExtensions: notesCodeMirrorExtensions,
  }),
  directivesPlugin({
    directiveDescriptors: [AdmonitionDirectiveDescriptor],
    escapeUnknownTextDirectives: true,
  }),
];

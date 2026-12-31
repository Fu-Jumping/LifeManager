import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as mdxEditorModule from '@mdxeditor/editor';
import { MDXEditor, type MDXEditorMethods } from '@mdxeditor/editor';
import '@mdxeditor/editor/style.css';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import './MarkdownReadRenderer.css';
import { useTheme } from '../../context/ThemeContext';
import { ensureLocalMediaAuthorized } from '../../services/mediaAuthorization';
import {
  createSafeMdxHtmlPlugin,
  decodeHtmlEntities,
  isSanitizableDomAttribute,
  sanitizeHtmlDomSubtrees,
  sanitizeHtmlDomTree,
  sanitizeMarkdownHtml,
} from '../../utils/htmlSanitize';
import {
  isSafeExternalLinkUrl,
  isSafeImageSrc,
  localMediaSourceToFilePath,
  resolveLocalMediaDisplayUrl,
  type LocalMediaResolveOptions,
} from '../../utils/urlUtils';
import {
  createMarkdownReadPlugins,
  DEFAULT_MDX_TO_MARKDOWN_OPTIONS,
  normalizeMarkdownForMdxEditor,
  splitMarkdownFrontmatter,
} from './markdownRendererPlugins';
import {
  extractExpectedSafeImageSources,
  isWhitespaceChar,
  parseSafeHtmlImgTagAt,
  scanMarkdownBracketTarget,
} from './markdownImageScan';

export type MarkdownReadDisplayMode = 'narrow' | 'wide';
export type MarkdownReadVariant = 'app' | 'export';

interface MarkdownReadRendererProps {
  markdown: string;
  baseDir?: string | null;
  rootDir?: string | null;
  requireRootDir?: boolean;
  displayMode?: MarkdownReadDisplayMode;
  variant?: MarkdownReadVariant;
  disableLazyImages?: boolean;
  className?: string;
  ariaLabel?: string;
  testId?: string;
  onRendered?: () => void;
}

interface FallbackState {
  markdown: string;
  error: string;
}

const EXPORT_IMAGE_TIMEOUT_MS = 5_000;
const EXPORT_DOM_SETTLE_MS = 80;
const EXPORT_MAX_WAIT_MS = 5_000;
const EMPTY_PROSE_FALLBACK_DELAY_MS = 120;

const PENDING_IMAGE_PLACEHOLDER_SELECTOR = [
  '[class*="imagePlaceholder"]',
  '[data-md-image-pending="true"]',
  '[data-image-placeholder="true"]',
].join(', ');

const MEANINGFUL_CONTENT_SELECTOR = [
  'img',
  'hr',
  'table',
  'pre',
  'code',
  '[data-editor-block-type]',
  '[data-lexical-decorator="true"]',
  '[class*="codeMirror"]',
  '.lm-fallback-codeblock',
  '.katex',
  '[class*="imagePlaceholder"]',
  '[data-md-image-pending="true"]',
  '[data-image-placeholder="true"]',
].join(', ');

const hasUnmountedCodeMirrorWrapper = (container: HTMLElement): boolean => (
  Array.from(container.querySelectorAll('[class*="codeMirrorWrapper"]'))
    .some((wrapper) => !wrapper.querySelector('.cm-content'))
);

const slugifyHeadingAnchor = (text: string): string => (
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
);

const scrollToAnchorInRoot = (root: HTMLElement, hash: string): boolean => {
  let targetId = hash.replace(/^#/, '');
  try {
    targetId = decodeURIComponent(targetId);
  } catch {
    // 保留原始锚点
  }
  const normalized = slugifyHeadingAnchor(targetId);
  if (!targetId && !normalized) return false;
  const headings = Array.from(root.querySelectorAll('h1, h2, h3, h4, h5, h6'));
  const target = headings.find((el) => (
    el.id === targetId || slugifyHeadingAnchor(el.textContent ?? '') === normalized
  ));
  if (target) {
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  }
  return false;
};

const MATH_SKIP_TAGS = new Set(['PRE', 'CODE', 'SCRIPT', 'STYLE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'BUTTON', 'A']);

const isLikelyInlineMathContent = (expr: string): boolean => {
  const trimmed = expr.trim();
  if (!trimmed || trimmed.includes('\n')) return false;
  // 排除价格如 $100 或开头/结尾有空格
  if (/^\s|\s$/.test(expr)) return false;
  if (/^\d+(?:[.,]\d+)?$/.test(trimmed)) return false;
  // 排除常见环境变量如 $HOME / $PATH
  if (/^[A-Z_][A-Z0-9_]*$/.test(trimmed)) return false;
  return true;
};

const renderKatexIntoSpan = (expr: string, displayMode: boolean): HTMLSpanElement => {
  const span = document.createElement('span');
  span.className = displayMode ? 'lm-katex-display' : 'lm-katex-inline';
  span.setAttribute('data-katex-rendered', 'true');
  try {
    katex.render(expr, span, {
      displayMode,
      throwOnError: false,
      strict: 'ignore',
      trust: false,
    });
  } catch {
    span.textContent = displayMode ? `$$${expr}$$` : `$${expr}$`;
  }
  return span;
};

const isEscapedByPrecedingBackslashes = (text: string, index: number): boolean => {
  let slashCount = 0;
  for (let pos = index - 1; pos >= 0 && text[pos] === '\\'; pos -= 1) {
    slashCount += 1;
  }
  return slashCount % 2 === 1;
};

const MATH_TOKEN_RE = /(\$\$[\s\S]+?\$\$|\$(?!\$)((?:\\[^\n]|[^$\\\n])+?)\$)/g;

const renderKatexMathInContainer = (root: HTMLElement): void => {
  const prose = root.querySelector<HTMLElement>('.markdown-read-prose');
  if (!prose || typeof document.createTreeWalker !== 'function') return;
  const walker = document.createTreeWalker(prose, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    const parent = current.parentElement;
    if (
      parent
      && !MATH_SKIP_TAGS.has(parent.tagName)
      && !parent.closest('.cm-editor, .lm-fallback-codeblock, .katex, [data-katex-rendered="true"], pre, code')
      && current.nodeValue
      && current.nodeValue.includes('$')
    ) {
      textNodes.push(current as Text);
    }
    current = walker.nextNode();
  }

  for (const node of textNodes) {
    const raw = node.nodeValue ?? '';
    MATH_TOKEN_RE.lastIndex = 0;
    let hasMatch = false;
    const frag = document.createDocumentFragment();
    let lastIndex = 0;
    let match: RegExpExecArray | null = MATH_TOKEN_RE.exec(raw);
    while (match !== null) {
      const full = match[0];
      const start = match.index;
      if (full.startsWith('$$') && full.endsWith('$$')) {
        const expr = full.slice(2, -2).trim();
        if (expr && !isEscapedByPrecedingBackslashes(raw, start)) {
          hasMatch = true;
          if (start > lastIndex) frag.appendChild(document.createTextNode(raw.slice(lastIndex, start)));
          frag.appendChild(renderKatexIntoSpan(expr, true));
          lastIndex = start + full.length;
        } else if (isEscapedByPrecedingBackslashes(raw, start)) {
          // 跳过被反斜杠转义的整个 `\$$`，避免第二个 `$` 误作为行内公式起点
          MATH_TOKEN_RE.lastIndex = start + 2;
        } else {
          // 空块 `$$   $$` 后若紧跟合法公式 `$$x+1$$`，从末尾 `$$` 起继续扫描
          MATH_TOKEN_RE.lastIndex = Math.max(start + 2, start + full.length - 2);
        }
      } else {
        const inner = match[2] ?? '';
        let matchedInline = false;
        if (isLikelyInlineMathContent(inner)) {
          const nextChar = raw[start + full.length] ?? '';
          if (
            !/\d/.test(nextChar)
            && !(start > 0 && raw[start - 1] === '$')
            && !isEscapedByPrecedingBackslashes(raw, start)
          ) {
            matchedInline = true;
            hasMatch = true;
            if (start > lastIndex) frag.appendChild(document.createTextNode(raw.slice(lastIndex, start)));
            frag.appendChild(renderKatexIntoSpan(inner, false));
            lastIndex = start + full.length;
          }
        }
        if (!matchedInline) {
          // 价格如 `$10 and $x+1$` 被误配为候选区间时，仅跳过首个 `$`，避免吞掉后续合法公式的起始 `$`
          MATH_TOKEN_RE.lastIndex = start + 1;
        }
      }
      match = MATH_TOKEN_RE.exec(raw);
    }
    if (hasMatch) {
      if (lastIndex < raw.length) {
        frag.appendChild(document.createTextNode(raw.slice(lastIndex)));
      }
      node.parentNode?.replaceChild(frag, node);
    }
  }
};

interface MdxReadErrorBoundaryProps {
  resetKey: string;
  onError: (message: string) => void;
  children: React.ReactNode;
}

interface MdxReadErrorBoundaryState {
  hasError: boolean;
}

class MdxReadErrorBoundary extends React.Component<
  MdxReadErrorBoundaryProps,
  MdxReadErrorBoundaryState
> {
  state: MdxReadErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): MdxReadErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: MdxReadErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  componentDidCatch(error: Error) {
    this.props.onError(error?.message || 'Markdown 渲染异常');
  }

  render() {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

const InlineKatex: React.FC<{ expr: string; displayMode?: boolean }> = ({ expr, displayMode = false }) => {
  const ref = useRef<HTMLSpanElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      katex.render(expr, el, {
        displayMode,
        throwOnError: false,
        strict: 'ignore',
        trust: false,
      });
    } catch {
      el.textContent = displayMode ? `$$${expr}$$` : `$${expr}$`;
    }
  }, [displayMode, expr]);
  return (
    <span
      ref={ref}
      className={displayMode ? 'lm-katex-display' : 'lm-katex-inline'}
      data-katex-rendered="true"
    />
  );
};

const parseMarkdownResourceUrl = (rawValue: string): URL | null => {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  try {
    return new URL(trimmed);
  } catch {
    return null;
  }
};

const isSafeLinkHref = (rawValue: string): boolean => isSafeExternalLinkUrl(rawValue);

interface FallbackMarkdownImageProps {
  src: string;
  alt: string;
  title?: string;
  width?: number;
  height?: number;
  isExportMode: boolean;
  mediaResolveOptions?: LocalMediaResolveOptions;
}

const FallbackMarkdownImage: React.FC<FallbackMarkdownImageProps> = ({
  src,
  alt,
  title,
  width,
  height,
  isExportMode,
  mediaResolveOptions,
}) => {
  const resolvedSrc = useMemo(
    () => resolveLocalMediaDisplayUrl(src, mediaResolveOptions),
    [mediaResolveOptions, src],
  );
  const safe = useMemo(() => isSafeImageSrc(resolvedSrc), [resolvedSrc]);
  const localFilePath = useMemo(
    () => localMediaSourceToFilePath(src, mediaResolveOptions),
    [mediaResolveOptions, src],
  );
  const needsAuth = Boolean(safe && localFilePath && typeof window !== 'undefined' && window.electronAPI?.authorizeMediaPaths);
  const [authorized, setAuthorized] = useState(!needsAuth);
  const [externalApproved, setExternalApproved] = useState(false);

  useEffect(() => {
    if (!needsAuth) {
      setAuthorized(true);
      return;
    }

    let disposed = false;
    setAuthorized(false);
    void ensureLocalMediaAuthorized([localFilePath ?? src])
      .catch(() => {
        // 授权失败时仍放行渲染，避免无限阻塞。
      })
      .finally(() => {
        if (!disposed) {
          setAuthorized(true);
        }
      });

    return () => {
      disposed = true;
    };
  }, [localFilePath, needsAuth, src]);

  if (!safe) {
    return <span>{alt || src}</span>;
  }

  if (!authorized) {
    return (
      <span
        data-md-image-pending="true"
        aria-label={alt || '正在加载图片'}
        style={{
          display: 'inline-block',
          minWidth: 48,
          minHeight: 24,
          color: 'var(--lm-paper-text-secondary, rgba(27, 28, 26, 0.7))',
        }}
      >
        {alt || '正在加载图片…'}
      </span>
    );
  }

  const isExternalHttpImage = /^https?:\/\//i.test(resolvedSrc);

  if (isExternalHttpImage && !isExportMode && !externalApproved) {
    return (
      <button
        type="button"
        data-md-external-image-gate="true"
        onClick={() => setExternalApproved(true)}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: 6,
          padding: '4px 10px',
          borderRadius: 6,
          border: '1px solid var(--lm-paper-line, rgba(27, 28, 26, 0.16))',
          background: 'var(--lm-paper-surface-subtle, rgba(27, 28, 26, 0.04))',
          color: 'var(--lm-paper-text-secondary, rgba(27, 28, 26, 0.78))',
          fontSize: 12,
          cursor: 'pointer',
        }}
      >
        {`点击加载外部图片：${alt || '网络图片'}`}
      </button>
    );
  }

  return (
    <img
      src={resolvedSrc}
      alt={alt}
      title={title}
      width={width}
      height={height}
      loading={isExportMode ? 'eager' : 'lazy'}
      referrerPolicy="no-referrer"
    />
  );
};

const renderSafeInlineNodes = (
  text: string,
  keyPrefix: string,
  isExportMode: boolean,
  depth = 0,
  mediaResolveOptions?: LocalMediaResolveOptions,
): React.ReactNode[] => {
  if (!text) return [];

  const nodes: React.ReactNode[] = [];
  let plainBuffer = '';
  let tokenIndex = 0;

  const flushPlain = () => {
    if (plainBuffer.length > 0) {
      nodes.push(plainBuffer);
      plainBuffer = '';
    }
  };

  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;

    // 反斜杠转义标点（包含 `$`，确保降级视图中 `\$x+1$` 渲染为字面量而非 KaTeX 公式）
    if (ch === '\\' && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!<>~|$]/.test(text[i + 1]!)) {
      plainBuffer += text[i + 1]!;
      i += 2;
      continue;
    }

    // 行内代码 `...`
    if (ch === '`') {
      let ticks = 1;
      while (i + ticks < text.length && text[i + ticks] === '`') {
        ticks += 1;
      }
      const delimiter = '`'.repeat(ticks);
      const closeIdx = text.indexOf(delimiter, i + ticks);
      if (closeIdx >= 0) {
        flushPlain();
        const codeContent = text.slice(i + ticks, closeIdx);
        nodes.push(<code key={`${keyPrefix}-code-${tokenIndex++}`}>{codeContent}</code>);
        i = closeIdx + ticks;
        continue;
      }
    }

    // Markdown 图片 ![alt](url)
    if (ch === '!' && i + 1 < text.length && text[i + 1] === '[') {
      const scanned = scanMarkdownBracketTarget(text, i + 1);
      if (scanned && scanned.target) {
        flushPlain();
        nodes.push(
          <FallbackMarkdownImage
            key={`${keyPrefix}-img-${tokenIndex++}`}
            src={scanned.target}
            alt={scanned.label}
            title={scanned.title}
            isExportMode={isExportMode}
            mediaResolveOptions={mediaResolveOptions}
          />,
        );
        i = scanned.end;
        continue;
      }
    }

    // 安全 HTML <img ...> 标签（仅白名单属性；其余尖括号标签如 <姓名> / <div> 原样保留为安全文本）
    if (ch === '<') {
      const imgTag = parseSafeHtmlImgTagAt(text, i);
      if (imgTag) {
        const decodedSrc = decodeHtmlEntities(imgTag.src).trim();
        const resolved = resolveLocalMediaDisplayUrl(decodedSrc, mediaResolveOptions);
        if (isSafeImageSrc(resolved)) {
          flushPlain();
          nodes.push(
            <FallbackMarkdownImage
              key={`${keyPrefix}-himg-${tokenIndex++}`}
              src={decodedSrc}
              alt={imgTag.alt}
              title={imgTag.title}
              width={imgTag.width}
              height={imgTag.height}
              isExportMode={isExportMode}
              mediaResolveOptions={mediaResolveOptions}
            />,
          );
          i = imgTag.end;
          continue;
        }
      }
    }

    // Markdown 链接 [label](url)
    if (ch === '[') {
      const scanned = scanMarkdownBracketTarget(text, i);
      if (scanned && scanned.label.length > 0 && scanned.target.length > 0) {
        flushPlain();
        const labelNodes = depth < 2
          ? renderSafeInlineNodes(scanned.label, `${keyPrefix}-lnk-${tokenIndex}`, isExportMode, depth + 1, mediaResolveOptions)
          : [scanned.label];
        if (isSafeLinkHref(scanned.target)) {
          const parsed = parseMarkdownResourceUrl(scanned.target);
          const isHttp = parsed?.protocol === 'http:' || parsed?.protocol === 'https:';
          nodes.push(
            <a
              key={`${keyPrefix}-a-${tokenIndex++}`}
              href={scanned.target}
              title={scanned.title}
              target={isHttp ? '_blank' : undefined}
              rel={isHttp ? 'noopener noreferrer' : undefined}
            >
              {labelNodes}
            </a>,
          );
        } else {
          nodes.push(<span key={`${keyPrefix}-span-${tokenIndex++}`}>{labelNodes}</span>);
        }
        i = scanned.end;
        continue;
      }
    }

    // 行内数学公式 $...$（支持公式内部转义 \$ 与结尾转义反斜杠 \\$，避免误早停或漏闭合）
    if (ch === '$' && text[i + 1] !== '$' && text[i + 1] && !isWhitespaceChar(text[i + 1]!)) {
      let searchFrom = i + 1;
      let closeIdx = -1;
      while (searchFrom < text.length) {
        const candidate = text.indexOf('$', searchFrom);
        if (candidate < 0) break;
        if (!isEscapedByPrecedingBackslashes(text, candidate)) {
          closeIdx = candidate;
          break;
        }
        searchFrom = candidate + 1;
      }
      if (closeIdx > i + 1) {
        const expr = text.slice(i + 1, closeIdx);
        if (isLikelyInlineMathContent(expr) && !/\d/.test(text[closeIdx + 1] ?? '')) {
          flushPlain();
          nodes.push(<InlineKatex key={`${keyPrefix}-math-${tokenIndex++}`} expr={expr} />);
          i = closeIdx + 1;
          continue;
        }
      }
    }

    // 粗斜体 ***...*** / ___...___
    if (depth < 2 && ((ch === '*' && text[i + 1] === '*' && text[i + 2] === '*') || (ch === '_' && text[i + 1] === '_' && text[i + 2] === '_'))) {
      const delim = ch.repeat(3);
      const closeIdx = text.indexOf(delim, i + 3);
      if (closeIdx > i + 3) {
        flushPlain();
        nodes.push(
          <strong key={`${keyPrefix}-bi-${tokenIndex++}`}>
            <em>
              {renderSafeInlineNodes(text.slice(i + 3, closeIdx), `${keyPrefix}-bi-${tokenIndex}`, isExportMode, depth + 1, mediaResolveOptions)}
            </em>
          </strong>,
        );
        i = closeIdx + 3;
        continue;
      }
    }

    // 粗体 **...** / __...__
    if (
      depth < 2
      && ((ch === '*' && text[i + 1] === '*') || (ch === '_' && text[i + 1] === '_'))
      && text[i + 2]
      && !isWhitespaceChar(text[i + 2]!)
    ) {
      const delim = ch.repeat(2);
      const closeIdx = text.indexOf(delim, i + 2);
      if (closeIdx > i + 2 && !isWhitespaceChar(text[closeIdx - 1]!)) {
        flushPlain();
        nodes.push(
          <strong key={`${keyPrefix}-b-${tokenIndex++}`}>
            {renderSafeInlineNodes(text.slice(i + 2, closeIdx), `${keyPrefix}-b-${tokenIndex}`, isExportMode, depth + 1, mediaResolveOptions)}
          </strong>,
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // 高亮 ==...==
    if (depth < 2 && ch === '=' && text[i + 1] === '=' && text[i + 2] && !isWhitespaceChar(text[i + 2]!)) {
      const closeIdx = text.indexOf('==', i + 2);
      if (closeIdx > i + 2 && !isWhitespaceChar(text[closeIdx - 1]!)) {
        flushPlain();
        nodes.push(
          <mark key={`${keyPrefix}-mk-${tokenIndex++}`}>
            {renderSafeInlineNodes(text.slice(i + 2, closeIdx), `${keyPrefix}-mk-${tokenIndex}`, isExportMode, depth + 1, mediaResolveOptions)}
          </mark>,
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // 删除线 ~~...~~
    if (depth < 2 && ch === '~' && text[i + 1] === '~' && text[i + 2] && !isWhitespaceChar(text[i + 2]!)) {
      const closeIdx = text.indexOf('~~', i + 2);
      if (closeIdx > i + 2 && !isWhitespaceChar(text[closeIdx - 1]!)) {
        flushPlain();
        nodes.push(
          <del key={`${keyPrefix}-del-${tokenIndex++}`}>
            {renderSafeInlineNodes(text.slice(i + 2, closeIdx), `${keyPrefix}-del-${tokenIndex}`, isExportMode, depth + 1, mediaResolveOptions)}
          </del>,
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // 斜体 *...* / _..._
    if (depth < 2 && ch === '*' && text[i + 1] !== '*' && text[i + 1] && !isWhitespaceChar(text[i + 1]!)) {
      const closeIdx = text.indexOf('*', i + 1);
      if (closeIdx > i + 1 && text[closeIdx - 1] !== '*' && !isWhitespaceChar(text[closeIdx - 1]!)) {
        flushPlain();
        nodes.push(
          <em key={`${keyPrefix}-em-${tokenIndex++}`}>
            {renderSafeInlineNodes(text.slice(i + 1, closeIdx), `${keyPrefix}-em-${tokenIndex}`, isExportMode, depth + 1, mediaResolveOptions)}
          </em>,
        );
        i = closeIdx + 1;
        continue;
      }
    }

    if (
      depth < 2
      && ch === '_'
      && text[i + 1] !== '_'
      && text[i + 1]
      && !isWhitespaceChar(text[i + 1]!)
      && !/[A-Za-z0-9]/.test(text[i - 1] ?? '')
    ) {
      const closeIdx = text.indexOf('_', i + 1);
      if (
        closeIdx > i + 1
        && text[closeIdx - 1] !== '_'
        && !isWhitespaceChar(text[closeIdx - 1]!)
        && !/[A-Za-z0-9]/.test(text[closeIdx + 1] ?? '')
      ) {
        flushPlain();
        nodes.push(
          <em key={`${keyPrefix}-emi-${tokenIndex++}`}>
            {renderSafeInlineNodes(text.slice(i + 1, closeIdx), `${keyPrefix}-emi-${tokenIndex}`, isExportMode, depth + 1, mediaResolveOptions)}
          </em>,
        );
        i = closeIdx + 1;
        continue;
      }
    }

    plainBuffer += ch;
    i += 1;
  }

  flushPlain();
  return nodes;
};

const isHorizontalRuleLine = (line: string): boolean => {
  const compact = line.trim().replace(/\s+/g, '');
  if (compact.length < 3) return false;
  const first = compact[0]!;
  if (first !== '-' && first !== '*' && first !== '_') return false;
  for (let i = 1; i < compact.length; i += 1) {
    if (compact[i] !== first) return false;
  }
  return true;
};

const splitTableRowCells = (line: string): string[] => {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells: string[] = [];
  let buf = '';
  let inCode = false;
  let codeTicks = 0;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i]!;
    if (ch === '\\' && trimmed[i + 1] === '|') {
      buf += '|';
      i += 1;
      continue;
    }
    if (ch === '`') {
      let ticks = 1;
      while (i + ticks < trimmed.length && trimmed[i + ticks] === '`') ticks += 1;
      if (!inCode) {
        inCode = true;
        codeTicks = ticks;
      } else if (ticks === codeTicks) {
        inCode = false;
        codeTicks = 0;
      }
      buf += '`'.repeat(ticks);
      i += ticks - 1;
      continue;
    }
    if (ch === '|' && !inCode) {
      cells.push(buf.trim());
      buf = '';
      continue;
    }
    buf += ch;
  }
  cells.push(buf.trim());
  return cells;
};

const isTableSeparatorLine = (line: string): boolean => {
  if (!line.includes('|') && !line.includes('-')) return false;
  const cells = splitTableRowCells(line);
  if (cells.length === 0) return false;
  return cells.every((cell) => /^:?-{1,}:?$/.test(cell));
};

const isBlockBoundaryLine = (line: string, nextLine?: string): boolean => {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^(`{3,}|~{3,})/.test(trimmed)) return true;
  if (/^#{1,6}\s+/.test(trimmed)) return true;
  if (isHorizontalRuleLine(line)) return true;
  if (/^\s*>\s?/.test(line)) return true;
  if (/^\s*[-*+]\s+/.test(line)) return true;
  if (/^\s*\d+[.)]\s+/.test(line)) return true;
  if (line.includes('|') && typeof nextLine === 'string' && isTableSeparatorLine(nextLine)) return true;
  return false;
};

const renderSafeMarkdownBlocks = (
  markdown: string,
  isExportMode: boolean,
  mediaResolveOptions?: LocalMediaResolveOptions,
): React.ReactNode[] => {
  const fm = splitMarkdownFrontmatter(markdown);
  const normalized = fm.body.replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const blocks: React.ReactNode[] = [];
  let lineIndex = 0;
  let blockKey = 0;

  while (lineIndex < lines.length) {
    const line = lines[lineIndex]!;
    const trimmed = line.trim();

    if (!trimmed) {
      lineIndex += 1;
      continue;
    }

    // 块级数学公式 $$...$$（仅在存在配对闭合 $$ 时消费多行，防止单个误输 $$ 吞掉全文）
    if (trimmed.startsWith('$$')) {
      const rest = trimmed.slice(2);
      if (rest.endsWith('$$') && rest.length >= 2) {
        const expr = rest.slice(0, -2).trim();
        blocks.push(<div key={`fb-math-${blockKey++}`} className="lm-katex-block"><InlineKatex expr={expr} displayMode /></div>);
        lineIndex += 1;
        continue;
      }
      let closingLineIdx = -1;
      for (let probe = lineIndex + 1; probe < lines.length; probe += 1) {
        if (lines[probe]!.trim().endsWith('$$')) {
          closingLineIdx = probe;
          break;
        }
      }
      if (closingLineIdx > lineIndex) {
        const mathLines: string[] = rest ? [rest] : [];
        for (let k = lineIndex + 1; k < closingLineIdx; k += 1) {
          mathLines.push(lines[k]!);
        }
        const tail = lines[closingLineIdx]!.trim().slice(0, -2);
        if (tail) mathLines.push(tail);
        lineIndex = closingLineIdx + 1;
        blocks.push(<div key={`fb-math-${blockKey++}`} className="lm-katex-block"><InlineKatex expr={mathLines.join('\n').trim()} displayMode /></div>);
        continue;
      }
    }

    // 围栏代码块
    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (fenceMatch) {
      const fenceChar = fenceMatch[1]![0]!;
      const fenceLen = fenceMatch[1]!.length;
      const codeLines: string[] = [];
      lineIndex += 1;
      const closeFenceRegex = new RegExp(`^${fenceChar}{${fenceLen},}\\s*$`);
      while (lineIndex < lines.length && !closeFenceRegex.test(lines[lineIndex]!.trim())) {
        codeLines.push(lines[lineIndex]!);
        lineIndex += 1;
      }
      if (lineIndex < lines.length) {
        lineIndex += 1;
      }
      blocks.push(
        <pre key={`fb-pre-${blockKey++}`} style={{ padding: '12px 16px', margin: '12px 0' }}>
          <code>{codeLines.join('\n')}</code>
        </pre>,
      );
      continue;
    }

    // 标题
    const headingMatch = /^(#{1,6})\s+(.+?)(?:\s+#+)?\s*$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const content = renderSafeInlineNodes(headingMatch[2]!, `fb-h-${blockKey}`, isExportMode, 0, mediaResolveOptions);
      const key = `fb-h-${blockKey++}`;
      if (level === 1) blocks.push(<h1 key={key}>{content}</h1>);
      else if (level === 2) blocks.push(<h2 key={key}>{content}</h2>);
      else if (level === 3) blocks.push(<h3 key={key}>{content}</h3>);
      else if (level === 4) blocks.push(<h4 key={key}>{content}</h4>);
      else if (level === 5) blocks.push(<h5 key={key}>{content}</h5>);
      else blocks.push(<h6 key={key}>{content}</h6>);
      lineIndex += 1;
      continue;
    }

    // 分割线
    if (isHorizontalRuleLine(line)) {
      blocks.push(<hr key={`fb-hr-${blockKey++}`} />);
      lineIndex += 1;
      continue;
    }

    // 引用块
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (lineIndex < lines.length && /^\s*>\s?/.test(lines[lineIndex]!)) {
        quoteLines.push(lines[lineIndex]!.replace(/^\s*>\s?/, ''));
        lineIndex += 1;
      }
      const quoteKey = `fb-bq-${blockKey++}`;
      blocks.push(
        <blockquote key={quoteKey}>
          {quoteLines.map((qLine, idx) => (
            <p key={`${quoteKey}-p-${idx}`} style={{ margin: idx === 0 ? '0 0 0.35em' : '0.35em 0' }}>
              {renderSafeInlineNodes(qLine, `${quoteKey}-ln-${idx}`, isExportMode, 0, mediaResolveOptions)}
            </p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // GFM 表格
    if (line.includes('|') && lineIndex + 1 < lines.length && isTableSeparatorLine(lines[lineIndex + 1]!)) {
      const headers = splitTableRowCells(line);
      lineIndex += 2;
      const rows: string[][] = [];
      while (lineIndex < lines.length && lines[lineIndex]!.trim() && lines[lineIndex]!.includes('|')) {
        rows.push(splitTableRowCells(lines[lineIndex]!));
        lineIndex += 1;
      }
      const tableKey = `fb-tbl-${blockKey++}`;
      blocks.push(
        <table key={tableKey}>
          <thead>
            <tr>
              {headers.map((header, cellIdx) => (
                <th key={`${tableKey}-th-${cellIdx}`}>
                  {renderSafeInlineNodes(header, `${tableKey}-th-${cellIdx}`, isExportMode, 0, mediaResolveOptions)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIdx) => (
              <tr key={`${tableKey}-tr-${rowIdx}`}>
                {headers.map((_, cellIdx) => (
                  <td key={`${tableKey}-td-${rowIdx}-${cellIdx}`}>
                    {renderSafeInlineNodes(row[cellIdx] ?? '', `${tableKey}-td-${rowIdx}-${cellIdx}`, isExportMode, 0, mediaResolveOptions)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      );
      continue;
    }

    // 无序 / 任务列表（保留缩进层级，MD-12）
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: { text: string; taskChecked: boolean | null; indent: number }[] = [];
      let hasTaskItem = false;
      while (lineIndex < lines.length && /^\s*[-*+]\s+/.test(lines[lineIndex]!)) {
        const curLine = lines[lineIndex]!;
        const indentMatch = /^(\s*)/.exec(curLine);
        const indentSpaces = (indentMatch?.[1] ?? '').replace(/\t/g, '  ').length;
        const rawItem = curLine.replace(/^\s*[-*+]\s+/, '');
        const taskMatch = /^\[([ xX])\]\s*(.*)$/.exec(rawItem);
        if (taskMatch) {
          hasTaskItem = true;
          items.push({
            text: taskMatch[2]!,
            taskChecked: taskMatch[1]!.toLowerCase() === 'x',
            indent: Math.min(6, Math.floor(indentSpaces / 2)),
          });
        } else {
          items.push({ text: rawItem, taskChecked: null, indent: Math.min(6, Math.floor(indentSpaces / 2)) });
        }
        lineIndex += 1;
      }
      const listKey = `fb-ul-${blockKey++}`;
      blocks.push(
        <ul key={listKey} className={hasTaskItem ? 'contains-task-list' : undefined}>
          {items.map((item, idx) => (
            <li
              key={`${listKey}-li-${idx}`}
              className={item.taskChecked !== null ? 'task-list-item' : undefined}
              style={item.indent > 0 ? { marginLeft: `${item.indent * 1.4}em` } : undefined}
            >
              {item.taskChecked !== null ? (
                <input
                  type="checkbox"
                  checked={item.taskChecked}
                  readOnly
                  disabled
                  aria-label={`${item.taskChecked ? '已完成待办' : '未完成待办'}：${item.text.trim() || '待办事项'}`}
                  style={{ marginRight: 8 }}
                />
              ) : null}
              {renderSafeInlineNodes(item.text, `${listKey}-li-${idx}`, isExportMode, 0, mediaResolveOptions)}
            </li>
          ))}
        </ul>,
      );
      continue;
    }

    // 有序列表
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (lineIndex < lines.length && /^\s*\d+[.)]\s+/.test(lines[lineIndex]!)) {
        items.push(lines[lineIndex]!.replace(/^\s*\d+[.)]\s+/, ''));
        lineIndex += 1;
      }
      const listKey = `fb-ol-${blockKey++}`;
      blocks.push(
        <ol key={listKey}>
          {items.map((item, idx) => (
            <li key={`${listKey}-li-${idx}`}>
              {renderSafeInlineNodes(item, `${listKey}-li-${idx}`, isExportMode, 0, mediaResolveOptions)}
            </li>
          ))}
        </ol>,
      );
      continue;
    }

    // 普通段落
    const paragraphLines: string[] = [line];
    lineIndex += 1;
    while (lineIndex < lines.length && !isBlockBoundaryLine(lines[lineIndex]!, lines[lineIndex + 1])) {
      paragraphLines.push(lines[lineIndex]!);
      lineIndex += 1;
    }
    const paraKey = `fb-p-${blockKey++}`;
    blocks.push(
      <p key={paraKey}>
        {paragraphLines.map((pLine, idx) => (
          <React.Fragment key={`${paraKey}-ln-${idx}`}>
            {idx > 0 ? <br /> : null}
            {renderSafeInlineNodes(pLine, `${paraKey}-ln-${idx}`, isExportMode, 0, mediaResolveOptions)}
          </React.Fragment>
        ))}
      </p>,
    );
  }

  return blocks;
};

interface SafeMarkdownFallbackProps {
  markdown: string;
  displayMode: MarkdownReadDisplayMode;
  variant: MarkdownReadVariant;
  isExportMode: boolean;
  mediaResolveOptions?: LocalMediaResolveOptions;
}

const SafeMarkdownFallback: React.FC<SafeMarkdownFallbackProps> = ({
  markdown,
  displayMode,
  variant,
  isExportMode,
  mediaResolveOptions,
}) => {
  const renderedBlocks = useMemo(
    () => renderSafeMarkdownBlocks(markdown, isExportMode, mediaResolveOptions),
    [isExportMode, markdown, mediaResolveOptions],
  );

  return (
    <div
      className={`markdown-read-prose markdown-read-prose--${displayMode}`}
      data-testid="markdown-read-fallback"
      style={{
        height: variant === 'export' ? 'auto' : '100%',
        overflowY: variant === 'export' ? 'visible' : 'auto',
      }}
    >
      {variant !== 'export' ? (
        <div
          role="status"
          style={{
            marginBottom: 14,
            padding: '8px 12px',
            borderRadius: 8,
            border: '1px solid var(--lm-paper-line, rgba(27, 28, 26, 0.1))',
            background: 'var(--lm-paper-surface-subtle, #F6F3EE)',
            color: 'var(--lm-paper-text-secondary, rgba(27, 28, 26, 0.7))',
            fontSize: 13,
            lineHeight: 1.5,
          }}
        >
          内容包含未闭合尖括号或特殊标签，已自动以兼容阅读视图展示全文。
        </div>
      ) : null}
      {renderedBlocks.length > 0 ? (
        renderedBlocks
      ) : (
        <pre style={{ whiteSpace: 'pre-wrap', padding: '12px 16px', margin: 0 }}>
          {markdown}
        </pre>
      )}
    </div>
  );
};

const findMdxProseElement = (root: HTMLElement): HTMLElement | null => (
  root.querySelector<HTMLElement>('.mdxeditor-root-contenteditable .markdown-read-prose')
  ?? root.querySelector<HTMLElement>('[contenteditable]')
);

const isMdxProseEffectivelyEmpty = (root: HTMLElement): boolean => {
  const prose = findMdxProseElement(root);
  if (!prose) {
    return false;
  }
  const hasText = (prose.textContent ?? '').trim().length > 0;
  if (hasText) {
    return false;
  }
  return !prose.querySelector(MEANINGFUL_CONTENT_SELECTOR);
};

const hasPendingImagePlaceholders = (root: HTMLElement): boolean => (
  Boolean(root.querySelector(PENDING_IMAGE_PLACEHOLDER_SELECTOR))
);

const countSettledImagesInRoot = (
  root: HTMLElement,
  settledImages: WeakSet<HTMLImageElement>,
): number => {
  let count = 0;
  root.querySelectorAll<HTMLImageElement>('img').forEach((image) => {
    if (settledImages.has(image) || image.getAttribute('data-lm-image-broken') === 'true') {
      count += 1;
    }
  });
  return count;
};

const MarkdownReadRenderer: React.FC<MarkdownReadRendererProps> = ({
  markdown,
  baseDir = null,
  rootDir = null,
  requireRootDir,
  displayMode = 'narrow',
  variant = 'app',
  disableLazyImages = false,
  className = '',
  ariaLabel = 'Markdown 阅读区',
  testId = 'markdown-read-renderer',
  onRendered,
}) => {
  const effectiveRequireRootDir = requireRootDir ?? (variant === 'export');
  const mediaResolveOptions = useMemo<LocalMediaResolveOptions | undefined>(
    () => (
      baseDir
        ? {
            baseDir,
            rootDir,
            ...(effectiveRequireRootDir ? { requireRootDir: true } : {}),
          }
        : undefined
    ),
    [baseDir, effectiveRequireRootDir, rootDir],
  );
  const mediaResolveOptionsRef = useRef<LocalMediaResolveOptions | undefined>(mediaResolveOptions);
  mediaResolveOptionsRef.current = mediaResolveOptions;

  const plugins = useMemo(() => {
    const base = createMarkdownReadPlugins(() => mediaResolveOptionsRef.current);
    const safeHtmlPlugin = createSafeMdxHtmlPlugin(mdxEditorModule, () => mediaResolveOptionsRef.current);
    return safeHtmlPlugin
      ? [...base, safeHtmlPlugin as ReturnType<typeof createMarkdownReadPlugins>[number]]
      : base;
  }, []);
  const frontmatterInfo = useMemo(() => splitMarkdownFrontmatter(markdown), [markdown]);
  const sanitizedMdxMarkdown = useMemo(
    () => normalizeMarkdownForMdxEditor(
      sanitizeMarkdownHtml(frontmatterInfo.body, mediaResolveOptions),
      { preserveComments: false },
    ),
    [frontmatterInfo.body, mediaResolveOptions],
  );
  const rootRef = useRef<HTMLElement | null>(null);
  const mdxEditorRef = useRef<MDXEditorMethods | null>(null);
  const lastSyncedMarkdownRef = useRef(sanitizedMdxMarkdown);
  const committedMarkdownRef = useRef<string | null>(null);
  const unmountedRef = useRef(false);
  const mdxErrorRef = useRef<FallbackState | null>(null);
  const [fallbackState, setFallbackState] = useState<FallbackState | null>(null);

  const isFallbackActive = fallbackState !== null && fallbackState.markdown === markdown;
  const expectedSafeImageCount = useMemo(
    () => extractExpectedSafeImageSources(isFallbackActive ? markdown : sanitizedMdxMarkdown, mediaResolveOptions).length,
    [isFallbackActive, markdown, mediaResolveOptions, sanitizedMdxMarkdown],
  );
  const hasNonEmptyMarkdown = markdown.trim().length > 0;

  const { isDarkMode } = useTheme();
  const isExportMode = variant === 'export' || disableLazyImages;
  const useDarkTheme = variant !== 'export' && isDarkMode;
  const rootClassName = [
    'markdown-read-renderer',
    `markdown-read-renderer--${displayMode}`,
    `markdown-read-renderer--${variant}`,
    className,
  ]
    .filter(Boolean)
    .join(' ');
  const mdxClassName = [
    'markdown-read-renderer__mdx',
    useDarkTheme ? 'dark-theme' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const triggerFallback = useCallback((targetMarkdown: string, errorMessage: string) => {
    const nextFallback: FallbackState = {
      markdown: targetMarkdown,
      error: errorMessage || 'Markdown 解析失败',
    };
    mdxErrorRef.current = nextFallback;

    // 若本次 markdown 渲染尚未提交（例如 MDXEditor RealmWithPlugins.useMemo 渲染期同步报错），
    // 交给紧随其后的 useLayoutEffect 提交状态，避免渲染期触发父组件 setState 告警。
    if (committedMarkdownRef.current !== targetMarkdown) {
      return;
    }

    if (unmountedRef.current) {
      return;
    }
    setFallbackState((prev) => (
      prev && prev.markdown === targetMarkdown ? prev : nextFallback
    ));
  }, []);

  const handleMdxError = useCallback(
    (payload: { error: string; source: string }) => {
      triggerFallback(markdown, payload?.error || 'Markdown 解析失败');
    },
    [markdown, triggerFallback],
  );

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
    };
  }, []);

  useLayoutEffect(() => {
    committedMarkdownRef.current = markdown;
    if (mdxErrorRef.current && mdxErrorRef.current.markdown === markdown && !isFallbackActive) {
      setFallbackState(mdxErrorRef.current);
    }
    if (rootRef.current) {
      sanitizeHtmlDomTree(rootRef.current, { isExportMode, mediaResolveOptions });
    }
  }, [isExportMode, isFallbackActive, markdown, mediaResolveOptions]);

  useEffect(() => {
    if (mdxErrorRef.current && mdxErrorRef.current.markdown !== markdown) {
      mdxErrorRef.current = null;
    }

    if (isFallbackActive) {
      lastSyncedMarkdownRef.current = sanitizedMdxMarkdown;
      return;
    }

    if (sanitizedMdxMarkdown !== lastSyncedMarkdownRef.current) {
      mdxEditorRef.current?.setMarkdown?.(sanitizedMdxMarkdown);
      lastSyncedMarkdownRef.current = sanitizedMdxMarkdown;
    }
  }, [isFallbackActive, markdown, sanitizedMdxMarkdown]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    let cancelled = false;
    let notifiedRendered = false;
    let isSanitizingDom = false;
    let activeObserver: MutationObserver | null = null;

    const sanitizeDom = (): HTMLImageElement[] => {
      if (isSanitizingDom) {
        return Array.from(root.querySelectorAll<HTMLImageElement>('img[src]'));
      }
      isSanitizingDom = true;
      try {
        const images = sanitizeHtmlDomTree(root, { isExportMode, mediaResolveOptions });
        activeObserver?.takeRecords();
        return images;
      } finally {
        isSanitizingDom = false;
      }
    };

    const sanitizeMutationRecords = (
      records: MutationRecord[],
    ): { hasStructuralChange: boolean; hasPlaceholderAttrChange: boolean; images: HTMLImageElement[] } => {
      const subtreeTargets: HTMLElement[] = [];
      const attrOnlyTargets: HTMLElement[] = [];
      let hasStructuralChange = false;
      let hasPlaceholderAttrChange = false;

      for (const record of records) {
        if (record.type === 'childList') {
          hasStructuralChange = true;
          for (const added of Array.from(record.addedNodes)) {
            if (added instanceof Element && root.contains(added)) {
              subtreeTargets.push(added as HTMLElement);
            }
          }
        } else if (record.type === 'attributes') {
          const attrName = record.attributeName?.toLowerCase() ?? '';
          if (
            attrName === 'data-md-image-pending'
            || attrName === 'data-image-placeholder'
            || attrName === 'data-lm-image-broken'
            || attrName === 'class'
          ) {
            hasPlaceholderAttrChange = true;
          }
          if (
            isSanitizableDomAttribute(record.attributeName)
            && record.target instanceof Element
            && root.contains(record.target)
          ) {
            attrOnlyTargets.push(record.target as HTMLElement);
          }
        }
      }

      if (subtreeTargets.length === 0 && attrOnlyTargets.length === 0) {
        return { hasStructuralChange, hasPlaceholderAttrChange, images: [] };
      }

      if (isSanitizingDom) {
        return { hasStructuralChange, hasPlaceholderAttrChange, images: [] };
      }

      isSanitizingDom = true;
      try {
        const images = sanitizeHtmlDomSubtrees(root, subtreeTargets, attrOnlyTargets, {
          isExportMode,
          mediaResolveOptions,
        });
        activeObserver?.takeRecords();
        return { hasStructuralChange, hasPlaceholderAttrChange, images };
      } finally {
        isSanitizingDom = false;
      }
    };

    const handleClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute('href') || '';
      if (href.startsWith('#')) {
        event.preventDefault();
        scrollToAnchorInRoot(root, href);
        return;
      }
      if (!isSafeLinkHref(href)) {
        event.preventDefault();
        event.stopPropagation();
        anchor.removeAttribute('href');
        anchor.removeAttribute('target');
        anchor.removeAttribute('rel');
      }
    };

    root.addEventListener('click', handleClick, true);
    const validImages = sanitizeDom();
    if (!isFallbackActive) {
      renderKatexMathInContainer(root);
    }

    if (!isExportMode) {
      let emptyProseTimer: ReturnType<typeof setTimeout> | null = null;

      const checkEmptyProse = () => {
        if (cancelled || isFallbackActive || !hasNonEmptyMarkdown) return;
        if (mdxErrorRef.current?.markdown === markdown) {
          triggerFallback(markdown, mdxErrorRef.current.error);
          return;
        }
        if (isMdxProseEffectivelyEmpty(root)) {
          if (emptyProseTimer !== null) {
            clearTimeout(emptyProseTimer);
          }
          emptyProseTimer = setTimeout(() => {
            if (!cancelled && !isFallbackActive && isMdxProseEffectivelyEmpty(root)) {
              triggerFallback(markdown, 'MDX 渲染结果为空');
            }
          }, EMPTY_PROSE_FALLBACK_DELAY_MS);
        } else if (emptyProseTimer !== null) {
          clearTimeout(emptyProseTimer);
          emptyProseTimer = null;
        }
      };

      const observer = typeof MutationObserver !== 'undefined'
        ? new MutationObserver((records) => {
          if (cancelled || isSanitizingDom) return;
          const result = sanitizeMutationRecords(records);
          if (result.hasStructuralChange || result.hasPlaceholderAttrChange) {
            if (!isFallbackActive && result.hasStructuralChange) {
              isSanitizingDom = true;
              try {
                renderKatexMathInContainer(root);
                observer?.takeRecords();
              } finally {
                isSanitizingDom = false;
              }
            }
            checkEmptyProse();
          }
        })
        : null;
      activeObserver = observer;
      observer?.observe(root, { childList: true, subtree: true, attributes: true });

      checkEmptyProse();
      const waitingForFallback = !isFallbackActive && mdxErrorRef.current?.markdown === markdown;
      if (!waitingForFallback) {
        onRendered?.();
      }
      return () => {
        cancelled = true;
        if (emptyProseTimer !== null) {
          clearTimeout(emptyProseTimer);
        }
        observer?.disconnect();
        root.removeEventListener('click', handleClick, true);
      };
    }

    // Export mode: 绝不在 MDX 解析报错待降级或空页时提前回调 onRendered。
    if (!isFallbackActive && mdxErrorRef.current?.markdown === markdown) {
      return () => {
        cancelled = true;
        root.removeEventListener('click', handleClick, true);
      };
    }

    const pendingImages = new Map<HTMLImageElement, () => void>();
    const settledImages = new WeakSet<HTMLImageElement>();
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let maxWaitTimer: ReturnType<typeof setTimeout> | null = null;
    let emptyProseTimer: ReturnType<typeof setTimeout> | null = null;

    const notifyRenderedOnce = () => {
      if (cancelled || notifiedRendered) return;
      if (!isFallbackActive && mdxErrorRef.current?.markdown === markdown) {
        return;
      }
      if (!isFallbackActive && hasNonEmptyMarkdown && isMdxProseEffectivelyEmpty(root)) {
        triggerFallback(markdown, 'MDX 导出渲染为空');
        return;
      }
      notifiedRendered = true;
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (maxWaitTimer !== null) {
        clearTimeout(maxWaitTimer);
        maxWaitTimer = null;
      }
      if (emptyProseTimer !== null) {
        clearTimeout(emptyProseTimer);
        emptyProseTimer = null;
      }
      onRendered?.();
    };

    const scheduleEmptyProseCheck = () => {
      if (cancelled || notifiedRendered || isFallbackActive || !hasNonEmptyMarkdown) return;
      if (isMdxProseEffectivelyEmpty(root)) {
        if (emptyProseTimer === null) {
          emptyProseTimer = setTimeout(() => {
            emptyProseTimer = null;
            if (!cancelled && !notifiedRendered && !isFallbackActive && isMdxProseEffectivelyEmpty(root)) {
              triggerFallback(markdown, 'MDX 导出渲染为空');
            }
          }, EMPTY_PROSE_FALLBACK_DELAY_MS);
        }
      } else if (emptyProseTimer !== null) {
        clearTimeout(emptyProseTimer);
        emptyProseTimer = null;
      }
    };

    const isReadyToSettle = (): boolean => {
      if (!isFallbackActive && mdxErrorRef.current?.markdown === markdown) {
        return false;
      }
      if (pendingImages.size > 0) {
        return false;
      }
      if (hasPendingImagePlaceholders(root)) {
        return false;
      }
      if (!isFallbackActive && hasUnmountedCodeMirrorWrapper(root)) {
        return false;
      }
      if (expectedSafeImageCount > 0) {
        const settledCount = countSettledImagesInRoot(root, settledImages);
        if (settledCount < expectedSafeImageCount) {
          return false;
        }
      }
      return true;
    };

    const scheduleSettleCheck = () => {
      if (cancelled || notifiedRendered) return;
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (!isReadyToSettle()) {
        return;
      }
      settleTimer = setTimeout(() => {
        if (cancelled || notifiedRendered) return;
        if (!isFallbackActive && hasNonEmptyMarkdown && isMdxProseEffectivelyEmpty(root)) {
          triggerFallback(markdown, 'MDX 导出渲染为空');
          return;
        }
        if (isReadyToSettle()) {
          notifyRenderedOnce();
        }
      }, EXPORT_DOM_SETTLE_MS);
    };

    const trackImages = (images: HTMLImageElement[]) => {
      images.forEach((image) => {
        if (settledImages.has(image) || pendingImages.has(image)) return;

        let imageTimer: ReturnType<typeof setTimeout> | null = null;
        const finishImage = () => {
          const cleanupFn = pendingImages.get(image);
          if (!cleanupFn) return;
          pendingImages.delete(image);
          settledImages.add(image);
          cleanupFn();
          scheduleSettleCheck();
        };

        const cleanupImage = () => {
          if (imageTimer !== null) {
            clearTimeout(imageTimer);
            imageTimer = null;
          }
          image.removeEventListener('load', finishImage);
          image.removeEventListener('error', finishImage);
        };

        if (image.complete) {
          if (image.naturalWidth > 0 && typeof image.decode === 'function') {
            pendingImages.set(image, cleanupImage);
            imageTimer = setTimeout(finishImage, EXPORT_IMAGE_TIMEOUT_MS);
            image.decode().then(finishImage, finishImage);
          } else {
            settledImages.add(image);
          }
          return;
        }

        pendingImages.set(image, cleanupImage);
        image.addEventListener('load', finishImage, { once: true });
        image.addEventListener('error', finishImage, { once: true });
        imageTimer = setTimeout(finishImage, EXPORT_IMAGE_TIMEOUT_MS);

        if (typeof image.decode === 'function') {
          image.decode().then(finishImage, () => {
            if (image.complete) {
              finishImage();
            }
          });
        }
      });
    };

    trackImages(validImages);
    scheduleEmptyProseCheck();
    const observer = typeof MutationObserver !== 'undefined'
      ? new MutationObserver((records) => {
        if (cancelled || isSanitizingDom) return;
        const result = sanitizeMutationRecords(records);
        if (result.images.length > 0) {
          trackImages(result.images);
        }
        if (result.hasStructuralChange || result.hasPlaceholderAttrChange || result.images.length > 0) {
          if (!isFallbackActive && result.hasStructuralChange) {
            isSanitizingDom = true;
            try {
              renderKatexMathInContainer(root);
              observer?.takeRecords();
            } finally {
              isSanitizingDom = false;
            }
          }
          scheduleEmptyProseCheck();
          scheduleSettleCheck();
        }
      })
      : null;
    activeObserver = observer;
    observer?.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
    });

    maxWaitTimer = setTimeout(() => {
      if (cancelled || notifiedRendered) return;
      if (!isFallbackActive && hasNonEmptyMarkdown && isMdxProseEffectivelyEmpty(root)) {
        triggerFallback(markdown, 'MDX 导出渲染为空');
        return;
      }
      notifyRenderedOnce();
    }, EXPORT_MAX_WAIT_MS);
    scheduleSettleCheck();

    return () => {
      cancelled = true;
      observer?.disconnect();
      root.removeEventListener('click', handleClick, true);
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
      }
      if (maxWaitTimer !== null) {
        clearTimeout(maxWaitTimer);
      }
      if (emptyProseTimer !== null) {
        clearTimeout(emptyProseTimer);
      }
      pendingImages.forEach((cleanupFn) => cleanupFn());
      pendingImages.clear();
    };
  }, [
    expectedSafeImageCount,
    hasNonEmptyMarkdown,
    isExportMode,
    isFallbackActive,
    markdown,
    mediaResolveOptions,
    onRendered,
    triggerFallback,
  ]);

  const frontmatterBanner = frontmatterInfo.hasFrontmatter && frontmatterInfo.isValidYamlObject ? (
    <dl className="markdown-read-frontmatter" aria-label="文档属性头">
      {frontmatterInfo.entries.map((entry) => (
        <div key={entry.key} className="markdown-read-frontmatter__item">
          <dt>{entry.key}</dt>
          <dd>{entry.value}</dd>
        </div>
      ))}
    </dl>
  ) : frontmatterInfo.hasFrontmatter && frontmatterInfo.yamlContent.trim() ? (
    <details className="markdown-read-frontmatter markdown-read-frontmatter--raw">
      <summary>文档属性头</summary>
      <pre><code>{frontmatterInfo.yamlContent}</code></pre>
    </details>
  ) : null;

  return (
    <section
      ref={rootRef}
      className={rootClassName}
      aria-label={ariaLabel}
      data-testid={testId}
      data-render-mode={isFallbackActive ? 'fallback' : 'mdx'}
    >
      {frontmatterBanner}
      {isFallbackActive ? (
        <SafeMarkdownFallback
          markdown={markdown}
          displayMode={displayMode}
          variant={variant}
          isExportMode={isExportMode}
          mediaResolveOptions={mediaResolveOptions}
        />
      ) : (
        <MdxReadErrorBoundary
          resetKey={markdown}
          onError={(errorMessage) => {
            triggerFallback(markdown, errorMessage);
          }}
        >
          <MDXEditor
            ref={mdxEditorRef}
            markdown={sanitizedMdxMarkdown}
            toMarkdownOptions={DEFAULT_MDX_TO_MARKDOWN_OPTIONS}
            readOnly
            onError={handleMdxError}
            className={mdxClassName}
            contentEditableClassName={`markdown-read-prose markdown-read-prose--${displayMode}`}
            plugins={plugins}
          />
        </MdxReadErrorBoundary>
      )}
    </section>
  );
};

export default MarkdownReadRenderer;

import React, { useEffect, useMemo } from 'react';
import { MDXEditor } from '@mdxeditor/editor';
import '@mdxeditor/editor/style.css';
import './MarkdownReadRenderer.css';
import { createMarkdownReadPlugins } from './markdownRendererPlugins';

export type MarkdownReadDisplayMode = 'narrow' | 'wide';
export type MarkdownReadVariant = 'app' | 'export';

interface MarkdownReadRendererProps {
  markdown: string;
  displayMode?: MarkdownReadDisplayMode;
  variant?: MarkdownReadVariant;
  className?: string;
  ariaLabel?: string;
  testId?: string;
  onRendered?: () => void;
}

const SAFE_LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:']);
const SAFE_IMAGE_PROTOCOLS = new Set(['http:', 'https:']);

const getMarkdownResourceBaseUrl = (): string => {
  if (typeof window === 'undefined' || !window.location?.href) {
    return 'http://localhost/';
  }

  return window.location.href;
};

const isRelativeMarkdownResourceUrl = (rawValue: string): boolean => {
  const trimmed = rawValue.trim();
  return (
    trimmed.startsWith('#') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('./') ||
    trimmed.startsWith('../')
  );
};

const parseMarkdownResourceUrl = (rawValue: string): URL | null => {
  const trimmed = rawValue.trim();
  if (!trimmed) return null;

  try {
    return new URL(trimmed, getMarkdownResourceBaseUrl());
  } catch {
    return null;
  }
};

const isSafeLinkHref = (rawValue: string): boolean => {
  const parsed = parseMarkdownResourceUrl(rawValue);
  return Boolean(
    parsed && (SAFE_LINK_PROTOCOLS.has(parsed.protocol) || isRelativeMarkdownResourceUrl(rawValue)),
  );
};

const isSafeImageSrc = (rawValue: string): boolean => {
  const parsed = parseMarkdownResourceUrl(rawValue);
  return Boolean(parsed && SAFE_IMAGE_PROTOCOLS.has(parsed.protocol));
};

const MarkdownReadRenderer: React.FC<MarkdownReadRendererProps> = ({
  markdown,
  displayMode = 'narrow',
  variant = 'app',
  className = '',
  ariaLabel = 'Markdown 阅读区',
  testId = 'markdown-read-renderer',
  onRendered,
}) => {
  const plugins = useMemo(() => createMarkdownReadPlugins(), []);
  const rootRef = React.useRef<HTMLElement | null>(null);
  const rootClassName = [
    'markdown-read-renderer',
    `markdown-read-renderer--${displayMode}`,
    `markdown-read-renderer--${variant}`,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    root.querySelectorAll<HTMLAnchorElement>('a[href]').forEach((anchor) => {
      const href = anchor.getAttribute('href') || '';
      if (!isSafeLinkHref(href)) {
        anchor.removeAttribute('href');
        anchor.removeAttribute('target');
        anchor.removeAttribute('rel');
        return;
      }

      const parsed = parseMarkdownResourceUrl(href);
      if (parsed?.protocol === 'http:' || parsed?.protocol === 'https:') {
        anchor.setAttribute('target', '_blank');
        anchor.setAttribute('rel', 'noopener noreferrer');
      }
    });

    root.querySelectorAll<HTMLImageElement>('img[src]').forEach((image) => {
      const src = image.getAttribute('src') || '';
      if (!isSafeImageSrc(src)) {
        image.removeAttribute('src');
        return;
      }

      image.setAttribute('loading', 'lazy');
      image.setAttribute('referrerpolicy', 'no-referrer');
    });
  }, [markdown]);

  useEffect(() => {
    onRendered?.();
  }, [markdown, onRendered]);

  return (
    <section ref={rootRef} className={rootClassName} aria-label={ariaLabel} data-testid={testId}>
      <MDXEditor
        markdown={markdown}
        readOnly
        className="markdown-read-renderer__mdx"
        contentEditableClassName={`markdown-read-prose markdown-read-prose--${displayMode}`}
        plugins={plugins}
      />
    </section>
  );
};

export default MarkdownReadRenderer;

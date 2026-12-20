import React, { useEffect, useMemo, useRef } from 'react';
import { MDXEditor, type MDXEditorMethods } from '@mdxeditor/editor';
import '@mdxeditor/editor/style.css';
import './MarkdownReadRenderer.css';
import { useTheme } from '../../context/ThemeContext';
import { createMarkdownReadPlugins } from './markdownRendererPlugins';

export type MarkdownReadDisplayMode = 'narrow' | 'wide';
export type MarkdownReadVariant = 'app' | 'export';

interface MarkdownReadRendererProps {
  markdown: string;
  displayMode?: MarkdownReadDisplayMode;
  variant?: MarkdownReadVariant;
  disableLazyImages?: boolean;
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
  disableLazyImages = false,
  className = '',
  ariaLabel = 'Markdown 阅读区',
  testId = 'markdown-read-renderer',
  onRendered,
}) => {
  const plugins = useMemo(() => createMarkdownReadPlugins(), []);
  const rootRef = useRef<HTMLElement | null>(null);
  const mdxEditorRef = useRef<MDXEditorMethods | null>(null);
  const lastSyncedMarkdownRef = useRef(markdown);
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

  useEffect(() => {
    if (markdown !== lastSyncedMarkdownRef.current) {
      mdxEditorRef.current?.setMarkdown?.(markdown);
      lastSyncedMarkdownRef.current = markdown;
    }
  }, [markdown]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    let cancelled = false;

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

    const validImages: HTMLImageElement[] = [];
    root.querySelectorAll<HTMLImageElement>('img[src]').forEach((image) => {
      const src = image.getAttribute('src') || '';
      if (!isSafeImageSrc(src)) {
        image.removeAttribute('src');
        return;
      }

      if (isExportMode) {
        image.setAttribute('loading', 'eager');
      } else {
        image.setAttribute('loading', 'lazy');
      }
      image.setAttribute('referrerpolicy', 'no-referrer');
      validImages.push(image);
    });

    const pendingImages = isExportMode
      ? validImages.filter((image) => !image.complete)
      : [];

    if (pendingImages.length === 0) {
      onRendered?.();
      return undefined;
    }

    let remaining = pendingImages.length;
    const cleanups: Array<() => void> = [];
    const handleSettled = () => {
      if (cancelled) return;
      remaining -= 1;
      if (remaining <= 0) {
        onRendered?.();
      }
    };

    pendingImages.forEach((image) => {
      const onSettled = () => {
        image.removeEventListener('load', onSettled);
        image.removeEventListener('error', onSettled);
        handleSettled();
      };
      image.addEventListener('load', onSettled);
      image.addEventListener('error', onSettled);
      cleanups.push(() => {
        image.removeEventListener('load', onSettled);
        image.removeEventListener('error', onSettled);
      });
    });

    return () => {
      cancelled = true;
      cleanups.forEach((cleanup) => cleanup());
    };
  }, [isExportMode, markdown, onRendered]);

  return (
    <section ref={rootRef} className={rootClassName} aria-label={ariaLabel} data-testid={testId}>
      <MDXEditor
        ref={mdxEditorRef}
        markdown={markdown}
        readOnly
        className={mdxClassName}
        contentEditableClassName={`markdown-read-prose markdown-read-prose--${displayMode}`}
        plugins={plugins}
      />
    </section>
  );
};

export default MarkdownReadRenderer;

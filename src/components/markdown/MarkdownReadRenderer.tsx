import React, { useEffect, useMemo, useRef } from 'react';
import { MDXEditor, type MDXEditorMethods } from '@mdxeditor/editor';
import '@mdxeditor/editor/style.css';
import './MarkdownReadRenderer.css';
import { useTheme } from '../../context/ThemeContext';
import { isSafeExternalLinkUrl, isSafeImageSrc } from '../../utils/urlUtils';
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

    const sanitizeDom = (): HTMLImageElement[] => {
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

      const images: HTMLImageElement[] = [];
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
        images.push(image);
      });
      return images;
    };

    const handleClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = anchor.getAttribute('href') || '';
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
    const observer = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
        if (!cancelled) {
          sanitizeDom();
        }
      })
      : null;
    observer?.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'src'] });

    const pendingImages = isExportMode
      ? validImages.filter((image) => !image.complete)
      : [];

    if (pendingImages.length === 0) {
      onRendered?.();
      return () => {
        cancelled = true;
        observer?.disconnect();
        root.removeEventListener('click', handleClick, true);
      };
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
      observer?.disconnect();
      root.removeEventListener('click', handleClick, true);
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

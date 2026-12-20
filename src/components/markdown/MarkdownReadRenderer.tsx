import React, { useEffect, useMemo, useRef } from 'react';
import { MDXEditor, type MDXEditorMethods } from '@mdxeditor/editor';
import '@mdxeditor/editor/style.css';
import './MarkdownReadRenderer.css';
import { useTheme } from '../../context/ThemeContext';
import { isSafeExternalLinkUrl, isSafeImageSrc, resolveLocalMediaDisplayUrl } from '../../utils/urlUtils';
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
    let notifiedRendered = false;
    const EXPORT_IMAGE_TIMEOUT_MS = 6_000;
    const EXPORT_DOM_SETTLE_MS = 80;
    const EXPORT_MAX_WAIT_MS = 8_000;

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
        const rawSrc = image.getAttribute('src') || '';
        const resolvedSrc = resolveLocalMediaDisplayUrl(rawSrc);
        if (!isSafeImageSrc(resolvedSrc)) {
          image.removeAttribute('src');
          return;
        }
        if (resolvedSrc !== rawSrc) {
          image.setAttribute('src', resolvedSrc);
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

    if (!isExportMode) {
      const observer = typeof MutationObserver !== 'undefined'
        ? new MutationObserver(() => {
          if (!cancelled) {
            sanitizeDom();
          }
        })
        : null;
      observer?.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'src'] });
      onRendered?.();
      return () => {
        cancelled = true;
        observer?.disconnect();
        root.removeEventListener('click', handleClick, true);
      };
    }

    const pendingImages = new Map<HTMLImageElement, () => void>();
    const settledImages = new WeakSet<HTMLImageElement>();
    let settleTimer: ReturnType<typeof setTimeout> | null = null;
    let maxWaitTimer: ReturnType<typeof setTimeout> | null = null;

    const notifyRenderedOnce = () => {
      if (cancelled || notifiedRendered) return;
      notifiedRendered = true;
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      if (maxWaitTimer !== null) {
        clearTimeout(maxWaitTimer);
        maxWaitTimer = null;
      }
      onRendered?.();
    };

    const scheduleSettleCheck = () => {
      if (cancelled || notifiedRendered) return;
      if (settleTimer !== null) {
        clearTimeout(settleTimer);
      }
      if (pendingImages.size > 0) {
        settleTimer = null;
        return;
      }
      settleTimer = setTimeout(() => {
        if (!cancelled && pendingImages.size === 0) {
          notifyRenderedOnce();
        }
      }, EXPORT_DOM_SETTLE_MS);
    };

    const trackImages = (images: HTMLImageElement[]) => {
      images.forEach((image) => {
        if (settledImages.has(image) || pendingImages.has(image)) return;
        if (image.complete) {
          settledImages.add(image);
          return;
        }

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
        } else if (image.complete) {
          finishImage();
        }
      });
    };

    trackImages(validImages);
    const observer = typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
        if (cancelled) return;
        trackImages(sanitizeDom());
        scheduleSettleCheck();
      })
      : null;
    observer?.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['href', 'src'] });

    maxWaitTimer = setTimeout(notifyRenderedOnce, EXPORT_MAX_WAIT_MS);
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
      pendingImages.forEach((cleanupFn) => cleanupFn());
      pendingImages.clear();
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

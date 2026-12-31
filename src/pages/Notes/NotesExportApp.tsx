import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getNotesAPI } from '../../services/notes';
import { ensureLocalMediaAuthorized } from '../../services/mediaAuthorization';
import { getBasename, getDirname } from './utils/path';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import { extractSafeMarkdownImageCandidates } from '../../components/markdown/markdownImageScan';
import {
  decodeHtmlEntities,
  sanitizeMarkdownHtml,
} from '../../utils/htmlSanitize';
import {
  localMediaSourceToFilePath,
  type LocalMediaResolveOptions,
} from '../../utils/urlUtils';
import { stripYamlFrontmatter } from '../../utils/markdownPlainText';
import './notes-export-print.css';

type ExportStatus = 'loading' | 'ready' | 'error';

const NotesExportRenderer = React.lazy(() => import('./NotesExportRenderer'));
const exportRendererLoadingFallback = (
  <div data-export-loading-placeholder="true" style={{ color: '#6b7280' }}>
    正在准备导出…
  </div>
);

const EXPORT_MEDIA_PREAUTH_TIMEOUT_MS = 2_000;
const EXPORT_CONTENT_PAINT_WAIT_MS = 2_000;

const PAINTED_MEDIA_OR_BLOCK_SELECTOR = [
  'img',
  'hr',
  'table',
  'pre',
  'code',
  '[data-editor-block-type]',
  '[class*="codeMirror"]',
  '.lm-fallback-codeblock',
].join(', ');

const hasUnmountedCodeMirrorWrapper = (container: HTMLElement): boolean => (
  Array.from(container.querySelectorAll('[class*="codeMirrorWrapper"]'))
    .some((wrapper) => !wrapper.querySelector('.cm-content'))
);

/**
 * 轻量提取 Markdown 中可能引用本地图片的链接与 `<img src="...">` 路径，
 * 避免在缺少笔记路径时提前引入 MDXEditor 依赖。
 */
const extractRawLocalImagePathsForPreauth = (
  markdown: string,
  resolveOptions?: LocalMediaResolveOptions,
): string[] => {
  if (!markdown) return [];
  const sanitizedMarkdown = sanitizeMarkdownHtml(markdown, resolveOptions);
  const candidates = extractSafeMarkdownImageCandidates(sanitizedMarkdown);

  const seen = new Set<string>();
  const localPaths: string[] = [];
  for (const candidate of candidates) {
    const decodedCandidate = decodeHtmlEntities(candidate).trim();
    if (!decodedCandidate) continue;
    const filePath = localMediaSourceToFilePath(decodedCandidate, resolveOptions);
    if (!filePath || seen.has(filePath)) continue;
    seen.add(filePath);
    localPaths.push(filePath);
  }
  return localPaths;
};

const hasPaintedExportContent = (container: HTMLElement | null): boolean => {
  if (!container) return false;
  if (container.querySelector('[data-export-loading-placeholder="true"]')) {
    return false;
  }
  if (hasUnmountedCodeMirrorWrapper(container)) {
    return false;
  }
  if ((container.textContent ?? '').trim().length > 0) {
    return true;
  }
  return Boolean(container.querySelector(PAINTED_MEDIA_OR_BLOCK_SELECTOR));
};

const markdownStartsWithH1 = (rawMarkdown: string): boolean => {
  const withoutFm = stripYamlFrontmatter(rawMarkdown);
  return /^#[ \t]+\S/.test(withoutFm.trimStart());
};

interface ExportErrorBoundaryProps {
  markdown: string;
  onFallbackRendered: () => void;
  children: React.ReactNode;
}

interface ExportErrorBoundaryState {
  hasError: boolean;
}

class ExportRenderErrorBoundary extends React.Component<
  ExportErrorBoundaryProps,
  ExportErrorBoundaryState
> {
  state: ExportErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ExportErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: ExportErrorBoundaryProps, prevState: ExportErrorBoundaryState) {
    if (prevProps.markdown !== this.props.markdown && this.state.hasError) {
      this.setState({ hasError: false });
      return;
    }
    if (!prevState.hasError && this.state.hasError) {
      this.props.onFallbackRendered();
    }
  }

  componentDidMount() {
    if (this.state.hasError) {
      this.props.onFallbackRendered();
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <pre
          data-testid="notes-export-error-boundary-fallback"
          style={{
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            fontFamily: 'inherit',
            fontSize: 15,
            lineHeight: 1.8,
            margin: 0,
          }}
        >
          {this.props.markdown}
        </pre>
      );
    }
    return this.props.children;
  }
}

const NotesExportApp: React.FC = () => {
  const searchParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const filePath = useMemo(() => searchParams.get('filePath') || '', [searchParams]);
  const queryRootDir = useMemo(() => searchParams.get('rootPath') || null, [searchParams]);
  const baseDir = useMemo(() => (filePath ? getDirname(filePath) || null : null), [filePath]);
  const [rootDir, setRootDir] = useState<string | null>(queryRootDir);
  const [status, setStatus] = useState<ExportStatus>('loading');
  const [markdown, setMarkdown] = useState('');
  const [error, setError] = useState('');
  const [isRendererReady, setIsRendererReady] = useState(false);
  const contentContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let disposed = false;

    const loadNote = async () => {
      setIsRendererReady(false);
      if (!filePath) {
        if (disposed) return;
        setStatus('error');
        setError('缺少笔记路径');
        return;
      }

      try {
        const res = await getNotesAPI().readFile(filePath);
        if (disposed) return;

        if (!res.success || typeof res.content !== 'string') {
          setStatus('error');
          setError(toAppUserFriendlyError(res.error, '加载笔记失败'));
          return;
        }

        const resRootPath = (res as { rootPath?: unknown }).rootPath;
        const resolvedRootDir =
          typeof resRootPath === 'string' && resRootPath.trim()
            ? resRootPath.trim()
            : queryRootDir;
        setRootDir(resolvedRootDir);

        // 在渲染前尽力完成导出窗口内本地图片（含相对路径与 <img src="...">）路径授权，避免首屏请求返回 403。
        const localPaths = extractRawLocalImagePathsForPreauth(res.content, {
          baseDir,
          rootDir: resolvedRootDir,
          requireRootDir: true,
        });
        if (localPaths.length > 0 && window.electronAPI?.authorizeMediaPaths) {
          let preauthTimer: ReturnType<typeof setTimeout> | null = null;
          try {
            await Promise.race([
              ensureLocalMediaAuthorized(localPaths),
              new Promise<void>((resolve) => {
                preauthTimer = setTimeout(resolve, EXPORT_MEDIA_PREAUTH_TIMEOUT_MS);
              }),
            ]);
          } catch {
            // 授权失败时仍继续渲染，由图片加载链路兜底。
          } finally {
            if (preauthTimer !== null) {
              clearTimeout(preauthTimer);
            }
          }
          if (disposed) return;
        }

        setMarkdown(res.content);
        setStatus('ready');
      } catch (err) {
        if (disposed) return;
        setStatus('error');
        setError(toAppUserFriendlyError(err, '加载笔记失败'));
      }
    };

    void loadNote();

    return () => {
      disposed = true;
    };
  }, [baseDir, filePath, queryRootDir]);

  useEffect(() => {
    if (status !== 'ready') {
      setIsRendererReady(false);
    }
  }, [status]);

  useEffect(() => {
    const docEl = document.documentElement;
    const bodyEl = document.body;
    const rootEl = document.getElementById('root');

    const prevDocHeight = docEl.style.height;
    const prevDocOverflow = docEl.style.overflow;
    const prevBodyHeight = bodyEl.style.height;
    const prevBodyOverflow = bodyEl.style.overflow;
    const prevRootHeight = rootEl?.style.height ?? '';
    const prevRootOverflow = rootEl?.style.overflow ?? '';

    docEl.style.height = 'auto';
    docEl.style.overflow = 'visible';
    bodyEl.style.height = 'auto';
    bodyEl.style.overflow = 'visible';
    if (rootEl) {
      rootEl.style.height = 'auto';
      rootEl.style.overflow = 'visible';
    }

    return () => {
      docEl.style.height = prevDocHeight;
      docEl.style.overflow = prevDocOverflow;
      bodyEl.style.height = prevBodyHeight;
      bodyEl.style.overflow = prevBodyOverflow;
      if (rootEl) {
        rootEl.style.height = prevRootHeight;
        rootEl.style.overflow = prevRootOverflow;
      }
    };
  }, []);

  useEffect(() => {
    if (status === 'loading') return;
    if (status === 'ready' && !isRendererReady) return;

    let cancelled = false;
    let frameA = 0;
    let frameB = 0;
    let paintWaitTimer: ReturnType<typeof setTimeout> | null = null;
    let observer: MutationObserver | null = null;

    const cleanup = () => {
      cancelled = true;
      if (frameA) {
        window.cancelAnimationFrame(frameA);
        frameA = 0;
      }
      if (frameB) {
        window.cancelAnimationFrame(frameB);
        frameB = 0;
      }
      if (paintWaitTimer !== null) {
        clearTimeout(paintWaitTimer);
        paintWaitTimer = null;
      }
      observer?.disconnect();
      observer = null;
    };

    const scheduleNotify = () => {
      if (cancelled) return;
      frameA = window.requestAnimationFrame(() => {
        if (cancelled) return;
        frameB = window.requestAnimationFrame(() => {
          if (cancelled) return;
          if (status === 'error') {
            window.notesExportInternal?.notifyError?.(error);
            return;
          }
          window.notesExportInternal?.notifyReady();
        });
      });
    };

    if (status === 'error' || markdown.trim().length === 0) {
      scheduleNotify();
      return cleanup;
    }

    // 确认非空笔记在页面中确实已绘制正文内容（含 CodeMirror 代码块完成挂载），杜绝空代码块或空白 PDF。
    if (hasPaintedExportContent(contentContainerRef.current)) {
      scheduleNotify();
      return cleanup;
    }

    const container = contentContainerRef.current;
    if (container && typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver(() => {
        if (cancelled) return;
        if (hasPaintedExportContent(container)) {
          observer?.disconnect();
          observer = null;
          if (paintWaitTimer !== null) {
            clearTimeout(paintWaitTimer);
            paintWaitTimer = null;
          }
          scheduleNotify();
        }
      });
      observer.observe(container, { childList: true, subtree: true, characterData: true, attributes: true });
    }

    paintWaitTimer = setTimeout(() => {
      if (cancelled) return;
      observer?.disconnect();
      observer = null;
      const containerEl = contentContainerRef.current;
      const isStillPlaceholder = Boolean(containerEl?.querySelector('[data-export-loading-placeholder="true"]'));
      if (hasPaintedExportContent(containerEl)) {
        scheduleNotify();
      } else if (!isStillPlaceholder && (containerEl?.textContent ?? '').trim().length > 0) {
        scheduleNotify();
      } else {
        window.notesExportInternal?.notifyError?.('笔记内容渲染为空，已取消导出空白 PDF');
      }
    }, EXPORT_CONTENT_PAINT_WAIT_MS);

    return cleanup;
  }, [error, isRendererReady, markdown, status]);

  const handleRendererReady = useCallback(() => {
    setIsRendererReady(true);
  }, []);

  const title = filePath ? getBasename(filePath).replace(/\.md$/i, '') : '笔记导出';
  const showHeaderTitle = !(status === 'ready' && markdownStartsWithH1(markdown));

  return (
    <div
      className="notes-export-root"
      style={{
        minHeight: '100vh',
        height: 'auto',
        overflow: 'visible',
        background: '#ffffff',
        color: '#111827',
        padding: '24px 28px',
        boxSizing: 'border-box',
      }}
    >
      <div style={{ maxWidth: 700, width: '100%', margin: '0 auto' }}>
        {showHeaderTitle ? (
          <header style={{ marginBottom: 24 }}>
            <div style={{ fontSize: 12, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#6b7280' }}>
              笔记导出
            </div>
            <h1 style={{ margin: '8px 0 0', fontSize: 28, lineHeight: 1.25 }}>{title}</h1>
          </header>
        ) : null}

        {status === 'loading' && <div style={{ color: '#6b7280' }}>正在准备导出…</div>}

        {status === 'error' && (
          <div
            style={{
              border: '1px solid #fecaca',
              background: '#fef2f2',
              color: '#991b1b',
              borderRadius: 12,
              padding: 20,
            }}
          >
            {error}
          </div>
        )}

        {status === 'ready' && (
          <div ref={contentContainerRef} data-testid="notes-export-content-host">
            <ExportRenderErrorBoundary markdown={markdown} onFallbackRendered={handleRendererReady}>
              <Suspense fallback={exportRendererLoadingFallback}>
                <NotesExportRenderer
                  markdown={markdown}
                  baseDir={baseDir}
                  rootDir={rootDir}
                  onRendered={handleRendererReady}
                />
              </Suspense>
            </ExportRenderErrorBoundary>
          </div>
        )}
      </div>
    </div>
  );
};

export default NotesExportApp;

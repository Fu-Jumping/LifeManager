import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { getNotesAPI } from '../../services/notes';
import { getBasename } from './utils/path';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';

type ExportStatus = 'loading' | 'ready' | 'error';

const NotesExportRenderer = React.lazy(() => import('./NotesExportRenderer'));
const exportRendererLoadingFallback = <div style={{ color: '#6b7280' }}>正在准备导出…</div>;

const NotesExportApp: React.FC = () => {
  const filePath = useMemo(() => new URLSearchParams(window.location.search).get('filePath') || '', []);
  const [status, setStatus] = useState<ExportStatus>('loading');
  const [markdown, setMarkdown] = useState('');
  const [error, setError] = useState('');
  const [isRendererReady, setIsRendererReady] = useState(false);

  useEffect(() => {
    let disposed = false;

    const loadNote = async () => {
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
  }, [filePath]);

  useEffect(() => {
    if (status !== 'ready') {
      setIsRendererReady(false);
      return;
    }

    setIsRendererReady(false);
  }, [markdown, status]);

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

    let frameA = 0;
    let frameB = 0;
    frameA = window.requestAnimationFrame(() => {
      frameB = window.requestAnimationFrame(() => {
        if (status === 'error') {
          window.notesExportInternal?.notifyError?.(error);
          return;
        }
        window.notesExportInternal?.notifyReady();
      });
    });

    return () => {
      if (frameA) window.cancelAnimationFrame(frameA);
      if (frameB) window.cancelAnimationFrame(frameB);
    };
  }, [error, isRendererReady, markdown, status]);

  const handleRendererReady = useCallback(() => {
    setIsRendererReady(true);
  }, []);

  const title = filePath ? getBasename(filePath).replace(/\.md$/i, '') : '笔记导出';

  return (
    <div
      className="notes-export-root"
      style={{
        minHeight: '100vh',
        height: 'auto',
        overflow: 'visible',
        background: '#ffffff',
        color: '#111827',
        padding: '48px 56px',
        boxSizing: 'border-box',
      }}
    >
      <div style={{ maxWidth: 760, margin: '0 auto' }}>
        <header style={{ marginBottom: 24 }}>
          <div style={{ fontSize: 14, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#6b7280' }}>
            笔记导出
          </div>
          <h1 style={{ margin: '8px 0 0', fontSize: 30, lineHeight: 1.2 }}>{title}</h1>
        </header>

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
          <Suspense fallback={exportRendererLoadingFallback}>
            <NotesExportRenderer markdown={markdown} onRendered={handleRendererReady} />
          </Suspense>
        )}
      </div>
    </div>
  );
};

export default NotesExportApp;

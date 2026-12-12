import React, { Suspense, useEffect, useMemo, useState } from 'react';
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

      const res = await getNotesAPI().readFile(filePath);
      if (disposed) return;

      if (!res.success || typeof res.content !== 'string') {
        setStatus('error');
        setError(toAppUserFriendlyError(res.error, '加载笔记失败'));
        return;
      }

      setMarkdown(res.content);
      setStatus('ready');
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
    const shouldNotifyReady = status === 'error' || (status === 'ready' && isRendererReady);
    if (!shouldNotifyReady) return;

    let frameA = 0;
    let frameB = 0;
    frameA = window.requestAnimationFrame(() => {
      frameB = window.requestAnimationFrame(() => {
        window.notesExportInternal?.notifyReady();
      });
    });

    return () => {
      if (frameA) window.cancelAnimationFrame(frameA);
      if (frameB) window.cancelAnimationFrame(frameB);
    };
  }, [error, isRendererReady, markdown, status]);

  const title = filePath ? getBasename(filePath).replace(/\.md$/i, '') : '笔记导出';

  return (
    <div
      style={{
        minHeight: '100vh',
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
            <NotesExportRenderer markdown={markdown} onRendered={() => setIsRendererReady(true)} />
          </Suspense>
        )}
      </div>
    </div>
  );
};

export default NotesExportApp;

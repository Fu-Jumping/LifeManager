import React, { useEffect, useMemo, useState } from 'react';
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
  MDXEditor,
  quotePlugin,
  tablePlugin,
  thematicBreakPlugin,
} from '@mdxeditor/editor';
import '@mdxeditor/editor/style.css';
import { getNotesAPI } from '../../services/notes';
import { getBasename } from './utils/path';

type ExportStatus = 'loading' | 'ready' | 'error';

const codeBlockLanguages: Record<string, string> = {
  txt: 'Plain text',
  ts: 'TypeScript',
  tsx: 'TSX',
  js: 'JavaScript',
  jsx: 'JSX',
  json: 'JSON',
  md: 'Markdown',
  css: 'CSS',
  html: 'HTML',
  bash: 'Bash',
  sql: 'SQL',
  yaml: 'YAML',
  py: 'Python',
  java: 'Java',
  cpp: 'C++',
  c: 'C',
  cs: 'C#',
  go: 'Go',
  rs: 'Rust',
  php: 'PHP',
  rb: 'Ruby',
  swift: 'Swift',
  kt: 'Kotlin',
  xml: 'XML',
  dockerfile: 'Dockerfile',
  sh: 'Shell',
  zsh: 'Zsh',
};

const NotesExportApp: React.FC = () => {
  const filePath = useMemo(() => new URLSearchParams(window.location.search).get('filePath') || '', []);
  const [status, setStatus] = useState<ExportStatus>('loading');
  const [markdown, setMarkdown] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let disposed = false;

    const loadNote = async () => {
      if (!filePath) {
        if (disposed) return;
        setStatus('error');
        setError('Missing note path');
        return;
      }

      const res = await getNotesAPI().readFile(filePath);
      if (disposed) return;

      if (!res.success || typeof res.content !== 'string') {
        setStatus('error');
        setError(res.error || 'Failed to load note');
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
    if (status === 'loading') return;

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
  }, [status, markdown, error]);

  const title = filePath ? getBasename(filePath).replace(/\.md$/i, '') : 'Note export';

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
            Notes Export
          </div>
          <h1 style={{ margin: '8px 0 0', fontSize: 30, lineHeight: 1.2 }}>{title}</h1>
        </header>

        {status === 'loading' && <div style={{ color: '#6b7280' }}>Preparing export…</div>}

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
          <MDXEditor
            markdown={markdown}
            readOnly
            className="notes-export-mdx"
            plugins={[
              headingsPlugin(),
              listsPlugin(),
              quotePlugin(),
              thematicBreakPlugin(),
              linkPlugin(),
              linkDialogPlugin(),
              imagePlugin(),
              tablePlugin(),
              frontmatterPlugin(),
              codeBlockPlugin({ defaultCodeBlockLanguage: 'txt' }),
              codeMirrorPlugin({
                codeBlockLanguages,
                autoLoadLanguageSupport: true,
              }),
              directivesPlugin({ directiveDescriptors: [AdmonitionDirectiveDescriptor] }),
            ]}
          />
        )}
      </div>
    </div>
  );
};

export default NotesExportApp;

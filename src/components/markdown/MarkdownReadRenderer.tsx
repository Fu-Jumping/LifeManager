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
  const rootClassName = [
    'markdown-read-renderer',
    `markdown-read-renderer--${displayMode}`,
    `markdown-read-renderer--${variant}`,
    className,
  ]
    .filter(Boolean)
    .join(' ');

  useEffect(() => {
    onRendered?.();
  }, [markdown, onRendered]);

  return (
    <section className={rootClassName} aria-label={ariaLabel} data-testid={testId}>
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

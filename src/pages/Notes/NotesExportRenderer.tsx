import React from 'react';
import MarkdownReadRenderer from '../../components/markdown/MarkdownReadRenderer';

interface NotesExportRendererProps {
  markdown: string;
  baseDir?: string | null;
  rootDir?: string | null;
  onRendered?: () => void;
}

const NotesExportRenderer: React.FC<NotesExportRendererProps> = ({
  markdown,
  baseDir = null,
  rootDir = null,
  onRendered,
}) => (
  <MarkdownReadRenderer
    markdown={markdown}
    baseDir={baseDir}
    rootDir={rootDir}
    requireRootDir
    variant="export"
    displayMode="narrow"
    className="notes-export-markdown-renderer"
    ariaLabel="笔记导出阅读区"
    testId="notes-export-read-renderer"
    onRendered={onRendered}
  />
);

export default NotesExportRenderer;

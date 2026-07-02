import React from 'react';
import MarkdownReadRenderer from '../../components/markdown/MarkdownReadRenderer';

interface NotesExportRendererProps {
  markdown: string;
  onRendered?: () => void;
}

const NotesExportRenderer: React.FC<NotesExportRendererProps> = ({ markdown, onRendered }) => (
  <MarkdownReadRenderer
    markdown={markdown}
    variant="export"
    displayMode="narrow"
    className="notes-export-markdown-renderer"
    ariaLabel="笔记导出阅读区"
    testId="notes-export-read-renderer"
    onRendered={onRendered}
  />
);

export default NotesExportRenderer;

import React from 'react';
import MarkdownReadRenderer from '../../../../components/markdown/MarkdownReadRenderer';
import type { NotesEditorDisplayMode } from './notesEditorDisplayMode';

interface NotesReaderSurfaceProps {
  markdown: string;
  displayMode: NotesEditorDisplayMode;
}

const NotesReaderSurface: React.FC<NotesReaderSurfaceProps> = ({ markdown, displayMode }) => (
  <div className={`notes-reader-surface notes-reader-surface--${displayMode}`}>
    <MarkdownReadRenderer markdown={markdown} displayMode={displayMode} ariaLabel="笔记阅读区" />
  </div>
);

export default NotesReaderSurface;

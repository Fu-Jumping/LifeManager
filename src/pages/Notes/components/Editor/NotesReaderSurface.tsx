import React from 'react';
import MarkdownReadRenderer from '../../../../components/markdown/MarkdownReadRenderer';
import type { NotesEditorDisplayMode } from './notesEditorDisplayMode';

interface NotesReaderSurfaceProps {
  markdown: string;
  baseDir?: string | null;
  rootDir?: string | null;
  requireRootDir?: boolean;
  displayMode: NotesEditorDisplayMode;
}

const NotesReaderSurface: React.FC<NotesReaderSurfaceProps> = ({
  markdown,
  baseDir = null,
  rootDir = null,
  requireRootDir = true,
  displayMode,
}) => (
  <div className={`notes-reader-surface notes-reader-surface--${displayMode}`}>
    <MarkdownReadRenderer
      markdown={markdown}
      baseDir={baseDir}
      rootDir={rootDir}
      requireRootDir={requireRootDir}
      displayMode={displayMode}
      ariaLabel="笔记阅读区"
    />
  </div>
);

export default NotesReaderSurface;

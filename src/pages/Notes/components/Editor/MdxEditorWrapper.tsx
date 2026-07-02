import React, { useEffect, useRef, useState } from 'react';
import type { MDXEditorMethods } from '@mdxeditor/editor';
import '@mdxeditor/editor/style.css';
import {
  markdownPastePolicy,
  type MarkdownPasteClipboardSnapshot,
} from '../../../../components/markdown/markdownPastePolicy';
import { useTheme } from '../../../../context/ThemeContext';
import type { NotesSaveState } from '../../types';
import { getBasename } from '../../utils/path';
import NotesEditableMdxSurface from './NotesEditableMdxSurface';
import {
  readStoredDisplayMode,
  NOTES_EDITOR_DISPLAY_MODE_KEY,
  type NotesEditorDisplayMode,
} from './notesEditorDisplayMode';
import NotesEditorStatusbar from './NotesEditorStatusbar';
import NotesEditorTitlebar from './NotesEditorTitlebar';
import NotesReaderSurface from './NotesReaderSurface';

interface Props {
  markdown: string;
  fileName: string | null;
  relativePath?: string | null;
  onChange: (markdown: string) => void;
  onRename?: (newName: string) => boolean | void | Promise<boolean | void>;
  isSaving?: boolean;
  saveState?: NotesSaveState;
  titleEditable?: boolean;
}

const getDisplayTitle = (fileName: string | null): string => {
  if (!fileName) return '';
  return getBasename(fileName).replace(/\.md$/i, '');
};

const MdxEditorWrapper: React.FC<Props> = ({
  markdown,
  fileName,
  relativePath = null,
  onChange,
  onRename,
  isSaving = false,
  saveState,
  titleEditable = true,
}) => {
  const editorRef = useRef<MDXEditorMethods>(null);
  const { isDarkMode } = useTheme();

  const [title, setTitle] = useState(getDisplayTitle(fileName));
  const [charCount, setCharCount] = useState(0);
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [displayMode, setDisplayMode] = useState<NotesEditorDisplayMode>(() => readStoredDisplayMode());

  const resolvedSaveState: NotesSaveState = saveState ?? (isSaving ? 'saving' : 'idle');

  useEffect(() => {
    setTitle(getDisplayTitle(fileName));
    setIsPreviewMode(false);
  }, [fileName]);

  useEffect(() => {
    setCharCount(markdown.length);
  }, [markdown]);

  useEffect(() => {
    localStorage.setItem(NOTES_EDITOR_DISPLAY_MODE_KEY, displayMode);
  }, [displayMode]);

  useEffect(() => {
    const className = 'notes-mdxeditor-dark-mode';
    if (isDarkMode) {
      document.body.classList.add(className);
    } else {
      document.body.classList.remove(className);
    }

    return () => {
      document.body.classList.remove(className);
    };
  }, [isDarkMode]);

  const handleTitleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    setTitle(event.target.value);
  };

  const handleTitleBlur = async () => {
    const previousTitle = getDisplayTitle(fileName);
    const nextTitle = title.trim();

    if (!fileName) return;

    if (!onRename) {
      setTitle(nextTitle || previousTitle);
      return;
    }

    if (!nextTitle || nextTitle === previousTitle) {
      setTitle(previousTitle);
      return;
    }

    try {
      const result = await onRename(nextTitle);
      if (result === false) {
        setTitle(previousTitle);
        return;
      }

      setTitle(nextTitle);
    } catch {
      setTitle(previousTitle);
    }
  };

  const toggleDisplayMode = () => {
    setDisplayMode((currentMode) => (currentMode === 'narrow' ? 'wide' : 'narrow'));
  };

  const handleEditablePasteCapture: React.ClipboardEventHandler<HTMLDivElement> = (event) => {
    if (isPreviewMode) {
      return;
    }

    const clipboardData = event.clipboardData;
    if (!clipboardData) {
      return;
    }

    const snapshot: MarkdownPasteClipboardSnapshot = {
      markdownText: clipboardData.getData('text/markdown') || null,
      plainText: clipboardData.getData('text/plain') || null,
      htmlText: clipboardData.getData('text/html') || null,
    };

    const decision = markdownPastePolicy(snapshot);
    if (!decision.shouldIntercept || !decision.insertMarkdown) {
      return;
    }

    const editor = editorRef.current;
    if (!editor) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();

    if (!event.currentTarget.contains(document.activeElement)) {
      editor.focus(undefined, { preventScroll: true });
    }

    editor.insertMarkdown(decision.insertMarkdown);
  };

  return (
    <div
      className="notes-editor-pane"
      style={{ height: '100%', minHeight: 0, minWidth: 0, width: '100%', flex: '1 1 auto', display: 'flex', flexDirection: 'column' }}
    >
      <NotesEditorTitlebar
        title={title}
        relativePath={relativePath}
        titleEditable={titleEditable}
        resolvedSaveState={resolvedSaveState}
        onTitleChange={handleTitleChange}
        onTitleBlur={() => {
          void handleTitleBlur();
        }}
      />

      <div className={`notes-editor-surface notes-editor-surface--${displayMode}`}>
        {isPreviewMode ? (
          <NotesReaderSurface markdown={markdown} displayMode={displayMode} />
        ) : (
          <NotesEditableMdxSurface
            markdown={markdown}
            fileName={fileName}
            displayMode={displayMode}
            isDarkMode={isDarkMode}
            editorRef={editorRef}
            onPasteCapture={handleEditablePasteCapture}
            onChange={onChange}
          />
        )}
      </div>

      <NotesEditorStatusbar
        charCount={charCount}
        displayMode={displayMode}
        isPreviewMode={isPreviewMode}
        onToggleDisplayMode={toggleDisplayMode}
        onTogglePreviewMode={() => setIsPreviewMode(!isPreviewMode)}
      />
    </div>
  );
};

export default MdxEditorWrapper;

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { message } from 'antd';
import type { MDXEditorMethods } from '@mdxeditor/editor';
import '@mdxeditor/editor/style.css';
import {
  markdownPastePolicy,
  type MarkdownPasteClipboardSnapshot,
} from '../../../../components/markdown/markdownPastePolicy';
import { useTheme } from '../../../../context/ThemeContext';
import { safeLocalStorageSetItem } from '../../../../utils/storage';
import { localMediaSourceToFilePath } from '../../../../utils/urlUtils';
import type { NotesSaveState } from '../../types';
import { countNotesCharacters } from '../../utils/outline';
import { getBasename, getDirname, validateNoteSegmentName } from '../../utils/path';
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
  baseDir?: string | null;
  rootDir?: string | null;
  requireRootDir?: boolean;
  relativePath?: string | null;
  sessionKey?: string | number;
  onChange: (markdown: string) => void;
  onRename?: (newName: string) => boolean | void | Promise<boolean | void>;
  isSaving?: boolean;
  saveState?: NotesSaveState;
  titleEditable?: boolean;
  showTitlebar?: boolean;
  fontFamily?: 'sans' | 'serif';
  fontSize?: 'sm' | 'md' | 'lg';
  metaBar?: React.ReactNode;
}

const LARGE_DOC_DEBOUNCE_THRESHOLD = 16_384;
const LARGE_DOC_STATS_DEBOUNCE_MS = 200;

const getDisplayTitle = (fileName: string | null): string => {
  if (!fileName) return '';
  return getBasename(fileName).replace(/\.md$/i, '');
};

const MdxEditorWrapper: React.FC<Props> = ({
  markdown,
  fileName,
  baseDir,
  rootDir = null,
  requireRootDir = true,
  relativePath = null,
  sessionKey,
  onChange,
  onRename,
  isSaving = false,
  saveState,
  titleEditable = true,
  showTitlebar = true,
  fontFamily = 'sans',
  fontSize = 'md',
  metaBar,
}) => {
  const editorRef = useRef<MDXEditorMethods>(null);
  const safeInsertMarkdownRef = useRef<((markdownToInsert: string) => boolean) | null>(null);
  const { isDarkMode } = useTheme();
  const effectiveSessionKey = sessionKey ?? fileName ?? 'notes-empty-editor';

  const [title, setTitle] = useState(getDisplayTitle(fileName));
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [isSourceMode, setIsSourceMode] = useState(false);
  const [displayMode, setDisplayMode] = useState<NotesEditorDisplayMode>(() => readStoredDisplayMode());

  const resolvedSaveState: NotesSaveState = saveState ?? (isSaving ? 'saving' : 'idle');
  const [settledStatsInput, setSettledStatsInput] = useState<{
    sessionKey: string | number;
    markdown: string;
  }>(() => ({ sessionKey: effectiveSessionKey, markdown }));

  const shouldComputeCharCountSync =
    markdown.length <= LARGE_DOC_DEBOUNCE_THRESHOLD
    || settledStatsInput.sessionKey !== effectiveSessionKey;
  const effectiveStatsMarkdown = shouldComputeCharCountSync
    ? markdown
    : settledStatsInput.markdown;

  useEffect(() => {
    if (
      markdown.length <= LARGE_DOC_DEBOUNCE_THRESHOLD
      || settledStatsInput.sessionKey !== effectiveSessionKey
    ) {
      setSettledStatsInput((prev) => (
        prev.sessionKey === effectiveSessionKey && prev.markdown === markdown
          ? prev
          : { sessionKey: effectiveSessionKey, markdown }
      ));
      return;
    }
    if (settledStatsInput.markdown === markdown) {
      return;
    }
    const timer = window.setTimeout(() => {
      setSettledStatsInput({ sessionKey: effectiveSessionKey, markdown });
    }, LARGE_DOC_STATS_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [effectiveSessionKey, markdown, settledStatsInput.markdown, settledStatsInput.sessionKey]);

  const charCount = useMemo(
    () => countNotesCharacters(effectiveStatsMarkdown),
    [effectiveStatsMarkdown],
  );
  const effectiveBaseDir = useMemo(() => {
    if (baseDir !== undefined) {
      return baseDir || null;
    }
    if (fileName && localMediaSourceToFilePath(fileName)) {
      return getDirname(fileName) || null;
    }
    return null;
  }, [baseDir, fileName]);

  const fileNameRef = useRef(fileName);
  const isRenamingRef = useRef(false);
  fileNameRef.current = fileName;

  useEffect(() => {
    setTitle(getDisplayTitle(fileName));
  }, [fileName]);

  useEffect(() => {
    setIsPreviewMode(false);
    setIsSourceMode(false);
  }, [effectiveSessionKey]);

  useEffect(() => {
    safeLocalStorageSetItem(NOTES_EDITOR_DISPLAY_MODE_KEY, displayMode);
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
    const sourceFileName = fileNameRef.current;
    const previousTitle = getDisplayTitle(sourceFileName);
    const nextTitle = title.trim();

    if (!sourceFileName || isRenamingRef.current) return;

    if (!onRename) {
      setTitle(nextTitle || previousTitle);
      return;
    }

    if (!nextTitle || nextTitle === previousTitle) {
      setTitle(previousTitle);
      return;
    }

    const validationError = validateNoteSegmentName(title);
    if (validationError) {
      message.warning(validationError);
      setTitle(previousTitle);
      return;
    }

    isRenamingRef.current = true;
    try {
      const result = await onRename(nextTitle);
      if (result === false) {
        if (fileNameRef.current === sourceFileName) {
          setTitle(previousTitle);
        }
        return;
      }

      if (fileNameRef.current === sourceFileName) {
        setTitle(nextTitle);
      }
    } catch {
      if (fileNameRef.current === sourceFileName) {
        setTitle(previousTitle);
      }
    } finally {
      isRenamingRef.current = false;
    }
  };

  const toggleDisplayMode = () => {
    setDisplayMode((currentMode) => (currentMode === 'narrow' ? 'wide' : 'narrow'));
  };

  useEffect(() => {
    const handler = () => setDisplayMode((currentMode) => (currentMode === 'narrow' ? 'wide' : 'narrow'));
    window.addEventListener('notes-toggle-display-mode', handler);
    return () => window.removeEventListener('notes-toggle-display-mode', handler);
  }, []);

  const handleEditablePasteCapture: React.ClipboardEventHandler<HTMLDivElement> = (event) => {
    if (isPreviewMode || isSourceMode) {
      return;
    }
    const target = event.target;
    if (
      target instanceof Element
      && (
        target.closest('.cm-editor, .cm-content, input, textarea, [role="dialog"]')
        || (
          Boolean(event.currentTarget.querySelector('.mdxeditor-root-contenteditable'))
          && target !== event.currentTarget
          && !target.closest('.mdxeditor-root-contenteditable')
        )
      )
    ) {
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

    const safeInsert = safeInsertMarkdownRef.current;
    const inserted = safeInsert
      ? safeInsert(decision.insertMarkdown)
      : (editor.insertMarkdown(decision.insertMarkdown), true);
    if (!inserted) {
      message.warning('粘贴内容包含无法直接解析的语法，已保留原文；如需完整粘贴请切换至源码模式');
    }
  };

  return (
    <div
      className="notes-editor-pane"
      style={{ height: '100%', minHeight: 0, minWidth: 0, width: '100%', flex: '1 1 auto', display: 'flex', flexDirection: 'column' }}
    >
      {showTitlebar ? (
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
      ) : null}

      <div
        className={`notes-editor-surface notes-editor-surface--${displayMode}`}
        style={{
          '--notes-content-font': fontFamily === 'serif' ? 'Georgia, "Noto Serif SC", serif' : 'var(--lm-paper-font)',
          '--notes-content-size': fontSize === 'sm' ? '13.5px' : fontSize === 'lg' ? '16.5px' : '15px',
        } as React.CSSProperties}
      >
        {metaBar}
        <NotesEditableMdxSurface
          markdown={markdown}
          fileName={fileName}
          baseDir={effectiveBaseDir}
          rootDir={rootDir}
          requireRootDir={requireRootDir}
          sessionKey={effectiveSessionKey}
          hidden={isSourceMode || isPreviewMode}
          displayMode={displayMode}
          isDarkMode={isDarkMode}
          editorRef={editorRef}
          safeInsertMarkdownRef={safeInsertMarkdownRef}
          onPasteCapture={handleEditablePasteCapture}
          onChange={onChange}
          onSwitchToSourceMode={() => {
            setIsPreviewMode(false);
            setIsSourceMode(true);
          }}
        />
        {isSourceMode ? (
          <textarea
            className="notes-editor-source"
            aria-label="Markdown 源码"
            value={markdown}
            spellCheck={false}
            onChange={(event) => onChange(event.target.value)}
          />
        ) : null}
        {isPreviewMode ? (
          <NotesReaderSurface
            markdown={markdown}
            baseDir={effectiveBaseDir}
            rootDir={rootDir}
            requireRootDir={requireRootDir}
            displayMode={displayMode}
          />
        ) : null}
      </div>

      <NotesEditorStatusbar
        charCount={charCount}
        readMinutes={Math.max(1, Math.ceil(charCount / 320))}
        saveState={resolvedSaveState}
        displayMode={displayMode}
        isPreviewMode={isPreviewMode}
        isSourceMode={isSourceMode}
        onToggleDisplayMode={toggleDisplayMode}
        onSetEditorMode={(mode) => {
          setIsSourceMode(mode === 'source');
          setIsPreviewMode(mode === 'preview');
        }}
      />
    </div>
  );
};

export default MdxEditorWrapper;

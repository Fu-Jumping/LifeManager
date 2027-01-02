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
  NOTES_DOC_WIDTH_DEFAULT,
  NOTES_DOC_WIDTH_MIN,
  NOTES_DOC_WIDTH_MAX,
  NOTES_EDITOR_DISPLAY_MODE_KEY,
  clampNotesDocWidth,
  readStoredDisplayMode,
  readStoredDocWidth,
  writeStoredDocWidth,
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
  uploadImageMode?: 'notes' | 'journal';
  relativePath?: string | null;
  sessionKey?: string | number;
  onChange: (markdown: string) => void;
  onRename?: (newName: string) => boolean | void | Promise<boolean | void>;
  isSaving?: boolean;
  saveState?: NotesSaveState;
  readOnly?: boolean;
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
  uploadImageMode = 'notes',
  relativePath = null,
  sessionKey,
  onChange,
  onRename,
  isSaving = false,
  saveState,
  readOnly = false,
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
  const [docWidth, setDocWidth] = useState<number>(() => readStoredDocWidth());
  const [isWidthHover, setIsWidthHover] = useState(false);
  const [isWidthDragging, setIsWidthDragging] = useState(false);
  const [widthBadge, setWidthBadge] = useState<{ text: string; top: number; left: number } | null>(null);
  const [guideOffsets, setGuideOffsets] = useState<{ left: number; right: number } | null>(null);
  const editorSurfaceRef = useRef<HTMLDivElement | null>(null);
  const widthDragCleanupRef = useRef<(() => void) | null>(null);
  const isWidthDraggingRef = useRef(false);
  const docWidthRef = useRef(docWidth);
  docWidthRef.current = docWidth;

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
    try {
      safeLocalStorageSetItem(NOTES_EDITOR_DISPLAY_MODE_KEY, displayMode);
    } catch {
      // 忽略禁用或已满的 localStorage 异常
    }
    window.dispatchEvent(new CustomEvent('notes-display-mode-changed', { detail: { mode: displayMode } }));
  }, [displayMode]);

  useEffect(() => {
    writeStoredDocWidth(docWidth);
  }, [docWidth]);

  useEffect(() => () => {
    widthDragCleanupRef.current?.();
  }, []);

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
    if (readOnly) return;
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
    const toggleHandler = () => setDisplayMode((currentMode) => (currentMode === 'narrow' ? 'wide' : 'narrow'));
    const setHandler = (event: Event) => {
      const nextMode = (event as CustomEvent<{ mode?: NotesEditorDisplayMode }>).detail?.mode;
      if (nextMode === 'narrow' || nextMode === 'wide') {
        setDisplayMode(nextMode);
      }
    };
    window.addEventListener('notes-toggle-display-mode', toggleHandler);
    window.addEventListener('notes-set-display-mode', setHandler);
    return () => {
      window.removeEventListener('notes-toggle-display-mode', toggleHandler);
      window.removeEventListener('notes-set-display-mode', setHandler);
    };
  }, []);

  const resolveContentBox = (surfaceEl: HTMLDivElement): HTMLElement | null => {
    if (isSourceMode) {
      return surfaceEl.querySelector<HTMLElement>('.notes-editor-source');
    }
    if (isPreviewMode) {
      return (
        surfaceEl.querySelector<HTMLElement>('.notes-reader-surface .markdown-read-renderer')
        ?? surfaceEl.querySelector<HTMLElement>('.notes-reader-surface')
      );
    }
    return (
      surfaceEl.querySelector<HTMLElement>('.notes-mdxeditor [class*="rootContentEditableWrapper"] > div:first-child')
      ?? surfaceEl.querySelector<HTMLElement>('.notes-editor-source')
    );
  };

  const detectWidthMarginSide = (
    event: { clientX: number; target: EventTarget | null },
    surfaceEl: HTMLDivElement,
  ): { side: 'left' | 'right'; box: HTMLElement } | null => {
    const targetEl = event.target instanceof Element ? event.target : null;
    if (
      targetEl?.closest('button, a, input, select, [role="toolbar"], .mdxeditor-toolbar, [class*="toolbarRoot"], .notes-tag-chip, .notes-meta-bar, .notes-width-badge, .notes-editor-parse-error')
    ) {
      return null;
    }
    const box = resolveContentBox(surfaceEl);
    if (!box) return null;
    const surfaceRect = surfaceEl.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    if (surfaceRect.width <= 0 || boxRect.width <= 0) return null;
    const contentRight = surfaceRect.left + surfaceEl.clientWidth;
    if (event.clientX > contentRight - 2) return null;

    const insideEditor = Boolean(targetEl && box.contains(targetEl));
    // MD-12: 编辑区正文内部不再侵入 10px 劫持向右选文字，仅在版心外侧空白边缘触发拖拽改宽。
    const innerTol = insideEditor ? 0 : 12;
    const outerTol = 28;
    const leftEdge = boxRect.left;
    const rightEdge = boxRect.right;

    if (
      (event.clientX >= surfaceRect.left && event.clientX <= leftEdge + innerTol)
      && (event.clientX >= leftEdge - outerTol || !insideEditor)
    ) {
      return { side: 'left', box };
    }
    if (
      (event.clientX >= rightEdge - innerTol && event.clientX <= contentRight - 2)
      && (event.clientX <= rightEdge + outerTol || !insideEditor)
    ) {
      return { side: 'right', box };
    }
    return null;
  };

  const syncGuideOffsets = (surfaceEl: HTMLDivElement, box: HTMLElement | null) => {
    if (!box) {
      setGuideOffsets(null);
      return;
    }
    const surfaceRect = surfaceEl.getBoundingClientRect();
    const boxRect = box.getBoundingClientRect();
    const left = Math.max(4, Math.round(boxRect.left - surfaceRect.left - 16));
    const right = Math.max(4, Math.round(surfaceRect.right - boxRect.right - 16));
    setGuideOffsets({ left, right });
  };

  const handleSurfacePointerMove: React.PointerEventHandler<HTMLDivElement> = (event) => {
    if (isWidthDraggingRef.current) return;
    const surfaceEl = editorSurfaceRef.current;
    if (!surfaceEl) return;
    const hit = detectWidthMarginSide(event, surfaceEl);
    setIsWidthHover(Boolean(hit));
    if (hit) {
      syncGuideOffsets(surfaceEl, hit.box);
    }
  };

  const handleSurfacePointerLeave: React.PointerEventHandler<HTMLDivElement> = () => {
    if (!isWidthDraggingRef.current) {
      setIsWidthHover(false);
    }
  };

  const handleSurfaceDoubleClick: React.MouseEventHandler<HTMLDivElement> = (event) => {
    const surfaceEl = editorSurfaceRef.current;
    if (!surfaceEl) return;
    const hit = detectWidthMarginSide(event, surfaceEl);
    if (!hit) return;
    event.preventDefault();
    setDisplayMode('narrow');
    setDocWidth(NOTES_DOC_WIDTH_DEFAULT);
    writeStoredDocWidth(NOTES_DOC_WIDTH_DEFAULT);
    message.success(`已恢复默认文档宽度（${NOTES_DOC_WIDTH_DEFAULT}px）`);
  };

  const handleSurfacePointerDown: React.PointerEventHandler<HTMLDivElement> = (event) => {
    if (event.button !== 0) return;
    const surfaceEl = editorSurfaceRef.current;
    if (!surfaceEl) return;
    const hit = detectWidthMarginSide(event, surfaceEl);
    if (!hit) return;

    const { side, box } = hit;
    const startX = event.clientX;
    const startRectWidth = Math.round(box.getBoundingClientRect().width);
    const startWidth = startRectWidth > 0 ? startRectWidth : docWidthRef.current;
    const maxWidth = Math.min(
      NOTES_DOC_WIDTH_MAX,
      Math.max(NOTES_DOC_WIDTH_MIN, Math.floor(surfaceEl.clientWidth - 24)),
    );
    let activated = false;

    const updateBadge = (text: string) => {
      const rect = surfaceEl.getBoundingClientRect();
      setWidthBadge({
        text,
        top: Math.round(rect.top + 52),
        left: Math.round(rect.left + surfaceEl.clientWidth / 2),
      });
    };

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      window.removeEventListener('blur', onEnd);
      if (activated) {
        isWidthDraggingRef.current = false;
        setIsWidthDragging(false);
        setWidthBadge(null);
        document.body.style.userSelect = '';
        document.body.style.cursor = '';
      }
      if (widthDragCleanupRef.current === cleanup) {
        widthDragCleanupRef.current = null;
      }
    };

    const onMove = (ev: PointerEvent) => {
      const rawDx = ev.clientX - startX;
      if (!activated) {
        if (Math.abs(rawDx) <= 3) return;
        activated = true;
        isWidthDraggingRef.current = true;
        setIsWidthHover(false);
        setIsWidthDragging(true);
        document.body.style.userSelect = 'none';
        document.body.style.cursor = 'ew-resize';
      }
      ev.preventDefault();
      const delta = rawDx * (side === 'right' ? 2 : -2);
      const clamped = Math.min(maxWidth, clampNotesDocWidth(startWidth + delta));
      if (clamped >= maxWidth - 4) {
        setDisplayMode('wide');
        updateBadge(`铺满 · ${maxWidth} px`);
      } else {
        setDisplayMode('narrow');
        setDocWidth(clamped);
        updateBadge(`${clamped} px`);
      }
      syncGuideOffsets(surfaceEl, resolveContentBox(surfaceEl));
    };

    const onEnd = () => {
      cleanup();
    };

    widthDragCleanupRef.current?.();
    widthDragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
    window.addEventListener('blur', onEnd);
  };

  const handleEditablePasteCapture: React.ClipboardEventHandler<HTMLDivElement> = (event) => {
    if (isPreviewMode || isSourceMode || readOnly) {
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
          titleEditable={titleEditable && !readOnly}
          resolvedSaveState={resolvedSaveState}
          onTitleChange={handleTitleChange}
          onTitleBlur={() => {
            void handleTitleBlur();
          }}
        />
      ) : null}

      <div
        ref={editorSurfaceRef}
        className={`notes-editor-surface notes-editor-surface--${displayMode}${isWidthHover ? ' is-width-hover' : ''}${isWidthDragging ? ' is-width-dragging' : ''}`}
        data-doc-width={displayMode === 'wide' ? 'wide' : String(docWidth)}
        onPointerMove={handleSurfacePointerMove}
        onPointerLeave={handleSurfacePointerLeave}
        onPointerDown={handleSurfacePointerDown}
        onDoubleClick={handleSurfaceDoubleClick}
        style={{
          '--notes-content-font': fontFamily === 'serif' ? 'Georgia, "Noto Serif SC", serif' : 'var(--lm-paper-font)',
          '--notes-content-size': fontSize === 'sm' ? '13.5px' : fontSize === 'lg' ? '16.5px' : '15px',
          '--notes-doc-max-width': displayMode === 'wide' ? '100%' : `${docWidth}px`,
        } as React.CSSProperties}
      >
        <div
          className="notes-width-guide notes-width-guide--left"
          data-testid="notes-width-guide-left"
          aria-hidden="true"
          style={guideOffsets ? { insetInlineStart: guideOffsets.left } : undefined}
        />
        <div
          className="notes-width-guide notes-width-guide--right"
          data-testid="notes-width-guide-right"
          aria-hidden="true"
          style={guideOffsets ? { insetInlineEnd: guideOffsets.right } : undefined}
        />
        <div
          className="notes-width-badge"
          data-testid="notes-width-badge"
          hidden={!widthBadge}
          style={widthBadge ? { top: widthBadge.top, left: widthBadge.left } : undefined}
        >
          {widthBadge?.text ?? ''}
        </div>
        {metaBar}
        <NotesEditableMdxSurface
          markdown={markdown}
          fileName={fileName}
          baseDir={effectiveBaseDir}
          rootDir={rootDir}
          requireRootDir={requireRootDir}
          uploadImageMode={uploadImageMode}
          sessionKey={effectiveSessionKey}
          hidden={isSourceMode || isPreviewMode}
          readOnly={readOnly}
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
            readOnly={readOnly}
            spellCheck={false}
            onChange={(event) => {
              if (!readOnly) onChange(event.target.value);
            }}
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

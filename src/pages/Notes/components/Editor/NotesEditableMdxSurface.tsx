import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import * as mdxEditorModule from '@mdxeditor/editor';
import {
  AdmonitionDirectiveDescriptor,
  BoldItalicUnderlineToggles,
  ChangeCodeMirrorLanguage,
  codeBlockPlugin,
  codeMirrorPlugin,
  CodeToggle,
  ConditionalContents,
  CreateLink,
  directivesPlugin,
  frontmatterPlugin,
  headingsPlugin,
  imagePlugin,
  InsertAdmonition,
  InsertCodeBlock,
  InsertImage,
  InsertTable,
  InsertThematicBreak,
  linkDialogPlugin,
  linkPlugin,
  listsPlugin,
  ListsToggle,
  markdownShortcutPlugin,
  MDXEditor,
  quotePlugin,
  tablePlugin,
  thematicBreakPlugin,
  toolbarPlugin,
} from '@mdxeditor/editor';
import type { MDXEditorMethods } from '@mdxeditor/editor';
import { CLEAR_HISTORY_COMMAND, type LexicalEditor } from 'lexical';
import { markdownCodeBlockLanguages } from '../../../../components/markdown/markdownRendererPlugins';
import { createLocalImagePreviewHandler } from '../../../../components/markdown/localImagePreview';
import {
  isSafeExternalLinkUrl,
  localMediaSourceToFilePath,
  type LocalMediaResolveOptions,
} from '../../../../utils/urlUtils';
import {
  createSafeMdxHtmlPlugin,
  isSanitizableDomAttribute,
  sanitizeHtmlDomSubtrees,
  sanitizeHtmlDomTree,
  sanitizeMarkdownHtml,
} from '../../../../utils/htmlSanitize';
import { getDirname } from '../../utils/path';
import { NotesBlockTypeControls } from './NotesBlockTypeControls';
import { notesCodeMirrorExtensions } from './notesCodeMirrorExtensions';
import type { NotesEditorDisplayMode } from './notesEditorDisplayMode';
import { notesEditorTranslation } from './notesEditorTranslation';
import { NotesUndoRedo } from './NotesUndoRedo';
import { NotesHistoryStateProvider } from './NotesUndoRedoContext';

interface NotesEditableMdxSurfaceProps {
  markdown: string;
  fileName: string | null;
  baseDir?: string | null;
  rootDir?: string | null;
  requireRootDir?: boolean;
  sessionKey?: string | number;
  hidden?: boolean;
  displayMode: NotesEditorDisplayMode;
  isDarkMode: boolean;
  editorRef: React.RefObject<MDXEditorMethods | null>;
  safeInsertMarkdownRef?: React.MutableRefObject<((markdownToInsert: string) => boolean) | null>;
  onPasteCapture: React.ClipboardEventHandler<HTMLDivElement>;
  onChange: (markdown: string) => void;
  onSwitchToSourceMode?: () => void;
}

interface PasteInsertSession {
  snippet: string;
  prePasteMarkdown: string;
  failed: boolean;
  deferredChanges: Array<{ nextMarkdown: string; initialMarkdownNormalize?: boolean }>;
}

interface MdxSurfaceErrorBoundaryProps {
  resetKey: string;
  onRenderError: (message: string) => void;
  children: React.ReactNode;
}

interface MdxSurfaceErrorBoundaryState {
  hasError: boolean;
}

class MdxSurfaceErrorBoundary extends React.Component<
  MdxSurfaceErrorBoundaryProps,
  MdxSurfaceErrorBoundaryState
> {
  state: MdxSurfaceErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): MdxSurfaceErrorBoundaryState {
    return { hasError: true };
  }

  componentDidUpdate(prevProps: MdxSurfaceErrorBoundaryProps) {
    if (this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false });
    }
  }

  componentDidCatch(error: Error) {
    this.props.onRenderError(error?.message || 'Markdown 编辑器渲染失败');
  }

  render() {
    if (this.state.hasError) {
      return null;
    }
    return this.props.children;
  }
}

const hasEffectiveMarkdownChange = (nextMarkdown: string, prevMarkdown: string): boolean => (
  nextMarkdown.trim() !== prevMarkdown.trim()
);

const handleNotesEditorLinkClick = (rawUrl: string): boolean => {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed || trimmed.startsWith('#')) {
    return false;
  }
  if (!isSafeExternalLinkUrl(trimmed)) {
    return false;
  }
  window.open(trimmed, '_blank', 'noopener,noreferrer');
  return true;
};

const NotesEditableMdxSurface: React.FC<NotesEditableMdxSurfaceProps> = ({
  markdown,
  fileName,
  baseDir,
  rootDir = null,
  requireRootDir = true,
  sessionKey,
  hidden = false,
  displayMode,
  isDarkMode,
  editorRef,
  safeInsertMarkdownRef,
  onPasteCapture,
  onChange,
  onSwitchToSourceMode,
}) => {
  const effectiveSessionKey = sessionKey ?? fileName ?? 'notes-empty-editor';
  const effectiveBaseDir = useMemo(() => {
    if (baseDir !== undefined) {
      return baseDir || null;
    }
    if (fileName && localMediaSourceToFilePath(fileName)) {
      return getDirname(fileName) || null;
    }
    return null;
  }, [baseDir, fileName]);
  const mediaResolveOptions = useMemo<LocalMediaResolveOptions | undefined>(
    () => (
      effectiveBaseDir
        ? {
            baseDir: effectiveBaseDir,
            rootDir,
            ...(requireRootDir ? { requireRootDir: true } : {}),
          }
        : undefined
    ),
    [effectiveBaseDir, requireRootDir, rootDir],
  );
  const mediaResolveOptionsRef = useRef<LocalMediaResolveOptions | undefined>(mediaResolveOptions);
  mediaResolveOptionsRef.current = mediaResolveOptions;

  const lastSanitizeMetaRef = useRef<{
    sessionKey: string | number;
    mediaResolveOptions: LocalMediaResolveOptions | undefined;
    rawMarkdown: string;
    sanitizedMarkdown: string;
  } | null>(null);
  const lastSyncedMarkdownRef = useRef<string | null>(null);

  const sanitizedMarkdown = useMemo(() => {
    const prevMeta = lastSanitizeMetaRef.current;
    if (
      prevMeta
      && prevMeta.sessionKey === effectiveSessionKey
      && prevMeta.mediaResolveOptions === mediaResolveOptions
    ) {
      if (markdown === lastSyncedMarkdownRef.current) {
        lastSanitizeMetaRef.current = {
          sessionKey: effectiveSessionKey,
          mediaResolveOptions,
          rawMarkdown: markdown,
          sanitizedMarkdown: markdown,
        };
        return markdown;
      }
      if (markdown === prevMeta.rawMarkdown) {
        return prevMeta.sanitizedMarkdown;
      }
    }
    const nextSanitized = sanitizeMarkdownHtml(markdown, mediaResolveOptions);
    lastSanitizeMetaRef.current = {
      sessionKey: effectiveSessionKey,
      mediaResolveOptions,
      rawMarkdown: markdown,
      sanitizedMarkdown: nextSanitized,
    };
    return nextSanitized;
  }, [effectiveSessionKey, markdown, mediaResolveOptions]);

  if (lastSyncedMarkdownRef.current === null) {
    lastSyncedMarkdownRef.current = sanitizedMarkdown;
  }

  const safeHtmlPlugin = useMemo(
    () => createSafeMdxHtmlPlugin(mdxEditorModule, () => mediaResolveOptionsRef.current),
    [],
  );
  const noteImagePreviewHandler = useMemo(
    () => createLocalImagePreviewHandler(() => mediaResolveOptionsRef.current),
    [],
  );
  const [parseError, setParseError] = useState<string | null>(null);
  const [editorInstanceKey, setEditorInstanceKey] = useState(0);
  const parseErrorRef = useRef<string | null>(null);
  const parseErrorSourceRef = useRef<string | null>(null);
  const activePasteInsertRef = useRef<PasteInsertSession | null>(null);
  const activeEditorRef = useRef<LexicalEditor | null>(null);
  const lastSessionKeyRef = useRef(effectiveSessionKey);
  const surfaceInnerRef = useRef<HTMLDivElement | null>(null);
  const savedScrollTopRef = useRef(0);
  const wasHiddenRef = useRef(hidden);

  const clearUndoHistory = () => {
    try {
      activeEditorRef.current?.dispatchCommand?.(CLEAR_HISTORY_COMMAND, undefined);
    } catch {
      // 忽略编辑器卸载或模拟环境下缺少撤销命令的异常。
    }
  };

  const applyMdxChange = (nextMarkdown: string, initialMarkdownNormalize?: boolean) => {
    if (initialMarkdownNormalize === true) {
      if (parseErrorRef.current === null) {
        lastSyncedMarkdownRef.current = nextMarkdown;
      }
      return;
    }
    if (parseErrorRef.current !== null) {
      if (
        parseErrorSourceRef.current === null
        || nextMarkdown.trim() === parseErrorSourceRef.current.trim()
      ) {
        return;
      }
      parseErrorRef.current = null;
      parseErrorSourceRef.current = null;
      setParseError(null);
    }
    lastSyncedMarkdownRef.current = nextMarkdown;
    onChange(nextMarkdown);
  };

  const safeInsertMarkdown = (markdownToInsert: string): boolean => {
    const editor = editorRef.current;
    if (!editor) {
      return false;
    }

    const sanitizedSnippet = sanitizeMarkdownHtml(markdownToInsert, mediaResolveOptionsRef.current);
    if (!sanitizedSnippet && markdownToInsert.trim().length > 0) {
      return true;
    }

    const session: PasteInsertSession = {
      snippet: sanitizedSnippet,
      prePasteMarkdown: lastSyncedMarkdownRef.current ?? sanitizedMarkdown,
      failed: false,
      deferredChanges: [],
    };
    activePasteInsertRef.current = session;

    try {
      editor.insertMarkdown(sanitizedSnippet);
    } catch {
      session.failed = true;
    } finally {
      activePasteInsertRef.current = null;
    }

    if (session.failed) {
      lastSyncedMarkdownRef.current = sanitizedMarkdown;
      parseErrorRef.current = null;
      parseErrorSourceRef.current = null;
      setParseError(null);
      setEditorInstanceKey((prev) => prev + 1);
      return false;
    }

    for (const change of session.deferredChanges) {
      applyMdxChange(change.nextMarkdown, change.initialMarkdownNormalize);
    }
    return true;
  };

  if (safeInsertMarkdownRef) {
    safeInsertMarkdownRef.current = safeInsertMarkdown;
  }

  useEffect(() => {
    return () => {
      if (safeInsertMarkdownRef) {
        safeInsertMarkdownRef.current = null;
      }
    };
  }, [safeInsertMarkdownRef]);

  useEffect(() => {
    const handleLinkClickCapture = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const inPopup = Boolean(anchor.closest('.mdxeditor-popup-container'));
      const inSurface = Boolean(surfaceInnerRef.current?.contains(anchor));
      if (!inPopup && !inSurface) return;
      const href = anchor.getAttribute('href') || '';
      if (!isSafeExternalLinkUrl(href)) {
        event.preventDefault();
        if (inPopup) {
          event.stopPropagation();
        }
      }
    };

    document.addEventListener('click', handleLinkClickCapture, true);
    return () => {
      document.removeEventListener('click', handleLinkClickCapture, true);
    };
  }, []);

  useLayoutEffect(() => {
    const surface = surfaceInnerRef.current;
    if (!surface) return;

    let isSanitizing = false;
    let observer: MutationObserver | null = null;

    const runFullDomSanitize = () => {
      if (isSanitizing) return;
      isSanitizing = true;
      try {
        const editableTarget = surface.querySelector<HTMLElement>('.mdxeditor-root-contenteditable') ?? surface;
        sanitizeHtmlDomTree(editableTarget, {
          normalizeMediaAndLinks: true,
          mediaResolveOptions: mediaResolveOptionsRef.current,
        });
        observer?.takeRecords();
      } finally {
        isSanitizing = false;
      }
    };

    const runMutationSanitize = (records: MutationRecord[]) => {
      if (isSanitizing) return;
      const editableTarget = surface.querySelector<HTMLElement>('.mdxeditor-root-contenteditable') ?? surface;
      const subtreeTargets: HTMLElement[] = [];
      const attrOnlyTargets: HTMLElement[] = [];

      for (const record of records) {
        if (record.type === 'childList') {
          for (const added of Array.from(record.addedNodes)) {
            if (added instanceof Element && editableTarget.contains(added)) {
              subtreeTargets.push(added as HTMLElement);
            }
          }
        } else if (record.type === 'attributes') {
          if (
            isSanitizableDomAttribute(record.attributeName)
            && record.target instanceof Element
            && editableTarget.contains(record.target)
          ) {
            attrOnlyTargets.push(record.target as HTMLElement);
          }
        }
      }

      if (subtreeTargets.length === 0 && attrOnlyTargets.length === 0) {
        return;
      }

      isSanitizing = true;
      try {
        sanitizeHtmlDomSubtrees(editableTarget, subtreeTargets, attrOnlyTargets, {
          normalizeMediaAndLinks: true,
          mediaResolveOptions: mediaResolveOptionsRef.current,
        });
        observer?.takeRecords();
      } finally {
        isSanitizing = false;
      }
    };

    runFullDomSanitize();

    if (typeof MutationObserver !== 'undefined') {
      observer = new MutationObserver((records) => {
        runMutationSanitize(records);
      });
      observer.observe(surface, {
        childList: true,
        subtree: true,
        attributes: true,
      });
    }

    return () => {
      observer?.disconnect();
    };
  }, [effectiveSessionKey, editorInstanceKey, hidden, mediaResolveOptions]);

  useLayoutEffect(() => {
    if (lastSessionKeyRef.current !== effectiveSessionKey) {
      lastSessionKeyRef.current = effectiveSessionKey;
      lastSyncedMarkdownRef.current = sanitizedMarkdown;
      savedScrollTopRef.current = 0;
      parseErrorRef.current = null;
      parseErrorSourceRef.current = null;
      setParseError(null);
      wasHiddenRef.current = hidden;
      return;
    }

    if (wasHiddenRef.current && !hidden) {
      // NOTES-6: @mdxeditor/editor 的 setMarkdown$ 会忽略 trim() 相同的仅空白改动；
      // 处于语法错误态时仅空白变更不得清除错误横幅，非空白恢复则强制干净重挂编辑器实例以重置内部错误态。
      if (hasEffectiveMarkdownChange(sanitizedMarkdown, lastSyncedMarkdownRef.current ?? '')) {
        lastSyncedMarkdownRef.current = sanitizedMarkdown;
        if (parseErrorRef.current !== null) {
          parseErrorRef.current = null;
          parseErrorSourceRef.current = null;
          setParseError(null);
          setEditorInstanceKey((prev) => prev + 1);
        } else {
          editorRef.current?.setMarkdown?.(sanitizedMarkdown);
          clearUndoHistory();
        }
      }
      const scrollContainer = surfaceInnerRef.current?.querySelector<HTMLElement>(
        "[class*='rootContentEditableWrapper']",
      );
      if (scrollContainer && savedScrollTopRef.current > 0) {
        scrollContainer.scrollTop = savedScrollTopRef.current;
      }
    }
    wasHiddenRef.current = hidden;
  }, [editorRef, effectiveSessionKey, hidden, sanitizedMarkdown]);

  useEffect(() => {
    if (lastSessionKeyRef.current !== effectiveSessionKey) {
      lastSessionKeyRef.current = effectiveSessionKey;
      lastSyncedMarkdownRef.current = sanitizedMarkdown;
      savedScrollTopRef.current = 0;
      parseErrorRef.current = null;
      parseErrorSourceRef.current = null;
      setParseError(null);
      return;
    }

    // N-04: 隐藏态（如源码模式输入中途）不同步 setMarkdown，避免未闭合标签触发解析错误冻结保存。
    if (hidden) {
      return;
    }

    if (hasEffectiveMarkdownChange(sanitizedMarkdown, lastSyncedMarkdownRef.current ?? '')) {
      lastSyncedMarkdownRef.current = sanitizedMarkdown;
      if (parseErrorRef.current !== null) {
        parseErrorRef.current = null;
        parseErrorSourceRef.current = null;
        setParseError(null);
        setEditorInstanceKey((prev) => prev + 1);
      } else {
        editorRef.current?.setMarkdown?.(sanitizedMarkdown);
        // N-07: 外部刷新后清空 Lexical 撤销栈，防止 Ctrl+Z 覆盖外部修改。
        if (!wasHiddenRef.current) {
          clearUndoHistory();
        }
      }
    }
  }, [editorRef, effectiveSessionKey, hidden, sanitizedMarkdown]);

  return (
    <div
      ref={surfaceInnerRef}
      className="notes-editor-surface-inner"
      hidden={hidden}
      onPasteCapture={onPasteCapture}
      onScrollCapture={(event) => {
        if (hidden) return;
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          target.matches("[class*='rootContentEditableWrapper']") &&
          target.scrollHeight > target.clientHeight
        ) {
          savedScrollTopRef.current = target.scrollTop;
        }
      }}
      style={{
        flex: '1 1 auto',
        minWidth: 0,
        minHeight: 0,
        width: '100%',
        height: '100%',
        display: hidden ? 'none' : 'flex',
        flexDirection: 'column',
      }}
    >
      {parseError ? (
        <>
          <div
            role="alert"
            className="notes-editor-parse-error"
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '8px 12px',
              marginBottom: 8,
              borderRadius: 6,
              border: '1px solid var(--lm-paper-danger)',
              background: 'var(--lm-paper-danger-soft)',
              color: 'var(--lm-ds-label-primary)',
              fontSize: 13,
            }}
          >
            <span>当前文档包含无法可视化解析的语法，已自动切换为纯文本兼容编辑（支持自动保存）：{parseError}</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
              <button
                type="button"
                onClick={() => {
                  parseErrorRef.current = null;
                  parseErrorSourceRef.current = null;
                  setParseError(null);
                  lastSyncedMarkdownRef.current = sanitizedMarkdown;
                  setEditorInstanceKey((prev) => prev + 1);
                }}
                style={{
                  flexShrink: 0,
                  padding: '4px 10px',
                  borderRadius: 6,
                  border: '1px solid var(--lm-ds-border-separator)',
                  background: 'var(--lm-ds-bg-primary, transparent)',
                  color: 'inherit',
                  cursor: 'pointer',
                }}
              >
                重试可视化编辑
              </button>
              {onSwitchToSourceMode ? (
                <button
                  type="button"
                  onClick={onSwitchToSourceMode}
                  style={{
                    flexShrink: 0,
                    padding: '4px 10px',
                    borderRadius: 6,
                    border: '1px solid var(--lm-ds-border-separator)',
                    background: 'var(--lm-ds-bg-primary, transparent)',
                    color: 'inherit',
                    cursor: 'pointer',
                  }}
                >
                  切换至源码模式
                </button>
              ) : null}
            </div>
          </div>
          <textarea
            className="notes-editor-source notes-editor-fallback-source"
            aria-label="兼容纯文本编辑"
            value={markdown}
            spellCheck={false}
            onChange={(event) => {
              const rawValue = event.target.value;
              lastSyncedMarkdownRef.current = sanitizeMarkdownHtml(rawValue, mediaResolveOptionsRef.current);
              onChange(rawValue);
            }}
            style={{
              flex: '1 1 auto',
              minHeight: 0,
            }}
          />
        </>
      ) : null}
      <div
        hidden={Boolean(parseError)}
        style={parseError
          ? { display: 'none' }
          : {
              flex: '1 1 auto',
              minWidth: 0,
              minHeight: 0,
              width: '100%',
              height: '100%',
              display: 'flex',
              flexDirection: 'column',
            }}
      >
        <MdxSurfaceErrorBoundary
          resetKey={`${effectiveSessionKey}::${editorInstanceKey}`}
          onRenderError={(errorMsg) => {
            parseErrorRef.current = errorMsg;
            parseErrorSourceRef.current = sanitizedMarkdown;
            setParseError(errorMsg);
          }}
        >
          <MDXEditor
            ref={editorRef}
            key={`${effectiveSessionKey}::${editorInstanceKey}`}
            markdown={sanitizedMarkdown}
            onError={(payload) => {
              if (activePasteInsertRef.current) {
                activePasteInsertRef.current.failed = true;
                return;
              }
              const nextError = payload?.error || 'Markdown 解析失败';
              parseErrorRef.current = nextError;
              parseErrorSourceRef.current = typeof payload?.source === 'string' ? payload.source : null;
              setParseError(nextError);
            }}
            onChange={(nextMarkdown, initialMarkdownNormalize) => {
              if (activePasteInsertRef.current) {
                activePasteInsertRef.current.deferredChanges.push({
                  nextMarkdown,
                  initialMarkdownNormalize,
                });
                return;
              }
              applyMdxChange(nextMarkdown, initialMarkdownNormalize);
            }}
            className={`notes-mdxeditor ${isDarkMode ? 'dark-theme' : ''}`}
            contentEditableClassName={`mdxeditor-content-editable notes-editor-content-body notes-editor-content-body--${displayMode}`}
            translation={notesEditorTranslation}
          plugins={[
        headingsPlugin(),
        listsPlugin(),
        quotePlugin(),
        thematicBreakPlugin(),
        linkPlugin({ validateUrl: isSafeExternalLinkUrl }),
        linkDialogPlugin({
          onClickLinkCallback: (url) => {
            handleNotesEditorLinkClick(url);
          },
        }),
        imagePlugin({ imagePreviewHandler: noteImagePreviewHandler }),
        tablePlugin(),
        frontmatterPlugin(),
        codeBlockPlugin({ defaultCodeBlockLanguage: 'txt' }),
        codeMirrorPlugin({
          codeBlockLanguages: markdownCodeBlockLanguages,
          autoLoadLanguageSupport: true,
          codeMirrorExtensions: notesCodeMirrorExtensions,
        }),
        directivesPlugin({ directiveDescriptors: [AdmonitionDirectiveDescriptor] }),
        markdownShortcutPlugin(),
        ...(safeHtmlPlugin ? [safeHtmlPlugin as never] : []),
        toolbarPlugin({
          toolbarContents: () => (
            <NotesHistoryStateProvider activeEditorRef={activeEditorRef}>
              <ConditionalContents
                options={[
                  {
                    when: (editor) => editor?.editorType === 'codeblock',
                    contents: () => (
                      <div className="notes-toolbar-row">
                        <div className="notes-toolbar-select">
                          <ChangeCodeMirrorLanguage />
                        </div>
                        <div className="notes-toolbar-sep" />
                        <div className="notes-toolbar-button">
                          <NotesUndoRedo />
                        </div>
                      </div>
                    ),
                  },
                  {
                    fallback: () => (
                      <div className="notes-toolbar-row">
                        <div className="notes-toolbar-button">
                          <BoldItalicUnderlineToggles />
                        </div>
                        <div className="notes-toolbar-sep" />
                        <NotesBlockTypeControls />
                        <div className="notes-toolbar-sep" />
                        <div className="notes-toolbar-button">
                          <ListsToggle />
                        </div>
                        <div className="notes-toolbar-sep" />
                        <div className="notes-toolbar-button">
                          <CreateLink />
                        </div>
                        <div className="notes-toolbar-button">
                          <InsertImage />
                        </div>
                        <div className="notes-toolbar-button">
                          <InsertTable />
                        </div>
                        <div className="notes-toolbar-button">
                          <InsertCodeBlock />
                        </div>
                        <div className="notes-toolbar-button">
                          <InsertAdmonition />
                        </div>
                        <div className="notes-toolbar-button">
                          <CodeToggle />
                        </div>
                        <div className="notes-toolbar-button">
                          <InsertThematicBreak />
                        </div>
                        <div className="notes-toolbar-sep" />
                        <div className="notes-toolbar-button">
                          <NotesUndoRedo />
                        </div>
                      </div>
                    ),
                  },
                ]}
              />
            </NotesHistoryStateProvider>
          ),
        }),
          ]}
          />
        </MdxSurfaceErrorBoundary>
      </div>
    </div>
  );
};

export default NotesEditableMdxSurface;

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
import { message } from 'antd';
import {
  DEFAULT_MDX_TO_MARKDOWN_OPTIONS,
  fallbackCodeBlockEditorDescriptor,
  markdownCodeBlockLanguages,
  normalizeMarkdownForMdxEditor,
  restoreMarkdownAfterMdxSerialize,
  splitMarkdownFrontmatter,
} from '../../../../components/markdown/markdownRendererPlugins';
import { createLocalImagePreviewHandler } from '../../../../components/markdown/localImagePreview';
import { toAppUserFriendlyError } from '../../../../shared/userFacingErrors';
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

const TOOLBAR_SCROLL_STEP = 160;

const NotesScrollableToolbarRow: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const syncScrollState = useMemo(() => () => {
    const el = rowRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 1);
    setCanScrollRight(maxScroll - el.scrollLeft > 1);
  }, []);

  useEffect(() => {
    const el = rowRef.current;
    if (!el) return;
    syncScrollState();
    const rafId = typeof window.requestAnimationFrame === 'function'
      ? window.requestAnimationFrame(syncScrollState)
      : null;
    el.addEventListener('scroll', syncScrollState, { passive: true });
    window.addEventListener('resize', syncScrollState);
    if (typeof ResizeObserver === 'undefined') {
      return () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        el.removeEventListener('scroll', syncScrollState);
        window.removeEventListener('resize', syncScrollState);
      };
    }
    const observer = new ResizeObserver(syncScrollState);
    observer.observe(el);
    if (el.parentElement) observer.observe(el.parentElement);
    const toolbarRoot = el.closest('.mdxeditor-toolbar');
    if (toolbarRoot) observer.observe(toolbarRoot);
    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      observer.disconnect();
      el.removeEventListener('scroll', syncScrollState);
      window.removeEventListener('resize', syncScrollState);
    };
  }, [syncScrollState]);

  const scrollByStep = (direction: -1 | 1) => {
    const el = rowRef.current;
    if (!el) return;
    el.scrollBy({ left: direction * TOOLBAR_SCROLL_STEP, behavior: 'smooth' });
  };

  return (
    <div className="notes-toolbar-scroll-wrap">
      {canScrollLeft ? (
        <button
          type="button"
          className="notes-toolbar-scroll-btn"
          aria-label="向左滚动工具栏"
          title="向左滚动工具栏"
          onClick={() => scrollByStep(-1)}
        >
          ‹
        </button>
      ) : null}
      <div
        ref={rowRef}
        className="notes-toolbar-row"
        data-can-scroll-left={canScrollLeft ? 'true' : 'false'}
        data-can-scroll-right={canScrollRight ? 'true' : 'false'}
      >
        {children}
      </div>
      {canScrollRight ? (
        <button
          type="button"
          className="notes-toolbar-scroll-btn"
          aria-label="向右滚动工具栏"
          title="向右滚动工具栏"
          onClick={() => scrollByStep(1)}
        >
          ›
        </button>
      ) : null}
    </div>
  );
};
import { notesEditorTranslation } from './notesEditorTranslation';
import { NotesUndoRedo } from './NotesUndoRedo';
import { NotesHistoryStateProvider } from './NotesUndoRedoContext';

interface NotesEditableMdxSurfaceProps {
  markdown: string;
  fileName: string | null;
  baseDir?: string | null;
  rootDir?: string | null;
  requireRootDir?: boolean;
  uploadImageMode?: 'notes' | 'journal';
  sessionKey?: string | number;
  hidden?: boolean;
  readOnly?: boolean;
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

const slugifyHeading = (text: string): string => (
  text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
);

const scrollToHeadingAnchor = (container: Element | null, hash: string): boolean => {
  if (!container) return false;
  let targetId = hash.replace(/^#/, '');
  try {
    targetId = decodeURIComponent(targetId);
  } catch {
    // 保留原始锚点
  }
  const normalizedTarget = slugifyHeading(targetId);
  if (!normalizedTarget && !targetId) return false;
  const headings = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6'));
  const match = headings.find((heading) => (
    heading.id === targetId
    || slugifyHeading(heading.textContent ?? '') === normalizedTarget
  ));
  if (match) {
    match.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return true;
  }
  return false;
};

const resolveOptionalStrikeThroughToggle = (): React.ComponentType | null => {
  try {
    const candidate = (mdxEditorModule as { StrikeThroughSupSubToggles?: unknown }).StrikeThroughSupSubToggles;
    return typeof candidate === 'function' ? (candidate as React.ComponentType) : null;
  } catch {
    return null;
  }
};

const handleNotesEditorLinkClick = (rawUrl: string, container?: Element | null): boolean => {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) {
    return false;
  }
  if (trimmed.startsWith('#')) {
    return scrollToHeadingAnchor(container ?? document.querySelector('.notes-editor-surface'), trimmed);
  }
  if (!isSafeExternalLinkUrl(trimmed)) {
    return false;
  }
  window.open(trimmed, '_blank', 'noopener,noreferrer');
  return true;
};

const MAX_UPLOAD_IMAGE_BYTES = 20 * 1024 * 1024;

const NotesEditableMdxSurface: React.FC<NotesEditableMdxSurfaceProps> = ({
  markdown,
  fileName,
  baseDir,
  rootDir = null,
  requireRootDir = true,
  uploadImageMode = 'notes',
  sessionKey,
  hidden = false,
  readOnly = false,
  displayMode,
  isDarkMode,
  editorRef,
  safeInsertMarkdownRef,
  onPasteCapture,
  onChange,
  onSwitchToSourceMode,
}) => {
  const effectiveSessionKey = sessionKey ?? fileName ?? 'notes-empty-editor';
  const readOnlyRef = useRef(readOnly);
  readOnlyRef.current = readOnly;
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

  const frontmatterInfo = useMemo(() => splitMarkdownFrontmatter(markdown), [markdown]);
  const frontmatterPrefixRef = useRef(frontmatterInfo.rawBlock);
  frontmatterPrefixRef.current = frontmatterInfo.rawBlock;
  const [frontmatterExpanded, setFrontmatterExpanded] = useState(false);
  const [frontmatterDraft, setFrontmatterDraft] = useState<string | null>(null);
  const [frontmatterDraftError, setFrontmatterDraftError] = useState<string | null>(null);
  useEffect(() => {
    setFrontmatterExpanded(false);
    setFrontmatterDraft(null);
    setFrontmatterDraftError(null);
  }, [effectiveSessionKey]);

  const lastSanitizeMetaRef = useRef<{
    sessionKey: string | number;
    mediaResolveOptions: LocalMediaResolveOptions | undefined;
    rawBody: string;
    sanitizedBody: string;
  } | null>(null);
  const lastSyncedMarkdownRef = useRef<string | null>(null);

  const prepareBodyForMdx = (rawBody: string, opts?: LocalMediaResolveOptions): string => (
    normalizeMarkdownForMdxEditor(sanitizeMarkdownHtml(rawBody, opts), { preserveComments: true })
  );

  const sanitizedMarkdown = useMemo(() => {
    const rawBody = frontmatterInfo.body;
    const prevMeta = lastSanitizeMetaRef.current;
    if (
      prevMeta
      && prevMeta.sessionKey === effectiveSessionKey
      && prevMeta.mediaResolveOptions === mediaResolveOptions
    ) {
      if (rawBody === lastSyncedMarkdownRef.current) {
        lastSanitizeMetaRef.current = {
          sessionKey: effectiveSessionKey,
          mediaResolveOptions,
          rawBody,
          sanitizedBody: rawBody,
        };
        return rawBody;
      }
      if (rawBody === prevMeta.rawBody) {
        return prevMeta.sanitizedBody;
      }
    }
    const nextSanitized = prepareBodyForMdx(rawBody, mediaResolveOptions);
    lastSanitizeMetaRef.current = {
      sessionKey: effectiveSessionKey,
      mediaResolveOptions,
      rawBody,
      sanitizedBody: nextSanitized,
    };
    return nextSanitized;
  }, [effectiveSessionKey, frontmatterInfo.body, mediaResolveOptions]);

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
  const uploadContextRef = useRef<{
    fileName: string | null;
    uploadImageMode: 'notes' | 'journal';
  }>({ fileName, uploadImageMode });
  uploadContextRef.current = { fileName, uploadImageMode };
  const noteImageUploadHandler = useMemo(() => async (file: File): Promise<string> => {
    const ctx = uploadContextRef.current;
    if (!file || file.size <= 0) {
      const msg = '无法读取粘贴或选择的图片文件';
      message.error(msg);
      throw new Error(msg);
    }
    if (file.size > MAX_UPLOAD_IMAGE_BYTES) {
      const msg = '图片大小超过 20 MB 上限，请压缩后再插入';
      message.error(msg);
      throw new Error(msg);
    }
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (ctx.uploadImageMode === 'journal') {
        const saveBytes = window.electronAPI?.saveManagedMediaBytes;
        if (typeof saveBytes !== 'function') {
          throw new Error('当前环境暂不支持保存日记图片');
        }
        const saved = await saveBytes({ bytes, category: 'journal' });
        if (!saved?.url) {
          throw new Error('图片保存失败，未返回有效地址');
        }
        return saved.url;
      }
      const notePath = ctx.fileName;
      const saveAsset = window.notesAPI?.saveImageAsset;
      if (!notePath || typeof saveAsset !== 'function') {
        throw new Error('请先保存当前笔记后再插入图片');
      }
      const saved = await saveAsset({ noteFilePath: notePath, bytes });
      if (!saved?.success || !saved.relativePath) {
        throw new Error(saved?.error || '保存笔记图片失败');
      }
      return saved.relativePath;
    } catch (error) {
      const friendly = toAppUserFriendlyError(error, '插入图片失败，请稍后重试');
      message.error(friendly);
      throw new Error(friendly);
    }
  }, []);
  const [parseError, setParseError] = useState<string | null>(null);
  const [editorInstanceKey, setEditorInstanceKey] = useState(0);
  const parseErrorRef = useRef<string | null>(null);
  const parseErrorSourceRef = useRef<string | null>(null);
  const activePasteInsertRef = useRef<PasteInsertSession | null>(null);
  const activeEditorRef = useRef<LexicalEditor | null>(null);
  const lastSessionKeyRef = useRef(effectiveSessionKey);
  const lastBaseDirRef = useRef(effectiveBaseDir);
  const surfaceInnerRef = useRef<HTMLDivElement | null>(null);
  const savedScrollTopRef = useRef(0);
  const wasHiddenRef = useRef(hidden);
  const scrollSyncRafRef = useRef<number | null>(null);

  const clearUndoHistory = () => {
    try {
      activeEditorRef.current?.dispatchCommand?.(CLEAR_HISTORY_COMMAND, undefined);
    } catch {
      // 忽略编辑器卸载或模拟环境下缺少撤销命令的异常。
    }
  };

  const applyMdxChange = (nextMarkdown: string, initialMarkdownNormalize?: boolean) => {
    if (readOnlyRef.current) return;
    const restoredBody = restoreMarkdownAfterMdxSerialize(nextMarkdown);
    if (initialMarkdownNormalize === true) {
      if (parseErrorRef.current === null) {
        lastSyncedMarkdownRef.current = restoredBody;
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
    lastSyncedMarkdownRef.current = restoredBody;
    const prefix = frontmatterPrefixRef.current;
    onChange(prefix ? `${prefix}${restoredBody}` : restoredBody);
  };

  const safeInsertMarkdown = (markdownToInsert: string): boolean => {
    if (readOnlyRef.current) return false;
    const editor = editorRef.current;
    if (!editor) {
      return false;
    }

    const sanitizedSnippet = normalizeMarkdownForMdxEditor(
      sanitizeMarkdownHtml(markdownToInsert, mediaResolveOptionsRef.current),
      { preserveComments: true, splitFrontmatter: false },
    );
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
      // MD-11: 粘贴失败绝不销毁重挂整个编辑器（会跳回顶部并清空撤销栈），仅温和退回由调用方提示。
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
      if (href.startsWith('#')) {
        event.preventDefault();
        scrollToHeadingAnchor(surfaceInnerRef.current, href);
        return;
      }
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

  useEffect(() => () => {
    if (scrollSyncRafRef.current !== null) {
      window.cancelAnimationFrame(scrollSyncRafRef.current);
      scrollSyncRafRef.current = null;
    }
  }, []);

  // MD-08: 同一 sessionKey 下若笔记被移至新目录（effectiveBaseDir 变化），重建编辑器以刷新 ImageEditor 缓存。
  useEffect(() => {
    if (lastSessionKeyRef.current === effectiveSessionKey && lastBaseDirRef.current !== effectiveBaseDir) {
      lastBaseDirRef.current = effectiveBaseDir;
      setEditorInstanceKey((prev) => prev + 1);
      return;
    }
    lastBaseDirRef.current = effectiveBaseDir;
  }, [effectiveBaseDir, effectiveSessionKey]);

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
        // MD-12: 正文容器滚动时同步通知 Radix/MDXEditor 重算链接弹窗位置，避免悬空脱节。
        if (
          scrollSyncRafRef.current === null
          && document.querySelector(".mdxeditor-popup-container [class*='linkDialogPopoverContent']")
        ) {
          scrollSyncRafRef.current = window.requestAnimationFrame(() => {
            scrollSyncRafRef.current = null;
            window.dispatchEvent(new Event('resize'));
          });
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
      {frontmatterInfo.hasFrontmatter ? (
        <div
          className={`notes-frontmatter-banner${frontmatterInfo.isValidYamlObject ? '' : ' is-invalid'}`}
          data-testid="notes-frontmatter-banner"
        >
          <div className="notes-frontmatter-banner__bar">
            <span className="notes-frontmatter-banner__label">
              {frontmatterInfo.isValidYamlObject
                ? `文档属性头（${frontmatterInfo.entries.length} 项）`
                : `文档属性头格式异常（已原样保留，不影响正文保存）`}
            </span>
            <div className="notes-frontmatter-banner__actions">
              <button
                type="button"
                className="notes-frontmatter-banner__btn"
                onClick={() => setFrontmatterExpanded((prev) => !prev)}
              >
                {frontmatterExpanded ? '收起' : '查看 / 编辑'}
              </button>
              <button
                type="button"
                className="notes-frontmatter-banner__btn is-danger"
                disabled={readOnly}
                onClick={() => {
                  if (readOnlyRef.current) return;
                  frontmatterPrefixRef.current = '';
                  setFrontmatterDraft(null);
                  setFrontmatterDraftError(null);
                  setFrontmatterExpanded(false);
                  onChange(frontmatterInfo.body);
                }}
              >
                移除
              </button>
            </div>
          </div>
          {frontmatterExpanded ? (
            <>
              <textarea
                className="notes-frontmatter-banner__editor"
                aria-label="文档属性头 YAML"
                value={frontmatterDraft ?? frontmatterInfo.yamlContent}
                readOnly={readOnly}
                spellCheck={false}
                rows={Math.min(10, Math.max(2, (frontmatterDraft ?? frontmatterInfo.yamlContent).split('\n').length))}
                onChange={(event) => {
                  if (readOnlyRef.current) return;
                  const nextYaml = event.target.value;
                  if (/^[ \t]*(?:---|\.\.\.)[ \t]*$/m.test(nextYaml)) {
                    setFrontmatterDraft(nextYaml);
                    setFrontmatterDraftError('属性头内部不能包含单独的 --- 或 ... 分隔行，请修改后再保存');
                    return;
                  }
                  if (nextYaml.trim().length === 0) {
                    setFrontmatterDraft(nextYaml);
                    setFrontmatterDraftError('属性头不能为空，如需删除请点击「移除」');
                    return;
                  }
                  setFrontmatterDraft(null);
                  setFrontmatterDraftError(null);
                  const nextPrefix = `---\n${nextYaml}\n---\n`;
                  frontmatterPrefixRef.current = nextPrefix;
                  onChange(`${nextPrefix}${frontmatterInfo.body}`);
                }}
              />
              {frontmatterDraftError ? (
                <div role="alert" style={{ fontSize: 12, color: 'var(--lm-paper-danger)', marginTop: 4 }}>
                  {frontmatterDraftError}
                </div>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}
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
            readOnly={readOnly}
            spellCheck={false}
            onChange={(event) => {
              if (readOnlyRef.current) return;
              const rawValue = event.target.value;
              const nextFm = splitMarkdownFrontmatter(rawValue);
              lastSyncedMarkdownRef.current = prepareBodyForMdx(nextFm.body, mediaResolveOptionsRef.current);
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
            readOnly={readOnly}
            toMarkdownOptions={DEFAULT_MDX_TO_MARKDOWN_OPTIONS}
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
            handleNotesEditorLinkClick(url, surfaceInnerRef.current);
          },
        }),
        imagePlugin({
          imagePreviewHandler: noteImagePreviewHandler,
          imageUploadHandler: noteImageUploadHandler,
        }),
        tablePlugin(),
        frontmatterPlugin(),
        codeBlockPlugin({
          defaultCodeBlockLanguage: 'txt',
          codeBlockEditorDescriptors: [fallbackCodeBlockEditorDescriptor],
        }),
        codeMirrorPlugin({
          codeBlockLanguages: markdownCodeBlockLanguages,
          autoLoadLanguageSupport: true,
          codeMirrorExtensions: notesCodeMirrorExtensions,
        }),
        directivesPlugin({
          directiveDescriptors: [AdmonitionDirectiveDescriptor],
          escapeUnknownTextDirectives: true,
        }),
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
                      <NotesScrollableToolbarRow>
                        <div className="notes-toolbar-select">
                          <ChangeCodeMirrorLanguage />
                        </div>
                        <div className="notes-toolbar-sep" />
                        <div className="notes-toolbar-button">
                          <NotesUndoRedo />
                        </div>
                      </NotesScrollableToolbarRow>
                    ),
                  },
                  {
                    fallback: () => (
                      <NotesScrollableToolbarRow>
                        <div className="notes-toolbar-button">
                          <BoldItalicUnderlineToggles />
                        </div>
                        {(() => {
                          const StrikeToggle = resolveOptionalStrikeThroughToggle();
                          return StrikeToggle ? (
                            <div className="notes-toolbar-button">
                              <StrikeToggle />
                            </div>
                          ) : null;
                        })()}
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
                      </NotesScrollableToolbarRow>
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

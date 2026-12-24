import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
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
import { localImagePreviewHandler } from '../../../../components/markdown/localImagePreview';
import { isSafeExternalLinkUrl } from '../../../../utils/urlUtils';
import { NotesBlockTypeControls } from './NotesBlockTypeControls';
import { notesCodeMirrorExtensions } from './notesCodeMirrorExtensions';
import type { NotesEditorDisplayMode } from './notesEditorDisplayMode';
import { notesEditorTranslation } from './notesEditorTranslation';
import { NotesUndoRedo } from './NotesUndoRedo';
import { NotesHistoryStateProvider } from './NotesUndoRedoContext';

interface NotesEditableMdxSurfaceProps {
  markdown: string;
  fileName: string | null;
  sessionKey?: string | number;
  hidden?: boolean;
  displayMode: NotesEditorDisplayMode;
  isDarkMode: boolean;
  editorRef: React.RefObject<MDXEditorMethods | null>;
  onPasteCapture: React.ClipboardEventHandler<HTMLDivElement>;
  onChange: (markdown: string) => void;
  onSwitchToSourceMode?: () => void;
}

const hasEffectiveMarkdownChange = (nextMarkdown: string, prevMarkdown: string): boolean => (
  nextMarkdown.trim() !== prevMarkdown.trim()
);

const NotesEditableMdxSurface: React.FC<NotesEditableMdxSurfaceProps> = ({
  markdown,
  fileName,
  sessionKey,
  hidden = false,
  displayMode,
  isDarkMode,
  editorRef,
  onPasteCapture,
  onChange,
  onSwitchToSourceMode,
}) => {
  const effectiveSessionKey = sessionKey ?? fileName ?? 'notes-empty-editor';
  const [parseError, setParseError] = useState<string | null>(null);
  const [editorInstanceKey, setEditorInstanceKey] = useState(0);
  const parseErrorRef = useRef<string | null>(null);
  const activeEditorRef = useRef<LexicalEditor | null>(null);
  const lastSyncedMarkdownRef = useRef(markdown);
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

  useLayoutEffect(() => {
    if (lastSessionKeyRef.current !== effectiveSessionKey) {
      lastSessionKeyRef.current = effectiveSessionKey;
      lastSyncedMarkdownRef.current = markdown;
      savedScrollTopRef.current = 0;
      parseErrorRef.current = null;
      setParseError(null);
      wasHiddenRef.current = hidden;
      return;
    }

    if (wasHiddenRef.current && !hidden) {
      // NOTES-6: @mdxeditor/editor 的 setMarkdown$ 会忽略 trim() 相同的仅空白改动；
      // 处于语法错误态时仅空白变更不得清除错误横幅，非空白恢复则强制干净重挂编辑器实例以重置内部错误态。
      if (hasEffectiveMarkdownChange(markdown, lastSyncedMarkdownRef.current)) {
        lastSyncedMarkdownRef.current = markdown;
        if (parseErrorRef.current !== null) {
          parseErrorRef.current = null;
          setParseError(null);
          setEditorInstanceKey((prev) => prev + 1);
        } else {
          editorRef.current?.setMarkdown?.(markdown);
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
  }, [editorRef, effectiveSessionKey, hidden, markdown]);

  useEffect(() => {
    if (lastSessionKeyRef.current !== effectiveSessionKey) {
      lastSessionKeyRef.current = effectiveSessionKey;
      lastSyncedMarkdownRef.current = markdown;
      savedScrollTopRef.current = 0;
      parseErrorRef.current = null;
      setParseError(null);
      return;
    }

    // N-04: 隐藏态（如源码模式输入中途）不同步 setMarkdown，避免未闭合标签触发解析错误冻结保存。
    if (hidden) {
      return;
    }

    if (hasEffectiveMarkdownChange(markdown, lastSyncedMarkdownRef.current)) {
      lastSyncedMarkdownRef.current = markdown;
      if (parseErrorRef.current !== null) {
        parseErrorRef.current = null;
        setParseError(null);
        setEditorInstanceKey((prev) => prev + 1);
      } else {
        editorRef.current?.setMarkdown?.(markdown);
        // N-07: 外部刷新后清空 Lexical 撤销栈，防止 Ctrl+Z 覆盖外部修改。
        if (!wasHiddenRef.current) {
          clearUndoHistory();
        }
      }
    }
  }, [editorRef, effectiveSessionKey, hidden, markdown]);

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
            border: '1px solid var(--lm-ds-danger-base, #d9534f)',
            background: 'var(--lm-ds-bg-secondary, rgba(217, 83, 79, 0.08))',
            color: 'var(--lm-ds-label-primary)',
            fontSize: 13,
          }}
        >
          <span>当前文档包含无法直接解析的语法，继续编辑可能不会自动保存：{parseError}</span>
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
      ) : null}
      <MDXEditor
        ref={editorRef}
        key={`${effectiveSessionKey}::${editorInstanceKey}`}
        markdown={markdown}
        onError={(payload) => {
          const nextError = payload?.error || 'Markdown 解析失败';
          parseErrorRef.current = nextError;
          setParseError(nextError);
        }}
        onChange={(nextMarkdown, initialMarkdownNormalize) => {
          lastSyncedMarkdownRef.current = nextMarkdown;
          if (initialMarkdownNormalize === true) {
            return;
          }
          if (parseErrorRef.current !== null) {
            parseErrorRef.current = null;
            setParseError(null);
          }
          onChange(nextMarkdown);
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
        linkDialogPlugin(),
        imagePlugin({ imagePreviewHandler: localImagePreviewHandler }),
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
    </div>
  );
};

export default NotesEditableMdxSurface;

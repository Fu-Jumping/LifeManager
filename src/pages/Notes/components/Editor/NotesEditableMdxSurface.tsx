import React, { useEffect, useLayoutEffect, useRef } from 'react';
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
import { markdownCodeBlockLanguages } from '../../../../components/markdown/markdownRendererPlugins';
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
}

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
}) => {
  const effectiveSessionKey = sessionKey ?? fileName ?? 'notes-empty-editor';
  const lastSyncedMarkdownRef = useRef(markdown);
  const lastSessionKeyRef = useRef(effectiveSessionKey);
  const surfaceInnerRef = useRef<HTMLDivElement | null>(null);
  const savedScrollTopRef = useRef(0);
  const wasHiddenRef = useRef(hidden);

  useEffect(() => {
    if (lastSessionKeyRef.current !== effectiveSessionKey) {
      lastSessionKeyRef.current = effectiveSessionKey;
      lastSyncedMarkdownRef.current = markdown;
      savedScrollTopRef.current = 0;
      return;
    }

    if (markdown !== lastSyncedMarkdownRef.current) {
      editorRef.current?.setMarkdown?.(markdown);
      lastSyncedMarkdownRef.current = markdown;
    }
  }, [editorRef, effectiveSessionKey, markdown]);

  useLayoutEffect(() => {
    if (wasHiddenRef.current && !hidden) {
      const scrollContainer = surfaceInnerRef.current?.querySelector<HTMLElement>(
        "[class*='rootContentEditableWrapper']",
      );
      if (scrollContainer && savedScrollTopRef.current > 0) {
        scrollContainer.scrollTop = savedScrollTopRef.current;
      }
    }
    wasHiddenRef.current = hidden;
  }, [hidden]);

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
      <MDXEditor
        ref={editorRef}
        key={effectiveSessionKey}
        markdown={markdown}
        onChange={(nextMarkdown) => {
          lastSyncedMarkdownRef.current = nextMarkdown;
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
        imagePlugin(),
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
            <NotesHistoryStateProvider>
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

import React, { useEffect, useRef } from 'react';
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
import { NotesBlockTypeControls } from './NotesBlockTypeControls';
import { notesCodeMirrorExtensions } from './notesCodeMirrorExtensions';
import type { NotesEditorDisplayMode } from './notesEditorDisplayMode';
import { notesEditorTranslation } from './notesEditorTranslation';
import { NotesUndoRedo } from './NotesUndoRedo';

interface NotesEditableMdxSurfaceProps {
  markdown: string;
  fileName: string | null;
  displayMode: NotesEditorDisplayMode;
  isDarkMode: boolean;
  editorRef: React.RefObject<MDXEditorMethods | null>;
  onPasteCapture: React.ClipboardEventHandler<HTMLDivElement>;
  onChange: (markdown: string) => void;
}

const NotesEditableMdxSurface: React.FC<NotesEditableMdxSurfaceProps> = ({
  markdown,
  fileName,
  displayMode,
  isDarkMode,
  editorRef,
  onPasteCapture,
  onChange,
}) => {
  const lastSyncedMarkdownRef = useRef(markdown);
  const lastFileNameRef = useRef(fileName);

  useEffect(() => {
    if (lastFileNameRef.current !== fileName) {
      lastFileNameRef.current = fileName;
      lastSyncedMarkdownRef.current = markdown;
      return;
    }

    if (markdown !== lastSyncedMarkdownRef.current) {
      editorRef.current?.setMarkdown?.(markdown);
      lastSyncedMarkdownRef.current = markdown;
    }
  }, [editorRef, fileName, markdown]);

  return (
    <div
      className="notes-editor-surface-inner"
      onPasteCapture={onPasteCapture}
      style={{ flex: '1 1 auto', minWidth: 0, minHeight: 0, width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}
    >
      <MDXEditor
        ref={editorRef}
        key={fileName || 'notes-empty-editor'}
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
        linkPlugin(),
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
          ),
        }),
      ]}
      />
    </div>
  );
};

export default NotesEditableMdxSurface;

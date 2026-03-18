import React, { useEffect, useRef, useState } from 'react';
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
import '@mdxeditor/editor/style.css';
import { Button, Input } from 'antd';
import { Eye, EyeOff, FileText } from 'lucide-react';
import { useTheme } from '../../../../context/ThemeContext';
import type { NotesSaveState } from '../../types';
import { getBasename } from '../../utils/path';
import { NotesBlockTypeControls } from './NotesBlockTypeControls';
import { notesCodeMirrorExtensions } from './notesCodeMirrorExtensions';
import { notesEditorTranslation } from './notesEditorTranslation';
import { NotesUndoRedo } from './NotesUndoRedo';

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

type NotesEditorDisplayMode = 'narrow' | 'wide';

const NOTES_EDITOR_DISPLAY_MODE_KEY = 'notesEditorDisplayMode';

const getDisplayTitle = (fileName: string | null): string => {
  if (!fileName) return '';
  return getBasename(fileName).replace(/\.md$/i, '');
};

const readStoredDisplayMode = (): NotesEditorDisplayMode => {
  const storedValue = localStorage.getItem(NOTES_EDITOR_DISPLAY_MODE_KEY);
  return storedValue === 'wide' ? 'wide' : 'narrow';
};

const getDisplayModeLabel = (displayMode: NotesEditorDisplayMode) => {
  return displayMode === 'narrow' ? '标准宽度' : '全宽布局';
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

  const codeBlockLanguages: Record<string, string> = {
    txt: 'Plain text',
    ts: 'TypeScript',
    tsx: 'TSX',
    js: 'JavaScript',
    jsx: 'JSX',
    json: 'JSON',
    md: 'Markdown',
    css: 'CSS',
    html: 'HTML',
    bash: 'Bash',
    sql: 'SQL',
    yaml: 'YAML',
    py: 'Python',
    java: 'Java',
    cpp: 'C++',
    c: 'C',
    cs: 'C#',
    go: 'Go',
    rs: 'Rust',
    php: 'PHP',
    rb: 'Ruby',
    swift: 'Swift',
    kt: 'Kotlin',
    xml: 'XML',
    dockerfile: 'Dockerfile',
    sh: 'Shell',
    zsh: 'Zsh',
  };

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

  return (
    <div
      className="notes-editor-pane"
      style={{ height: '100%', minHeight: 0, minWidth: 0, width: '100%', flex: '1 1 auto', display: 'flex', flexDirection: 'column' }}
    >
      <div className="notes-titlebar">
        <div className="notes-title-main">
          <div className="notes-title-row">
            <div className="notes-title-icon">
              <FileText size={18} strokeWidth={1.6} />
            </div>
            {titleEditable ? (
              <Input
              value={title}
              onChange={handleTitleChange}
              onBlur={() => {
                void handleTitleBlur();
              }}
              placeholder="无标题笔记"
              variant="borderless"
              className="notes-title-input"
            />
            ) : (
              <div className="notes-title-static">{title || '无标题笔记'}</div>
            )}
          </div>
          {relativePath ? (
            <div className="notes-title-path" title={relativePath}>
              {relativePath}
            </div>
          ) : null}
        </div>

        <div className="notes-title-actions">
          <div className="notes-save-indicator" aria-live="polite">
            {resolvedSaveState === 'dirty' && '未保存'}
            {resolvedSaveState === 'saving' && '保存中'}
            {resolvedSaveState === 'idle' && '已保存'}
            {resolvedSaveState === 'error' && '保存失败'}
          </div>
        </div>
      </div>

      <div className={`notes-editor-surface notes-editor-surface--${displayMode}`}>
        <MDXEditor
          ref={editorRef}
          key={fileName || 'notes-empty-editor'}
          markdown={markdown}
          onChange={onChange}
          className={`notes-mdxeditor ${isDarkMode ? 'dark-theme' : ''}`}
          contentEditableClassName={`mdxeditor-content-editable notes-editor-content-body notes-editor-content-body--${displayMode}`}
          translation={notesEditorTranslation}
          readOnly={isPreviewMode}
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
              codeBlockLanguages,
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

      <div className="notes-statusbar">
        <div className="notes-statusbar-left">
          <span>{`字符: ${charCount}`}</span>
        </div>
        <div className="notes-statusbar-right">
          <Button
            className="notes-statusbtn notes-displaymode-btn"
            type="text"
            size="small"
            aria-pressed={displayMode === 'wide'}
            onClick={toggleDisplayMode}
          >
            {getDisplayModeLabel(displayMode)}
          </Button>
          <Button
            className="notes-statusbtn notes-preview-btn"
            type="text"
            size="small"
            onClick={() => setIsPreviewMode(!isPreviewMode)}
            icon={isPreviewMode ? <EyeOff size={14} strokeWidth={1.6} /> : <Eye size={14} strokeWidth={1.6} />}
          >
            {isPreviewMode ? '编辑模式' : '实时预览'}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default MdxEditorWrapper;

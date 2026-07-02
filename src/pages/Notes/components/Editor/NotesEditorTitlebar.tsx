import React from 'react';
import { Input } from 'antd';
import { FileText } from 'lucide-react';
import type { NotesSaveState } from '../../types';

interface NotesEditorTitlebarProps {
  title: string;
  relativePath: string | null;
  titleEditable: boolean;
  resolvedSaveState: NotesSaveState;
  onTitleChange: React.ChangeEventHandler<HTMLInputElement>;
  onTitleBlur: () => void;
}

const NotesEditorTitlebar: React.FC<NotesEditorTitlebarProps> = ({
  title,
  relativePath,
  titleEditable,
  resolvedSaveState,
  onTitleChange,
  onTitleBlur,
}) => (
  <div className="notes-titlebar">
    <div className="notes-title-main">
      <div className="notes-title-row">
        <div className="notes-title-icon">
          <FileText size={18} strokeWidth={1.6} />
        </div>
        {titleEditable ? (
          <Input
            value={title}
            onChange={onTitleChange}
            onBlur={onTitleBlur}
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
);

export default NotesEditorTitlebar;

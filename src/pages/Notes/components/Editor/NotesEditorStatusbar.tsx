import React from 'react';
import { Button } from 'antd';
import { Eye, EyeOff } from 'lucide-react';
import {
  getDisplayModeLabel,
  type NotesEditorDisplayMode,
} from './notesEditorDisplayMode';

interface NotesEditorStatusbarProps {
  charCount: number;
  displayMode: NotesEditorDisplayMode;
  isPreviewMode: boolean;
  onToggleDisplayMode: () => void;
  onTogglePreviewMode: () => void;
}

const NotesEditorStatusbar: React.FC<NotesEditorStatusbarProps> = ({
  charCount,
  displayMode,
  isPreviewMode,
  onToggleDisplayMode,
  onTogglePreviewMode,
}) => (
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
        onClick={onToggleDisplayMode}
      >
        {getDisplayModeLabel(displayMode)}
      </Button>
      <Button
        className="notes-statusbtn notes-preview-btn"
        type="text"
        size="small"
        onClick={onTogglePreviewMode}
        icon={isPreviewMode ? <EyeOff size={14} strokeWidth={1.6} /> : <Eye size={14} strokeWidth={1.6} />}
      >
        {isPreviewMode ? '编辑模式' : '实时预览'}
      </Button>
    </div>
  </div>
);

export default NotesEditorStatusbar;

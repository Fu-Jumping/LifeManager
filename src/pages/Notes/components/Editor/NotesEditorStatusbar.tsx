import React from 'react';
import { Dropdown } from 'antd';
import type { MenuProps } from 'antd';
import { FigmaIcon } from '../../../../components/design-system';
import { paperFloatingPanelClassNames } from '../../../../components/paper';
import type { NotesSaveState } from '../../types';
import {
  getDisplayModeLabel,
  type NotesEditorDisplayMode,
} from './notesEditorDisplayMode';

interface NotesEditorStatusbarProps {
  charCount: number;
  readMinutes: number;
  saveState: NotesSaveState;
  displayMode: NotesEditorDisplayMode;
  isPreviewMode: boolean;
  isSourceMode: boolean;
  onToggleDisplayMode: () => void;
  onSetEditorMode: (mode: 'wysiwyg' | 'source' | 'preview') => void;
}

const SAVE_STATE_LABELS: Record<NotesSaveState, string> = {
  idle: '已自动保存',
  dirty: '未保存',
  saving: '保存中',
  error: '保存失败',
};

const NotesEditorStatusbar: React.FC<NotesEditorStatusbarProps> = ({
  charCount,
  readMinutes,
  saveState,
  displayMode,
  isPreviewMode,
  isSourceMode,
  onToggleDisplayMode,
  onSetEditorMode,
}) => {
  const currentMode = isSourceMode ? 'source' : isPreviewMode ? 'preview' : 'wysiwyg';
  const menuItems: MenuProps['items'] = [
    {
      key: 'wysiwyg',
      label: `实时排版${currentMode === 'wysiwyg' ? ' ✓' : ''}`,
    },
    {
      key: 'source',
      label: `Markdown 源码${currentMode === 'source' ? ' ✓' : ''}`,
    },
    {
      key: 'preview',
      label: `实时预览${currentMode === 'preview' ? ' ✓' : ''}`,
    },
    { type: 'divider' as const },
    {
      key: 'width',
      label: (
        <span
          className="notes-statusbar-width-option"
          title={displayMode === 'narrow' ? '当前为标准宽度，点击切换为全宽布局' : '当前为全宽布局，点击切换为标准宽度'}
        >
          <span>{getDisplayModeLabel(displayMode)}</span>
          <span className="notes-statusbar-width-hint">
            {displayMode === 'narrow' ? '切换全宽' : '切换标准 ✓'}
          </span>
        </span>
      ),
    },
  ];

  return (
    <div className="notes-statusbar">
      <div className="notes-statusbar-left">
        <span>{`字符: ${charCount} · 约 ${readMinutes} 分钟`}</span>
        <span className={`notes-save-status is-${saveState}`} aria-live="polite">
          <i className="notes-save-status__dot" aria-hidden="true" />
          <span>{SAVE_STATE_LABELS[saveState]}</span>
        </span>
      </div>
      <div className="notes-statusbar-right">
        <Dropdown
          trigger={['click']}
          placement="topRight"
          classNames={{ root: paperFloatingPanelClassNames.dropdown }}
          menu={{
            items: menuItems,
            onClick: ({ key }) => {
              if (key === 'width') {
                onToggleDisplayMode();
                return;
              }
              onSetEditorMode(key as 'wysiwyg' | 'source' | 'preview');
            },
          }}
        >
          <button
            type="button"
            className="notes-mode-btn"
            aria-haspopup="menu"
            title="切换编辑模式与页面宽度"
          >
            <span>{currentMode === 'source' ? 'Markdown 源码' : currentMode === 'preview' ? '实时预览' : '实时排版'}</span>
            <FigmaIcon name="chevron-down" size={12} className="i" />
          </button>
        </Dropdown>
      </div>
    </div>
  );
};

export default NotesEditorStatusbar;

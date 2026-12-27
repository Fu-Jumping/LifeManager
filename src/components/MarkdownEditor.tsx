import React from 'react';
import { useTheme } from '../context/ThemeContext';
import BlockEditor from './BlockEditor/BlockEditor';

interface MarkdownEditorProps {
  value: string;
  onChange: (value?: string) => void;
  height?: number | string;
  preview?: 'live' | 'edit' | 'preview';
  placeholder?: string;
  focusToEndOnContainerClick?: boolean;
  hideToolbar?: boolean;
  readOnly?: boolean;
  collapsibleToolbar?: boolean;
  toolbarBackground?: string;
}

const MarkdownEditor: React.FC<MarkdownEditorProps> = ({ 
  value, 
  onChange, 
  height = 400,
  preview = 'live',
  placeholder,
  focusToEndOnContainerClick = true,
  hideToolbar = false,
  readOnly: propsReadOnly,
  collapsibleToolbar = false,
  toolbarBackground
}) => {
  // If preview is 'preview', we set readOnly to true
  // Note: 'live' and 'edit' both mean editable in our WYSIWYG editor
  const readOnly = propsReadOnly || preview === 'preview';
  const { resolvedColorMode } = useTheme();

  const handleChange = (newValue: string) => {
    onChange(newValue);
  };

  const isAutoHeight = preview === 'edit' || height === 'auto';
  const containerStyle: React.CSSProperties = {
    height: typeof height === 'number' ? `${height}px` : height,
  };

  // Special handling for 'edit' mode (Task Description) to support auto-growth with sticky toolbar
  if (preview === 'edit') {
    containerStyle.height = 'auto';
    containerStyle.minHeight = '40px';
    containerStyle.maxHeight = '200px';
    containerStyle.overflowY = 'auto';
  }

  const containerClassName = [
    'markdown-editor-container',
    readOnly ? 'markdown-editor-container--readonly' : '',
    preview === 'edit' ? 'markdown-editor-container--edit' : '',
  ].filter(Boolean).join(' ');

  return (
    <div 
      className={containerClassName}
      data-color-mode={resolvedColorMode}
      style={containerStyle}
    >
      <BlockEditor
        value={value || ''}
        onChange={handleChange}
        placeholder={placeholder}
        readOnly={readOnly}
        hideToolbar={hideToolbar || readOnly}
        collapsibleToolbar={collapsibleToolbar}
        toolbarBackground={toolbarBackground}
        autoHeight={isAutoHeight}
        focusToEndOnContainerClick={focusToEndOnContainerClick}
      />
    </div>
  );
};

export default MarkdownEditor;

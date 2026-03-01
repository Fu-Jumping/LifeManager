import React, { useRef, useEffect, useState } from 'react';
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
  focusToEndOnContainerClick = false,
  hideToolbar = false,
  readOnly: propsReadOnly,
  collapsibleToolbar = false,
  toolbarBackground
}) => {
  // If preview is 'preview', we set readOnly to true
  // Note: 'live' and 'edit' both mean editable in our WYSIWYG editor
  const readOnly = propsReadOnly || preview === 'preview';
  const containerRef = useRef<HTMLDivElement>(null);
  const [colorMode, setColorMode] = useState<'light' | 'dark'>('light');

  useEffect(() => {
    const updateTheme = () => {
      const theme = document.documentElement.getAttribute('data-theme');
      setColorMode(theme === 'soil' ? 'dark' : 'light');
    };

    updateTheme(); // Initial check

    const observer = new MutationObserver(updateTheme);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    return () => observer.disconnect();
  }, []);

  const handleChange = (newValue: string) => {
    onChange(newValue);
  };

  const handleMouseDownCapture = (e: React.MouseEvent) => {
    // Logic removed to allow default cursor behavior
    // The BlockEditor component now handles click-to-focus at the bottom area properly
  };

  // Auto-resize logic for 'edit' mode (used in task modals)
  useEffect(() => {
    if (preview === 'edit' && containerRef.current) {
        // Find the editable div inside BlockEditor
        const editableDiv = containerRef.current.querySelector('.ProseMirror') as HTMLElement;
        if (editableDiv) {
            // Initial style
            editableDiv.style.minHeight = '24px'; // 1 line approx
            editableDiv.style.maxHeight = '144px'; // 6 lines approx (24 * 6)
            editableDiv.style.overflowY = 'auto';
        }
    }
  }, [preview, value]); // Re-run when value changes to check height

  const containerStyle: React.CSSProperties = {
      height: typeof height === 'number' ? `${height}px` : height,
  };

  // Special handling for 'edit' mode (Task Description) to support auto-growth
  if (preview === 'edit') {
      containerStyle.height = 'auto';
      containerStyle.minHeight = '40px'; // Give some space for toolbar + 1 line
      containerStyle.maxHeight = '200px'; // Limit total height
      containerStyle.overflowY = 'auto';
  }

  return (
    <div 
      ref={containerRef}
      className="markdown-editor-container" 
      data-color-mode={colorMode}
      style={containerStyle}
      onMouseDownCapture={handleMouseDownCapture}
    >
      <style>
        {`
          .markdown-editor-container input, 
          .markdown-editor-container textarea, 
          .markdown-editor-container [contenteditable] {
            spellcheck: false;
          }
        `}
      </style>
      <BlockEditor
        value={value || ''}
        onChange={handleChange}
        readOnly={readOnly}
        hideToolbar={hideToolbar || readOnly}
        collapsibleToolbar={collapsibleToolbar}
        toolbarBackground={toolbarBackground}
      />
    </div>
  );
};

export default MarkdownEditor;

import React, { useRef, useLayoutEffect } from 'react';
import { useAuthorizedLocalMediaUrl } from '../../services/mediaAuthorization';
import type { Block, BlockType } from '../../utils/markdownUtils';

interface BlockItemProps {
  block: Block;
  index?: number;
  isFocused: boolean;
  updateBlock: (id: string, updates: Partial<Block>) => void;
  addBlock: (afterId: string, type?: BlockType, content?: string) => void;
  splitBlock: (id: string, leftContent: string, rightContent: string) => void;
  mergeBlock: (id: string) => void;
  removeBlock: (id: string) => void;
  focusBlock: (id: string, offset?: number) => void;
  focusPrevious: (id: string) => void;
  focusNext: (id: string) => void;
  placeholder?: string;
}

const BlockItem: React.FC<BlockItemProps> = ({
  block,
  index,
  isFocused,
  updateBlock,
  addBlock,
  splitBlock,
  mergeBlock,
  removeBlock,
  focusBlock,
  focusPrevious,
  focusNext,
  placeholder,
}) => {
  const contentRef = useRef<HTMLDivElement>(null);
  const authorizedImageSrc = useAuthorizedLocalMediaUrl(block.src);

  // Set initial content and update if block.id changes (recycling component)
  useLayoutEffect(() => {
    if (block.type === 'image') return;
    const el = contentRef.current;
    if (!el) return;
    if (block.content === el.innerHTML) return;

    const isActive = document.activeElement === el;
    const isEmpty = el.innerHTML === '' && (el.textContent ?? '') === '';

    if (!isActive || isEmpty) {
      el.innerHTML = block.content;
    }
  }, [block.id, block.type, block.content]);

  const handleInput = (e: React.FormEvent<HTMLDivElement>) => {
    // Only update content if it actually changed to avoid cursor jumping
    // (React sometimes triggers onInput for other reasons)
    const newContent = e.currentTarget.innerHTML;

    // Update data-empty attribute dynamically for immediate CSS feedback
    const isEmpty = !newContent || newContent === '<br>' || newContent === '<br/>' || newContent.trim() === '';
    e.currentTarget.setAttribute('data-empty', isEmpty ? 'true' : 'false');

    if (newContent !== block.content) {
         updateBlock(block.id, { content: newContent });
    }
    
    const text = e.currentTarget.textContent || '';
    
    if (block.type === 'p') {
      // H1: "# "
      if (text.startsWith('# ') || text.startsWith('#\u00A0')) {
         updateBlock(block.id, { type: 'h1', content: text.substring(2) });
         return;
      }
      
      // H2: "## "
      if (text.startsWith('## ') || text.startsWith('##\u00A0')) {
         updateBlock(block.id, { type: 'h2', content: text.substring(3) });
         return;
      }
      
      // H3: "### "
      if (text.startsWith('### ') || text.startsWith('###\u00A0')) {
         updateBlock(block.id, { type: 'h3', content: text.substring(4) });
         return;
      }
      
      // UL: "- " or "* "
      if (text.startsWith('- ') || text.startsWith('-\u00A0') || text.startsWith('* ') || text.startsWith('*\u00A0')) {
         updateBlock(block.id, { type: 'ul', content: text.substring(2) });
         return;
      }
      
      // OL: "1. "
      if (text.match(/^\d+\.(\s|\u00A0)/)) {
         updateBlock(block.id, { type: 'ol', content: text.replace(/^\d+\.(\s|\u00A0)/, '') });
         return;
      }
      
      // Checkbox: "- [ ] "
      if (text.startsWith('- [ ] ') || text.startsWith('- [ ]\u00A0')) {
          updateBlock(block.id, { type: 'checkbox', content: text.substring(6), checked: false });
          return;
      }
      if (text.startsWith('- [x] ') || text.startsWith('- [x]\u00A0')) {
          updateBlock(block.id, { type: 'checkbox', content: text.substring(6), checked: true });
          return;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (block.type === 'image') {
      if (e.key === 'Enter') {
        e.preventDefault();
        addBlock(block.id);
        return;
      }
      if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        removeBlock(block.id);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        focusPrevious(block.id);
        return;
      }
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        focusNext(block.id);
        return;
      }
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      // Split block logic
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) {
          addBlock(block.id);
          return;
      }

      const range = selection.getRangeAt(0);
      
      // Ensure we insert into the correct contentRef
      if (!contentRef.current?.contains(range.startContainer)) {
           // Fallback if selection is weirdly outside
           addBlock(block.id);
           return;
      }

      // Robust Split Logic:
      // Instead of relying on HTML splitting which is fragile with markers,
      // let's try to leverage the DOM range deletion.
      
      // 1. Clone range to get the "right" part.
      const rightRange = range.cloneRange();
      rightRange.selectNodeContents(contentRef.current);
      rightRange.setStart(range.endContainer, range.endOffset);
      const rightFragment = rightRange.cloneContents();
      
      // Convert fragment to HTML string for the new block
      const tempDiv = document.createElement('div');
      tempDiv.appendChild(rightFragment);
      const rightContent = tempDiv.innerHTML;
      
      // 2. Clone range to get the "left" part (or just delete right part from current?)
      // It's safer to extract left part similarly to avoid mutating DOM before state update?
      // Actually, if we update state, React will re-render.
      // So we just need to know what the strings SHOULD be.
      
      const leftRange = range.cloneRange();
      leftRange.selectNodeContents(contentRef.current);
      leftRange.setEnd(range.startContainer, range.startOffset);
      const leftFragment = leftRange.cloneContents();
      
      const tempDivLeft = document.createElement('div');
      tempDivLeft.appendChild(leftFragment);
      const leftContent = tempDivLeft.innerHTML;

      if (contentRef.current) {
        contentRef.current.innerHTML = leftContent;
      }
      splitBlock(block.id, leftContent, rightContent);
      
    } else if (e.key === 'Backspace') {
      const selection = window.getSelection();
      // Check if cursor is at start
      if (selection && selection.rangeCount > 0 && selection.isCollapsed) {
          if (!contentRef.current?.textContent) {
            e.preventDefault();
            removeBlock(block.id);
          } else {
              // If we are at start of non-empty block, merge?
              const range = selection.getRangeAt(0);
              // Check if we are at the start of the contentEditable
              const preCaretRange = range.cloneRange();
              if (contentRef.current) {
                  preCaretRange.selectNodeContents(contentRef.current);
                  preCaretRange.setEnd(range.endContainer, range.endOffset);
                  // Check if text length is 0 (ignore invisible HTML tags if any, but usually at start means start)
                  if (preCaretRange.toString().length === 0) {
                      // We are at start!
                      e.preventDefault();
                      mergeBlock(block.id);
                  }
              }
          }
      }
    } else if (e.key === 'Delete') {
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0 && selection.isCollapsed) {
        if (!contentRef.current?.textContent) {
          e.preventDefault();
          removeBlock(block.id);
        }
      }
    } else if (e.key === 'ArrowUp') {
      // Only move if at top line?
      // Default arrow behavior works fine inside text.
      // We only want to jump block if at top edge.
      // But calculating "top edge" is hard (wrapping).
      // For now, let's keep the "ArrowUp moves focus" behavior, 
      // but maybe only if we are at the start? 
      // No, user expects standard text editor behavior.
      // Standard: ArrowUp moves cursor up. If at top line, moves to previous block.
      // Since blocks are separate contentEditables, default ArrowUp STOPS at boundary.
      // So we MUST handle it.
      // But we shouldn't prevent default if we are not at top line.
      
      // How to know if at top line?
      // Comparing y coordinates of caret vs top of box?
      // This is getting complex for "Simplified Markdown Editor".
      // Let's keep the existing logic: ArrowUp ALWAYS goes to previous block.
      // This is acceptable for a block editor (like Notion).
      // Notion does this: Up arrow at top of block -> Prev block. Up arrow in middle -> Up one line.
      // To implement that, we need to know if we are at the top line.
      // Simple heuristic: Get caret rect. Get content rect. If caret.top is close to content.top, we are at top line.
      
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0 && contentRef.current) {
          const range = selection.getRangeAt(0);
          const contentRect = contentRef.current.getBoundingClientRect();
          try {
            const rect = (range as any).getBoundingClientRect?.();
            if (rect && rect.top - contentRect.top < 30) {
              e.preventDefault();
              focusPrevious(block.id);
            }
          } catch {
            // In test environments, skip heuristic
          }
      }
    } else if (e.key === 'ArrowDown') {
      // Similar logic for bottom
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0 && contentRef.current) {
          const range = selection.getRangeAt(0);
          const contentRect = contentRef.current.getBoundingClientRect();
          try {
            const rect = (range as any).getBoundingClientRect?.();
            if (rect && contentRect.bottom - rect.bottom < 30) {
              e.preventDefault();
              focusNext(block.id);
            }
          } catch {
            // Skip in non-browser
          }
      }
    }
  };

  // Render based on type
  if (block.type === 'image') {
    return (
      <div
        className="block-item image-block"
        contentEditable={false}
        ref={contentRef}
        tabIndex={0}
        data-block-id={block.id}
        onFocus={() => focusBlock(block.id)}
        onKeyDown={handleKeyDown}
        onMouseDown={(e) => {
          e.preventDefault();
          (e.currentTarget as HTMLDivElement).focus();
          focusBlock(block.id);
        }}
      >
        {block.src ? (
          <img 
              src={authorizedImageSrc} 
              alt={block.alt || ''}
              style={{ maxWidth: '100%', borderRadius: 8, cursor: 'pointer' }}
              className={isFocused ? 'focused-image' : ''}
              draggable={false}
          />
        ) : (
          <div style={{ padding: 16, borderRadius: 8, border: '1px dashed #d1d5db', color: '#6b7280' }}>
            图片未设置地址
          </div>
        )}
      </div>
    );
  }

  const getPlaceholder = () => {
    if (placeholder) return placeholder;
    switch (block.type) {
        case 'h1': return '一级标题';
        case 'h2': return '二级标题';
        case 'h3': return '三级标题';
        // case 'p': return "Type '/' for commands"; // Removed per requirement
        default: return '';
    }
  };

  const commonProps = {
    ref: contentRef,
    contentEditable: true,
    className: `block-content-editable block-${block.type}`,
    onInput: handleInput,
    onKeyDown: handleKeyDown,
    suppressContentEditableWarning: true,
    'data-placeholder': getPlaceholder(),
    'data-empty': !block.content || block.content === '<br>' || block.content === '<br/>' || block.content.trim() === '' ? 'true' : 'false',
    'data-block-id': block.id,
    onFocus: () => focusBlock(block.id),
    spellCheck: false,
    // dangerouslySetInnerHTML removed to prevent cursor jumping
  };

  // Wrapper for checkbox
  if (block.type === 'checkbox') {
    return (
      <div className="block-item checkbox-block" style={{ display: 'flex', alignItems: 'center' }}>
        <input 
          type="checkbox" 
          aria-label="切换待办状态"
          checked={block.checked} 
          onChange={(e) => updateBlock(block.id, { checked: e.target.checked })}
          style={{ marginRight: 8 }}
        />
        <div {...commonProps} style={{ flex: 1 }} />
      </div>
    );
  }
  
  // Wrapper for lists
  if (block.type === 'ul') {
      return (
          <div className="block-item ul-block" style={{ display: 'flex' }}>
              <span style={{ marginRight: 8 }}>•</span>
              <div {...commonProps} style={{ flex: 1 }} />
          </div>
      )
  }

  if (block.type === 'ol') {
      return (
          <div className="block-item ol-block" style={{ display: 'flex' }}>
              <span style={{ marginRight: 8 }}>{index ? `${index}.` : '1.'}</span> 
              <div {...commonProps} style={{ flex: 1 }} />
          </div>
      )
  }

  // Wrapper for Headings and Paragraph
  return (
    <div className={`block-item ${block.type}-wrapper`}>
      <div {...commonProps} />
    </div>
  );
};

export default BlockItem;

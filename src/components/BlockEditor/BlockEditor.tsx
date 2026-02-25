import React, { useState, useEffect, useRef, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { parseMarkdown, serializeMarkdown } from '../../utils/markdownUtils';
import type { Block, BlockType } from '../../utils/markdownUtils';
import BlockItem from './BlockItem';
import Toolbar from './Toolbar';
import './BlockEditor.css';

interface BlockEditorProps {
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
}

const BlockEditor: React.FC<BlockEditorProps> = ({ value, onChange, readOnly = false }) => {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  
  // Ref to track if we should ignore value updates (avoid loop)
  const isInternalChange = useRef(false);
  const blocksRef = useRef<Block[]>([]);
  const pendingFocusIdRef = useRef<string | null>(null);
  const pendingCaretRef = useRef<'start' | 'end'>('end');
  const editorRef = useRef<HTMLDivElement>(null);

  // Initialize blocks from value
  useEffect(() => {
    if (isInternalChange.current) {
      isInternalChange.current = false;
      return;
    }
    const parsed = parseMarkdown(value);
    // Workaround: If we have blocks, and value matches serialize(blocks), don't update.
    const currentSerialized = serializeMarkdown(blocksRef.current);
    if (currentSerialized === value && blocksRef.current.length > 0) return;

    setBlocks(parsed);
  }, [value]);

  useEffect(() => {
    blocksRef.current = blocks;
  }, [blocks]);

  const requestProgrammaticFocus = (id: string, caret: 'start' | 'end' = 'end') => {
    pendingFocusIdRef.current = id;
    pendingCaretRef.current = caret;
    setFocusedBlockId(id);
  };

  useEffect(() => {
    const pendingId = pendingFocusIdRef.current;
    if (!pendingId) return;
    
    // Check if pendingId matches currently focusedBlockId, OR if we just want to force focus
    // Actually, focusedBlockId state should match.
    if (pendingId !== focusedBlockId) return;

    const el = editorRef.current?.querySelector(`[data-block-id="${pendingId}"]`) as HTMLElement | null;
    if (!el) return;
    
    pendingFocusIdRef.current = null;
    
    // Programmatic focus
    el.focus();
    
    // Set caret
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(pendingCaretRef.current === 'start');
    // JSDOM may not implement selection APIs fully
    try {
      if (typeof (selection as any).removeAllRanges === 'function') {
        selection.removeAllRanges();
      }
      if (typeof selection.addRange === 'function') {
        selection.addRange(range);
      }
    } catch { /* noop for non-browser envs */ }
  }, [focusedBlockId, blocks]);

  const emitChange = useCallback((newBlocks: Block[]) => {
    isInternalChange.current = true;
    const markdown = serializeMarkdown(newBlocks);
    onChange(markdown);
  }, [onChange]);

  const updateBlock = (id: string, updates: Partial<Block>) => {
    const prev = blocksRef.current;
    const newBlocks = prev.map(b => b.id === id ? { ...b, ...updates } : b);
    blocksRef.current = newBlocks;
    setBlocks(newBlocks);
    emitChange(newBlocks);
  };

  const addBlock = (afterId: string, type: BlockType = 'p', content: string = '', extraProps: Partial<Block> = {}) => {
    const newId = uuidv4();
    const prev = blocksRef.current;
    const index = prev.findIndex(b => b.id === afterId);
      const newBlock: Block = { id: newId, type, content, ...extraProps };
    const newBlocks = [...prev];
    newBlocks.splice(index + 1, 0, newBlock);
    blocksRef.current = newBlocks;
    setBlocks(newBlocks);
    emitChange(newBlocks);
    requestProgrammaticFocus(newId, 'start');
  };

  // Split block at cursor position (handled by BlockItem calling this)
  const splitBlock = (id: string, leftContent: string, rightContent: string) => {
      const newId = uuidv4();
      const prev = blocksRef.current;
      const index = prev.findIndex(b => b.id === id);
      if (index === -1) return;
          
      const currentBlock = prev[index];
          
      // Update current block with left content
      const updatedCurrent = { ...currentBlock, content: leftContent };
          
      // Determine new type
      let newType = currentBlock.type;
      if (['h1', 'h2', 'h3'].includes(newType)) {
          newType = 'p';
      }
          
      const newBlock: Block = { id: newId, type: newType, content: rightContent };
      if (newType === 'checkbox') {
          newBlock.checked = false; // Reset checkbox
      }

      const newBlocks = [...prev];
      newBlocks[index] = updatedCurrent;
      newBlocks.splice(index + 1, 0, newBlock);
          
      blocksRef.current = newBlocks;
      setBlocks(newBlocks);
      emitChange(newBlocks);
      requestProgrammaticFocus(newId, 'start');
  };

  // Merge block with previous
  const mergeBlock = (id: string) => {
      // Find prev ID for focus
      const index = blocks.findIndex(b => b.id === id);
      if (index <= 0) return;
      const prevId = blocks[index - 1].id;

      const prev = blocksRef.current;
      const idx = prev.findIndex(b => b.id === id);
      if (idx <= 0) return;
          
      const currentBlock = prev[idx];
      const prevBlock = prev[idx - 1];
          
      // Don't merge if previous is image or current is image?
      if (prevBlock.type === 'image' || currentBlock.type === 'image') {
          if (!currentBlock.content) {
              const newBlocks = prev.filter(b => b.id !== id);
              blocksRef.current = newBlocks;
              setBlocks(newBlocks);
              emitChange(newBlocks);
              return;
          }
          // Focus previous but don't merge content
          setTimeout(() => setFocusedBlockId(prevId), 0);
          return;
      }

      // Merge content: prev + current
      // Important: We need to append current content to previous content
      const newContent = prevBlock.content + currentBlock.content;
          
      const updatedPrev = { ...prevBlock, content: newContent };
      const newBlocks = [...prev];
      newBlocks[idx - 1] = updatedPrev;
      newBlocks.splice(idx, 1); // Remove current
          
      blocksRef.current = newBlocks;
      setBlocks(newBlocks);
      emitChange(newBlocks);
      requestProgrammaticFocus(prevId, 'end');
  };

  const removeBlock = (id: string) => {
    const prev = blocksRef.current;
    const index = prev.findIndex(b => b.id === id);
    if (index <= 0 && prev.length === 1) {
          // Don't remove the last block
          return;
    }
      
    const newBlocks = prev.filter(b => b.id !== id);
      
    let nextFocusId: string | null = null;
    if (index > 0) {
        nextFocusId = prev[index - 1].id;
    } else if (newBlocks.length > 0) {
        nextFocusId = newBlocks[0].id;
    }
      
    blocksRef.current = newBlocks;
    setBlocks(newBlocks);
    emitChange(newBlocks);
    if (nextFocusId) requestProgrammaticFocus(nextFocusId, 'end');
  };

  const focusBlock = (id: string) => {
    setFocusedBlockId(id);
  };

  const focusPrevious = (id: string) => {
      const prev = blocksRef.current;
      const index = prev.findIndex(b => b.id === id);
      if (index > 0) {
          requestProgrammaticFocus(prev[index - 1].id, 'end');
      }
  };

  const focusNext = (id: string) => {
      const prev = blocksRef.current;
      const index = prev.findIndex(b => b.id === id);
      if (index < prev.length - 1) {
          requestProgrammaticFocus(prev[index + 1].id, 'end');
      }
  };

  // Toolbar handlers
  const handleToggleType = (type: BlockType) => {
    let targetId = focusedBlockId;
    if (!targetId && blocks.length > 0) {
      targetId = blocks[0].id;
      setFocusedBlockId(targetId);
    }
    if (!targetId) return;

    const currentBlock = blocks.find(b => b.id === targetId);
    if (currentBlock && currentBlock.type === type) {
      updateBlock(targetId, { type: 'p' });
    } else {
      updateBlock(targetId, { type });
    }
  };

  const handleToggleBold = () => {
    document.execCommand('bold');
    // Content update happens via onInput in BlockItem
  };

  const handleAddImage = () => {
    // If no block is focused, use the last block or first block?
    // If blocks is empty (unlikely as we init with one P), use it.
    let targetId = focusedBlockId;
    if (!targetId) {
        if (blocks.length > 0) {
            targetId = blocks[blocks.length - 1].id;
        } else {
            // Should not happen if we ensure at least one block
            return; 
        }
    }

    const url = prompt('Enter Image URL:');
    if (url && targetId) {
       // Replace current block if empty, else add new
       const currentBlock = blocks.find(b => b.id === targetId);
       if (currentBlock && !currentBlock.content && currentBlock.type === 'p') {
           updateBlock(targetId, { type: 'image', src: url, alt: 'Image' });
       } else {
           addBlock(targetId, 'image', '', { src: url, alt: 'Image' });
       }
    }
  };

  // Get current type for toolbar
  const currentBlock = blocks.find(b => b.id === focusedBlockId);

  return (
    <div className="block-editor-container" style={{ minHeight: '100%', cursor: 'text' }}>
      {!readOnly && (
        <Toolbar 
            onToggleType={handleToggleType} 
            onToggleBold={handleToggleBold} 
            onAddImage={handleAddImage}
            currentType={currentBlock?.type || null}
        />
      )}
      <div className="block-editor-content" ref={editorRef} style={{ minHeight: '100%' }}>
        {blocks.map((block, i) => {
          let index: number | undefined;
          if (block.type === 'ol') {
            let count = 1;
            for (let j = i - 1; j >= 0; j--) {
              if (blocks[j].type === 'ol') {
                count++;
              } else {
                break;
              }
            }
            index = count;
          }

          return (
            <BlockItem
              key={block.id}
              block={block}
              index={index}
              isFocused={focusedBlockId === block.id}
              updateBlock={updateBlock}
              addBlock={addBlock}
              splitBlock={splitBlock}
              mergeBlock={mergeBlock}
              removeBlock={removeBlock}
              focusBlock={focusBlock}
              focusPrevious={focusPrevious}
              focusNext={focusNext}
            />
          );
        })}
      </div>
    </div>
  );
};

export default BlockEditor;

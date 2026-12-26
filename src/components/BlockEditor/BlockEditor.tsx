import React, { useState, useEffect, useRef, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { parseMarkdown, serializeMarkdown } from '../../utils/markdownUtils';
import type { Block, BlockType } from '../../utils/markdownUtils';
import { getPlainTextLengthFromHtml, sanitizeBlockInlineHtml } from '../../utils/htmlSanitize';
import { filePathToLifeManagerFileUrl } from '../../utils/urlUtils';
import BlockItem from './BlockItem';
import Toolbar from './Toolbar';
import './BlockEditor.css';

import { Tooltip } from 'antd';
import { paperFloatingPanelClassNames } from '../paper';
import { DSGhostButton } from '../design-system';

interface BlockEditorProps {
  value: string;
  onChange: (value: string) => void;
  readOnly?: boolean;
  hideToolbar?: boolean;
  collapsibleToolbar?: boolean;
  toolbarBackground?: string;
  placeholder?: string;
}

const toolbarTooltipClassNames = { root: paperFloatingPanelClassNames.tooltip };

const getSafeCommandState = (command: string) => {
  const doc = document as Document & {
    queryCommandState?: (commandId: string) => boolean;
  };
  if (typeof doc.queryCommandState !== 'function') return false;

  try {
    return !!doc.queryCommandState(command);
  } catch {
    return false;
  }
};

const runSafeCommand = (command: string) => {
  const doc = document as Document & {
    execCommand?: (commandId: string, showUI?: boolean, value?: string) => boolean;
  };
  if (typeof doc.execCommand !== 'function') return false;

  try {
    return !!doc.execCommand(command);
  } catch {
    return false;
  }
};

const BlockEditor: React.FC<BlockEditorProps> = ({ 
  value, 
  onChange, 
  readOnly = false,
  hideToolbar = false,
  collapsibleToolbar = false,
  toolbarBackground = 'var(--lm-ds-bg-secondary, var(--lm-paper-surface))',
  placeholder
}) => {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [isToolbarCollapsed, setIsToolbarCollapsed] = useState(false);
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [activeFormats, setActiveFormats] = useState<string[]>([]);
  
  // Ref to track the latest internally emitted markdown to avoid self-update loops
  const lastEmittedMarkdownRef = useRef<string | null>(null);
  const blocksRef = useRef<Block[]>([]);
  const pendingFocusIdRef = useRef<string | null>(null);
  const pendingCaretRef = useRef<'start' | 'end'>('end');
  const pendingTextOffsetRef = useRef<number | null>(null);
  const editorRef = useRef<HTMLDivElement>(null);
  const dragAnchorRangeRef = useRef<Range | null>(null);
  const dragAnchorBlockIdRef = useRef<string | null>(null);
  const isDragSelectingRef = useRef(false);
  const isCrossBlockSelectingRef = useRef(false);
  const lastCrossBlockRangeRef = useRef<Range | null>(null);
  const selectionRafIdRef = useRef<number | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const focusTimerRef = useRef<number | null>(null);
  const mergeFocusTimerRef = useRef<number | null>(null);
  const isAddingImageRef = useRef(false);

  // Initialize blocks from value
  useEffect(() => {
    if (lastEmittedMarkdownRef.current !== null && value === lastEmittedMarkdownRef.current) {
      lastEmittedMarkdownRef.current = null;
      return;
    }
    lastEmittedMarkdownRef.current = null;

    const parsed = parseMarkdown(value);
    // Workaround: If we have blocks, and value matches serialize(blocks), don't update.
    const currentSerialized = serializeMarkdown(blocksRef.current);
    if (currentSerialized === value && blocksRef.current.length > 0) return;

    blocksRef.current = parsed;
    setBlocks(parsed);
  }, [value]);

  useEffect(() => {
    return () => {
      dragCleanupRef.current?.();
      if (selectionRafIdRef.current !== null) {
        cancelAnimationFrame(selectionRafIdRef.current);
        selectionRafIdRef.current = null;
      }
      if (focusTimerRef.current !== null) {
        window.clearTimeout(focusTimerRef.current);
        focusTimerRef.current = null;
      }
      if (mergeFocusTimerRef.current !== null) {
        window.clearTimeout(mergeFocusTimerRef.current);
        mergeFocusTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    blocksRef.current = blocks;
  }, [blocks]);

  const isEditableElement = useCallback((el: HTMLElement) => {
    return el.isContentEditable === true || el.getAttribute('contenteditable') === 'true';
  }, []);

  const applyCaret = useCallback((el: HTMLElement, caret: 'start' | 'end', textOffset: number | null) => {
    if (!isEditableElement(el)) return;
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();

    if (typeof textOffset === 'number' && Number.isFinite(textOffset)) {
      const target = Math.max(0, Math.floor(textOffset));
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      let node: Node | null = walker.nextNode();
      let remaining = target;
      while (node) {
        const len = (node.textContent ?? '').length;
        if (remaining <= len) break;
        remaining -= len;
        node = walker.nextNode();
      }
      if (node) {
        range.setStart(node, Math.min(remaining, (node.textContent ?? '').length));
        range.collapse(true);
      } else {
        range.selectNodeContents(el);
        range.collapse(false);
      }
    } else {
      range.selectNodeContents(el);
      range.collapse(caret === 'start');
    }

    try {
      if (typeof selection.removeAllRanges === 'function') {
        selection.removeAllRanges();
      }
      if (typeof selection.addRange === 'function') {
        selection.addRange(range);
      }
    } catch {
      void 0;
    }
  }, [isEditableElement]);

  const requestProgrammaticFocus = (id: string, caret: 'start' | 'end' = 'end', textOffset: number | null = null) => {
    pendingFocusIdRef.current = id;
    pendingCaretRef.current = caret;
    pendingTextOffsetRef.current = textOffset;
    setFocusedBlockId(id);
    if (focusTimerRef.current !== null) {
      window.clearTimeout(focusTimerRef.current);
    }
    focusTimerRef.current = window.setTimeout(() => {
      focusTimerRef.current = null;
      if (pendingFocusIdRef.current !== id) return;
      const el = editorRef.current?.querySelector(`[data-block-id="${id}"]`) as HTMLElement | null;
      if (!el) return;
      pendingFocusIdRef.current = null;
      el.focus();
      const off = pendingTextOffsetRef.current;
      pendingTextOffsetRef.current = null;
      applyCaret(el, caret, off);
    }, 0);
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
    
    const off = pendingTextOffsetRef.current;
    pendingTextOffsetRef.current = null;
    applyCaret(el, pendingCaretRef.current, off);
  }, [applyCaret, focusedBlockId, blocks]);

  const emitChange = useCallback((newBlocks: Block[]) => {
    const markdown = serializeMarkdown(newBlocks);
    lastEmittedMarkdownRef.current = markdown;
    onChange(markdown);
  }, [onChange]);

  // Detect active formats on selection change
  useEffect(() => {
    const handleSelectionChange = () => {
      if (!editorRef.current?.contains(document.activeElement)) {
        setActiveFormats([]);
        return;
      }
      const formats: string[] = [];
      if (getSafeCommandState('bold')) formats.push('bold');
      if (getSafeCommandState('italic')) formats.push('italic');
      setActiveFormats(formats);
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    return () => document.removeEventListener('selectionchange', handleSelectionChange);
  }, []);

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
    return newId;
  };

  // Split block at cursor position (handled by BlockItem calling this)
  const splitBlock = (id: string, leftContent: string, rightContent: string, caretOffset?: number) => {
      const prev = blocksRef.current;
      const index = prev.findIndex(b => b.id === id);
      if (index === -1) return;

      const currentBlock = prev[index];
      const updatedCurrent = { ...currentBlock, content: leftContent };

      let newType = currentBlock.type;
      if (['h1', 'h2', 'h3', 'blockquote'].includes(newType)) {
          newType = 'p';
      }

      const isMultiLinePaste = typeof caretOffset === 'number' || rightContent.includes('\n');
      const parts = isMultiLinePaste ? rightContent.split('\n') : [rightContent];
      const insertedBlocks: Block[] = parts.map((part, partIndex) => {
        const blockType: BlockType = partIndex === 0 ? newType : 'p';
        const nextBlock: Block = { id: uuidv4(), type: blockType, content: part };
        if (blockType === 'checkbox') {
          nextBlock.checked = false;
        }
        return nextBlock;
      });

      const newBlocks = [...prev];
      newBlocks[index] = updatedCurrent;
      newBlocks.splice(index + 1, 0, ...insertedBlocks);

      blocksRef.current = newBlocks;
      setBlocks(newBlocks);
      emitChange(newBlocks);
      const focusTargetId = insertedBlocks[insertedBlocks.length - 1].id;
      if (typeof caretOffset === 'number') {
        requestProgrammaticFocus(focusTargetId, 'start', caretOffset);
      } else {
        requestProgrammaticFocus(focusTargetId, isMultiLinePaste ? 'end' : 'start');
      }
  };

  // Merge block with previous
  const mergeBlock = (id: string) => {
      const prev = blocksRef.current;
      const idx = prev.findIndex(b => b.id === id);
      if (idx <= 0) return;

      const currentBlock = prev[idx];
      const prevBlock = prev[idx - 1];
      const prevId = prevBlock.id;

      // Don't merge if previous is image or current is image
      if (prevBlock.type === 'image' || currentBlock.type === 'image') {
          if (!currentBlock.content) {
              const newBlocks = prev.filter(b => b.id !== id);
              blocksRef.current = newBlocks;
              setBlocks(newBlocks);
              emitChange(newBlocks);
              requestProgrammaticFocus(prevId, 'start');
              return;
          }
          // Focus previous DOM node without merging content
          if (mergeFocusTimerRef.current !== null) {
              window.clearTimeout(mergeFocusTimerRef.current);
          }
          mergeFocusTimerRef.current = window.setTimeout(() => {
              mergeFocusTimerRef.current = null;
              requestProgrammaticFocus(prevId, 'start');
          }, 0);
          return;
      }

      const prevEl = editorRef.current?.querySelector(`[data-block-id="${prevId}"]`) as HTMLElement | null;
      const prevTextLen = prevEl
        ? (prevEl.textContent?.length ?? 0)
        : getPlainTextLengthFromHtml(prevBlock.content);

      const newContent = sanitizeBlockInlineHtml(prevBlock.content + currentBlock.content);
      const updatedPrev = { ...prevBlock, content: newContent };
      const newBlocks = [...prev];
      newBlocks[idx - 1] = updatedPrev;
      newBlocks.splice(idx, 1);

      blocksRef.current = newBlocks;
      setBlocks(newBlocks);
      emitChange(newBlocks);
      requestProgrammaticFocus(prevId, 'start', prevTextLen);
  };

  const removeBlock = (id: string) => {
    const prev = blocksRef.current;
    const index = prev.findIndex(b => b.id === id);
    if (prev.length === 1) {
      const newId = uuidv4();
      const newBlocks: Block[] = [{ id: newId, type: 'p', content: '' }];
      blocksRef.current = newBlocks;
      setBlocks(newBlocks);
      emitChange(newBlocks);
      requestProgrammaticFocus(newId, 'start');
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

  const getCaretOffsetInElement = (el: HTMLElement): number | null => {
    try {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) return null;
      const range = selection.getRangeAt(0);
      if (!range?.endContainer || !el.contains(range.endContainer)) return null;
      const preRange = range.cloneRange();
      preRange.selectNodeContents(el);
      preRange.setEnd(range.endContainer, range.endOffset);
      return preRange.toString().length;
    } catch {
      return null;
    }
  };

  // Toolbar handlers
  const handleToggleType = (type: BlockType) => {
    const liveBlocks = blocksRef.current;
    let targetId = focusedBlockId;
    if (!targetId && liveBlocks.length > 0) {
      targetId = liveBlocks[0].id;
      setFocusedBlockId(targetId);
    }
    if (!targetId) return;

    const currentBlock = liveBlocks.find(b => b.id === targetId);
    if (!currentBlock || currentBlock.type === 'image') return;

    const targetEl = editorRef.current?.querySelector(`[data-block-id="${targetId}"]`) as HTMLElement | null;
    const caretOffset = targetEl ? getCaretOffsetInElement(targetEl) : null;

    if (currentBlock.type === type) {
      updateBlock(targetId, { type: 'p' });
    } else {
      updateBlock(targetId, type === 'checkbox' ? { type, checked: false } : { type });
    }

    if (caretOffset !== null) {
      requestProgrammaticFocus(targetId, 'start', caretOffset);
    } else {
      requestProgrammaticFocus(targetId, 'end');
    }
  };

  const handleToggleBold = () => {
    runSafeCommand('bold');
    // Content update happens via onInput in BlockItem
  };

  const toLifeManagerFileUrl = (filePath: string) => {
    return filePathToLifeManagerFileUrl(filePath);
  };

  const handleAddImage = async () => {
    if (isAddingImageRef.current) return;
    isAddingImageRef.current = true;
    try {
      let targetId = focusedBlockId;
      if (!targetId) {
        if (blocksRef.current.length > 0) {
          targetId = blocksRef.current[blocksRef.current.length - 1].id;
        } else {
          return;
        }
      }

      let urls: string[] = [];

      if (window.electronAPI?.selectMedia) {
        const res = await window.electronAPI.selectMedia({ kind: 'background', mode: 'files' });
        if (res.canceled || res.filePaths.length === 0) {
          return;
        }
        urls = res.filePaths.map(toLifeManagerFileUrl);
      } else {
        const url = prompt('请输入图片链接：');
        if (url) urls = [url];
      }

      if (urls.length === 0 || !targetId) return;

      const firstUrl = urls[0];
      const rest = urls.slice(1);

      const currentBlock = blocksRef.current.find(b => b.id === targetId);
      if (currentBlock && !currentBlock.content && currentBlock.type === 'p') {
        updateBlock(targetId, { type: 'image', src: firstUrl, alt: 'Image' });
      } else {
        targetId = addBlock(targetId, 'image', '', { src: firstUrl, alt: 'Image' });
      }

      for (const u of rest) {
        targetId = addBlock(targetId, 'image', '', { src: u, alt: 'Image' });
      }
    } finally {
      isAddingImageRef.current = false;
    }
  };

  // Get current type for toolbar
  const currentBlock = blocks.find(b => b.id === focusedBlockId);

  const getCaretRangeFromPoint = (x: number, y: number) => {
    const caretDoc = document as Document & {
      caretRangeFromPoint?: (x: number, y: number) => Range | null;
      caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    };
    if (typeof caretDoc.caretRangeFromPoint === 'function') {
      return caretDoc.caretRangeFromPoint(x, y);
    }
    if (typeof caretDoc.caretPositionFromPoint === 'function') {
      const pos = caretDoc.caretPositionFromPoint(x, y);
      if (!pos?.offsetNode) return null;
      const r = document.createRange();
      r.setStart(pos.offsetNode, pos.offset);
      r.collapse(true);
      return r;
    }
    return null;
  };

  const getBlockIdFromNode = (node: Node | null) => {
    const el = (node && (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement)) ?? null;
    const direct = el?.closest?.('[data-block-id]') as HTMLElement | null;
    if (direct) return direct.getAttribute('data-block-id') ?? null;
    const blockItem = el?.closest?.('.block-item') as HTMLElement | null;
    if (!blockItem) return null;
    const candidateEditable = blockItem.querySelector('[data-block-id]') as HTMLElement | null;
    return candidateEditable?.getAttribute('data-block-id') ?? null;
  };

  const getBlockIdFromPoint = (x: number, y: number) => {
    const el = document.elementFromPoint(x, y) as Element | null;
    const direct = el?.closest?.('[data-block-id]') as HTMLElement | null;
    if (direct) return direct.getAttribute('data-block-id') ?? null;
    const blockItem = el?.closest?.('.block-item') as HTMLElement | null;
    if (!blockItem) return null;
    const candidateEditable = blockItem.querySelector('[data-block-id]') as HTMLElement | null;
    return candidateEditable?.getAttribute('data-block-id') ?? null;
  };

  const rangeAtStartOfBlock = (blockId: string) => {
    const el = editorRef.current?.querySelector(`[data-block-id="${blockId}"]`) as HTMLElement | null;
    if (!el) return null;
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(true);
    return r;
  };

  const rangeAtEndOfBlock = (blockId: string) => {
    const el = editorRef.current?.querySelector(`[data-block-id="${blockId}"]`) as HTMLElement | null;
    if (!el) return null;
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    return r;
  };

  const caretRangeInBlockAtPoint = (blockId: string, x: number, y: number) => {
    const el = editorRef.current?.querySelector(`[data-block-id="${blockId}"]`) as HTMLElement | null;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const cx = Math.max(rect.left + 1, Math.min(rect.right - 1, x));
    const cy = Math.max(rect.top + 1, Math.min(rect.bottom - 1, y));
    const r = getCaretRangeFromPoint(cx, cy);
    const resolvedId = r ? getBlockIdFromNode(r.startContainer) : null;
    if (r && resolvedId === blockId) return r;
    return null;
  };

  const getHtmlBefore = (root: HTMLElement, container: Node, offset: number) => {
    const r = document.createRange();
    r.selectNodeContents(root);
    r.setEnd(container, offset);
    const frag = r.cloneContents();
    const tmp = document.createElement('div');
    tmp.appendChild(frag);
    return { html: tmp.innerHTML, textLen: (tmp.textContent ?? '').length };
  };

  const getHtmlAfter = (root: HTMLElement, container: Node, offset: number) => {
    const r = document.createRange();
    r.selectNodeContents(root);
    r.setStart(container, offset);
    const frag = r.cloneContents();
    const tmp = document.createElement('div');
    tmp.appendChild(frag);
    return tmp.innerHTML;
  };

  const normalizeBoundaryIntoEditable = (editable: HTMLElement, container: Node, offset: number, blockId: string): Range => {
    const fallbackEnd = () => {
      const endR = rangeAtEndOfBlock(blockId);
      if (endR) return endR;
      const r = document.createRange();
      r.selectNodeContents(editable);
      r.collapse(false);
      return r;
    };

    // Handle wrapper case specifically
    if (container.nodeType === Node.ELEMENT_NODE) {
      const el = container as HTMLElement;
      if (el.classList.contains('block-item') || el.classList.contains('block-editor-content')) {
        // Find if the editable is before or after this offset
        // If container is block-item, editable is likely a child
        // If container is block-editor-content, editable is a descendant of a child
        
        // Simple heuristic: compare position of editable vs point(container, offset)
        const pointRange = document.createRange();
        try {
          pointRange.setStart(container, offset);
          pointRange.collapse(true);
          const startR = rangeAtStartOfBlock(blockId);
          const endR = rangeAtEndOfBlock(blockId);
          
          if (startR && pointRange.compareBoundaryPoints(Range.START_TO_START, startR) <= 0) return startR;
          if (endR && pointRange.compareBoundaryPoints(Range.START_TO_START, endR) >= 0) return endR;
          
          // If inside (shouldn't happen for wrapper unless structure implies it), default to start
          return startR || pointRange;
        } catch {
           // Fallback
        }
      }
    }

    const point = document.createRange();
    try {
      point.setStart(container, offset);
      point.collapse(true);
    } catch {
      // If setting start fails (e.g. offset out of bounds), default to end to be safe? 
      // No, usually implies we are at the end of something or detached.
      // But for "delete selection", defaulting to END means "keep everything before".
      // Defaulting to START means "delete everything after".
      // Let's try to be smart: if container is editable, cap offset.
      if (editable.contains(container)) {
        return fallbackEnd();
      }
      return fallbackEnd();
    }

    if (editable.contains(container)) return point;

    const startR = rangeAtStartOfBlock(blockId);
    const endR = rangeAtEndOfBlock(blockId);
    if (!startR || !endR) return point;

    try {
      if (point.compareBoundaryPoints(Range.START_TO_START, startR) <= 0) return startR;
      if (point.compareBoundaryPoints(Range.START_TO_START, endR) >= 0) return endR;
    } catch {
      void 0;
    }

    return endR;
  };

  const handleContentKeyDownCapture = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (readOnly) return;
    if (e.key !== 'Backspace' && e.key !== 'Delete') return;

    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0) return;
    if (sel.isCollapsed) return;

    const range = sel.getRangeAt(0);
    const startId = getBlockIdFromNode(range.startContainer);
    const endId = getBlockIdFromNode(range.endContainer);
    if (!startId || !endId || startId === endId) return;

    const prevBlocks = blocksRef.current;
    const startIndex = prevBlocks.findIndex((b) => b.id === startId);
    const endIndex = prevBlocks.findIndex((b) => b.id === endId);
    if (startIndex === -1 || endIndex === -1) return;

    const from = Math.min(startIndex, endIndex);
    const to = Math.max(startIndex, endIndex);
    const startBlockId = prevBlocks[from].id;
    const endBlockId = prevBlocks[to].id;

    const startEl = editorRef.current?.querySelector(`[data-block-id="${startBlockId}"]`) as HTMLElement | null;
    const endEl = editorRef.current?.querySelector(`[data-block-id="${endBlockId}"]`) as HTMLElement | null;
    if (!startEl || !endEl) return;

    e.preventDefault();
    e.stopPropagation();

    const startEditable = isEditableElement(startEl);
    const endEditable = isEditableElement(endEl);

    if (!startEditable && !endEditable) {
      const newBlocks = [...prevBlocks];
      newBlocks.splice(from, to - from + 1);
      if (newBlocks.length === 0) {
        const replacementId = uuidv4();
        newBlocks.push({ id: replacementId, type: 'p', content: '' });
      }
      blocksRef.current = newBlocks;
      setBlocks(newBlocks);
      emitChange(newBlocks);
      requestProgrammaticFocus(newBlocks[Math.min(from, newBlocks.length - 1)].id, 'start');
      return;
    }

    if (!startEditable && endEditable) {
      const endBoundary = normalizeBoundaryIntoEditable(endEl, range.endContainer, range.endOffset, endBlockId);
      const rightHtml = sanitizeBlockInlineHtml(getHtmlAfter(endEl, endBoundary.startContainer, endBoundary.startOffset));
      endEl.innerHTML = rightHtml;
      const updatedEnd = { ...prevBlocks[to], content: rightHtml };
      const newBlocks = [...prevBlocks];
      newBlocks.splice(from, to - from + 1, updatedEnd);
      blocksRef.current = newBlocks;
      setBlocks(newBlocks);
      emitChange(newBlocks);
      requestProgrammaticFocus(updatedEnd.id, 'start', 0);
      return;
    }

    if (startEditable && !endEditable) {
      const startBoundary = normalizeBoundaryIntoEditable(startEl, range.startContainer, range.startOffset, startBlockId);
      const { html: rawLeftHtml, textLen: leftTextLen } = getHtmlBefore(startEl, startBoundary.startContainer, startBoundary.startOffset);
      const leftHtml = sanitizeBlockInlineHtml(rawLeftHtml);
      startEl.innerHTML = leftHtml;
      const updatedStart = { ...prevBlocks[from], content: leftHtml };
      const newBlocks = [...prevBlocks];
      newBlocks[from] = updatedStart;
      newBlocks.splice(from + 1, to - from);
      blocksRef.current = newBlocks;
      setBlocks(newBlocks);
      emitChange(newBlocks);
      requestProgrammaticFocus(startBlockId, 'start', leftTextLen);
      return;
    }

    const startBoundary = normalizeBoundaryIntoEditable(startEl, range.startContainer, range.startOffset, startBlockId);
    const endBoundary = normalizeBoundaryIntoEditable(endEl, range.endContainer, range.endOffset, endBlockId);

    const { html: rawLeftHtml, textLen: leftTextLen } = getHtmlBefore(startEl, startBoundary.startContainer, startBoundary.startOffset);
    const leftHtml = sanitizeBlockInlineHtml(rawLeftHtml);
    const rightHtml = sanitizeBlockInlineHtml(getHtmlAfter(endEl, endBoundary.startContainer, endBoundary.startOffset));
    const merged = sanitizeBlockInlineHtml(leftHtml + rightHtml);

    // Manually update DOM to bypass BlockItem's activeElement protection
    // This ensures the visual state reflects the merge immediately
    startEl.innerHTML = merged;

    const updatedStart = { ...prevBlocks[from], content: merged };
    const newBlocks = [...prevBlocks];
    newBlocks[from] = updatedStart;
    newBlocks.splice(from + 1, to - from);

    blocksRef.current = newBlocks;
    setBlocks(newBlocks);
    emitChange(newBlocks);
    requestProgrammaticFocus(startBlockId, 'start', leftTextLen);
  };

  const handleContentMouseDownCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (readOnly) return;
    if (e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('.block-editor-toolbar')) return;
    if (target.closest('input,button,select,textarea')) return;

    const editableHost = target.closest('[data-block-id]') as HTMLElement | null;
    const isInsideEditable = Boolean(editableHost && isEditableElement(editableHost));

    if (!isInsideEditable) {
      const blockItem = target.closest('.block-item') as HTMLElement | null;
      const candidateEditable = blockItem?.querySelector('[data-block-id]') as HTMLElement | null;
      const id = candidateEditable?.getAttribute('data-block-id') ?? null;

      if (id) {
        e.preventDefault();
        requestProgrammaticFocus(id, 'end');
        return;
      }

      const lastId = blocksRef.current[blocksRef.current.length - 1]?.id ?? null;
      if (lastId) {
        e.preventDefault();
        requestProgrammaticFocus(lastId, 'end');
      }
      return;
    }

    const anchorRange = getCaretRangeFromPoint(e.clientX, e.clientY);
    if (!anchorRange) return;
    const anchorBlockId = getBlockIdFromNode(anchorRange.startContainer);
    if (!anchorBlockId) return;

    dragCleanupRef.current?.();

    isDragSelectingRef.current = true;
    dragAnchorRangeRef.current = anchorRange;
    dragAnchorBlockIdRef.current = anchorBlockId;
    isCrossBlockSelectingRef.current = false;
    lastCrossBlockRangeRef.current = null;
    if (selectionRafIdRef.current !== null) {
      cancelAnimationFrame(selectionRafIdRef.current);
      selectionRafIdRef.current = null;
    }

    const ensureSelectionRaf = () => {
      if (selectionRafIdRef.current !== null) return;
      const tick = () => {
        if (!isDragSelectingRef.current || !isCrossBlockSelectingRef.current) {
          selectionRafIdRef.current = null;
          return;
        }
        const r = lastCrossBlockRangeRef.current;
        const sel = window.getSelection();
        if (r && sel) {
          try {
            if (typeof sel.removeAllRanges === 'function') sel.removeAllRanges();
            if (typeof sel.addRange === 'function') sel.addRange(r);
          } catch {
            void 0;
          }
        }
        selectionRafIdRef.current = requestAnimationFrame(tick);
      };
      selectionRafIdRef.current = requestAnimationFrame(tick);
    };

    const onMove = (ev: MouseEvent) => {
      if (!isDragSelectingRef.current) return;
      if ((ev.buttons & 1) === 0) {
        onUp(ev);
        return;
      }

      const anchorBlockIdNow = dragAnchorBlockIdRef.current;
      if (!anchorBlockIdNow) return;

      const focusBlockIdFromPoint = getBlockIdFromPoint(ev.clientX, ev.clientY);
      if (focusBlockIdFromPoint && focusBlockIdFromPoint !== anchorBlockIdNow) {
        isCrossBlockSelectingRef.current = true;
      }
      if (!isCrossBlockSelectingRef.current) return;
      ensureSelectionRaf();

      if (focusBlockIdFromPoint) {
        ev.preventDefault();
        ev.stopPropagation();
      }

      const anchorRangeNow = dragAnchorRangeRef.current;
      if (!anchorRangeNow) return;

      let focusRange: Range | null =
        getCaretRangeFromPoint(ev.clientX, ev.clientY)
        ?? (focusBlockIdFromPoint ? caretRangeInBlockAtPoint(focusBlockIdFromPoint, ev.clientX, ev.clientY) : null);

      const focusBlockIdResolved = focusRange ? getBlockIdFromNode(focusRange.startContainer) : null;
      if (focusBlockIdFromPoint && (!focusRange || focusBlockIdResolved !== focusBlockIdFromPoint)) {
        focusRange = caretRangeInBlockAtPoint(focusBlockIdFromPoint, ev.clientX, ev.clientY);
      }

      const focusBlockId = focusBlockIdFromPoint ?? focusBlockIdResolved;
      if (focusBlockIdFromPoint && !focusRange) {
        const anchorIndex = blocksRef.current.findIndex((b) => b.id === anchorBlockIdNow);
        const focusIndex = blocksRef.current.findIndex((b) => b.id === focusBlockIdFromPoint);
        const forwardByIndex = anchorIndex !== -1 && focusIndex !== -1 ? focusIndex >= anchorIndex : true;
        focusRange = forwardByIndex ? rangeAtEndOfBlock(focusBlockIdFromPoint) : rangeAtStartOfBlock(focusBlockIdFromPoint);
      }

      if (!focusRange) return;
      if (!focusBlockId) return;

      const sel = window.getSelection();
      if (!sel) return;

      const r = document.createRange();
      let forward = true;
      try {
        forward = anchorRangeNow.compareBoundaryPoints(Range.START_TO_START, focusRange) <= 0;
      } catch {
        const anchorIndex = blocksRef.current.findIndex((b) => b.id === anchorBlockIdNow);
        const focusIndex = blocksRef.current.findIndex((b) => b.id === focusBlockId);
        forward = anchorIndex !== -1 && focusIndex !== -1 ? focusIndex >= anchorIndex : true;
      }

      try {
        if (forward) {
          r.setStart(anchorRangeNow.startContainer, anchorRangeNow.startOffset);
          r.setEnd(focusRange.startContainer, focusRange.startOffset);
        } else {
          r.setStart(focusRange.startContainer, focusRange.startOffset);
          r.setEnd(anchorRangeNow.startContainer, anchorRangeNow.startOffset);
        }
      } catch {
        return;
      }

      try {
        if (typeof sel.removeAllRanges === 'function') sel.removeAllRanges();
        if (typeof sel.addRange === 'function') sel.addRange(r);
      } catch {
        void 0;
      }
      lastCrossBlockRangeRef.current = r.cloneRange();

      ev.preventDefault();
      ev.stopPropagation();
    };

    const cleanupDrag = () => {
      isDragSelectingRef.current = false;
      dragAnchorRangeRef.current = null;
      dragAnchorBlockIdRef.current = null;
      isCrossBlockSelectingRef.current = false;
      lastCrossBlockRangeRef.current = null;
      if (selectionRafIdRef.current !== null) {
        cancelAnimationFrame(selectionRafIdRef.current);
        selectionRafIdRef.current = null;
      }
      window.removeEventListener('mousemove', onMove, true);
      window.removeEventListener('mouseup', onUp, true);
      if (dragCleanupRef.current === cleanupDrag) {
        dragCleanupRef.current = null;
      }
    };

    const onUp = (ev?: MouseEvent) => {
      if (isCrossBlockSelectingRef.current && lastCrossBlockRangeRef.current) {
        const sel = window.getSelection();
        if (sel) {
          try {
            if (typeof sel.removeAllRanges === 'function') sel.removeAllRanges();
            if (typeof sel.addRange === 'function') sel.addRange(lastCrossBlockRangeRef.current);
          } catch {
            void 0;
          }
        }
        if (ev) {
          ev.preventDefault();
          ev.stopPropagation();
        }
      }
      cleanupDrag();
    };

    dragCleanupRef.current = cleanupDrag;
    window.addEventListener('mousemove', onMove, true);
    window.addEventListener('mouseup', onUp, true);
  };

  return (
    <div className="block-editor-container" style={{ cursor: readOnly ? 'default' : 'text' }}>
      {!readOnly && !hideToolbar && (
        <div style={{ position: 'sticky', top: 0, zIndex: 10, background: toolbarBackground, borderBottom: '1px solid var(--lm-ds-border-separator)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          {!isToolbarCollapsed ? (
            <div style={{ flex: 1, minWidth: 0 }}>
                <Toolbar 
                    onToggleType={handleToggleType} 
                    onToggleBold={handleToggleBold} 
                    onAddImage={handleAddImage} 
                    currentType={currentBlock?.type || null}
                    activeFormats={activeFormats}
                />
            </div>
          ) : (
            <div style={{ flex: 1 }} /> // Spacer when collapsed
          )}
          
          {collapsibleToolbar && (
            <div style={{ padding: '0 8px', borderLeft: isToolbarCollapsed ? 'none' : '1px solid var(--lm-ds-border-separator)' }}>
              <Tooltip
                title={isToolbarCollapsed ? "展开工具栏" : "折叠工具栏"}
                classNames={toolbarTooltipClassNames}
              >
                <span>
                  <DSGhostButton
                    size="sm"
                    iconOnly
                    icon={isToolbarCollapsed ? 'chevron-down' : 'chevron-up'}
                    aria-label={isToolbarCollapsed ? '展开工具栏' : '折叠工具栏'}
                    onClick={() => setIsToolbarCollapsed(!isToolbarCollapsed)}
                  />
                </span>
              </Tooltip>
            </div>
          )}
        </div>
      )}
      <div
        className="block-editor-content"
        ref={editorRef}
        onMouseDownCapture={handleContentMouseDownCapture}
        onKeyDownCapture={handleContentKeyDownCapture}
        onDrop={(e) => {
          if (!readOnly) e.preventDefault();
        }}
        data-placeholder={placeholder}
      >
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

          // Determine placeholder. Use parent placeholder only if it's the only block and empty.
          let itemPlaceholder;
          const isEmptyBlock = !block.content || block.content === '<br>' || block.content === '<br/>' || block.content.trim() === '';
          if (blocks.length === 1 && isEmptyBlock && placeholder) {
            itemPlaceholder = placeholder;
          }

          return (
            <BlockItem
              key={block.id}
              block={block}
              index={index}
              isFocused={focusedBlockId === block.id}
              readOnly={readOnly}
              updateBlock={updateBlock}
              addBlock={addBlock}
              splitBlock={splitBlock}
              mergeBlock={mergeBlock}
              removeBlock={removeBlock}
              focusBlock={focusBlock}
              focusPrevious={focusPrevious}
              focusNext={focusNext}
              placeholder={itemPlaceholder}
            />
          );
        })}
      </div>
    </div>
  );
};

export default BlockEditor;

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { parseMarkdown, serializeMarkdown } from '../../utils/markdownUtils';
import type { Block, BlockType } from '../../utils/markdownUtils';
import { getPlainTextLengthFromHtml, sanitizeBlockInlineHtml } from '../../utils/htmlSanitize';
import { filePathToLifeManagerFileUrl, isSafeImageSrc } from '../../utils/urlUtils';
import { isImeComposingEvent } from '../../utils/interactionGuards';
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
  autoHeight?: boolean;
  focusToEndOnContainerClick?: boolean;
}

const toolbarTooltipClassNames = { root: paperFloatingPanelClassNames.tooltip };
const MAX_HISTORY_ENTRIES = 100;
const TYPING_COALESCE_MS = 400;
const STALE_ECHO_WINDOW_MS = 1000;
const MAX_RECENT_EMITTED = 50;

const cloneBlocks = (items: Block[]): Block[] => items.map((block) => ({
  ...block,
  ...(block.tableRows ? { tableRows: block.tableRows.map((row) => [...row]) } : {}),
  ...(block.tableAlignments ? { tableAlignments: [...block.tableAlignments] } : {}),
}));

export const resolveBlockIdAtDomBoundary = (
  container: Node,
  offset: number,
  edge: 'start' | 'end',
  getBlockId: (node: Node | null) => string | null,
): string | null => {
  const directId = getBlockId(container);
  if (directId) return directId;
  if (container.nodeType !== Node.ELEMENT_NODE) return null;
  const el = container as HTMLElement;
  const childCount = el.childNodes.length;
  if (childCount === 0) return null;
  if ((edge === 'end' && offset <= 0) || (edge === 'start' && offset >= childCount)) {
    return null;
  }
  const extractBlockId = (node: Node | null): string | null => {
    if (!node) return null;
    const id = getBlockId(node);
    if (id) return id;
    if (node.nodeType === Node.ELEMENT_NODE) {
      const allNested = (node as HTMLElement).querySelectorAll?.('[data-block-id]');
      if (allNested && allNested.length > 0) {
        const picked = edge === 'start' ? allNested[0] : allNested[allNested.length - 1];
        return picked?.getAttribute('data-block-id') ?? null;
      }
    }
    return null;
  };
  const startIdx = edge === 'start'
    ? Math.max(0, offset)
    : Math.min(offset - 1, childCount - 1);
  const step = edge === 'start' ? 1 : -1;
  for (let idx = startIdx; idx >= 0 && idx < childCount; idx += step) {
    const found = extractBlockId(el.childNodes[idx] ?? null);
    if (found) return found;
  }
  return null;
};

const isAtomicBlockType = (type: BlockType): boolean => (
  type === 'image' || type === 'hr' || type === 'code' || type === 'table'
);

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
  placeholder,
  autoHeight = false,
  focusToEndOnContainerClick = true,
}) => {
  const [blocks, setBlocks] = useState<Block[]>([]);
  const [isToolbarCollapsed, setIsToolbarCollapsed] = useState(false);
  const [focusedBlockId, setFocusedBlockId] = useState<string | null>(null);
  const [activeFormats, setActiveFormats] = useState<string[]>([]);
  const [forceSyncVersion, setForceSyncVersion] = useState(0);

  // Bounded queue of recently emitted markdown values to ignore stale parent echoes during fast typing (MD-21)
  const recentEmittedRef = useRef<Array<{ markdown: string; ts: number }>>([]);
  const blocksRef = useRef<Block[]>([]);
  const historyRef = useRef<{ stack: Block[][]; index: number; lastTypingTs: number }>({
    stack: [],
    index: -1,
    lastTypingTs: 0,
  });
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
  const mountedRef = useRef(true);
  const externalValueVersionRef = useRef(0);

  const pushHistory = useCallback((nextBlocks: Block[], options?: { coalesceTyping?: boolean }) => {
    const now = Date.now();
    const h = historyRef.current;
    const snapshot = cloneBlocks(nextBlocks);

    if (options?.coalesceTyping && h.index >= 0 && now - h.lastTypingTs < TYPING_COALESCE_MS) {
      h.stack[h.index] = snapshot;
      h.lastTypingTs = now;
      return;
    }

    if (h.index < h.stack.length - 1) {
      h.stack = h.stack.slice(0, h.index + 1);
    }
    h.stack.push(snapshot);
    if (h.stack.length > MAX_HISTORY_ENTRIES) {
      const overflow = h.stack.length - MAX_HISTORY_ENTRIES;
      h.stack.splice(0, overflow);
    }
    h.index = h.stack.length - 1;
    h.lastTypingTs = options?.coalesceTyping ? now : 0;
  }, []);

  // Initialize / reconcile blocks from external value
  useEffect(() => {
    const now = Date.now();
    const recent = recentEmittedRef.current;
    if (recent.length > 0) {
      // Exact match against the latest emit
      const latestIdx = recent.length - 1;
      if (recent[latestIdx]?.markdown === value) {
        recentEmittedRef.current = [];
        return;
      }
      // Stale parent echo from an earlier rapid keystroke within the race window
      for (let i = latestIdx - 1; i >= 0; i -= 1) {
        if (recent[i]!.markdown === value && now - recent[i]!.ts <= STALE_ECHO_WINDOW_MS) {
          recentEmittedRef.current = recent.slice(i + 1);
          return;
        }
      }
    }
    recentEmittedRef.current = [];

    const currentSerialized = serializeMarkdown(blocksRef.current);
    if (currentSerialized === value && blocksRef.current.length > 0) return;

    const parsed = parseMarkdown(value);
    externalValueVersionRef.current += 1;
    blocksRef.current = parsed;
    setBlocks(parsed);
    setForceSyncVersion((v) => v + 1);
    historyRef.current = {
      stack: [cloneBlocks(parsed)],
      index: 0,
      lastTypingTs: 0,
    };

    // Reset stale focusedBlockId when external value rebuilds block UUIDs (MD-21 / TPL-08)
    setFocusedBlockId((prevId) => (
      prevId && parsed.some((b) => b.id === prevId) ? prevId : null
    ));
    if (pendingFocusIdRef.current && !parsed.some((b) => b.id === pendingFocusIdRef.current)) {
      pendingFocusIdRef.current = null;
    }
  }, [value, pushHistory]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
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

  const requestProgrammaticFocus = useCallback((id: string, caret: 'start' | 'end' = 'end', textOffset: number | null = null) => {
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
  }, [applyCaret]);

  useEffect(() => {
    const pendingId = pendingFocusIdRef.current;
    if (!pendingId || pendingId !== focusedBlockId) return;

    const el = editorRef.current?.querySelector(`[data-block-id="${pendingId}"]`) as HTMLElement | null;
    if (!el) return;

    pendingFocusIdRef.current = null;
    el.focus();

    const off = pendingTextOffsetRef.current;
    pendingTextOffsetRef.current = null;
    applyCaret(el, pendingCaretRef.current, off);
  }, [applyCaret, focusedBlockId, blocks]);

  const emitChange = useCallback((newBlocks: Block[]) => {
    const markdown = serializeMarkdown(newBlocks);
    const now = Date.now();
    const recent = recentEmittedRef.current;
    recent.push({ markdown, ts: now });
    if (recent.length > MAX_RECENT_EMITTED) {
      recent.splice(0, recent.length - MAX_RECENT_EMITTED);
    }
    onChange(markdown);
  }, [onChange]);

  const commitBlocks = useCallback((
    newBlocks: Block[],
    options?: { coalesceTyping?: boolean; skipHistory?: boolean; forceSync?: boolean },
  ) => {
    blocksRef.current = newBlocks;
    setBlocks(newBlocks);
    if (!options?.skipHistory) {
      pushHistory(newBlocks, { coalesceTyping: options?.coalesceTyping });
    }
    if (options?.forceSync) {
      setForceSyncVersion((v) => v + 1);
    }
    emitChange(newBlocks);
  }, [emitChange, pushHistory]);

  const refreshActiveFormats = useCallback(() => {
    if (!editorRef.current?.contains(document.activeElement)) {
      setActiveFormats([]);
      return;
    }
    const formats: string[] = [];
    if (getSafeCommandState('bold')) {
      formats.push('bold');
    } else {
      try {
        const active = document.activeElement;
        const sel = window.getSelection();
        const range = sel && sel.rangeCount > 0 ? sel.getRangeAt(0) : null;
        const startNode = range?.startContainer ?? null;
        const anchorEl = startNode
          ? (startNode.nodeType === Node.ELEMENT_NODE
            ? (startNode as Element)
            : startNode.parentElement)
          : null;
        if (anchorEl && active?.contains(anchorEl) && anchorEl.closest('strong, b')) {
          formats.push('bold');
        }
      } catch {
        void 0;
      }
    }
    if (getSafeCommandState('italic')) {
      formats.push('italic');
    }
    setActiveFormats(formats);
  }, []);

  // Detect active formats on selection change
  useEffect(() => {
    document.addEventListener('selectionchange', refreshActiveFormats);
    return () => document.removeEventListener('selectionchange', refreshActiveFormats);
  }, [refreshActiveFormats]);

  const handleUndo = useCallback(() => {
    if (readOnly) return;
    const h = historyRef.current;
    if (h.index <= 0) return;
    h.index -= 1;
    h.lastTypingTs = 0;
    const restored = cloneBlocks(h.stack[h.index]!);
    commitBlocks(restored, { skipHistory: true, forceSync: true });
    const nextFocus = focusedBlockId && restored.some((b) => b.id === focusedBlockId)
      ? focusedBlockId
      : restored[0]?.id ?? null;
    if (nextFocus) {
      requestProgrammaticFocus(nextFocus, 'end');
    } else {
      setFocusedBlockId(null);
    }
  }, [readOnly, commitBlocks, focusedBlockId, requestProgrammaticFocus]);

  const handleRedo = useCallback(() => {
    if (readOnly) return;
    const h = historyRef.current;
    if (h.index >= h.stack.length - 1) return;
    h.index += 1;
    h.lastTypingTs = 0;
    const restored = cloneBlocks(h.stack[h.index]!);
    commitBlocks(restored, { skipHistory: true, forceSync: true });
    const nextFocus = focusedBlockId && restored.some((b) => b.id === focusedBlockId)
      ? focusedBlockId
      : restored[0]?.id ?? null;
    if (nextFocus) {
      requestProgrammaticFocus(nextFocus, 'end');
    } else {
      setFocusedBlockId(null);
    }
  }, [readOnly, commitBlocks, focusedBlockId, requestProgrammaticFocus]);

  const updateBlock = (id: string, updates: Partial<Block>) => {
    const prev = blocksRef.current;
    const existing = prev.find((b) => b.id === id);
    const isStructuralChange = updates.type !== undefined
      || updates.checked !== undefined
      || updates.indent !== undefined
      || updates.codeLanguage !== undefined
      || updates.tableRows !== undefined;
    const newBlocks = prev.map((b) => (b.id === id ? { ...b, ...updates } : b));
    commitBlocks(newBlocks, { coalesceTyping: !isStructuralChange });
    if (
      existing
      && updates.type !== undefined
      && updates.type !== existing.type
      && (isAtomicBlockType(existing.type) || isAtomicBlockType(updates.type))
    ) {
      requestProgrammaticFocus(id, 'start');
    }
  };

  const addBlock = (afterId: string, type: BlockType = 'p', content: string = '', extraProps: Partial<Block> = {}) => {
    const newId = uuidv4();
    const prev = blocksRef.current;
    const index = prev.findIndex((b) => b.id === afterId);
    const insertAt = index >= 0 ? index + 1 : prev.length;
    const newBlock: Block = { id: newId, type, content, ...extraProps };
    const newBlocks = [...prev];
    newBlocks.splice(insertAt, 0, newBlock);
    commitBlocks(newBlocks);
    requestProgrammaticFocus(newId, 'start');
    return newId;
  };

  const splitBlock = (id: string, leftContent: string, rightContent: string, caretOffset?: number) => {
    const prev = blocksRef.current;
    const index = prev.findIndex((b) => b.id === id);
    if (index === -1) return;

    const currentBlock = prev[index]!;
    const updatedCurrent = { ...currentBlock, content: leftContent };

    let newType = currentBlock.type;
    if (['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote'].includes(newType)) {
      newType = 'p';
    }

    const isMultiLinePaste = typeof caretOffset === 'number' || rightContent.includes('\n');
    const parts = isMultiLinePaste ? rightContent.split('\n') : [rightContent];
    const insertedBlocks: Block[] = parts.map((part, partIndex) => {
      const blockType: BlockType = partIndex === 0 ? newType : 'p';
      const nextBlock: Block = {
        id: uuidv4(),
        type: blockType,
        content: part,
        ...(blockType === 'ul' || blockType === 'ol' || blockType === 'checkbox'
          ? {
              ...(currentBlock.indent ? { indent: currentBlock.indent } : {}),
              ...(currentBlock.listMarker ? { listMarker: currentBlock.listMarker } : {}),
            }
          : {}),
      };
      if (blockType === 'checkbox') {
        nextBlock.checked = false;
      }
      return nextBlock;
    });

    const newBlocks = [...prev];
    newBlocks[index] = updatedCurrent;
    newBlocks.splice(index + 1, 0, ...insertedBlocks);

    commitBlocks(newBlocks);
    const focusTargetId = insertedBlocks[insertedBlocks.length - 1]!.id;
    if (typeof caretOffset === 'number') {
      requestProgrammaticFocus(focusTargetId, 'start', caretOffset);
    } else {
      requestProgrammaticFocus(focusTargetId, isMultiLinePaste ? 'end' : 'start');
    }
  };

  // Insert parsed Markdown blocks on multi-line paste (MD-18 / TPL-07)
  const insertMarkdownBlocks = (
    id: string,
    leftContent: string,
    rightContent: string,
    markdownText: string,
  ) => {
    const prev = blocksRef.current;
    const index = prev.findIndex((b) => b.id === id);
    if (index === -1) return;

    const currentBlock = prev[index]!;
    const parsed = parseMarkdown(markdownText, { inlineMode: 'html' });
    if (parsed.length === 0) return;

    const hasLeft = Boolean(leftContent && leftContent !== '<br>' && leftContent !== '<br/>');
    const hasRight = Boolean(rightContent && rightContent !== '<br>' && rightContent !== '<br/>');
    const replacement: Block[] = [];

    const firstParsed = parsed[0]!;
    const firstCanMerge = !isAtomicBlockType(firstParsed.type) && firstParsed.type === 'p';

    if (hasLeft && !firstCanMerge) {
      replacement.push({ ...currentBlock, content: leftContent });
      replacement.push(...parsed);
    } else if (!hasLeft) {
      // Replace current block cleanly with parsed structure
      replacement.push({ ...firstParsed, id: currentBlock.id });
      replacement.push(...parsed.slice(1));
    } else {
      // Merge leftContent + first paragraph
      const mergedFirstContent = sanitizeBlockInlineHtml(leftContent + firstParsed.content);
      replacement.push({ ...currentBlock, content: mergedFirstContent });
      replacement.push(...parsed.slice(1));
    }

    const lastReplacement = replacement[replacement.length - 1]!;
    let focusTargetId = lastReplacement.id;
    let focusOffset: number | null = !isAtomicBlockType(lastReplacement.type)
      ? getPlainTextLengthFromHtml(lastReplacement.content)
      : null;

    if (hasRight) {
      if (!isAtomicBlockType(lastReplacement.type)) {
        focusOffset = getPlainTextLengthFromHtml(lastReplacement.content);
        replacement[replacement.length - 1] = {
          ...lastReplacement,
          content: sanitizeBlockInlineHtml(lastReplacement.content + rightContent),
        };
      } else {
        const trailing: Block = { id: uuidv4(), type: 'p', content: rightContent };
        replacement.push(trailing);
        focusTargetId = trailing.id;
        focusOffset = 0;
      }
    }

    const newBlocks = [...prev];
    newBlocks.splice(index, 1, ...replacement);
    commitBlocks(newBlocks, { forceSync: true });
    requestProgrammaticFocus(focusTargetId, focusOffset !== null ? 'start' : 'end', focusOffset);
  };

  const mergeBlock = (id: string) => {
    const prev = blocksRef.current;
    const idx = prev.findIndex((b) => b.id === id);
    if (idx <= 0) return;

    const currentBlock = prev[idx]!;
    const prevBlock = prev[idx - 1]!;
    const prevId = prevBlock.id;

    if (isAtomicBlockType(prevBlock.type) || isAtomicBlockType(currentBlock.type)) {
      if (!currentBlock.content) {
        const newBlocks = prev.filter((b) => b.id !== id);
        commitBlocks(newBlocks);
        requestProgrammaticFocus(prevId, 'start');
        return;
      }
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

    commitBlocks(newBlocks, { forceSync: true });
    requestProgrammaticFocus(prevId, 'start', prevTextLen);
  };

  const mergeWithNextBlock = (id: string) => {
    const prev = blocksRef.current;
    const idx = prev.findIndex((b) => b.id === id);
    if (idx < 0 || idx >= prev.length - 1) return;

    const nextBlock = prev[idx + 1]!;
    if (isAtomicBlockType(nextBlock.type)) {
      requestProgrammaticFocus(nextBlock.id, 'start');
      return;
    }
    mergeBlock(nextBlock.id);
  };

  const removeBlock = (id: string) => {
    const prev = blocksRef.current;
    const index = prev.findIndex((b) => b.id === id);
    if (index === -1) return;
    if (prev.length === 1) {
      const newId = uuidv4();
      const newBlocks: Block[] = [{ id: newId, type: 'p', content: '' }];
      commitBlocks(newBlocks);
      requestProgrammaticFocus(newId, 'start');
      return;
    }

    const newBlocks = prev.filter((b) => b.id !== id);
    const nextFocusId = index > 0 ? prev[index - 1]!.id : newBlocks[0]?.id ?? null;

    commitBlocks(newBlocks);
    if (nextFocusId) requestProgrammaticFocus(nextFocusId, 'end');
  };

  const focusBlock = (id: string) => {
    setFocusedBlockId(id);
  };

  const focusPrevious = (id: string) => {
    const prev = blocksRef.current;
    const index = prev.findIndex((b) => b.id === id);
    if (index > 0) {
      requestProgrammaticFocus(prev[index - 1]!.id, 'end');
    }
  };

  // Fix MD-21: ArrowDown jumps to start of next block instead of end
  const focusNext = (id: string) => {
    const prev = blocksRef.current;
    const index = prev.findIndex((b) => b.id === id);
    if (index >= 0 && index < prev.length - 1) {
      requestProgrammaticFocus(prev[index + 1]!.id, 'start');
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
    let targetId = focusedBlockId && liveBlocks.some((b) => b.id === focusedBlockId)
      ? focusedBlockId
      : null;
    if (!targetId && liveBlocks.length > 0) {
      targetId = liveBlocks[0]!.id;
      setFocusedBlockId(targetId);
    }
    if (!targetId) return;

    const currentBlock = liveBlocks.find((b) => b.id === targetId);
    if (!currentBlock || isAtomicBlockType(currentBlock.type)) return;

    const targetEl = editorRef.current?.querySelector(`[data-block-id="${targetId}"]`) as HTMLElement | null;
    const caretOffset = targetEl ? getCaretOffsetInElement(targetEl) : null;

    if (currentBlock.type === type) {
      updateBlock(targetId, {
        type: 'p',
        checked: undefined,
        indent: undefined,
        listMarker: undefined,
        orderedNumber: undefined,
      });
    } else {
      updateBlock(
        targetId,
        type === 'checkbox' ? { type, checked: false } : { type },
      );
    }

    if (caretOffset !== null) {
      requestProgrammaticFocus(targetId, 'start', caretOffset);
    } else {
      requestProgrammaticFocus(targetId, 'end');
    }
  };

  const syncDomEditsFromActiveSelection = useCallback(() => {
    const root = editorRef.current;
    if (!root) return;
    const touchedIds = new Set<string>();

    const active = document.activeElement as HTMLElement | null;
    const activeHost = active?.closest?.('[data-block-id]') as HTMLElement | null;
    if (activeHost && root.contains(activeHost) && isEditableElement(activeHost)) {
      const id = activeHost.getAttribute('data-block-id');
      if (id) touchedIds.add(id);
    }

    try {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const range = sel.getRangeAt(0);
        const startId = range?.startContainer ? getBlockIdFromNode(range.startContainer) : null;
        const endId = range?.endContainer ? getBlockIdFromNode(range.endContainer) : null;
        const prev = blocksRef.current;
        const sIdx = startId ? prev.findIndex((b) => b.id === startId) : -1;
        const eIdx = endId ? prev.findIndex((b) => b.id === endId) : -1;
        if (sIdx >= 0 && eIdx >= 0) {
          for (let i = Math.min(sIdx, eIdx); i <= Math.max(sIdx, eIdx); i += 1) {
            touchedIds.add(prev[i]!.id);
          }
        }
      }
    } catch {
      void 0;
    }

    if (touchedIds.size === 0) return;

    let changed = false;
    const nextBlocks = blocksRef.current.map((b) => {
      if (!touchedIds.has(b.id) || isAtomicBlockType(b.type)) return b;
      const el = root.querySelector(`[data-block-id="${b.id}"]`) as HTMLElement | null;
      if (!el || !isEditableElement(el)) return b;
      const nextHtml = sanitizeBlockInlineHtml(el.innerHTML);
      if (nextHtml === b.content) return b;
      changed = true;
      return { ...b, content: nextHtml };
    });

    if (changed) {
      commitBlocks(nextBlocks);
    }
  }, [commitBlocks, isEditableElement]);

  // Fix MD-21 / TPL-08: Bold toggle explicitly syncs DOM HTML back to block state & activeFormats
  const handleToggleBold = () => {
    runSafeCommand('bold');
    syncDomEditsFromActiveSelection();
    refreshActiveFormats();
  };

  const toLifeManagerFileUrl = (filePath: string) => filePathToLifeManagerFileUrl(filePath);

  const handleAddImage = async () => {
    if (isAddingImageRef.current || readOnly) return;
    isAddingImageRef.current = true;
    const capturedSessionVersion = externalValueVersionRef.current;
    try {
      const liveBlocks = blocksRef.current;
      let targetId = focusedBlockId && liveBlocks.some((b) => b.id === focusedBlockId)
        ? focusedBlockId
        : null;
      if (!targetId) {
        if (liveBlocks.length > 0) {
          targetId = liveBlocks[liveBlocks.length - 1]!.id;
        } else {
          return;
        }
      }

      let rawUrls: string[] = [];

      if (window.electronAPI?.selectMedia) {
        const res = await window.electronAPI.selectMedia({ kind: 'background', mode: 'files' });
        if (!mountedRef.current || externalValueVersionRef.current !== capturedSessionVersion) {
          return;
        }
        if (res.canceled || res.filePaths.length === 0) {
          return;
        }
        rawUrls = res.filePaths.map(toLifeManagerFileUrl);
      } else {
        const url = prompt('请输入图片链接：');
        if (!mountedRef.current || externalValueVersionRef.current !== capturedSessionVersion) {
          return;
        }
        if (url && url.trim()) {
          rawUrls = [url.trim()];
        }
      }

      const urls = rawUrls.filter((candidate) => isSafeImageSrc(candidate));
      if (urls.length === 0 || !targetId) return;

      const latestBlocks = blocksRef.current;
      const targetIndex = latestBlocks.findIndex((b) => b.id === targetId);
      if (targetIndex < 0) return;

      const currentBlock = latestBlocks[targetIndex]!;
      const nextBlocks = [...latestBlocks];
      let lastInsertedId = targetId;

      // Omit hardcoded English alt="Image" (MD-20) and commit multi-image insert atomically as one history entry.
      if (!currentBlock.content && currentBlock.type === 'p') {
        nextBlocks[targetIndex] = {
          ...currentBlock,
          type: 'image',
          src: urls[0]!,
          alt: '',
        };
        const tailBlocks: Block[] = urls.slice(1).map((u) => ({
          id: uuidv4(),
          type: 'image',
          content: '',
          src: u,
          alt: '',
        }));
        if (tailBlocks.length > 0) {
          nextBlocks.splice(targetIndex + 1, 0, ...tailBlocks);
          lastInsertedId = tailBlocks[tailBlocks.length - 1]!.id;
        }
      } else {
        const insertedBlocks: Block[] = urls.map((u) => ({
          id: uuidv4(),
          type: 'image',
          content: '',
          src: u,
          alt: '',
        }));
        nextBlocks.splice(targetIndex + 1, 0, ...insertedBlocks);
        lastInsertedId = insertedBlocks[insertedBlocks.length - 1]!.id;
      }

      commitBlocks(nextBlocks, { forceSync: true });
      requestProgrammaticFocus(lastInsertedId, 'end');
    } catch (error) {
      console.error('Failed to add image in BlockEditor:', error);
    } finally {
      isAddingImageRef.current = false;
    }
  };

  const currentBlock = blocks.find((b) => b.id === focusedBlockId);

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

  const getBlockIdFromNode = (node: Node | null): string | null => {
    const el = (node && (node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement)) ?? null;
    const direct = el?.closest?.('[data-block-id]') as HTMLElement | null;
    if (direct) return direct.getAttribute('data-block-id') ?? null;
    const blockItem = el?.closest?.('.block-item') as HTMLElement | null;
    if (!blockItem) return null;
    if (blockItem.hasAttribute('data-block-id')) return blockItem.getAttribute('data-block-id');
    const candidateEditable = blockItem.querySelector('[data-block-id]') as HTMLElement | null;
    return candidateEditable?.getAttribute('data-block-id') ?? null;
  };

  const getBlockIdFromPoint = (x: number, y: number): string | null => {
    const el = document.elementFromPoint(x, y) as Element | null;
    const direct = el?.closest?.('[data-block-id]') as HTMLElement | null;
    if (direct) return direct.getAttribute('data-block-id') ?? null;
    const blockItem = el?.closest?.('.block-item') as HTMLElement | null;
    if (!blockItem) return null;
    if (blockItem.hasAttribute('data-block-id')) return blockItem.getAttribute('data-block-id');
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

    if (container.nodeType === Node.ELEMENT_NODE) {
      const el = container as HTMLElement;
      if (el.classList.contains('block-item') || el.classList.contains('block-editor-content')) {
        const pointRange = document.createRange();
        try {
          pointRange.setStart(container, offset);
          pointRange.collapse(true);
          const startR = rangeAtStartOfBlock(blockId);
          const endR = rangeAtEndOfBlock(blockId);
          if (startR && pointRange.compareBoundaryPoints(Range.START_TO_START, startR) <= 0) return startR;
          if (endR && pointRange.compareBoundaryPoints(Range.START_TO_START, endR) >= 0) return endR;
          return startR || pointRange;
        } catch {
          void 0;
        }
      }
    }

    const point = document.createRange();
    try {
      point.setStart(container, offset);
      point.collapse(true);
    } catch {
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

  const resolveBlockIdAtBoundary = (
    container: Node,
    offset: number,
    edge: 'start' | 'end',
  ): string | null => resolveBlockIdAtDomBoundary(container, offset, edge, getBlockIdFromNode);

  const getCrossBlockSelectionInfo = () => {
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    const startId = resolveBlockIdAtBoundary(range.startContainer, range.startOffset, 'start');
    const endId = resolveBlockIdAtBoundary(range.endContainer, range.endOffset, 'end');
    if (!startId || !endId || startId === endId) return null;
    const prevBlocks = blocksRef.current;
    const startIndex = prevBlocks.findIndex((b) => b.id === startId);
    const endIndex = prevBlocks.findIndex((b) => b.id === endId);
    if (startIndex === -1 || endIndex === -1) return null;
    const from = Math.min(startIndex, endIndex);
    const to = Math.max(startIndex, endIndex);
    return { sel, range, prevBlocks, from, to };
  };

  const applyCrossBlockDelete = (
    info: NonNullable<ReturnType<typeof getCrossBlockSelectionInfo>>,
    mode: 'delete' | 'split' | 'paste',
    pasteText?: string,
  ) => {
    const { range, prevBlocks, from, to } = info;
    const startBlockId = prevBlocks[from]!.id;
    const endBlockId = prevBlocks[to]!.id;
    const startEl = editorRef.current?.querySelector(`[data-block-id="${startBlockId}"]`) as HTMLElement | null;
    const endEl = editorRef.current?.querySelector(`[data-block-id="${endBlockId}"]`) as HTMLElement | null;
    if (!startEl || !endEl) return;

    const startEditable = isEditableElement(startEl) && !isAtomicBlockType(prevBlocks[from]!.type);
    const endEditable = isEditableElement(endEl) && !isAtomicBlockType(prevBlocks[to]!.type);

    const leftPart = startEditable
      ? (() => {
          const b = normalizeBoundaryIntoEditable(startEl, range.startContainer, range.startOffset, startBlockId);
          const { html, textLen } = getHtmlBefore(startEl, b.startContainer, b.startOffset);
          return { html: sanitizeBlockInlineHtml(html), textLen };
        })()
      : { html: '', textLen: 0 };

    const rightHtml = endEditable
      ? (() => {
          const b = normalizeBoundaryIntoEditable(endEl, range.endContainer, range.endOffset, endBlockId);
          return sanitizeBlockInlineHtml(getHtmlAfter(endEl, b.startContainer, b.startOffset));
        })()
      : '';

    if (mode === 'paste' && typeof pasteText === 'string') {
      const normalized = pasteText.replace(/\r\n?/g, '\n');
      const parsed = parseMarkdown(normalized, { inlineMode: 'html' });
      const replacement: Block[] = [];
      const firstP = parsed[0];

      if (startEditable && firstP && firstP.type === 'p') {
        replacement.push({ ...prevBlocks[from]!, content: sanitizeBlockInlineHtml(leftPart.html + firstP.content) });
        replacement.push(...parsed.slice(1));
      } else if (startEditable && leftPart.html) {
        replacement.push({ ...prevBlocks[from]!, content: leftPart.html });
        replacement.push(...parsed);
      } else {
        replacement.push(...parsed);
      }

      if (replacement.length === 0) {
        replacement.push({ id: uuidv4(), type: 'p', content: '' });
      }

      let focusTargetId = replacement[replacement.length - 1]!.id;
      let focusOffset: number | null = null;
      if (rightHtml) {
        const last = replacement[replacement.length - 1]!;
        if (!isAtomicBlockType(last.type)) {
          focusOffset = getPlainTextLengthFromHtml(last.content);
          replacement[replacement.length - 1] = {
            ...last,
            content: sanitizeBlockInlineHtml(last.content + rightHtml),
          };
        } else {
          const trailing: Block = { id: uuidv4(), type: 'p', content: rightHtml };
          replacement.push(trailing);
          focusTargetId = trailing.id;
          focusOffset = 0;
        }
      }

      const newBlocks = [...prevBlocks];
      newBlocks.splice(from, to - from + 1, ...replacement);
      commitBlocks(newBlocks, { forceSync: true });
      requestProgrammaticFocus(focusTargetId, focusOffset !== null ? 'start' : 'end', focusOffset);
      return;
    }

    if (mode === 'split') {
      const firstBlock: Block = startEditable
        ? { ...prevBlocks[from]!, content: leftPart.html }
        : { id: uuidv4(), type: 'p', content: leftPart.html };
      const secondBlock: Block = { id: uuidv4(), type: 'p', content: rightHtml };
      const newBlocks = [...prevBlocks];
      newBlocks.splice(from, to - from + 1, firstBlock, secondBlock);
      commitBlocks(newBlocks, { forceSync: true });
      requestProgrammaticFocus(secondBlock.id, 'start', 0);
      return;
    }

    // delete
    if (!startEditable && !endEditable) {
      const newBlocks = [...prevBlocks];
      newBlocks.splice(from, to - from + 1);
      if (newBlocks.length === 0) {
        newBlocks.push({ id: uuidv4(), type: 'p', content: '' });
      }
      commitBlocks(newBlocks, { forceSync: true });
      requestProgrammaticFocus(newBlocks[Math.min(from, newBlocks.length - 1)]!.id, 'start');
      return;
    }

    if (!startEditable && endEditable) {
      endEl.innerHTML = rightHtml;
      const updatedEnd = { ...prevBlocks[to]!, content: rightHtml };
      const newBlocks = [...prevBlocks];
      newBlocks.splice(from, to - from + 1, updatedEnd);
      commitBlocks(newBlocks, { forceSync: true });
      requestProgrammaticFocus(updatedEnd.id, 'start', 0);
      return;
    }

    if (startEditable && !endEditable) {
      startEl.innerHTML = leftPart.html;
      const updatedStart = { ...prevBlocks[from]!, content: leftPart.html };
      const newBlocks = [...prevBlocks];
      newBlocks[from] = updatedStart;
      newBlocks.splice(from + 1, to - from);
      commitBlocks(newBlocks, { forceSync: true });
      requestProgrammaticFocus(startBlockId, 'start', leftPart.textLen);
      return;
    }

    const merged = sanitizeBlockInlineHtml(leftPart.html + rightHtml);
    startEl.innerHTML = merged;
    const updatedStart = { ...prevBlocks[from]!, content: merged };
    const newBlocks = [...prevBlocks];
    newBlocks[from] = updatedStart;
    newBlocks.splice(from + 1, to - from);
    commitBlocks(newBlocks, { forceSync: true });
    requestProgrammaticFocus(startBlockId, 'start', leftPart.textLen);
  };

  const handleContentKeyDownCapture = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (readOnly) return;
    if (isImeComposingEvent(e)) return;

    const target = e.target as HTMLElement | null;
    const isFormControl = Boolean(target?.closest('input, textarea, select'));
    const mod = e.ctrlKey || e.metaKey;

    // Editor-level Undo / Redo (MD-18)
    if (mod && !e.altKey && !isFormControl) {
      const keyLower = e.key.toLowerCase();
      if (keyLower === 'z' && !e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        handleUndo();
        return;
      }
      if ((keyLower === 'z' && e.shiftKey) || (keyLower === 'y' && !e.shiftKey)) {
        e.preventDefault();
        e.stopPropagation();
        handleRedo();
        return;
      }
      if (keyLower === 'u') {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      if (keyLower === 'b') {
        // Sync bold toggle right after execCommand runs
        window.setTimeout(() => {
          syncDomEditsFromActiveSelection();
          refreshActiveFormats();
        }, 0);
        return;
      }
      if (keyLower === 'a' && !target?.closest('.code-block-wrapper') && !target?.closest('.table-block-wrapper')) {
        const root = editorRef.current;
        const allBlockNodes = root ? Array.from(root.querySelectorAll('[data-block-id]')) as HTMLElement[] : [];
        if (allBlockNodes.length > 1) {
          const sel = window.getSelection();
          if (sel) {
            e.preventDefault();
            e.stopPropagation();
            const r = document.createRange();
            r.setStartBefore(allBlockNodes[0]!);
            r.setEndAfter(allBlockNodes[allBlockNodes.length - 1]!);
            sel.removeAllRanges();
            sel.addRange(r);
          }
        }
        return;
      }
    }

    if (e.key !== 'Backspace' && e.key !== 'Delete' && e.key !== 'Enter') return;

    const info = getCrossBlockSelectionInfo();
    if (!info) return;

    e.preventDefault();
    e.stopPropagation();
    applyCrossBlockDelete(info, e.key === 'Enter' ? 'split' : 'delete');
  };

  const handleContentCutCapture = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (readOnly) return;
    const info = getCrossBlockSelectionInfo();
    if (!info) return;

    e.preventDefault();
    e.stopPropagation();
    try {
      e.clipboardData?.setData('text/plain', info.sel.toString());
    } catch {
      void 0;
    }
    applyCrossBlockDelete(info, 'delete');
  };

  const handleContentPasteCapture = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (readOnly) return;
    const info = getCrossBlockSelectionInfo();
    if (!info) return;

    const plainText = e.clipboardData?.getData('text/plain') ?? '';
    e.preventDefault();
    e.stopPropagation();
    applyCrossBlockDelete(info, 'paste', plainText);
  };

  const handleContentMouseDownCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (readOnly) return;
    if (e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (target.closest('.block-editor-toolbar')) return;
    if (target.closest('input,button,select,textarea')) return;
    if (target.closest('.table-block-wrapper')) return;

    const editableHost = target.closest('[data-block-id]') as HTMLElement | null;
    const isInsideEditable = Boolean(editableHost && isEditableElement(editableHost));

    // Fix MD-18: clicking image/hr block (which carries data-block-id directly on non-editable .block-item)
    // must focus THAT block instead of stealing focus to the last text block!
    if (editableHost && !isInsideEditable) {
      const id = editableHost.getAttribute('data-block-id');
      if (id) {
        e.preventDefault();
        editableHost.focus();
        setFocusedBlockId(id);
        return;
      }
    }

    if (!isInsideEditable) {
      const blockItem = target.closest('.block-item') as HTMLElement | null;
      const id = blockItem?.hasAttribute('data-block-id')
        ? blockItem.getAttribute('data-block-id')
        : blockItem?.querySelector('[data-block-id]')?.getAttribute('data-block-id') ?? null;

      if (id) {
        e.preventDefault();
        requestProgrammaticFocus(id, 'end');
        return;
      }

      if (focusToEndOnContainerClick) {
        const lastId = blocksRef.current[blocksRef.current.length - 1]?.id ?? null;
        if (lastId) {
          e.preventDefault();
          requestProgrammaticFocus(lastId, 'end');
        }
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

      if (!focusRange || !focusBlockId) return;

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

  // Precompute ordered list indices respecting explicit orderedNumber & nested indent levels
  const computedOlIndices = (() => {
    const indices: Array<number | undefined> = new Array(blocks.length);
    const counters = new Map<number, number>();
    for (let i = 0; i < blocks.length; i += 1) {
      const b = blocks[i]!;
      if (b.type !== 'ol') {
        counters.clear();
        continue;
      }
      const indent = Math.max(0, b.indent ?? 0);
      for (const lvl of Array.from(counters.keys())) {
        if (lvl > indent) counters.delete(lvl);
      }
      const nextNum = typeof b.orderedNumber === 'number' && Number.isFinite(b.orderedNumber)
        ? b.orderedNumber
        : (counters.get(indent) ?? 0) + 1;
      counters.set(indent, nextNum);
      indices[i] = nextNum;
    }
    return indices;
  })();

  const containerClassName = [
    'block-editor-container',
    readOnly ? 'is-readonly' : '',
    autoHeight ? 'is-auto-height' : '',
  ].filter(Boolean).join(' ');

  return (
    <div className={containerClassName} style={{ cursor: readOnly ? 'default' : 'text' }}>
      {!readOnly && !hideToolbar && (
        <div
          className="block-editor-toolbar-sticky"
          style={{ background: toolbarBackground }}
        >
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
            <div style={{ flex: 1 }} />
          )}

          {collapsibleToolbar && (
            <div style={{ padding: '0 8px', borderLeft: isToolbarCollapsed ? 'none' : '1px solid var(--lm-ds-border-separator)' }}>
              <Tooltip
                title={isToolbarCollapsed ? '展开工具栏' : '折叠工具栏'}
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
        onCutCapture={handleContentCutCapture}
        onPasteCapture={handleContentPasteCapture}
        onDrop={(e) => {
          if (!readOnly) e.preventDefault();
        }}
        data-placeholder={placeholder}
      >
        {blocks.map((block, i) => {
          const isEmptyBlock = !block.content || block.content === '<br>' || block.content === '<br/>' || block.content.trim() === '';
          const itemPlaceholder = blocks.length === 1 && isEmptyBlock && placeholder ? placeholder : undefined;

          return (
            <BlockItem
              key={block.id}
              block={block}
              index={computedOlIndices[i]}
              blockIndex={i}
              isFocused={focusedBlockId === block.id}
              readOnly={readOnly}
              forceSyncVersion={forceSyncVersion}
              updateBlock={updateBlock}
              addBlock={addBlock}
              splitBlock={splitBlock}
              insertMarkdownBlocks={insertMarkdownBlocks}
              mergeBlock={mergeBlock}
              mergeWithNextBlock={mergeWithNextBlock}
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

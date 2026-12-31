import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { isSafeExternalLinkUrl, isSafeImageSrc, localMediaSourceToFilePath } from '../../utils/urlUtils';
import { sanitizeBlockInlineHtml } from '../../utils/htmlSanitize';
import { ensureLocalMediaAuthorized, useAuthorizedLocalMediaUrl } from '../../services/mediaAuthorization';
import type { Block, BlockType, TableAlignment } from '../../utils/markdownUtils';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import { DSGhostButton } from '../design-system';

const escapeHtml = (value: string): string => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#039;');

interface BlockItemProps {
  block: Block;
  index?: number;
  blockIndex: number;
  isFocused: boolean;
  readOnly?: boolean;
  forceSyncVersion: number;
  updateBlock: (id: string, updates: Partial<Block>) => void;
  addBlock: (afterId: string, type?: BlockType, content?: string, extraProps?: Partial<Block>) => void;
  splitBlock: (id: string, leftContent: string, rightContent: string, caretOffset?: number) => void;
  insertMarkdownBlocks: (id: string, leftContent: string, rightContent: string, markdownText: string) => void;
  mergeBlock: (id: string) => void;
  mergeWithNextBlock: (id: string) => void;
  removeBlock: (id: string) => void;
  focusBlock: (id: string) => void;
  focusPrevious: (id: string) => void;
  focusNext: (id: string) => void;
  placeholder?: string;
}

type BlockShortcutMatch = {
  type: BlockType;
  content: string;
  prefixLength: number;
  checked?: boolean;
  listMarker?: '-' | '*' | '+';
  orderedNumber?: number;
};

const matchParagraphShortcut = (text: string): BlockShortcutMatch | null => {
  const headingMatch = /^(#{1,6})(?:\s|\u00A0)/.exec(text);
  if (headingMatch) {
    const level = headingMatch[1]!.length as 1 | 2 | 3 | 4 | 5 | 6;
    return {
      type: `h${level}` as BlockType,
      content: text.slice(level + 1),
      prefixLength: level + 1,
    };
  }
  if (/^>(?:\s|\u00A0)/.test(text)) {
    return { type: 'blockquote', content: text.substring(2), prefixLength: 2 };
  }
  const checkboxMatch = /^([-*+])(?:\s|\u00A0)\[([ xX])\](?:\s|\u00A0)/.exec(text);
  if (checkboxMatch) {
    return {
      type: 'checkbox',
      content: text.slice(checkboxMatch[0].length),
      prefixLength: checkboxMatch[0].length,
      checked: checkboxMatch[2]!.toLowerCase() === 'x',
      listMarker: checkboxMatch[1]! as '-' | '*' | '+',
    };
  }
  const ulMatch = /^([-*+])(?:\s|\u00A0)/.exec(text);
  if (ulMatch) {
    return {
      type: 'ul',
      content: text.slice(ulMatch[0].length),
      prefixLength: ulMatch[0].length,
      listMarker: ulMatch[1]! as '-' | '*' | '+',
    };
  }
  const olMatch = /^(\d+)([.)])(?:\s|\u00A0)/.exec(text);
  if (olMatch) {
    const num = Number.parseInt(olMatch[1]!, 10);
    return {
      type: 'ol',
      content: text.slice(olMatch[0].length),
      prefixLength: olMatch[0].length,
      orderedNumber: Number.isFinite(num) ? num : 1,
    };
  }
  return null;
};

const matchUlToCheckboxShortcut = (
  text: string,
): { checked: boolean; content: string; prefixLength: number } | null => {
  if (/^\[ \](?:\s|\u00A0)/.test(text)) {
    return { checked: false, content: text.slice(4), prefixLength: 4 };
  }
  if (/^\[[xX]\](?:\s|\u00A0)/.test(text)) {
    return { checked: true, content: text.slice(4), prefixLength: 4 };
  }
  return null;
};

const isHorizontalRuleInput = (text: string): boolean => (
  /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(text)
);

const matchFencedCodeEnter = (
  text: string,
): { fence: '```' | '~~~'; length: number; language: string } | null => {
  const bt = /^ {0,3}(`{3,})([^`]*)$/.exec(text);
  if (bt) return { fence: '```', length: bt[1]!.length, language: bt[2]!.trim() };
  const tl = /^ {0,3}(~{3,})(.*)$/.exec(text);
  if (tl) return { fence: '~~~', length: tl[1]!.length, language: tl[2]!.trim() };
  return null;
};

const isSingleLineBlockMarkdown = (text: string): boolean => (
  /^ {0,3}(?:#{1,6}\s|>\s?|[-*+]\s+\[[ xX]\](?:\s|$)|[-*+]\s|\d+[.)]\s|`{3,}|~{3,}|(?:\*\s*){3,}$|(?:-\s*){3,}$|(?:_\s*){3,}$|!\[.*\]\(.+\)$)/.test(text)
);

const sanitizeTableCellText = (raw: string): string => (
  String(raw ?? '').replace(/\r?\n/g, ' ')
);

const serializeTableRowsPreview = (rows: string[][], alignments?: TableAlignment[]): string => {
  if (rows.length === 0) return '';
  const colCount = Math.max(alignments?.length ?? 0, ...rows.map((r) => r.length));
  const formatRow = (row: string[]) => {
    const padded: string[] = [];
    for (let c = 0; c < colCount; c += 1) {
      padded.push(sanitizeTableCellText(row[c] ?? '').replace(/\|/g, '\\|'));
    }
    return `| ${padded.join(' | ')} |`;
  };
  const sep = Array.from({ length: colCount }, (_, c) => {
    const a = alignments?.[c] ?? null;
    if (a === 'left') return ':---';
    if (a === 'center') return ':---:';
    if (a === 'right') return '---:';
    return '---';
  });
  return [formatRow(rows[0]!), `| ${sep.join(' | ')} |`, ...rows.slice(1).map(formatRow)].join('\n');
};

interface EditableTableCellProps {
  as: 'th' | 'td';
  value: string;
  align?: TableAlignment;
  readOnly: boolean;
  forceSyncVersion: number;
  onFocusCell: () => void;
  onCommitCell: (nextValue: string) => void;
}

const EditableTableCell: React.FC<EditableTableCellProps> = ({
  as,
  value,
  align,
  readOnly,
  forceSyncVersion,
  onFocusCell,
  onCommitCell,
}) => {
  const cellRef = useRef<HTMLTableCellElement | null>(null);
  const composingRef = useRef(false);

  useEffect(() => {
    const el = cellRef.current;
    if (!el || composingRef.current) return;
    if (el.textContent !== value) {
      el.textContent = value;
    }
  }, [forceSyncVersion, value]);

  const commonProps = {
    ref: cellRef,
    style: align ? { textAlign: align } : undefined,
    contentEditable: !readOnly,
    suppressContentEditableWarning: true,
    onFocus: readOnly ? undefined : onFocusCell,
    onCompositionStart: () => {
      composingRef.current = true;
    },
    onCompositionEnd: (e: React.CompositionEvent<HTMLTableCellElement>) => {
      composingRef.current = false;
      if (readOnly) return;
      const next = sanitizeTableCellText(e.currentTarget.textContent ?? '');
      if (e.currentTarget.textContent !== next) {
        e.currentTarget.textContent = next;
      }
      onCommitCell(next);
    },
    onInput: (e: React.FormEvent<HTMLTableCellElement>) => {
      const nativeEvent = e.nativeEvent as InputEvent | undefined;
      if (
        readOnly
        || composingRef.current
        || nativeEvent?.isComposing
        || nativeEvent?.inputType === 'insertCompositionText'
      ) {
        return;
      }
      const raw = e.currentTarget.textContent ?? '';
      const next = sanitizeTableCellText(raw);
      if (raw !== next) {
        e.currentTarget.textContent = next;
      }
      onCommitCell(next);
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLTableCellElement>) => {
      if (readOnly) return;
      if (composingRef.current || isImeComposingEvent(e)) return;
      if (e.key === 'Enter') {
        e.preventDefault();
      }
    },
    onPaste: (e: React.ClipboardEvent<HTMLTableCellElement>) => {
      if (readOnly) return;
      e.preventDefault();
      e.stopPropagation();
      const plain = sanitizeTableCellText(e.clipboardData?.getData('text/plain') ?? '');
      const el = cellRef.current;
      if (!el) return;
      const sel = window.getSelection();
      if (
        sel
        && sel.rangeCount > 0
        && el.contains(sel.getRangeAt(0).startContainer)
        && el.contains(sel.getRangeAt(0).endContainer)
      ) {
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const textNode = document.createTextNode(plain);
        range.insertNode(textNode);
        range.setStartAfter(textNode);
        range.collapse(true);
        sel.removeAllRanges();
        sel.addRange(range);
      } else {
        el.textContent = `${el.textContent ?? ''}${plain}`;
      }
      const next = sanitizeTableCellText(el.textContent ?? '');
      if (el.textContent !== next) {
        el.textContent = next;
      }
      onCommitCell(next);
    },
  };

  return as === 'th' ? <th {...commonProps} /> : <td {...commonProps} />;
};

const getBlockLineMetrics = (el: HTMLElement): {
  lineHeight: number;
  paddingTop: number;
  paddingBottom: number;
} => {
  let lineHeight = 22.4;
  let paddingTop = 0;
  let paddingBottom = 0;
  try {
    const style = window.getComputedStyle(el);
    const parsedLineHeight = parseFloat(style.lineHeight);
    const parsedFontSize = parseFloat(style.fontSize);
    if (Number.isFinite(parsedLineHeight) && parsedLineHeight > 0) {
      lineHeight = parsedLineHeight;
    } else if (Number.isFinite(parsedFontSize) && parsedFontSize > 0) {
      lineHeight = parsedFontSize * 1.5;
    }
    const parsedPaddingTop = parseFloat(style.paddingTop);
    if (Number.isFinite(parsedPaddingTop) && parsedPaddingTop > 0) {
      paddingTop = parsedPaddingTop;
    }
    const parsedPaddingBottom = parseFloat(style.paddingBottom);
    if (Number.isFinite(parsedPaddingBottom) && parsedPaddingBottom > 0) {
      paddingBottom = parsedPaddingBottom;
    }
  } catch {
    // Fallback in non-browser test environments
  }
  return { lineHeight, paddingTop, paddingBottom };
};

const placeCaretAtOffset = (el: HTMLElement, offset: number) => {
  const selection = window.getSelection();
  if (!selection) return;
  const range = document.createRange();
  const targetOffset = Math.max(0, Math.floor(offset));
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode();
  let remaining = targetOffset;

  while (node) {
    const len = (node.textContent ?? '').length;
    if (remaining <= len) {
      break;
    }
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
};

const getCaretOffsetInElement = (el: HTMLElement): number | null => {
  try {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return null;
    const range = selection.getRangeAt(0);
    if (!el.contains(range.endContainer)) return null;
    const preRange = range.cloneRange();
    preRange.selectNodeContents(el);
    preRange.setEnd(range.endContainer, range.endOffset);
    return preRange.toString().length;
  } catch {
    return null;
  }
};

const getRemainingLengthAfterCaret = (el: HTMLElement): number | null => {
  try {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0 || !selection.isCollapsed) return null;
    const range = selection.getRangeAt(0);
    if (!el.contains(range.endContainer)) return null;
    const postRange = range.cloneRange();
    postRange.selectNodeContents(el);
    postRange.setStart(range.endContainer, range.endOffset);
    return postRange.toString().length;
  } catch {
    return null;
  }
};

const stripLeadingTextFromHtml = (target: HTMLElement, prefixLength: number): string => {
  const hasInlineChildren = target.querySelector('strong, b, em, i, del, s, strike, code, a') !== null;
  if (!hasInlineChildren) {
    const nextText = (target.textContent ?? '').slice(prefixLength);
    target.textContent = nextText;
    return sanitizeBlockInlineHtml(escapeHtml(nextText));
  }

  const clone = target.cloneNode(true) as HTMLElement;
  let remaining = prefixLength;
  const walker = document.createTreeWalker(clone, NodeFilter.SHOW_TEXT);
  const toRemove: Text[] = [];
  let currentNode = walker.nextNode() as Text | null;
  while (currentNode && remaining > 0) {
    const textValue = currentNode.nodeValue ?? '';
    if (textValue.length <= remaining) {
      remaining -= textValue.length;
      toRemove.push(currentNode);
    } else {
      currentNode.nodeValue = textValue.slice(remaining);
      remaining = 0;
    }
    currentNode = walker.nextNode() as Text | null;
  }
  for (const emptyTextNode of toRemove) {
    emptyTextNode.parentNode?.removeChild(emptyTextNode);
  }
  for (const inlineEl of Array.from(clone.querySelectorAll('strong, b, em, i, del, s, strike, code, a'))) {
    if (!inlineEl.textContent) {
      inlineEl.parentNode?.removeChild(inlineEl);
    }
  }
  const nextHtmlContent = sanitizeBlockInlineHtml(clone.innerHTML);
  target.innerHTML = nextHtmlContent;
  return nextHtmlContent;
};

const BlockItem: React.FC<BlockItemProps> = ({
  block,
  index,
  blockIndex,
  isFocused,
  readOnly = false,
  forceSyncVersion,
  updateBlock,
  addBlock,
  splitBlock,
  insertMarkdownBlocks,
  mergeBlock,
  mergeWithNextBlock,
  removeBlock,
  focusBlock,
  focusPrevious,
  focusNext,
  placeholder,
}) => {
  const contentRef = useRef<HTMLElement>(null);
  const pendingShortcutCaretRef = useRef<number | null>(null);
  const isComposingRef = useRef(false);
  const prevBlockIdRef = useRef(block.id);
  const prevForceSyncVersionRef = useRef(forceSyncVersion);
  const authorizedImageSrc = useAuthorizedLocalMediaUrl(block.type === 'image' ? block.src : undefined);
  const localMediaPath = useMemo(
    () => (block.type === 'image' ? localMediaSourceToFilePath(block.src) : null),
    [block.type, block.src],
  );
  const [authDoneForSrc, setAuthDoneForSrc] = useState<string | null>(null);
  const [imgLoadError, setImgLoadError] = useState(false);
  const [imgRetryCount, setImgRetryCount] = useState(0);

  useEffect(() => {
    setImgLoadError(false);
    setImgRetryCount(0);
  }, [block.src]);

  useEffect(() => {
    if (block.type !== 'image' || !block.src || !localMediaPath || !window.electronAPI?.authorizeMediaPaths) {
      return;
    }
    if (authorizedImageSrc) {
      setAuthDoneForSrc(block.src);
      return;
    }
    let cancelled = false;
    const targetSrc = block.src;
    setAuthDoneForSrc(null);
    void ensureLocalMediaAuthorized([targetSrc])
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) {
          setAuthDoneForSrc(targetSrc);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [block.type, block.src, localMediaPath, authorizedImageSrc]);

  // Set initial content and update if block.id changes or explicit forceSyncVersion increments (undo/redo)
  useLayoutEffect(() => {
    if (prevBlockIdRef.current !== block.id) {
      prevBlockIdRef.current = block.id;
      isComposingRef.current = false;
    }
    const forceSync = prevForceSyncVersionRef.current !== forceSyncVersion;
    if (forceSync) {
      prevForceSyncVersionRef.current = forceSyncVersion;
    }
    if (block.type === 'image' || block.type === 'hr' || block.type === 'table') return;

    const el = contentRef.current;
    if (!el) return;

    if (block.type === 'code') {
      const expected = block.content || '';
      if (el.textContent !== expected) {
        const isActive = document.activeElement === el;
        if (!isComposingRef.current && (!isActive || forceSync || el.textContent === '')) {
          el.textContent = expected;
          el.setAttribute('data-empty', expected.length === 0 ? 'true' : 'false');
        }
      }
      return;
    }

    const hasPendingShortcutCaret = pendingShortcutCaretRef.current !== null;
    const sanitizedBlockContent = sanitizeBlockInlineHtml(block.content);
    if (sanitizedBlockContent !== el.innerHTML) {
      const isActive = document.activeElement === el;
      const isEmpty = el.innerHTML === '' && (el.textContent ?? '') === '';

      if (!isComposingRef.current && (!isActive || isEmpty || hasPendingShortcutCaret || forceSync)) {
        el.innerHTML = sanitizedBlockContent;
        const nextEmpty = !sanitizedBlockContent || sanitizedBlockContent === '<br>' || sanitizedBlockContent === '<br/>' || sanitizedBlockContent.trim() === '';
        el.setAttribute('data-empty', nextEmpty ? 'true' : 'false');
      }
    }

    if (hasPendingShortcutCaret) {
      const nextCaretOffset = pendingShortcutCaretRef.current ?? 0;
      pendingShortcutCaretRef.current = null;
      el.focus();
      placeCaretAtOffset(el, nextCaretOffset);
    }
  }, [block.id, block.type, block.content, forceSyncVersion]);

  const commitContentFromElement = (target: HTMLElement) => {
    if (block.type === 'code') {
      const rawCode = target.textContent ?? '';
      target.setAttribute('data-empty', rawCode.length === 0 ? 'true' : 'false');
      if (rawCode !== block.content) {
        updateBlock(block.id, { content: rawCode });
      }
      return;
    }

    const newContent = sanitizeBlockInlineHtml(target.innerHTML);
    const isEmpty = !newContent || newContent === '<br>' || newContent === '<br/>' || newContent.trim() === '';
    target.setAttribute('data-empty', isEmpty ? 'true' : 'false');

    const text = target.textContent || '';

    if (block.type === 'p') {
      const shortcut = matchParagraphShortcut(text);
      if (shortcut) {
        const caretOffset = getCaretOffsetInElement(target) ?? text.length;
        const nextCaretOffset = Math.max(0, caretOffset - shortcut.prefixLength);
        const nextHtmlContent = stripLeadingTextFromHtml(target, shortcut.prefixLength);

        pendingShortcutCaretRef.current = nextCaretOffset;
        target.setAttribute('data-empty', shortcut.content.trim() === '' ? 'true' : 'false');
        placeCaretAtOffset(target, nextCaretOffset);

        updateBlock(block.id, {
          type: shortcut.type,
          content: nextHtmlContent,
          ...(shortcut.checked !== undefined ? { checked: shortcut.checked } : {}),
          ...(shortcut.listMarker !== undefined ? { listMarker: shortcut.listMarker } : {}),
          ...(shortcut.orderedNumber !== undefined ? { orderedNumber: shortcut.orderedNumber } : {}),
        });
        return;
      }
    }

    // Typing `[ ] ` or `[x] ` right after `- ` turns the block into a checkbox (MD-15)!
    if (block.type === 'ul') {
      const todoShortcut = matchUlToCheckboxShortcut(text);
      if (todoShortcut) {
        const caretOffset = getCaretOffsetInElement(target) ?? text.length;
        const nextCaretOffset = Math.max(0, caretOffset - todoShortcut.prefixLength);
        const nextHtmlContent = stripLeadingTextFromHtml(target, todoShortcut.prefixLength);

        pendingShortcutCaretRef.current = nextCaretOffset;
        target.setAttribute('data-empty', todoShortcut.content.trim() === '' ? 'true' : 'false');
        placeCaretAtOffset(target, nextCaretOffset);

        updateBlock(block.id, {
          type: 'checkbox',
          content: nextHtmlContent,
          checked: todoShortcut.checked,
        });
        return;
      }
    }

    if (newContent !== block.content) {
      updateBlock(block.id, { content: newContent });
    }
  };

  const handleInput = (e: React.FormEvent<HTMLElement>) => {
    if (readOnly) return;
    const target = e.currentTarget;
    const raw = block.type === 'code' ? (target.textContent ?? '') : target.innerHTML;
    const isEmpty = !raw || raw === '<br>' || raw === '<br/>' || raw.trim() === '';
    target.setAttribute('data-empty', isEmpty ? 'true' : 'false');

    const nativeEvent = e.nativeEvent as InputEvent & { inputType?: string };
    if (
      isComposingRef.current
      || Boolean(nativeEvent?.isComposing)
      || nativeEvent?.inputType === 'insertCompositionText'
    ) {
      return;
    }

    commitContentFromElement(target);
  };

  const handleCompositionStart = () => {
    if (readOnly) return;
    isComposingRef.current = true;
  };

  const handleCompositionEnd = (e: React.CompositionEvent<HTMLElement>) => {
    if (readOnly) return;
    isComposingRef.current = false;
    commitContentFromElement(e.currentTarget);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (readOnly) return;
    if (isComposingRef.current || isImeComposingEvent(e)) return;

    // Suppress unsupported Ctrl+U / Cmd+U (<u> is not persisted in Markdown, MD-21)
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'u') {
      e.preventDefault();
      return;
    }

    if (block.type === 'image' || block.type === 'hr') {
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

    if (block.type === 'code') {
      if (e.key === 'Enter') {
        e.preventDefault();
        const selection = window.getSelection();
        const el = contentRef.current;
        if (!selection || !el || selection.rangeCount === 0) return;
        const range = selection.getRangeAt(0);
        if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return;
        range.deleteContents();
        const nl = document.createTextNode('\n');
        range.insertNode(nl);
        range.setStartAfter(nl);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        updateBlock(block.id, { content: el.textContent ?? '' });
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        const selection = window.getSelection();
        const el = contentRef.current;
        if (!selection || !el || selection.rangeCount === 0) return;
        const range = selection.getRangeAt(0);
        if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return;
        range.deleteContents();
        const spaces = document.createTextNode('  ');
        range.insertNode(spaces);
        range.setStartAfter(spaces);
        range.collapse(true);
        selection.removeAllRanges();
        selection.addRange(range);
        updateBlock(block.id, { content: el.textContent ?? '' });
        return;
      }
      if (e.key === 'Backspace' && !(contentRef.current?.textContent)) {
        e.preventDefault();
        updateBlock(block.id, {
          type: 'p',
          content: '',
          codeLanguage: undefined,
          codeFence: undefined,
          codeFenceLength: undefined,
        });
        return;
      }
      if (e.key === 'ArrowUp' && contentRef.current) {
        const offset = getCaretOffsetInElement(contentRef.current);
        const before = (contentRef.current.textContent ?? '').slice(0, offset ?? 0);
        if (!before.includes('\n')) {
          e.preventDefault();
          focusPrevious(block.id);
        }
        return;
      }
      if (e.key === 'ArrowDown' && contentRef.current) {
        const offset = getCaretOffsetInElement(contentRef.current);
        const after = (contentRef.current.textContent ?? '').slice(offset ?? 0);
        if (!after.includes('\n')) {
          e.preventDefault();
          focusNext(block.id);
        }
        return;
      }
      return;
    }

    // Tab / Shift+Tab nested list indentation
    if (e.key === 'Tab' && (block.type === 'ul' || block.type === 'ol' || block.type === 'checkbox')) {
      e.preventDefault();
      const currentIndent = block.indent ?? 0;
      const nextIndent = e.shiftKey
        ? Math.max(0, currentIndent - 1)
        : Math.min(6, currentIndent + 1);
      if (nextIndent !== currentIndent) {
        updateBlock(block.id, { indent: nextIndent > 0 ? nextIndent : undefined });
      }
      return;
    }

    if (e.key === 'Enter') {
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      e.preventDefault();

      const el = contentRef.current;
      const currentText = el?.textContent ?? '';

      // Exit empty list / checkbox / blockquote back to plain paragraph (MD-15)!
      if (
        (block.type === 'ul' || block.type === 'ol' || block.type === 'checkbox' || block.type === 'blockquote')
        && !currentText
      ) {
        if ((block.type === 'ul' || block.type === 'ol' || block.type === 'checkbox') && (block.indent ?? 0) > 0) {
          const nextIndent = (block.indent ?? 0) - 1;
          updateBlock(block.id, { indent: nextIndent > 0 ? nextIndent : undefined });
        } else {
          updateBlock(block.id, {
            type: 'p',
            content: '',
            checked: undefined,
            indent: undefined,
            listMarker: undefined,
            orderedNumber: undefined,
          });
        }
        return;
      }

      // Convert horizontal rule or fenced code opener typed in paragraph on Enter
      if (block.type === 'p') {
        const trimmed = currentText.trim();
        if (isHorizontalRuleInput(trimmed)) {
          updateBlock(block.id, { type: 'hr', content: '', hrRaw: trimmed });
          addBlock(block.id, 'p', '');
          return;
        }
        const fenceOpen = matchFencedCodeEnter(currentText);
        if (fenceOpen) {
          updateBlock(block.id, {
            type: 'code',
            content: '',
            codeLanguage: fenceOpen.language,
            codeFence: fenceOpen.fence,
            codeFenceLength: fenceOpen.length,
          });
          return;
        }
      }

      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || !el) {
        addBlock(block.id);
        return;
      }

      const range = selection.getRangeAt(0);
      if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) {
        addBlock(block.id);
        return;
      }

      const rightRange = range.cloneRange();
      rightRange.selectNodeContents(el);
      rightRange.setStart(range.endContainer, range.endOffset);
      const tempDiv = document.createElement('div');
      tempDiv.appendChild(rightRange.cloneContents());
      const rightContent = sanitizeBlockInlineHtml(tempDiv.innerHTML);

      const leftRange = range.cloneRange();
      leftRange.selectNodeContents(el);
      leftRange.setEnd(range.startContainer, range.startOffset);
      const tempDivLeft = document.createElement('div');
      tempDivLeft.appendChild(leftRange.cloneContents());
      const leftContent = sanitizeBlockInlineHtml(tempDivLeft.innerHTML);

      el.innerHTML = sanitizeBlockInlineHtml(leftContent);
      splitBlock(block.id, leftContent, rightContent);
    } else if (e.key === 'Backspace') {
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0 && selection.isCollapsed) {
        const isEmpty = !contentRef.current?.textContent;
        const isListOrTodo = block.type === 'ul' || block.type === 'ol' || block.type === 'checkbox';

        if (isEmpty) {
          e.preventDefault();
          if (isListOrTodo) {
            if ((block.indent ?? 0) > 0) {
              const nextIndent = (block.indent ?? 0) - 1;
              updateBlock(block.id, { indent: nextIndent > 0 ? nextIndent : undefined });
            } else {
              updateBlock(block.id, {
                type: 'p',
                content: '',
                checked: undefined,
                indent: undefined,
                listMarker: undefined,
                orderedNumber: undefined,
              });
            }
            return;
          }
          if (block.type === 'blockquote') {
            updateBlock(block.id, { type: 'p', content: '' });
            return;
          }
          removeBlock(block.id);
        } else if (contentRef.current) {
          const offset = getCaretOffsetInElement(contentRef.current);
          if (offset === 0) {
            e.preventDefault();
            if (isListOrTodo && (block.indent ?? 0) > 0) {
              const nextIndent = (block.indent ?? 0) - 1;
              updateBlock(block.id, { indent: nextIndent > 0 ? nextIndent : undefined });
              return;
            }
            if (isListOrTodo && blockIndex === 0) {
              updateBlock(block.id, {
                type: 'p',
                checked: undefined,
                indent: undefined,
                listMarker: undefined,
                orderedNumber: undefined,
              });
              return;
            }
            if (block.type === 'blockquote' && blockIndex === 0) {
              updateBlock(block.id, { type: 'p' });
              return;
            }
            mergeBlock(block.id);
          }
        }
      }
    } else if (e.key === 'Delete') {
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0 && selection.isCollapsed) {
        if (!contentRef.current?.textContent) {
          e.preventDefault();
          removeBlock(block.id);
        } else if (contentRef.current) {
          const remaining = getRemainingLengthAfterCaret(contentRef.current);
          if (remaining === 0) {
            e.preventDefault();
            mergeWithNextBlock(block.id);
          }
        }
      }
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      const el = contentRef.current;
      if (!el) return;
      const moveFocus = e.key === 'ArrowUp' ? focusPrevious : focusNext;

      if (!el.textContent?.length) {
        e.preventDefault();
        moveFocus(block.id);
        return;
      }

      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0) {
        const range = selection.getRangeAt(0);
        const contentRect = el.getBoundingClientRect();
        try {
          const rangeWithRects = range as Range & {
            getClientRects?: () => DOMRectList | ArrayLike<DOMRect>;
            getBoundingClientRect?: () => DOMRect;
          };
          const clientRects = typeof rangeWithRects.getClientRects === 'function'
            ? rangeWithRects.getClientRects()
            : null;
          const rect = (clientRects && clientRects.length > 0 ? clientRects[0] : null)
            ?? rangeWithRects.getBoundingClientRect?.();
          if (!rect) return;

          const isZeroRect = rect.top === 0 && rect.bottom === 0 && (rect.height ?? 0) === 0;
          if (isZeroRect) {
            e.preventDefault();
            moveFocus(block.id);
            return;
          }

          const { lineHeight, paddingTop, paddingBottom } = getBlockLineMetrics(el);
          const threshold = lineHeight * 0.5;
          const atBoundary = e.key === 'ArrowUp'
            ? rect.top - (contentRect.top + paddingTop) < threshold
            : (contentRect.bottom - paddingBottom) - rect.bottom < threshold;

          if (atBoundary) {
            e.preventDefault();
            moveFocus(block.id);
          }
        } catch {
          // In test environments, skip heuristic
        }
      }
    }
  };

  const handleLinkClick = (e: React.MouseEvent<HTMLElement>) => {
    const anchor = (e.target as HTMLElement | null)?.closest('a') as HTMLAnchorElement | null;
    if (!anchor) return;
    const href = anchor.getAttribute('href') ?? '';
    if (!href) return;

    if (href.startsWith('#')) {
      e.preventDefault();
      const rawSlug = href.slice(1);
      let decodedSlug = rawSlug;
      try {
        decodedSlug = decodeURIComponent(rawSlug);
      } catch {
        decodedSlug = rawSlug;
      }
      const targetSlug = decodedSlug.trim().toLowerCase();
      if (!targetSlug) return;
      const root = anchor.closest('.block-editor-content');
      if (!root) return;
      const headings = Array.from(root.querySelectorAll('.block-h1, .block-h2, .block-h3, .block-h4, .block-h5, .block-h6')) as HTMLElement[];
      const matched = headings.find((h) => (h.textContent ?? '').trim().toLowerCase().replace(/\s+/g, '-') === targetSlug)
        ?? headings.find((h) => (h.textContent ?? '').trim().toLowerCase() === targetSlug);
      matched?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    if (!readOnly && (e.ctrlKey || e.metaKey) && isSafeExternalLinkUrl(href)) {
      e.preventDefault();
      window.open(href, '_blank', 'noopener,noreferrer');
    }
  };

  // Render image block (MD-20: loading placeholder, error fallback with retry, max-height, focus ring)
  if (block.type === 'image') {
    const isAuthorizingLocal = Boolean(
      block.src
      && localMediaPath
      && window.electronAPI?.authorizeMediaPaths
      && !authorizedImageSrc
      && authDoneForSrc !== block.src,
    );
    const hasSafeAuthorizedImage = Boolean(block.src && authorizedImageSrc && isSafeImageSrc(authorizedImageSrc));

    return (
      <div
        className="block-item image-block"
        contentEditable={false}
        ref={contentRef as React.RefObject<HTMLDivElement>}
        tabIndex={readOnly ? undefined : 0}
        data-block-id={block.id}
        onFocus={readOnly ? undefined : () => focusBlock(block.id)}
        onKeyDown={readOnly ? undefined : handleKeyDown}
        onDrop={(e) => {
          e.preventDefault();
        }}
        onMouseDown={readOnly ? undefined : (e) => {
          e.preventDefault();
          (e.currentTarget as HTMLDivElement).focus();
          focusBlock(block.id);
        }}
      >
        {!block.src ? (
          <div className={`block-image-placeholder${!readOnly && isFocused ? ' focused-image' : ''}`}>
            图片未设置地址
          </div>
        ) : isAuthorizingLocal ? (
          <div className={`block-image-placeholder${!readOnly && isFocused ? ' focused-image' : ''}`}>
            正在加载图片…
          </div>
        ) : !hasSafeAuthorizedImage ? (
          <div className={`block-image-placeholder${!readOnly && isFocused ? ' focused-image' : ''}`}>
            图片地址无效或受限
          </div>
        ) : imgLoadError ? (
          <div className={`block-image-placeholder${!readOnly && isFocused ? ' focused-image' : ''}`}>
            <span>图片加载失败</span>
            <DSGhostButton
              size="sm"
              icon="refresh"
              aria-label="重新加载图片"
              onMouseDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setImgLoadError(false);
                setImgRetryCount((c) => c + 1);
              }}
            >
              重试
            </DSGhostButton>
          </div>
        ) : (
          <img
            key={`${authorizedImageSrc}-${imgRetryCount}`}
            src={authorizedImageSrc}
            alt={block.alt || ''}
            title={block.title || undefined}
            style={{ cursor: readOnly ? 'default' : 'pointer' }}
            className={!readOnly && isFocused ? 'focused-image' : ''}
            draggable={false}
            onError={() => setImgLoadError(true)}
            onLoad={() => setImgLoadError(false)}
          />
        )}
      </div>
    );
  }

  // Render horizontal rule block
  if (block.type === 'hr') {
    return (
      <div
        className={`block-item hr-block${!readOnly && isFocused ? ' is-focused' : ''}`}
        contentEditable={false}
        ref={contentRef as React.RefObject<HTMLDivElement>}
        tabIndex={readOnly ? undefined : 0}
        data-block-id={block.id}
        onFocus={readOnly ? undefined : () => focusBlock(block.id)}
        onKeyDown={readOnly ? undefined : handleKeyDown}
        onMouseDown={readOnly ? undefined : (e) => {
          e.preventDefault();
          (e.currentTarget as HTMLDivElement).focus();
          focusBlock(block.id);
        }}
      >
        <hr className="block-hr-line" />
      </div>
    );
  }

  // Render fenced code block
  if (block.type === 'code') {
    return (
      <div className="block-item code-block-wrapper">
        <div className="block-code-header" contentEditable={false}>
          <input
            type="text"
            className="block-code-lang"
            aria-label="代码块语言"
            placeholder="纯文本"
            value={block.codeLanguage ?? ''}
            readOnly={readOnly}
            onChange={(e) => {
              if (!readOnly) updateBlock(block.id, { codeLanguage: e.target.value });
            }}
            onKeyDown={(e) => {
              if (isImeComposingEvent(e)) return;
              if (e.key === 'Enter') {
                e.preventDefault();
                contentRef.current?.focus();
              }
            }}
          />
        </div>
        <pre className="block-code-pre">
          <code
            ref={contentRef}
            contentEditable={!readOnly}
            className="block-content-editable block-code"
            data-block-id={block.id}
            data-empty={!(block.content ?? '') ? 'true' : 'false'}
            data-placeholder={readOnly ? '' : '输入代码…'}
            suppressContentEditableWarning
            spellCheck={false}
            onFocus={readOnly ? undefined : () => focusBlock(block.id)}
            onInput={handleInput}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            onKeyDown={handleKeyDown}
            onPaste={(e) => {
              if (readOnly) return;
              const plainText = e.clipboardData?.getData('text/plain');
              if (typeof plainText !== 'string') return;
              e.preventDefault();
              const normalized = plainText.replace(/\r\n?/g, '\n');
              const el = contentRef.current;
              const sel = window.getSelection();
              if (!el || !sel || sel.rangeCount === 0) return;
              const range = sel.getRangeAt(0);
              if (!el.contains(range.startContainer) || !el.contains(range.endContainer)) return;
              range.deleteContents();
              const textNode = document.createTextNode(normalized);
              range.insertNode(textNode);
              range.setStartAfter(textNode);
              range.collapse(true);
              sel.removeAllRanges();
              sel.addRange(range);
              updateBlock(block.id, { content: el.textContent ?? '' });
            }}
          />
        </pre>
      </div>
    );
  }

  // Render editable GFM table block
  if (block.type === 'table') {
    const rows = block.tableRows && block.tableRows.length > 0 ? block.tableRows : [['']];
    const headerRow = rows[0]!;
    const bodyRows = rows.slice(1);
    const alignments = block.tableAlignments ?? [];

    const handleCellInput = (rowIdx: number, colIdx: number, value: string) => {
      if (readOnly) return;
      const sanitizedValue = sanitizeTableCellText(value);
      const nextRows = rows.map((row, r) => (
        r === rowIdx ? row.map((cell, c) => (c === colIdx ? sanitizedValue : cell)) : [...row]
      ));
      updateBlock(block.id, {
        tableRows: nextRows,
        content: serializeTableRowsPreview(nextRows, alignments),
      });
    };

    return (
      <div
        className="block-item table-block-wrapper"
        data-block-id={block.id}
        onFocus={readOnly ? undefined : () => focusBlock(block.id)}
      >
        <table className="block-table">
          <thead>
            <tr>
              {headerRow.map((cell, colIdx) => (
                <EditableTableCell
                  key={`h-${colIdx}`}
                  as="th"
                  value={cell}
                  align={alignments[colIdx]}
                  readOnly={readOnly}
                  forceSyncVersion={forceSyncVersion}
                  onFocusCell={() => focusBlock(block.id)}
                  onCommitCell={(nextValue) => handleCellInput(0, colIdx, nextValue)}
                />
              ))}
            </tr>
          </thead>
          {bodyRows.length > 0 ? (
            <tbody>
              {bodyRows.map((row, bodyIdx) => (
                <tr key={`r-${bodyIdx}`}>
                  {row.map((cell, colIdx) => (
                    <EditableTableCell
                      key={`c-${bodyIdx}-${colIdx}`}
                      as="td"
                      value={cell}
                      align={alignments[colIdx]}
                      readOnly={readOnly}
                      forceSyncVersion={forceSyncVersion}
                      onFocusCell={() => focusBlock(block.id)}
                      onCommitCell={(nextValue) => handleCellInput(bodyIdx + 1, colIdx, nextValue)}
                    />
                  ))}
                </tr>
              ))}
            </tbody>
          ) : null}
        </table>
      </div>
    );
  }

  const getPlaceholder = () => {
    if (placeholder) return placeholder;
    switch (block.type) {
      case 'h1': return '一级标题';
      case 'h2': return '二级标题';
      case 'h3': return '三级标题';
      case 'h4': return '四级标题';
      case 'h5': return '五级标题';
      case 'h6': return '六级标题';
      default: return '';
    }
  };

  const insertPlainTextIntoBlock = (plainText: string, preferredRange?: Range | null) => {
    if (!plainText) return;

    const normalized = plainText.replace(/\r\n?/g, '\n');
    const el = contentRef.current;

    const resolveTargetRange = (): Range | null => {
      if (!el) return null;
      if (
        preferredRange
        && el.contains(preferredRange.startContainer)
        && el.contains(preferredRange.endContainer)
      ) {
        return preferredRange;
      }
      const selection = window.getSelection();
      if (selection && selection.rangeCount > 0) {
        const current = selection.getRangeAt(0);
        if (el.contains(current.startContainer) && el.contains(current.endContainer)) {
          return current;
        }
      }
      return null;
    };

    const targetRange = resolveTargetRange();
    const isEmptyBlock = !(el?.textContent ?? block.content ?? '').trim();
    const shouldParseAsMarkdownBlocks = normalized.includes('\n')
      || (isEmptyBlock && block.type === 'p' && isSingleLineBlockMarkdown(normalized.trim()));

    if (!shouldParseAsMarkdownBlocks) {
      const escaped = escapeHtml(normalized);
      if (el) {
        if (targetRange) {
          targetRange.deleteContents();
          const textNode = document.createTextNode(normalized);
          targetRange.insertNode(textNode);
          targetRange.setStartAfter(textNode);
          targetRange.collapse(true);
          const selection = window.getSelection();
          if (selection) {
            selection.removeAllRanges();
            selection.addRange(targetRange);
          }
        } else {
          el.appendChild(document.createTextNode(normalized));
        }
        commitContentFromElement(el);
      } else {
        updateBlock(block.id, { content: sanitizeBlockInlineHtml((block.content || '') + escaped) });
      }
      return;
    }

    // Multi-line Markdown paste (or block syntax pasted into empty paragraph): parse into real blocks (MD-18 / TPL-07)
    if (el && targetRange) {
      const leftRange = targetRange.cloneRange();
      leftRange.selectNodeContents(el);
      leftRange.setEnd(targetRange.startContainer, targetRange.startOffset);
      const leftDiv = document.createElement('div');
      leftDiv.appendChild(leftRange.cloneContents());
      const rightRange = targetRange.cloneRange();
      rightRange.selectNodeContents(el);
      rightRange.setStart(targetRange.endContainer, targetRange.endOffset);
      const rightDiv = document.createElement('div');
      rightDiv.appendChild(rightRange.cloneContents());

      const leftHtml = sanitizeBlockInlineHtml(leftDiv.innerHTML);
      const rightHtml = sanitizeBlockInlineHtml(rightDiv.innerHTML);
      insertMarkdownBlocks(block.id, leftHtml, rightHtml, normalized);
      return;
    }

    insertMarkdownBlocks(block.id, sanitizeBlockInlineHtml(block.content || ''), '', normalized);
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLElement>) => {
    if (readOnly) return;
    const plainText = e.clipboardData?.getData('text/plain');
    if (typeof plainText !== 'string') return;
    e.preventDefault();
    insertPlainTextIntoBlock(plainText);
  };

  const handleDrop = (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (readOnly) return;

    const dt = e.dataTransfer;
    let plainText = dt?.getData('text/plain') ?? '';
    if (!plainText) {
      const html = dt?.getData('text/html') ?? '';
      if (html) {
        const sanitizedHtml = sanitizeBlockInlineHtml(html);
        if (typeof DOMParser !== 'undefined') {
          const doc = new DOMParser().parseFromString(sanitizedHtml, 'text/html');
          plainText = doc.body?.textContent ?? '';
        } else {
          plainText = sanitizedHtml.replace(/<[^>]+>/g, '');
        }
      }
    }

    if (!plainText) return;

    const el = contentRef.current;
    let dropRange: Range | null = null;
    if (el && Number.isFinite(e.clientX) && Number.isFinite(e.clientY)) {
      const caretDoc = document as Document & {
        caretRangeFromPoint?: (x: number, y: number) => Range | null;
        caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
      };
      let candidate: Range | null = null;
      if (typeof caretDoc.caretRangeFromPoint === 'function') {
        candidate = caretDoc.caretRangeFromPoint(e.clientX, e.clientY);
      } else if (typeof caretDoc.caretPositionFromPoint === 'function') {
        const pos = caretDoc.caretPositionFromPoint(e.clientX, e.clientY);
        if (pos?.offsetNode) {
          candidate = document.createRange();
          candidate.setStart(pos.offsetNode, pos.offset);
          candidate.collapse(true);
        }
      }
      if (candidate && el.contains(candidate.startContainer) && el.contains(candidate.endContainer)) {
        dropRange = candidate;
      }
    }

    insertPlainTextIntoBlock(plainText, dropRange);
  };

  const isListType = block.type === 'checkbox' || block.type === 'ul' || block.type === 'ol';
  const indent = isListType ? Math.max(0, block.indent ?? 0) : 0;
  const bulletGlyph = indent === 0 ? '•' : indent === 1 ? '◦' : '▪';

  const wrapperClassName = block.type === 'checkbox'
    ? `block-item checkbox-block${block.checked ? ' is-checked' : ''}`
    : block.type === 'ul'
      ? 'block-item ul-block'
      : block.type === 'ol'
        ? 'block-item ol-block'
        : `block-item ${block.type}-wrapper`;

  const commonProps = {
    ref: contentRef as React.RefObject<HTMLDivElement>,
    contentEditable: !readOnly,
    className: `block-content-editable block-${block.type}`,
    onInput: handleInput,
    onCompositionStart: handleCompositionStart,
    onCompositionEnd: handleCompositionEnd,
    onPaste: handlePaste,
    onDrop: handleDrop,
    onKeyDown: handleKeyDown,
    onClick: handleLinkClick,
    suppressContentEditableWarning: true,
    'data-placeholder': getPlaceholder(),
    'data-empty': !block.content || block.content === '<br>' || block.content === '<br/>' || block.content.trim() === '' ? 'true' : 'false',
    'data-block-id': block.id,
    onFocus: readOnly ? undefined : () => focusBlock(block.id),
    spellCheck: false,
  };

  return (
    <div
      className={wrapperClassName}
      data-indent={indent > 0 ? indent : undefined}
      style={indent > 0 ? { paddingLeft: indent * 20 } : undefined}
    >
      {block.type === 'checkbox' ? (
        <span key="prefix-checkbox" className="checkbox-marker">
          <input
            type="checkbox"
            className="block-checkbox-input"
            aria-label="切换待办状态"
            disabled={readOnly}
            checked={Boolean(block.checked)}
            onChange={(e) => {
              if (!readOnly) updateBlock(block.id, { checked: e.target.checked });
            }}
          />
        </span>
      ) : block.type === 'ul' ? (
        <span key="prefix-ul" className="list-marker" aria-hidden="true">
          {bulletGlyph}
        </span>
      ) : block.type === 'ol' ? (
        <span key="prefix-ol" className="list-marker" aria-hidden="true">
          {`${index ?? block.orderedNumber ?? 1}.`}
        </span>
      ) : null}
      <div key="editable" {...commonProps} />
    </div>
  );
};

export default BlockItem;

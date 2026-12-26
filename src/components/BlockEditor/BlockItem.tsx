import React, { useRef, useLayoutEffect } from 'react';
import { isSafeImageSrc } from '../../utils/urlUtils';
import { sanitizeBlockInlineHtml } from '../../utils/htmlSanitize';

const escapeHtml = (value: string): string => value
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#039;');
import { useAuthorizedLocalMediaUrl } from '../../services/mediaAuthorization';
import type { Block, BlockType } from '../../utils/markdownUtils';
import { isImeComposingEvent } from '../../utils/interactionGuards';

interface BlockItemProps {
  block: Block;
  index?: number;
  isFocused: boolean;
  readOnly?: boolean;
  updateBlock: (id: string, updates: Partial<Block>) => void;
  addBlock: (afterId: string, type?: BlockType, content?: string) => void;
  splitBlock: (id: string, leftContent: string, rightContent: string, caretOffset?: number) => void;
  mergeBlock: (id: string) => void;
  removeBlock: (id: string) => void;
  focusBlock: (id: string, offset?: number) => void;
  focusPrevious: (id: string) => void;
  focusNext: (id: string) => void;
  placeholder?: string;
}

type BlockShortcutMatch = {
  type: BlockType;
  content: string;
  prefixLength: number;
  checked?: boolean;
};

const matchParagraphShortcut = (text: string): BlockShortcutMatch | null => {
  if (/^###(?:\s|\u00A0)/.test(text)) {
    return { type: 'h3', content: text.substring(4), prefixLength: 4 };
  }
  if (/^##(?:\s|\u00A0)/.test(text)) {
    return { type: 'h2', content: text.substring(3), prefixLength: 3 };
  }
  if (/^#(?:\s|\u00A0)/.test(text)) {
    return { type: 'h1', content: text.substring(2), prefixLength: 2 };
  }
  if (/^>(?:\s|\u00A0)/.test(text)) {
    return { type: 'blockquote', content: text.substring(2), prefixLength: 2 };
  }
  if (/^- \[ \](?:\s|\u00A0)/.test(text)) {
    return { type: 'checkbox', content: text.substring(6), prefixLength: 6, checked: false };
  }
  if (/^- \[[xX]\](?:\s|\u00A0)/.test(text)) {
    return { type: 'checkbox', content: text.substring(6), prefixLength: 6, checked: true };
  }
  if (/^(?:-|\*)(?:\s|\u00A0)/.test(text)) {
    return { type: 'ul', content: text.substring(2), prefixLength: 2 };
  }
  const olMatch = text.match(/^(\d+\.(?:\s|\u00A0))/);
  if (olMatch) {
    return {
      type: 'ol',
      content: text.slice(olMatch[1].length),
      prefixLength: olMatch[1].length,
    };
  }
  return null;
};

const getBlockLineMetrics = (el: HTMLElement): {
  lineHeight: number;
  paddingTop: number;
  paddingBottom: number;
} => {
  let lineHeight = 24;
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

const BlockItem: React.FC<BlockItemProps> = ({
  block,
  index,
  isFocused,
  readOnly = false,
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
  const pendingShortcutCaretRef = useRef<number | null>(null);
  const isComposingRef = useRef(false);
  const prevBlockIdRef = useRef(block.id);
  const authorizedImageSrc = useAuthorizedLocalMediaUrl(block.src);

  // Set initial content and update if block.id changes (recycling component)
  useLayoutEffect(() => {
    if (prevBlockIdRef.current !== block.id) {
      prevBlockIdRef.current = block.id;
      isComposingRef.current = false;
    }
    if (block.type === 'image') return;
    const el = contentRef.current;
    if (!el) return;

    const hasPendingShortcutCaret = pendingShortcutCaretRef.current !== null;
    const sanitizedBlockContent = sanitizeBlockInlineHtml(block.content);
    if (sanitizedBlockContent !== el.innerHTML) {
      const isActive = document.activeElement === el;
      const isEmpty = el.innerHTML === '' && (el.textContent ?? '') === '';

      if (!isComposingRef.current && (!isActive || isEmpty || hasPendingShortcutCaret)) {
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
  }, [block.id, block.type, block.content]);

  const commitContentFromElement = (target: HTMLDivElement) => {
    // Only update content if it actually changed to avoid cursor jumping
    // (React sometimes triggers onInput for other reasons)
    const newContent = sanitizeBlockInlineHtml(target.innerHTML);

    // Update data-empty attribute dynamically for immediate CSS feedback
    const isEmpty = !newContent || newContent === '<br>' || newContent === '<br/>' || newContent.trim() === '';
    target.setAttribute('data-empty', isEmpty ? 'true' : 'false');

    const text = target.textContent || '';

    if (block.type === 'p') {
      const shortcut = matchParagraphShortcut(text);
      if (shortcut) {
        let caretOffset = text.length;
        try {
          const selection = window.getSelection();
          if (selection && selection.rangeCount > 0) {
            const range = selection.getRangeAt(0);
            if (range?.endContainer && target.contains(range.endContainer)) {
              const preRange = range.cloneRange();
              preRange.selectNodeContents(target);
              preRange.setEnd(range.endContainer, range.endOffset);
              caretOffset = preRange.toString().length;
            }
          }
        } catch {
          caretOffset = text.length;
        }

        const nextCaretOffset = Math.max(0, caretOffset - shortcut.prefixLength);
        const hasInlineChildren = target.querySelector('strong, b, em, i, del, s, strike, code, a') !== null;
        let nextHtmlContent: string;
        if (hasInlineChildren) {
          const clone = target.cloneNode(true) as HTMLElement;
          let remaining = shortcut.prefixLength;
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
          nextHtmlContent = sanitizeBlockInlineHtml(clone.innerHTML);
          target.innerHTML = sanitizeBlockInlineHtml(nextHtmlContent);
        } else {
          nextHtmlContent = sanitizeBlockInlineHtml(escapeHtml(shortcut.content));
          target.textContent = shortcut.content;
        }
        pendingShortcutCaretRef.current = nextCaretOffset;
        target.setAttribute('data-empty', shortcut.content.trim() === '' ? 'true' : 'false');
        placeCaretAtOffset(target, nextCaretOffset);

        updateBlock(block.id, {
          type: shortcut.type,
          content: nextHtmlContent,
          ...(shortcut.checked !== undefined ? { checked: shortcut.checked } : {}),
        });
        return;
      }
    }

    if (newContent !== block.content) {
      updateBlock(block.id, { content: newContent });
    }
  };

  const handleInput = (e: React.FormEvent<HTMLDivElement>) => {
    if (readOnly) return;
    const target = e.currentTarget;
    const newContent = target.innerHTML;
    const isEmpty = !newContent || newContent === '<br>' || newContent === '<br/>' || newContent.trim() === '';
    target.setAttribute('data-empty', isEmpty ? 'true' : 'false');

    // NOTES-10: 输入法组字期间禁止触发块快捷转换或防抖保存，避免未上屏拼音污染 DOM/落库。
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

  const handleCompositionEnd = (e: React.CompositionEvent<HTMLDivElement>) => {
    if (readOnly) return;
    isComposingRef.current = false;
    commitContentFromElement(e.currentTarget);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (readOnly) return;
    if (isComposingRef.current || isImeComposingEvent(e)) return;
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
      if (e.nativeEvent.isComposing || e.keyCode === 229) return;
      e.preventDefault();
      // Split block logic
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0) {
          addBlock(block.id);
          return;
      }

      const range = selection.getRangeAt(0);
      
      // Ensure both ends of selection belong to this contentRef
      if (!contentRef.current?.contains(range.startContainer) || !contentRef.current.contains(range.endContainer)) {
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
      const rightContent = sanitizeBlockInlineHtml(tempDiv.innerHTML);
      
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
      const leftContent = sanitizeBlockInlineHtml(tempDivLeft.innerHTML);

      if (contentRef.current) {
        contentRef.current.innerHTML = sanitizeBlockInlineHtml(leftContent);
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
              if (contentRef.current && contentRef.current.contains(range.endContainer)) {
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

  // Render based on type
  if (block.type === 'image') {
    return (
      <div
        className="block-item image-block"
        contentEditable={false}
        ref={contentRef}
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
        {block.src && isSafeImageSrc(authorizedImageSrc) ? (
          <img 
              src={authorizedImageSrc} 
              alt={block.alt || ''}
              style={{ maxWidth: '100%', borderRadius: 8, cursor: readOnly ? 'default' : 'pointer' }}
              className={!readOnly && isFocused ? 'focused-image' : ''}
              draggable={false}
          />
        ) : (
          <div style={{ padding: 16, borderRadius: 8, border: '1px dashed var(--lm-paper-line-strong)', color: 'var(--lm-paper-text-tertiary)' }}>
            {block.src ? '图片地址无效或受限' : '图片未设置地址'}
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

  const insertPlainTextIntoBlock = (plainText: string, preferredRange?: Range | null) => {
    if (!plainText) return;

    const normalized = plainText.replace(/\r\n?/g, '\n');
    const lines = normalized.split('\n');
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
      if (
        selection
        && selection.rangeCount > 0
      ) {
        const current = selection.getRangeAt(0);
        if (el.contains(current.startContainer) && el.contains(current.endContainer)) {
          return current;
        }
      }
      return null;
    };

    const targetRange = resolveTargetRange();

    if (lines.length === 1) {
      const escaped = escapeHtml(lines[0]);
      if (el) {
        if (targetRange) {
          targetRange.deleteContents();
          const textNode = document.createTextNode(lines[0]);
          targetRange.insertNode(textNode);
          targetRange.setStartAfter(textNode);
          targetRange.collapse(true);
          const selection = window.getSelection();
          if (selection) {
            selection.removeAllRanges();
            selection.addRange(targetRange);
          }
        } else {
          el.appendChild(document.createTextNode(lines[0]));
        }
        const nextHtml = sanitizeBlockInlineHtml(el.innerHTML);
        el.setAttribute('data-empty', nextHtml.trim() === '' ? 'true' : 'false');
        updateBlock(block.id, { content: nextHtml });
      } else {
        updateBlock(block.id, { content: sanitizeBlockInlineHtml((block.content || '') + escaped) });
      }
      return;
    }

    // 多行纯文本粘贴/拖拽：在光标处拆分并安全转义，避免整段 HTML 注入或换行合并。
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

      const firstHtml = sanitizeBlockInlineHtml(leftDiv.innerHTML + escapeHtml(lines[0]));
      const lastHtml = sanitizeBlockInlineHtml(escapeHtml(lines[lines.length - 1]) + rightDiv.innerHTML);
      el.innerHTML = sanitizeBlockInlineHtml(firstHtml);
      el.setAttribute('data-empty', firstHtml.trim() === '' ? 'true' : 'false');
      const restParts = [...lines.slice(1, -1).map(escapeHtml), lastHtml];
      splitBlock(block.id, firstHtml, restParts.join('\n'), lines[lines.length - 1].length);
      return;
    }

    const fallbackFirst = sanitizeBlockInlineHtml((block.content || '') + escapeHtml(lines[0]));
    const fallbackRest = lines.slice(1).map((line) => sanitizeBlockInlineHtml(escapeHtml(line)));
    splitBlock(
      block.id,
      fallbackFirst,
      fallbackRest.join('\n'),
      lines[lines.length - 1].length,
    );
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (readOnly || block.type === 'image') return;
    const plainText = e.clipboardData?.getData('text/plain');
    if (typeof plainText !== 'string') return;
    e.preventDefault();
    insertPlainTextIntoBlock(plainText);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    if (readOnly || block.type === 'image') return;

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

  const commonProps = {
    ref: contentRef,
    contentEditable: !readOnly,
    className: `block-content-editable block-${block.type}`,
    onInput: handleInput,
    onCompositionStart: handleCompositionStart,
    onCompositionEnd: handleCompositionEnd,
    onPaste: handlePaste,
    onDrop: handleDrop,
    onKeyDown: handleKeyDown,
    suppressContentEditableWarning: true,
    'data-placeholder': getPlaceholder(),
    'data-empty': !block.content || block.content === '<br>' || block.content === '<br/>' || block.content.trim() === '' ? 'true' : 'false',
    'data-block-id': block.id,
    onFocus: readOnly ? undefined : () => focusBlock(block.id),
    spellCheck: false,
    // dangerouslySetInnerHTML removed to prevent cursor jumping
  };

  const wrapperClassName = block.type === 'checkbox'
    ? 'block-item checkbox-block'
    : block.type === 'ul'
      ? 'block-item ul-block'
      : block.type === 'ol'
        ? 'block-item ol-block'
        : `block-item ${block.type}-wrapper`;

  const wrapperStyle: React.CSSProperties | undefined = block.type === 'checkbox'
    ? { display: 'flex', alignItems: 'center' }
    : block.type === 'ul' || block.type === 'ol'
      ? { display: 'flex' }
      : undefined;

  const editableStyle: React.CSSProperties | undefined =
    block.type === 'checkbox' || block.type === 'ul' || block.type === 'ol'
      ? { flex: 1 }
      : undefined;

  return (
    <div className={wrapperClassName} style={wrapperStyle}>
      {block.type === 'checkbox' ? (
        <input
          key="prefix-checkbox"
          type="checkbox"
          aria-label="切换待办状态"
          disabled={readOnly}
          checked={Boolean(block.checked)}
          onChange={(e) => {
            if (!readOnly) updateBlock(block.id, { checked: e.target.checked });
          }}
          style={{ marginRight: 8 }}
        />
      ) : block.type === 'ul' ? (
        <span key="prefix-ul" style={{ marginRight: 8 }}>•</span>
      ) : block.type === 'ol' ? (
        <span key="prefix-ol" style={{ marginRight: 8 }}>{index ? `${index}.` : '1.'}</span>
      ) : null}
      <div key="editable" {...commonProps} style={editableStyle} />
    </div>
  );
};

export default BlockItem;

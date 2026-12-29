import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { AIReplyLength } from '../../types/ai';
import { AlignLeftIcon, CheckIcon, ChevronDownIcon } from './aiWorkbenchIcons';
import {
  REPLY_LENGTH_OPTIONS,
  type ReplyLengthOption,
} from './replyLengthOptions';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import { shouldDeferEscapeToHigherLayer } from './usePopoverPlacement';

export interface ReplyLengthSelectProps {
  value: AIReplyLength;
  onChange: (length: AIReplyLength) => void;
}

/**
 * 回复篇幅与风格选择器：chip 触发 + 向上弹层（固定三档、键盘导航、Esc/外点关闭）。
 * 哑组件：当前值与回调由页面注入，跟随会话 runtimeSettings 持久化并覆盖全局默认值。
 */
export const ReplyLengthSelect = ({
  value,
  onChange,
}: ReplyLengthSelectProps) => {
  const [open, setOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [alignEnd, setAlignEnd] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const currentIndex = REPLY_LENGTH_OPTIONS.findIndex((option) => option.value === value);
  const prevOpenRef = useRef(false);

  useEffect(() => {
    const justOpened = open && !prevOpenRef.current;
    prevOpenRef.current = open;
    if (justOpened) {
      setHighlightIndex(currentIndex >= 0 ? currentIndex : 0);
      menuRef.current?.focus();
    } else if (!open) {
      setAlignEnd(false);
    }
  }, [open, currentIndex]);

  useLayoutEffect(() => {
    if (!open || !menuRef.current) {
      return;
    }
    const menuRect = menuRef.current.getBoundingClientRect();
    const boundaryEl = rootRef.current?.closest('.aiwb-workspace__main') as HTMLElement | null;
    const rightLimit = boundaryEl
      ? boundaryEl.getBoundingClientRect().right - 8
      : window.innerWidth - 8;
    if (menuRect.right > rightLimit && menuRect.width > 0) {
      setAlignEnd(true);
    }
  }, [open]);

  useEffect(() => {
    if (!open) {
      return undefined;
    }

    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [open]);

  useEffect(() => {
    const highlighted = listRef.current?.children[highlightIndex] as HTMLElement | undefined;
    highlighted?.scrollIntoView?.({ block: 'nearest' });
  }, [highlightIndex]);

  useEffect(() => {
    if (!open) return undefined;
    const handleCaptureEsc = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || isImeComposingEvent(event)) return;
      if (shouldDeferEscapeToHigherLayer(event, rootRef.current, { ignoredDialogSelector: '.aiwb-effort-menu' })) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(false);
      triggerRef.current?.focus();
    };
    window.addEventListener('keydown', handleCaptureEsc, true);
    return () => window.removeEventListener('keydown', handleCaptureEsc, true);
  }, [open]);

  const closeMenu = (focusTrigger = true) => {
    setOpen(false);
    if (focusTrigger) {
      triggerRef.current?.focus();
    }
  };

  const selectOption = (option: ReplyLengthOption) => {
    onChange(option.value);
    closeMenu();
  };

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'Enter' || event.key === ' ' || event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
    }
  };

  const handleMenuKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (isImeComposingEvent(event)) {
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeMenu();
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightIndex((index) => Math.min(index + 1, REPLY_LENGTH_OPTIONS.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setHighlightIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setHighlightIndex(REPLY_LENGTH_OPTIONS.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const highlighted = REPLY_LENGTH_OPTIONS[highlightIndex];
      if (highlighted) {
        selectOption(highlighted);
      }
    }
  };

  const currentOption = REPLY_LENGTH_OPTIONS[currentIndex >= 0 ? currentIndex : 0];

  return (
    <div className="aiwb-effort-select" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="aiwb-chip-effort"
        data-testid="ai-chat-reply-length-trigger"
        aria-label="回复篇幅与风格"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => (open ? closeMenu() : setOpen(true))}
        onKeyDown={handleTriggerKeyDown}
      >
        <AlignLeftIcon size={13} strokeWidth={2.1} />
        <span className="aiwb-chip-effort__label">
          篇幅 · {currentOption?.label ?? '详尽'}
        </span>
        <ChevronDownIcon size={12} strokeWidth={2.4} />
      </button>
      {open && (
        <div
          ref={menuRef}
          tabIndex={-1}
          className="aiwb-effort-menu"
          data-testid="ai-chat-reply-length-menu"
          data-align={alignEnd ? 'end' : undefined}
          role="dialog"
          aria-label="选择回复篇幅与风格"
          onKeyDown={handleMenuKeyDown}
        >
          <div
            id={listboxId}
            className="aiwb-effort-menu__list"
            role="listbox"
            aria-label="回复篇幅档位"
            ref={listRef}
          >
            {REPLY_LENGTH_OPTIONS.map((option, index) => (
              <button
                key={option.value}
                type="button"
                role="option"
                className="aiwb-effort-menu__item"
                data-testid="ai-chat-reply-length-option"
                data-reply-length={option.value}
                data-current={option.value === value || undefined}
                aria-selected={option.value === value}
                aria-label={`${option.label}，${option.description}`}
                data-highlight={index === highlightIndex || undefined}
                tabIndex={-1}
                onClick={() => selectOption(option)}
                onPointerEnter={() => setHighlightIndex(index)}
              >
                <span className="aiwb-effort-menu__item-main">
                  <span className="aiwb-effort-menu__item-label">{option.label}</span>
                  <span className="aiwb-effort-menu__item-desc">{option.description}</span>
                </span>
                {option.value === value && <CheckIcon size={13} strokeWidth={2.4} />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

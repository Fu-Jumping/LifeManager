import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { AIModelReasoningEffort } from '../../types/ai';
import { CheckIcon, ChevronDownIcon, LightbulbIcon } from './aiWorkbenchIcons';
import {
  REASONING_EFFORT_OPTIONS,
  type ReasoningEffortOption,
} from './reasoningEffortOptions';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import { shouldDeferEscapeToHigherLayer } from './usePopoverPlacement';

export interface ReasoningEffortSelectProps {
  value: AIModelReasoningEffort;
  onChange: (effort: AIModelReasoningEffort) => void;
}

/**
 * 思考强度选择器：chip 触发 + 向上弹层（固定四档、键盘导航、Esc/外点关闭）。
 * 哑组件：当前值与回调由页面注入，跟随会话 runtimeSettings 持久化。
 */
export const ReasoningEffortSelect = ({
  value,
  onChange,
}: ReasoningEffortSelectProps) => {
  const [open, setOpen] = useState(false);
  const [highlightIndex, setHighlightIndex] = useState(0);
  const [alignEnd, setAlignEnd] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const listboxId = useId();

  const currentIndex = REASONING_EFFORT_OPTIONS.findIndex((option) => option.value === value);
  const currentIndexRef = useRef(currentIndex);
  useEffect(() => {
    currentIndexRef.current = currentIndex;
  }, [currentIndex]);

  useEffect(() => {
    if (open) {
      setHighlightIndex(currentIndexRef.current >= 0 ? currentIndexRef.current : 0);
      menuRef.current?.focus();
    } else {
      setAlignEnd(false);
    }
  }, [open]);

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
    // jsdom 未实现 scrollIntoView，可选调用保证测试环境可用。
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

  const selectOption = (option: ReasoningEffortOption) => {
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
      setHighlightIndex((index) => Math.min(index + 1, REASONING_EFFORT_OPTIONS.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightIndex((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setHighlightIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setHighlightIndex(REASONING_EFFORT_OPTIONS.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      const highlighted = REASONING_EFFORT_OPTIONS[highlightIndex];
      if (highlighted) {
        selectOption(highlighted);
      }
    }
  };

  const currentOption = REASONING_EFFORT_OPTIONS[currentIndex >= 0 ? currentIndex : 0];

  return (
    <div className="aiwb-effort-select" ref={rootRef}>
      <button
        ref={triggerRef}
        type="button"
        className="aiwb-chip-effort"
        data-testid="ai-chat-effort-trigger"
        aria-label="思考强度"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listboxId : undefined}
        onClick={() => (open ? closeMenu() : setOpen(true))}
        onKeyDown={handleTriggerKeyDown}
      >
        <LightbulbIcon size={12} strokeWidth={2.2} />
        <span className="aiwb-chip-effort__label">
          思考 · {currentOption?.label ?? '默认'}
        </span>
        <ChevronDownIcon size={12} strokeWidth={2.4} />
      </button>
      {open && (
        <div
          ref={menuRef}
          tabIndex={-1}
          className="aiwb-effort-menu"
          data-testid="ai-chat-effort-menu"
          data-align={alignEnd ? 'end' : undefined}
          role="dialog"
          aria-label="选择思考强度"
          onKeyDown={handleMenuKeyDown}
        >
          <div
            id={listboxId}
            className="aiwb-effort-menu__list"
            role="listbox"
            aria-label="思考强度档位"
            ref={listRef}
          >
            {REASONING_EFFORT_OPTIONS.map((option, index) => (
              <button
                key={option.value}
                type="button"
                role="option"
                className="aiwb-effort-menu__item"
                data-testid="ai-chat-effort-option"
                data-effort={option.value}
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

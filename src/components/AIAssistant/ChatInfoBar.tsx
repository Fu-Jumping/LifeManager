import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import type { SessionContextReadSummary } from './aiConversationContext';
import { ChevronDownIcon, EyeOffIcon, FileTextIcon } from './aiWorkbenchIcons';
import {
  shouldDeferEscapeToHigherLayer,
  usePopoverHorizontalClamp,
} from './usePopoverPlacement';

export interface ChatInfoBarProps {
  sourceLabel?: string | null;
  activeDate?: string;
  incognito?: boolean;
  compact?: boolean;
  /** 联动详情展开时显示的状态提示，无则不渲染。 */
  statusLabel?: string | null;
  /** 当前会话通过只读工具查阅过的本机记录去重汇总（> 0 时渲染弹层按钮）。 */
  contextReads?: readonly SessionContextReadSummary[];
}

const formatReadTime = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
};

/** 轻量会话状态栏：仅渲染可感知的活动状态（无痕模式 / 已查阅本机记录汇总 / 联动详情提示），避免展示无交互的死标签。 */
export const ChatInfoBar = ({
  incognito = false,
  statusLabel,
  contextReads = [],
}: ChatInfoBarProps) => {
  const [popOpen, setPopOpen] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const readCount = contextReads.length;
  const popShiftX = usePopoverHorizontalClamp({
    open: popOpen,
    triggerRef,
    menuRef: popRef,
    boundarySelector: '.aiwb-workspace',
    padding: 8,
  });

  useEffect(() => {
    if (readCount === 0 && popOpen) {
      setPopOpen(false);
    }
  }, [popOpen, readCount]);

  useEffect(() => {
    if (!popOpen) {
      return undefined;
    }
    const handlePointerDown = (event: PointerEvent) => {
      if (anchorRef.current && !anchorRef.current.contains(event.target as Node)) {
        setPopOpen(false);
      }
    };
    const handleFocusOut = (event: FocusEvent) => {
      const nextTarget = event.relatedTarget;
      if (
        nextTarget instanceof Node
        && anchorRef.current
        && !anchorRef.current.contains(nextTarget)
      ) {
        setPopOpen(false);
      }
    };
    const handleFocusIn = (event: FocusEvent) => {
      if (
        event.target instanceof Node
        && anchorRef.current
        && !anchorRef.current.contains(event.target)
      ) {
        setPopOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing || isImeComposingEvent(event)) {
        return;
      }
      if (shouldDeferEscapeToHigherLayer(event, anchorRef.current, { ignoredDialogSelector: '#ai-context-pop' })) {
        return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      setPopOpen(false);
      triggerRef.current?.focus();
    };
    const anchorNode = anchorRef.current;
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('focusin', handleFocusIn);
    anchorNode?.addEventListener('focusout', handleFocusOut);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('focusin', handleFocusIn);
      anchorNode?.removeEventListener('focusout', handleFocusOut);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [popOpen]);

  if (!incognito && !statusLabel && readCount === 0) {
    return null;
  }

  return (
    <div className="aiwb-header-bar" aria-label="会话状态">
      {incognito ? (
        <span
          className="aiwb-header-incognito"
          data-testid="ai-chat-info-incognito"
          title="当前对话处于无痕模式，不读写长期记忆与个人画像"
        >
          <EyeOffIcon size={13} strokeWidth={2} />
          <span>无痕</span>
        </span>
      ) : null}
      {readCount > 0 ? (
        <div className="aiwb-ctx-anchor" ref={anchorRef}>
          <button
            ref={triggerRef}
            id="ai-ctx-trigger"
            type="button"
            className="aiwb-ctx-trigger"
            data-testid="ai-ctx-trigger"
            aria-expanded={popOpen}
            aria-controls={popOpen ? 'ai-context-pop' : undefined}
            aria-haspopup="dialog"
            onClick={() => setPopOpen((current) => !current)}
          >
            <FileTextIcon size={12} strokeWidth={2} />
            <span>{`已查阅 ${readCount} 项本机记录`}</span>
            <ChevronDownIcon size={11} strokeWidth={2.2} />
          </button>
          {popOpen ? (
            <div
              id="ai-context-pop"
              ref={popRef}
              className="aiwb-ctx-pop aiwb-scroll"
              data-testid="ai-context-pop"
              role="dialog"
              aria-label="已查阅本机记录明细"
              style={popShiftX !== 0 ? ({ '--aiwb-popover-shift-x': `${popShiftX}px` } as CSSProperties) : undefined}
            >
              <div className="aiwb-ctx-pop__head">
                <span>本轮会话查阅来源</span>
                <span className="aiwb-ctx-pop__count">{`${readCount} 项`}</span>
              </div>
              <ul className="aiwb-ctx-pop__list" role="list">
                {contextReads.map((item) => {
                  const timeText = formatReadTime(item.timestamp);
                  return (
                    <li key={item.id} className="aiwb-ctx-pop__item">
                      <div className="aiwb-ctx-pop__item-top">
                        <span className="aiwb-ctx-pop__item-label">{item.label}</span>
                        {timeText ? <span className="aiwb-ctx-pop__item-time">{timeText}</span> : null}
                      </div>
                      {item.detail ? (
                        <p className="aiwb-ctx-pop__item-detail">{item.detail}</p>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
      {statusLabel ? (
        <span className="aiwb-header-status" title={statusLabel}>{statusLabel}</span>
      ) : null}
    </div>
  );
};

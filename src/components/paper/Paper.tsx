import React, { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Popover } from 'antd';
import type { PopoverProps } from 'antd';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import { isOverlayElementVisible } from '../../utils/overlayVisibility';
import { PAPER_MODAL_FLOATING_PANEL_CLASS } from './paperFloatingPanel';
import './paper.css';

export { PaperModal } from './PaperModal';
export type { PaperModalAction, PaperModalKind, PaperModalProps, PaperModalSize } from './PaperModal';

type PaperPageProps = React.HTMLAttributes<HTMLElement> & {
  variant?: 'reading' | 'workbench';
};

export const PaperPage: React.FC<PaperPageProps> = ({
  variant = 'reading', className = '', children, ...props
}) => (
  <main {...props} className={`paper-page paper-page--${variant} ${className}`.trim()}>{children}</main>
);

const POPOVER_NESTED_POPUP_SELECTOR = [
  '.ant-select-dropdown',
  '.ant-picker-dropdown',
  '.ant-dropdown',
  '.ant-popconfirm',
  'dialog[open]',
].join(', ');

const POPOVER_LAYERED_MODAL_SELECTOR =
  '.ant-drawer.ant-drawer-open, .ant-modal-wrap:not(.paper-modal-wrap--closing)';

const parsePopoverZIndex = (element: Element | null): number | null => {
  if (!element) return null;
  if (element instanceof HTMLElement && element.style.zIndex) {
    const inlineZ = Number.parseInt(element.style.zIndex, 10);
    if (Number.isFinite(inlineZ)) return inlineZ;
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const computedZ = Number.parseInt(window.getComputedStyle(element).zIndex, 10);
    if (Number.isFinite(computedZ)) return computedZ;
  }
  return null;
};

const hasHigherOverlayAbovePopover = (ownPopoverEl: Element | null, ownZIndex: number): boolean => {
  if (typeof document === 'undefined') return false;

  for (const overlay of document.querySelectorAll(POPOVER_NESTED_POPUP_SELECTOR)) {
    if (overlay === ownPopoverEl || !isOverlayElementVisible(overlay)) continue;
    const candidateZ = parsePopoverZIndex(overlay);
    if (candidateZ === null || candidateZ >= ownZIndex) {
      return true;
    }
  }

  for (const overlay of document.querySelectorAll(POPOVER_LAYERED_MODAL_SELECTOR)) {
    if (!isOverlayElementVisible(overlay)) continue;
    const candidateZ = parsePopoverZIndex(overlay);
    if (candidateZ !== null && candidateZ > ownZIndex) {
      return true;
    }
  }

  return false;
};

export const PaperPopover: React.FC<PopoverProps> = ({
  className = '',
  overlayClassName = '',
  classNames,
  open,
  defaultOpen,
  onOpenChange,
  zIndex,
  ...props
}) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const instanceClass = `paper-popover-inst-${uid}`;
  const isControlled = open !== undefined;
  const [uncontrolledOpen, setUncontrolledOpen] = useState<boolean>(Boolean(defaultOpen));
  const isOpen = isControlled ? Boolean(open) : uncontrolledOpen;
  const triggerRef = useRef<HTMLElement | null>(null);
  const prevOpenRef = useRef(false);
  const onOpenChangeRef = useRef(onOpenChange);
  useLayoutEffect(() => {
    onOpenChangeRef.current = onOpenChange;
  }, [onOpenChange]);

  const handleOpenChange = useCallback<NonNullable<PopoverProps['onOpenChange']>>((nextOpen) => {
    if (!isControlled) {
      setUncontrolledOpen(nextOpen);
    }
    onOpenChangeRef.current?.(nextOpen);
  }, [isControlled]);

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = isOpen;
    if (isOpen && !wasOpen && typeof document !== 'undefined') {
      const active = document.activeElement;
      triggerRef.current = active instanceof HTMLElement
        && active !== document.body
        && active !== document.documentElement
        ? active
        : null;
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.repeat || event.defaultPrevented || isImeComposingEvent(event)) {
        return;
      }
      const ownPopoverEl = typeof document !== 'undefined'
        ? document.querySelector(`.${instanceClass}`)
        : null;
      if (ownPopoverEl && !isOverlayElementVisible(ownPopoverEl)) {
        return;
      }
      const ownZIndex = parsePopoverZIndex(ownPopoverEl) ?? zIndex ?? 1030;
      if (hasHigherOverlayAbovePopover(ownPopoverEl, ownZIndex)) {
        return;
      }

      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();

      const trigger = triggerRef.current;
      const active = typeof document !== 'undefined' ? document.activeElement : null;
      const shouldRestoreFocus = Boolean(
        trigger
        && (!active
          || active === document.body
          || active === document.documentElement
          || (ownPopoverEl && ownPopoverEl.contains(active))),
      );

      if (!isControlled) {
        setUncontrolledOpen(false);
      }
      onOpenChangeRef.current?.(false);

      if (shouldRestoreFocus && trigger) {
        queueMicrotask(() => {
          if (trigger.isConnected && !(trigger as HTMLButtonElement).disabled) {
            trigger.focus();
          }
        });
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [instanceClass, isControlled, isOpen, zIndex]);

  const rootClassName = [
    'paper-floating',
    PAPER_MODAL_FLOATING_PANEL_CLASS,
    instanceClass,
    overlayClassName,
    typeof classNames === 'object' && classNames !== null && 'root' in classNames ? classNames.root : undefined,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Popover
      {...props}
      zIndex={zIndex}
      open={isOpen}
      onOpenChange={handleOpenChange}
      className={`paper-popover ${className}`.trim()}
      classNames={{
        ...(typeof classNames === 'object' && classNames !== null ? classNames : {}),
        root: rootClassName,
      }}
    />
  );
};

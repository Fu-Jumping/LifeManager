import React, { createContext, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Modal, Tooltip } from 'antd';
import { DSGhostButton, FigmaIcon, type DSGhostButtonProps } from '../design-system';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import { paperFloatingPanelClassNames } from './paperFloatingPanel';
import './PaperModal.css';

export type PaperModalKind = 'form' | 'detail' | 'recycle';
export type PaperModalSize = 'compact' | 'standard' | 'wide';

export interface PaperModalAction {
  key: string;
  label: string;
  icon: React.ReactNode;
  onClick: () => void;
  wrapButton?: (button: React.ReactElement) => React.ReactNode;
  danger?: boolean;
  disabled?: boolean;
  loading?: boolean;
  tooltip?: string;
  ariaLabel?: string;
  buttonProps?: Omit<DSGhostButtonProps, 'children' | 'icon' | 'onClick' | 'intent' | 'disabled' | 'aria-label'>;
}

export interface PaperModalProps {
  open: boolean;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  hideHeader?: boolean;
  ariaLabel?: string;
  shellHeight?: 'measured' | 'fixed';
  children: React.ReactNode;
  onBeforeClose?: () => boolean;
  onClose: () => void;
  kind?: PaperModalKind;
  size?: PaperModalSize;
  width?: number | string;
  fixedFooter?: boolean;
  footer?: React.ReactNode;
  headerActions?: PaperModalAction[];
  readonly?: boolean;
  stackLevel?: 1 | 2;
  className?: string;
  bodyClassName?: string;
  destroyOnHidden?: boolean;
  maskClosable?: boolean;
  keyboard?: boolean;
  /** 保存/处理中禁止通过关闭按钮、蒙层或 Esc 关闭弹窗 */
  closeDisabled?: boolean;
  dataTestId?: string;
  zIndex?: number;
  closeLabel?: string;
}

const SIZE_WIDTH: Record<PaperModalSize, number> = {
  compact: 680,
  standard: 760,
  wide: 920,
};

const PAPER_MODAL_MOTION_NAME = 'paper-modal-motion';
const PAPER_MODAL_CLOSE_ACTIVATE_MS = 40;
const PAPER_MODAL_CLOSE_MOTION_MS = 560;
const PAPER_MODAL_INITIAL_HEIGHT_LOCK_MS = 420;

type PaperModalShellStyle = React.CSSProperties & {
  '--paper-modal-measured-height'?: string;
};

const parsePixelValue = (value: string) => {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : 0;
};

const getLayoutHeight = (element: HTMLElement) => (
  element.offsetHeight > 0 ? element.offsetHeight : element.getBoundingClientRect().height
);

const getBodyNaturalHeight = (body: HTMLElement) => {
  const bodyRect = body.getBoundingClientRect();
  const bodyStyle = window.getComputedStyle(body);
  const paddingTop = parsePixelValue(bodyStyle.paddingTop);
  const paddingBottom = parsePixelValue(bodyStyle.paddingBottom);
  const children = Array.from(body.children).filter((child): child is HTMLElement => child instanceof HTMLElement);

  if (children.length === 0) {
    return body.scrollHeight;
  }

  const contentBottom = children.reduce((maxBottom, child) => {
    const childStyle = window.getComputedStyle(child);
    const marginBottom = parsePixelValue(childStyle.marginBottom);
    const layoutBottom = child.offsetHeight > 0
      ? child.offsetTop + child.offsetHeight + marginBottom
      : null;
    const rect = child.getBoundingClientRect();
    const rectBottom = rect.bottom - bodyRect.top + marginBottom;
    const bottom = layoutBottom && layoutBottom > 0 ? layoutBottom : rectBottom;
    return Math.max(maxBottom, bottom);
  }, paddingTop);

  return Math.max(paddingTop + paddingBottom, contentBottom + paddingBottom);
};

const measureWithShellHeightUnlocked = <T,>(shell: HTMLElement, body: HTMLElement, measure: () => T): T => {
  const previousHeight = shell.style.height;
  const previousMeasuredHeight = shell.style.getPropertyValue('--paper-modal-measured-height');
  const previousTransition = shell.style.transition;
  const previousBodyOverflow = body.style.overflow;
  const previousScrollTop = body.scrollTop;
  const previousScrollLeft = body.scrollLeft;

  shell.style.transition = 'none';
  shell.style.height = 'auto';
  shell.style.setProperty('--paper-modal-measured-height', 'auto');
  body.style.overflow = 'visible';

  try {
    return measure();
  } finally {
    shell.style.height = previousHeight;
    if (previousMeasuredHeight) {
      shell.style.setProperty('--paper-modal-measured-height', previousMeasuredHeight);
    } else {
      shell.style.removeProperty('--paper-modal-measured-height');
    }
    shell.style.transition = previousTransition;
    body.style.overflow = previousBodyOverflow;
    body.scrollTop = previousScrollTop;
    body.scrollLeft = previousScrollLeft;
  }
};

const mergeClassNames = (...values: Array<string | false | null | undefined>) =>
  values.filter(Boolean).join(' ');

const renderHeaderAction = (action: PaperModalAction) => {
  const button = (
    <DSGhostButton
      key={action.key}
      size="md"
      shape="rounded"
      iconOnly
      intent={action.danger ? 'danger' : 'solid'}
      {...action.buttonProps}
      icon={action.loading ? <FigmaIcon name="loader" size={14} spin /> : action.icon}
      disabled={action.disabled || action.loading}
      aria-busy={action.loading || undefined}
      onClick={action.onClick}
      aria-label={action.ariaLabel || action.label}
      className={mergeClassNames(
        'paper-modal__header-action',
        action.danger && 'paper-modal__header-action--danger',
        action.buttonProps?.className,
      )}
    />
  );

  const buttonWithTooltip = (
    <Tooltip
      key={action.key}
      title={action.tooltip || action.label}
      placement="bottom"
      classNames={{ root: paperFloatingPanelClassNames.tooltip }}
    >
      {button}
    </Tooltip>
  );

  return action.wrapButton ? action.wrapButton(buttonWithTooltip) : buttonWithTooltip;
};

const PaperModalZIndexContext = createContext<number | null>(null);

export const PaperModal: React.FC<PaperModalProps> = ({
  open,
  title,
  subtitle,
  hideHeader = false,
  ariaLabel,
  shellHeight = 'measured',
  children,
  onBeforeClose,
  onClose,
  kind = 'detail',
  size = 'standard',
  width,
  fixedFooter = false,
  footer,
  headerActions = [],
  readonly = false,
  stackLevel = 1,
  className,
  bodyClassName,
  destroyOnHidden = true,
  maskClosable = true,
  keyboard = true,
  closeDisabled = false,
  dataTestId,
  zIndex,
  closeLabel = '关闭弹窗',
}) => {
  const resolvedAriaLabel = ariaLabel ?? (typeof title === 'string' ? title : (hideHeader ? '对话框' : undefined));
  const normalActions = useMemo(() => headerActions.filter((action) => !action.danger), [headerActions]);
  const dangerActions = useMemo(() => headerActions.filter((action) => action.danger), [headerActions]);
  const titleId = useId();
  const bodyScrollbar = useTransientScrollbar();
  const shellRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLElement | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeActivateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeMotionFrameRef = useRef<number | null>(null);
  const measureFrameRef = useRef<number | null>(null);
  const heightTransitionReadyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const parentZIndex = useContext(PaperModalZIndexContext);
  const triggerElementRef = useRef<HTMLElement | null>(null);
  const prevOpenRef = useRef(false);
  const wasPresentedRef = useRef(open);
  const pendingFocusRestoreRef = useRef(false);
  const isClosingRef = useRef(false);
  const [isPresented, setIsPresented] = useState(open);
  const [isClosing, setIsClosing] = useState(false);
  const [isCloseActive, setIsCloseActive] = useState(false);
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);
  const [isHeightTransitionReady, setIsHeightTransitionReady] = useState(false);

  const resolvedWidth = width ?? SIZE_WIDTH[size];
  const effectiveStackLevel: 1 | 2 = stackLevel === 2 || parentZIndex != null ? 2 : 1;
  const stackClass = effectiveStackLevel === 2 ? 'paper-modal--stack-top' : 'paper-modal--stack-base';
  const baseZIndex = zIndex ?? (effectiveStackLevel === 2 ? 1020 : 1000);
  const resolvedZIndex = parentZIndex != null
    ? Math.max(baseZIndex, parentZIndex + 100)
    : (zIndex ?? (effectiveStackLevel === 2 ? 1020 : undefined));
  const providedZIndex = resolvedZIndex ?? 1000;

  const clearCloseMotionFrame = useCallback(() => {
    if (closeMotionFrameRef.current != null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(closeMotionFrameRef.current);
      closeMotionFrameRef.current = null;
    }
  }, []);

  const clearMeasureFrame = useCallback(() => {
    if (measureFrameRef.current != null && typeof window !== 'undefined') {
      window.cancelAnimationFrame(measureFrameRef.current);
      measureFrameRef.current = null;
    }
  }, []);

  const clearHeightTransitionReadyTimer = useCallback(() => {
    if (heightTransitionReadyTimerRef.current) {
      clearTimeout(heightTransitionReadyTimerRef.current);
      heightTransitionReadyTimerRef.current = null;
    }
  }, []);

  const clearCloseMotionStyle = useCallback(() => {
    const modal = shellRef.current?.closest('.ant-modal') as HTMLElement | null;
    if (!modal) return;

    modal.style.removeProperty('opacity');
    modal.style.removeProperty('transform');
  }, []);

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (closeActivateTimerRef.current) {
      clearTimeout(closeActivateTimerRef.current);
      closeActivateTimerRef.current = null;
    }
    clearCloseMotionFrame();
  }, [clearCloseMotionFrame]);

  const prefersReducedMotion = useCallback(() => (
    typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  ), []);

  const measureShellHeight = useCallback(() => {
    if (typeof window === 'undefined' || shellHeight === 'fixed') return;

    const shell = shellRef.current;
    const header = headerRef.current;
    const body = bodyRef.current;
    if (!shell || !body) return;

    const footerElement = footerRef.current;
    const viewportLimit = Math.min(window.innerHeight * 0.86, 820);
    const { headerHeight, footerHeight, bodyNaturalHeight } = measureWithShellHeightUnlocked(shell, body, () => ({
      headerHeight: header ? getLayoutHeight(header) : 0,
      footerHeight: footerElement ? getLayoutHeight(footerElement) : 0,
      bodyNaturalHeight: getBodyNaturalHeight(body),
    }));
    const nextHeight = Math.ceil(Math.min(viewportLimit, headerHeight + bodyNaturalHeight + footerHeight));

    setMeasuredHeight((current) => {
      if (current === nextHeight) {
        return current;
      }

      return nextHeight;
    });
  }, [shellHeight]);

  const requestClose = useCallback(() => {
    if (closeDisabled || isClosingRef.current || !open) return;
    if (onBeforeClose && onBeforeClose() === false) return;
    onClose();
  }, [closeDisabled, onBeforeClose, onClose, open]);

  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;

    if (open) {
      if (!wasOpen && typeof document !== 'undefined') {
        const active = document.activeElement;
        triggerElementRef.current = active instanceof HTMLElement
          && active !== document.body
          && active !== document.documentElement
          ? active
          : null;
      }
      pendingFocusRestoreRef.current = false;
      isClosingRef.current = false;
      clearCloseTimer();
      clearCloseMotionStyle();
      setIsPresented(true);
      setIsClosing(false);
      setIsCloseActive(false);
      return;
    }

    if (!isPresented || isClosingRef.current) return;

    if (triggerElementRef.current) {
      pendingFocusRestoreRef.current = true;
    }

    const activeElement = typeof document !== 'undefined' ? document.activeElement : null;
    const focusInsideShell = Boolean(activeElement instanceof HTMLElement && shellRef.current?.contains(activeElement));
    if (focusInsideShell && activeElement instanceof HTMLElement) {
      activeElement.blur();
    }

    if (prefersReducedMotion()) {
      isClosingRef.current = false;
      clearCloseTimer();
      clearCloseMotionStyle();
      setIsClosing(false);
      setIsCloseActive(false);
      setIsPresented(false);
      return;
    }

    isClosingRef.current = true;
    setIsClosing(true);
    setIsCloseActive(false);
    clearCloseTimer();
    closeActivateTimerRef.current = setTimeout(() => {
      closeActivateTimerRef.current = null;
      setIsCloseActive(true);
    }, PAPER_MODAL_CLOSE_ACTIVATE_MS);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      isClosingRef.current = false;
      clearCloseMotionFrame();
      clearCloseMotionStyle();
      setIsPresented(false);
      setIsClosing(false);
      setIsCloseActive(false);
    }, PAPER_MODAL_CLOSE_MOTION_MS);
  }, [clearCloseMotionFrame, clearCloseMotionStyle, clearCloseTimer, isPresented, open, prefersReducedMotion]);

  useEffect(() => {
    if (!isCloseActive || prefersReducedMotion() || typeof window === 'undefined') return undefined;

    const modal = shellRef.current?.closest('.ant-modal') as HTMLElement | null;
    if (!modal) return undefined;

    const duration = 420;
    const startedAt = window.performance.now();

    const applyFrame = (now: number) => {
      const elapsed = Math.max(0, now - startedAt);
      const linearProgress = Math.min(1, elapsed / duration);
      const easedProgress = 1 - Math.pow(1 - linearProgress, 1.35);
      const opacity = Math.max(0, 1 - easedProgress);
      const scale = 1 - 0.018 * easedProgress;

      modal.style.setProperty('opacity', opacity.toFixed(4), 'important');
      modal.style.setProperty('transform', `translateZ(0) scale(${scale.toFixed(4)})`, 'important');

      if (linearProgress < 1) {
        closeMotionFrameRef.current = window.requestAnimationFrame(applyFrame);
      } else {
        closeMotionFrameRef.current = null;
      }
    };

    closeMotionFrameRef.current = window.requestAnimationFrame(applyFrame);

    return () => {
      clearCloseMotionFrame();
    };
  }, [clearCloseMotionFrame, isCloseActive, prefersReducedMotion]);

  const setShellRef = useCallback((node: HTMLElement | null) => {
    shellRef.current = node;
    if (node && open && isPresented) {
      const dialog = node.closest('[role="dialog"]');
      if (!dialog) return;
      if (hideHeader) {
        dialog.removeAttribute('aria-labelledby');
        if (resolvedAriaLabel) {
          dialog.setAttribute('aria-label', resolvedAriaLabel);
        }
      } else {
        dialog.removeAttribute('aria-label');
        dialog.setAttribute('aria-labelledby', titleId);
      }
    }
  }, [hideHeader, isPresented, open, resolvedAriaLabel, titleId]);

  useEffect(() => {
    if (!open || !isPresented) return undefined;

    const dialog = shellRef.current?.closest('[role="dialog"]');
    if (!dialog) return undefined;

    if (hideHeader) {
      dialog.removeAttribute('aria-labelledby');
      if (resolvedAriaLabel) {
        dialog.setAttribute('aria-label', resolvedAriaLabel);
      }
      return () => {
        if (resolvedAriaLabel && dialog.getAttribute('aria-label') === resolvedAriaLabel) {
          dialog.removeAttribute('aria-label');
        }
      };
    }

    dialog.setAttribute('aria-labelledby', titleId);

    return () => {
      if (dialog.getAttribute('aria-labelledby') === titleId) {
        dialog.removeAttribute('aria-labelledby');
      }
    };
  }, [hideHeader, isPresented, open, resolvedAriaLabel, titleId]);

  useEffect(() => {
    if (shellHeight === 'fixed') {
      clearMeasureFrame();
      clearHeightTransitionReadyTimer();
      setMeasuredHeight(null);
      setIsHeightTransitionReady(false);
      return undefined;
    }

    if (!isPresented || typeof window === 'undefined' || typeof ResizeObserver === 'undefined') {
      clearMeasureFrame();
      if (!isPresented || typeof ResizeObserver === 'undefined') {
        setMeasuredHeight(null);
      }
      return undefined;
    }

    if (isClosing) {
      clearMeasureFrame();
      return undefined;
    }

    let needsReobserve = false;
    const observer = new ResizeObserver(() => {
      if (isClosingRef.current) return;
      scheduleMeasure();
    });
    const observedElements = new WeakSet<Element>();
    const observeElement = (element: Element | null | undefined) => {
      if (!element || observedElements.has(element)) return;
      observedElements.add(element);
      observer.observe(element);
    };
    const observeBodyContents = () => {
      observeElement(headerRef.current);
      observeElement(footerRef.current);
      bodyRef.current?.childNodes.forEach((node) => {
        if (node instanceof Element) {
          observeElement(node);
        }
      });
    };
    const scheduleMeasure = () => {
      if (isClosingRef.current || measureFrameRef.current != null) return;
      measureFrameRef.current = window.requestAnimationFrame(() => {
        measureFrameRef.current = null;
        if (isClosingRef.current) return;
        if (needsReobserve) {
          needsReobserve = false;
          observeBodyContents();
        }
        measureShellHeight();
      });
    };
    const mutationObserver = new MutationObserver(() => {
      if (isClosingRef.current) return;
      needsReobserve = true;
      scheduleMeasure();
    });

    observeBodyContents();
    if (bodyRef.current) {
      mutationObserver.observe(bodyRef.current, { childList: true, subtree: true });
    }
    window.addEventListener('resize', scheduleMeasure);
    clearHeightTransitionReadyTimer();
    setIsHeightTransitionReady(false);
    heightTransitionReadyTimerRef.current = setTimeout(() => {
      heightTransitionReadyTimerRef.current = null;
      setIsHeightTransitionReady(true);
    }, PAPER_MODAL_INITIAL_HEIGHT_LOCK_MS);
    scheduleMeasure();

    return () => {
      window.removeEventListener('resize', scheduleMeasure);
      mutationObserver.disconnect();
      observer.disconnect();
      clearMeasureFrame();
      clearHeightTransitionReadyTimer();
    };
  }, [clearHeightTransitionReadyTimer, clearMeasureFrame, isClosing, isPresented, measureShellHeight, shellHeight]);

  useLayoutEffect(() => {
    if (!isPresented || isClosing || shellHeight === 'fixed' || typeof window === 'undefined') return;

    measureShellHeight();
  }, [isPresented, isClosing, open, measureShellHeight, shellHeight]);

  useEffect(() => {
    if (open) return undefined;

    setIsHeightTransitionReady(false);

    return undefined;
  }, [open]);

  useEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    if (isClosing || !open) {
      shell.setAttribute('inert', '');
    } else {
      shell.removeAttribute('inert');
    }
  }, [isClosing, open, isPresented]);

  useEffect(() => {
    const wasPresented = wasPresentedRef.current;
    wasPresentedRef.current = isPresented;

    if (!wasPresented || isPresented || open) return;
    if (!pendingFocusRestoreRef.current) return;

    const trigger = triggerElementRef.current;
    const shell = shellRef.current;
    pendingFocusRestoreRef.current = false;
    triggerElementRef.current = null;

    if (!trigger?.isConnected || typeof document === 'undefined') return;
    const active = document.activeElement;
    const modalWrap = shell?.closest('.ant-modal-wrap') ?? null;
    const canRestore = !active
      || active === document.body
      || active === document.documentElement
      || Boolean(shell && shell.contains(active))
      || Boolean(modalWrap && modalWrap.contains(active));
    if (canRestore) {
      trigger.focus();
    }
  }, [isPresented, open]);

  useEffect(() => () => {
    isClosingRef.current = false;
    clearCloseTimer();
    clearCloseMotionStyle();
    clearMeasureFrame();
    clearHeightTransitionReadyTimer();

    const shouldRestore = pendingFocusRestoreRef.current || prevOpenRef.current;
    const trigger = triggerElementRef.current;
    const shell = shellRef.current;
    const modalWrap = shell?.closest('.ant-modal-wrap') ?? null;
    pendingFocusRestoreRef.current = false;
    triggerElementRef.current = null;

    if (shouldRestore && trigger?.isConnected && typeof document !== 'undefined') {
      queueMicrotask(() => {
        if (!trigger.isConnected) return;
        const active = document.activeElement;
        const canRestore = !active
          || active === document.body
          || active === document.documentElement
          || Boolean(shell && shell.contains(active))
          || Boolean(modalWrap && modalWrap.contains(active));
        if (canRestore) {
          trigger.focus();
        }
      });
    }
  }, [clearCloseMotionStyle, clearCloseTimer, clearHeightTransitionReadyTimer, clearMeasureFrame]);

  const shellStyle: PaperModalShellStyle | undefined = shellHeight !== 'fixed' && measuredHeight
    ? { '--paper-modal-measured-height': `${measuredHeight}px`, height: `${measuredHeight}px` }
    : undefined;
  const antModalTransitionName = open ? PAPER_MODAL_MOTION_NAME : '';
  const isInteractiveBlocked = isClosing || !open;
  const blockClosingInteraction = useCallback((event: React.SyntheticEvent) => {
    if (!isInteractiveBlocked) return;
    event.preventDefault();
    event.stopPropagation();
  }, [isInteractiveBlocked]);

  return (
    <Modal
      open={isPresented}
      onCancel={requestClose}
      footer={null}
      title={null}
      width={resolvedWidth}
      centered
      destroyOnHidden={destroyOnHidden}
      focusable={{ focusTriggerAfterClose: false }}
      maskClosable={closeDisabled ? false : maskClosable}
      keyboard={closeDisabled || isClosing ? false : keyboard}
      closable={false}
      zIndex={resolvedZIndex}
      transitionName={antModalTransitionName}
      maskTransitionName=""
      wrapClassName={isClosing ? 'paper-modal-wrap--closing' : undefined}
      rootClassName="paper-modal-root"
      className={mergeClassNames(
        'paper-modal',
        'paper-modal--motion-stable',
        `paper-modal--${kind}`,
        `paper-modal--${size}`,
        fixedFooter && 'paper-modal--fixed-footer',
        hideHeader && 'paper-modal--frameless',
        shellHeight === 'fixed' && 'paper-modal--fixed-height',
        readonly && 'paper-modal--readonly',
        isClosing && 'paper-modal--closing',
        isCloseActive && 'paper-modal--close-active',
        stackClass,
        className,
      )}
      styles={{ body: { padding: 0 } }}
    >
      <section
        ref={setShellRef}
        className={mergeClassNames(
          'paper-modal__shell',
          fixedFooter && 'paper-modal__shell--fixed-footer',
          hideHeader && 'paper-modal__shell--frameless',
          shellHeight === 'fixed' && 'paper-modal__shell--fixed-height',
          isHeightTransitionReady && 'paper-modal__shell--height-transition-ready',
          isClosing && 'paper-modal__shell--closing',
          isCloseActive && 'paper-modal__shell--close-active',
        )}
        data-testid={dataTestId || 'paper-modal-shell'}
        style={shellStyle}
        aria-hidden={isInteractiveBlocked || undefined}
        onKeyDownCapture={isInteractiveBlocked ? blockClosingInteraction : undefined}
        onKeyUpCapture={isInteractiveBlocked ? blockClosingInteraction : undefined}
        onClickCapture={isInteractiveBlocked ? blockClosingInteraction : undefined}
      >
        {!hideHeader ? (
          <header ref={headerRef} className="paper-modal__header">
            <div className="paper-modal__title-group">
              <div id={titleId} className="paper-modal__title">{title}</div>
              {subtitle ? <div className="paper-modal__subtitle">{subtitle}</div> : null}
            </div>

            <div className="paper-modal__header-actions" aria-label="弹窗操作">
              {normalActions.map(renderHeaderAction)}
              {dangerActions.length > 0 ? <span className="paper-modal__danger-divider" aria-hidden="true" /> : null}
              {dangerActions.map(renderHeaderAction)}
              <Tooltip
                title={closeLabel}
                placement="bottom"
                classNames={{ root: paperFloatingPanelClassNames.tooltip }}
              >
                <DSGhostButton
                  size="md"
                  shape="rounded"
                  iconOnly
                  icon={<FigmaIcon name="close" size={14} />}
                  disabled={closeDisabled}
                  onClick={requestClose}
                  aria-label={closeLabel}
                  className="paper-modal__header-action paper-modal__header-action--close"
                />
              </Tooltip>
            </div>
          </header>
        ) : null}

        <div
          ref={bodyRef}
          className={mergeClassNames('paper-modal__body', bodyScrollbar.scrollbarClassName, bodyClassName)}
          onScroll={bodyScrollbar.handleScroll}
        >
          <PaperModalZIndexContext.Provider value={providedZIndex}>
            {children}
          </PaperModalZIndexContext.Provider>
        </div>

        {fixedFooter && footer ? <footer ref={footerRef} className="paper-modal__footer">{footer}</footer> : null}
      </section>
    </Modal>
  );
};

export default PaperModal;

import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button, Modal, Tooltip } from 'antd';
import { CloseOutlined } from '@ant-design/icons';
import type { ButtonProps } from 'antd';
import { greenhouseModalFloatingPanelClassNames } from './greenhouseModalDecor';
import './GreenhouseModal.css';

export type GreenhouseModalKind = 'form' | 'detail' | 'recycle';
export type GreenhouseModalSize = 'compact' | 'standard' | 'wide';
export type GreenhouseModalDecorLevel = 'none' | 'soft' | 'medium';

export interface GreenhouseModalAction {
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
  buttonProps?: Omit<ButtonProps, 'children' | 'icon' | 'onClick' | 'danger' | 'disabled' | 'loading' | 'aria-label'>;
}

export interface GreenhouseModalProps {
  open: boolean;
  title: React.ReactNode;
  subtitle?: React.ReactNode;
  children: React.ReactNode;
  onClose: () => void;
  kind?: GreenhouseModalKind;
  size?: GreenhouseModalSize;
  width?: number | string;
  fixedFooter?: boolean;
  footer?: React.ReactNode;
  headerActions?: GreenhouseModalAction[];
  decorLevel?: GreenhouseModalDecorLevel;
  readonly?: boolean;
  stackLevel?: 1 | 2;
  className?: string;
  bodyClassName?: string;
  destroyOnHidden?: boolean;
  maskClosable?: boolean;
  keyboard?: boolean;
  dataTestId?: string;
  zIndex?: number;
  closeLabel?: string;
}

const SIZE_WIDTH: Record<GreenhouseModalSize, number> = {
  compact: 680,
  standard: 760,
  wide: 920,
};

const GREENHOUSE_MODAL_MOTION_NAME = 'greenhouse-modal-motion';
const GREENHOUSE_MODAL_RIPPLE_DURATION_MS = 720;
const GREENHOUSE_MODAL_CLOSE_ACTIVATE_MS = 40;
const GREENHOUSE_MODAL_CLOSE_MOTION_MS = 560;
const GREENHOUSE_MODAL_INITIAL_HEIGHT_LOCK_MS = 420;

interface GreenhouseModalRipple {
  id: number;
  x: number;
  y: number;
  danger: boolean;
}

type GreenhouseModalShellStyle = React.CSSProperties & {
  '--greenhouse-modal-measured-height'?: string;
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
  const previousMeasuredHeight = shell.style.getPropertyValue('--greenhouse-modal-measured-height');
  const previousTransition = shell.style.transition;
  const previousBodyOverflow = body.style.overflow;

  shell.style.transition = 'none';
  shell.style.height = 'auto';
  shell.style.setProperty('--greenhouse-modal-measured-height', 'auto');
  body.style.overflow = 'visible';

  try {
    return measure();
  } finally {
    shell.style.height = previousHeight;
    if (previousMeasuredHeight) {
      shell.style.setProperty('--greenhouse-modal-measured-height', previousMeasuredHeight);
    } else {
      shell.style.removeProperty('--greenhouse-modal-measured-height');
    }
    shell.style.transition = previousTransition;
    body.style.overflow = previousBodyOverflow;
  }
};

const mergeClassNames = (...values: Array<string | false | null | undefined>) =>
  values.filter(Boolean).join(' ');

const renderHeaderAction = (action: GreenhouseModalAction) => {
  const button = (
    <Button
      key={action.key}
      {...action.buttonProps}
      type="text"
      shape="circle"
      icon={action.icon}
      danger={action.danger}
      disabled={action.disabled}
      loading={action.loading}
      onClick={action.onClick}
      aria-label={action.ariaLabel || action.label}
      className={mergeClassNames(
        'greenhouse-modal__header-action',
        action.danger && 'greenhouse-modal__header-action--danger',
        action.buttonProps?.className,
      )}
    />
  );

  const buttonWithTooltip = (
    <Tooltip
      key={action.key}
      title={action.tooltip || action.label}
      placement="bottom"
      classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}
    >
      {button}
    </Tooltip>
  );

  return action.wrapButton ? action.wrapButton(buttonWithTooltip) : buttonWithTooltip;
};

const GreenhouseModal: React.FC<GreenhouseModalProps> = ({
  open,
  title,
  subtitle,
  children,
  onClose,
  kind = 'detail',
  size = 'standard',
  width,
  fixedFooter = false,
  footer,
  headerActions = [],
  decorLevel = 'medium',
  readonly = false,
  stackLevel = 1,
  className,
  bodyClassName,
  destroyOnHidden = true,
  maskClosable = true,
  keyboard = true,
  dataTestId,
  zIndex,
  closeLabel = '关闭弹窗',
}) => {
  const normalActions = useMemo(() => headerActions.filter((action) => !action.danger), [headerActions]);
  const dangerActions = useMemo(() => headerActions.filter((action) => action.danger), [headerActions]);
  const titleId = useId();
  const shellRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const footerRef = useRef<HTMLElement | null>(null);
  const rippleIdRef = useRef(0);
  const rippleTimersRef = useRef<Array<ReturnType<typeof setTimeout>>>([]);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeActivateTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeMotionFrameRef = useRef<number | null>(null);
  const measureFrameRef = useRef<number | null>(null);
  const heightTransitionReadyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [ripples, setRipples] = useState<GreenhouseModalRipple[]>([]);
  const [isPresented, setIsPresented] = useState(open);
  const [isClosing, setIsClosing] = useState(false);
  const [isCloseActive, setIsCloseActive] = useState(false);
  const [measuredHeight, setMeasuredHeight] = useState<number | null>(null);
  const [isHeightTransitionReady, setIsHeightTransitionReady] = useState(false);

  const resolvedWidth = width ?? SIZE_WIDTH[size];
  const stackClass = stackLevel === 2 ? 'greenhouse-modal--stack-top' : 'greenhouse-modal--stack-base';

  const clearRippleTimers = useCallback(() => {
    rippleTimersRef.current.forEach((timer) => clearTimeout(timer));
    rippleTimersRef.current = [];
  }, []);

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
    if (typeof window === 'undefined') return;

    const shell = shellRef.current;
    const header = headerRef.current;
    const body = bodyRef.current;
    if (!shell || !header || !body) return;

    const footerElement = footerRef.current;
    const viewportLimit = Math.min(window.innerHeight * 0.86, 820);
    const { headerHeight, footerHeight, bodyNaturalHeight } = measureWithShellHeightUnlocked(shell, body, () => ({
      headerHeight: getLayoutHeight(header),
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
  }, []);

  const requestClose = useCallback(() => {
    if (isClosing) return;

    if (prefersReducedMotion()) {
      clearCloseTimer();
      setIsClosing(false);
      setIsCloseActive(false);
      onClose();
      return;
    }

    setIsPresented(true);
    setIsClosing(true);
    setIsCloseActive(false);
    clearCloseTimer();
    closeActivateTimerRef.current = setTimeout(() => {
      closeActivateTimerRef.current = null;
      setIsCloseActive(true);
    }, GREENHOUSE_MODAL_CLOSE_ACTIVATE_MS);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      clearCloseMotionFrame();
      clearCloseMotionStyle();
      onClose();
      setIsPresented(false);
      setIsClosing(false);
      setIsCloseActive(false);
    }, GREENHOUSE_MODAL_CLOSE_MOTION_MS);
  }, [clearCloseTimer, isClosing, onClose, prefersReducedMotion]);

  const handleRipplePointerDown = useCallback((event: React.PointerEvent<HTMLElement>) => {
    if (prefersReducedMotion()) {
      return;
    }

    const shell = shellRef.current;
    const target = event.target as Element | null;
    if (!shell || !target || !shell.contains(target)) return;

    const interactiveTarget = target.closest(
      [
        '.greenhouse-modal__header-action',
        '.greenhouse-modal__shell button',
        '.greenhouse-modal__footer .ant-btn',
        '.greenhouse-modal__shell .ant-btn',
        '.greenhouse-modal__shell .ant-input',
        '.greenhouse-modal__shell textarea',
        '.greenhouse-modal__shell input',
        '.greenhouse-modal__shell .ant-select-selector',
        '.greenhouse-modal__shell .ant-picker',
        '.greenhouse-modal__shell .ant-input-number',
        '.greenhouse-modal__shell .markdown-editor-container',
        '.greenhouse-modal__shell .block-editor-container',
        '.greenhouse-modal__shell [contenteditable="true"]',
        '.greenhouse-modal__shell [role="button"]',
      ].join(', '),
    );
    if (!interactiveTarget) return;

    const shellRect = shell.getBoundingClientRect();
    const id = rippleIdRef.current + 1;
    rippleIdRef.current = id;
    const danger = Boolean(
      target.closest(
        '.greenhouse-modal__header-action--danger, .ant-btn-dangerous, .task-edit-greenhouse-form__delete',
      ),
    );
    const ripple = {
      id,
      x: event.clientX - shellRect.left,
      y: event.clientY - shellRect.top,
      danger,
    };

    setRipples((current) => [...current.slice(-5), ripple]);
    const timer = setTimeout(() => {
      setRipples((current) => current.filter((item) => item.id !== id));
      rippleTimersRef.current = rippleTimersRef.current.filter((item) => item !== timer);
    }, GREENHOUSE_MODAL_RIPPLE_DURATION_MS);
    rippleTimersRef.current.push(timer);
  }, [prefersReducedMotion]);

  useEffect(() => {
    if (open) {
      if (isClosing && closeTimerRef.current) return;

      clearCloseTimer();
      clearCloseMotionStyle();
      setIsPresented(true);
      setIsClosing(false);
      setIsCloseActive(false);
      return;
    }

    if (!isPresented || isClosing) return;

    if (prefersReducedMotion()) {
      setIsClosing(false);
      setIsCloseActive(false);
      setIsPresented(false);
      return;
    }

    setIsClosing(true);
    setIsCloseActive(false);
    clearCloseTimer();
    closeActivateTimerRef.current = setTimeout(() => {
      closeActivateTimerRef.current = null;
      setIsCloseActive(true);
    }, GREENHOUSE_MODAL_CLOSE_ACTIVATE_MS);
    closeTimerRef.current = setTimeout(() => {
      closeTimerRef.current = null;
      clearCloseMotionFrame();
      clearCloseMotionStyle();
      setIsPresented(false);
      setIsClosing(false);
      setIsCloseActive(false);
    }, GREENHOUSE_MODAL_CLOSE_MOTION_MS);
  }, [clearCloseMotionStyle, clearCloseTimer, isClosing, isPresented, open, prefersReducedMotion]);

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

  useEffect(() => {
    if (!open) return undefined;

    const dialog = shellRef.current?.closest('[role="dialog"]');
    if (!dialog) return undefined;

    dialog.setAttribute('aria-labelledby', titleId);

    return () => {
      if (dialog.getAttribute('aria-labelledby') === titleId) {
        dialog.removeAttribute('aria-labelledby');
      }
    };
  }, [open, titleId]);

  useEffect(() => {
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

    const scheduleMeasure = () => {
      clearMeasureFrame();
      measureFrameRef.current = window.requestAnimationFrame(() => {
        measureFrameRef.current = null;
        measureShellHeight();
      });
    };

    const observer = new ResizeObserver(scheduleMeasure);
    const observedElements = new WeakSet<Element>();
    const observeElement = (element: Element | null | undefined) => {
      if (!element || observedElements.has(element)) return;
      observedElements.add(element);
      observer.observe(element);
    };
    const observeBodyContents = () => {
      observeElement(headerRef.current);
      observeElement(bodyRef.current);
      observeElement(footerRef.current);
      bodyRef.current?.childNodes.forEach((node) => {
        if (node instanceof Element) {
          observeElement(node);
        }
      });
    };
    const mutationObserver = new MutationObserver(() => {
      observeBodyContents();
      scheduleMeasure();
    });

    observeBodyContents();
    if (bodyRef.current) {
      mutationObserver.observe(bodyRef.current, { childList: true, subtree: true });
    }
    clearHeightTransitionReadyTimer();
    setIsHeightTransitionReady(false);
    heightTransitionReadyTimerRef.current = setTimeout(() => {
      heightTransitionReadyTimerRef.current = null;
      setIsHeightTransitionReady(true);
    }, GREENHOUSE_MODAL_INITIAL_HEIGHT_LOCK_MS);
    scheduleMeasure();

    return () => {
      mutationObserver.disconnect();
      observer.disconnect();
      clearMeasureFrame();
      clearHeightTransitionReadyTimer();
    };
  }, [clearHeightTransitionReadyTimer, clearMeasureFrame, isClosing, isPresented, measureShellHeight]);

  useLayoutEffect(() => {
    if (!isPresented || isClosing || typeof window === 'undefined') return;

    measureShellHeight();
  });

  useEffect(() => {
    if (open) return undefined;

    clearRippleTimers();
    setRipples([]);
    setIsHeightTransitionReady(false);

    return undefined;
  }, [clearRippleTimers, open]);

  useEffect(() => () => {
    clearRippleTimers();
    clearCloseTimer();
    clearCloseMotionStyle();
    clearMeasureFrame();
    clearHeightTransitionReadyTimer();
  }, [clearCloseMotionStyle, clearCloseTimer, clearHeightTransitionReadyTimer, clearMeasureFrame, clearRippleTimers]);

  const shellStyle: GreenhouseModalShellStyle | undefined = measuredHeight
    ? { '--greenhouse-modal-measured-height': `${measuredHeight}px`, height: `${measuredHeight}px` }
    : undefined;
  const antModalTransitionName = open ? GREENHOUSE_MODAL_MOTION_NAME : '';

  return (
    <Modal
      open={isPresented}
      onCancel={requestClose}
      footer={null}
      title={null}
      width={resolvedWidth}
      centered
      destroyOnHidden={destroyOnHidden}
      maskClosable={maskClosable}
      keyboard={keyboard}
      closable={false}
      zIndex={zIndex}
      transitionName={antModalTransitionName}
      maskTransitionName=""
      rootClassName="greenhouse-modal-root"
      className={mergeClassNames(
        'greenhouse-modal',
        'greenhouse-modal--motion-stable',
        `greenhouse-modal--${kind}`,
        `greenhouse-modal--${size}`,
        `greenhouse-modal--decor-${decorLevel}`,
        fixedFooter && 'greenhouse-modal--fixed-footer',
        readonly && 'greenhouse-modal--readonly',
        isClosing && 'greenhouse-modal--closing',
        isCloseActive && 'greenhouse-modal--close-active',
        stackClass,
        className,
      )}
      styles={{ body: { padding: 0 } }}
    >
      <section
        ref={shellRef}
        className={mergeClassNames(
          'greenhouse-modal__shell',
          isHeightTransitionReady && 'greenhouse-modal__shell--height-transition-ready',
          isClosing && 'greenhouse-modal__shell--closing',
          isCloseActive && 'greenhouse-modal__shell--close-active',
        )}
        data-testid={dataTestId || 'greenhouse-modal-shell'}
        onPointerDownCapture={handleRipplePointerDown}
        style={shellStyle}
      >
        <div className="greenhouse-modal__texture" aria-hidden="true" />
        <div className="greenhouse-modal__mist-layer" aria-hidden="true" />
        <div className="greenhouse-modal__specular-layer" aria-hidden="true" />
        <div className="greenhouse-modal__condensation-layer" aria-hidden="true" />
        <div className="greenhouse-modal__ripple-surface" aria-hidden="true">
          {ripples.map((ripple) => (
            <span
              key={ripple.id}
              className={mergeClassNames(
                'greenhouse-modal__ripple',
                ripple.danger && 'greenhouse-modal__ripple--danger',
              )}
              style={{ left: `${ripple.x}px`, top: `${ripple.y}px` }}
            />
          ))}
        </div>
        <div className="greenhouse-modal__vine greenhouse-modal__vine--top-left" aria-hidden="true" />
        <div className="greenhouse-modal__vine greenhouse-modal__vine--bottom-right" aria-hidden="true" />

        <header ref={headerRef} className="greenhouse-modal__header">
          <div className="greenhouse-modal__title-group">
            <div id={titleId} className="greenhouse-modal__title">{title}</div>
            {subtitle ? <div className="greenhouse-modal__subtitle">{subtitle}</div> : null}
          </div>

          <div className="greenhouse-modal__header-actions" aria-label="弹窗操作">
            {normalActions.map(renderHeaderAction)}
            {dangerActions.length > 0 ? <span className="greenhouse-modal__danger-divider" aria-hidden="true" /> : null}
            {dangerActions.map(renderHeaderAction)}
            <Tooltip
              title={closeLabel}
              placement="bottom"
              classNames={{ root: greenhouseModalFloatingPanelClassNames.tooltip }}
            >
              <Button
                type="text"
                shape="circle"
                icon={<CloseOutlined />}
                onClick={requestClose}
                aria-label={closeLabel}
                className="greenhouse-modal__header-action greenhouse-modal__header-action--close"
              />
            </Tooltip>
          </div>
        </header>

        <div ref={bodyRef} className={mergeClassNames('greenhouse-modal__body transient-scrollbars', bodyClassName)}>
          {children}
        </div>

        {fixedFooter && footer ? <footer ref={footerRef} className="greenhouse-modal__footer">{footer}</footer> : null}
      </section>
    </Modal>
  );
};

export default GreenhouseModal;

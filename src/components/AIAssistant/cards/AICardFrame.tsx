import type { HTMLAttributes, ReactNode } from 'react';
import {
  DSTag,
  FigmaIcon,
  type DSTagColor,
  type FigmaIconName,
} from '../../design-system';
import { getAICardStateMeta, type AICardState } from './cardStateTypes';
import './AICardFrame.css';

export type AICardFrameVariant = 'default' | 'receipt' | 'embedded';
export type AICardNoticeTone = 'neutral' | 'info' | 'accent' | 'success' | 'warn' | 'danger';

const DEFAULT_ICON_BY_STATE: Readonly<Record<AICardState, FigmaIconName>> = {
  pending: 'clock-circle',
  running: 'loader',
  succeeded: 'check-circle',
  partial: 'warning',
  failed: 'close-circle',
  conflict: 'refresh',
  superseded: 'history',
  expired: 'clock-circle',
  cancelled: 'close-circle',
  undone: 'undo',
};

const DEFAULT_ICON_BY_NOTICE_TONE: Readonly<Record<AICardNoticeTone, FigmaIconName>> = {
  neutral: 'info',
  info: 'info',
  accent: 'sparkle',
  success: 'check-circle',
  warn: 'warning',
  danger: 'close-circle',
};

const renderIconSlot = (
  icon: FigmaIconName | ReactNode | undefined,
  size: number,
  spin = false,
): ReactNode => {
  if (icon === undefined || icon === null) {
    return null;
  }
  if (typeof icon === 'string') {
    return <FigmaIcon name={icon as FigmaIconName} size={size} spin={spin} />;
  }
  return icon;
};

export interface AICardFrameProps extends HTMLAttributes<HTMLElement> {
  state?: AICardState;
  variant?: AICardFrameVariant;
  testId?: string;
  children: ReactNode;
}

export const AICardFrame = ({
  state = 'pending',
  variant = 'default',
  testId,
  className,
  children,
  ...rest
}: AICardFrameProps) => (
  <section
    className={['ai-card-frame', className].filter(Boolean).join(' ')}
    data-card-state={state}
    data-card-variant={variant}
    data-testid={testId}
    {...rest}
  >
    {children}
  </section>
);

export interface AICardHeaderProps {
  icon?: FigmaIconName | ReactNode;
  title: ReactNode;
  subtitle?: ReactNode;
  state?: AICardState;
  badgeLabel?: string;
  badgeColor?: DSTagColor;
  badgeIcon?: FigmaIconName | ReactNode;
  hideBadge?: boolean;
  extra?: ReactNode;
  className?: string;
}

export const AICardHeader = ({
  icon,
  title,
  subtitle,
  state,
  badgeLabel,
  badgeColor,
  badgeIcon,
  hideBadge = false,
  extra,
  className,
}: AICardHeaderProps) => {
  const meta = state ? getAICardStateMeta(state) : null;
  const resolvedIcon = icon ?? (state ? DEFAULT_ICON_BY_STATE[state] : undefined);
  const resolvedBadgeLabel = badgeLabel ?? meta?.label;
  const resolvedBadgeColor = badgeColor ?? meta?.tagColor ?? 'grey';
  const showBadge = !hideBadge && Boolean(resolvedBadgeLabel);

  return (
    <header className={['ai-card-frame__header', className].filter(Boolean).join(' ')}>
      <div className="ai-card-frame__heading">
        {resolvedIcon ? (
          <span className="ai-card-frame__icon" aria-hidden="true">
            {renderIconSlot(resolvedIcon, 15, state === 'running' && icon === undefined)}
          </span>
        ) : null}
        <div className="ai-card-frame__titles">
          <div className="ai-card-frame__title">{title}</div>
          {subtitle ? <div className="ai-card-frame__subtitle">{subtitle}</div> : null}
        </div>
      </div>
      {(showBadge || extra) ? (
        <div className="ai-card-frame__meta">
          {showBadge ? (
            <DSTag color={resolvedBadgeColor} size="sm" icon={badgeIcon}>
              {resolvedBadgeLabel}
            </DSTag>
          ) : null}
          {extra}
        </div>
      ) : null}
    </header>
  );
};

export interface AICardNoticeProps {
  tone?: AICardNoticeTone;
  icon?: FigmaIconName | ReactNode;
  actions?: ReactNode;
  role?: 'status' | 'alert' | 'note';
  className?: string;
  testId?: string;
  children: ReactNode;
}

export const AICardNotice = ({
  tone = 'neutral',
  icon,
  actions,
  role,
  className,
  testId,
  children,
}: AICardNoticeProps) => {
  const resolvedRole = role ?? (tone === 'danger' ? 'alert' : 'status');
  const resolvedIcon = icon ?? DEFAULT_ICON_BY_NOTICE_TONE[tone];

  return (
    <div
      className={['ai-card-frame__notice', className].filter(Boolean).join(' ')}
      data-tone={tone}
      data-testid={testId}
      role={resolvedRole}
    >
      <div className="ai-card-frame__notice-main">
        {resolvedIcon ? (
          <span className="ai-card-frame__notice-icon" aria-hidden="true">
            {renderIconSlot(resolvedIcon, 14)}
          </span>
        ) : null}
        <div className="ai-card-frame__notice-content">{children}</div>
      </div>
      {actions ? <div className="ai-card-frame__notice-actions">{actions}</div> : null}
    </div>
  );
};

export interface AICardBodyProps extends HTMLAttributes<HTMLDivElement> {
  dense?: boolean;
  children: ReactNode;
}

export const AICardBody = ({
  dense = false,
  className,
  children,
  ...rest
}: AICardBodyProps) => (
  <div
    className={['ai-card-frame__body', dense ? 'ai-card-frame__body--dense' : '', className]
      .filter(Boolean)
      .join(' ')}
    {...rest}
  >
    {children}
  </div>
);

export interface AICardFooterProps {
  primary?: ReactNode;
  secondary?: ReactNode;
  trailing?: ReactNode;
  className?: string;
  children?: ReactNode;
}

export const AICardFooter = ({
  primary,
  secondary,
  trailing,
  className,
  children,
}: AICardFooterProps) => {
  if (children !== undefined) {
    return (
      <footer className={['ai-card-frame__footer', className].filter(Boolean).join(' ')}>
        {children}
      </footer>
    );
  }
  return (
    <footer className={['ai-card-frame__footer', className].filter(Boolean).join(' ')}>
      {(primary || secondary) ? (
        <div className="ai-card-frame__footer-group">
          {primary}
          {secondary}
        </div>
      ) : null}
      {trailing ? (
        <div className="ai-card-frame__footer-group ai-card-frame__footer-group--trailing">
          {trailing}
        </div>
      ) : null}
    </footer>
  );
};

export interface AICardReceiptProps extends HTMLAttributes<HTMLDivElement> {
  state: AICardState;
  icon?: FigmaIconName | ReactNode;
  label?: ReactNode;
  badgeLabel?: string;
  badgeColor?: DSTagColor;
  meta?: ReactNode;
  actions?: ReactNode;
  testId?: string;
}

export const AICardReceipt = ({
  state,
  icon,
  label,
  badgeLabel,
  badgeColor,
  meta,
  actions,
  className,
  testId,
  ...rest
}: AICardReceiptProps) => {
  const stateMeta = getAICardStateMeta(state);
  const resolvedIcon = icon ?? DEFAULT_ICON_BY_STATE[state];
  const resolvedLabel = label ?? stateMeta.label;
  const resolvedBadgeLabel = badgeLabel ?? stateMeta.label;
  const resolvedBadgeColor = badgeColor ?? stateMeta.tagColor;

  return (
    <div
      className={['ai-card-receipt', className].filter(Boolean).join(' ')}
      data-card-state={state}
      data-testid={testId}
      {...rest}
    >
      <div className="ai-card-receipt__main">
        {resolvedIcon ? (
          <span className="ai-card-receipt__icon" aria-hidden="true">
            {renderIconSlot(resolvedIcon, 14, state === 'running' && icon === undefined)}
          </span>
        ) : null}
        <span className="ai-card-receipt__label">{resolvedLabel}</span>
        {meta ? <span className="ai-card-receipt__meta">{meta}</span> : null}
      </div>
      <div className="ai-card-receipt__trailing">
        <DSTag color={resolvedBadgeColor} size="sm">
          {resolvedBadgeLabel}
        </DSTag>
        {actions}
      </div>
    </div>
  );
};

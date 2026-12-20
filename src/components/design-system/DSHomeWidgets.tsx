import React from 'react';
import { FigmaIcon } from './FigmaIcon';
import './design-system.css';

export interface DSTimeDividerProps {
  start?: React.ReactNode;
  end?: React.ReactNode;
  size?: number;
  tone?: 'default' | 'muted';
  className?: string;
  'aria-label'?: string;
  'data-testid'?: string;
}

/** 对应 Figma 组件库 `TimeDivider`（如 08:30 | 09:00） */
export const DSTimeDivider: React.FC<DSTimeDividerProps> = ({
  start,
  end,
  size = 14,
  tone = 'default',
  className,
  'aria-label': ariaLabel,
  'data-testid': dataTestId,
}) => {
  const classes = [
    'lm-ds-time-divider',
    tone === 'muted' ? 'lm-ds-time-divider--muted' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  if (start === undefined && end === undefined) {
    return (
      <span
        className={classes}
        aria-label={ariaLabel}
        role={ariaLabel ? 'img' : undefined}
        data-testid={dataTestId}
      >
        <FigmaIcon name="time-divider" size={size} />
      </span>
    );
  }

  return (
    <span
      className={classes}
      aria-label={ariaLabel}
      data-testid={dataTestId}
      role={ariaLabel ? 'img' : undefined}
    >
      <span className="lm-ds-time-divider__value">{start}</span>
      <FigmaIcon name="time-divider" size={size} />
      <span className="lm-ds-time-divider__value">{end}</span>
    </span>
  );
};

export interface DSCalendarWeekProps {
  label?: React.ReactNode;
  size?: number;
  tone?: 'default' | 'muted';
  className?: string;
  'aria-label'?: string;
  'data-testid'?: string;
}

/** 对应 Figma 组件库 `Calendar_week` */
export const DSCalendarWeek: React.FC<DSCalendarWeekProps> = ({
  label,
  size = 20,
  tone = 'default',
  className,
  'aria-label': ariaLabel,
  'data-testid': dataTestId,
}) => (
  <span
    className={[
      'lm-ds-calendar-week',
      tone === 'muted' ? 'lm-ds-calendar-week--muted' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ')}
    aria-label={ariaLabel}
    role={ariaLabel && (label === undefined || label === null) ? 'img' : undefined}
    data-testid={dataTestId}
  >
    <FigmaIcon name="calendar-week-illustration" size={size} />
    {label !== undefined && label !== null ? (
      <span className="lm-ds-calendar-week__label">{label}</span>
    ) : null}
  </span>
);

export interface DSFocusIndicatorProps {
  filled?: boolean;
  /** `filled` 的业务语义别名，便于页面按「今天是否已有专注记录」传值 */
  active?: boolean;
  size?: number;
  label?: React.ReactNode;
  className?: string;
  'aria-label'?: string;
  'data-testid'?: string;
}

/** 对应 Figma 组件库 `Focus`（Filled=On|Off） */
export const DSFocusIndicator: React.FC<DSFocusIndicatorProps> = ({
  filled = true,
  active,
  size = 16,
  label,
  className,
  'aria-label': ariaLabel,
  'data-testid': dataTestId,
}) => {
  const isOn = active === undefined ? filled : active;

  return (
    <span
      className={[
        'lm-ds-focus-indicator',
        isOn ? 'lm-ds-focus-indicator--filled' : 'lm-ds-focus-indicator--idle',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      data-filled={isOn ? 'true' : 'false'}
      data-testid={dataTestId}
    >
      <FigmaIcon name="focus-indicator" size={size} aria-label={ariaLabel} />
      {label !== undefined && label !== null ? (
        <span className="lm-ds-focus-indicator__label">{label}</span>
      ) : null}
    </span>
  );
};

export interface DSWeeklySummaryCardProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  title: string;
  subtitle?: string;
  size?: number;
}

/** 对应 Figma 组件库 `WeeklySummary` */
export const DSWeeklySummaryCard: React.FC<DSWeeklySummaryCardProps> = ({
  title,
  subtitle,
  size = 22,
  className,
  type = 'button',
  ...rest
}) => (
  <button
    type={type}
    className={['lm-ds-weekly-card', className].filter(Boolean).join(' ')}
    {...rest}
  >
    <FigmaIcon name="weekly-summary-illustration" size={size} />
    <span className="lm-ds-weekly-card__meta">
      <span className="lm-ds-weekly-card__title">{title}</span>
      {subtitle ? <span className="lm-ds-weekly-card__subtitle">{subtitle}</span> : null}
    </span>
  </button>
);

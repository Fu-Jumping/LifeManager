import React from 'react';
import { FigmaIcon } from './FigmaIcon';
import './design-system.css';

export interface DSTimeDividerProps {
  start?: React.ReactNode;
  end?: React.ReactNode;
  className?: string;
}

/** 对应 Figma 组件库 `TimeDivider`（如 08:30 | 09:00） */
export const DSTimeDivider: React.FC<DSTimeDividerProps> = ({ start, end, className }) => {
  if (start === undefined && end === undefined) {
    return (
      <span className={['lm-ds-time-divider', className].filter(Boolean).join(' ')}>
        <FigmaIcon name="time-divider" size={14} />
      </span>
    );
  }
  return (
    <span className={['lm-ds-time-divider', className].filter(Boolean).join(' ')}>
      <span>{start}</span>
      <FigmaIcon name="time-divider" size={14} />
      <span>{end}</span>
    </span>
  );
};

export interface DSCalendarWeekProps {
  label?: React.ReactNode;
  size?: number;
  className?: string;
}

/** 对应 Figma 组件库 `Calendar_week` */
export const DSCalendarWeek: React.FC<DSCalendarWeekProps> = ({
  label,
  size = 20,
  className,
}) => (
  <span className={['lm-ds-calendar-week', className].filter(Boolean).join(' ')}>
    <FigmaIcon name="calendar-week-illustration" size={size} />
    {label !== undefined && label !== null ? <span>{label}</span> : null}
  </span>
);

export interface DSFocusIndicatorProps {
  filled?: boolean;
  size?: number;
  className?: string;
  'aria-label'?: string;
}

/** 对应 Figma 组件库 `Focus`（Filled=On|Off） */
export const DSFocusIndicator: React.FC<DSFocusIndicatorProps> = ({
  filled = true,
  size = 16,
  className,
  'aria-label': ariaLabel,
}) => (
  <span
    className={[
      'lm-ds-focus-indicator',
      filled ? 'lm-ds-focus-indicator--filled' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ')}
    data-filled={filled ? 'true' : 'false'}
  >
    <FigmaIcon name="focus-indicator" size={size} aria-label={ariaLabel} />
  </span>
);

export interface DSWeeklySummaryCardProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  title: string;
  subtitle?: string;
}

/** 对应 Figma 组件库 `WeeklySummary` */
export const DSWeeklySummaryCard: React.FC<DSWeeklySummaryCardProps> = ({
  title,
  subtitle,
  className,
  type = 'button',
  ...rest
}) => (
  <button
    type={type}
    className={['lm-ds-weekly-card', className].filter(Boolean).join(' ')}
    {...rest}
  >
    <FigmaIcon name="weekly-summary-illustration" size={22} />
    <span className="lm-ds-weekly-card__meta">
      <span className="lm-ds-weekly-card__title">{title}</span>
      {subtitle ? <span className="lm-ds-weekly-card__subtitle">{subtitle}</span> : null}
    </span>
  </button>
);

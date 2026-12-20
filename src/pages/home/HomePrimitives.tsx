import React from 'react';

import { DSCheckmark } from '../../components/design-system';
import type { HomeDuration as HomeDurationValue } from './homeModel';

export const HomeDuration: React.FC<{
  value: HomeDurationValue;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}> = ({ value, size = 'md', className }) => (
  <span className={`lm-home-duration lm-home-duration--${size}${className ? ` ${className}` : ''}`}>
    {value.parts.map((part, index) => (
      <span key={`${part.text}-${index}`} className={part.unit ? 'is-unit' : undefined}>
        {part.text}
      </span>
    ))}
  </span>
);

export const HomeCheckbox: React.FC<{
  checked: boolean;
  label: string;
  onChange: () => void;
  testId?: string;
  disabled?: boolean;
}> = ({ checked, label, onChange, testId, disabled = false }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={checked}
    aria-label={label}
    data-testid={testId}
    disabled={disabled}
    className={`lm-home-check${checked ? ' is-checked' : ''}`}
    onClick={(event) => {
      event.stopPropagation();
      if (disabled) return;
      onChange();
    }}
  >
    <DSCheckmark checked={checked} />
  </button>
);

export const HomePill: React.FC<{
  label: string;
  icon?: string;
  variant?: 'outline' | 'soft' | 'plain';
  onClick?: () => void;
  ariaLabel?: string;
  testId?: string;
  disabled?: boolean;
}> = ({ label, icon, variant = 'outline', onClick, ariaLabel, testId, disabled }) => (
  <button
    type="button"
    className={`lm-home-pill lm-home-pill--${variant}`}
    onClick={(event) => {
      event.stopPropagation();
      onClick?.();
    }}
    aria-label={ariaLabel ?? label}
    data-testid={testId}
    disabled={disabled}
  >
    {icon ? (
      <span
        className="lm-home-pill__icon"
        style={{
          WebkitMaskImage: `url("${icon}")`,
          maskImage: `url("${icon}")`,
        }}
        aria-hidden="true"
      />
    ) : null}
    <span>{label}</span>
  </button>
);

export const HomeEmpty: React.FC<{
  title: string;
  actionLabel?: string;
  onAction?: () => void;
  testId?: string;
}> = ({ title, actionLabel, onAction, testId }) => (
  <div className="lm-home-empty" data-testid={testId}>
    <span>{title}</span>
    {actionLabel && onAction ? (
      <HomePill label={actionLabel} variant="soft" onClick={onAction} />
    ) : null}
  </div>
);

export const HomeDeltaText: React.FC<{
  prefix: string;
  value: HomeDurationValue | null;
  fallback?: string;
}> = ({ prefix, value, fallback = '暂无对比' }) => (
  <div className="lm-home-delta">
    <span className="lm-home-delta__label">{prefix}</span>
    {value ? <HomeDuration value={value} size="sm" /> : <span className="lm-home-delta__fallback">{fallback}</span>}
  </div>
);

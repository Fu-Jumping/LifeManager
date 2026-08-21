import React from 'react';
import './GreenhouseSegmentedControl.css';

export interface GreenhouseSegmentedOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode;
  panelId?: string;
  ariaLabel?: string;
}

interface GreenhouseSegmentedControlProps<T extends string = string> {
  options: GreenhouseSegmentedOption<T>[];
  value?: T;
  onChange?: (value: T) => void;
  ariaLabel: string;
  className?: string;
  testId?: string;
  disabled?: boolean;
}

function GreenhouseSegmentedControl<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  className = '',
  testId,
  disabled = false,
}: GreenhouseSegmentedControlProps<T>) {
  const activeIndex = value == null ? 0 : Math.max(0, options.findIndex((option) => option.value === value));
  const rootClassName = ['greenhouse-segmented-control', disabled ? 'is-disabled' : '', className].filter(Boolean).join(' ');

  return (
    <div
      className={rootClassName}
      role="tablist"
      aria-label={ariaLabel}
      aria-disabled={disabled}
      data-testid={testId}
      style={{
        '--segment-count': options.length,
        '--segment-index': activeIndex,
      } as React.CSSProperties}
    >
      <span
        className="greenhouse-segmented-control__thumb"
        aria-hidden="true"
        data-testid={testId ? `${testId}-thumb` : undefined}
      />
      {options.map((option) => {
        const selected = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="tab"
            aria-selected={selected}
            aria-label={option.ariaLabel}
            aria-controls={option.panelId}
            className={`greenhouse-segmented-control__button${selected ? ' is-active' : ''}`}
            disabled={disabled}
            aria-disabled={disabled}
            onClick={() => onChange?.(option.value)}
          >
            {option.icon ? <span className="greenhouse-segmented-control__icon" aria-hidden="true">{option.icon}</span> : null}
            <span className="greenhouse-segmented-control__label">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}

export default GreenhouseSegmentedControl;

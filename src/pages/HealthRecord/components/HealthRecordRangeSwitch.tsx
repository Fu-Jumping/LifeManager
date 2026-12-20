import React from 'react';

export interface HealthRecordRangeSwitchOption<TValue extends string> {
  value: TValue;
  label: string;
}

interface HealthRecordRangeSwitchProps<TValue extends string> {
  value: TValue;
  options: [HealthRecordRangeSwitchOption<TValue>, HealthRecordRangeSwitchOption<TValue>];
  onChange: (value: TValue) => void;
  ariaLabel: string;
  className?: string;
}

const HealthRecordRangeSwitch = <TValue extends string>({
  value,
  options,
  onChange,
  ariaLabel,
  className,
}: HealthRecordRangeSwitchProps<TValue>) => {
  const activeIndex = options.findIndex((option) => option.value === value);
  const activeOption = activeIndex === 1 ? 'second' : 'first';
  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowDown' || event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      onChange(options[1].value);
      return;
    }

    if (event.key === 'ArrowLeft' || event.key === 'ArrowUp' || event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      onChange(options[0].value);
    }
  };

  return (
    <div
      className={['health-record-range-switch', className].filter(Boolean).join(' ')}
      role="radiogroup"
      aria-label={ariaLabel}
      data-active-option={activeOption}
      data-visual-style="paper"
      onKeyDown={handleKeyDown}
    >
      <span
        className="health-record-range-switch__thumb"
        data-testid="health-record-range-switch-thumb"
        aria-hidden="true"
      />
      {options.map((option) => {
        const isActive = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={isActive}
            className={`health-record-range-switch__item${isActive ? ' is-active' : ''}`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
};

export default HealthRecordRangeSwitch;

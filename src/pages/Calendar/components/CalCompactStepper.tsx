import React, { useEffect, useState } from 'react';
import { ConfigProvider } from 'antd';

export interface CalCompactStepperProps {
  id?: string;
  value?: number | null;
  onChange?: (value: number | null) => void;
  min: number;
  max: number;
  step?: number;
  clampOnBlur?: boolean;
  disabled?: boolean;
  placeholder?: string;
  ariaLabel?: string;
  'aria-invalid'?: React.AriaAttributes['aria-invalid'];
  'aria-describedby'?: string;
  decrementAriaLabel?: string;
  incrementAriaLabel?: string;
  dataTestId?: string;
  className?: string;
  inputClassName?: string;
}

const clampValue = (value: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(value)));

export const CalCompactStepper: React.FC<CalCompactStepperProps> = ({
  id,
  value,
  onChange,
  min,
  max,
  step = 1,
  clampOnBlur = true,
  disabled,
  placeholder,
  ariaLabel,
  'aria-invalid': ariaInvalid,
  'aria-describedby': ariaDescribedBy,
  decrementAriaLabel = '减少',
  incrementAriaLabel = '增加',
  dataTestId,
  className,
  inputClassName,
}) => {
  const { componentDisabled } = ConfigProvider.useConfig();
  const isDisabled = Boolean(disabled ?? componentDisabled);
  const numericValue = typeof value === 'number' && Number.isFinite(value) ? value : null;
  const [draft, setDraft] = useState<string>(numericValue === null ? '' : String(numericValue));

  useEffect(() => {
    if (typeof value === 'number' && Number.isNaN(value)) {
      return;
    }
    setDraft(numericValue === null ? '' : String(numericValue));
  }, [value, numericValue]);

  const commit = (next: number) => {
    const clamped = clampValue(next, min, max);
    setDraft(String(clamped));
    onChange?.(clamped);
  };

  const handleStep = (delta: number) => {
    if (isDisabled) return;
    const base = numericValue ?? min;
    commit(base + delta);
  };

  const handleInputChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const raw = event.target.value;
    if (raw.trim() === '') {
      setDraft('');
      onChange?.(null);
      return;
    }
    const trimmed = raw.trim();
    if (!/^-?\d+$/.test(trimmed)) {
      setDraft(raw);
      if (!clampOnBlur) {
        onChange?.(Number.NaN);
      }
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    setDraft(trimmed);
    if (Number.isFinite(parsed)) {
      onChange?.(parsed);
    } else if (!clampOnBlur) {
      onChange?.(Number.NaN);
    }
  };

  const handleBlur = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      setDraft('');
      onChange?.(null);
      return;
    }
    if (!/^-?\d+$/.test(trimmed)) {
      if (!clampOnBlur) {
        setDraft(trimmed);
        onChange?.(Number.NaN);
      } else {
        setDraft(numericValue === null ? '' : String(numericValue));
      }
      return;
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed)) {
      if (!clampOnBlur) {
        setDraft(trimmed);
        onChange?.(Number.NaN);
      } else {
        setDraft(numericValue === null ? '' : String(numericValue));
      }
      return;
    }
    if (!clampOnBlur) {
      setDraft(String(parsed));
      onChange?.(parsed);
      return;
    }
    commit(parsed);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (isDisabled) return;
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      handleStep(step);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      handleStep(-step);
    } else if (event.key === 'Home') {
      event.preventDefault();
      commit(min);
    } else if (event.key === 'End') {
      event.preventDefault();
      commit(max);
    }
  };

  const canDecrement = !isDisabled && (numericValue === null || numericValue > min);
  const canIncrement = !isDisabled && (numericValue === null || numericValue < max);

  return (
    <div
      className={['cal-stepper', isDisabled ? 'is-disabled' : '', className ?? ''].filter(Boolean).join(' ')}
      data-testid={dataTestId}
    >
      <button
        type="button"
        className="cal-stepper__btn"
        aria-label={decrementAriaLabel}
        disabled={!canDecrement}
        onClick={() => handleStep(-step)}
      >
        −
      </button>
      <input
        id={id}
        type="text"
        inputMode="numeric"
        role="spinbutton"
        aria-label={ariaLabel}
        aria-invalid={ariaInvalid}
        aria-describedby={ariaDescribedBy}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={numericValue ?? undefined}
        disabled={isDisabled}
        placeholder={placeholder}
        value={draft}
        className={['cal-stepper__input', inputClassName ?? ''].filter(Boolean).join(' ')}
        onChange={handleInputChange}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
      />
      <button
        type="button"
        className="cal-stepper__btn"
        aria-label={incrementAriaLabel}
        disabled={!canIncrement}
        onClick={() => handleStep(step)}
      >
        +
      </button>
    </div>
  );
};

export default CalCompactStepper;

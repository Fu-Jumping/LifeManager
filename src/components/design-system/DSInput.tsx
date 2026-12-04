import React from 'react';
import { FigmaIcon } from './FigmaIcon';
import type { DSControlSize } from './DSButton';
import './design-system.css';

export type DSInputStatus = 'default' | 'warning' | 'error';

export interface DSInputClearAllProps {
  onClear: () => void;
  disabled?: boolean;
  'aria-label'?: string;
}

/** 对应 Figma 组件库 `.Input_ClearAll` */
export const DSInputClearAll: React.FC<DSInputClearAllProps> = ({
  onClear,
  disabled = false,
  'aria-label': ariaLabel = '清空输入内容',
}) => (
  <button
    type="button"
    className="lm-ds-input-clear"
    disabled={disabled}
    aria-label={ariaLabel}
    onClick={onClear}
  >
    <FigmaIcon name="close" size={10} />
  </button>
);

export interface DSInputProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size' | 'prefix'> {
  size?: DSControlSize;
  status?: DSInputStatus;
  allowClear?: boolean;
  onClear?: () => void;
  prefix?: React.ReactNode;
  suffix?: React.ReactNode;
  wrapperClassName?: string;
}

export const DSInput = React.forwardRef<HTMLInputElement, DSInputProps>(function DSInput(
  {
    size = 'md',
    status = 'default',
    allowClear = false,
    onClear,
    prefix,
    suffix,
    disabled = false,
    value,
    className,
    wrapperClassName,
    onChange,
    ...rest
  },
  ref
) {
  const hasValue = typeof value === 'string' ? value.length > 0 : Boolean(value);

  return (
    <div
      className={[
        'lm-ds-input-wrap',
        `lm-ds-input-wrap--${size}`,
        status !== 'default' ? `lm-ds-input-wrap--${status}` : '',
        disabled ? 'lm-ds-input-wrap--disabled' : '',
        wrapperClassName,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {prefix ? <span className="lm-ds-input-affix">{prefix}</span> : null}
      <input
        ref={ref}
        value={value}
        disabled={disabled}
        aria-invalid={status === 'error' || undefined}
        className={['lm-ds-input-el', className].filter(Boolean).join(' ')}
        onChange={onChange}
        {...rest}
      />
      {allowClear && hasValue && !disabled ? (
        <DSInputClearAll
          onClear={() => {
            onClear?.();
          }}
        />
      ) : null}
      {suffix ? <span className="lm-ds-input-affix">{suffix}</span> : null}
    </div>
  );
});

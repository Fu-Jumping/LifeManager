import React from 'react';
import { FigmaIcon } from './FigmaIcon';
import './design-system.css';

export interface DSCheckmarkProps {
  checked?: boolean;
  indeterminate?: boolean;
  className?: string;
}

/** 对应 Figma 组件库 `.Checkbox_Checkmark` */
export const DSCheckmark: React.FC<DSCheckmarkProps> = ({
  checked = true,
  indeterminate = false,
  className,
}) => {
  if (!checked && !indeterminate) return null;
  return (
    <span className={['lm-ds-checkmark', className].filter(Boolean).join(' ')} aria-hidden="true">
      {indeterminate ? (
        <FigmaIcon name="minus" size={11} />
      ) : (
        <FigmaIcon name="checkmark" size={11} />
      )}
    </span>
  );
};

export interface DSCheckboxProps {
  /** 缺省按 false 处理，便于 AntD `<Form.Item valuePropName="checked">` 直接挂载 */
  checked?: boolean;
  indeterminate?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  label?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  id?: string;
  'aria-label'?: string;
  'data-testid'?: string;
}

export const DSCheckbox: React.FC<DSCheckboxProps> = ({
  checked = false,
  indeterminate = false,
  onChange,
  disabled = false,
  label,
  children,
  className,
  id,
  'aria-label': ariaLabel,
  'data-testid': dataTestId,
}) => {
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  React.useEffect(() => {
    if (inputRef.current) {
      inputRef.current.indeterminate = indeterminate;
    }
  }, [indeterminate]);

  const textNode = children ?? label;

  return (
    <label
      className={[
        'lm-ds-checkbox',
        disabled ? 'lm-ds-checkbox--disabled' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <input
        ref={inputRef}
        id={id}
        type="checkbox"
        className="lm-ds-checkbox-input"
        checked={checked}
        disabled={disabled}
        aria-label={ariaLabel}
        data-testid={dataTestId}
        onChange={(e) => {
          if (!disabled) onChange?.(e.target.checked);
        }}
      />
      <span
        className={[
          'lm-ds-checkbox-box',
          checked ? 'lm-ds-checkbox-box--checked' : '',
          indeterminate ? 'lm-ds-checkbox-box--indeterminate' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        aria-hidden="true"
      >
        <DSCheckmark checked={checked} indeterminate={indeterminate} />
      </span>
      {textNode !== undefined && textNode !== null && <span>{textNode}</span>}
    </label>
  );
};

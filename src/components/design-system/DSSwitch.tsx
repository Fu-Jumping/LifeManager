import React from 'react';
import './design-system.css';

export interface DSSwitchProps {
  /** 缺省按 false 处理，便于 AntD `<Form.Item valuePropName="checked">` 直接挂载 */
  checked?: boolean;
  onChange?: (checked: boolean) => void;
  disabled?: boolean;
  className?: string;
  id?: string;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  'data-testid'?: string;
}

export const DSSwitch: React.FC<DSSwitchProps> = ({
  checked = false,
  onChange,
  disabled = false,
  className,
  id,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  'data-testid': dataTestId,
}) => {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      data-testid={dataTestId}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onChange?.(!checked);
      }}
      className={[
        'lm-ds-switch',
        checked ? 'lm-ds-switch--checked' : '',
        disabled ? 'lm-ds-switch--disabled' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <span className="lm-ds-switch__thumb" />
    </button>
  );
};

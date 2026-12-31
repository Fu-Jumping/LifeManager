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
  /** 回车提交回调，与 AntD Input 语义保持一致 */
  onPressEnter?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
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
    onPressEnter,
    prefix,
    suffix,
    disabled = false,
    value,
    defaultValue,
    className,
    wrapperClassName,
    onChange,
    onKeyDown,
    'aria-invalid': ariaInvalid,
    ...rest
  },
  ref
) {
  const isAriaInvalid = ariaInvalid === true || ariaInvalid === 'true';
  const effectiveStatus: DSInputStatus = status !== 'default'
    ? status
    : (isAriaInvalid ? 'error' : 'default');
  const innerRef = React.useRef<HTMLInputElement | null>(null);
  const setRefs = React.useCallback(
    (node: HTMLInputElement | null) => {
      innerRef.current = node;
      if (typeof ref === 'function') {
        ref(node);
      } else if (ref) {
        (ref as React.MutableRefObject<HTMLInputElement | null>).current = node;
      }
    },
    [ref]
  );

  // 底层 input 始终维持受控态，避免 AntD Form 延迟回填时出现受控切换提醒，同时兼容非受控 defaultValue
  const isControlled = value !== undefined;
  const [innerValue, setInnerValue] = React.useState<string>(
    defaultValue !== undefined && defaultValue !== null ? String(defaultValue) : ''
  );

  React.useEffect(() => {
    if (isControlled && innerValue !== '') {
      setInnerValue('');
    }
  }, [isControlled, innerValue]);

  const currentValue = isControlled ? (value ?? '') : innerValue;
  const hasValue = String(currentValue).length > 0;

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (!isControlled) setInnerValue(event.target.value);
    onChange?.(event);
  };

  const handleClear = () => {
    const input = innerRef.current;
    if (input) {
      // 通过原生 value setter + input 事件，让受控父组件也能收到清空后的 onChange
      const valueSetter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        'value'
      )?.set;
      if (valueSetter) {
        valueSetter.call(input, '');
        input.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        input.value = '';
      }
    }
    if (!isControlled) setInnerValue('');
    onClear?.();
    input?.focus();
  };

  return (
    <div
      className={[
        'lm-ds-input-wrap',
        `lm-ds-input-wrap--${size}`,
        effectiveStatus !== 'default' ? `lm-ds-input-wrap--${effectiveStatus}` : '',
        disabled ? 'lm-ds-input-wrap--disabled' : '',
        wrapperClassName,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {prefix ? <span className="lm-ds-input-affix">{prefix}</span> : null}
      <input
        ref={setRefs}
        value={currentValue}
        disabled={disabled}
        aria-invalid={ariaInvalid ?? (effectiveStatus === 'error' || undefined)}
        className={['lm-ds-input-el', className].filter(Boolean).join(' ')}
        onChange={handleChange}
        onKeyDown={(event) => {
          if (
            event.key === 'Enter'
            && !event.repeat
            && !event.nativeEvent.isComposing
            && event.nativeEvent.keyCode !== 229
          ) {
            onPressEnter?.(event);
          }
          onKeyDown?.(event);
        }}
        {...rest}
      />
      {allowClear && hasValue && !disabled && !rest.readOnly ? <DSInputClearAll onClear={handleClear} /> : null}
      {suffix ? <span className="lm-ds-input-affix">{suffix}</span> : null}
    </div>
  );
});

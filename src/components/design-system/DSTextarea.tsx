import React from 'react';
import type { DSControlSize } from './DSButton';
import type { DSInputStatus } from './DSInput';
import './design-system.css';

export interface DSTextareaResizeHandleProps {
  className?: string;
}

/** 对应 Figma 组件库 `.Textaera_Resizeable` 右下角调高提示标志 */
export const DSTextareaResizeHandle: React.FC<DSTextareaResizeHandleProps> = ({ className }) => (
  <span
    className={['lm-ds-textarea-resize-handle', className].filter(Boolean).join(' ')}
    aria-hidden="true"
  >
    <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
      <path d="M9 3L3 9M9 6.5L6.5 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  </span>
);

export interface DSTextareaAutoSize {
  minRows?: number;
  maxRows?: number;
}

export interface DSTextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  size?: DSControlSize;
  status?: DSInputStatus;
  resizable?: boolean;
  /** 与 AntD `Input.TextArea` 的 autoSize 语义对齐：随内容增高，可选限制最小/最大行数 */
  autoSize?: boolean | DSTextareaAutoSize;
  wrapperClassName?: string;
}

/** 与 `.lm-ds-textarea-el` 的 line-height / padding 保持一致，用于把行数换算成像素高度 */
const ROW_HEIGHT = 20;
const VERTICAL_PADDING = 12;

const supportsFieldSizing =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function'
    ? CSS.supports('field-sizing', 'content')
    : false;

/** 对应 Figma 组件库 `Textaera`（Small=40px, Medium=52px, Large=56px） */
export const DSTextarea = React.forwardRef<HTMLTextAreaElement, DSTextareaProps>(
  function DSTextarea(
    {
      size = 'md',
      status = 'default',
      resizable = true,
      autoSize,
      disabled = false,
      value,
      defaultValue,
      className,
      wrapperClassName,
      style,
      onChange,
      'aria-invalid': ariaInvalid,
      ...rest
    },
    ref
  ) {
    const isAriaInvalid = ariaInvalid === true || ariaInvalid === 'true';
    const effectiveStatus: DSInputStatus = status !== 'default'
      ? status
      : (isAriaInvalid ? 'error' : 'default');
    const innerRef = React.useRef<HTMLTextAreaElement | null>(null);
    const setRefs = React.useCallback(
      (node: HTMLTextAreaElement | null) => {
        innerRef.current = node;
        if (typeof ref === 'function') {
          ref(node);
        } else if (ref) {
          (ref as React.MutableRefObject<HTMLTextAreaElement | null>).current = node;
        }
      },
      [ref]
    );

    // 底层 textarea 始终维持受控态，避免 AntD Form 在 undefined 与 string 之间切换时出现警告或残留旧 DOM 文本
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

    const handleChange = (event: React.ChangeEvent<HTMLTextAreaElement>) => {
      if (!isControlled) setInnerValue(event.target.value);
      onChange?.(event);
    };

    const autoSizeEnabled = autoSize !== undefined && autoSize !== false;
    const autoSizeOptions: DSTextareaAutoSize = typeof autoSize === 'object' ? autoSize : {};

    // 浏览器不支持 field-sizing 时退回到 scrollHeight 测量，保证 autoSize 在任何内核下都成立
    React.useLayoutEffect(() => {
      if (!autoSizeEnabled || supportsFieldSizing) return;
      const el = innerRef.current;
      if (!el) return;
      const measureHeight = () => {
        el.style.height = 'auto';
        const measured = el.scrollHeight;
        if (measured > 0) el.style.height = `${measured}px`;
      };
      measureHeight();

      if (typeof ResizeObserver === 'undefined') return;
      let lastWidth = el.clientWidth;
      const observer = new ResizeObserver(() => {
        const nextWidth = el.clientWidth;
        if (Math.abs(nextWidth - lastWidth) <= 0.5) return;
        lastWidth = nextWidth;
        measureHeight();
      });
      observer.observe(el);
      return () => observer.disconnect();
    }, [autoSizeEnabled, currentValue]);

    const autoSizeStyle = autoSizeEnabled
      ? ({
          fieldSizing: 'content',
          resize: 'none',
          overflow: autoSizeOptions.maxRows ? 'auto' : 'hidden',
          ...(autoSizeOptions.minRows
            ? { minHeight: autoSizeOptions.minRows * ROW_HEIGHT + VERTICAL_PADDING }
            : {}),
          ...(autoSizeOptions.maxRows
            ? { maxHeight: autoSizeOptions.maxRows * ROW_HEIGHT + VERTICAL_PADDING }
            : {}),
        } as React.CSSProperties)
      : undefined;

    const showResizeHandle = resizable && !autoSizeEnabled && !disabled;

    return (
      <div
        className={[
          'lm-ds-textarea-wrap',
          effectiveStatus !== 'default' ? `lm-ds-textarea-wrap--${effectiveStatus}` : '',
          disabled ? 'lm-ds-textarea-wrap--disabled' : '',
          wrapperClassName,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <textarea
          ref={setRefs}
          value={currentValue}
          disabled={disabled}
          aria-invalid={ariaInvalid ?? (effectiveStatus === 'error' || undefined)}
          className={['lm-ds-textarea-el', `lm-ds-textarea-el--${size}`, className]
            .filter(Boolean)
            .join(' ')}
          style={{
            resize: resizable && !autoSizeEnabled ? 'vertical' : 'none',
            ...autoSizeStyle,
            ...style,
          }}
          onChange={handleChange}
          {...rest}
        />
        {showResizeHandle ? <DSTextareaResizeHandle /> : null}
      </div>
    );
  }
);

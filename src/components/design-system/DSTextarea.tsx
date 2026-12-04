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

export interface DSTextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  size?: DSControlSize;
  status?: DSInputStatus;
  resizable?: boolean;
  wrapperClassName?: string;
}

/** 对应 Figma 组件库 `Textaera`（Small=40px, Medium=52px, Large=56px） */
export const DSTextarea = React.forwardRef<HTMLTextAreaElement, DSTextareaProps>(
  function DSTextarea(
    {
      size = 'md',
      status = 'default',
      resizable = true,
      disabled = false,
      className,
      wrapperClassName,
      style,
      ...rest
    },
    ref
  ) {
    return (
      <div
        className={[
          'lm-ds-textarea-wrap',
          status !== 'default' ? `lm-ds-textarea-wrap--${status}` : '',
          disabled ? 'lm-ds-textarea-wrap--disabled' : '',
          wrapperClassName,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        <textarea
          ref={ref}
          disabled={disabled}
          aria-invalid={status === 'error' || undefined}
          className={['lm-ds-textarea-el', `lm-ds-textarea-el--${size}`, className]
            .filter(Boolean)
            .join(' ')}
          style={{ resize: resizable ? 'vertical' : 'none', ...style }}
          {...rest}
        />
        {resizable && !disabled ? <DSTextareaResizeHandle /> : null}
      </div>
    );
  }
);

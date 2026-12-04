import React from 'react';
import { FigmaIcon } from './FigmaIcon';
import type { DSControlSize } from './DSButton';
import './design-system.css';

export interface DSTodoCheckProps {
  finished: boolean;
  size?: DSControlSize;
  disabled?: boolean;
  onToggle?: () => void;
  className?: string;
  'aria-label'?: string;
  'data-testid'?: string;
}

const CHECK_SIZE_BY_TODO: Record<DSControlSize, number> = {
  sm: 10,
  md: 12,
  lg: 14,
};

/** 对应 Figma 组件库 `Todo-check`（Small=16px, Medium=20px, Large=24px） */
export const DSTodoCheck: React.FC<DSTodoCheckProps> = ({
  finished,
  size = 'md',
  disabled = false,
  onToggle,
  className,
  'aria-label': ariaLabel = finished ? '标记为未完成' : '标记为已完成',
  'data-testid': dataTestId,
}) => {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={finished}
      aria-label={ariaLabel}
      data-testid={dataTestId}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onToggle?.();
      }}
      className={[
        'lm-ds-todocheck',
        `lm-ds-todocheck--${size}`,
        finished ? 'lm-ds-todocheck--finished' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {finished ? <FigmaIcon name="check" size={CHECK_SIZE_BY_TODO[size]} /> : null}
    </button>
  );
};

import React from 'react';
import { FigmaIcon, type FigmaIconName } from './FigmaIcon';
import './design-system.css';

export type DSTagColor = 'red' | 'green' | 'yellow' | 'blue' | 'purple' | 'grey' | 'themed';
export type DSTagSize = 'sm' | 'md';
export type DSTagVariant = 'tinted' | 'plain';

export interface DSTagProps extends React.HTMLAttributes<HTMLSpanElement> {
  color?: DSTagColor;
  size?: DSTagSize;
  variant?: DSTagVariant;
  icon?: React.ReactNode | FigmaIconName;
  /** 显示删除按钮；命中区保持 >= 16px 以满足可点击尺寸要求 */
  closable?: boolean;
  onClose?: () => void;
  closeAriaLabel?: string;
}

export const DSTag: React.FC<DSTagProps> = ({
  color = 'themed',
  size = 'md',
  variant = 'tinted',
  icon,
  closable = false,
  onClose,
  closeAriaLabel = '删除标签',
  className,
  children,
  ...rest
}) => {
  const iconNode =
    typeof icon === 'string' ? (
      <FigmaIcon name={icon as FigmaIconName} size={size === 'sm' ? 10 : 12} />
    ) : (
      icon
    );

  return (
    <span
      className={[
        'lm-ds-tag',
        `lm-ds-tag--${color}`,
        `lm-ds-tag--${size}`,
        variant === 'plain' ? 'lm-ds-tag--plain' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {iconNode}
      {children}
      {closable ? (
        <button
          type="button"
          className="lm-ds-tag__close"
          aria-label={closeAriaLabel}
          onClick={(event) => {
            event.stopPropagation();
            onClose?.();
          }}
        >
          <FigmaIcon name="close" size={size === 'sm' ? 8 : 10} />
        </button>
      ) : null}
    </span>
  );
};

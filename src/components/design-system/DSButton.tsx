import React from 'react';
import { FigmaIcon, type FigmaIconName } from './FigmaIcon';
import './design-system.css';

export type DSControlSize = 'sm' | 'md' | 'lg';
export type DSButtonShape = 'square' | 'rounded';
export type DSButtonIntent = 'themed' | 'solid' | 'warning' | 'danger';
export type DSButtonMode = 'primary' | 'secondary' | 'outlined';

export interface DSButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  htmlType?: React.ButtonHTMLAttributes<HTMLButtonElement>['type'];
  size?: DSControlSize;
  shape?: DSButtonShape;
  intent?: DSButtonIntent;
  mode?: DSButtonMode;
  iconOnly?: boolean;
  icon?: React.ReactNode | FigmaIconName;
  loading?: boolean;
}

const ICON_SIZE_BY_BTN: Record<DSControlSize, number> = {
  sm: 14,
  md: 16,
  lg: 18,
};

export const DSButton = React.forwardRef<HTMLButtonElement, DSButtonProps>(function DSButton(
  {
    htmlType = 'button',
    size = 'md',
    shape = 'square',
    intent = 'themed',
    mode = 'primary',
    iconOnly = false,
    icon,
    loading = false,
    disabled,
    className,
    children,
    ...rest
  },
  ref
) {
  const iconNode = loading ? (
    <FigmaIcon name="loader" size={ICON_SIZE_BY_BTN[size]} spin />
  ) : typeof icon === 'string' ? (
    <FigmaIcon name={icon as FigmaIconName} size={ICON_SIZE_BY_BTN[size]} />
  ) : (
    icon
  );

  return (
    <button
      ref={ref}
      type={htmlType}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={[
        'lm-ds-btn',
        `lm-ds-btn--${size}`,
        shape === 'rounded' ? 'lm-ds-btn--rounded' : '',
        `lm-ds-btn--${intent}`,
        `lm-ds-btn--${mode}`,
        iconOnly ? 'lm-ds-btn--icon-only' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {iconNode}
      {!iconOnly && children !== undefined && children !== null && (
        <span className="lm-ds-btn__label">{children}</span>
      )}
    </button>
  );
});

import React from 'react';
import { FigmaIcon, type FigmaIconName } from './FigmaIcon';
import type { DSButtonIntent, DSButtonShape, DSControlSize } from './DSButton';
import './design-system.css';

export interface DSGhostButtonProps extends Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  htmlType?: React.ButtonHTMLAttributes<HTMLButtonElement>['type'];
  size?: DSControlSize;
  shape?: DSButtonShape;
  intent?: DSButtonIntent;
  iconOnly?: boolean;
  icon?: React.ReactNode | FigmaIconName;
  active?: boolean;
  loading?: boolean;
}

const GHOST_ICON_SIZE: Record<DSControlSize, number> = {
  sm: 14,
  md: 16,
  lg: 18,
};

export const DSGhostButton = React.forwardRef<HTMLButtonElement, DSGhostButtonProps>(
  function DSGhostButton(
    {
      htmlType = 'button',
      size = 'md',
      shape = 'square',
      intent = 'solid',
      iconOnly = false,
      icon,
      active = false,
      loading = false,
      disabled,
      className,
      children,
      ...rest
    },
    ref
  ) {
    const iconNode = loading ? (
      <FigmaIcon name="loader" size={GHOST_ICON_SIZE[size]} spin />
    ) : typeof icon === 'string' ? (
      <FigmaIcon name={icon as FigmaIconName} size={GHOST_ICON_SIZE[size]} />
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
          'lm-ds-ghost-btn',
          `lm-ds-ghost-btn--${size}`,
          shape === 'rounded' ? 'lm-ds-ghost-btn--rounded' : '',
          `lm-ds-ghost-btn--${intent}`,
          iconOnly ? 'lm-ds-ghost-btn--icon-only' : '',
          active ? 'lm-ds-ghost-btn--active' : '',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        {...rest}
      >
        {iconNode}
        {!iconOnly && children}
      </button>
    );
  }
);

import React from 'react';
import { FigmaIcon, type FigmaIconName } from './FigmaIcon';
import './design-system.css';

export type DSTagColor = 'red' | 'green' | 'yellow' | 'blue' | 'purple' | 'grey' | 'themed';
export type DSTagSize = 'sm' | 'md';

export interface DSTagProps extends React.HTMLAttributes<HTMLSpanElement> {
  color?: DSTagColor;
  size?: DSTagSize;
  icon?: React.ReactNode | FigmaIconName;
}

export const DSTag: React.FC<DSTagProps> = ({
  color = 'themed',
  size = 'md',
  icon,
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
      className={['lm-ds-tag', `lm-ds-tag--${color}`, `lm-ds-tag--${size}`, className]
        .filter(Boolean)
        .join(' ')}
      {...rest}
    >
      {iconNode}
      {children}
    </span>
  );
};

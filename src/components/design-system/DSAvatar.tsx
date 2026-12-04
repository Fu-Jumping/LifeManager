import React from 'react';
import { FigmaIcon, type FigmaIconName } from './FigmaIcon';
import './design-system.css';

export type DSAvatarSize = 'tiny' | 'small' | 'medium' | 'large';
export type DSAvatarVariant = 'text' | 'icon' | 'image';

export interface DSAvatarProps extends React.HTMLAttributes<HTMLSpanElement> {
  variant?: DSAvatarVariant;
  size?: DSAvatarSize;
  text?: string;
  icon?: React.ReactNode | FigmaIconName;
  src?: string;
  alt?: string;
}

const AVATAR_ICON_SIZE: Record<DSAvatarSize, number> = {
  tiny: 10,
  small: 14,
  medium: 18,
  large: 22,
};

export const DSAvatar: React.FC<DSAvatarProps> = ({
  variant = 'text',
  size = 'medium',
  text,
  icon = 'user',
  src,
  alt = '',
  className,
  ...rest
}) => {
  let content: React.ReactNode = null;
  if (variant === 'image' && src) {
    content = <img src={src} alt={alt} />;
  } else if (variant === 'icon') {
    content =
      typeof icon === 'string' ? (
        <FigmaIcon name={icon as FigmaIconName} size={AVATAR_ICON_SIZE[size]} />
      ) : (
        icon
      );
  } else {
    content = text ?? 'AI';
  }

  return (
    <span
      className={['lm-ds-avatar', `lm-ds-avatar--${size}`, className].filter(Boolean).join(' ')}
      {...rest}
    >
      {content}
    </span>
  );
};

import React from 'react';
import {
  getGeneratedIconUrl,
  type GeneratedIconName,
} from '../../assets/generated-icons/generatedIconManifest';

export type GeneratedIconProps = {
  name: GeneratedIconName;
  size?: number | string;
  label?: string;
  decorative?: boolean;
  className?: string;
  style?: React.CSSProperties;
};

export const GeneratedIcon: React.FC<GeneratedIconProps> = ({
  name,
  size = 18,
  label,
  decorative = false,
  className,
  style,
}) => (
  <img
    src={getGeneratedIconUrl(name)}
    alt={decorative ? '' : (label ?? name)}
    aria-hidden={decorative ? true : undefined}
    className={className}
    draggable={false}
    style={{
      width: size,
      height: size,
      display: 'inline-block',
      flexShrink: 0,
      objectFit: 'contain',
      verticalAlign: 'text-bottom',
      ...style,
    }}
  />
);

export default GeneratedIcon;

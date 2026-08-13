import React from 'react';
import type { GeneratedIconName } from '../../assets/generated-icons/generatedIconManifest';
import { GeneratedIcon } from './GeneratedIcon';

export type IconLabelProps = {
  name: GeneratedIconName;
  label: React.ReactNode;
  size?: number | string;
  gap?: number | string;
  decorativeIcon?: boolean;
  className?: string;
  style?: React.CSSProperties;
  iconStyle?: React.CSSProperties;
};

export const IconLabel: React.FC<IconLabelProps> = ({
  name,
  label,
  size = 16,
  gap = 6,
  decorativeIcon = true,
  className,
  style,
  iconStyle,
}) => (
  <span
    className={className}
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      gap,
      minWidth: 0,
      lineHeight: 1.2,
      verticalAlign: 'middle',
      ...style,
    }}
  >
    <GeneratedIcon
      name={name}
      size={size}
      label={typeof label === 'string' ? label : undefined}
      decorative={decorativeIcon}
      style={iconStyle}
    />
    <span style={{ minWidth: 0 }}>{label}</span>
  </span>
);

export default IconLabel;

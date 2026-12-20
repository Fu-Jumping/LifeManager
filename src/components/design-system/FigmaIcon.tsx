import React from 'react';
import { FIGMA_ICON_REGISTRY, type FigmaIconName } from '../../assets/figma-icons/iconRegistry';
import './design-system.css';

export type { FigmaIconName } from '../../assets/figma-icons/iconRegistry';

export interface FigmaIconProps
  extends Omit<React.SVGAttributes<SVGSVGElement>, 'children'> {
  name: FigmaIconName;
  size?: number | string;
  spin?: boolean;
}

export const FigmaIcon: React.FC<FigmaIconProps> = ({
  name,
  size = 16,
  className,
  style,
  spin = false,
  role,
  'aria-label': ariaLabel,
  'aria-hidden': ariaHidden,
  ...rest
}) => {
  const entry = FIGMA_ICON_REGISTRY[name];
  if (!entry) return null;
  const resolvedAriaHidden = ariaHidden ?? (ariaLabel ? undefined : true);

  return (
    <svg
      width={size}
      height={size}
      viewBox={entry.viewBox}
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      focusable="false"
      role={role ?? (ariaLabel ? 'img' : undefined)}
      aria-label={ariaLabel}
      aria-hidden={resolvedAriaHidden}
      data-figma-icon={name}
      className={['lm-ds-icon', spin ? 'lm-ds-icon--spin' : '', className].filter(Boolean).join(' ')}
      style={style}
      {...rest}
      // iconRegistry.ts 仅由 scripts/sync-figma-icons.mjs 从 Figma 本地矢量同步生成，无运行时不可信输入
      dangerouslySetInnerHTML={{ __html: entry.inner }}
    />
  );
};

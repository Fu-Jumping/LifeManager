import React, { useId } from 'react';
import {
  QINGZHU_LEAF_PATH,
  QINGZHU_LOGO_INNER_TRANSFORM,
  QINGZHU_LOGO_VIEWBOX,
  QINGZHU_PILLAR_PATHS,
} from './qingzhuLogoPaths';
import './QingzhuLogoMotion.css';

export type QingzhuLogoMotionVariant = 'loading' | 'splash' | 'static';
export type QingzhuLogoSizeTier = 'sm' | 'md' | 'lg';

export interface QingzhuLogoMotionProps {
  size?: number;
  variant?: QingzhuLogoMotionVariant;
  decorative?: boolean;
  label?: string;
  showShadow?: boolean;
  elevated?: boolean;
  className?: string;
  svgClassName?: string;
  style?: React.CSSProperties;
}

const resolveSizeTier = (size: number): QingzhuLogoSizeTier => {
  if (size <= 32) return 'sm';
  if (size > 80) return 'lg';
  return 'md';
};

const QingzhuLogoMotion: React.FC<QingzhuLogoMotionProps> = ({
  size = 48,
  variant = 'loading',
  decorative = false,
  label = '加载中',
  showShadow = false,
  elevated = false,
  className,
  svgClassName,
  style,
}) => {
  const rawId = useId();
  const gradientId = `lm-qingzhu-grad-${rawId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const sizeTier = resolveSizeTier(size);

  const rootClassName = [
    'lm-qingzhu-logo',
    `lm-qingzhu-logo--${variant}`,
    `lm-qingzhu-logo--size-${sizeTier}`,
    showShadow ? 'lm-qingzhu-logo--with-shadow' : '',
    elevated ? 'lm-qingzhu-logo--elevated' : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  const composedSvgClassName = ['lm-qingzhu-logo__svg', svgClassName ?? '']
    .filter(Boolean)
    .join(' ');

  return (
    <span
      className={rootClassName}
      data-testid="qingzhu-logo-motion"
      data-motion-variant={variant}
      data-size-tier={sizeTier}
      role={decorative ? undefined : 'img'}
      aria-label={decorative ? undefined : label}
      aria-hidden={decorative ? true : undefined}
      style={{
        width: size,
        height: showShadow ? Math.round(size * 1.14) : size,
        ...style,
      }}
    >
      <svg
        className={composedSvgClassName}
        viewBox={QINGZHU_LOGO_VIEWBOX}
        width={size}
        height={size}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        focusable="false"
      >
        <defs>
          <linearGradient
            id={gradientId}
            gradientUnits="userSpaceOnUse"
            x1="28"
            y1="246"
            x2="232"
            y2="12"
          >
            <stop offset="0%" stopColor="var(--lm-logo-grad-start, #0A6637)" />
            <stop offset="52%" stopColor="var(--lm-logo-grad-mid, #2B8A4E)" />
            <stop offset="100%" stopColor="var(--lm-logo-grad-end, #89C144)" />
          </linearGradient>
        </defs>
        <g transform={QINGZHU_LOGO_INNER_TRANSFORM}>
          <path
            d={QINGZHU_PILLAR_PATHS.left}
            fill={`url(#${gradientId})`}
            className="lm-qingzhu-logo__pillar lm-qingzhu-logo__pillar--1"
          />
          <path
            d={QINGZHU_PILLAR_PATHS.middle}
            fill={`url(#${gradientId})`}
            className="lm-qingzhu-logo__pillar lm-qingzhu-logo__pillar--2"
          />
          <path
            d={QINGZHU_PILLAR_PATHS.right}
            fill={`url(#${gradientId})`}
            className="lm-qingzhu-logo__pillar lm-qingzhu-logo__pillar--3"
          />
          <path
            d={QINGZHU_LEAF_PATH}
            fill="var(--lm-logo-leaf-fill, #FFFFFF)"
            className="lm-qingzhu-logo__leaf"
          />
        </g>
      </svg>
      {showShadow ? <span className="lm-qingzhu-logo__shadow" aria-hidden="true" /> : null}
    </span>
  );
};

export default QingzhuLogoMotion;

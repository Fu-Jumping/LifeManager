import React from 'react';

/**
 * 周 / 月 / 区间总结导出页共用的排版外壳。
 * 导出长图属于离线静态成品，这里只统一标签与行列结构，
 * 颜色仍由 --lm-paper-* 主题令牌驱动，保证浅色与深色导出都不出现孤立写死色。
 */

export const SummaryExportTitle: React.FC<{
  level?: 1 | 2 | 3 | 4 | 5;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({ level = 2, style, children }) => {
  const Heading = `h${level}` as keyof React.JSX.IntrinsicElements;
  return <Heading style={{ margin: 0, ...style }}>{children}</Heading>;
};

export const SummaryExportText: React.FC<
  React.HTMLAttributes<HTMLSpanElement> & { type?: 'secondary'; strong?: boolean }
> = ({ type, strong, style, children, ...rest }) => (
  <span
    style={{
      color: type === 'secondary' ? 'var(--lm-paper-text-secondary)' : undefined,
      fontWeight: strong ? 600 : undefined,
      ...style,
    }}
    {...rest}
  >
    {children}
  </span>
);

export const SummaryExportRow: React.FC<{
  gutter?: number;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({ gutter = 0, style, children }) => (
  <div
    style={{
      display: 'grid',
      gridTemplateColumns: 'repeat(24, minmax(0, 1fr))',
      gap: gutter,
      ...style,
    }}
  >
    {children}
  </div>
);

export const SummaryExportCol: React.FC<{
  span?: number;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({ span = 24, style, children }) => (
  <div style={{ gridColumn: `span ${span} / span ${span}`, minWidth: 0, ...style }}>
    {children}
  </div>
);

import React from 'react';
import {
  DSButton,
  DSCheckbox,
  DSInput,
  DSTag,
  DSTextarea,
  type DSTagColor,
} from '../design-system';

/**
 * AI 助手候选区与检查器的基础控件适配层。
 * 统一把旧 AntD Card / Button / Input / Checkbox / Tag / Typography 的调用形状，
 * 收敛到 --lm-ds-* 标准组件与纸面令牌，避免同一交互出现两套控件规格。
 */

type LegacySpaceSize = number | [number, number];

const resolveSpaceGap = (size?: LegacySpaceSize): string => {
  if (Array.isArray(size)) {
    return `${size[1] ?? 8}px ${size[0] ?? 8}px`;
  }
  return `${size ?? 8}px`;
};

export const DSSpace: React.FC<{
  orientation?: 'horizontal' | 'vertical';
  size?: LegacySpaceSize;
  wrap?: boolean;
  style?: React.CSSProperties;
  className?: string;
  children?: React.ReactNode;
}> = ({ orientation = 'horizontal', size, wrap = false, style, className, children }) => (
  <div
    className={['aiwb-ds-space', className].filter(Boolean).join(' ')}
    style={{
      display: 'flex',
      flexDirection: orientation === 'vertical' ? 'column' : 'row',
      flexWrap: wrap ? 'wrap' : 'nowrap',
      gap: resolveSpaceGap(size),
      minWidth: 0,
      ...style,
    }}
  >
    {children}
  </div>
);

export const DSText: React.FC<
  React.HTMLAttributes<HTMLSpanElement> & { type?: 'secondary'; strong?: boolean }
> = ({ type, strong, style, className, children, ...rest }) => (
  <span
    className={['aiwb-ds-text', type === 'secondary' ? 'aiwb-ds-text--secondary' : '', className]
      .filter(Boolean)
      .join(' ')}
    style={{ fontWeight: strong ? 600 : undefined, ...style }}
    {...rest}
  >
    {children}
  </span>
);

export const DSParagraph: React.FC<
  React.HTMLAttributes<HTMLParagraphElement> & { type?: 'secondary' }
> = ({ type, style, className, children, ...rest }) => (
  <p
    className={['aiwb-ds-paragraph', type === 'secondary' ? 'aiwb-ds-text--secondary' : '', className]
      .filter(Boolean)
      .join(' ')}
    style={{ margin: '0 0 8px', ...style }}
    {...rest}
  >
    {children}
  </p>
);

export const DSCard: React.FC<{
  title?: React.ReactNode;
  extra?: React.ReactNode;
  size?: 'small' | 'default';
  variant?: 'borderless' | 'outlined';
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({ title, extra, size = 'default', variant = 'outlined', className, style, children }) => (
  <section
    className={[
      'aiwb-candidate-section',
      size === 'small' ? 'aiwb-candidate-section--compact' : '',
      variant === 'borderless' ? 'aiwb-candidate-section--borderless' : '',
      className,
    ]
      .filter(Boolean)
      .join(' ')}
    style={style}
  >
    {title !== undefined && title !== null ? (
      <header className="aiwb-candidate-section__head">
        <span>{title}</span>
        {extra ? <span className="aiwb-candidate-section__extra">{extra}</span> : null}
      </header>
    ) : null}
    <div className="aiwb-candidate-section__body">{children}</div>
  </section>
);

type LegacyButtonType = 'primary' | 'default' | 'dashed' | 'text' | 'link';

export const DSButtonCompat = React.forwardRef<
  HTMLButtonElement,
  Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & {
    type?: LegacyButtonType;
    size?: 'small' | 'middle' | 'large';
    danger?: boolean;
    loading?: boolean;
    icon?: React.ReactNode;
  }
>(function DSButtonCompat(
  {
    type = 'default',
    size = 'middle',
    danger = false,
    loading = false,
    icon,
    className,
    disabled,
    children,
    ...rest
  },
  ref,
) {
  const mode =
    type === 'primary' ? 'primary' : type === 'text' || type === 'link' ? 'outlined' : 'secondary';
  const controlSize = size === 'small' ? 'sm' : size === 'large' ? 'lg' : 'md';
  return (
    <DSButton
      ref={ref}
      htmlType="button"
      size={controlSize}
      mode={mode}
      intent={danger ? 'danger' : 'themed'}
      loading={loading}
      disabled={disabled}
      icon={icon}
      className={className}
      {...rest}
    >
      {children}
    </DSButton>
  );
});

export const DSInputCompat = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement> & { size?: 'small' | 'middle' | 'large' }
>(function DSInputCompat({ size = 'middle', className, ...rest }, ref) {
  const controlSize = size === 'small' ? 'sm' : size === 'large' ? 'lg' : 'md';
  return <DSInput ref={ref} size={controlSize} className={className} {...rest} />;
});

const TAG_COLOR_MAP: Record<string, DSTagColor> = {
  green: 'green',
  orange: 'yellow',
  gold: 'yellow',
  yellow: 'yellow',
  blue: 'blue',
  purple: 'purple',
  red: 'red',
  grey: 'grey',
  default: 'grey',
};

export const DSTagCompat: React.FC<{
  color?: string;
  icon?: React.ReactNode;
  title?: string;
  className?: string;
  'data-testid'?: string;
  children?: React.ReactNode;
}> = ({ color, icon, title, className, children, ...rest }) => (
  <DSTag
    color={color ? (TAG_COLOR_MAP[color] ?? 'themed') : 'grey'}
    icon={icon}
    title={title}
    className={className}
    {...rest}
  >
    {children}
  </DSTag>
);

export const DSAlertCompat: React.FC<{
  type?: 'error' | 'warning' | 'info' | 'success';
  showIcon?: boolean;
  title?: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  'data-testid'?: string;
}> = ({ type = 'info', title, description, action, ...rest }) => (
  <div
    className={`aiwb-candidate-alert aiwb-candidate-alert--${type}`}
    role={type === 'error' ? 'alert' : 'status'}
    data-testid={rest['data-testid']}
  >
    <div className="aiwb-candidate-alert__text">
      {title !== undefined ? <span className="aiwb-candidate-alert__title">{title}</span> : null}
      {description !== undefined ? <div className="aiwb-candidate-alert__desc">{description}</div> : null}
    </div>
    {action ? <div className="aiwb-candidate-alert__action">{action}</div> : null}
  </div>
);

export const DSEmptyCompat: React.FC<{ description?: React.ReactNode }> = ({ description }) => (
  <div className="aiwb-candidate-empty">{description}</div>
);

export const DSCheckboxCompat: React.FC<{
  checked?: boolean;
  disabled?: boolean;
  onChange?: (event: { target: { checked: boolean } }) => void;
  children?: React.ReactNode;
  className?: string;
  'data-testid'?: string;
}> = ({ checked = false, disabled = false, onChange, children, className, ...rest }) => (
  <DSCheckbox
    checked={checked}
    disabled={disabled}
    onChange={(nextChecked) => onChange?.({ target: { checked: nextChecked } })}
    className={className}
    {...rest}
  >
    {children}
  </DSCheckbox>
);

export const DSTextAreaCompat = DSTextarea;

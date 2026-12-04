import React from 'react';
import { FigmaIcon, type FigmaIconName } from './FigmaIcon';
import type { DSControlSize } from './DSButton';
import './design-system.css';

export interface DSSegmentedOption<T extends string = string> {
  value: T;
  label: React.ReactNode;
  icon?: React.ReactNode | FigmaIconName;
  disabled?: boolean;
  ariaLabel?: string;
  testId?: string;
}

export interface DSSegmentedItemProps {
  selected: boolean;
  disabled?: boolean;
  iconOnly?: boolean;
  icon?: React.ReactNode | FigmaIconName;
  size?: DSControlSize;
  onClick?: () => void;
  ariaLabel?: string;
  testId?: string;
  children?: React.ReactNode;
}

const SEG_ICON_SIZE: Record<DSControlSize, number> = {
  sm: 12,
  md: 14,
  lg: 16,
};

/** 对应 Figma 组件库 `.Segmented_Item` */
export const DSSegmentedItem: React.FC<DSSegmentedItemProps> = ({
  selected,
  disabled = false,
  iconOnly = false,
  icon,
  size = 'md',
  onClick,
  ariaLabel,
  testId,
  children,
}) => {
  const iconNode =
    typeof icon === 'string' ? (
      <FigmaIcon name={icon as FigmaIconName} size={SEG_ICON_SIZE[size]} />
    ) : (
      icon
    );

  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      aria-label={ariaLabel}
      data-testid={testId}
      disabled={disabled}
      onClick={onClick}
      className={[
        'lm-ds-segmented-item',
        selected ? 'lm-ds-segmented-item--selected' : '',
        iconOnly ? 'lm-ds-segmented-item--icon-only' : '',
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {iconNode}
      {!iconOnly ? children : null}
    </button>
  );
};

export interface DSSegmentedProps<T extends string = string> {
  options: Array<DSSegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  size?: DSControlSize;
  shape?: 'square' | 'rounded';
  iconOnly?: boolean;
  fixedWidth?: boolean;
  className?: string;
  'aria-label'?: string;
  'data-testid'?: string;
}

export function DSSegmented<T extends string = string>({
  options,
  value,
  onChange,
  size = 'md',
  shape = 'square',
  iconOnly = false,
  fixedWidth = false,
  className,
  'aria-label': ariaLabel,
  'data-testid': dataTestId,
}: DSSegmentedProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      data-testid={dataTestId}
      className={[
        'lm-ds-segmented',
        `lm-ds-segmented--${size}`,
        shape === 'rounded' ? 'lm-ds-segmented--rounded' : '',
        fixedWidth ? 'lm-ds-segmented--fixed' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {options.map((option) => (
        <DSSegmentedItem
          key={option.value}
          selected={option.value === value}
          disabled={option.disabled}
          iconOnly={iconOnly}
          icon={option.icon}
          size={size}
          ariaLabel={option.ariaLabel ?? (typeof option.label === 'string' ? option.label : undefined)}
          testId={option.testId}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </DSSegmentedItem>
      ))}
    </div>
  );
}

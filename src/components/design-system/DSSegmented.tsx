import React from 'react';
import { isImeComposingEvent } from '../../utils/interactionGuards';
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
  /** 页签对应的内容面板 id，用于建立 `aria-controls` 关联 */
  ariaControls?: string;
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
  ariaControls?: string;
  tabIndex?: number;
  children?: React.ReactNode;
}

const SEG_ICON_SIZE: Record<DSControlSize, number> = {
  sm: 12,
  md: 14,
  lg: 16,
};

/** 对应 Figma 组件库 `.Segmented_Item` */
export const DSSegmentedItem = React.forwardRef<HTMLButtonElement, DSSegmentedItemProps>(
  function DSSegmentedItem(
    {
      selected,
      disabled = false,
      iconOnly = false,
      icon,
      size = 'md',
      onClick,
      ariaLabel,
      testId,
      ariaControls,
      tabIndex,
      children,
    },
    ref
  ) {
    const iconNode =
      typeof icon === 'string' ? (
        <FigmaIcon name={icon as FigmaIconName} size={SEG_ICON_SIZE[size]} />
      ) : (
        icon
      );

    return (
      <button
        ref={ref}
        type="button"
        role="tab"
        aria-selected={selected}
        aria-label={ariaLabel}
        aria-controls={ariaControls}
        data-testid={testId}
        disabled={disabled}
        tabIndex={tabIndex}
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
  }
);

export interface DSSegmentedProps<T extends string = string> {
  options: Array<DSSegmentedOption<T>>;
  /** 允许缺省，便于 AntD `<Form.Item>` 等由外部注入 value/onChange 的场景 */
  value?: T;
  onChange?: (value: T) => void;
  size?: DSControlSize;
  shape?: 'square' | 'rounded';
  iconOnly?: boolean;
  fixedWidth?: boolean;
  /** 容器级禁用：禁用后所有子项不可交互，键盘导航同时失效 */
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
  'data-testid'?: string;
}

const NAV_KEYS = ['ArrowLeft', 'ArrowRight', 'Home', 'End'] as const;

export function DSSegmented<T extends string = string>({
  options,
  value,
  onChange,
  size = 'md',
  shape = 'square',
  iconOnly = false,
  fixedWidth = false,
  disabled = false,
  className,
  'aria-label': ariaLabel,
  'data-testid': dataTestId,
}: DSSegmentedProps<T>) {
  const itemRefs = React.useRef<Array<HTMLButtonElement | null>>([]);

  const enabledIndexes = options.reduce<number[]>((acc, option, index) => {
    if (!option.disabled) acc.push(index);
    return acc;
  }, []);

  const selectedIndex = options.findIndex((option) => option.value === value);
  const focusableIndex =
    selectedIndex >= 0 && enabledIndexes.includes(selectedIndex)
      ? selectedIndex
      : (enabledIndexes[0] ?? -1);

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (
      disabled
      || enabledIndexes.length === 0
      || event.repeat
      || event.altKey
      || event.ctrlKey
      || event.metaKey
      || event.shiftKey
      || isImeComposingEvent(event)
    ) {
      return;
    }
    if (!NAV_KEYS.includes(event.key as (typeof NAV_KEYS)[number])) return;

    const focusedIndex = typeof document !== 'undefined'
      ? itemRefs.current
          .slice(0, options.length)
          .findIndex((el) => el !== null && el === document.activeElement)
      : -1;
    const anchorIndex = focusedIndex >= 0 ? focusedIndex : selectedIndex;
    const currentPosition = enabledIndexes.indexOf(anchorIndex);
    let targetPosition: number;
    if (event.key === 'Home') {
      targetPosition = 0;
    } else if (event.key === 'End') {
      targetPosition = enabledIndexes.length - 1;
    } else {
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      targetPosition =
        currentPosition === -1
          ? (delta > 0 ? 0 : enabledIndexes.length - 1)
          : (currentPosition + delta + enabledIndexes.length) % enabledIndexes.length;
    }

    const targetIndex = enabledIndexes[targetPosition];
    event.preventDefault();
    itemRefs.current[targetIndex]?.focus();
    const nextValue = options[targetIndex].value;
    if (nextValue !== value) {
      onChange?.(nextValue);
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
      aria-disabled={disabled || undefined}
      data-testid={dataTestId}
      onKeyDown={handleKeyDown}
      className={[
        'lm-ds-segmented',
        `lm-ds-segmented--${size}`,
        shape === 'rounded' ? 'lm-ds-segmented--rounded' : '',
        fixedWidth ? 'lm-ds-segmented--fixed' : '',
        disabled ? 'lm-ds-segmented--disabled' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      {options.map((option, index) => (
        <DSSegmentedItem
          key={option.value}
          ref={(node) => {
            itemRefs.current[index] = node;
          }}
          selected={option.value === value}
          disabled={disabled || option.disabled}
          iconOnly={iconOnly}
          icon={option.icon}
          size={size}
          tabIndex={index === focusableIndex ? 0 : -1}
          ariaLabel={option.ariaLabel ?? (typeof option.label === 'string' ? option.label : undefined)}
          testId={option.testId}
          ariaControls={option.ariaControls}
          onClick={() => {
            if (disabled || option.disabled || option.value === value) return;
            onChange?.(option.value);
          }}
        >
          {option.label}
        </DSSegmentedItem>
      ))}
    </div>
  );
}

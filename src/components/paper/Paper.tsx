import React, { useRef } from 'react';
import { Button, Popover } from 'antd';
import type { ButtonProps, PopoverProps } from 'antd';
import './paper.css';

export { PaperModal } from './PaperModal';
export type { PaperModalAction, PaperModalKind, PaperModalProps, PaperModalSize } from './PaperModal';

type PaperPageProps = React.HTMLAttributes<HTMLElement> & {
  variant?: 'reading' | 'workbench';
};

export const PaperPage: React.FC<PaperPageProps> = ({
  variant = 'reading', className = '', children, ...props
}) => (
  <main {...props} className={`paper-page paper-page--${variant} ${className}`.trim()}>{children}</main>
);

type PaperTabsItem = { value: string; label: React.ReactNode; disabled?: boolean };
type PaperTabsProps = {
  items: PaperTabsItem[];
  activeKey: string;
  onChange: (key: string) => void;
  ariaLabel: string;
  disabled?: boolean;
  className?: string;
  testId?: string;
};

export const PaperTabs: React.FC<PaperTabsProps> = ({
  items, activeKey, onChange, ariaLabel, disabled = false, className = '', testId,
}) => {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const selectAt = (next: number) => {
    if (disabled || !items[next] || items[next].disabled) return;
    onChange(items[next].value);
    tabRefs.current[next]?.focus();
  };
  const moveSelection = (direction: number) => {
    const current = items.findIndex((item) => item.value === activeKey);
    for (let count = 0; count < items.length; count += 1) {
      const next = (current + direction + items.length) % items.length;
      if (!items[next].disabled) {
        selectAt(next);
        return;
      }
    }
  };
  const selectBoundary = (edge: 'first' | 'last') => {
    const candidates = items.map((_, index) => index);
    if (edge === 'last') candidates.reverse();
    const next = candidates.find((index) => !items[index].disabled);
    if (next !== undefined) selectAt(next);
  };
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      className={`paper-tabs ${className}`.trim()}
      data-testid={testId}
    >
      {items.map((item, index) => (
        <button
          key={item.value}
          ref={(node) => { tabRefs.current[index] = node; }}
          type="button"
          role="tab"
          aria-selected={item.value === activeKey}
          disabled={disabled || item.disabled}
          tabIndex={item.value === activeKey ? 0 : -1}
          className={`paper-tab${item.value === activeKey ? ' is-active' : ''}`}
          onClick={() => onChange(item.value)}
          onKeyDown={(event) => {
            if (event.key === 'ArrowRight') moveSelection(1);
            if (event.key === 'ArrowLeft') moveSelection(-1);
            if (event.key === 'Home') selectBoundary('first');
            if (event.key === 'End') selectBoundary('last');
          }}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
};

export const PaperButton: React.FC<ButtonProps> = ({ className = '', ...props }) => (
  <Button {...props} className={`paper-button ${className}`.trim()} />
);

export const PaperTag: React.FC<React.HTMLAttributes<HTMLSpanElement> & { tone?: 'neutral' | 'accent' | 'danger' }> = ({
  tone = 'neutral', className = '', children, ...props
}) => <span {...props} className={`paper-tag paper-tag--${tone} ${className}`.trim()}>{children}</span>;

export const PaperPopover: React.FC<PopoverProps> = ({ className = '', overlayClassName = '', ...props }) => (
  <Popover
    {...props}
    className={`paper-popover ${className}`.trim()}
    overlayClassName={`paper-floating ${overlayClassName}`.trim()}
  />
);

import React, { useId, useRef } from 'react';
import { Button, Input, Popover } from 'antd';
import type { ButtonProps, InputProps, PopoverProps } from 'antd';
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

type PaperSectionProps = React.HTMLAttributes<HTMLElement> & {
  title?: React.ReactNode;
  extra?: React.ReactNode;
};

export const PaperSection: React.FC<PaperSectionProps> = ({
  title,
  extra,
  className = '',
  children,
  ...props
}) => {
  const titleId = useId();
  return (
    <section
      {...props}
      className={`paper-section ${className}`.trim()}
      aria-labelledby={title ? titleId : props['aria-labelledby']}
    >
      {title || extra ? (
        <header className="paper-section__header">
          {title ? <h2 id={titleId} className="paper-section__title">{title}</h2> : <span />}
          {extra ? <div className="paper-section__extra">{extra}</div> : null}
        </header>
      ) : null}
      <div className="paper-section__body">{children}</div>
    </section>
  );
};

type PaperListRowProps = React.HTMLAttributes<HTMLDivElement> & {
  extra?: React.ReactNode;
};

export const PaperListRow: React.FC<PaperListRowProps> = ({
  extra,
  className = '',
  children,
  ...props
}) => (
  <div {...props} className={`paper-list-row ${className}`.trim()}>
    <div className="paper-list-row__main">{children}</div>
    {extra ? <div className="paper-list-row__extra">{extra}</div> : null}
  </div>
);

type PaperCardProps = React.HTMLAttributes<HTMLElement> & {
  title?: React.ReactNode;
  extra?: React.ReactNode;
};

export const PaperCard: React.FC<PaperCardProps> = ({ title, extra, className = '', children, ...props }) => {
  const titleId = useId();
  return (
    <section {...props} className={`paper-card ${className}`.trim()} aria-labelledby={title ? titleId : props['aria-labelledby']}>
      {title ? (
        <header className="paper-card__header">
          <h2 id={titleId} className="paper-card__title">{title}</h2>
          {extra ? <div className="paper-card__extra">{extra}</div> : null}
        </header>
      ) : null}
      <div className="paper-card__body">{children}</div>
    </section>
  );
};

export const PaperToolbar: React.FC<React.HTMLAttributes<HTMLDivElement>> = ({
  role = 'region', className = '', children, ...props
}) => <div {...props} role={role} className={`paper-toolbar ${className}`.trim()}>{children}</div>;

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

export const PaperInput: React.FC<InputProps> = ({ className = '', ...props }) => (
  <Input {...props} className={`paper-input ${className}`.trim()} />
);

export const PaperPopover: React.FC<PopoverProps> = ({ className = '', overlayClassName = '', ...props }) => (
  <Popover
    {...props}
    className={`paper-popover ${className}`.trim()}
    overlayClassName={`paper-floating ${overlayClassName}`.trim()}
  />
);

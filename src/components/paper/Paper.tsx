import React from 'react';
import { Popover } from 'antd';
import type { PopoverProps } from 'antd';
import { PAPER_MODAL_FLOATING_PANEL_CLASS } from './paperFloatingPanel';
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

export const PaperPopover: React.FC<PopoverProps> = ({ className = '', overlayClassName = '', classNames, ...props }) => {
  const rootClassName = [
    'paper-floating',
    PAPER_MODAL_FLOATING_PANEL_CLASS,
    overlayClassName,
    typeof classNames === 'object' && classNames !== null && 'root' in classNames ? classNames.root : undefined,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <Popover
      {...props}
      className={`paper-popover ${className}`.trim()}
      classNames={{
        ...(typeof classNames === 'object' && classNames !== null ? classNames : {}),
        root: rootClassName,
      }}
    />
  );
};

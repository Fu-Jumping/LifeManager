import React from 'react';
import { Popover } from 'antd';
import type { PopoverProps } from 'antd';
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

export const PaperPopover: React.FC<PopoverProps> = ({ className = '', overlayClassName = '', ...props }) => (
  <Popover
    {...props}
    className={`paper-popover ${className}`.trim()}
    overlayClassName={`paper-floating ${overlayClassName}`.trim()}
  />
);

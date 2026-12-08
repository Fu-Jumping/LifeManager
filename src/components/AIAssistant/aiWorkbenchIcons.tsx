import React from 'react';
import { FigmaIcon, type FigmaIconName } from '../design-system';

export interface AIWorkbenchIconProps {
  size?: number;
  strokeWidth?: number;
  style?: React.CSSProperties;
  className?: string;
}

const makeFigmaWorkbenchIcon = (iconName: FigmaIconName) => {
  const Component: React.FC<AIWorkbenchIconProps> = ({
    size = 14,
    style,
    className,
  }) => (
    <FigmaIcon
      name={iconName}
      size={size}
      style={style}
      className={className}
      aria-hidden={true}
    />
  );
  return Component;
};

export const LeafIcon = makeFigmaWorkbenchIcon('leaf');
export const ClipboardIcon = makeFigmaWorkbenchIcon('clipboard');
export const BoltIcon = makeFigmaWorkbenchIcon('bolt');
export const FileTextIcon = makeFigmaWorkbenchIcon('file-text');
export const WrenchIcon = makeFigmaWorkbenchIcon('wrench');
export const ClockIcon = makeFigmaWorkbenchIcon('clock');
export const CalendarIcon = makeFigmaWorkbenchIcon('calendar');
export const SparkleIcon = makeFigmaWorkbenchIcon('sparkle');
export const UserIcon = makeFigmaWorkbenchIcon('user');
export const GlobeIcon = makeFigmaWorkbenchIcon('globe');
export const BookIcon = makeFigmaWorkbenchIcon('book');
export const BroomIcon = makeFigmaWorkbenchIcon('broom');
export const SendIcon = makeFigmaWorkbenchIcon('send');
export const StopIcon: React.FC<AIWorkbenchIconProps> = ({
  size = 14,
  style,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="currentColor"
    aria-hidden={true}
    style={style}
    className={className}
  >
    <rect x="3" y="3" width="10" height="10" rx="2" />
  </svg>
);
export const MoonIcon = makeFigmaWorkbenchIcon('moon');
export const LightbulbIcon = makeFigmaWorkbenchIcon('lightbulb');
export const CheckIcon = makeFigmaWorkbenchIcon('check');
export const CloseIcon = makeFigmaWorkbenchIcon('close');
export const ChevronDownIcon = makeFigmaWorkbenchIcon('chevron-down');
export const ChevronUpIcon = makeFigmaWorkbenchIcon('chevron-up');
export const ChevronRightIcon = makeFigmaWorkbenchIcon('chevron-right');
export const ArrowRightIcon = makeFigmaWorkbenchIcon('arrow-right');
export const MessageQuestionIcon = makeFigmaWorkbenchIcon('message-question');
export const SunIcon = makeFigmaWorkbenchIcon('sun');
export const CopyIcon = makeFigmaWorkbenchIcon('copy');
export const RetryIcon = makeFigmaWorkbenchIcon('refresh');
export const ArrowDownIcon = makeFigmaWorkbenchIcon('arrow-down');
export const PenLineIcon = makeFigmaWorkbenchIcon('edit');
export const HistoryIcon = makeFigmaWorkbenchIcon('clock');
export const SearchIcon = makeFigmaWorkbenchIcon('search');
export const RefreshIcon = makeFigmaWorkbenchIcon('refresh');
export const AlertIcon = makeFigmaWorkbenchIcon('warning');
export const PanelLeftIcon = makeFigmaWorkbenchIcon('sidebar-left');
export const PanelRightIcon = makeFigmaWorkbenchIcon('sidebar-right');
export const MemoryStackIcon = makeFigmaWorkbenchIcon('memory-stack');
export const PlusIcon = makeFigmaWorkbenchIcon('plus');
export const ChevronsLeftIcon = makeFigmaWorkbenchIcon('chevron-left');
export const ChevronsRightIcon = makeFigmaWorkbenchIcon('chevron-right');

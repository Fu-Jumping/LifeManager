import React from 'react';
import type { AIQuickTaskModeIcon } from '../../shared/ai/quickTaskModes';
import { FigmaIcon, type FigmaIconName } from '../design-system';

export interface AIWorkbenchIconProps {
  size?: number;
  strokeWidth?: number;
  active?: boolean;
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

const makeStatefulFigmaWorkbenchIcon = (
  outlineName: FigmaIconName,
  filledName: FigmaIconName,
) => {
  const Component: React.FC<AIWorkbenchIconProps> = ({
    size = 14,
    active = false,
    style,
    className,
  }) => (
    <FigmaIcon
      name={active ? filledName : outlineName}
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
export const PanelLeftIcon = makeStatefulFigmaWorkbenchIcon('sidebar-left', 'sidebar-left-filled');
export const PanelRightIcon = makeStatefulFigmaWorkbenchIcon('sidebar-right', 'sidebar-right-filled');
export const WorkbenchIcon = makeStatefulFigmaWorkbenchIcon('appstore', 'appstore-filled');
export const MemoryStackIcon = makeStatefulFigmaWorkbenchIcon('memory-stack', 'memory-stack-filled');
export const PlusIcon = makeFigmaWorkbenchIcon('plus');
export const ChevronsLeftIcon = makeFigmaWorkbenchIcon('chevron-left');
export const ChevronsRightIcon = makeFigmaWorkbenchIcon('chevron-right');
export const ExpandIcon = makeFigmaWorkbenchIcon('expand');
export const EyeOffIcon = makeFigmaWorkbenchIcon('eye-off');
export const InboxIcon = makeFigmaWorkbenchIcon('inbox');
export const CheckCircleIcon = makeFigmaWorkbenchIcon('check-circle');
export const LockIcon = makeFigmaWorkbenchIcon('lock');
export const UnlockIcon = makeFigmaWorkbenchIcon('unlock');
export const TrashIcon = makeFigmaWorkbenchIcon('trash');

export const LoaderIcon: React.FC<AIWorkbenchIconProps> = ({
  size = 15,
  style,
  className,
}) => (
  <FigmaIcon
    name="loader"
    size={size}
    spin
    style={style}
    className={className}
    aria-hidden={true}
  />
);

export const AlignLeftIcon: React.FC<AIWorkbenchIconProps> = ({
  size = 14,
  strokeWidth = 1.9,
  style,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    aria-hidden={true}
    style={style}
    className={className}
  >
    <path d="M2.5 4h11" />
    <path d="M2.5 8h7.5" />
    <path d="M2.5 12h9.5" />
  </svg>
);

export const ShieldIcon: React.FC<AIWorkbenchIconProps> = ({
  size = 14,
  strokeWidth = 1.7,
  style,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden={true}
    style={style}
    className={className}
  >
    <path d="M8 1.75L13 3.75V7.5C13 10.75 10.85 13.3 8 14.25C5.15 13.3 3 10.75 3 7.5V3.75L8 1.75Z" />
  </svg>
);

export const ShieldAlertIcon: React.FC<AIWorkbenchIconProps> = ({
  size = 16,
  strokeWidth = 1.8,
  style,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden={true}
    style={style}
    className={className}
  >
    <path d="M8 1.75L13 3.75V7.5C13 10.75 10.85 13.3 8 14.25C5.15 13.3 3 10.75 3 7.5V3.75L8 1.75Z" />
    <path d="M8 5.25V8.25" />
    <circle cx="8" cy="10.75" r="0.6" fill="currentColor" stroke="none" />
  </svg>
);

export const PinIcon: React.FC<AIWorkbenchIconProps> = ({
  size = 12,
  strokeWidth = 1.05,
  style,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden={true}
    style={style}
    className={className}
  >
    <path d="M5.5 2.5H10.5L9.75 6.25L12 8.5V9.75H4V8.5L6.25 6.25L5.5 2.5Z" />
    <path d="M8 9.75V14" />
  </svg>
);

export const PinOffIcon: React.FC<AIWorkbenchIconProps> = ({
  size = 12,
  strokeWidth = 1.05,
  style,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden={true}
    style={style}
    className={className}
  >
    <path d="M5.5 2.5H10.5L9.75 6.25L12 8.5V9.75H9.75" />
    <path d="M6.25 6.25L4 8.5V9.75H7.25" />
    <path d="M8 9.75V14" />
    <path d="M2.5 2.5L13.5 13.5" />
  </svg>
);

export const UndoIcon: React.FC<AIWorkbenchIconProps> = ({
  size = 13,
  strokeWidth = 1.9,
  style,
  className,
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden={true}
    style={style}
    className={className}
  >
    <path d="M5.25 2.5L2.5 5.25L5.25 8" />
    <path d="M2.75 5.25H9.5C11.71 5.25 13.5 7.04 13.5 9.25C13.5 11.46 11.71 13.25 9.5 13.25H5.25" />
  </svg>
);

export interface QuickModeIconProps {
  icon: AIQuickTaskModeIcon;
  size?: number;
  strokeWidth?: number;
}

/** 快捷模式图标统一映射（欢迎卡片 / 输入区标签 / `+` 与 `/` 菜单共用）。 */
export const QuickModeIcon: React.FC<QuickModeIconProps> = ({
  icon,
  size = 14,
  strokeWidth = 2.05,
}) => {
  switch (icon) {
    case 'moon':
      return <MoonIcon size={size} strokeWidth={strokeWidth} />;
    case 'book':
      return <BookIcon size={size} strokeWidth={strokeWidth} />;
    case 'pen-line':
      return <PenLineIcon size={size} strokeWidth={strokeWidth} />;
    case 'history':
      return <HistoryIcon size={size} strokeWidth={strokeWidth} />;
    case 'calendar':
      return <CalendarIcon size={size} strokeWidth={strokeWidth} />;
    case 'sun':
      return <SunIcon size={size} strokeWidth={strokeWidth} />;
    case 'file-text':
      return <FileTextIcon size={size} strokeWidth={strokeWidth} />;
    case 'clipboard':
      return <ClipboardIcon size={size} strokeWidth={strokeWidth} />;
    default:
      return <SparkleIcon size={size} strokeWidth={strokeWidth} />;
  }
};

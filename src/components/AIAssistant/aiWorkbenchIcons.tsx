import type { CSSProperties } from 'react';

/* AI 工作台图标族（内联 SVG 重绘版）。
   背景：.design/.figma 导出的图标 SVG 为加密二进制、不可解码（见
   docs/plans/2026-10-11-ai-assistant-design-replication-plan.md 裁定 R11），
   本组图标按 87_2 / 87_534 渲染对照图 1:1 重绘，线宽/圆角对齐设计稿观感，
   颜色走 currentColor，由使用处 CSS 控制深浅。 */

export interface AIWorkbenchIconProps {
  size?: number;
  strokeWidth?: number;
  style?: CSSProperties;
}

const base = (size: number, strokeWidth: number, style?: CSSProperties) => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none' as const,
  stroke: 'currentColor',
  strokeWidth,
  // 注意：React 的 SVG 属性名是 strokeLinecap / strokeLinejoin（小写 c/j）。
  // 写成 strokeLineCap / strokeLineJoin 会触发「Invalid DOM property」并被丢弃，
  // 圆线帽/圆角接合实际不生效，图标观感与设计稿不一致。
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
  style,
});

export const LeafIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M11 21A8 8 0 0 1 3 13c0-5 4-9.5 11-11 1.5 9-1 14-5.5 16.5" />
    <path d="M4.5 14.5C8 14 11.5 11.5 13 8" />
  </svg>
);

export const ClipboardIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <rect x="5" y="4" width="14" height="17" rx="2.5" />
    <rect x="9" y="2" width="6" height="4" rx="1.2" />
    <path d="M9 11h6M9 15h4" />
  </svg>
);

export const BoltIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M13 2 4.5 13.5H11L10 22l8.5-11.5H13L13 2z" />
  </svg>
);

export const FileTextIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M14 2.5H7A2 2 0 0 0 5 4.5v15a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7.5L14 2.5z" />
    <path d="M14 2.5v5h5" />
    <path d="M9 13h6M9 17h4" />
  </svg>
);

export const WrenchIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M14.5 6.5a5 5 0 0 0-6.4 6.4L3 18l3 3 5.1-5.1a5 5 0 0 0 6.4-6.4l-3 3-2.5-2.5 2.5-3z" />
  </svg>
);

export const ClockIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3.5 2" />
  </svg>
);

export const CalendarIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <rect x="4" y="5" width="16" height="16" rx="2.5" />
    <path d="M4 10.5h16M8.5 2.5v4M15.5 2.5v4" />
  </svg>
);

export const SparkleIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9L12 3z" />
  </svg>
);

export const UserIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <circle cx="12" cy="8" r="4" />
    <path d="M4.5 20.5c0-3.8 3.4-5.8 7.5-5.8s7.5 2 7.5 5.8" />
  </svg>
);

export const GlobeIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <circle cx="12" cy="12" r="9" />
    <path d="M3 12h18" />
    <path d="M12 3a13.5 13.5 0 0 1 0 18M12 3a13.5 13.5 0 0 0 0 18" />
  </svg>
);

export const BookIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M4.5 19.5V5a2.5 2.5 0 0 1 2.5-2.5h12.5V17H7a2.5 2.5 0 0 0-2.5 2.5zm0 0A2.5 2.5 0 0 0 7 22h12.5" />
  </svg>
);

export const BroomIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M20 4 10.5 13.5" />
    <path d="M10.5 13.5 6 18c-1 1-1 3 .8 3H12l3.5-3.5-5-4z" />
  </svg>
);

export const SendIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M21.5 2.5 11 13" />
    <path d="M21.5 2.5 14.5 21.5l-3.5-8.5-8.5-3.5 19-7z" />
  </svg>
);

export const MoonIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M20.5 13.5A8.5 8.5 0 1 1 10.5 3.5a7 7 0 0 0 10 10z" />
  </svg>
);

export const LightbulbIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M12 2.5a6.5 6.5 0 0 0-3.7 11.8c.8.6 1.2 1.4 1.2 2.2h5c0-.8.4-1.6 1.2-2.2A6.5 6.5 0 0 0 12 2.5z" />
    <path d="M9.5 20h5M10.5 22.5h3" />
  </svg>
);

export const CheckIcon = ({ size = 14, strokeWidth = 2.5, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M20 6.5 9.5 17 4 11.5" />
  </svg>
);

export const CloseIcon = ({ size = 14, strokeWidth = 2.2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M18 6 6 18M6 6l12 12" />
  </svg>
);

export const ChevronDownIcon = ({ size = 14, strokeWidth = 2.2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M6 9.5l6 6 6-6" />
  </svg>
);

export const ChevronUpIcon = ({ size = 14, strokeWidth = 2.2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M6 14.5l6-6 6 6" />
  </svg>
);

export const ChevronRightIcon = ({ size = 14, strokeWidth = 2.2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M9.5 6l6 6-6 6" />
  </svg>
);

export const ArrowRightIcon = ({ size = 14, strokeWidth = 2.2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M4.5 12h15M13.5 6l6 6-6 6" />
  </svg>
);

export const MessageQuestionIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M21 12a8.5 8.5 0 0 1-8.5 8.5c-1.6 0-3-.4-4.3-1.1L3 21l1.7-4.6A8.5 8.5 0 1 1 21 12z" />
    <path d="M10 9.2a2.1 2.1 0 0 1 4.1.6c0 1.4-2.1 1.7-2.1 3" />
    <path d="M12 16.2h.01" />
  </svg>
);

export const SunIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5 5l1.8 1.8M17.2 17.2 19 19M19 5l-1.8 1.8M6.8 17.2 5 19" />
  </svg>
);

export const CopyIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <rect x="9" y="9" width="12" height="12" rx="2.5" />
    <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
  </svg>
);

export const RetryIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M3 12a9 9 0 1 0 2.6-6.3" />
    <path d="M3 4v5h5" />
  </svg>
);

export const ArrowDownIcon = ({ size = 14, strokeWidth = 2.2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M12 4.5v15M6 13.5l6 6 6-6" />
  </svg>
);

export const PenLineIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
  </svg>
);

export const HistoryIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M3 12a9 9 0 1 0 2.6-6.3" />
    <path d="M3 4v5h5" />
    <path d="M12 7v5l3 2" />
  </svg>
);

export const SearchIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <circle cx="11" cy="11" r="6.5" />
    <path d="m16 16 4.5 4.5" />
  </svg>
);

export const RefreshIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M20 12a8 8 0 1 1-2.34-5.66" />
    <path d="M20 4v4h-4" />
  </svg>
);

export const AlertIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M10.3 3.8 1.8 18.5A2 2 0 0 0 3.5 21.5h17a2 2 0 0 0 1.7-3L13.7 3.8a2 2 0 0 0-3.4 0z" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </svg>
);

export const PanelLeftIcon = ({ size = 14, strokeWidth = 2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <rect x="3" y="4" width="18" height="16" rx="2.5" />
    <path d="M9.5 4v16" />
  </svg>
);

export const PlusIcon = ({ size = 14, strokeWidth = 2.2, style }: AIWorkbenchIconProps) => (
  <svg {...base(size, strokeWidth, style)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);

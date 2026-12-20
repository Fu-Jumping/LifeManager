/**
 * 项目陪跑左栏公共构件（原型 15748-15923）。
 * 三个子页各自的 rail 内容（筛选组 + 速览组）由所在 Panel 用这些原子拼装，
 * 再经 React portal 挂到页面骨架的 .pc-rail 容器（project-companion-left-rail）。
 */
import React from 'react';
import { FigmaIcon, type FigmaIconName } from '../../../components/design-system';

export const PcRailGroup: React.FC<{
  label?: string;
  count?: React.ReactNode;
  ariaLabel?: string;
  children: React.ReactNode;
}> = ({ label, count, ariaLabel, children }) => (
  <div className="pc-rail__group" role={ariaLabel ? 'group' : undefined} aria-label={ariaLabel}>
    {label ? (
      <div className="pc-rail__head">
        <span>{label}</span>
        {count !== undefined ? <span>{count}</span> : null}
      </div>
    ) : null}
    {children}
  </div>
);

export const PcRailItem: React.FC<{
  icon?: FigmaIconName | 'pc-all' | React.ReactNode;
  label: string;
  count?: React.ReactNode;
  pressed: boolean;
  onSelect: () => void;
  ariaLabel?: string;
  testId?: string;
}> = ({ icon, label, count, pressed, onSelect, ariaLabel, testId }) => (
  <button
    type="button"
    className="pc-rail__item"
    aria-pressed={pressed}
    aria-label={ariaLabel}
    title={label}
    data-testid={testId}
    onClick={onSelect}
  >
    {icon === 'pc-all'
      ? <PcAllGlyph />
      : typeof icon === 'string'
        ? <FigmaIcon name={icon as FigmaIconName} size={14} aria-hidden />
        : icon}
    <span className="pc-rail__label">{label}</span>
    {count !== undefined ? <span className="pc-rail__count">{count}</span> : null}
  </button>
);

export const PcFeedRow: React.FC<{
  date?: string;
  title: string;
  value?: string;
  negative?: boolean;
  selected?: boolean;
  onSelect: () => void;
  ariaLabel?: string;
  testId?: string;
}> = ({ date, title, value, negative = false, selected, onSelect, ariaLabel, testId }) => (
  <button
    type="button"
    className={`pc-feed-row${selected ? ' is-selected' : ''}`}
    aria-label={ariaLabel}
    title={value ? `${title} · ${value}` : title}
    data-testid={testId}
    onClick={onSelect}
  >
    {date ? <span className="pc-feed-row__date">{date}</span> : null}
    <span className="pc-feed-row__title">{title}</span>
    {value !== undefined ? <span className={`pc-feed-row__val${negative ? ' is-negative' : ''}`}>{value}</span> : null}
  </button>
);

/** 空态小字（原型 rail 流水空态行内文案，原型行 33413/33653/33800） */
export const PcRailEmptyLine: React.FC<{ text: string }> = ({ text }) => (
  <div className="pc-rail__empty-line">{text}</div>
);

/**
 * 原型 PC_SVG.all（圆内加号）内联 SVG 原样保留（决策 P-7，Batch B 先例）。
 * 原型行 33304；图标注册表无同名图标，不新增手写图标库。
 */
export const PcAllGlyph: React.FC = () => (
  <svg className="i" viewBox="0 0 96 96" aria-hidden="true" focusable="false">
    <circle cx="48" cy="48" r="34" strokeWidth="6" stroke="currentColor" fill="none" />
    <path d="M32 48H64M48 32V64" strokeWidth="6" strokeLinecap="round" stroke="currentColor" fill="none" />
  </svg>
);

/**
 * 原型 PC_SVG.tag（标签形）内联 SVG 原样保留（决策 P-7）。
 * 原型行 33314。
 */
export const PcTagGlyph: React.FC = () => (
  <svg className="i" viewBox="0 0 96 96" aria-hidden="true" focusable="false">
    <path d="M20 48V20H48L78 50L50 78L20 48Z" strokeWidth="6" strokeLinejoin="round" stroke="currentColor" fill="none" />
    <circle cx="34" cy="34" r="4" fill="currentColor" />
  </svg>
);

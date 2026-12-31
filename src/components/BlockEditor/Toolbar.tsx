import React from 'react';
import { Tooltip } from 'antd';
import type { BlockType } from '../../utils/markdownUtils';
import { paperFloatingPanelClassNames } from '../paper';
import { DSButton, DSGhostButton } from '../design-system';

interface ToolbarProps {
  onToggleType: (type: BlockType) => void;
  onToggleBold: () => void;
  onAddImage: () => void | Promise<void>;
  currentType: BlockType | null;
  activeFormats?: string[];
}

const toolbarTooltipClassNames = { root: paperFloatingPanelClassNames.tooltip };

interface ToolbarActionButtonProps {
  active?: boolean;
  ariaLabel?: string;
  icon?: 'font-size' | 'bold' | 'list-unordered' | 'list-ordered' | 'check-square' | 'file-image';
  iconOnly?: boolean;
  onClick: () => void;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

const ToolbarActionButton: React.FC<ToolbarActionButtonProps> = ({
  active = false,
  ariaLabel,
  icon,
  iconOnly = false,
  onClick,
  style,
  children,
}) => (
  active ? (
    <DSButton
      size="sm"
      intent="themed"
      mode="primary"
      iconOnly={iconOnly}
      icon={icon}
      aria-label={ariaLabel}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      style={style}
    >
      {children}
    </DSButton>
  ) : (
    <DSGhostButton
      size="sm"
      iconOnly={iconOnly}
      icon={icon}
      aria-label={ariaLabel}
      aria-pressed={active}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      style={style}
    >
      {children}
    </DSGhostButton>
  )
);

const Toolbar: React.FC<ToolbarProps> = ({ onToggleType, onToggleBold, onAddImage, currentType, activeFormats = [] }) => {
  const isBold = activeFormats.includes('bold');

  return (
    <div className="block-editor-toolbar" style={{ padding: '4px 8px', display: 'flex', gap: 4, flexWrap: 'wrap' }}>
      <Tooltip title="普通文本" classNames={toolbarTooltipClassNames}>
        <span>
          <ToolbarActionButton
            ariaLabel="普通文本"
            active={!currentType || currentType === 'p'}
            iconOnly
            icon="font-size"
            onClick={() => onToggleType('p')}
          />
        </span>
      </Tooltip>
      <Tooltip
        title={typeof navigator !== 'undefined' && /mac|darwin/i.test(navigator.platform || navigator.userAgent || '') ? '加粗 (⌘B)' : '加粗 (Ctrl+B)'}
        classNames={toolbarTooltipClassNames}
      >
        <span>
          <ToolbarActionButton
            ariaLabel="加粗"
            active={isBold}
            iconOnly
            icon="bold"
            onClick={onToggleBold}
          />
        </span>
      </Tooltip>
      <Tooltip title="标题 1" classNames={toolbarTooltipClassNames}>
        <span>
          <ToolbarActionButton
            style={{ padding: '0 4px', minWidth: 'auto' }}
            active={currentType === 'h1'}
            onClick={() => onToggleType('h1')}
          >
            H1
          </ToolbarActionButton>
        </span>
      </Tooltip>
      <Tooltip title="标题 2" classNames={toolbarTooltipClassNames}>
        <span>
          <ToolbarActionButton
            style={{ padding: '0 4px', minWidth: 'auto' }}
            active={currentType === 'h2'}
            onClick={() => onToggleType('h2')}
          >
            H2
          </ToolbarActionButton>
        </span>
      </Tooltip>
      <Tooltip title="标题 3" classNames={toolbarTooltipClassNames}>
        <span>
          <ToolbarActionButton
            style={{ padding: '0 4px', minWidth: 'auto' }}
            active={currentType === 'h3'}
            onClick={() => onToggleType('h3')}
          >
            H3
          </ToolbarActionButton>
        </span>
      </Tooltip>
      
      <Tooltip title="无序列表" classNames={toolbarTooltipClassNames}>
        <span>
          <ToolbarActionButton
            ariaLabel="无序列表"
            active={currentType === 'ul'}
            iconOnly
            icon="list-unordered"
            onClick={() => onToggleType('ul')}
          />
        </span>
      </Tooltip>
      <Tooltip title="有序列表" classNames={toolbarTooltipClassNames}>
        <span>
          <ToolbarActionButton
            ariaLabel="有序列表"
            active={currentType === 'ol'}
            iconOnly
            icon="list-ordered"
            onClick={() => onToggleType('ol')}
          />
        </span>
      </Tooltip>
      <Tooltip title="待办列表" classNames={toolbarTooltipClassNames}>
        <span>
          <ToolbarActionButton
            ariaLabel="待办列表"
            active={currentType === 'checkbox'}
            iconOnly
            icon="check-square"
            onClick={() => onToggleType('checkbox')}
          />
        </span>
      </Tooltip>

      <Tooltip title="插入图片" classNames={toolbarTooltipClassNames}>
        <span>
          <ToolbarActionButton
            ariaLabel="插入图片"
            iconOnly
            icon="file-image"
            onClick={onAddImage}
          />
        </span>
      </Tooltip>
    </div>
  );
};

export default Toolbar;

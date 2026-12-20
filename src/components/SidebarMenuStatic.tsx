import React from 'react';
import { Tooltip } from 'antd';
import type { SidebarMenuNavItem } from './sidebarMenuTypes';

type SidebarMenuStaticProps = {
  items: SidebarMenuNavItem[];
  currentKey: string;
  collapsed: boolean;
  onNavigate: (key: string) => void;
};

const SidebarMenuStatic: React.FC<SidebarMenuStaticProps> = ({
  items,
  currentKey,
  collapsed,
  onNavigate,
}) => {
  const sidebarStateClass = collapsed ? 'sidebar-item--collapsed' : 'sidebar-item--expanded';

  return (
    <div className="lm-sidebar-menu-list">
      {items.map((item) => (
        <Tooltip
          key={item.key}
          title={collapsed ? item.label : ''}
          placement="right"
          trigger={collapsed ? ['hover', 'focus'] : []}
          mouseEnterDelay={0.1}
        >
          <div
            role="button"
            tabIndex={0}
            aria-current={currentKey === item.key ? 'page' : undefined}
            onClick={() => onNavigate(item.key)}
            onKeyDown={(event) => {
              if (event.repeat) return;
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                onNavigate(item.key);
              }
            }}
            className={`sidebar-item ${sidebarStateClass}${item.key === '11' ? ' sidebar-item--ai' : ''} ${currentKey === item.key ? 'active' : ''}`}
            data-testid={`sidebar-nav-${item.key}`}
            style={{
              userSelect: 'none',
              cursor: 'pointer',
              WebkitAppRegion: 'no-drag',
            } as React.CSSProperties}
          >
            <span
              className="sidebar-item__icon"
              aria-hidden="true"
            >
              {item.icon}
            </span>
            <span className="sidebar-item__label">
              {item.label}
            </span>
          </div>
        </Tooltip>
      ))}
    </div>
  );
};

export default SidebarMenuStatic;

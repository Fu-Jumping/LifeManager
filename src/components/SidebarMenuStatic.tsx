import React from 'react';
import { Tooltip } from 'antd';
import { useSidebarActivePill } from '../hooks/useSidebarActivePill';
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
  const orderSignature = items.map((item) => item.key).join(',');
  const { listRef, metrics } = useSidebarActivePill(currentKey, orderSignature, false);

  return (
    <div
      ref={listRef}
      className={`lm-sidebar-menu-list${metrics.ready ? ' lm-sidebar-menu-list--pill-ready' : ''}${metrics.suppressIconPop ? ' lm-sidebar-menu-list--suppress-icon-pop' : ''}`}
    >
      {metrics.ready ? (
        <span
          aria-hidden="true"
          data-testid="sidebar-active-pill"
          className={`lm-sidebar-active-pill${metrics.animate ? ' lm-sidebar-active-pill--animated' : ''}`}
          style={{
            height: `${metrics.height}px`,
            transform: `translate3d(0, ${metrics.top}px, 0)`,
          }}
        />
      ) : null}
      {items.map((item) => (
        <Tooltip
          key={item.key}
          title={collapsed ? item.label : ''}
          placement="right"
          trigger={collapsed ? ['hover', 'focus'] : []}
          mouseEnterDelay={0.1}
        >
          <div
            data-sidebar-key={item.key}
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

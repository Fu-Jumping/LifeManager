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
  return (
    <div style={{ padding: '0 8px' }}>
      {items.map((item) => (
        <Tooltip
          key={item.key}
          title={collapsed ? item.label : ''}
          placement="right"
          trigger={collapsed ? ['hover'] : []}
          mouseEnterDelay={0.1}
        >
          <div
            onClick={() => onNavigate(item.key)}
            className={`sidebar-item ${currentKey === item.key ? 'active' : ''}`}
            style={{
              userSelect: 'none',
              padding: '12px 16px',
              margin: '4px 0',
              borderRadius: 8,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: collapsed ? 'center' : 'flex-start',
              gap: 12,
            }}
          >
            <span
              style={{
                fontSize: 18,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: 24,
                height: 24,
                flexShrink: 0,
              }}
            >
              {item.icon}
            </span>
            {!collapsed && (
              <span
                style={{
                  fontSize: 14,
                  fontWeight: 500,
                  flex: 1,
                  overflow: 'hidden',
                  whiteSpace: 'nowrap',
                  textOverflow: 'ellipsis',
                }}
              >
                {item.label}
              </span>
            )}
          </div>
        </Tooltip>
      ))}
    </div>
  );
};

export default SidebarMenuStatic;

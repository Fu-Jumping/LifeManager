import React from 'react';
import { Tooltip } from 'antd';
import { HolderOutlined } from '@ant-design/icons';
import { DragDropContext, Draggable, Droppable } from '@hello-pangea/dnd';
import type { SidebarDragResult, SidebarMenuNavItem } from './sidebarMenuTypes';

type SidebarMenuDndProps = {
  items: SidebarMenuNavItem[];
  currentKey: string;
  collapsed: boolean;
  onNavigate: (key: string) => void;
  onDragEnd: (result: SidebarDragResult) => void;
};

const SidebarMenuDnd: React.FC<SidebarMenuDndProps> = ({
  items,
  currentKey,
  collapsed,
  onNavigate,
  onDragEnd,
}) => {
  return (
    <DragDropContext onDragEnd={onDragEnd}>
      <Droppable droppableId="sidebar-menu">
        {(provided) => (
          <div
            {...provided.droppableProps}
            ref={provided.innerRef}
            style={{ padding: '0 8px' }}
          >
            {items.map((item, index) => (
              <Draggable key={item.key} draggableId={item.key} index={index}>
                {(dragProvided, snapshot) => (
                  <Tooltip
                    title={collapsed ? item.label : ''}
                    placement="right"
                    trigger={collapsed ? ['hover'] : []}
                    mouseEnterDelay={0.1}
                  >
                    <div
                      ref={dragProvided.innerRef}
                      {...dragProvided.draggableProps}
                      {...dragProvided.dragHandleProps}
                      onClick={() => onNavigate(item.key)}
                      className={`sidebar-item ${currentKey === item.key ? 'active' : ''} ${snapshot.isDragging ? 'dragging' : ''}`}
                      style={{
                        ...dragProvided.draggableProps.style,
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
                      {!collapsed && snapshot.isDragging && (
                        <HolderOutlined style={{ color: 'rgba(255,255,255,0.5)' }} />
                      )}
                    </div>
                  </Tooltip>
                )}
              </Draggable>
            ))}
            {provided.placeholder}
          </div>
        )}
      </Droppable>
    </DragDropContext>
  );
};

export default SidebarMenuDnd;

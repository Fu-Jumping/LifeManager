import React from 'react';
import { Tooltip } from 'antd';
import { DragDropContext, Draggable, Droppable } from '@hello-pangea/dnd';
import { FigmaIcon } from './design-system';
import type { SidebarDragResult, SidebarMenuNavItem } from './sidebarMenuTypes';

type ElectronDragRegionStyle = React.CSSProperties & {
  WebkitAppRegion?: 'drag' | 'no-drag';
};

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
  const sidebarStateClass = collapsed ? 'sidebar-item--collapsed' : 'sidebar-item--expanded';

  const handleDragEnd = (result: SidebarDragResult) => {
    if (!result.destination || result.destination.index === result.source.index) {
      return;
    }
    onDragEnd(result);
  };

  return (
    <DragDropContext onDragEnd={handleDragEnd}>
      <Droppable droppableId="sidebar-menu">
        {(provided) => (
          <div
            {...provided.droppableProps}
            ref={provided.innerRef}
            className="lm-sidebar-menu-list"
          >
            {items.map((item, index) => (
              <Draggable key={item.key} draggableId={item.key} index={index}>
                {(dragProvided, snapshot) => {
                  const itemStyle: ElectronDragRegionStyle = {
                    ...(dragProvided.draggableProps.style as React.CSSProperties | undefined),
                    userSelect: 'none',
                    cursor: 'pointer',
                    WebkitAppRegion: 'no-drag',
                  };
                  const dragHandleKeyDown = (
                    dragProvided.dragHandleProps as
                      | { onKeyDown?: React.KeyboardEventHandler<HTMLDivElement> }
                      | null
                      | undefined
                  )?.onKeyDown;
                  const dragHandleClassName = `sidebar-item__drag-handle${!collapsed && snapshot.isDragging ? ' sidebar-item__drag-handle--visible' : ''}`;

                  return (
                    <Tooltip
                      title={collapsed ? item.label : ''}
                      placement="right"
                      trigger={collapsed ? ['hover', 'focus'] : []}
                      mouseEnterDelay={0.1}
                    >
                      <div
                        ref={dragProvided.innerRef}
                        {...dragProvided.draggableProps}
                        {...dragProvided.dragHandleProps}
                        data-sidebar-key={item.key}
                        role="button"
                        tabIndex={dragProvided.dragHandleProps?.tabIndex ?? 0}
                        aria-current={currentKey === item.key ? 'page' : undefined}
                        onClick={() => onNavigate(item.key)}
                        onKeyDown={(event) => {
                          dragHandleKeyDown?.(event);
                          if (event.repeat) return;
                          if (!event.defaultPrevented && event.key === 'Enter') {
                            event.preventDefault();
                            onNavigate(item.key);
                          }
                        }}
                        className={`sidebar-item ${sidebarStateClass}${item.key === '11' ? ' sidebar-item--ai' : ''} ${currentKey === item.key ? 'active' : ''} ${snapshot.isDragging ? 'dragging' : ''}`}
                        data-testid={`sidebar-nav-${item.key}`}
                        style={itemStyle}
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
                        <FigmaIcon name="holder" size={14} className={dragHandleClassName} />
                      </div>
                    </Tooltip>
                  );
                }}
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

// src/pages/Calendar/components/WeekView/TimeGrid.tsx
import React, { useRef } from 'react';
import { Typography } from 'antd';
import dayjs from 'dayjs';
import { Droppable } from '@hello-pangea/dnd';
import { DEFAULT_START_HOUR, DEFAULT_END_HOUR, HOUR_HEIGHT, TIME_COLUMN_WIDTH } from '../../utils';
import CurrentTimeIndicator from './CurrentTimeIndicator';

const { Text } = Typography;

interface TimeGridProps {
    date: dayjs.Dayjs; // Start of the week
    startHour?: number;
    endHour?: number;
    children?: React.ReactNode;
}

const TimeGrid: React.FC<TimeGridProps> = ({ 
    date, 
    startHour = DEFAULT_START_HOUR, 
    endHour = DEFAULT_END_HOUR,
    children 
}) => {
    const hours = Array.from({ length: endHour - startHour + 1 }, (_, i) => startHour + i);
    const containerRef = useRef<HTMLDivElement>(null);
    const today = dayjs();

    return (
        <div 
            ref={containerRef}
            className="week-view-time-grid"
            style={{ 
                display: 'flex', 
                position: 'relative', 
                height: hours.length * HOUR_HEIGHT,
                minWidth: '100%',
                userSelect: 'none'
            }}
        >
            {/* Time Column */}
            <div className="week-view-time-column" style={{
                width: TIME_COLUMN_WIDTH, 
                flexShrink: 0, 
                borderRight: '1px solid var(--week-view-grid-line-strong)',
                background: 'var(--color-bg-subtle)',
                position: 'sticky',
                left: 0,
                zIndex: 10
            }}>
                {hours.map(hour => (
                        <div
                            key={hour}
                            className="week-view-time-row-label"
                        style={{ 
                            height: HOUR_HEIGHT, 
                            borderBottom: '1px solid var(--week-view-grid-line)',
                            display: 'flex',
                            justifyContent: 'flex-end',
                            alignItems: 'flex-start',
                            padding: '2px 8px 0 0',
                            boxSizing: 'border-box',
                        }}
                    >
                        <Text type="secondary" style={{ fontSize: 12 }}>
                            {hour}:00
                        </Text>
                    </div>
                ))}
            </div>

            {/* Grid Columns (Days) */}
            <div style={{ flex: 1, display: 'flex', position: 'relative' }}>
                {/* Horizontal Grid Lines */}
                <div style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 0 }}>
                    {hours.map(hour => (
                        <div 
                            key={`line-${hour}`} 
                            className="week-view-time-grid__hour-line"
                            style={{ 
                                height: HOUR_HEIGHT, 
                                borderBottom: '1px solid var(--week-view-grid-line)',
                                boxSizing: 'border-box'
                            }} 
                        />
                    ))}
                </div>

                {/* Day Columns */}
                {Array.from({ length: 7 }).map((_, dayIndex) => {
                    const currentDay = date.add(dayIndex, 'day');
                    const isToday = currentDay.isSame(today, 'day');
                    
                    const slots = [];
                    for (let h = startHour; h <= endHour; h++) {
                        slots.push({ hour: h, min: 0 });
                        if (h < endHour || (h === endHour && 30 < 60)) { 
                             slots.push({ hour: h, min: 30 });
                        }
                    }

                    return (
                        <div
                            key={dayIndex}
                            className={`week-view-time-grid__day${isToday ? ' is-today' : ''}`}
                            style={{ 
                                flex: 1, 
                                borderRight: dayIndex === 6 ? 'none' : '1px solid var(--week-view-grid-line-strong)',
                                position: 'relative',
                                background: isToday ? 'var(--color-item-hover)' : 'transparent',
                                zIndex: 1,
                                boxSizing: 'border-box',
                            }}
                        >
                            {slots.map(({ hour, min }) => {
                                const timeStr = `${hour.toString().padStart(2, '0')}:${min.toString().padStart(2, '0')}`;
                                const droppableId = `day-${dayIndex}-time-${timeStr}`;
                                
                                return (
                                    <Droppable key={droppableId} droppableId={droppableId}>
                                        {(provided, snapshot) => (
                                            <div 
                                                ref={provided.innerRef}
                                                {...provided.droppableProps}
                                                style={{ 
                                                    height: HOUR_HEIGHT / 2, // 30px
                                                    width: '100%',
                                                    background: snapshot.isDraggingOver 
                                                        ? 'var(--color-item-hover)' 
                                                        : 'transparent',
                                                    transition: 'background 0.2s',
                                                }}
                                            >
                                                {provided.placeholder}
                                            </div>
                                        )}
                                    </Droppable>
                                );
                            })}
                        </div>
                    );
                })}

                <Droppable droppableId="overlay" isDropDisabled>
                    {(provided) => (
                        <div
                            ref={provided.innerRef}
                            {...provided.droppableProps}
                            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 2, pointerEvents: 'none', width: '100%' }}
                        >
                            {children}
                            {provided.placeholder}
                        </div>
                    )}
                </Droppable>
            </div>
            
            <CurrentTimeIndicator startHour={startHour} endHour={endHour} />
        </div>
    );
};

export default TimeGrid;

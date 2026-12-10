// src/pages/Calendar/components/WeekView/CourseBlock.tsx
import React from 'react';
import type { Course, CourseSchedule } from '../../../../types';
import { FigmaIcon } from '../../../../components/design-system';

type CourseBlockStyle = React.CSSProperties & { '--calendar-course-accent': string };

interface CourseBlockProps {
    course: Course;
    schedule: CourseSchedule;
    height: number;
    top: number;
    width: string; // e.g. "14.28%" (100/7)
    left: string; // e.g. "14.28% * dayIndex"
    onClick?: () => void;
    hasSubtasks?: boolean;
}

const CourseBlock: React.FC<CourseBlockProps> = ({ course, schedule, height, top, width, left, onClick, hasSubtasks }) => {
    return (
        <div 
            className="week-view-course-block"
            onClick={onClick}
            style={{
                position: 'absolute',
                top,
                left,
                width,
                height,
                '--calendar-course-accent': course.color || '#10B981',
                background: 'var(--calendar-course-surface, #f7faf7)',
                border: '1px solid var(--calendar-course-border, #e1e8e1)',
                borderLeft: '4px solid var(--calendar-course-accent, #10b981)',
                padding: '4px 6px',
                borderRadius: 4,
                overflow: 'hidden',
                fontSize: 13,
                pointerEvents: 'auto',
                cursor: 'pointer',
                zIndex: 10,
                boxSizing: 'border-box',
                transition: 'all 0.2s',
                display: 'flex',
                flexDirection: 'column',
                gap: 2,
                color: 'var(--lm-paper-text)' // Ensure text color is readable
            } as CourseBlockStyle}
            title={`${course.name} (${schedule.startTime}-${schedule.endTime})`}
        >
            {hasSubtasks ? (
                // Compact Layout for Subtasks (3 lines)
                // Line 1: Course Name + Week Type (Right aligned)
                // Line 2: Time + Teacher
                // Line 3: Location
                <>
                     <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 0 }}>
                        <div style={{ fontWeight: 600, color: 'var(--lm-paper-text)', lineHeight: '1.1', fontSize: 13, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', marginRight: 4, flex: 1 }}>
                            {course.name}
                        </div>
                        {schedule.weekType !== 'all' && (
                            <div style={{ 
                                fontSize: 9, 
                                color: 'var(--lm-paper-text-tertiary, #99948c)',
                                background: 'var(--lm-paper-surface)',
                                padding: '0 2px',
                                borderRadius: 2,
                                opacity: 0.9,
                                flexShrink: 0
                            }}>
                                {schedule.weekType === 'odd' ? '单周' : '双周'}
                            </div>
                        )}
                     </div>

                     <div style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--lm-paper-text-secondary)', opacity: 0.9, marginTop: 0, lineHeight: '1.1' }}>
                         <span>{schedule.startTime}-{schedule.endTime}</span>
                         {course.teacher && (
                            <span style={{ color: 'var(--lm-paper-text-tertiary)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{course.teacher}</span>
                         )}
                     </div>

                     <div style={{ display: 'flex', alignItems: 'center', color: 'var(--lm-paper-text-secondary)', marginTop: 0, lineHeight: '1.1' }}>
                         <FigmaIcon name="environment" size={11} style={{ marginRight: 2 }} />
                         <span style={{ fontSize: 11, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                             {schedule.location || course.defaultLocation || '未定'}
                         </span>
                     </div>
                </>
            ) : (
                // Standard Layout
                <>
                    <div style={{ fontWeight: 600, color: 'var(--lm-paper-text)', lineHeight: '1.2', marginBottom: 0, fontSize: 14 }}>{course.name}</div>
                    
                    {/* Additional Info: Time & Location */}
                    <div style={{ fontSize: 12, color: 'var(--lm-paper-text-secondary)', opacity: 0.9 }}>
                        {schedule.startTime}-{schedule.endTime}
                    </div>
                    
                    <div style={{ display: 'flex', alignItems: 'center', color: 'var(--lm-paper-text-secondary)', marginTop: 'auto' }}>
                        <FigmaIcon name="environment" size={12} style={{ marginRight: 2 }} />
                        <span style={{ fontSize: 12, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {schedule.location || course.defaultLocation || '未定'}
                        </span>
                    </div>
                    
                    {course.teacher && (
                        <div style={{ fontSize: 11, color: 'var(--lm-paper-text-tertiary)', marginTop: 1 }}>{course.teacher}</div>
                    )}

                    {/* Display week type if not 'all' (Standard Mode Only - Compact handled above) */}
                    {schedule.weekType !== 'all' && (
                        <div style={{ 
                            position: 'absolute', 
                            top: 4, 
                            right: 4, 
                            fontSize: 10, 
                            color: 'var(--lm-paper-text-tertiary, #99948c)',
                            background: 'var(--lm-paper-surface)',
                            padding: '0 4px',
                            borderRadius: 4,
                            opacity: 0.8
                        }}>
                            {schedule.weekType === 'odd' ? '单周' : '双周'}
                        </div>
                    )}
                </>
            )}
        </div>
    );
};

export default CourseBlock;

import React, { useState, useEffect } from 'react';
import dayjs from 'dayjs';
import { timeToPixels, DEFAULT_START_HOUR, DEFAULT_END_HOUR, TIME_COLUMN_WIDTH } from '../../utils';

interface CurrentTimeIndicatorProps {
    date: dayjs.Dayjs;
    startHour?: number;
    endHour?: number;
}

const CurrentTimeIndicator: React.FC<CurrentTimeIndicatorProps> = ({
    date,
    startHour = DEFAULT_START_HOUR,
    endHour = DEFAULT_END_HOUR
}) => {
    const [now, setNow] = useState(dayjs());

    useEffect(() => {
        // Update every minute
        const timer = setInterval(() => {
            setNow(dayjs());
        }, 60000);

        return () => clearInterval(timer);
    }, []);

    const currentHour = now.hour();
    const visibleWeekStart = date.startOf('day');
    const visibleWeekEnd = date.add(6, 'day').endOf('day');

    if (now.isBefore(visibleWeekStart) || now.isAfter(visibleWeekEnd)) return null;
    if (currentHour < startHour || currentHour > endHour) return null;

    const top = timeToPixels(now.format('HH:mm'), startHour);

    if (top < 0) return null;

    return (
        <div
            data-testid="calendar-paper-current-time"
            className="week-view-current-time"
            style={{
                position: 'absolute',
                left: TIME_COLUMN_WIDTH,
                right: 0,
                top,
                height: 2,
                backgroundColor: 'var(--lm-paper-accent, #4f6f52)',
                zIndex: 100,
                pointerEvents: 'none',
                display: 'flex',
                alignItems: 'center'
            }}
        >
            <div
                className="week-view-current-time__dot"
                style={{
                    position: 'absolute',
                    left: -4,
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    backgroundColor: 'var(--lm-paper-accent, #4f6f52)'
                }}
            />
        </div>
    );
};

export default CurrentTimeIndicator;

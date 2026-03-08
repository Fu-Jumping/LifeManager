import React, { useState, useEffect } from 'react';
import { theme } from 'antd';
import dayjs from 'dayjs';
import { timeToPixels, DEFAULT_START_HOUR, DEFAULT_END_HOUR, TIME_COLUMN_WIDTH } from '../../utils';

const { useToken } = theme;

interface CurrentTimeIndicatorProps {
    startHour?: number;
    endHour?: number;
}

const CurrentTimeIndicator: React.FC<CurrentTimeIndicatorProps> = ({
    startHour = DEFAULT_START_HOUR,
    endHour = DEFAULT_END_HOUR
}) => {
    const { token } = useToken();
    const [now, setNow] = useState(dayjs());

    useEffect(() => {
        // Update every minute
        const timer = setInterval(() => {
            setNow(dayjs());
        }, 60000);

        return () => clearInterval(timer);
    }, []);

    const currentHour = now.hour();
    
    // Check if current time is within view range
    if (currentHour < startHour || currentHour > endHour) {
        return null;
    }

    const top = timeToPixels(now.format('HH:mm'), startHour);

    if (top < 0) return null;

    return (
        <div
            style={{
                position: 'absolute',
                left: TIME_COLUMN_WIDTH, // Start after the time column
                right: 0,
                top: top,
                height: 2,
                backgroundColor: token.colorPrimary,
                zIndex: 100, // High z-index to be on top
                pointerEvents: 'none', // Allow clicks to pass through
                boxShadow: '0 1px 4px rgba(0, 0, 0, 0.2)', // Shadow for visibility
                display: 'flex',
                alignItems: 'center'
            }}
        >
            {/* Indicator Dot at the start */}
            <div
                style={{
                    position: 'absolute',
                    left: -4, // Center on the start edge
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    backgroundColor: token.colorPrimary,
                    boxShadow: '0 0 2px rgba(0,0,0,0.2)'
                }}
            />
        </div>
    );
};

export default CurrentTimeIndicator;

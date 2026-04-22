import React, { useMemo } from 'react';
import { Tooltip } from 'antd';
import dayjs from 'dayjs';

interface HeatmapData {
  date: string;
  value: number;
  level: number;
}

interface GitHubHeatmapProps {
  data: HeatmapData[];
  startDate: string;
  endDate: string;
  onClick?: (date: string, value: number) => void;
  colorScale?: (level: number) => string;
}

const CELL_SIZE = 22; // Size of the square
const CELL_GAP = 5;   // Gap between squares
const WEEK_LABEL_WIDTH = 45; // Width for Mon/Wed/Fri labels
const MONTH_LABEL_HEIGHT = 28; // Height for Month labels
const MONTH_LABELS = ['1月', '2月', '3月', '4月', '5月', '6月', '7月', '8月', '9月', '10月', '11月', '12月'] as const;

const GitHubHeatmap: React.FC<GitHubHeatmapProps> = ({
  data,
  startDate,
  endDate,
  onClick,
  colorScale
}) => {
  // Process data into a map for easy lookup
  const dataMap = useMemo(() => {
    const map = new Map<string, HeatmapData>();
    data.forEach(d => map.set(d.date, d));
    return map;
  }, [data]);

  // Generate the grid
  const { weeks, months } = useMemo(() => {
    const start = dayjs(startDate);
    const end = dayjs(endDate);
    
    const weeks: { days: { date: string; data?: HeatmapData }[] }[] = [];
    const months: { label: string; x: number }[] = [];
    
    // Align start to the previous Sunday
    const alignedStart = start.subtract(start.day(), 'day');
    
    let currentWeekStart = alignedStart;
    let weekIndex = 0;
    
    while (currentWeekStart.isBefore(end) || currentWeekStart.isSame(end, 'day')) {
      const days = [];
      let containsFirstOfMonth = false;
      let monthLabel = '';
      
      for (let i = 0; i < 7; i++) {
        const date = currentWeekStart.add(i, 'day');
        const dateStr = date.format('YYYY-MM-DD');
        
        days.push({
          date: dateStr,
          data: dataMap.get(dateStr)
        });

        if (date.date() === 1) {
          containsFirstOfMonth = true;
          monthLabel = MONTH_LABELS[date.month()];
        }
      }

      // Add month label if this week contains the 1st of the month
      // Also add label for the very first week if it's not too late in the month? 
      // Or just strictly 1st of month.
      if (containsFirstOfMonth) {
        months.push({ label: monthLabel, x: weekIndex * (CELL_SIZE + CELL_GAP) });
      } else if (weekIndex === 0) {
        // Label the starting month
        const firstDay = days[0];
        months.push({ label: MONTH_LABELS[dayjs(firstDay.date).month()], x: 0 });
      }

      weeks.push({ days });
      currentWeekStart = currentWeekStart.add(1, 'week');
      weekIndex++;
    }

    return { weeks, months };
  }, [startDate, endDate, dataMap]);

  const width = WEEK_LABEL_WIDTH + weeks.length * (CELL_SIZE + CELL_GAP);
  const height = MONTH_LABEL_HEIGHT + 7 * (CELL_SIZE + CELL_GAP);

  const getDefaultColor = (level: number) => {
    if (level === 0) return 'var(--color-bg-layout)'; 
    // 4 levels of green
    const colors = ['#9be9a8', '#40c463', '#30a14e', '#216e39'];
    return colors[Math.min(level - 1, 3)] || colors[0];
  };

  return (
    <div style={{ overflowX: 'auto', overflowY: 'hidden', paddingBottom: 10 }}>
      <svg width={width} height={height}>
        {/* Month Labels */}
        <g transform={`translate(${WEEK_LABEL_WIDTH}, ${MONTH_LABEL_HEIGHT - 5})`}>
           {months.map((m, i) => (
             <text key={i} x={m.x} y={0} fontSize={10} fill="var(--color-text-secondary)">{m.label}</text>
           ))}
        </g>

        {/* Week Labels */}
        <g transform={`translate(0, ${MONTH_LABEL_HEIGHT})`}>
          <text x={0} y={(CELL_SIZE + CELL_GAP) * 1 + 10} fontSize={10} fill="var(--color-text-secondary)">周一</text>
          <text x={0} y={(CELL_SIZE + CELL_GAP) * 3 + 10} fontSize={10} fill="var(--color-text-secondary)">周三</text>
          <text x={0} y={(CELL_SIZE + CELL_GAP) * 5 + 10} fontSize={10} fill="var(--color-text-secondary)">周五</text>
        </g>

        {/* Cells */}
        <g transform={`translate(${WEEK_LABEL_WIDTH}, ${MONTH_LABEL_HEIGHT})`}>
          {weeks.map((week, wIndex) => (
            <g key={wIndex} transform={`translate(${wIndex * (CELL_SIZE + CELL_GAP)}, 0)`}>
              {week.days.map((day, dIndex) => {
                 const value = day.data?.value || 0;
                 const level = day.data?.level || 0;
                 const color = colorScale ? colorScale(level) : getDefaultColor(level);
                 
                 // Only render if date is >= startDate and <= endDate?
                 // The user might want to see the full week grid even if out of range, 
                 // but data won't exist.
                 // Let's just render all.
                 
                 return (
                   <Tooltip key={day.date} title={`${day.date}：${value}`}>
                     <rect
                       x={0}
                       y={dIndex * (CELL_SIZE + CELL_GAP)}
                       width={CELL_SIZE}
                       height={CELL_SIZE}
                       rx={2}
                       ry={2}
                       fill={color}
                       onClick={() => onClick && onClick(day.date, value)}
                       style={{ cursor: onClick ? 'pointer' : 'default' }}
                     />
                   </Tooltip>
                 );
              })}
            </g>
          ))}
        </g>
      </svg>
    </div>
  );
};

export default GitHubHeatmap;

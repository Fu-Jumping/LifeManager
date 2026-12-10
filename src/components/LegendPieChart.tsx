import React, { useMemo } from 'react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
import { Typography } from 'antd';

const { Text } = Typography;

interface LegendPieChartProps {
  data: { name: string; value: number; color?: string }[];
  colors?: string[];
  height?: number | string;
  innerRadius?: number | string;
  outerRadius?: number | string;
  centerText?: string; // Optional text in the center of the donut
  scrollable?: boolean; // Whether the legend should be scrollable (for interactive UI)
  maxLegendHeight?: number | string; // Max height for scrollable legend
  legendCols?: number; // Number of columns in legend grid (default 1 or 2)
  minChartHeight?: number; // Min height for chart section
  isAnimationActive?: boolean;
}

const DEFAULT_COLORS = ['#10B981', '#6366f1', '#f59e0b', '#ec4899', '#3b82f6', '#8b5cf6', '#84cc16', '#f97316'];

const LegendPieChart: React.FC<LegendPieChartProps> = ({
  data,
  colors = DEFAULT_COLORS,
  height = 300,
  innerRadius = 60,
  outerRadius = 80,
  centerText,
  scrollable = false,
  maxLegendHeight = 150,
  legendCols = 1,
  minChartHeight = 200,
  isAnimationActive = true,
}) => {
  // Sort data by value descending
  const sortedData = useMemo(() => {
    return [...data].sort((a, b) => b.value - a.value);
  }, [data]);

  const total = useMemo(() => {
    return sortedData.reduce((acc, cur) => acc + cur.value, 0);
  }, [sortedData]);

  return (
    <div style={{ width: '100%', height: scrollable ? '100%' : 'auto', display: 'flex', flexDirection: 'column' }}>
      {/* Chart Section */}
      <div style={{ 
        flex: '0 0 auto', 
        height: scrollable ? (typeof height === 'number' ? height * 0.6 : '60%') : (typeof height === 'number' ? height - (scrollable ? 0 : 50) : 250), 
        minHeight: minChartHeight, 
        position: 'relative' 
      }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart margin={{ top: 8, right: 8, bottom: 8, left: 8 }}>
            <Pie
              data={sortedData}
              cx="50%"
              cy="50%"
              innerRadius={innerRadius}
              outerRadius={outerRadius}
              paddingAngle={0}
              dataKey="value"
              isAnimationActive={isAnimationActive}
              stroke="none" // Fix for white border in dark mode
            >
              {sortedData.map((entry, index) => (
                <Cell 
                  key={`cell-${index}`} 
                  fill={entry.color || colors[index % colors.length]} 
                  stroke="none"
                />
              ))}
            </Pie>
            <Tooltip 
              contentStyle={{ 
                borderRadius: 8, 
                border: 'none', 
                boxShadow: '0 4px 12px rgba(0,0,0,0.1)', 
                background: 'var(--lm-paper-surface-elevated)',
                color: 'var(--lm-paper-text)'
              }}
              itemStyle={{ color: 'var(--lm-paper-text)' }}
              formatter={(value) => {
                const n = typeof value === 'number' ? value : Number(value ?? 0);
                const safe = Number.isFinite(n) ? n : 0;
                return [safe, ''];
              }}
            />
          </PieChart>
        </ResponsiveContainer>
        
        {centerText && (
          <div style={{
            position: 'absolute', 
            top: '50%', 
            left: '50%', 
            transform: 'translate(-50%, -50%)',
            textAlign: 'center',
            pointerEvents: 'none'
          }}>
             <div style={{ fontSize: 24, fontWeight: 600, color: 'var(--lm-paper-text)' }}>{centerText}</div>
          </div>
        )}
      </div>

      {/* Legend Section */}
      <div style={{ 
        marginTop: 16, 
        flex: scrollable ? 1 : '0 0 auto',
        overflowY: scrollable ? 'auto' : 'visible',
        maxHeight: scrollable ? maxLegendHeight : 'none',
        paddingRight: scrollable ? 8 : 0, // Space for scrollbar
      }}>
        <div style={{
            display: 'grid',
            gridTemplateColumns: `repeat(${legendCols}, 1fr)`,
            gap: '8px 16px',
            width: '100%'
        }}>
        {sortedData.map((entry, index) => {
          const percent = total > 0 ? Math.round((entry.value / total) * 100) : 0;
          const color = entry.color || colors[index % colors.length];
          
          return (
            <div key={index} style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
              <div style={{ width: 8, height: 8, borderRadius: '50%', background: color, flexShrink: 0 }} />
              <Text 
                style={{ fontSize: 12, color: 'var(--lm-paper-text-secondary)', flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                title={entry.name}
              >
                {entry.name}
              </Text>
              <Text strong style={{ fontSize: 12, color: 'var(--lm-paper-text)' }}>
                {percent}%
              </Text>
            </div>
          );
        })}
        </div>
      </div>
    </div>
  );
};

export default LegendPieChart;

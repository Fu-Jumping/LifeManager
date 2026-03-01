import React, { useMemo } from 'react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
import { Typography } from 'antd';

const { Text } = Typography;

interface LegendPieChartProps {
  data: { name: string; value: number; color?: string }[];
  colors?: string[];
  height?: number;
  innerRadius?: number;
  outerRadius?: number;
  centerText?: string; // Optional text in the center of the donut
}

const DEFAULT_COLORS = ['#10B981', '#6366f1', '#f59e0b', '#ec4899', '#3b82f6', '#8b5cf6', '#84cc16', '#f97316'];

const LegendPieChart: React.FC<LegendPieChartProps> = ({
  data,
  colors = DEFAULT_COLORS,
  height = 300,
  innerRadius = 60,
  outerRadius = 80,
  centerText
}) => {
  // Sort data by value descending
  const sortedData = useMemo(() => {
    return [...data].sort((a, b) => b.value - a.value);
  }, [data]);

  const total = useMemo(() => {
    return sortedData.reduce((acc, cur) => acc + cur.value, 0);
  }, [sortedData]);

  return (
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* Chart Section */}
      <div style={{ flex: 1, minHeight: 0, position: 'relative' }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart margin={{ top: 0, right: 0, bottom: 0, left: 0 }}>
            <Pie
              data={sortedData}
              cx="50%"
              cy="50%"
              innerRadius={innerRadius}
              outerRadius={outerRadius}
              paddingAngle={2}
              dataKey="value"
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
                background: 'var(--color-bg-elevated)', 
                color: 'var(--color-text-main)' 
              }}
              itemStyle={{ color: 'var(--color-text-main)' }}
              formatter={(value: number) => [value, '']}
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
             <div style={{ fontSize: 24, fontWeight: 600, color: 'var(--color-text-main)' }}>{centerText}</div>
          </div>
        )}
      </div>

      {/* Legend Section */}
      <div style={{ 
        marginTop: 16, 
        display: 'flex', 
        flexWrap: 'wrap', 
        justifyContent: 'center', 
        gap: '12px 24px' 
      }}>
        {sortedData.map((entry, index) => {
          const percent = total > 0 ? Math.round((entry.value / total) * 100) : 0;
          const color = entry.color || colors[index % colors.length];
          
          return (
            <div key={index} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <div style={{ width: 8, height: 8, borderRadius: '50%', background: color }} />
              <Text style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>
                {entry.name}
              </Text>
              <Text strong style={{ fontSize: 12, color: 'var(--color-text-main)' }}>
                {percent}%
              </Text>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default LegendPieChart;

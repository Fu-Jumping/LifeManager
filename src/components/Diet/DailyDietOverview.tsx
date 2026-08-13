import React from 'react';
import { Card, Progress, Space, Typography, Tooltip } from 'antd';
import { CoffeeOutlined, RightOutlined } from '@ant-design/icons';
import type { DietRecord, DailyWater } from '../../types';
import { isActiveSyncEntity } from '../../utils/syncFilters';
import { MEAL_ICON_NAMES } from '../../constants/diet';
import { GeneratedIcon } from '../generated-icons/GeneratedIcon';

const { Text } = Typography;

interface DailyDietOverviewProps {
  date: string;
  dietRecords: DietRecord[];
  waterRecord?: DailyWater;
  onNavigate?: () => void;
}

const DailyDietOverview: React.FC<DailyDietOverviewProps> = ({ date, dietRecords, waterRecord, onNavigate }) => {
  const activeWaterRecord = waterRecord && isActiveSyncEntity(waterRecord) ? waterRecord : undefined;
  const waterPercent = activeWaterRecord
    ? Math.min(100, Math.round((activeWaterRecord.amount / activeWaterRecord.goal) * 100))
    : 0;

  const todayRecords = dietRecords
    .filter(r => r.date === date && isActiveSyncEntity(r))
    .sort((a, b) => a.time.localeCompare(b.time));

  return (
    <Card
      size="small"
      title={<Space><CoffeeOutlined style={{ color: 'var(--color-primary)' }} /> 今日饮食</Space>}
      extra={<RightOutlined onClick={onNavigate} style={{ cursor: 'pointer', fontSize: 12, color: 'var(--color-text-tertiary)' }} />}
      style={{ 
        marginBottom: 16,
        borderRadius: 16,
        boxShadow: '0 4px 20px var(--color-shadow)',
        border: 'none',
        background: 'var(--color-bg-module)'
      }}
      styles={{ 
        header: { background: 'var(--color-bg-header)', borderBottom: '1px solid var(--color-border-light)', padding: '12px 16px' },
        body: { padding: '12px 16px' }
      }}
      onClick={onNavigate}
      hoverable
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        {/* Water Section */}
        <Tooltip title={`饮水: ${activeWaterRecord?.amount || 0}/${activeWaterRecord?.goal || 2000}ml`}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
            <Progress 
              type="circle" 
              percent={waterPercent} 
              size={40} 
              strokeWidth={8}
              strokeColor="#0ea5e9" 
              format={() => <span style={{ fontSize: 10, color: 'var(--color-text-secondary)' }}>{waterPercent}%</span>}
            />
            <Text type="secondary" style={{ fontSize: 10 }}>饮水</Text>
          </div>
        </Tooltip>

        <div style={{ width: 1, height: 40, background: 'var(--color-border-light)' }} />

        {/* Meals Section */}
        <div style={{ flex: 1, overflowX: 'auto', display: 'flex', gap: 8, paddingBottom: 4 }}>
          {todayRecords.length > 0 ? (
            todayRecords.map(record => (
              <Tooltip key={record.id} title={`${record.time} ${record.name}`}>
                <div style={{ 
                  display: 'flex', 
                  flexDirection: 'column', 
                  alignItems: 'center',
                  background: 'var(--color-bg-subtle)',
                  padding: '4px 8px',
                  borderRadius: 8,
                  minWidth: 40
                }}>
                  <GeneratedIcon name={MEAL_ICON_NAMES[record.type]} size={16} label={record.type} decorative />
                  <span style={{ fontSize: 10, color: 'var(--color-text-secondary)', maxWidth: 40, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {record.time}
                  </span>
                </div>
              </Tooltip>
            ))
          ) : (
            <div style={{ color: 'var(--color-text-tertiary)', fontSize: 12, display: 'flex', alignItems: 'center' }}>
              暂无记录
            </div>
          )}
        </div>
      </div>
    </Card>
  );
};

export default DailyDietOverview;

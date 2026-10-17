import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { Card, Button, Typography, Space, Tag, Tooltip } from 'antd';
import { MoonOutlined, EditOutlined, BulbOutlined, ThunderboltOutlined } from '@ant-design/icons';
import type { SleepRecord } from '../../types';
import { QUALITY_OPTIONS, SLEEP_TAGS } from './constants';
import { isActiveSyncEntity } from '../../utils/syncFilters';
import { summarizeSleepTrend } from '../../services/wellnessTrends';
import { GeneratedIcon } from '../generated-icons/GeneratedIcon';
import { IconLabel } from '../generated-icons/IconLabel';
const SleepRecordModal = lazy(() => import('./SleepRecordModal'));

const { Text, Title } = Typography;
const dialogFallback = null;

interface SleepCardProps {
  currentDate: string; // YYYY-MM-DD
  sleepData: SleepRecord[];
  onDataChange: () => void;
}

const SleepCard: React.FC<SleepCardProps> = ({ currentDate, sleepData, onDataChange }) => {
  const [isModalVisible, setIsModalVisible] = useState(false);
  const [record, setRecord] = useState<SleepRecord | null>(null);

  const activeSleepRecords = useMemo(
    () => sleepData?.filter((item) => isActiveSyncEntity(item)) ?? [],
    [sleepData],
  );

  const sleepTrend = useMemo(
    () => summarizeSleepTrend(activeSleepRecords, currentDate, currentDate),
    [activeSleepRecords, currentDate],
  );

  const showSleepTrend = sleepTrend.recordCount >= 3;

  useEffect(() => {
    const found = activeSleepRecords.find((r) => r.date === currentDate);
    setRecord(found || null);
  }, [activeSleepRecords, currentDate]);

  const getQualityInfo = (val: number) => QUALITY_OPTIONS.find(q => q.value === val);
  const getTagInfo = (val: string) => SLEEP_TAGS.find(t => t.value === val);

  const getInsight = (duration: number, quality: number) => {
    if (duration < 360 || quality <= 2) {
      return { text: '精力较低，建议安排简单任务或午休', color: '#f59e0b', icon: <ThunderboltOutlined /> };
    }
    if (duration >= 420 && quality >= 4) {
      return { text: '电量充足！适合挑战高难度任务', color: '#10b981', icon: <ThunderboltOutlined /> };
    }
    return { text: '状态平稳，按部就班推进计划', color: '#3b82f6', icon: <BulbOutlined /> };
  };

  const formatDuration = (mins: number) => {
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}h ${m}m`;
  };

  const formatAverageQuality = (value: number | null) =>
    value === null || !Number.isFinite(value) ? '-' : `${value.toFixed(1)} / 5`;
  const formatAverageDuration = (value: number | null) =>
    value === null || !Number.isFinite(value) ? '-' : formatDuration(Math.round(value));

  const cardStyle = {
    flex: 'none',
    borderRadius: 16,
    boxShadow: '0 4px 20px var(--color-shadow)',
    border: 'none',
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--color-bg-module)',
    marginBottom: 24,
  } satisfies React.CSSProperties;

  const headerStyle = {
    background: 'var(--color-bg-header)',
    borderBottom: '1px solid var(--color-border-light)',
    padding: '16px 24px',
  } satisfies React.CSSProperties;

  const renderSleepRecordModal = () => {
    if (!isModalVisible) {
      return null;
    }

    return (
      <Suspense fallback={dialogFallback}>
        <SleepRecordModal
          visible={isModalVisible}
          onCancel={() => setIsModalVisible(false)}
          onSuccess={() => {
            setIsModalVisible(false);
            onDataChange();
          }}
          currentDate={currentDate}
        />
      </Suspense>
    );
  };

  const renderTrendHint = () => {
    if (!showSleepTrend) {
      return null;
    }

    return (
      <div
        data-testid="sleep-trend-hint"
        style={{
          marginTop: 16,
          padding: '10px 12px',
          borderRadius: 8,
          background: 'rgba(59, 130, 246, 0.08)',
          border: '1px solid rgba(59, 130, 246, 0.24)',
        }}
      >
        <div style={{ fontSize: 13, fontWeight: 600, color: '#1d4ed8', marginBottom: 6 }}>
          近 7 天趋势
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 8 }}>
          <Tag style={{ margin: 0 }}>{`记录天数 ${sleepTrend.recordCount} 天`}</Tag>
          <Tag style={{ margin: 0 }}>{`平均睡眠时长 ${formatAverageDuration(sleepTrend.averageDurationMinutes)}`}</Tag>
          <Tag style={{ margin: 0 }}>{`平均质量 ${formatAverageQuality(sleepTrend.averageQuality)}`}</Tag>
          <Tag style={{ margin: 0 }}>{`凌晨 0 点后入睡 ${sleepTrend.lateBedtimeCount} 天`}</Tag>
          <Tag style={{ margin: 0 }}>{`少于 7 小时 ${sleepTrend.shortSleepCount} 天`}</Tag>
        </div>
        <Text type="secondary" style={{ fontSize: 12 }}>
          {`建议：${sleepTrend.suggestion}`}
        </Text>
      </div>
    );
  };

  if (!record) {
    return (
      <>
        <Card
          title={<Space><MoonOutlined style={{ color: '#722ed1' }} /> 昨夜睡眠</Space>}
          style={cardStyle}
          styles={{ header: headerStyle, body: { padding: 24, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: 180 } }}
        >
          <div style={{ textAlign: 'center', color: 'var(--color-text-secondary)' }}>
            <MoonOutlined style={{ fontSize: 32, marginBottom: 12, opacity: 0.5 }} />
            <div style={{ marginBottom: 16 }}>昨晚睡得好吗？记录睡眠开启活力一天</div>
            <Button type="primary" shape="round" onClick={() => setIsModalVisible(true)}>
              记录睡眠
            </Button>
            {renderTrendHint()}
          </div>
        </Card>
        {renderSleepRecordModal()}
      </>
    );
  }

  const qualityInfo = getQualityInfo(record.quality);
  const insight = getInsight(record.duration, record.quality);

  return (
    <>
      <Card
        title={<Space><MoonOutlined style={{ color: '#722ed1' }} /> 昨夜睡眠</Space>}
        extra={
          <Button 
            type="text" 
            icon={<EditOutlined />} 
            onClick={() => setIsModalVisible(true)}
            size="small"
          />
        }
        style={cardStyle}
        styles={{ header: headerStyle, body: { padding: 24 } }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
          <div>
            <div style={{ fontSize: 32, fontWeight: 700, color: 'var(--color-text-main)', lineHeight: 1 }}>
              {formatDuration(record.duration)}
            </div>
            <Text type="secondary" style={{ fontSize: 12 }}>
              {record.bedTime} - {record.wakeTime}
            </Text>
          </div>
          <div style={{ textAlign: 'right' }}>
            {qualityInfo ? (
              <GeneratedIcon name={qualityInfo.iconName} size={28} label={qualityInfo.label} decorative />
            ) : null}
            <div style={{ fontSize: 12, color: 'var(--color-text-secondary)' }}>{qualityInfo?.label}</div>
          </div>
        </div>

        <div style={{ 
          background: `rgba(${insight.color === '#f59e0b' ? '245, 158, 11' : insight.color === '#10b981' ? '16, 185, 129' : '59, 130, 246'}, 0.1)`, 
          borderRadius: 8, 
          padding: '8px 12px', 
          marginBottom: 16,
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          color: insight.color
        }}>
          {insight.icon}
          <span style={{ fontSize: 13, fontWeight: 500 }}>{insight.text}</span>
        </div>

        {record.tags && record.tags.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {record.tags.map(tag => {
              const tagInfo = getTagInfo(tag);
              return (
                <Tag key={tag} style={{ margin: 0, fontSize: 12 }}>
                  {tagInfo ? (
                    <IconLabel name={tagInfo.iconName} label={tagInfo.label} size={14} />
                  ) : tag}
                </Tag>
              );
            })}
          </div>
        )}
        {renderTrendHint()}
      </Card>

      {renderSleepRecordModal()}
    </>
  );
};

export default SleepCard;

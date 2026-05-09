import React, { useEffect, useState } from 'react';
import {
  DatePicker,
  Typography,
  Divider,
  Button,
  Grid,
  App,
  theme,
} from 'antd';
import { CalendarOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import WaterTracker from './components/WaterTracker';
import DietFavoritesPanel from './components/DietFavoritesPanel';
import DietQuickEntryCard from './components/DietQuickEntryCard';
import DietTimeline from './components/DietTimeline';
import 'dayjs/locale/zh-cn';
import type {
  AIAssistantDietRecordSourceState,
  AIAssistantLaunchRequest,
} from '../../types/ai';
import type { DietFavorite, DietRecord } from '../../types';
import { saveDietFavorite } from '../../commands/wellness';
import { getDB } from '../../services/db';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';

const { Title, Text } = Typography;
const { useBreakpoint } = Grid;

interface DietRecordPageProps {
  onOpenAIAssistant?: (request: AIAssistantLaunchRequest) => void;
  restoreState?: AIAssistantDietRecordSourceState | null;
  onRestoreStateApplied?: () => void;
}

const DietRecordPage: React.FC<DietRecordPageProps> = ({
  restoreState,
  onRestoreStateApplied,
}) => {
  const screens = useBreakpoint();
  const { message } = App.useApp();
  const [selectedDate, setSelectedDate] = useState(() => dayjs(restoreState?.selectedDate));
  const [editingRecord, setEditingRecord] = useState<DietRecord | null>(null);
  const [activeFavorite, setActiveFavorite] = useState<DietFavorite | null>(null);
  const { token } = theme.useToken();
  const selectedDateText = selectedDate.format('YYYY-MM-DD');
  const pageScrollbar = useTransientScrollbar();

  useEffect(() => {
    if (!restoreState?.selectedDate) {
      return;
    }

    setSelectedDate(dayjs(restoreState.selectedDate));
    onRestoreStateApplied?.();
  }, [onRestoreStateApplied, restoreState]);

  const handleDateChange = (date: dayjs.Dayjs | null) => {
    if (date) {
      setEditingRecord(null);
      setActiveFavorite(null);
      setSelectedDate(date);
    }
  };

  const isToday = selectedDate.isSame(dayjs(), 'day');
  const isWideLayout = Boolean(screens.lg);

  const handleFavoriteRecord = async (record: DietRecord) => {
    try {
      const db = await getDB();
      const icons = record.icons && record.icons.length > 0
        ? record.icons
        : (record.icon ? [record.icon] : []);
      const existingFavorite = (db.dietFavorites ?? []).find((favorite) => (
        !favorite.deletedAt
        && favorite.name === record.name
        && favorite.feeling === record.feeling
        && JSON.stringify(favorite.icons ?? []) === JSON.stringify(icons)
        && JSON.stringify(favorite.tags ?? []) === JSON.stringify(record.tags ?? [])
      ));

      const result = await saveDietFavorite({
        id: existingFavorite?.id ?? `favorite:${record.id}`,
        name: record.name,
        icons,
        tags: record.tags,
        feeling: record.feeling,
        createdAt: existingFavorite?.createdAt ?? new Date().toISOString(),
        updatedAt: existingFavorite?.updatedAt ?? new Date().toISOString(),
        deletedAt: null,
        lastUsedAt: existingFavorite?.lastUsedAt ?? null,
      });

      setActiveFavorite(result.record);
      setEditingRecord(null);
      message.success(existingFavorite ? '常吃已更新' : '已加入常吃');
    } catch (error) {
      console.error('Failed to favorite diet record:', error);
      message.error('收藏常吃失败');
    }
  };

  return (
    <div
      data-testid="diet-record-scroll-container"
      className={pageScrollbar.scrollbarClassName}
      onScroll={pageScrollbar.handleScroll}
      style={{
        height: '100%',
        overflowY: 'auto',
        overflowX: 'hidden',
        padding: 'clamp(16px, 3vw, 24px)',
      }}
    >
      <div style={{ maxWidth: 1240, margin: '0 auto' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            marginBottom: 24,
            gap: 16,
            flexWrap: 'wrap',
          }}
        >
          <div>
            <Title level={3} style={{ margin: 0 }}>饮食日志 🥗</Title>
            <Text type="secondary">记录每一餐和饮水，把健康线索留在当天。</Text>
          </div>
          <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
            <Button
              icon={<CalendarOutlined />}
              onClick={() => {
                setEditingRecord(null);
                setActiveFavorite(null);
                setSelectedDate(dayjs());
              }}
              disabled={isToday}
            >
              今天
            </Button>
            <DatePicker
              value={selectedDate}
              onChange={handleDateChange}
              allowClear={false}
              style={{ width: 140 }}
            />
          </div>
        </div>

        <div
          style={{
            display: 'grid',
            gridTemplateColumns: isWideLayout ? 'minmax(320px, 380px) minmax(0, 1fr)' : '1fr',
            gap: 24,
            alignItems: 'start',
          }}
        >
          <div style={isWideLayout ? { position: 'sticky', top: 16 } : undefined}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <DietQuickEntryCard
                date={selectedDateText}
                editingRecord={editingRecord}
                activeFavorite={activeFavorite}
                onSaved={() => {
                  setEditingRecord(null);
                  setActiveFavorite(null);
                }}
                onFavoriteSaved={(favorite) => {
                  setActiveFavorite(favorite);
                }}
                onCancelEdit={() => setEditingRecord(null)}
                onClearFavorite={() => setActiveFavorite(null)}
              />
              <DietFavoritesPanel
                date={selectedDateText}
                activeFavoriteId={activeFavorite?.id ?? null}
                onApplyFavorite={(favorite) => {
                  setActiveFavorite(favorite);
                  setEditingRecord(null);
                }}
              />
            </div>
          </div>

          <div>
            <div style={{ marginBottom: 20 }}>
              <WaterTracker date={selectedDateText} />
            </div>

            <Divider titlePlacement="left" style={{ borderColor: token.colorBorder }}>
              <span style={{ color: token.colorTextSecondary, fontSize: 14 }}>
                {selectedDate.format('M月D日')} 饮食记录
              </span>
            </Divider>

            <DietTimeline
              date={selectedDateText}
              onEditRecord={(record) => {
                setEditingRecord(record);
                setActiveFavorite(null);
              }}
              onFavoriteRecord={(record) => {
                void handleFavoriteRecord(record);
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};

export default DietRecordPage;

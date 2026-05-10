import React, { useState } from 'react';
import {
  Divider,
  Grid,
  App,
  theme,
} from 'antd';
import type { Dayjs } from 'dayjs';
import type { DietFavorite, DietRecord } from '../../../types';
import { saveDietFavorite } from '../../../commands/wellness';
import { getDB } from '../../../services/db';
import WaterTracker from '../../DietRecord/components/WaterTracker';
import DietFavoritesPanel from '../../DietRecord/components/DietFavoritesPanel';
import DietQuickEntryCard from '../../DietRecord/components/DietQuickEntryCard';
import DietTimeline from '../../DietRecord/components/DietTimeline';

const { useBreakpoint } = Grid;

interface DietHealthSectionProps {
  selectedDate: Dayjs;
}

const DietHealthSection: React.FC<DietHealthSectionProps> = ({
  selectedDate,
}) => {
  const screens = useBreakpoint();
  const { message } = App.useApp();
  const { token } = theme.useToken();
  const [editingRecord, setEditingRecord] = useState<DietRecord | null>(null);
  const [activeFavorite, setActiveFavorite] = useState<DietFavorite | null>(null);
  const selectedDateText = selectedDate.format('YYYY-MM-DD');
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
  );
};

export default DietHealthSection;

import React, { useState } from 'react';
import {
  App,
} from 'antd';
import type { Dayjs } from 'dayjs';
import {
  figmaGreenhouseAssetGroups,
  figmaGreenhouseAssets,
} from '../../../assets/figma-greenhouse/figmaAssetManifest';
import type { DietFavorite, DietRecord } from '../../../types';
import { saveDietFavorite } from '../../../commands/wellness';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { getDB } from '../../../services/db';
import WaterTracker from '../../DietRecord/components/WaterTracker';
import DietFavoritesPanel from '../../DietRecord/components/DietFavoritesPanel';
import DietQuickEntryCard from '../../DietRecord/components/DietQuickEntryCard';
import DietTimeline from '../../DietRecord/components/DietTimeline';

const healthAssets = figmaGreenhouseAssets.health;
const dietAssets = figmaGreenhouseAssetGroups.health.diet;

const getHealthAssetUrl = (assetName: keyof typeof healthAssets): string => healthAssets[assetName];

interface DietHealthSectionProps {
  selectedDate: Dayjs;
}

const DietHealthSection: React.FC<DietHealthSectionProps> = ({
  selectedDate,
}) => {
  const { message } = App.useApp();
  const [editingRecord, setEditingRecord] = useState<DietRecord | null>(null);
  const [activeFavorite, setActiveFavorite] = useState<DietFavorite | null>(null);
  const timelineScrollbar = useTransientScrollbar();
  const entryScrollbar = useTransientScrollbar();
  const sideScrollbar = useTransientScrollbar();
  const selectedDateText = selectedDate.format('YYYY-MM-DD');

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
    <section className="health-diet-layout" data-testid="health-diet-layout">
      <aside
        className="health-record-glass-panel health-diet-timeline-column"
        data-testid="health-diet-timeline-column"
      >
        <div className="health-record-panel-header">
          <div className="health-record-panel-title">
            <img src={getHealthAssetUrl(dietAssets.timeline.titleIcon)} alt="" draggable={false} />
            <span>{selectedDate.format('M月D日')} 饮食记录</span>
          </div>
        </div>
        <div
          data-testid="health-diet-timeline-scroll"
          className={`health-diet-timeline-scroll ${timelineScrollbar.scrollbarClassName}`}
          onScroll={timelineScrollbar.handleScroll}
        >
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
        <button type="button" className="health-diet-timeline-all">
          <span>☰</span>
          查看全部记录
        </button>
        <img
          src={getHealthAssetUrl(dietAssets.timeline.wateringCan)}
          alt=""
          className="health-diet-timeline-column__decor"
          draggable={false}
        />
      </aside>

      <section
        className="health-record-glass-panel health-diet-entry-column"
        data-testid="health-diet-entry-column"
      >
        <div className="health-record-panel-header">
          <div className="health-record-panel-title">
            <img src={getHealthAssetUrl(dietAssets.entryForm.titleIcon)} alt="" draggable={false} />
            <span>{editingRecord ? '编辑这顿饭' : '记录一餐'}</span>
          </div>
        </div>
        <div
          data-testid="health-diet-entry-scroll"
          className={`health-diet-entry-scroll ${entryScrollbar.scrollbarClassName}`}
          onScroll={entryScrollbar.handleScroll}
        >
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
        </div>
      </section>

      <aside
        className={`health-diet-side-column ${sideScrollbar.scrollbarClassName}`}
        data-testid="health-diet-side-column"
        onScroll={sideScrollbar.handleScroll}
      >
        <WaterTracker date={selectedDateText} />
        <DietFavoritesPanel
          date={selectedDateText}
          activeFavoriteId={activeFavorite?.id ?? null}
          onApplyFavorite={(favorite) => {
            setActiveFavorite(favorite);
            setEditingRecord(null);
          }}
        />
      </aside>
    </section>
  );
};

export default DietHealthSection;

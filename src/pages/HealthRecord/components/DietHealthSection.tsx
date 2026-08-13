import React, { useCallback, useEffect, useState } from 'react';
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
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { isActiveSyncEntity } from '../../../utils/syncFilters';
import WaterTracker from '../../DietRecord/components/WaterTracker';
import DietFavoritesPanel from '../../DietRecord/components/DietFavoritesPanel';
import DietQuickEntryCard from '../../DietRecord/components/DietQuickEntryCard';
import DietTimeline from '../../DietRecord/components/DietTimeline';
import HealthRecordRangeSwitch from './HealthRecordRangeSwitch';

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
  const [showAllDates, setShowAllDates] = useState(false);
  const [recordDates, setRecordDates] = useState<string[]>([]);
  const timelineScrollbar = useTransientScrollbar();
  const entryScrollbar = useTransientScrollbar();
  const sideScrollbar = useTransientScrollbar();
  const selectedDateText = selectedDate.format('YYYY-MM-DD');

  const fetchRecordDates = useCallback(async () => {
    try {
      const db = await getDB();
      const dates = Array.from(new Set(
        (db.dietRecords ?? [])
          .filter(isActiveSyncEntity)
          .map((record) => record.date),
      ))
        .sort((left, right) => right.localeCompare(left))
        .slice(0, 14);
      setRecordDates(dates);
    } catch (error) {
      console.error('Failed to fetch diet record dates:', error);
    }
  }, []);

  useEffect(() => {
    if (!showAllDates) {
      return;
    }

    void fetchRecordDates();
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string } | undefined;
      if (detail?.key === 'dietRecords') {
        void fetchRecordDates();
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handler);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler);
  }, [fetchRecordDates, showAllDates]);

  const handleEditTimelineRecord = (record: DietRecord) => {
    setEditingRecord(record);
    setActiveFavorite(null);
  };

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
            <span>
              {showAllDates ? '最近饮食记录' : `${selectedDate.format('M月D日')} 饮食记录`}
            </span>
          </div>
        </div>
        <div
          data-testid="health-diet-timeline-scroll"
          className={`health-diet-timeline-scroll ${timelineScrollbar.scrollbarClassName}`}
          onScroll={timelineScrollbar.handleScroll}
        >
          {showAllDates ? (
            recordDates.length === 0 ? (
              <DietTimeline
                date={selectedDateText}
                onEditRecord={handleEditTimelineRecord}
                onFavoriteRecord={(record) => {
                  void handleFavoriteRecord(record);
                }}
              />
            ) : (
              recordDates.map((dateText) => (
                <div key={dateText} className="health-diet-timeline-day">
                  <h4>{dateText}</h4>
                  <DietTimeline
                    date={dateText}
                    onEditRecord={handleEditTimelineRecord}
                    onFavoriteRecord={(record) => {
                      void handleFavoriteRecord(record);
                    }}
                  />
                </div>
              ))
            )
          ) : (
            <DietTimeline
              date={selectedDateText}
              onEditRecord={handleEditTimelineRecord}
              onFavoriteRecord={(record) => {
                void handleFavoriteRecord(record);
              }}
            />
          )}
        </div>
        <div className="health-diet-timeline-footer">
          <HealthRecordRangeSwitch
            ariaLabel="饮食记录显示范围"
            className="health-diet-timeline-range"
            value={showAllDates ? 'all' : 'day'}
            options={[
              { value: 'day', label: '当天' },
              { value: 'all', label: '全部' },
            ]}
            onChange={(value) => setShowAllDates(value === 'all')}
          />
          <img
            src={getHealthAssetUrl(dietAssets.timeline.wateringCan)}
            alt=""
            className="health-diet-timeline-column__decor"
            draggable={false}
          />
        </div>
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
        <div className="health-diet-entry-shell">
          <DietQuickEntryCard
            date={selectedDateText}
            editingRecord={editingRecord}
            activeFavorite={activeFavorite}
            fieldScrollTestId="health-diet-entry-scroll"
            fieldScrollClassName={`health-diet-entry-scroll ${entryScrollbar.scrollbarClassName}`}
            onFieldScroll={entryScrollbar.handleScroll}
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

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { App } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import type { DailyWater, DietFavorite, DietRecord, MealType } from '../../../types';
import { saveDietFavorite } from '../../../commands/wellness';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { isActiveSyncEntity } from '../../../utils/syncFilters';
import { CORE_MEAL_TYPES } from './healthMetrics';
import { HEALTH_RECORD_SCROLL_TOP_EVENT } from './HealthRecordScene';
import { MEAL_LABELS } from '../../../constants/diet';
import { MealPeriodIcon } from './healthPrototypeIcons';
import { FigmaIcon } from '../../../components/design-system';
import boardDietAsset from '../../../assets/home-v1/cards/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG3.png';
import DietQuickEntryCard from '../../DietRecord/components/DietQuickEntryCard';
import DietTimeline from '../../DietRecord/components/DietTimeline';
import WaterTracker from '../../DietRecord/components/WaterTracker';
import DietFavoritesPanel from '../../DietRecord/components/DietFavoritesPanel';
import HealthRecordRangeSwitch from './HealthRecordRangeSwitch';
import { useHealthToast } from './HealthToastContext';

/* 饮食与饮水主舞台（原型 .health-kpi-strip--two + .diet-workspace + .diet-lower-band，
   32035-32262）。KPI 2 格 + composer 录入条 + 当日骨架时间线 + 饮水面板 + 常吃快记带 + 统计跳转。 */

interface DietHealthSectionProps {
  selectedDate: Dayjs;
  onNavigateToStatistics?: () => void;
}

interface PrefilledSlot {
  mealType: MealType;
  time: string;
  nonce: number;
}

const DietHealthSection: React.FC<DietHealthSectionProps> = ({
  selectedDate,
  onNavigateToStatistics,
}) => {
  const { message } = App.useApp();
  const { showToast } = useHealthToast();
  const [editingRecord, setEditingRecord] = useState<DietRecord | null>(null);
  const [activeFavorite, setActiveFavorite] = useState<DietFavorite | null>(null);
  const [showAllDates, setShowAllDates] = useState(false);
  const [recordDates, setRecordDates] = useState<string[]>([]);
  const [dayDietRecords, setDayDietRecords] = useState<DietRecord[]>([]);
  const [dayWaterRecord, setDayWaterRecord] = useState<DailyWater | null>(null);
  const [waterGoalSetting, setWaterGoalSetting] = useState(2000);
  const [prefilledSlot, setPrefilledSlot] = useState<PrefilledSlot | null>(null);
  const selectedDateText = selectedDate.format('YYYY-MM-DD');
  const isToday = selectedDateText === dayjs().format('YYYY-MM-DD');

  const fetchKpiData = useCallback(async () => {
    try {
      const db = await getDB();
      setDayDietRecords((db.dietRecords ?? []).filter(isActiveSyncEntity));
      setDayWaterRecord(
        (db.waterRecords ?? []).find((record) => record.date === selectedDateText && isActiveSyncEntity(record)) ?? null,
      );
      setWaterGoalSetting(db.settings?.diet?.dailyWaterGoal || 2000);
    } catch (error) {
      console.error('Failed to fetch diet kpi data:', error);
    }
  }, [selectedDateText]);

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
    void fetchKpiData();
    if (showAllDates) {
      void fetchRecordDates();
    }
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string } | undefined;
      if (detail?.key === 'dietRecords' || detail?.key === 'waterRecords') {
        void fetchKpiData();
        if (showAllDates && detail?.key === 'dietRecords') {
          void fetchRecordDates();
        }
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handler);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler);
  }, [fetchKpiData, fetchRecordDates, showAllDates]);

  const dayMeals = useMemo(
    () => dayDietRecords.filter((record) => record.date === selectedDateText && !record.deletedAt),
    [dayDietRecords, selectedDateText],
  );

  const missingCore = useMemo(
    () => CORE_MEAL_TYPES.filter((type) => !dayMeals.some((meal) => meal.type === type)),
    [dayMeals],
  );
  const coreRecorded = CORE_MEAL_TYPES.length - missingCore.length;
  const snackCount = dayMeals.length - dayMeals.filter((meal) => CORE_MEAL_TYPES.includes(meal.type)).length;

  const waterAmount = dayWaterRecord?.amount ?? 0;
  const waterGoal = dayWaterRecord?.goal ?? waterGoalSetting;
  const waterReached = waterAmount >= waterGoal;
  const remainMl = Math.max(0, waterGoal - waterAmount);
  const remainCups = Math.ceil(remainMl / 200);

  const handleEditTimelineRecord = (record: DietRecord) => {
    setEditingRecord(record);
    setActiveFavorite(null);
    // 编辑表单（页面顶部快速记录区）进入编辑态后，内容区滚回顶部，保证表单可见。
    window.dispatchEvent(new CustomEvent(HEALTH_RECORD_SCROLL_TOP_EVENT));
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
      showToast(existingFavorite ? '常吃已更新' : '已加入常吃');
    } catch (error) {
      console.error('Failed to favorite diet record:', error);
      message.error('收藏常吃失败');
    }
  };

  return (
    <>
      <div
        className="health-kpi-strip health-kpi-strip--two"
        data-testid="health-kpi-strip"
        aria-label="饮食与饮水概况"
      >
        <div className="health-kpi-cell">
          <span>{isToday ? '今日餐次' : '当日餐次'}</span>
          <strong>
            {coreRecorded} <em>/ 3 正餐</em>
          </strong>
          <small>
            {missingCore.length
              ? `未记 ${missingCore.map((type) => MEAL_LABELS[type] || type).join('、')}`
              : '三餐已全部记录'}
            {snackCount > 0 ? ` · 含 ${snackCount} 笔加餐` : ''}
          </small>
        </div>
        <div className="health-kpi-cell">
          <span>{isToday ? '今日饮水' : '当日饮水'}</span>
          <strong>
            {waterAmount} <em>/ {waterGoal} mL</em>
          </strong>
          <small>
            {waterReached ? '已达成今日目标' : `还差 ${remainMl} mL（约 ${remainCups} 杯）`}
          </small>
        </div>
      </div>

      <div className="diet-workspace" data-testid="health-diet-workspace">
        <div className="diet-flow">
          <DietQuickEntryCard
            date={selectedDateText}
            editingRecord={editingRecord}
            activeFavorite={activeFavorite}
            prefilledSlot={prefilledSlot}
            onSaved={() => {
              setEditingRecord(null);
              setActiveFavorite(null);
              setPrefilledSlot(null);
            }}
            onFavoriteSaved={(favorite) => {
              setActiveFavorite(favorite);
            }}
            onCancelEdit={() => setEditingRecord(null)}
            onClearFavorite={() => setActiveFavorite(null)}
          />

          <section className="diet-timeline" aria-label="当日饮食时间线" data-testid="health-diet-timeline">
            <header className="section-head">
              <div className="section-head__title">
                <img className="board-glyph" src={boardDietAsset} alt="" />
                <h3>{isToday ? '今日饮食时间线' : '当日饮食时间线'}</h3>
              </div>
              <div className="section-head__meta health-diet-timeline-tools">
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
                <span className="meal-period-strip" aria-label="当日各餐记录情况">
                  {CORE_MEAL_TYPES.concat('snack' as MealType).map((type) => {
                    const on = dayMeals.some((meal) => meal.type === type);
                    return (
                      <span
                        key={type}
                        className={`meal-period-icon${on ? ' is-on' : ''}`}
                        title={`${MEAL_LABELS[type] || type}${on ? ' · 已记录' : ' · 未记录'}`}
                      >
                        <MealPeriodIcon
                          period={type === 'breakfast' ? '早' : type === 'lunch' ? '午' : type === 'dinner' ? '晚' : '加'}
                          size={14}
                        />
                      </span>
                    );
                  })}
                </span>
              </div>
            </header>

            {showAllDates ? (
              recordDates.length === 0 ? (
                <div className="diet-timeline__list" data-testid="health-diet-timeline-group-list">
                  <DietTimeline
                    date={selectedDateText}
                    onEditRecord={handleEditTimelineRecord}
                    onFavoriteRecord={(record) => {
                      void handleFavoriteRecord(record);
                    }}
                  />
                </div>
              ) : (
                <div data-testid="health-diet-timeline-groups">
                  {recordDates.map((dateText) => (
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
                  ))}
                </div>
              )
            ) : (
              <DietTimeline
                date={selectedDateText}
                showSkeletons
                onEditRecord={handleEditTimelineRecord}
                onFavoriteRecord={(record) => {
                  void handleFavoriteRecord(record);
                }}
                onFillSlot={(mealType, time) => {
                  setEditingRecord(null);
                  setActiveFavorite(null);
                  setPrefilledSlot({ mealType, time, nonce: Date.now() });
                }}
              />
            )}
          </section>
        </div>

        <WaterTracker date={selectedDateText} />
      </div>

      <div className="diet-lower-band">
        <DietFavoritesPanel
          date={selectedDateText}
          activeFavoriteId={activeFavorite?.id ?? null}
          onApplyFavorite={(favorite) => {
            setActiveFavorite(favorite);
            setEditingRecord(null);
          }}
        />

        <div className="diet-lower-foot">
          <button
            type="button"
            className="health-btn health-btn--quiet health-stat-bridge__btn"
            id="health-goto-stat-diet"
            data-testid="health-goto-stat-diet"
            onClick={() => onNavigateToStatistics?.()}
          >
            <FigmaIcon name="bar-chart" size={15} className="i" aria-hidden={true} />
            <span>前往「数据统计 → 饮食与饮水」查看趋势与达标率</span>
            <span className="health-stat-bridge__arrow" aria-hidden="true">→</span>
          </button>
        </div>
      </div>
    </>
  );
};

export default DietHealthSection;

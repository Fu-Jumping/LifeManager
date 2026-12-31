import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App } from 'antd';
import { type Dayjs } from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import type { DietFavorite, DietRecord, MealType } from '../../../types';
import {
  normalizeFavoriteNameKey,
  saveDietFavorite,
} from '../../../commands/wellness';
import { useLogicalToday } from '../../../hooks/useLogicalToday';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { formatLogicalDate } from '../../../utils/logicalDate';
import { isActiveSyncEntity, isSoftDeleted } from '../../../utils/syncFilters';
import { resolveDietFavoriteIcons } from '../../../shared/expandedSyncNormalization';
import { CORE_MEAL_TYPES } from './healthMetrics';
import { HEALTH_RECORD_SCROLL_TOP_EVENT } from './HealthRecordScene';
import { FEELING_LABELS, MEAL_LABELS } from '../../../constants/diet';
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
  todayText?: string;
  dayStartHour?: number;
  onNavigateToStatistics?: () => void;
}

interface PrefilledSlot {
  mealType: MealType;
  time: string;
  nonce: number;
}

const DietHealthSection: React.FC<DietHealthSectionProps> = ({
  selectedDate,
  todayText: todayTextProp,
  dayStartHour: dayStartHourProp,
  onNavigateToStatistics,
}) => {
  const { message } = App.useApp();
  const { showToast } = useHealthToast();
  const [editingRecord, setEditingRecord] = useState<DietRecord | null>(null);
  const [activeFavorite, setActiveFavorite] = useState<DietFavorite | null>(null);
  const [showAllDates, setShowAllDates] = useState(false);
  const [recordDates, setRecordDates] = useState<string[]>([]);
  const [dayDietRecords, setDayDietRecords] = useState<DietRecord[]>([]);
  const [dietRecordsLoaded, setDietRecordsLoaded] = useState(false);
  const [dbDayStartHour, setDbDayStartHour] = useState(0);
  const [prefilledSlot, setPrefilledSlot] = useState<PrefilledSlot | null>(null);
  const dietFetchSeqRef = useRef(0);
  const settingsFetchSeqRef = useRef(0);
  const prefillNonceRef = useRef(0);
  const effectiveDayStartHour = dayStartHourProp ?? dbDayStartHour;
  const hookTodayText = useLogicalToday(effectiveDayStartHour, { enabled: !todayTextProp });
  const computedTodayText = useMemo(() => {
    void hookTodayText;
    return formatLogicalDate(undefined, effectiveDayStartHour);
  }, [effectiveDayStartHour, hookTodayText]);
  const resolvedTodayText = todayTextProp ?? computedTodayText;
  const selectedDateText = selectedDate.format('YYYY-MM-DD');
  const isToday = selectedDateText === resolvedTodayText;

  const fetchDietData = useCallback(async () => {
    const requestId = ++dietFetchSeqRef.current;
    try {
      const db = await getDB();
      if (dietFetchSeqRef.current !== requestId) {
        return;
      }
      const activeRecords = (db.dietRecords ?? []).filter(isActiveSyncEntity);
      setDayDietRecords(activeRecords);
      setDietRecordsLoaded(true);
      const dates = Array.from(new Set(activeRecords.map((record) => record.date)))
        .sort((left, right) => right.localeCompare(left))
        .slice(0, 14);
      setRecordDates(dates);
    } catch (error) {
      if (dietFetchSeqRef.current === requestId) {
        console.error('Failed to fetch diet records:', error);
      }
    }
  }, []);

  const fetchDayStartHour = useCallback(async () => {
    const requestId = ++settingsFetchSeqRef.current;
    try {
      const db = await getDB();
      if (settingsFetchSeqRef.current !== requestId) {
        return;
      }
      setDbDayStartHour(db.settings?.schedule?.dayStartHour ?? 0);
    } catch (error) {
      if (settingsFetchSeqRef.current === requestId) {
        console.error('Failed to fetch schedule settings:', error);
      }
    }
  }, []);

  const syncActiveFavoriteWithList = useCallback((favoritesList: DietFavorite[]) => {
    setActiveFavorite((current) => {
      if (!current) {
        return null;
      }
      const matched = favoritesList.find(
        (favorite) => favorite.id === current.id && isActiveSyncEntity(favorite),
      );
      if (!matched) {
        return null;
      }
      const contentChanged =
        matched.name !== current.name
        || matched.feeling !== current.feeling
        || JSON.stringify(matched.icons ?? []) !== JSON.stringify(current.icons ?? [])
        || JSON.stringify(matched.tags ?? []) !== JSON.stringify(current.tags ?? []);
      return contentChanged ? matched : current;
    });
  }, []);

  const favoriteFetchSeqRef = useRef(0);
  const composerSessionGenRef = useRef(0);
  const selectedDateTextRef = useRef(selectedDateText);
  selectedDateTextRef.current = selectedDateText;
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refreshActiveFavorite = useCallback(async (favoritesSource?: DietFavorite[]) => {
    const seq = ++favoriteFetchSeqRef.current;
    if (favoritesSource) {
      syncActiveFavoriteWithList(favoritesSource);
      return;
    }
    try {
      const db = await getDB();
      if (!mountedRef.current || seq !== favoriteFetchSeqRef.current) {
        return;
      }
      syncActiveFavoriteWithList(db.dietFavorites ?? []);
    } catch (error) {
      console.error('Failed to sync active diet favorite:', error);
    }
  }, [syncActiveFavoriteWithList]);

  useEffect(() => {
    composerSessionGenRef.current += 1;
    setEditingRecord(null);
    setActiveFavorite(null);
    setPrefilledSlot(null);
  }, [selectedDateText]);

  useEffect(() => {
    if (!dietRecordsLoaded || !editingRecord) {
      return;
    }
    const stillExists = dayDietRecords.some((record) => record.id === editingRecord.id);
    if (!stillExists) {
      setEditingRecord(null);
    }
  }, [dayDietRecords, dietRecordsLoaded, editingRecord]);

  useEffect(() => {
    void fetchDietData();
    void fetchDayStartHour();
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string; value?: unknown } | undefined;
      if (!detail || !detail.key) {
        void fetchDietData();
        void fetchDayStartHour();
        void refreshActiveFavorite();
        return;
      }

      if (detail.key === 'dietRecords') {
        if (Array.isArray(detail.value)) {
          dietFetchSeqRef.current += 1;
          const activeRecords = (detail.value as DietRecord[]).filter(isActiveSyncEntity);
          setDayDietRecords(activeRecords);
          setDietRecordsLoaded(true);
          const dates = Array.from(new Set(activeRecords.map((record) => record.date)))
            .sort((left, right) => right.localeCompare(left))
            .slice(0, 14);
          setRecordDates(dates);
          return;
        }
        void fetchDietData();
        return;
      }

      if (detail.key === 'settings') {
        void fetchDayStartHour();
        return;
      }

      if (detail.key === 'dietFavorites') {
        void refreshActiveFavorite(
          Array.isArray(detail.value) ? (detail.value as DietFavorite[]) : undefined,
        );
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handler);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler);
  }, [fetchDayStartHour, fetchDietData, refreshActiveFavorite]);

  const dayMeals = useMemo(
    () => dayDietRecords.filter((record) => record.date === selectedDateText && !isSoftDeleted(record.deletedAt)),
    [dayDietRecords, selectedDateText],
  );

  const missingCore = useMemo(
    () => CORE_MEAL_TYPES.filter((type) => !dayMeals.some((meal) => meal.type === type)),
    [dayMeals],
  );
  const coreRecorded = CORE_MEAL_TYPES.length - missingCore.length;
  const snackCount = dayMeals.length - dayMeals.filter((meal) => CORE_MEAL_TYPES.includes(meal.type)).length;

  const feelingCounts = useMemo(() => {
    const counts = new Map<string, number>();
    dayMeals.forEach((meal) => {
      if (!meal.feeling) return;
      const label = FEELING_LABELS[meal.feeling] || meal.feeling;
      counts.set(label, (counts.get(label) ?? 0) + 1);
    });
    return Array.from(counts.entries());
  }, [dayMeals]);

  const topFeelingLabel = useMemo(() => {
    if (feelingCounts.length === 0) return null;
    let best = feelingCounts[0];
    for (let i = 1; i < feelingCounts.length; i += 1) {
      if (feelingCounts[i][1] > best[1]) {
        best = feelingCounts[i];
      }
    }
    return best[0];
  }, [feelingCounts]);

  const feelingSummary = useMemo(
    () => feelingCounts.map(([label, count]) => `${label} ${count} 餐`).join(' · '),
    [feelingCounts],
  );

  const handleEditTimelineRecord = (record: DietRecord) => {
    composerSessionGenRef.current += 1;
    setEditingRecord(record);
    setActiveFavorite(null);
    // 编辑表单（页面顶部快速记录区）进入编辑态后，内容区滚回顶部，保证表单可见。
    window.dispatchEvent(new CustomEvent(HEALTH_RECORD_SCROLL_TOP_EVENT));
  };

  const favoritingRecordIdsRef = React.useRef<Set<string>>(new Set());

  const handleFavoriteRecord = async (record: DietRecord) => {
    if (favoritingRecordIdsRef.current.has(record.id)) return;
    const capturedSessionGen = composerSessionGenRef.current;
    const capturedDate = selectedDateTextRef.current;
    favoritingRecordIdsRef.current.add(record.id);
    try {
      const db = await getDB();
      const icons = record.icons && record.icons.length > 0
        ? record.icons
        : (record.icon ? [record.icon] : []);
      const recordKey = normalizeFavoriteNameKey(record.name);
      const existingFavorite = (db.dietFavorites ?? []).find((favorite) => (
        !isSoftDeleted(favorite.deletedAt)
        && normalizeFavoriteNameKey(favorite.name) === recordKey
      ));
      const nowIso = new Date().toISOString();

      const mergedIcons = icons.length > 0
        ? icons
        : (existingFavorite ? resolveDietFavoriteIcons(existingFavorite) : []);
      const mergedTags = record.tags && record.tags.length > 0
        ? record.tags
        : (existingFavorite?.tags ?? record.tags);
      const mergedFeeling = record.feeling ?? existingFavorite?.feeling;

      const result = await saveDietFavorite(
        {
          id: existingFavorite?.id ?? uuidv4(),
          name: existingFavorite?.name ?? record.name.trim(),
          icons: mergedIcons,
          tags: mergedTags,
          feeling: mergedFeeling,
          createdAt: existingFavorite?.createdAt ?? nowIso,
          updatedAt: existingFavorite?.updatedAt ?? nowIso,
          deletedAt: null,
          lastUsedAt: existingFavorite?.lastUsedAt,
        },
        nowIso,
        existingFavorite ? { rejectIfDeleted: true } : undefined,
      );

      if (!mountedRef.current) return;
      if (
        composerSessionGenRef.current === capturedSessionGen
        && selectedDateTextRef.current === capturedDate
      ) {
        setActiveFavorite(result.record);
        setEditingRecord(null);
      }
      showToast(existingFavorite ? '常吃已更新' : '已加入常吃');
    } catch (error) {
      console.error('Failed to favorite diet record:', error);
      if (!mountedRef.current) return;
      const errorMessage = error instanceof Error ? error.message : '';
      if (errorMessage.includes('已被删除')) {
        message.error('该常吃项已被删除，请重新添加');
      } else {
        message.error('收藏常吃失败');
      }
    } finally {
      favoritingRecordIdsRef.current.delete(record.id);
    }
  };

  return (
    <>
      <div className="diet-workspace" data-testid="health-diet-workspace">
        <div
          className="health-kpi-strip health-kpi-strip--two"
          data-testid="health-kpi-strip"
          aria-label="饮食概况"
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
            <span>{isToday ? '今日餐后感受' : '当日餐后感受'}</span>
            {topFeelingLabel ? (
              <>
                <strong>{topFeelingLabel}</strong>
                <small>{feelingSummary}</small>
              </>
            ) : (
              <>
                <span className="health-kpi-cell__empty">暂无记录</span>
                <small>记录餐次时可顺手标记感受</small>
              </>
            )}
          </div>
        </div>

        <div className="diet-flow">
          <DietQuickEntryCard
            date={selectedDateText}
            todayText={resolvedTodayText}
            dayStartHour={effectiveDayStartHour}
            editingRecord={editingRecord}
            activeFavorite={activeFavorite}
            prefilledSlot={prefilledSlot}
            onSaved={() => {
              composerSessionGenRef.current += 1;
              setEditingRecord(null);
              setActiveFavorite(null);
              setPrefilledSlot(null);
            }}
            onFavoriteSaved={(favorite) => {
              setActiveFavorite((current) => {
                if (
                  current
                  && current.id === favorite.id
                  && current.updatedAt === favorite.updatedAt
                  && current.name === favorite.name
                  && current.feeling === favorite.feeling
                  && JSON.stringify(current.icons ?? []) === JSON.stringify(favorite.icons ?? [])
                  && JSON.stringify(current.tags ?? []) === JSON.stringify(favorite.tags ?? [])
                ) {
                  return current;
                }
                return favorite;
              });
            }}
            onApplyFavorite={(favorite) => {
              composerSessionGenRef.current += 1;
              setActiveFavorite({ ...favorite });
              setEditingRecord(null);
            }}
            onCancelEdit={() => {
              composerSessionGenRef.current += 1;
              setEditingRecord(null);
            }}
            onClearFavorite={() => {
              composerSessionGenRef.current += 1;
              setActiveFavorite(null);
            }}
          />

          <section
            className="diet-timeline"
            aria-label={showAllDates ? '近期饮食时间线' : '当日饮食时间线'}
            data-testid="health-diet-timeline"
          >
            <header className="section-head">
              <div className="section-head__title">
                <img className="board-glyph" src={boardDietAsset} alt="" />
                <h3>{showAllDates ? '近期饮食时间线' : (isToday ? '今日饮食时间线' : '当日饮食时间线')}</h3>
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
                    todayText={resolvedTodayText}
                    dayStartHour={effectiveDayStartHour}
                    onEditRecord={handleEditTimelineRecord}
                    onFavoriteRecord={handleFavoriteRecord}
                  />
                </div>
              ) : (
                <div data-testid="health-diet-timeline-groups">
                  {recordDates.map((dateText) => (
                    <div key={dateText} className="health-diet-timeline-day">
                      <h4>{dateText}</h4>
                      <DietTimeline
                        date={dateText}
                        todayText={resolvedTodayText}
                        dayStartHour={effectiveDayStartHour}
                        onEditRecord={handleEditTimelineRecord}
                        onFavoriteRecord={handleFavoriteRecord}
                      />
                    </div>
                  ))}
                </div>
              )
            ) : (
              <DietTimeline
                date={selectedDateText}
                todayText={resolvedTodayText}
                dayStartHour={effectiveDayStartHour}
                showSkeletons
                onEditRecord={handleEditTimelineRecord}
                onFavoriteRecord={handleFavoriteRecord}
                onFillSlot={(mealType, time) => {
                  composerSessionGenRef.current += 1;
                  setEditingRecord(null);
                  setActiveFavorite(null);
                  setPrefilledSlot({ mealType, time, nonce: ++prefillNonceRef.current });
                  window.dispatchEvent(new CustomEvent(HEALTH_RECORD_SCROLL_TOP_EVENT));
                }}
              />
            )}
          </section>
        </div>

        <WaterTracker
          date={selectedDateText}
          todayText={resolvedTodayText}
          dayStartHour={effectiveDayStartHour}
        />
      </div>

      <div className="diet-lower-band">
        <DietFavoritesPanel
          date={selectedDateText}
          activeFavoriteId={activeFavorite?.id ?? null}
          onApplyFavorite={(favorite) => {
            composerSessionGenRef.current += 1;
            setActiveFavorite({ ...favorite });
            setEditingRecord(null);
            window.dispatchEvent(new CustomEvent(HEALTH_RECORD_SCROLL_TOP_EVENT));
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

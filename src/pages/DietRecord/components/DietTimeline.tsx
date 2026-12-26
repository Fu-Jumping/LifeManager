import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App, Empty, Image } from 'antd';
import { DSButton } from '../../../components/design-system';
import { softDeleteDietRecord } from '../../../commands/wellness';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { useAuthorizedLocalMediaUrls } from '../../../services/mediaAuthorization';
import type { DietRecord, MealType } from '../../../types';
import { ICON_MAP } from '../../../utils/icons';
import { isLogicalToday, toLogicalDayMinutes } from '../../../utils/logicalDate';
import { toLifeManagerThumbnailUrl } from '../../../utils/urlUtils';
import {
  DEFAULT_MEAL_TIMES,
  DIET_ICON_LABEL_MAP,
  DIET_IMAGE_FALLBACK_URL,
  FEELING_LABELS,
  MEAL_LABELS,
  TAG_LABELS,
} from '../../../constants/diet';
import {
  CORE_MEAL_TYPES,
  mealPeriodOf,
} from '../../HealthRecord/components/healthMetrics';
import { MealPeriodIcon } from '../../HealthRecord/components/healthPrototypeIcons';

/* 当日饮食时间线（原型 .diet-timeline / .tl-row，14010-14283 + JS 32055-32059）。
   行式时间线：左轨圆点 + 标题/元信息 + 42px 照片缩略图 + 悬停操作（常吃/编辑/删除）。
   当日视图下为缺失正餐插入「未记正餐」骨架占位行；删除保留 modal.confirm 二次确认（决策 H-6）。 */

interface DietTimelineProps {
  date: string; // YYYY-MM-DD
  onEditRecord?: (record: DietRecord) => void;
  onFavoriteRecord?: (record: DietRecord) => void;
  onFillSlot?: (mealType: MealType, time: string) => void;
  showSkeletons?: boolean;
}

const DIET_TIMELINE_PAGE_SIZE = 40;

const DietTimeline: React.FC<DietTimelineProps> = ({
  date,
  onEditRecord,
  onFavoriteRecord,
  onFillSlot,
  showSkeletons = false,
}) => {
  const [records, setRecords] = useState<DietRecord[]>([]);
  const [dayStartHour, setDayStartHour] = useState(0);
  const [visibleLimit, setVisibleLimit] = useState(DIET_TIMELINE_PAGE_SIZE);
  const dayStartHourRef = useRef(0);
  const { message, modal } = App.useApp();
  const latestFetchSeqRef = useRef(0);
  const activeDateRef = useRef(date);
  activeDateRef.current = date;
  const deleteConfirmOpenRef = useRef(false);
  const deleteConfirmRef = useRef<ReturnType<typeof modal.confirm> | null>(null);
  const favoritingIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => () => {
    deleteConfirmRef.current?.destroy();
    deleteConfirmRef.current = null;
    deleteConfirmOpenRef.current = false;
  }, []);
  const [favoritingIds, setFavoritingIds] = useState<Set<string>>(() => new Set());

  const applyRecords = useCallback((
    nextRecords: DietRecord[],
    targetDate = activeDateRef.current,
    effectiveDayStartHour = dayStartHourRef.current,
  ) => {
    const dayRecords = nextRecords
      .filter((record) => record.date === targetDate && !record.deletedAt)
      .sort((left, right) => {
        const leftMin = toLogicalDayMinutes(left.time, effectiveDayStartHour);
        const rightMin = toLogicalDayMinutes(right.time, effectiveDayStartHour);
        if (leftMin === rightMin) return 0;
        if (!Number.isFinite(leftMin)) return 1;
        if (!Number.isFinite(rightMin)) return -1;
        return leftMin - rightMin;
      });
    setRecords(dayRecords);
  }, []);

  useEffect(() => {
    setVisibleLimit(DIET_TIMELINE_PAGE_SIZE);
  }, [date]);

  useEffect(() => {
    let cancelled = false;

    const fetchRecords = async () => {
      const requestId = ++latestFetchSeqRef.current;
      const targetDate = date;
      try {
        const db = await getDB();
        if (cancelled || latestFetchSeqRef.current !== requestId || activeDateRef.current !== targetDate) {
          return;
        }
        const nextDayStartHour = db.settings?.schedule?.dayStartHour ?? 0;
        dayStartHourRef.current = nextDayStartHour;
        setDayStartHour(nextDayStartHour);
        applyRecords(db.dietRecords || [], targetDate, nextDayStartHour);
      } catch (error) {
        if (!cancelled && latestFetchSeqRef.current === requestId && activeDateRef.current === targetDate) {
          console.error('Failed to fetch diet records:', error);
        }
      }
    };

    void fetchRecords();

    const handleDbUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string; value?: unknown } | undefined;
      if (!detail || !detail.key) {
        void fetchRecords();
        return;
      }

      if (detail.key === 'dietRecords') {
        if (Array.isArray(detail.value)) {
          latestFetchSeqRef.current += 1;
          applyRecords(detail.value as DietRecord[], date);
          return;
        }
        void fetchRecords();
        return;
      }

      if (detail.key === 'settings') {
        void fetchRecords();
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    };
  }, [applyRecords, date]);

  const timelineItems = useMemo(() => {
    const missingCore = showSkeletons
      ? CORE_MEAL_TYPES.filter((type) => !records.some((record) => record.type === type))
      : [];
    return [
      ...records.map((record) => ({
        kind: 'meal' as const,
        sortMinutes: toLogicalDayMinutes(record.time, dayStartHour),
        record,
      })),
      ...missingCore.map((type) => {
        const time = DEFAULT_MEAL_TIMES[type] ?? '12:30';
        return {
          kind: 'skeleton' as const,
          sortMinutes: toLogicalDayMinutes(time, dayStartHour),
          mealType: type,
          time,
        };
      }),
    ].sort((left, right) => {
      if (left.sortMinutes === right.sortMinutes) return 0;
      if (!Number.isFinite(left.sortMinutes)) return 1;
      if (!Number.isFinite(right.sortMinutes)) return -1;
      return left.sortMinutes - right.sortMinutes;
    });
  }, [dayStartHour, records, showSkeletons]);

  const visibleItems = useMemo(
    () => timelineItems.slice(0, visibleLimit),
    [timelineItems, visibleLimit],
  );
  const remainingCount = Math.max(0, timelineItems.length - visibleItems.length);
  const visibleMealRecords = useMemo(
    () => visibleItems
      .filter((item): item is Extract<typeof item, { kind: 'meal' }> => item.kind === 'meal')
      .map((item) => item.record),
    [visibleItems],
  );
  const visibleMealImages = useMemo(
    () => visibleMealRecords.map((record) => record.image),
    [visibleMealRecords],
  );
  const authorizedImageUrls = useAuthorizedLocalMediaUrls(visibleMealImages);

  const handleDelete = (record: DietRecord) => {
    if (deleteConfirmOpenRef.current) return;
    deleteConfirmOpenRef.current = true;
    deleteConfirmRef.current = modal.confirm({
      title: '确认删除',
      content: '确定要删除这条饮食记录吗？',
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        try {
          const result = await softDeleteDietRecord(record.id);
          if (result.changed) {
            message.success('已删除');
          }
        } catch {
          message.error('删除失败');
        } finally {
          deleteConfirmOpenRef.current = false;
          deleteConfirmRef.current = null;
        }
      },
      onCancel: () => {
        deleteConfirmOpenRef.current = false;
        deleteConfirmRef.current = null;
      },
      afterClose: () => {
        deleteConfirmOpenRef.current = false;
        deleteConfirmRef.current = null;
      },
    });
  };

  const isToday = isLogicalToday(date, dayStartHour);

  if (records.length === 0 && !showSkeletons) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description={isToday ? '今天还没有记录哦，快去吃点好吃的吧！' : '当天还没有记录哦'}
        style={{ margin: '40px 0' }}
      />
    );
  }

  return (
    <div className="diet-timeline__list" data-testid="diet-timeline-list">
      {visibleItems.map((item) => {
        if (item.kind === 'skeleton') {
          return (
            <div className="tl-row is-skeleton" data-testid="diet-timeline-skeleton-row" key={`skeleton-${item.mealType}`}>
              <time className="tl-time">{item.time}</time>
              <span className="tl-rail" aria-hidden="true"><i /></span>
              <div className="tl-body" style={{ gridColumn: '3 / -1' }}>
                <button
                  type="button"
                  className="tl-skeleton-btn"
                  data-fill-slot={item.mealType}
                  data-testid={`diet-timeline-skeleton-${item.mealType}`}
                  onClick={() => onFillSlot?.(item.mealType, item.time)}
                >
                  <span className="meal-period-inline">
                    <MealPeriodIcon period={mealPeriodOf(item.mealType)} />
                    <strong>{MEAL_LABELS[item.mealType] || item.mealType}</strong>
                  </span>
                  <span>尚未记录</span>
                  <em>+ 记这一餐</em>
                </button>
              </div>
            </div>
          );
        }

        const record = item.record;
        const icons = record.icons && record.icons.length > 0
          ? record.icons
          : (record.icon ? [record.icon] : []);
        const feelingLabel = record.feeling ? (FEELING_LABELS[record.feeling] || record.feeling) : '';
        const tagsText = (record.tags ?? [])
          .map((tag) => TAG_LABELS[tag] || tag)
          .filter(Boolean)
          .join(' · ');
        const authorizedUrl = authorizedImageUrls[visibleMealRecords.indexOf(record)] || undefined;
        const thumbnailUrl = authorizedUrl ? toLifeManagerThumbnailUrl(authorizedUrl, 128) : undefined;

        return (
          <div className="tl-row" data-meal-id={record.id} key={record.id} data-testid="diet-timeline-row">
            <time className="tl-time">{record.time}</time>
            <span className="tl-rail" aria-hidden="true"><i /></span>
            <div className="tl-body">
              <div className="tl-title">
                <span>{record.name}</span>
                {icons.length > 0 ? (
                  <span className="tl-icons" aria-label="餐盘图标">
                    {icons.map((iconName, iconIndex) => {
                      const IconComponent = ICON_MAP[iconName];
                      if (!IconComponent) return null;
                      const iconLabel = DIET_ICON_LABEL_MAP[iconName] ?? iconName;
                      return (
                        <span className="tl-icons__item" key={`${iconName}-${iconIndex}`} title={iconLabel}>
                          <IconComponent size={14} color="currentColor" />
                        </span>
                      );
                    })}
                  </span>
                ) : null}
              </div>
              <div className="tl-meta">
                <span className="tl-type meal-period-inline">
                  <MealPeriodIcon period={mealPeriodOf(record.type)} />
                  <span>{MEAL_LABELS[record.type] || record.type}</span>
                </span>
                <span className={`tl-feel${feelingLabel ? '' : ' is-empty'}`}>{feelingLabel}</span>
                {tagsText ? <span className="tl-source">{tagsText}</span> : null}
                {record.cost !== undefined && record.cost !== null ? (
                  <span className="tl-source">¥{record.cost}</span>
                ) : null}
              </div>
            </div>
            <div className="tl-trailing">
              {record.image ? (
                <Image
                  className="tl-thumb"
                  src={thumbnailUrl}
                  fallback={DIET_IMAGE_FALLBACK_URL}
                  alt={record.name}
                  width={42}
                  height={42}
                  style={{ objectFit: 'cover', borderRadius: 6 }}
                  preview={authorizedUrl ? { mask: false, src: authorizedUrl } : false}
                />
              ) : null}
              <div className="tl-actions">
                <button
                  type="button"
                  className="tl-act"
                  data-testid={`diet-timeline-favorite-${record.id}`}
                  title="设为常吃"
                  disabled={favoritingIds.has(record.id)}
                  onClick={() => {
                    if (favoritingIdsRef.current.has(record.id)) return;
                    favoritingIdsRef.current.add(record.id);
                    setFavoritingIds(new Set(favoritingIdsRef.current));
                    Promise.resolve(onFavoriteRecord?.(record)).finally(() => {
                      favoritingIdsRef.current.delete(record.id);
                      setFavoritingIds(new Set(favoritingIdsRef.current));
                    });
                  }}
                >
                  ☆ 常吃
                </button>
                <button
                  type="button"
                  className="tl-act"
                  data-testid={`diet-timeline-edit-${record.id}`}
                  title="编辑这条记录"
                  onClick={() => onEditRecord?.(record)}
                >
                  编辑
                </button>
                <button
                  type="button"
                  className="tl-act tl-act--danger"
                  data-testid={`diet-timeline-delete-${record.id}`}
                  title="删除这条记录"
                  onClick={() => handleDelete(record)}
                >
                  删除
                </button>
              </div>
            </div>
          </div>
        );
      })}
      {remainingCount > 0 ? (
        <div className="diet-timeline__load-more" style={{ paddingTop: 8 }}>
          <DSButton
            htmlType="button"
            mode="outlined"
            intent="solid"
            style={{ width: '100%' }}
            data-testid="diet-timeline-load-more"
            onClick={() => setVisibleLimit((prev) => prev + DIET_TIMELINE_PAGE_SIZE)}
          >
            {`显示更多（还有 ${remainingCount} 条）`}
          </DSButton>
        </div>
      ) : null}
    </div>
  );
};

export default DietTimeline;

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App, Empty, Image } from 'antd';
import { softDeleteDietRecord } from '../../../commands/wellness';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { useAuthorizedLocalMediaUrls } from '../../../services/mediaAuthorization';
import type { DietRecord, MealType } from '../../../types';
import { ICON_MAP } from '../../../utils/icons';
import { isLogicalToday } from '../../../utils/logicalDate';
import { toLifeManagerThumbnailUrl } from '../../../utils/urlUtils';
import {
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

const DEFAULT_MEAL_TIME: Partial<Record<MealType, string>> = {
  breakfast: '08:00',
  lunch: '12:30',
  dinner: '18:30',
};

const DIET_IMAGE_FALLBACK_URL =
  'data:image/svg+xml;utf8,'
  + encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="84" height="84" viewBox="0 0 84 84">'
    + '<rect width="84" height="84" rx="8" fill="#f3ede2"/>'
    + '<path d="M18 60l16-17 12 12 10-10 14 15H18z" fill="#d5cbb8"/>'
    + '<circle cx="30" cy="30" r="6" fill="#d5cbb8"/>'
    + '</svg>',
  );

const toMinutes = (value: string): number => {
  const [hours, minutes] = value.split(':').map(Number);
  return (hours || 0) * 60 + (minutes || 0);
};

const DietTimeline: React.FC<DietTimelineProps> = ({
  date,
  onEditRecord,
  onFavoriteRecord,
  onFillSlot,
  showSkeletons = false,
}) => {
  const [records, setRecords] = useState<DietRecord[]>([]);
  const [dayStartHour, setDayStartHour] = useState(0);
  const { message, modal } = App.useApp();
  const authorizedImageUrls = useAuthorizedLocalMediaUrls(records.map((record) => record.image));
  const latestFetchSeqRef = useRef(0);
  const activeDateRef = useRef(date);
  activeDateRef.current = date;

  const applyRecords = useCallback((nextRecords: DietRecord[], targetDate = activeDateRef.current) => {
    const dayRecords = nextRecords
      .filter((record) => record.date === targetDate && !record.deletedAt)
      .sort((left, right) => left.time.localeCompare(right.time));
    setRecords(dayRecords);
  }, []);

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
        applyRecords(db.dietRecords || [], targetDate);
        setDayStartHour(db.settings?.schedule?.dayStartHour ?? 0);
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
      ...records.map((record) => ({ kind: 'meal' as const, sortMinutes: toMinutes(record.time), record })),
      ...missingCore.map((type) => ({
        kind: 'skeleton' as const,
        sortMinutes: toMinutes(DEFAULT_MEAL_TIME[type] ?? '12:30'),
        mealType: type,
        time: DEFAULT_MEAL_TIME[type] ?? '12:30',
      })),
    ].sort((left, right) => left.sortMinutes - right.sortMinutes);
  }, [records, showSkeletons]);

  const handleDelete = (record: DietRecord) => {
    modal.confirm({
      title: '确认删除',
      content: '确定要删除这条饮食记录吗？',
      okText: '删除',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        try {
          await softDeleteDietRecord(record.id);
          message.success('已删除');
        } catch (error) {
          message.error('删除失败');
        }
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
      {timelineItems.map((item) => {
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
        const tagsText = record.tags
          .map((tag) => TAG_LABELS[tag] || tag)
          .filter(Boolean)
          .join(' · ');
        const authorizedUrl = authorizedImageUrls[records.indexOf(record)] || undefined;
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
                      return (
                        <span className="tl-icons__item" key={`${iconName}-${iconIndex}`}>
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
                  onClick={() => onFavoriteRecord?.(record)}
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
    </div>
  );
};

export default DietTimeline;

import React, { useEffect, useMemo, useState } from 'react';
import { App, Empty, Image } from 'antd';
import { softDeleteDietRecord } from '../../../commands/wellness';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { useAuthorizedLocalMediaUrls } from '../../../services/mediaAuthorization';
import type { DietRecord, MealType } from '../../../types';
import { ICON_MAP } from '../../../utils/icons';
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
  const { message, modal } = App.useApp();
  const authorizedImageUrls = useAuthorizedLocalMediaUrls(records.map((record) => record.image));

  const applyRecords = (nextRecords: DietRecord[]) => {
    const dayRecords = nextRecords
      .filter((record) => record.date === date && !record.deletedAt)
      .sort((left, right) => left.time.localeCompare(right.time));
    setRecords(dayRecords);
  };

  const fetchRecords = async () => {
    try {
      const db = await getDB();
      applyRecords(db.dietRecords || []);
    } catch (error) {
      console.error('Failed to fetch diet records:', error);
    }
  };

  useEffect(() => {
    fetchRecords();

    const handleDbUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      if (detail.key === 'dietRecords') {
        if (Array.isArray(detail.value)) {
          applyRecords(detail.value);
          return;
        }

        fetchRecords();
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
  }, [date]);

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

  if (records.length === 0 && !showSkeletons) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="今天还没有记录哦，快去吃点好吃的吧！"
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
                  src={authorizedUrl}
                  alt={record.name}
                  width={42}
                  height={42}
                  style={{ objectFit: 'cover', borderRadius: 6 }}
                  preview={{ mask: false }}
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

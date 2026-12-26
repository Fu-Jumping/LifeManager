import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dayjs from 'dayjs';
import { MEAL_LABELS } from '../../../constants/diet';
import { resolvePositiveWaterGoal } from '../../../commands/waterModel';
import { FigmaIcon } from '../../../components/design-system';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import type { DailyWater, DietRecord, SleepRecord } from '../../../types';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { dedupeSleepRecordsByDate } from '../../../services/wellnessTrends';
import { formatLogicalDate } from '../../../utils/logicalDate';
import { isActiveSyncEntity } from '../../../utils/syncFilters';
import HealthRecordRangeSwitch from './HealthRecordRangeSwitch';
import {
  ALL_MEAL_TYPES,
  computeDietWeekStats,
  computeSleepKpis,
  fmtDur,
  mealPeriodOf,
  minToHm,
  resolveSleepWindow,
  weekdayLabel,
} from './healthMetrics';
import { MealPeriodIcon } from './healthPrototypeIcons';

/* 左侧最近记录栏（原型 #health-side 13454-13660 + JS 31883-31923 / 32601-32636）。
   饮食：最近 7 天行卡（四餐图标态 / 饮水达标勾 / 笔数）+ 栏脚两项统计；
   睡眠：记录行卡（星级 / 时长 / 时间段）+ 栏脚 7 晚均值统计 + 近14天/全部范围切换
   （既有功能回归，计划 §5.3/§5.5 第 17 条；默认近 14 天，与旧版历史列表一致）。全部接真实 db。 */

const normalizeScore1To5 = (value: unknown): number | null => {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return null;
  }
  if (value < 1 || value > 5) {
    return null;
  }
  return value;
};

interface HealthRecentRailProps {
  activeSection: 'diet' | 'sleep';
  selectedDateText: string;
  todayText: string;
  onSelectDate: (dateText: string) => void;
  listTestId?: string;
}

const HealthRecentRail: React.FC<HealthRecentRailProps> = ({
  activeSection,
  selectedDateText,
  todayText,
  onSelectDate,
  listTestId = 'health-rail-list',
}) => {
  const [dietRecords, setDietRecords] = useState<DietRecord[]>([]);
  const [sleepRecords, setSleepRecords] = useState<SleepRecord[]>([]);
  const [waterRecords, setWaterRecords] = useState<DailyWater[]>([]);
  const [waterGoal, setWaterGoal] = useState(2000);
  const [dayStartHour, setDayStartHour] = useState<number | undefined>(undefined);
  const [showAllSleep, setShowAllSleep] = useState(false);
  const [scrollOverflow, setScrollOverflow] = useState({ left: false, right: false });
  const listRef = useRef<HTMLDivElement | null>(null);
  const listScrollbar = useTransientScrollbar();
  const fetchSeqRef = useRef(0);

  const fetchData = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    try {
      const db = await getDB();
      if (seq !== fetchSeqRef.current) return;
      setDietRecords((db.dietRecords ?? []).filter(isActiveSyncEntity));
      setSleepRecords((db.sleepRecords ?? []).filter(isActiveSyncEntity));
      setWaterRecords((db.waterRecords ?? []).filter(isActiveSyncEntity));
      setWaterGoal(resolvePositiveWaterGoal(db.settings?.diet?.dailyWaterGoal));
      setDayStartHour(
        typeof db.settings?.schedule?.dayStartHour === 'number'
          ? db.settings.schedule.dayStartHour
          : undefined,
      );
    } catch (error) {
      console.error('Failed to fetch health rail data:', error);
    }
  }, []);

  useEffect(() => {
    void fetchData();
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string; value?: unknown } | undefined;
      if (detail?.key === 'settings') {
        if (detail.value && typeof detail.value === 'object') {
          const nextSettings = detail.value as {
            diet?: { dailyWaterGoal?: number };
            schedule?: { dayStartHour?: number };
          };
          if (typeof nextSettings.diet?.dailyWaterGoal === 'number') {
            setWaterGoal(resolvePositiveWaterGoal(nextSettings.diet.dailyWaterGoal));
          }
          if (typeof nextSettings.schedule?.dayStartHour === 'number') {
            setDayStartHour(nextSettings.schedule.dayStartHour);
          }
          return;
        }
        void fetchData();
        return;
      }
      if (detail?.key === 'dietRecords' || detail?.key === 'sleepRecords' || detail?.key === 'waterRecords') {
        void fetchData();
      }
    };
    window.addEventListener(DB_UPDATED_EVENT, handler);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler);
  }, [fetchData]);

  const effectiveTodayText = useMemo(
    () => (dayStartHour !== undefined ? formatLogicalDate(undefined, dayStartHour) : todayText),
    [dayStartHour, todayText],
  );

  const dietWeek = useMemo(
    () => computeDietWeekStats(dietRecords, waterRecords, waterGoal, effectiveTodayText),
    [dietRecords, waterRecords, waterGoal, effectiveTodayText],
  );

  const sortedSleep = useMemo(
    () => dedupeSleepRecordsByDate(sleepRecords),
    [sleepRecords],
  );

  const sleepWindowStart = useMemo(
    () => dayjs(effectiveTodayText).subtract(13, 'day').format('YYYY-MM-DD'),
    [effectiveTodayText],
  );

  const visibleSleep = useMemo(
    () => (showAllSleep
      ? sortedSleep
      : sortedSleep.filter((record) => record.date >= sleepWindowStart && record.date <= effectiveTodayText)),
    [effectiveTodayText, showAllSleep, sleepWindowStart, sortedSleep],
  );

  const sleepKpis = useMemo(
    () => computeSleepKpis(sleepRecords, effectiveTodayText),
    [sleepRecords, effectiveTodayText],
  );

  useEffect(() => {
    const selectedEl = listRef.current?.querySelector<HTMLElement>('[aria-current="date"]');
    if (selectedEl && typeof selectedEl.scrollIntoView === 'function') {
      selectedEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [activeSection, selectedDateText, showAllSleep, visibleSleep.length]);

  const syncScrollOverflow = useCallback(() => {
    const el = listRef.current;
    if (!el) {
      setScrollOverflow((prev) => (prev.left || prev.right ? { left: false, right: false } : prev));
      return;
    }
    const isHorizontalOverflow = el.scrollWidth > el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 2;
    if (!isHorizontalOverflow) {
      setScrollOverflow((prev) => (prev.left || prev.right ? { left: false, right: false } : prev));
      return;
    }
    const nextLeft = el.scrollLeft > 2;
    const nextRight = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
    setScrollOverflow((prev) =>
      prev.left === nextLeft && prev.right === nextRight ? prev : { left: nextLeft, right: nextRight },
    );
  }, []);

  useEffect(() => {
    const el = listRef.current;
    syncScrollOverflow();
    if (!el) return;
    const handleResize = () => syncScrollOverflow();
    window.addEventListener('resize', handleResize);
    const observer = typeof ResizeObserver === 'function'
      ? new ResizeObserver(() => syncScrollOverflow())
      : null;
    observer?.observe(el);
    return () => {
      window.removeEventListener('resize', handleResize);
      observer?.disconnect();
    };
  }, [activeSection, visibleSleep.length, dietWeek.days.length, showAllSleep, syncScrollOverflow]);

  const handleRailWheel = useCallback((event: React.WheelEvent<HTMLDivElement>) => {
    const el = event.currentTarget;
    if (
      el.scrollWidth <= el.clientWidth
      || el.scrollHeight > el.clientHeight + 2
      || Math.abs(event.deltaY) <= Math.abs(event.deltaX)
      || event.deltaY === 0
    ) {
      return;
    }
    const maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    const nextLeft = Math.max(0, Math.min(maxScrollLeft, el.scrollLeft + event.deltaY));
    if (nextLeft !== el.scrollLeft) {
      event.preventDefault();
      el.scrollLeft = nextLeft;
      syncScrollOverflow();
    }
  }, [syncScrollOverflow]);

  const scrollRailBy = useCallback((direction: -1 | 1) => {
    const el = listRef.current;
    if (!el) return;
    const step = Math.max(180, Math.round(el.clientWidth * 0.65));
    const maxScrollLeft = Math.max(0, el.scrollWidth - el.clientWidth);
    const nextLeft = Math.max(0, Math.min(maxScrollLeft, el.scrollLeft + direction * step));
    if (typeof el.scrollBy === 'function') {
      el.scrollBy({ left: direction * step, behavior: 'smooth' });
    } else {
      el.scrollLeft = nextLeft;
    }
    syncScrollOverflow();
  }, [syncScrollOverflow]);

  const renderRailListWrap = (children: React.ReactNode) => (
    <div
      className={`health-rail__list-wrap${scrollOverflow.left ? ' can-scroll-left' : ''}${scrollOverflow.right ? ' can-scroll-right' : ''}`}
    >
      <button
        type="button"
        className="health-rail__scroll-btn is-prev"
        aria-label="向左滚动最近记录"
        data-testid="health-rail-scroll-prev"
        hidden={!scrollOverflow.left}
        onClick={() => scrollRailBy(-1)}
      >
        <FigmaIcon name="chevron-left" size={14} className="i" aria-hidden={true} />
      </button>
      <div
        ref={listRef}
        className={`health-rail__list ${listScrollbar.scrollbarClassName}`}
        data-overlay-scrollbar="none"
        onScroll={(event) => {
          listScrollbar.handleScroll(event);
          syncScrollOverflow();
        }}
        onWheel={handleRailWheel}
        data-testid={listTestId}
      >
        {children}
      </div>
      <button
        type="button"
        className="health-rail__scroll-btn is-next"
        aria-label="向右滚动最近记录"
        data-testid="health-rail-scroll-next"
        hidden={!scrollOverflow.right}
        onClick={() => scrollRailBy(1)}
      >
        <FigmaIcon name="chevron-right" size={14} className="i" aria-hidden={true} />
      </button>
    </div>
  );

  if (activeSection === 'sleep') {
    return (
      <>
        <div className="health-rail__head">
          <span>最近睡眠</span>
          <span className="health-rail__count">{showAllSleep ? `${sortedSleep.length} 晚` : '14 天'}</span>
        </div>
        <HealthRecordRangeSwitch
          ariaLabel="睡眠历史显示范围"
          className="health-rail__range"
          value={showAllSleep ? 'all' : 'recent'}
          options={[
            { value: 'recent', label: '近14天' },
            { value: 'all', label: '全部' },
          ]}
          onChange={(value) => setShowAllSleep(value === 'all')}
        />
        {renderRailListWrap(
          visibleSleep.length ? visibleSleep.map((record) => {
            const win = resolveSleepWindow(record);
            const weekday = record.date === effectiveTodayText ? '今天' : weekdayLabel(record.date);
            const isSelected = record.date === selectedDateText;
            const safeQuality = normalizeScore1To5(record.quality);
            return (
              <button
                key={record.id}
                type="button"
                className={`health-side-row${isSelected ? ' is-selected' : ''}`}
                aria-current={isSelected ? 'date' : undefined}
                data-date={record.date}
                data-testid="health-side-row"
                onClick={() => onSelectDate(record.date)}
              >
                <span className="ssr-top">
                  <span className="ssr-date">
                    {record.date.slice(5).replace('-', '/')}
                    <em>{weekday}</em>
                  </span>
                  <span className="ssr-dur">{fmtDur(win.net)}</span>
                </span>
                <span className="ssr-bot">
                  <span className="ssr-range">
                    {win.isNapOnly
                      ? `午睡 ${(record.naps ?? []).length} 次`
                      : `${record.bedTime} → ${record.wakeTime}`}
                  </span>
                  {!win.isNapOnly ? (
                    <span
                      className="ssr-stars"
                      role="img"
                      aria-label={safeQuality !== null ? `睡眠质量 ${safeQuality} 分（满分 5）` : '睡眠质量未评分'}
                    >
                      {[1, 2, 3, 4, 5].map((star) => (
                        <i key={star} className={safeQuality !== null && star <= safeQuality ? 'is-on' : ''} />
                      ))}
                    </span>
                  ) : null}
                </span>
              </button>
            );
          }) : (
            <div className="fav-empty-note" data-testid="health-rail-empty">暂无睡眠记录</div>
          ),
        )}
        <div className="health-rail__foot">
          <div className="health-rail__stat">
            <span>7 晚均入睡</span>
            <strong>{sleepKpis.count && sleepKpis.avgBedMin !== null ? minToHm(sleepKpis.avgBedMin) : '—'}</strong>
          </div>
          <div className="health-rail__stat">
            <span>7 晚均起床</span>
            <strong>{sleepKpis.count && sleepKpis.avgWakeMin !== null ? minToHm(sleepKpis.avgWakeMin) : '—'}</strong>
          </div>
        </div>
      </>
    );
  }

  return (
    <>
      <div className="health-rail__head">
        <span>最近饮食与饮水</span>
        <span className="health-rail__count">7 天</span>
      </div>
      {renderRailListWrap(
        dietWeek.days.map((day) => {
          const weekday = day.date === effectiveTodayText ? '今天' : weekdayLabel(day.date);
          const isSelected = day.date === selectedDateText;
          return (
            <button
              key={day.date}
              type="button"
              className={`health-side-row${isSelected ? ' is-selected' : ''}`}
              aria-current={isSelected ? 'date' : undefined}
              data-date={day.date}
              data-testid="health-side-row"
              onClick={() => onSelectDate(day.date)}
            >
              <span className="ssr-top">
                <span className="ssr-date">
                  {day.date.slice(5).replace('-', '/')}
                  <em>{weekday}</em>
                </span>
                <span className={`ssr-water${day.waterDone ? ' is-done' : ''}`}>
                  {day.waterDone ? '✓ ' : ''}{day.water} mL
                </span>
              </span>
              <span className="ssr-bot">
                <span className="ssr-meal-icons" role="img" aria-label="餐次记录情况">
                  {ALL_MEAL_TYPES.map((type) => {
                    const on = day.meals.some((meal) => meal.type === type);
                    const mealLabel = MEAL_LABELS[type] || type;
                    return (
                      <span
                        key={type}
                        className={`ssr-meal-icon${on ? ' is-on' : ''}`}
                        title={`${mealLabel}${on ? ' · 已记录' : ' · 未记录'}`}
                      >
                        <MealPeriodIcon period={mealPeriodOf(type)} />
                      </span>
                    );
                  })}
                </span>
                <span className="ssr-range">{day.meals.length} 笔</span>
              </span>
            </button>
          );
        }),
      )}
      <div className="health-rail__foot">
        <div className="health-rail__stat">
          <span>7 天饮水达标</span>
          <strong>{dietWeek.waterDoneDays} / 7 天</strong>
        </div>
        <div className="health-rail__stat">
          <span>三餐完整天数</span>
          <strong>{dietWeek.completeMealDays} / 7 天</strong>
        </div>
      </div>
    </>
  );
};

export default HealthRecentRail;

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Popconfirm } from 'antd';
import dayjs from 'dayjs';
import { DSButton, FigmaIcon } from '../../components/design-system';
import { paperFloatingPanelClassNames } from '../../components/paper';
import type { AppSettings, Countdown } from '../../types';
import { formatTime } from '../../utils/dateFormatting';
import {
  getCountdownMetrics,
  getCountdownProgressSummary,
  resolveCountdownNextTarget,
  type CountdownMetrics,
  type CountdownProgressSummary,
} from '../../services/countdownMetrics';
import { COUNTDOWN_CATEGORIES } from '../../components/countdown/CountdownFormModal';
import PaperEmptyState from '../ProjectCompanion/components/PaperEmptyState';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import {
  PcFeedRow,
  PcRailEmptyLine,
  PcRailGroup,
  PcRailItem,
  PcTagGlyph,
} from '../ProjectCompanion/components/ProjectCompanionLeftRail';
import calendarGlyph from '../../assets/decarding/calendar.png';

export const ALL_COUNTDOWN_CATEGORY: unique symbol = Symbol('ALL_COUNTDOWN_CATEGORY');
export type CountdownCategoryFilter = string | typeof ALL_COUNTDOWN_CATEGORY;

interface CountdownTimerSceneProps {
  countdowns: Countdown[];
  filteredCountdowns: Countdown[];
  settings: AppSettings | null;
  selectedCategory: CountdownCategoryFilter;
  onCategoryChange: (category: CountdownCategoryFilter) => void;
  onAdd: () => void;
  onEdit: (countdown: Countdown) => void;
  onDelete: (id: string) => Promise<void> | void;
  active?: boolean;
  tick?: number;
  railNode?: HTMLElement | null;
  railVisible?: boolean;
}

// 重要日子专用：原型 pcFmtDate（原型行 33347-33351）的中文长日期，月/日不补零；
// 全局 formatDate 随用户日期格式设置变化，此处场景固定用原型格式，不改公共函数。
const formatSceneLongDate = (target: dayjs.Dayjs) => `${target.year()} 年 ${target.month() + 1} 月 ${target.date()} 日`;

// 展示排序（CTD-06 / CTD-10）：有效日期排前，未过去按剩余时间升序在前，已过去按已过时间升序在后。
const sortCountdownsForDisplay = (items: Countdown[], now: dayjs.Dayjs, dayStartHour?: number): Countdown[] => (
  items
    .map((item) => ({
      item,
      metrics: getCountdownMetrics(item.targetDate, now, item.isAllDay, dayStartHour ?? 0, item.repeatYearly),
      targetMs: resolveCountdownNextTarget(item.targetDate, {
        now,
        isAllDay: item.isAllDay,
        dayStartHour,
        repeatYearly: item.repeatYearly,
      }).valueOf(),
    }))
    .sort((left, right) => {
      if (left.metrics.isValid !== right.metrics.isValid) {
        return left.metrics.isValid ? -1 : 1;
      }
      if (!left.metrics.isValid && !right.metrics.isValid) {
        return 0;
      }
      if (left.metrics.isPast !== right.metrics.isPast) {
        return left.metrics.isPast ? 1 : -1;
      }
      if (left.metrics.days !== right.metrics.days) {
        return left.metrics.days - right.metrics.days;
      }
      const leftRemainingMs = !left.metrics.isPast && left.metrics.isAllDay && left.metrics.isToday ? 0 : left.metrics.diffMs;
      const rightRemainingMs = !right.metrics.isPast && right.metrics.isAllDay && right.metrics.isToday ? 0 : right.metrics.diffMs;
      if (leftRemainingMs !== rightRemainingMs) {
        return leftRemainingMs - rightRemainingMs;
      }
      return left.targetMs - right.targetMs;
    })
    .map((entry) => entry.item)
);

const ANNIVERSARY_CATEGORIES = new Set(['Anniversary', 'Memorial', 'Birthday', 'Festival']);

const formatRowProgressLabel = (summary: CountdownProgressSummary, category?: string): string => {
  const { metrics, elapsedDays, totalDays, progress } = summary;
  if (!metrics.isValid) return '日期无效';
  if (metrics.isPast) {
    return category && ANNIVERSARY_CATEGORIES.has(category) ? '已过去' : '已达成';
  }
  if (metrics.isToday && metrics.isAllDay) return '就是今天';
  if (metrics.isWithin24Hours) return `进度 ${progress}%`;
  return `已过 ${elapsedDays} / ${totalDays} 天`;
};

const formatRailFeedValue = (metrics: CountdownMetrics): string => {
  if (!metrics.isValid) return '日期无效';
  if (metrics.isAllDay && metrics.isToday && !metrics.isPast) return '今天';
  if (metrics.isPast) {
    if (metrics.days >= 1) {
      if (!metrics.isAllDay && metrics.hours > 0) {
        return `已过 ${metrics.days} 天 ${metrics.hours} 小时`;
      }
      return `已过 ${metrics.days} 天`;
    }
    if (metrics.hours > 0) return `已过 ${metrics.hours} 小时 ${metrics.minutes} 分`;
    if (metrics.minutes > 0) return `已过 ${metrics.minutes} 分`;
    if (metrics.seconds > 0) return `已过 ${metrics.seconds} 秒`;
    return '刚刚过期';
  }
  if (metrics.isWithin24Hours) {
    if (metrics.hours > 0) return `${metrics.hours} 小时 ${metrics.minutes} 分`;
    if (metrics.minutes > 0) return `${metrics.minutes} 分钟`;
    if (metrics.seconds > 0) return `${metrics.seconds} 秒`;
    return '即将开始';
  }
  if (!metrics.isAllDay && metrics.hours > 0) {
    return `${metrics.days} 天 ${metrics.hours} 小时`;
  }
  return `${metrics.days} 天`;
};

const renderFocusMetric = (metrics: CountdownMetrics): React.ReactNode => {
  if (!metrics.isValid) {
    return <strong data-testid="countdown-feature-days">—</strong>;
  }
  if (metrics.isAllDay && metrics.isToday && !metrics.isPast) {
    return <strong data-testid="countdown-feature-days">今天</strong>;
  }
  if (metrics.isWithin24Hours || (metrics.isPast && !metrics.isAllDay && metrics.days === 0)) {
    if (metrics.hours > 0) {
      return (
        <>
          <strong data-testid="countdown-feature-days">{metrics.hours}</strong>
          <span> 小时 </span>
          <strong>{metrics.minutes}</strong>
          <span> 分钟</span>
        </>
      );
    }
    if (metrics.minutes > 0) {
      return (
        <>
          <strong data-testid="countdown-feature-days">{metrics.minutes}</strong>
          <span> 分钟</span>
        </>
      );
    }
    if (metrics.seconds > 0) {
      return (
        <>
          <strong data-testid="countdown-feature-days">{metrics.seconds}</strong>
          <span> 秒</span>
        </>
      );
    }
    return <strong data-testid="countdown-feature-days">{metrics.isPast ? '刚刚' : '即将开始'}</strong>;
  }
  if (!metrics.isAllDay && metrics.hours > 0) {
    return (
      <>
        <strong data-testid="countdown-feature-days">{metrics.days}</strong>
        <span>天 </span>
        <strong>{metrics.hours}</strong>
        <span>小时</span>
      </>
    );
  }
  return (
    <>
      <strong data-testid="countdown-feature-days">{metrics.days}</strong>
      <span>天</span>
    </>
  );
};

const renderRowCountdown = (metrics: CountdownMetrics): React.ReactNode => {
  if (!metrics.isValid) {
    return (
      <>
        <strong>—</strong>
        <span>日期无效</span>
      </>
    );
  }
  if (metrics.isAllDay && metrics.isToday && !metrics.isPast) {
    return <strong>今天</strong>;
  }
  if (metrics.isPast) {
    if (metrics.days >= 1) {
      if (!metrics.isAllDay && metrics.hours > 0) {
        return (
          <>
            <strong>{metrics.days}</strong>
            <span>天</span>
            <strong>{metrics.hours}</strong>
            <span>小时前</span>
          </>
        );
      }
      return (
        <>
          <strong>{metrics.days}</strong>
          <span>天前</span>
        </>
      );
    }
    if (metrics.hours > 0) {
      return (
        <>
          <strong>{metrics.hours}</strong>
          <span> 小时 </span>
          <strong>{metrics.minutes}</strong>
          <span> 分前</span>
        </>
      );
    }
    if (metrics.minutes > 0) {
      return (
        <>
          <strong>{metrics.minutes}</strong>
          <span> 分前</span>
        </>
      );
    }
    if (metrics.seconds > 0) {
      return (
        <>
          <strong>{metrics.seconds}</strong>
          <span> 秒前</span>
        </>
      );
    }
    return <strong>刚刚</strong>;
  }
  if (metrics.isWithin24Hours) {
    if (metrics.hours > 0) {
      return (
        <>
          <strong>{metrics.hours}</strong>
          <span> 小时 </span>
          <strong>{metrics.minutes}</strong>
          <span> 分后</span>
        </>
      );
    }
    if (metrics.minutes > 0) {
      return (
        <>
          <strong>{metrics.minutes}</strong>
          <span> 分后</span>
        </>
      );
    }
    if (metrics.seconds > 0) {
      return (
        <>
          <strong>{metrics.seconds}</strong>
          <span> 秒后</span>
        </>
      );
    }
    return <strong>即将开始</strong>;
  }
  if (!metrics.isAllDay && metrics.hours > 0) {
    return (
      <>
        <strong>{metrics.days}</strong>
        <span>天</span>
        <strong>{metrics.hours}</strong>
        <span>小时后</span>
      </>
    );
  }
  return (
    <>
      <strong>{metrics.days}</strong>
      <span>天后</span>
    </>
  );
};

const CountdownTimerScene: React.FC<CountdownTimerSceneProps> = ({
  countdowns,
  filteredCountdowns,
  settings,
  selectedCategory,
  onCategoryChange,
  onAdd,
  onEdit,
  onDelete,
  active = true,
  tick,
  railNode = null,
  railVisible = false,
}) => {
  const recordsScrollbar = useTransientScrollbar();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [deletingIds, setDeletingIds] = useState<Set<string>>(() => new Set());
  const deletingIdsRef = useRef<Set<string>>(new Set());
  const [internalTick, setInternalTick] = useState(0);

  useEffect(() => {
    if (!active || tick !== undefined || countdowns.length === 0) return undefined;
    const bumpTick = () => setInternalTick((prev) => prev + 1);
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        bumpTick();
      }
    };
    const timer = window.setInterval(bumpTick, 1000);
    window.addEventListener('focus', bumpTick);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    const unsubscribePowerResume = window.electronAPI?.onPowerResume?.(bumpTick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', bumpTick);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      unsubscribePowerResume?.();
    };
  }, [active, countdowns.length, tick]);

  const effectiveTick = tick ?? internalTick;
  const dayStartHour = settings?.schedule?.dayStartHour;
  const now = useMemo(() => {
    void effectiveTick;
    void active;
    void countdowns.length;
    return dayjs();
  }, [effectiveTick, active, countdowns.length]);
  const timeSliceKey = `${effectiveTick}:${now.format('YYYY-MM-DD HH:mm:ss')}`;

  const hasBuiltInOther = useMemo(
    () => countdowns.some((item) => item.category === 'Other'),
    [countdowns],
  );
  const categoryFor = (category: string) => {
    const found = COUNTDOWN_CATEGORIES.find((item) => item.value === category);
    if (found) return found;
    const label = category === '其他' && hasBuiltInOther ? '其他（自定义）' : category;
    return { label, value: 'Other', color: '#8d968b' };
  };
  const targetLabel = (item: Countdown, metrics: CountdownMetrics) => {
    const target = resolveCountdownNextTarget(item.targetDate, {
      now,
      isAllDay: item.isAllDay,
      dayStartHour,
      repeatYearly: item.repeatYearly,
    });
    if (!metrics.isValid || !target.isValid()) return '日期无效';
    const date = formatSceneLongDate(target);
    return metrics.isAllDay ? date : `${date} ${formatTime(target.format('HH:mm'), settings || undefined)}`;
  };

  // CTD-10：将秒级 tick 驱动的时间切片 key 纳入依赖，跨过到期时刻或午夜时自动重排。
  const ordered = useMemo(() => {
    void timeSliceKey;
    return sortCountdownsForDisplay(filteredCountdowns, now, dayStartHour);
  }, [filteredCountdowns, now, dayStartHour, timeSliceKey]);
  const orderedAll = useMemo(() => {
    void timeSliceKey;
    return sortCountdownsForDisplay(countdowns, now, dayStartHour);
  }, [countdowns, now, dayStartHour, timeSliceKey]);

  // 选中节点随筛选失效时回落列表第一项（原型行 33779-33780）。
  const selected = useMemo(
    () => ordered.find((item) => item.id === selectedId) || ordered[0] || null,
    [ordered, selectedId],
  );
  useEffect(() => {
    if (countdowns.length === 0) {
      if (selectedId !== null) setSelectedId(null);
      return;
    }
    if (selected && selected.id !== selectedId) setSelectedId(selected.id);
    if (!selected && selectedId !== null) setSelectedId(null);
  }, [countdowns.length, selected, selectedId]);

  const handleDeleteClick = async (id: string) => {
    if (deletingIdsRef.current.has(id)) return;
    deletingIdsRef.current.add(id);
    setDeletingIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    try {
      await onDelete(id);
    } catch (error) {
      console.error('Delete countdown action failed:', error);
    } finally {
      deletingIdsRef.current.delete(id);
      setDeletingIds((prev) => {
        if (!prev.has(id)) return prev;
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }
  };

  const selectedSummary = selected
    ? getCountdownProgressSummary(selected.createdAt || now, selected.targetDate, {
      now,
      isAllDay: selected.isAllDay,
      dayStartHour,
      repeatYearly: selected.repeatYearly,
    })
    : null;
  const selectedMetrics = selectedSummary?.metrics ?? null;
  const selectedCategoryMeta = selected ? categoryFor(selected.category) : null;
  const selectedPct = selectedSummary?.progress ?? 0;

  const renderRail = () => {
    if (!railNode || !railVisible) return null;
    const cats = [...new Set(countdowns.map((item) => item.category))];
    const selectedIdValue = selected?.id ?? null;
    return createPortal(
      <>
        <PcRailGroup label="分类筛选" count={`${countdowns.length} 个`} ariaLabel="重要日子分类筛选">
          <PcRailItem icon="pc-all" label="全部日子" count={countdowns.length} pressed={selectedCategory === ALL_COUNTDOWN_CATEGORY} onSelect={() => onCategoryChange(ALL_COUNTDOWN_CATEGORY)} />
          {cats.map((cat) => {
            const count = countdowns.filter((item) => item.category === cat).length;
            const meta = categoryFor(cat);
            return (
              <PcRailItem
                key={cat}
                icon={<PcTagGlyph />}
                label={meta.label}
                count={count}
                pressed={selectedCategory === cat}
                onSelect={() => onCategoryChange(cat)}
              />
            );
          })}
        </PcRailGroup>
        <PcRailGroup label="全部节点" count="天数">
          <div className="pc-rail__feed" data-testid="countdown-timer-rail-feed">
            {orderedAll.length === 0 ? (
              <PcRailEmptyLine text="暂无节点" />
            ) : orderedAll.map((item) => {
              const metrics = getCountdownMetrics(item.targetDate, now, item.isAllDay, dayStartHour ?? 0, item.repeatYearly);
              return (
                <PcFeedRow
                  key={item.id}
                  title={item.title}
                  value={formatRailFeedValue(metrics)}
                  selected={selectedIdValue === item.id}
                  onSelect={() => {
                    setSelectedId(item.id);
                    if (selectedCategory !== ALL_COUNTDOWN_CATEGORY && item.category !== selectedCategory) {
                      onCategoryChange(ALL_COUNTDOWN_CATEGORY);
                    }
                  }}
                />
              );
            })}
          </div>
        </PcRailGroup>
      </>,
      railNode,
    );
  };

  return (
    <div className="countdown-timer-scene" data-testid="countdown-timer-figma-scene" data-material="paper">
      <div className="pc-stage-head">
        <div className="pc-stage-head__title">
          <img className="board-glyph" src={calendarGlyph} alt="" draggable={false} />
          <h2>重要日子</h2>
        </div>
        <span className="pc-stage-head__meta">共 {countdowns.length} 个节点</span>
      </div>

      {selected && selectedMetrics ? (
        <div className="pc-cd-focus" data-testid="countdown-feature-card" data-material="paper">
          <div className="pc-cd-focus__main">
            <div className="pc-cd-focus__tags">
              <span className={`pc-cd-tag ${!selectedMetrics.isValid ? 'is-danger' : 'is-accent'}`}>
                {!selectedMetrics.isValid ? '日期无效' : selectedMetrics.isPast ? '已过去' : '倒计时'}
              </span>
              <span className="pc-cd-tag">{selectedCategoryMeta?.label || selected.category}</span>
              {selected.repeatYearly ? <span className="pc-cd-tag">每年重复</span> : null}
            </div>
            <div className="pc-cd-focus__title">{selected.title}</div>
            <div className="pc-cd-focus__meta">
              {targetLabel(selected, selectedMetrics)}{selected.motto ? ` · ${selected.motto}` : ''}
            </div>
            <div className="pc-cd-focus__bar" aria-hidden="true"><span style={{ inlineSize: `${selectedPct}%` }} /></div>
          </div>
          <div className="pc-cd-focus__right">
            <span className="pc-cd-focus__sub">
              {!selectedMetrics.isValid
                ? '请检查目标日期'
                : selectedMetrics.isPast
                  ? '已经过去'
                  : selectedMetrics.isAllDay && selectedMetrics.isToday
                    ? '目标日就是今天'
                    : selectedMetrics.isWithin24Hours && selectedMetrics.hours === 0 && selectedMetrics.minutes === 0 && selectedMetrics.seconds === 0
                      ? '目标即将到来'
                      : '距离目标还剩'}
            </span>
            <div className="pc-cd-focus__num">
              {renderFocusMetric(selectedMetrics)}
            </div>
            <DSButton
              size="sm"
              mode="outlined"
              intent="solid"
              icon="edit"
              disabled={deletingIds.has(selected.id)}
              onClick={() => onEdit(selected)}
              data-testid="countdown-feature-edit"
            >
              编辑
            </DSButton>
          </div>
        </div>
      ) : countdowns.length === 0 ? (
        <PaperEmptyState
          icon="navHourglass"
          density="compact"
          className="countdown-timer-scene__empty-state"
          testId="countdown-feature-empty"
          title="还没有重要日子"
          description="创建一个重要日子，把值得期待的节点放到这里。"
          action={(
            <DSButton mode="primary" intent="themed" icon="plus" onClick={onAdd} data-testid="countdown-create-button">
              新建重要日子
            </DSButton>
          )}
        />
      ) : null}

      {countdowns.length > 0 ? (
        <>
          <div className="pc-subhead">
            <span className="pc-subhead__title"><FigmaIcon name="calendar" size={14} aria-hidden />全部重要日子</span>
            <span className="pc-subhead__meta">{ordered.length} 个节点</span>
          </div>
          <div
            className={`pc-cd-list ${recordsScrollbar.scrollbarClassName}`}
            data-testid="countdown-timer-scene-records"
            onScroll={recordsScrollbar.handleScroll}
          >
            {ordered.length === 0 ? (
              <div className="pc-empty">当前分类下没有重要日子，点击右上角「新建重要日子」添加</div>
            ) : ordered.map((item) => {
              const summary = getCountdownProgressSummary(item.createdAt || now, item.targetDate, {
                now,
                isAllDay: item.isAllDay,
                dayStartHour,
                repeatYearly: item.repeatYearly,
              });
              const { metrics, progress } = summary;
              const category = categoryFor(item.category);
              const isDeleting = deletingIds.has(item.id);
              return (
                <article
                  className={`pc-cd-row${selected?.id === item.id ? ' is-selected' : ''}`}
                  key={item.id}
                  tabIndex={0}
                  aria-current={selected?.id === item.id ? 'true' : undefined}
                  data-testid={`countdown-record-${item.id}`}
                  onClick={(event) => {
                    const target = event.target as HTMLElement;
                    if (target.closest('button')) return;
                    setSelectedId(item.id);
                  }}
                  onKeyDown={(event) => {
                    const target = event.target as HTMLElement;
                    if (target.closest('button')) return;
                    if (event.key === 'Enter' || event.key === ' ') {
                      event.preventDefault();
                      setSelectedId(item.id);
                    }
                  }}
                >
                  <span className="pc-cd-row__bar" style={{ background: item.color || category.color || 'var(--p-accent)' }} />
                  <div className="pc-cd-row__info">
                    <div className="pc-cd-row__top">
                      {!metrics.isValid ? <span className="pc-cd-tag is-danger">日期无效</span> : null}
                      <span className="pc-cd-tag">{category.label}</span>
                      {item.repeatYearly ? <span className="pc-cd-tag">每年重复</span> : null}
                      <span className="pc-cd-row__title">{item.title}</span>
                    </div>
                    <div className="pc-cd-row__motto">{targetLabel(item, metrics)}{item.motto ? ` · ${item.motto}` : ''}</div>
                  </div>
                  <div className="pc-cd-row__prog">
                    <span>{formatRowProgressLabel(summary, item.category)}</span>
                    <span className="pc-cd-row__track"><span style={{ inlineSize: `${progress}%` }} /></span>
                  </div>
                  <div className="pc-cd-row__days">
                    {renderRowCountdown(metrics)}
                  </div>
                  <div className="pc-cd-row__actions">
                    <button
                      type="button"
                      className="pc-icon-btn"
                      title="编辑"
                      aria-label={`编辑${item.title}`}
                      disabled={isDeleting}
                      onClick={(event) => {
                        event.stopPropagation();
                        if (isDeleting) return;
                        onEdit(item);
                      }}
                    >
                      <FigmaIcon name="edit" size={13} aria-hidden />
                    </button>
                    <Popconfirm
                      title="删除重要日子"
                      description={`确定删除「${item.title}」吗？`}
                      okText="删除"
                      cancelText="取消"
                      okButtonProps={{ danger: true, loading: isDeleting, disabled: isDeleting }}
                      classNames={{ root: paperFloatingPanelClassNames.popconfirm }}
                      onConfirm={(event) => {
                        event?.stopPropagation();
                        void handleDeleteClick(item.id);
                      }}
                      onCancel={(event) => event?.stopPropagation()}
                    >
                      <button
                        type="button"
                        className="pc-icon-btn pc-icon-btn--danger"
                        title="删除"
                        aria-label={`删除${item.title}`}
                        disabled={isDeleting}
                        aria-busy={isDeleting || undefined}
                        onClick={(event) => {
                          event.stopPropagation();
                        }}
                      >
                        <FigmaIcon name="trash" size={13} aria-hidden />
                      </button>
                    </Popconfirm>
                  </div>
                </article>
              );
            })}
          </div>
        </>
      ) : null}
      {renderRail()}
    </div>
  );
};

export default CountdownTimerScene;

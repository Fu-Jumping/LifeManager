import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import dayjs from 'dayjs';
import { DSButton, FigmaIcon } from '../../components/design-system';
import type { AppSettings, Countdown } from '../../types';
import { formatTime } from '../../utils/dateFormatting';
import { getCountdownMetrics, getCountdownProgress } from '../../services/countdownMetrics';
import { COUNTDOWN_CATEGORIES } from '../../components/countdown/CountdownFormModal';
import PaperEmptyState from '../ProjectCompanion/components/PaperEmptyState';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import {
  PcAllGlyph,
  PcFeedRow,
  PcRailEmptyLine,
  PcRailGroup,
  PcRailItem,
  PcTagGlyph,
} from '../ProjectCompanion/components/ProjectCompanionLeftRail';
import calendarGlyph from '../../assets/decarding/calendar.png';

interface CountdownTimerSceneProps {
  countdowns: Countdown[];
  filteredCountdowns: Countdown[];
  settings: AppSettings | null;
  selectedCategory: string;
  onCategoryChange: (category: string) => void;
  onAdd: () => void;
  onEdit: (countdown: Countdown) => void;
  onDelete: (id: string) => void;
  railNode?: HTMLElement | null;
  railVisible?: boolean;
}

// 重要日子专用：原型 pcFmtDate（原型行 33347-33351）的中文长日期，月/日不补零；
// 全局 formatDate 随用户日期格式设置变化，此处场景固定用原型格式，不改公共函数。
const formatSceneLongDate = (target: dayjs.Dayjs) => `${target.year()} 年 ${target.month() + 1} 月 ${target.date()} 日`;

const CountdownTimerScene: React.FC<CountdownTimerSceneProps> = ({
  countdowns,
  filteredCountdowns,
  settings,
  selectedCategory,
  onCategoryChange,
  onAdd,
  onEdit,
  onDelete,
  railNode = null,
  railVisible = false,
}) => {
  const recordsScrollbar = useTransientScrollbar();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const categoryFor = (category: string) => COUNTDOWN_CATEGORIES.find((item) => item.value === category) || { label: category, value: 'Other', color: '#8d968b' };
  const targetLabel = (item: Countdown) => {
    const target = dayjs(item.targetDate);
    const date = formatSceneLongDate(target);
    return getCountdownMetrics(item.targetDate).isAllDay ? date : `${date} ${formatTime(target.format('HH:mm'), settings || undefined)}`;
  };

  // 展示排序（计划 6.4 步骤 6）：已过去（纪念日语义）排后，其余按剩余天数升序。
  const ordered = useMemo(() => [...filteredCountdowns].sort((left, right) => {
    const leftMetrics = getCountdownMetrics(left.targetDate);
    const rightMetrics = getCountdownMetrics(right.targetDate);
    if (leftMetrics.isPast !== rightMetrics.isPast) return leftMetrics.isPast ? 1 : -1;
    return leftMetrics.days - rightMetrics.days;
  }), [filteredCountdowns]);

  // 选中节点随筛选失效时回落列表第一项（原型行 33779-33780）。
  const selected = useMemo(
    () => ordered.find((item) => item.id === selectedId) || ordered[0] || null,
    [ordered, selectedId],
  );
  useEffect(() => {
    if (selected && selected.id !== selectedId) setSelectedId(selected.id);
  }, [selected, selectedId]);

  const selectedMetrics = selected ? getCountdownMetrics(selected.targetDate) : null;
  const selectedCategoryMeta = selected ? categoryFor(selected.category) : null;
  // 聚焦卡进度条（原型 __bar）：按 createdAt → 目标 的经过比例（原型 pcCdMeta，原型行 33353-33362）。
  const selectedPct = selected && selectedMetrics
    ? (selectedMetrics.isPast
      ? 100
      : getCountdownProgress(selected.createdAt || dayjs().format('YYYY-MM-DD HH:mm:ss'), selected.targetDate))
    : 0;

  const renderRowProgress = (item: Countdown) => {
    const metrics = getCountdownMetrics(item.targetDate);
    const target = dayjs(item.targetDate).startOf('day');
    const created = dayjs(item.createdAt || dayjs().format('YYYY-MM-DD')).startOf('day');
    const total = Math.max(1, target.diff(created, 'day'));
    const now = dayjs();
    const elapsed = metrics.isPast
      ? total
      : Math.min(total, Math.max(0, now.startOf('day').diff(created, 'day')));
    const pct = metrics.isPast ? 100 : Math.min(100, Math.max(0, Math.round((elapsed / total) * 100)));
    return { total, elapsed, pct, metrics };
  };

  const renderRail = () => {
    if (!railNode || !railVisible) return null;
    const cats = [...new Set(countdowns.map((item) => item.category))];
    const selectedIdValue = selected?.id ?? null;
    return createPortal(
      <>
        <PcRailGroup label="分类筛选" count={`${countdowns.length} 个`} ariaLabel="重要日子分类筛选">
          <PcRailItem icon="pc-all" label="全部日子" count={countdowns.length} pressed={selectedCategory === 'All'} onSelect={() => onCategoryChange('All')} />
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
            {countdowns.length === 0 ? (
              <PcRailEmptyLine text="暂无节点" />
            ) : countdowns.map((item) => {
              const metrics = getCountdownMetrics(item.targetDate);
              return (
                <PcFeedRow
                  key={item.id}
                  title={item.title}
                  value={metrics.isPast ? `已过 ${metrics.days} 天` : `${metrics.days} 天`}
                  selected={selectedIdValue === item.id}
                  onSelect={() => setSelectedId(item.id)}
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
              <span className="pc-cd-tag is-accent">{selectedMetrics.isPast ? '已过去' : '倒计时'}</span>
              <span className="pc-cd-tag">{selectedCategoryMeta?.label || selected.category}</span>
            </div>
            <div className="pc-cd-focus__title">{selected.title}</div>
            <div className="pc-cd-focus__meta">
              {targetLabel(selected)}{selected.motto ? ` · ${selected.motto}` : ''}
            </div>
            <div className="pc-cd-focus__bar" aria-hidden="true"><span style={{ inlineSize: `${selectedPct}%` }} /></div>
          </div>
          <div className="pc-cd-focus__right">
            <span className="pc-cd-focus__sub">
              {selectedMetrics.isPast ? '已经过去' : selectedMetrics.isToday ? '目标日就是今天' : '距离目标还剩'}
            </span>
            <div className="pc-cd-focus__num">
              <strong data-testid="countdown-feature-days">{selectedMetrics.days}</strong>
              <span>天</span>
            </div>
            <DSButton
              size="sm"
              mode="outlined"
              icon={<FigmaIcon name="edit" size={13} aria-hidden />}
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
              const { total, elapsed, pct, metrics } = renderRowProgress(item);
              const category = categoryFor(item.category);
              return (
                <article
                  className={`pc-cd-row${selected?.id === item.id ? ' is-selected' : ''}`}
                  key={item.id}
                  data-testid={`countdown-record-${item.id}`}
                  onClick={(event) => {
                    const target = event.target as HTMLElement;
                    if (target.closest('button')) return;
                    setSelectedId(item.id);
                  }}
                >
                  <span className="pc-cd-row__bar" style={{ background: item.color || category.color || 'var(--p-accent)' }} />
                  <div className="pc-cd-row__info">
                    <div className="pc-cd-row__top">
                      <span className="pc-cd-tag">{category.label}</span>
                      <span className="pc-cd-row__title">{item.title}</span>
                    </div>
                    <div className="pc-cd-row__motto">{targetLabel(item)}{item.motto ? ` · ${item.motto}` : ''}</div>
                  </div>
                  <div className="pc-cd-row__prog">
                    <span>{metrics.isPast ? '已达成' : `已过 ${elapsed} / ${total} 天`}</span>
                    <span className="pc-cd-row__track"><span style={{ inlineSize: `${pct}%` }} /></span>
                  </div>
                  <div className="pc-cd-row__days">
                    <strong>{metrics.isToday && !metrics.isPast ? '今天' : metrics.days}</strong>
                    <span>{metrics.isPast ? '天前' : '天后'}</span>
                  </div>
                  <div className="pc-cd-row__actions">
                    <button
                      type="button"
                      className="pc-icon-btn"
                      title="编辑"
                      aria-label={`编辑${item.title}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onEdit(item);
                      }}
                    >
                      <FigmaIcon name="edit" size={13} aria-hidden />
                    </button>
                    <button
                      type="button"
                      className="pc-icon-btn pc-icon-btn--danger"
                      title="删除"
                      aria-label={`删除${item.title}`}
                      onClick={(event) => {
                        event.stopPropagation();
                        onDelete(item.id);
                      }}
                    >
                      <FigmaIcon name="trash" size={13} aria-hidden />
                    </button>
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

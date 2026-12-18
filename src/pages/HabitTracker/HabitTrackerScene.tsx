import React, { useMemo, useState } from 'react';
import { DatePicker } from 'antd';
import { createPortal } from 'react-dom';
import { type Dayjs } from 'dayjs';
import { DSButton, DSSegmented, FigmaIcon, type DSSegmentedOption } from '../../components/design-system';
import type { Habit, HabitRecord } from '../../types';
import { resolveLogicalDate } from '../../utils/logicalDate';
import { isActiveHabit } from '../../utils/syncFilters';
import PaperEmptyState from '../ProjectCompanion/components/PaperEmptyState';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import {
  PcAllGlyph,
  PcFeedRow,
  PcRailEmptyLine,
  PcRailGroup,
  PcRailItem,
} from '../ProjectCompanion/components/ProjectCompanionLeftRail';
import { useProjectCompanionToast } from '../ProjectCompanion/pcToastContext';
import taskGlyph from '../../assets/decarding/task.png';

export type HabitSceneTab = 'dashboard' | 'manage';

interface HabitTrackerSceneProps {
  habits: Habit[];
  records: HabitRecord[];
  selectedDate: Dayjs;
  dayStartHour?: number;
  pendingCheckInKeys?: ReadonlySet<string>;
  activeTab: HabitSceneTab;
  onTabChange: (tab: HabitSceneTab) => void;
  onDateChange: (date: Dayjs) => void;
  onCheckIn: (habit: Habit, value?: number, date?: Dayjs) => void | Promise<void>;
  onViewStats: (habit: Habit) => void;
  onStartFocus: (habit: Habit) => void;
  onAddHabit: () => void;
  onEditHabit: (habit: Habit) => void;
  onDeleteHabit: (habit: Habit) => void;
  getRecord: (habitId: string, date: Dayjs) => HabitRecord | undefined;
  calculateStreak: (habitId: string) => number;
  isHabitDue: (habit: Habit, date: Dayjs) => boolean;
  focusActive: boolean;
  railNode?: HTMLElement | null;
  railVisible?: boolean;
}

const weekdayLabels = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const weekdayShortLabels = ['日', '一', '二', '三', '四', '五', '六'];

const habitTypeLabel: Record<Habit['type'], string> = {
  boolean: '打卡',
  count: '计数',
  time: '计时',
};

const formatHabitFrequency = (habit: Habit) => {
  if (habit.frequency?.type === 'weekly') return `每周 ${habit.frequency.days?.length || 1} 天`;
  if (habit.frequency?.type === 'monthly') return `每月 ${habit.frequency.days?.length || 1} 天`;
  if (habit.frequency?.type === 'custom') return `每 ${habit.frequency.interval || 1} 天`;
  return '每日';
};

const formatRecordValue = (value: number) => Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, '');

const HabitTrackerScene: React.FC<HabitTrackerSceneProps> = ({
  habits,
  records,
  selectedDate,
  dayStartHour = 0,
  pendingCheckInKeys,
  activeTab,
  onTabChange,
  onDateChange,
  onCheckIn,
  onViewStats,
  onStartFocus,
  onAddHabit,
  onEditHabit,
  onDeleteHabit,
  getRecord,
  calculateStreak,
  isHabitDue,
  focusActive,
  railNode = null,
  railVisible = false,
}) => {
  const showPcToast = useProjectCompanionToast();
  const listScrollbar = useTransientScrollbar();
  const manageScrollbar = useTransientScrollbar();
  const [habitFilter, setHabitFilter] = useState<'all' | 'todo' | 'done'>('all');
  const logicalToday = resolveLogicalDate(undefined, dayStartHour);
  const isSelectedFuture = selectedDate.startOf('day').isAfter(logicalToday, 'day');

  // 本周（周一至周日，以选中日所在周为准）。
  const weekStart = useMemo(() => selectedDate.startOf('day').subtract((selectedDate.day() + 6) % 7, 'day'), [selectedDate]);
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, index) => weekStart.add(index, 'day')), [weekStart]);

  const tabOptions: Array<DSSegmentedOption<HabitSceneTab>> = [
    {
      value: 'dashboard',
      label: (<><FigmaIcon name="checkmark" size={13} aria-hidden /> 今日打卡</>),
      ariaLabel: '今日打卡',
      ariaControls: 'habit-tracker-panel-dashboard',
    },
    {
      value: 'manage',
      label: (<><FigmaIcon name="chevron-right" size={13} aria-hidden /> 习惯管理</>),
      ariaLabel: '习惯管理',
      ariaControls: 'habit-tracker-panel-manage',
    },
  ];

  const activeHabits = useMemo(() => habits.filter(isActiveHabit), [habits]);
  const activeHabitIds = useMemo(
    () => new Set(activeHabits.map((habit) => habit.id)),
    [activeHabits],
  );
  const dueHabits = useMemo(
    () => activeHabits.filter((habit) => isHabitDue(habit, selectedDate)),
    [activeHabits, isHabitDue, selectedDate],
  );
  const completedCount = dueHabits.filter((habit) => getRecord(habit.id, selectedDate)?.completed).length;
  const completedRecordKeys = useMemo(() => {
    const seen = new Set<string>();
    for (const record of records) {
      if (!record.completed || record.deletedAt || !activeHabitIds.has(record.habitId)) {
        continue;
      }
      seen.add(`${record.habitId}::${record.date}`);
    }
    return seen;
  }, [records, activeHabitIds]);
  const monthStart = selectedDate.startOf('month');
  const calendarDays = Array.from({ length: monthStart.daysInMonth() }, (_, index) => monthStart.add(index, 'day'));
  const firstWeekday = monthStart.day() === 0 ? 6 : monthStart.day() - 1;
  const canGoNextMonth = monthStart.isBefore(logicalToday.startOf('month'), 'month');

  const visibleHabits = useMemo(() => {
    if (habitFilter === 'todo') return dueHabits.filter((habit) => !getRecord(habit.id, selectedDate)?.completed);
    if (habitFilter === 'done') return dueHabits.filter((habit) => Boolean(getRecord(habit.id, selectedDate)?.completed));
    return dueHabits;
  }, [dueHabits, habitFilter, selectedDate, getRecord]);

  const stats = useMemo(() => {
    const streaks = activeHabits.map((habit) => calculateStreak(habit.id));
    const maxStreak = streaks.reduce((max, value) => Math.max(max, value), 0);
    let doneCells = 0;
    let totalCells = 0;
    activeHabits.forEach((habit) => {
      weekDays.forEach((date) => {
        if (!isHabitDue(habit, date)) return;
        totalCells += 1;
        if (getRecord(habit.id, date)?.completed) doneCells += 1;
      });
    });
    return {
      maxStreak,
      doneCells,
      totalCells,
      weekRate: totalCells ? Math.round((doneCells / totalCells) * 100) : 0,
    };
  }, [activeHabits, weekDays, isHabitDue, getRecord, calculateStreak]);

  const renderHabitRow = (habit: Habit) => {
    const record = getRecord(habit.id, selectedDate);
    const completed = Boolean(record?.completed);
    const streak = calculateStreak(habit.id);
    const color = habit.color || 'var(--lm-paper-accent)';
    const weekDoneCount = weekDays.filter((date) => isHabitDue(habit, date) && getRecord(habit.id, date)?.completed).length;
    const weekDueCount = weekDays.filter((date) => isHabitDue(habit, date)).length;
    const selectedDateStr = selectedDate.format('YYYY-MM-DD');
    const isMainPending = Boolean(pendingCheckInKeys?.has(`${habit.id}::${selectedDateStr}`));
    const isMainDisabled = isSelectedFuture || isMainPending;
    // 近 7 天打卡点（LOCATIONS 4.0.3 合同）：以选中日（且不越过逻辑今天）收尾的滚动 7 天，读取真实 HabitRecord。
    const recentEndDate = isSelectedFuture ? logicalToday : selectedDate.startOf('day');
    const recentDays = Array.from({ length: 7 }, (_, index) => recentEndDate.subtract(6 - index, 'day'));

    return (
      <article
        className="pc-habit-row"
        key={habit.id}
        data-testid={`habit-scene-card-${habit.id}`}
        data-material="paper"
        style={{ '--habit-accent': color } as React.CSSProperties}
      >
        <span className="pc-habit-row__bar" style={{ background: color }} />
        <div className="pc-habit-row__info">
          <div className="pc-habit-row__title-line">
            <span className="pc-habit-row__title">{habit.title}</span>
            <span className="pc-habit-row__tag">{formatHabitFrequency(habit)}</span>
            <span className="pc-habit-row__tag">{habitTypeLabel[habit.type]}</span>
          </div>
          <div className="pc-habit-row__meta">
            <span>本周 {weekDoneCount} / {weekDueCount}</span>
            <span>连续 <strong>{streak}</strong> 天</span>
          </div>
        </div>
        <div className="pc-habit-days" role="group" aria-label={`${habit.title} 最近七天打卡`}>
          {recentDays.map((date) => {
            const dateStr = date.format('YYYY-MM-DD');
            const dayRecord = getRecord(habit.id, date);
            const dayCompleted = Boolean(dayRecord?.completed);
            const partial = Boolean(dayRecord && !dayRecord.completed && dayRecord.value > 0);
            const isToday = date.isSame(logicalToday, 'day');
            const isFuture = date.isAfter(logicalToday, 'day');
            const dotPending = Boolean(pendingCheckInKeys?.has(`${habit.id}::${dateStr}`));
            const dotDisabled = isFuture || dotPending;
            // 当日数值只进入无障碍名（原型格子下方无小字，原型行 33729-33749）。
            const valueLabel = dayRecord ? formatRecordValue(dayRecord.value) : '—';
            return (
              <div className="pc-habit-daycol" key={dateStr}>
                <span className={`pc-habit-daycol__dow${isToday ? ' is-today' : ''}`}>{weekdayShortLabels[date.day()]}</span>
                <button
                  type="button"
                  className={`pc-habit-dot${dayCompleted ? ' is-done' : ''}${partial ? ' is-partial' : ''}${isToday ? ' is-today' : ''}`}
                  disabled={dotPending}
                  aria-pressed={dayCompleted}
                  aria-disabled={dotDisabled || undefined}
                  aria-label={`${date.format('M月D日')} ${dayCompleted ? '已完成' : partial ? '部分完成' : '未打卡'}${dayRecord ? `，记录 ${valueLabel}${habit.unit}` : ''}${isFuture ? '（未到打卡日期）' : ''}`}
                  onClick={() => {
                    if (dotDisabled) return;
                    void onCheckIn(habit, undefined, date);
                  }}
                >
                  <FigmaIcon name="check" size={14} aria-hidden />
                </button>
              </div>
            );
          })}
        </div>
        <div className="pc-habit-row__actions">
          <button
            type="button"
            className={`pc-habit-check-btn${completed ? ' is-done' : ''}`}
            disabled={isMainDisabled}
            aria-disabled={isMainDisabled || undefined}
            title={isSelectedFuture ? '未到打卡日期' : undefined}
            aria-label={`${completed ? `取消${habit.title}打卡` : `完成${habit.title}打卡`}${isSelectedFuture ? '（未到打卡日期）' : ''}`}
            onClick={() => {
              if (isMainDisabled) return;
              void onCheckIn(habit);
            }}
          >
            <FigmaIcon name="check" size={13} aria-hidden />
            <span>{isMainPending ? '保存中...' : completed ? '已完成' : '今日打卡'}</span>
          </button>
          {habit.type === 'time' ? (
            <button
              type="button"
              className="pc-icon-btn"
              title={`开始${habit.title}专注`}
              aria-label={`开始${habit.title}专注`}
              disabled={focusActive}
              onClick={() => onStartFocus(habit)}
            >
              <FigmaIcon name="play" size={13} aria-hidden />
            </button>
          ) : null}
          <button
            type="button"
            className="pc-icon-btn"
            title="习惯统计"
            aria-label={`${habit.title}统计`}
            onClick={() => onViewStats(habit)}
          >
            <FigmaIcon name="chart-pie" size={13} aria-hidden />
          </button>
          <button
            type="button"
            className="pc-icon-btn"
            title="编辑习惯"
            aria-label={`编辑 ${habit.title}`}
            onClick={() => onEditHabit(habit)}
          >
            <FigmaIcon name="edit" size={13} aria-hidden />
          </button>
          <button
            type="button"
            className="pc-icon-btn pc-icon-btn--danger"
            title="删除习惯"
            aria-label={`删除 ${habit.title}`}
            onClick={() => onDeleteHabit(habit)}
          >
            <FigmaIcon name="trash" size={13} aria-hidden />
          </button>
        </div>
      </article>
    );
  };

  const renderRail = () => {
    if (!railNode || !railVisible) return null;
    const totalHabits = activeHabits.length;
    const doneToday = dueHabits.filter((habit) => getRecord(habit.id, selectedDate)?.completed).length;
    const todoToday = dueHabits.length - doneToday;
    const ranked = activeHabits
      .map((habit) => ({ habit, streak: calculateStreak(habit.id) }))
      .sort((a, b) => b.streak - a.streak);
    return createPortal(
      <>
        <PcRailGroup label="习惯状态" count={`${totalHabits} 项`} ariaLabel="习惯筛选">
          <PcRailItem icon="pc-all" label="全部习惯" count={totalHabits} pressed={habitFilter === 'all'} onSelect={() => setHabitFilter('all')} />
          <PcRailItem icon="clock" label="今日待打卡" count={todoToday} pressed={habitFilter === 'todo'} onSelect={() => setHabitFilter('todo')} />
          <PcRailItem icon="check" label="今日已完成" count={doneToday} pressed={habitFilter === 'done'} onSelect={() => setHabitFilter('done')} />
        </PcRailGroup>
        <PcRailGroup label="连续坚持排行" count="天">
          <div className="pc-rail__feed" data-testid="habit-tracker-rail-ranking">
            {ranked.length === 0 ? (
              <PcRailEmptyLine text="暂无习惯" />
            ) : ranked.map(({ habit, streak }) => (
              <PcFeedRow
                key={habit.id}
                title={habit.title}
                value={`${streak} 天`}
                onSelect={() => onEditHabit(habit)}
                ariaLabel={`编辑 ${habit.title}`}
              />
            ))}
          </div>
        </PcRailGroup>
      </>,
      railNode,
    );
  };

  const dashboard = (
    <div id="habit-tracker-panel-dashboard" className="habit-tracker-scene__dashboard" role="tabpanel" aria-label="今日打卡">
      <div className="pc-subhead">
        <span className="pc-subhead__title"><FigmaIcon name="list-unordered" size={14} aria-hidden />习惯清单</span>
        <span className="pc-subhead__meta">{visibleHabits.length} 项</span>
      </div>
      {activeHabits.length === 0 ? (
        <PaperEmptyState
          icon="cardHabits"
          density="compact"
          className="habit-tracker-scene__empty-state"
          testId="habit-tracker-scene-empty-dashboard"
          title="今天没有安排习惯任务"
          description="添加一个习惯，或在习惯管理里调整频率。"
          action={(
            <DSButton
              icon={<FigmaIcon name="plus" size={14} aria-hidden />}
              onClick={onAddHabit}
              data-testid="habit-scene-create-button"
            >
              新建习惯
            </DSButton>
          )}
        />
      ) : visibleHabits.length === 0 ? (
        <div className="pc-empty">当前筛选下没有习惯条目</div>
      ) : (
        <div
          id="habit-tracker-scene-habit-list"
          className={`pc-habit-list ${listScrollbar.scrollbarClassName}`}
          data-testid="habit-tracker-scene-habit-list"
          onScroll={listScrollbar.handleScroll}
        >
          {visibleHabits.map((habit) => renderHabitRow(habit))}
        </div>
      )}

      {activeHabits.length > 0 ? (
        <>
          <div className="pc-subhead">
            <span className="pc-subhead__title"><FigmaIcon name="calendar" size={14} aria-hidden />打卡日历</span>
            <div className="pc-habit-toolbar__date">
              <button
                type="button"
                className="pc-icon-btn"
                aria-label="上个月"
                onClick={() => onDateChange(selectedDate.subtract(1, 'month'))}
              >
                <FigmaIcon name="chevron-left" size={13} aria-hidden />
              </button>
              <strong className="pc-stage-head__meta">{selectedDate.format('YYYY年M月')}</strong>
              <button
                type="button"
                className="pc-icon-btn"
                aria-label="下个月"
                disabled={!canGoNextMonth}
                aria-disabled={!canGoNextMonth || undefined}
                onClick={() => {
                  if (!canGoNextMonth) return;
                  const nextMonth = selectedDate.add(1, 'month');
                  onDateChange(nextMonth.isAfter(logicalToday, 'day') ? logicalToday : nextMonth);
                }}
              >
                <FigmaIcon name="chevron-right" size={13} aria-hidden />
              </button>
            </div>
          </div>
          <div className="pc-habit-cal-grid">
            {['一', '二', '三', '四', '五', '六', '日'].map((day) => <span className="pc-habit-cal-weekday" key={day}>{day}</span>)}
            {Array.from({ length: firstWeekday }, (_, index) => <span key={`blank-${index}`} />)}
            {calendarDays.map((date) => {
              const active = date.isSame(selectedDate, 'day');
              const isFutureDay = date.isAfter(logicalToday, 'day');
              const dayRecords = activeHabits
                .map((habit) => getRecord(habit.id, date))
                .filter((record): record is HabitRecord => Boolean(record && !record.deletedAt));
              const hasRecord = dayRecords.some((record) => record.completed);
              const partial = !hasRecord && dayRecords.some((record) => !record.completed && record.value > 0);
              return (
                <button
                  type="button"
                  className={`pc-habit-cal-day${active ? ' is-active' : ''}${hasRecord ? ' has-record' : ''}${partial ? ' is-partial' : ''}`}
                  key={date.format('YYYY-MM-DD')}
                  disabled={isFutureDay}
                  aria-disabled={isFutureDay || undefined}
                  aria-label={`${date.format('M月D日')}${isFutureDay ? '（未到打卡日期）' : ''}`}
                  onClick={() => {
                    if (isFutureDay) return;
                    onDateChange(date);
                  }}
                >
                  {date.date()}
                </button>
              );
            })}
          </div>
          <div className="pc-habit-cal-legend"><span>● 完成</span><span>● 部分完成</span><span>○ 未完成</span><span>— 未打卡</span></div>

          <div className="pc-subhead">
            <span className="pc-subhead__title"><FigmaIcon name="chart-pie" size={14} aria-hidden />本周概览</span>
          </div>
          <div className="pc-kpi-strip" style={{ '--kpi-cols': '3' } as React.CSSProperties} aria-label="本周概览">
            <div className="pc-kpi-cell"><span>本周完成</span><strong>{stats.doneCells} / {stats.totalCells}</strong></div>
            <div className="pc-kpi-cell"><span>本周打卡率</span><strong>{stats.weekRate}<em>%</em></strong></div>
            <div className="pc-kpi-cell"><span>总打卡次数</span><strong>{completedRecordKeys.size}<em>次</em></strong></div>
          </div>
        </>
      ) : null}
    </div>
  );

  const manage = (
    <div
      id="habit-tracker-panel-manage"
      className={`habit-tracker-scene__manage ${manageScrollbar.scrollbarClassName}`}
      data-testid="habit-tracker-scene-manage"
      role="tabpanel"
      aria-label="习惯管理"
      onScroll={manageScrollbar.handleScroll}
    >
      <div className="pc-subhead">
        <span className="pc-subhead__title"><FigmaIcon name="list-unordered" size={14} aria-hidden />习惯管理</span>
        <span className="pc-subhead__meta">{activeHabits.length} 项</span>
      </div>
      {activeHabits.length ? (
        <div className="pc-manage-list">
          {activeHabits.map((habit) => (
            <div className="pc-manage-row" key={habit.id}>
              <div className="pc-manage-row__info">
                <strong>{habit.title}</strong>
                <span>{habitTypeLabel[habit.type]} · {formatHabitFrequency(habit)} · 目标 {habit.goal} {habit.unit}</span>
              </div>
              <div className="pc-manage-row__actions">
                <button
                  type="button"
                  className="pc-icon-btn"
                  title="统计"
                  aria-label={`${habit.title}统计`}
                  onClick={() => onViewStats(habit)}
                >
                  <FigmaIcon name="chart-pie" size={13} aria-hidden />
                </button>
                <button
                  type="button"
                  className="pc-icon-btn"
                  title="编辑"
                  aria-label={`编辑 ${habit.title}`}
                  onClick={() => onEditHabit(habit)}
                >
                  <FigmaIcon name="edit" size={13} aria-hidden />
                </button>
                <button
                  type="button"
                  className="pc-icon-btn pc-icon-btn--danger"
                  title="删除"
                  aria-label={`删除 ${habit.title}`}
                  onClick={() => onDeleteHabit(habit)}
                >
                  <FigmaIcon name="trash" size={13} aria-hidden />
                </button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <PaperEmptyState
          icon="cardHabits"
          density="compact"
          className="habit-tracker-scene__empty-state habit-tracker-scene__empty-state--manage"
          testId="habit-tracker-scene-empty-manage"
          title="还没有习惯"
          description="创建第一个习惯后，这里会保留目标、频率和统计入口。"
          action={(
            <DSButton
              icon={<FigmaIcon name="plus" size={14} aria-hidden />}
              onClick={onAddHabit}
              data-testid="habit-scene-create-button"
            >
              新建习惯
            </DSButton>
          )}
        />
      )}
    </div>
  );

  return (
    <div className="habit-tracker-scene" data-testid="habit-tracker-figma-scene" data-material="paper">
      {/* 决策 P-4：二级页签与日期工具行与原型 stage-head 同行收纳（原型 stage-head 右侧为 meta，
          日期信息由日期选择器自身携带），不新增独立行。 */}
      <div className="pc-stage-head">
        <div className="pc-stage-head__title">
          <img className="board-glyph" src={taskGlyph} alt="" draggable={false} />
          <h2>习惯打卡</h2>
        </div>
        <div className="pc-habit-toolbar" data-testid="habit-tracker-toolbar">
          <div className="habit-tracker-scene__tabs-wrap">
            <DSSegmented
              options={tabOptions}
              value={activeTab}
              onChange={(tab) => onTabChange(tab)}
              size="sm"
              aria-label="习惯页面视图"
              className="habit-tracker-scene__tabs"
              data-testid="habit-tracker-view-tabs"
            />
          </div>
          <div className="pc-habit-toolbar__date">
            <DSButton
              size="sm"
              mode="outlined"
              icon={<FigmaIcon name="calendar" size={13} aria-hidden />}
              onClick={() => onDateChange(resolveLogicalDate(undefined, dayStartHour))}
            >
              今天
            </DSButton>
            <DatePicker
              aria-label="选择日期"
              allowClear={false}
              className="habit-tracker-scene__date-picker"
              format="YYYY年M月D日"
              value={selectedDate}
              disabledDate={(current) => current.isAfter(logicalToday, 'day')}
              onChange={(date) => {
                if (!date || date.isAfter(logicalToday, 'day')) return;
                onDateChange(date);
              }}
            />
          </div>
        </div>
      </div>

      <div className="pc-kpi-strip" style={{ '--kpi-cols': '3' } as React.CSSProperties} aria-label="习惯打卡核心指标">
        <div className="pc-kpi-cell is-accent">
          <span>今日打卡</span>
          <strong data-testid="habit-tracker-today-count">{completedCount}<em>/ {dueHabits.length}</em></strong>
          <small>{dueHabits.length > 0 && completedCount === dueHabits.length ? '今日全部达成' : `还差 ${Math.max(0, dueHabits.length - completedCount)} 项`}</small>
        </div>
        <div className="pc-kpi-cell">
          <span>当前最长连续</span>
          <strong>{stats.maxStreak}<em>天</em></strong>
          <small>{stats.maxStreak > 0 ? '保持节奏中' : '从今天开始'}</small>
        </div>
        <div className="pc-kpi-cell">
          <span>本周完成率</span>
          <strong>{stats.weekRate}<em>%</em></strong>
          <small>已完成 {stats.doneCells} / {stats.totalCells} 格</small>
        </div>
      </div>

      {activeTab === 'dashboard' ? dashboard : manage}
      {renderRail()}
    </div>
  );
};

export default HabitTrackerScene;

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, DatePicker } from 'antd';
import { createPortal } from 'react-dom';
import dayjs, { type Dayjs } from 'dayjs';
import { FigmaIcon } from '../../components/design-system';
import type { Habit, HabitRecord } from '../../types';
import { PaperTabs } from '../../components/paper';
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
  const tabsRootRef = useRef<HTMLDivElement>(null);
  const showPcToast = useProjectCompanionToast();
  const listScrollbar = useTransientScrollbar();
  const manageScrollbar = useTransientScrollbar();
  const [habitFilter, setHabitFilter] = useState<'all' | 'todo' | 'done'>('all');
  const realToday = dayjs();

  // 本周（周一至周日，以选中日所在周为准）。
  const weekStart = useMemo(() => selectedDate.subtract((selectedDate.day() + 6) % 7, 'day'), [selectedDate]);
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, index) => weekStart.add(index, 'day')), [weekStart]);

  const tabOptions = [
    { value: 'dashboard', label: <><FigmaIcon name="checkmark" size={14} aria-hidden /> 今日打卡</>, panelId: 'habit-tracker-panel-dashboard' },
    { value: 'manage', label: <><FigmaIcon name="chevron-right" size={14} aria-hidden /> 习惯管理</>, panelId: 'habit-tracker-panel-manage' },
  ];

  // PaperTabs 是共享组件，不改源码；本页仅补回标签与面板的关联。
  useEffect(() => {
    const tabs = tabsRootRef.current?.querySelectorAll('[role="tab"]');
    tabs?.forEach((tab, index) => {
      const panelId = tabOptions[index]?.panelId;
      if (panelId) tab.setAttribute('aria-controls', panelId);
    });
  });

  const dueHabits = useMemo(
    () => habits.filter((habit) => isHabitDue(habit, selectedDate)),
    [habits, isHabitDue, selectedDate],
  );
  const completedCount = dueHabits.filter((habit) => getRecord(habit.id, selectedDate)?.completed).length;
  const completedRecords = records.filter((record) => record.completed && !record.deletedAt);
  const monthStart = selectedDate.startOf('month');
  const calendarDays = Array.from({ length: monthStart.daysInMonth() }, (_, index) => monthStart.add(index, 'day'));
  const firstWeekday = monthStart.day() === 0 ? 6 : monthStart.day() - 1;

  const visibleHabits = useMemo(() => {
    if (habitFilter === 'todo') return dueHabits.filter((habit) => !getRecord(habit.id, selectedDate)?.completed);
    if (habitFilter === 'done') return dueHabits.filter((habit) => Boolean(getRecord(habit.id, selectedDate)?.completed));
    return dueHabits;
  }, [dueHabits, habitFilter, selectedDate, getRecord]);

  const stats = useMemo(() => {
    const streaks = habits.map((habit) => calculateStreak(habit.id));
    const maxStreak = streaks.reduce((max, value) => Math.max(max, value), 0);
    let doneCells = 0;
    let totalCells = 0;
    habits.forEach((habit) => {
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
  }, [habits, weekDays, isHabitDue, getRecord, calculateStreak]);

  const renderHabitRow = (habit: Habit) => {
    const record = getRecord(habit.id, selectedDate);
    const completed = Boolean(record?.completed);
    const streak = calculateStreak(habit.id);
    const color = habit.color || 'var(--lm-paper-accent)';
    const weekDoneCount = weekDays.filter((date) => isHabitDue(habit, date) && getRecord(habit.id, date)?.completed).length;
    const weekDueCount = weekDays.filter((date) => isHabitDue(habit, date)).length;
    // 近 7 天打卡点（LOCATIONS 4.0.3 合同）：以选中日收尾的滚动 7 天，读取真实 HabitRecord。
    const recentDays = Array.from({ length: 7 }, (_, index) => selectedDate.subtract(6 - index, 'day'));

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
            const dayRecord = getRecord(habit.id, date);
            const dayCompleted = Boolean(dayRecord?.completed);
            const partial = Boolean(dayRecord && !dayRecord.completed && dayRecord.value > 0);
            const isToday = date.isSame(realToday, 'day');
            const isFuture = date.isAfter(realToday, 'day');
            // 当日数值只进入无障碍名（原型格子下方无小字，原型行 33729-33749）。
            const valueLabel = dayRecord ? formatRecordValue(dayRecord.value) : '—';
            return (
              <div className="pc-habit-daycol" key={date.format('YYYY-MM-DD')}>
                <span className={`pc-habit-daycol__dow${isToday ? ' is-today' : ''}`}>{weekdayShortLabels[date.day()]}</span>
                <button
                  type="button"
                  className={`pc-habit-dot${dayCompleted ? ' is-done' : ''}${partial ? ' is-partial' : ''}${isToday ? ' is-today' : ''}`}
                  aria-pressed={dayCompleted}
                  aria-disabled={isFuture || undefined}
                  aria-label={`${date.format('M月D日')} ${dayCompleted ? '已完成' : partial ? '部分完成' : '未打卡'}${dayRecord ? `，记录 ${valueLabel}${habit.unit}` : ''}${isFuture ? '（未到打卡日期）' : ''}`}
                  onClick={() => {
                    if (isFuture) return;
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
            aria-label={completed ? `取消${habit.title}打卡` : `完成${habit.title}打卡`}
            onClick={() => void onCheckIn(habit)}
          >
            <FigmaIcon name="check" size={13} aria-hidden />
            <span>{completed ? '已完成' : '今日打卡'}</span>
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
    const totalHabits = habits.length;
    const doneToday = dueHabits.filter((habit) => getRecord(habit.id, selectedDate)?.completed).length;
    const todoToday = dueHabits.length - doneToday;
    const ranked = habits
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
      {habits.length === 0 ? (
        <PaperEmptyState
          icon="cardHabits"
          density="compact"
          className="habit-tracker-scene__empty-state"
          testId="habit-tracker-scene-empty-dashboard"
          title="今天没有安排习惯任务"
          description="添加一个习惯，或在习惯管理里调整频率。"
          action={(
            <button type="button" className="paper-btn paper-btn--primary" onClick={onAddHabit}>
              <FigmaIcon name="plus" size={14} aria-hidden />
              新建习惯
            </button>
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

      {habits.length > 0 ? (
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
                onClick={() => onDateChange(selectedDate.add(1, 'month'))}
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
              const dayRecord = habits.map((habit) => getRecord(habit.id, date)).find(Boolean);
              const hasRecord = Boolean(dayRecord?.completed);
              const partial = Boolean(dayRecord && !dayRecord.completed && dayRecord.value > 0);
              return (
                <button
                  type="button"
                  className={`pc-habit-cal-day${active ? ' is-active' : ''}${hasRecord ? ' has-record' : ''}${partial ? ' is-partial' : ''}`}
                  key={date.format('YYYY-MM-DD')}
                  onClick={() => onDateChange(date)}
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
            <div className="pc-kpi-cell"><span>完成习惯</span><strong>{completedCount} / {dueHabits.length}</strong></div>
            <div className="pc-kpi-cell"><span>打卡率</span><strong>{dueHabits.length ? Math.round((completedCount / dueHabits.length) * 100) : 0}<em>%</em></strong></div>
            <div className="pc-kpi-cell"><span>总打卡次数</span><strong>{completedRecords.length}<em>次</em></strong></div>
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
        <span className="pc-subhead__meta">{habits.length} 项</span>
      </div>
      {habits.length ? (
        <div className="pc-manage-list">
          {habits.map((habit) => (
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
            <button type="button" className="paper-btn paper-btn--primary" onClick={onAddHabit}>
              <FigmaIcon name="plus" size={14} aria-hidden />
              新建习惯
            </button>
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
          <div ref={tabsRootRef} className="habit-tracker-scene__tabs-wrap">
            <PaperTabs
              items={tabOptions.map(({ value, label }) => ({ value, label }))}
              activeKey={activeTab}
              onChange={(tab) => onTabChange(tab as HabitSceneTab)}
              ariaLabel="习惯页面视图"
              className="habit-tracker-scene__tabs"
              testId="habit-tracker-view-tabs"
            />
          </div>
          <div className="pc-habit-toolbar__date">
            <Button size="small" icon={<FigmaIcon name="calendar" size={13} aria-hidden />} onClick={() => onDateChange(realToday)}>今天</Button>
            <DatePicker
              aria-label="选择日期"
              allowClear={false}
              className="habit-tracker-scene__date-picker"
              format="YYYY年M月D日"
              value={selectedDate}
              onChange={(date) => {
                if (date) onDateChange(date);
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

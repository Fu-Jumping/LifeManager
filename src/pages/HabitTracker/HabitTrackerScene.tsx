import React, { useEffect, useMemo, useRef, useState } from 'react';
import { App, DatePicker, InputNumber, Popconfirm } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { createPortal } from 'react-dom';
import dayjs, { type Dayjs } from 'dayjs';
import 'dayjs/locale/zh-cn';
import { DSButton, DSSegmented, FigmaIcon, type DSSegmentedOption } from '../../components/design-system';
import { PaperPopover, paperFloatingPanelClassNames } from '../../components/paper';
import type { Habit, HabitRecord } from '../../types';
import { resolveLogicalDate } from '../../utils/logicalDate';
import { MAX_SAFE_PROGRESS_VALUE } from '../../utils/progressTime';
import { isActiveHabit } from '../../utils/syncFilters';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import PaperEmptyState from '../ProjectCompanion/components/PaperEmptyState';
import { useTransientScrollbar } from '../../hooks/useTransientScrollbar';
import {
  PcFeedRow,
  PcRailEmptyLine,
  PcRailGroup,
  PcRailItem,
} from '../ProjectCompanion/components/ProjectCompanionLeftRail';
import taskGlyph from '../../assets/decarding/task.png';

export type HabitSceneTab = 'dashboard' | 'manage';

interface HabitTrackerSceneProps {
  habits: Habit[];
  records: HabitRecord[];
  selectedDate: Dayjs;
  logicalTodayStr?: string;
  dayStartHour?: number;
  startOfWeek?: 0 | 1;
  active?: boolean;
  pendingCheckInKeys?: ReadonlySet<string>;
  deletingHabitIds?: ReadonlySet<string>;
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
  isHabitDueForStats?: (habit: Habit, date: Dayjs) => boolean;
  focusActive: boolean;
  railNode?: HTMLElement | null;
  railVisible?: boolean;
}

const weekdayShortLabels = ['日', '一', '二', '三', '四', '五', '六'];

const habitTypeLabel: Record<Habit['type'], string> = {
  boolean: '打卡',
  count: '计数',
  time: '计时',
};

const formatHabitFrequency = (habit: Habit) => {
  if (habit.frequency?.type === 'weekly') {
    const uniqueDays = Array.isArray(habit.frequency.days)
      ? new Set(
          habit.frequency.days
            .map((day) => (day === 7 ? 0 : Number(day)))
            .filter((day) => Number.isInteger(day) && day >= 0 && day <= 6),
        ).size
      : 0;
    return `每周 ${uniqueDays || 1} 天`;
  }
  if (habit.frequency?.type === 'monthly') {
    const uniqueDays = Array.isArray(habit.frequency.days)
      ? new Set(
          habit.frequency.days
            .map((day) => Number(day))
            .filter((day) => Number.isInteger(day) && day >= 1 && day <= 31),
        ).size
      : 0;
    return `每月 ${uniqueDays || 1} 天`;
  }
  if (habit.frequency?.type === 'custom') return `每 ${habit.frequency.interval || 1} 天`;
  return '每日';
};

const formatRecordValue = (value: number) =>
  Number.isInteger(value) ? String(value) : String(Number(value.toFixed(6)));

const HabitTrackerScene: React.FC<HabitTrackerSceneProps> = ({
  habits,
  records,
  selectedDate,
  logicalTodayStr,
  dayStartHour = 0,
  startOfWeek = 1,
  active = true,
  pendingCheckInKeys,
  deletingHabitIds,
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
  isHabitDueForStats,
  focusActive,
  railNode = null,
  railVisible = false,
}) => {
  const { message } = App.useApp();
  const listScrollbar = useTransientScrollbar();
  const manageScrollbar = useTransientScrollbar();
  const [habitFilter, setHabitFilter] = useState<'all' | 'todo' | 'done'>('all');
  const [valuePopoverHabitId, setValuePopoverHabitId] = useState<string | null>(null);
  const valuePopoverHabitIdRef = useRef<string | null>(null);
  const [valuePopoverInput, setValuePopoverInput] = useState<number | null>(null);
  const valuePopoverRawTextRef = useRef<string | null>(null);

  const setActiveValuePopoverHabitId = (nextId: string | null) => {
    valuePopoverHabitIdRef.current = nextId;
    setValuePopoverHabitId(nextId);
  };

  const selectedDateKey = selectedDate.format('YYYY-MM-DD');

  useEffect(() => {
    if (!active) {
      valuePopoverRawTextRef.current = null;
      setActiveValuePopoverHabitId(null);
      setValuePopoverInput(null);
    }
  }, [active]);

  useEffect(() => {
    valuePopoverRawTextRef.current = null;
    setActiveValuePopoverHabitId(null);
    setValuePopoverInput(null);
  }, [activeTab, selectedDateKey]);

  const logicalToday = useMemo(
    () => (logicalTodayStr ? dayjs(logicalTodayStr) : resolveLogicalDate(undefined, dayStartHour)),
    [logicalTodayStr, dayStartHour],
  );
  const isSelectedToday = selectedDate.isSame(logicalToday, 'day');
  const dayLabel = isSelectedToday ? '今日' : '当日';
  const isSelectedFuture = selectedDate.startOf('day').isAfter(logicalToday, 'day');

  const warnInvalidValue = (text: string) => {
    if (typeof message?.warning === 'function') {
      message.warning(text);
    }
  };

  const handleSubmitValuePopover = (habit: Habit) => {
    const selectedDateStr = selectedDate.format('YYYY-MM-DD');
    const isMainPending = Boolean(pendingCheckInKeys?.has(`${habit.id}::${selectedDateStr}`));
    const isDeleting = Boolean(deletingHabitIds?.has(habit.id));
    if (isSelectedFuture || isMainPending || isDeleting) {
      return;
    }

    const rawText = valuePopoverRawTextRef.current?.trim() ?? null;
    let submittedValue: number;

    if (rawText !== null) {
      if (rawText.length === 0) {
        warnInvalidValue('请输入有效的打卡数值');
        return;
      }
      const parsedRaw = Number(rawText);
      if (Number.isNaN(parsedRaw)) {
        warnInvalidValue('请输入有效的打卡数值');
        return;
      }
      if (!Number.isFinite(parsedRaw) || parsedRaw < 0 || parsedRaw > MAX_SAFE_PROGRESS_VALUE) {
        warnInvalidValue('输入数值超出允许范围');
        return;
      }
      submittedValue = parsedRaw;
    } else if (
      typeof valuePopoverInput === 'number'
      && Number.isFinite(valuePopoverInput)
      && valuePopoverInput >= 0
      && valuePopoverInput <= MAX_SAFE_PROGRESS_VALUE
    ) {
      submittedValue = valuePopoverInput;
    } else {
      warnInvalidValue('请输入有效的打卡数值');
      return;
    }

    valuePopoverRawTextRef.current = null;
    setActiveValuePopoverHabitId(null);
    void onCheckIn(habit, submittedValue);
  };

  // 本周（遵循 startOfWeek，以选中日所在周为准）。
  const weekStart = useMemo(() => {
    const day = selectedDate.startOf('day');
    const offset = (day.day() - startOfWeek + 7) % 7;
    return day.subtract(offset, 'day');
  }, [selectedDate, startOfWeek]);
  const weekDays = useMemo(() => Array.from({ length: 7 }, (_, index) => weekStart.add(index, 'day')), [weekStart]);
  const calendarWeekHeaders = startOfWeek === 0
    ? ['日', '一', '二', '三', '四', '五', '六']
    : ['一', '二', '三', '四', '五', '六', '日'];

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
  const firstWeekday = (monthStart.day() - startOfWeek + 7) % 7;
  const canGoNextMonth = monthStart.isBefore(logicalToday.startOf('month'), 'month');

  const visibleHabits = useMemo(() => {
    if (habitFilter === 'todo') return dueHabits.filter((habit) => !getRecord(habit.id, selectedDate)?.completed);
    if (habitFilter === 'done') return dueHabits.filter((habit) => Boolean(getRecord(habit.id, selectedDate)?.completed));
    return dueHabits;
  }, [dueHabits, habitFilter, selectedDate, getRecord]);

  const dueForStats = isHabitDueForStats ?? isHabitDue;

  const stats = useMemo(() => {
    const streaks = activeHabits.map((habit) => calculateStreak(habit.id));
    const maxStreak = streaks.reduce((max, value) => Math.max(max, value), 0);
    let doneCells = 0;
    let totalCells = 0;
    activeHabits.forEach((habit) => {
      weekDays.forEach((date) => {
        if (!dueForStats(habit, date)) return;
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
  }, [activeHabits, weekDays, dueForStats, getRecord, calculateStreak]);

  const renderHabitRow = (habit: Habit) => {
    const record = getRecord(habit.id, selectedDate);
    const completed = Boolean(record?.completed);
    const streak = calculateStreak(habit.id);
    const color = habit.color || 'var(--lm-paper-accent)';
    const weekDoneCount = weekDays.filter((date) => dueForStats(habit, date) && getRecord(habit.id, date)?.completed).length;
    const weekDueCount = weekDays.filter((date) => dueForStats(habit, date)).length;
    const selectedDateStr = selectedDate.format('YYYY-MM-DD');
    const isMainPending = Boolean(pendingCheckInKeys?.has(`${habit.id}::${selectedDateStr}`));
    const isDeleting = Boolean(deletingHabitIds?.has(habit.id));
    const isMainDisabled = isSelectedFuture || isMainPending || isDeleting;
    const isNumericHabit = habit.type === 'count' || habit.type === 'time';
    const currentValue = record?.value ?? 0;
    const isAtMaxProgress = currentValue >= MAX_SAFE_PROGRESS_VALUE;
    const isQuickAddDisabled = isMainDisabled || isAtMaxProgress;
    const isValuePopoverOpen = valuePopoverHabitId === habit.id;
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
            {isNumericHabit ? (
              <span>{dayLabel} <strong>{formatRecordValue(currentValue)}</strong> / {formatRecordValue(habit.goal)} {habit.unit}</span>
            ) : null}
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
            const isDue = isHabitDue(habit, date);
            const isRestDay = !isDue;
            const dotPending = Boolean(pendingCheckInKeys?.has(`${habit.id}::${dateStr}`));
            const dotDisabled = isFuture || dotPending || isRestDay || isDeleting;
            // 当日数值只进入无障碍名与 tooltip（原型格子下方无小字，原型行 33729-33749）。
            const valueLabel = dayRecord ? formatRecordValue(dayRecord.value) : '—';
            const dotTooltip = isRestDay
              ? (dayRecord
                ? `${date.format('M月D日')} 休息日（历史记录：${dayCompleted ? '已完成' : partial ? '部分完成' : '未完成'} · ${valueLabel}${habit.unit}，不可打卡）`
                : `${date.format('M月D日')} 休息日（非排期日，不可打卡）`)
              : `${date.format('M月D日')} ${dayCompleted ? '已完成' : partial ? '部分完成' : '未打卡'}${dayRecord ? `（${valueLabel}${habit.unit}）` : ''}${isFuture ? ' · 未到打卡日期' : ''}`;
            const dotAriaLabel = isRestDay
              ? (dayRecord
                ? `${date.format('M月D日')} 休息日（历史记录 ${valueLabel}${habit.unit}，不可打卡）`
                : `${date.format('M月D日')} 休息日（非排期日）`)
              : `${date.format('M月D日')} ${dayCompleted ? '已完成' : partial ? '部分完成' : '未打卡'}${dayRecord ? `，记录 ${valueLabel}${habit.unit}` : ''}${isFuture ? '（未到打卡日期）' : ''}`;
            return (
              <div className="pc-habit-daycol" key={dateStr}>
                <span className={`pc-habit-daycol__dow${isToday ? ' is-today' : ''}`}>{weekdayShortLabels[date.day()]}</span>
                <button
                  type="button"
                  className={`pc-habit-dot${dayCompleted ? ' is-done' : ''}${partial ? ' is-partial' : ''}${isToday ? ' is-today' : ''}${isRestDay ? ' is-rest' : ''}`}
                  style={isRestDay ? { opacity: 0.4, cursor: 'not-allowed' } : undefined}
                  disabled={dotDisabled}
                  aria-pressed={dayCompleted}
                  aria-disabled={dotDisabled || undefined}
                  title={dotTooltip}
                  aria-label={dotAriaLabel}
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
            aria-pressed={completed}
            aria-disabled={isMainDisabled || undefined}
            title={isSelectedFuture ? '未到打卡日期' : undefined}
            aria-label={`${completed ? `取消${habit.title}打卡` : `完成${habit.title}打卡`}${isSelectedFuture ? '（未到打卡日期）' : ''}`}
            onClick={() => {
              if (isMainDisabled) return;
              void onCheckIn(habit);
            }}
          >
            <FigmaIcon name="check" size={13} aria-hidden />
            <span>{isMainPending ? '保存中...' : completed ? '已完成' : `${dayLabel}打卡`}</span>
          </button>
          {isNumericHabit ? (
            <>
              <button
                type="button"
                className="pc-habit-quick-btn"
                disabled={isQuickAddDisabled}
                aria-disabled={isQuickAddDisabled || undefined}
                title={isSelectedFuture ? '未到打卡日期' : isAtMaxProgress ? '已达最大数值上限' : `+1 ${habit.unit}`}
                aria-label={`增加${habit.title}进度`}
                onClick={() => {
                  if (isQuickAddDisabled) return;
                  const nextValue = Math.min(
                    MAX_SAFE_PROGRESS_VALUE,
                    Math.round((currentValue + 1) * 1_000_000) / 1_000_000,
                  );
                  void onCheckIn(habit, nextValue);
                }}
              >
                +1
              </button>
              <PaperPopover
                title={`记录${habit.title}`}
                trigger="click"
                open={active && isValuePopoverOpen && !isSelectedFuture && !isDeleting}
                onOpenChange={(nextOpen) => {
                  if (nextOpen && !isMainDisabled) {
                    valuePopoverRawTextRef.current = null;
                    setActiveValuePopoverHabitId(habit.id);
                    setValuePopoverInput(currentValue);
                  } else if (!nextOpen && !isMainPending && valuePopoverHabitIdRef.current === habit.id) {
                    valuePopoverRawTextRef.current = null;
                    setActiveValuePopoverHabitId(null);
                  }
                }}
                content={(
                  <div className="progress-task-inline-editor-paper progress-task-inline-editor-paper--count">
                    <div className="progress-task-inline-editor-paper__row">
                      <InputNumber
                        min={0}
                        max={MAX_SAFE_PROGRESS_VALUE}
                        changeOnBlur={false}
                        step={habit.type === 'time' ? 5 : 1}
                        disabled={isMainDisabled}
                        aria-label={`${habit.title}数值`}
                        value={valuePopoverInput}
                        onInput={(text) => {
                          valuePopoverRawTextRef.current = text;
                        }}
                        onChange={(val) => setValuePopoverInput(typeof val === 'number' && Number.isFinite(val) ? val : null)}
                        onStep={() => {
                          valuePopoverRawTextRef.current = null;
                        }}
                        onPressEnter={(event) => {
                          if (isImeComposingEvent(event) || isMainDisabled) return;
                          handleSubmitValuePopover(habit);
                        }}
                      />
                      <DSButton
                        intent="themed"
                        mode="primary"
                        size="sm"
                        loading={isMainPending}
                        disabled={isMainDisabled}
                        className="progress-task-inline-editor-paper__actions"
                        onClick={() => handleSubmitValuePopover(habit)}
                      >
                        确定
                      </DSButton>
                    </div>
                  </div>
                )}
              >
                <button
                  type="button"
                  className="pc-icon-btn"
                  disabled={isMainDisabled}
                  title={isSelectedFuture ? '未到打卡日期' : '输入打卡数值'}
                  aria-label={`修改${habit.title}进度`}
                >
                  <FigmaIcon name="tweaks" size={13} aria-hidden />
                </button>
              </PaperPopover>
            </>
          ) : null}
          {habit.type === 'time' ? (
            <button
              type="button"
              className="pc-icon-btn"
              title={`开始${habit.title}专注`}
              aria-label={`开始${habit.title}专注`}
              disabled={focusActive || isDeleting}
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
            disabled={isDeleting}
            onClick={() => onViewStats(habit)}
          >
            <FigmaIcon name="chart-pie" size={13} aria-hidden />
          </button>
          <button
            type="button"
            className="pc-icon-btn"
            title="编辑习惯"
            aria-label={`编辑 ${habit.title}`}
            disabled={isDeleting}
            onClick={() => onEditHabit(habit)}
          >
            <FigmaIcon name="edit" size={13} aria-hidden />
          </button>
          <Popconfirm
            title="删除习惯"
            description="删除后将停止该习惯提醒，历史记录保留。"
            okText="删除"
            cancelText="取消"
            okButtonProps={{ danger: true, loading: isDeleting, disabled: isDeleting }}
            classNames={{ root: paperFloatingPanelClassNames.popconfirm }}
            onConfirm={() => onDeleteHabit(habit)}
          >
            <button
              type="button"
              className="pc-icon-btn pc-icon-btn--danger"
              title="删除习惯"
              aria-label={`删除 ${habit.title}`}
              disabled={isDeleting}
            >
              <FigmaIcon name="trash" size={13} aria-hidden />
            </button>
          </Popconfirm>
        </div>
      </article>
    );
  };

  const renderRail = () => {
    if (!railNode || !railVisible) return null;
    const dueCount = dueHabits.length;
    const doneToday = dueHabits.filter((habit) => getRecord(habit.id, selectedDate)?.completed).length;
    const todoToday = dueCount - doneToday;
    const ranked = activeHabits
      .map((habit) => ({ habit, streak: calculateStreak(habit.id) }))
      .sort((a, b) => b.streak - a.streak);
    const selectRailFilter = (nextFilter: 'all' | 'todo' | 'done') => {
      setHabitFilter(nextFilter);
      if (activeTab !== 'dashboard') {
        onTabChange('dashboard');
      }
    };
    return createPortal(
      <>
        <PcRailGroup label="习惯状态" count={`${dueCount} 项`} ariaLabel="习惯筛选">
          <PcRailItem icon="pc-all" label="全部习惯" count={dueCount} pressed={habitFilter === 'all'} onSelect={() => selectRailFilter('all')} />
          <PcRailItem icon="clock" label={`${dayLabel}待打卡`} count={todoToday} pressed={habitFilter === 'todo'} onSelect={() => selectRailFilter('todo')} />
          <PcRailItem icon="check" label={`${dayLabel}已完成`} count={doneToday} pressed={habitFilter === 'done'} onSelect={() => selectRailFilter('done')} />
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
                onSelect={() => {
                  if (!deletingHabitIds?.has(habit.id)) onEditHabit(habit);
                }}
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
              icon="plus"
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
            {calendarWeekHeaders.map((day) => <span className="pc-habit-cal-weekday" key={day}>{day}</span>)}
            {Array.from({ length: firstWeekday }, (_, index) => <span key={`blank-${index}`} />)}
            {calendarDays.map((date) => {
              const active = date.isSame(selectedDate, 'day');
              const isToday = date.isSame(logicalToday, 'day');
              const isFutureDay = date.isAfter(logicalToday, 'day');
              const dueHabitsOnDate = activeHabits.filter((habit) => dueForStats(habit, date));
              const dueRecords = dueHabitsOnDate
                .map((habit) => getRecord(habit.id, date))
                .filter((record): record is HabitRecord => Boolean(record && !record.deletedAt));
              const completedDueCount = dueRecords.filter((record) => record.completed).length;
              const hasPartialDueProgress = dueRecords.some((record) => record.completed || record.value > 0);
              const hasRecord = dueHabitsOnDate.length > 0 && completedDueCount === dueHabitsOnDate.length;
              const partial = !hasRecord && hasPartialDueProgress;
              return (
                <button
                  type="button"
                  className={`pc-habit-cal-day${active ? ' is-active' : ''}${isToday ? ' is-today' : ''}${hasRecord ? ' has-record' : ''}${partial ? ' is-partial' : ''}`}
                  key={date.format('YYYY-MM-DD')}
                  disabled={isFutureDay}
                  aria-disabled={isFutureDay || undefined}
                  title={`${date.format('M月D日')}${isToday ? '（今天）' : ''}${hasRecord ? ' · 已完成' : partial ? ' · 部分完成' : ''}`}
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
          <div className="pc-habit-cal-legend">
            <span className="pc-habit-cal-legend__item"><span className="pc-habit-cal-legend__dot pc-habit-cal-legend__dot--done" aria-hidden="true" />完成</span>
            <span className="pc-habit-cal-legend__item"><span className="pc-habit-cal-legend__dot pc-habit-cal-legend__dot--partial" aria-hidden="true" />部分完成</span>
            <span className="pc-habit-cal-legend__item"><span className="pc-habit-cal-legend__dot pc-habit-cal-legend__dot--today" aria-hidden="true" />今天</span>
            <span className="pc-habit-cal-legend__item"><span className="pc-habit-cal-legend__dot pc-habit-cal-legend__dot--empty" aria-hidden="true" />未打卡</span>
          </div>

          <div className="pc-subhead">
            <span className="pc-subhead__title"><FigmaIcon name="chart-pie" size={14} aria-hidden />本周概览</span>
          </div>
          <div className="pc-kpi-strip" style={{ '--kpi-cols': '3' } as React.CSSProperties} aria-label="本周概览">
            <div className="pc-kpi-cell"><span>本周完成</span><strong>{stats.doneCells} / {stats.totalCells}</strong></div>
            <div className="pc-kpi-cell"><span>本周完成率</span><strong>{stats.weekRate}<em>%</em></strong></div>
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
          {activeHabits.map((habit) => {
            const isDeleting = Boolean(deletingHabitIds?.has(habit.id));
            return (
            <div className="pc-manage-row" key={habit.id}>
              <div className="pc-manage-row__info">
                <strong>{habit.title}</strong>
                <span>{habitTypeLabel[habit.type]} · {formatHabitFrequency(habit)} · 目标 {formatRecordValue(habit.goal)} {habit.unit}</span>
              </div>
              <div className="pc-manage-row__actions">
                <button
                  type="button"
                  className="pc-icon-btn"
                  title="统计"
                  aria-label={`${habit.title}统计`}
                  disabled={isDeleting}
                  onClick={() => onViewStats(habit)}
                >
                  <FigmaIcon name="chart-pie" size={13} aria-hidden />
                </button>
                <button
                  type="button"
                  className="pc-icon-btn"
                  title="编辑"
                  aria-label={`编辑 ${habit.title}`}
                  disabled={isDeleting}
                  onClick={() => onEditHabit(habit)}
                >
                  <FigmaIcon name="edit" size={13} aria-hidden />
                </button>
                <Popconfirm
                  title="删除习惯"
                  description="删除后将停止该习惯提醒，历史记录保留。"
                  okText="删除"
                  cancelText="取消"
                  okButtonProps={{ danger: true, loading: isDeleting, disabled: isDeleting }}
                  classNames={{ root: paperFloatingPanelClassNames.popconfirm }}
                  onConfirm={() => onDeleteHabit(habit)}
                >
                  <button
                    type="button"
                    className="pc-icon-btn pc-icon-btn--danger"
                    title="删除"
                    aria-label={`删除 ${habit.title}`}
                    disabled={isDeleting}
                  >
                    <FigmaIcon name="trash" size={13} aria-hidden />
                  </button>
                </Popconfirm>
              </div>
            </div>
            );
          })}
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
              icon="plus"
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
              intent="solid"
              icon="calendar"
              onClick={() => onDateChange(logicalTodayStr ? dayjs(logicalTodayStr) : resolveLogicalDate(undefined, dayStartHour))}
            >
              今天
            </DSButton>
            <DatePicker
              aria-label="选择日期"
              allowClear={false}
              showToday={false}
              locale={zhCN.DatePicker}
              classNames={{ popup: { root: paperFloatingPanelClassNames.datePicker } }}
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
          <span>{dayLabel}打卡</span>
          <strong data-testid="habit-tracker-today-count">{completedCount}<em>/ {dueHabits.length}</em></strong>
          <small>{dueHabits.length > 0 && completedCount === dueHabits.length ? `${dayLabel}全部达成` : `还差 ${Math.max(0, dueHabits.length - completedCount)} 项`}</small>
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

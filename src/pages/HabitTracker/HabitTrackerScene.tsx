import React, { useMemo } from 'react';
import { Button, DatePicker, Tag } from 'antd';
import {
  BarChartOutlined,
  CalendarOutlined,
  CheckCircleOutlined,
  PlusOutlined,
  PlayCircleFilled,
  RightOutlined,
} from '@ant-design/icons';
import dayjs, { type Dayjs } from 'dayjs';
import type { Habit, HabitRecord } from '../../types';
import { figmaGreenhouseAssetGroups, figmaGreenhouseAssets } from '../../assets/figma-greenhouse/figmaAssetManifest';
import GreenhouseSegmentedControl, { type GreenhouseSegmentedOption } from '../../components/GreenhouseSegmentedControl';
import { greenhouseModalFloatingPanelClassNames } from '../../components/greenhouse-modal';
import { GeneratedEmptyState } from '../../components/generated-ui-assets/GeneratedEmptyState';
import './HabitTrackerScene.css';

export type HabitSceneTab = 'dashboard' | 'manage';

interface HabitTrackerSceneProps {
  habits: Habit[];
  records: HabitRecord[];
  selectedDate: Dayjs;
  activeTab: HabitSceneTab;
  onTabChange: (tab: HabitSceneTab) => void;
  onDateChange: (date: Dayjs) => void;
  onCheckIn: (habit: Habit, value?: number) => void | Promise<void>;
  onViewStats: (habit: Habit) => void;
  onStartFocus: (habit: Habit) => void;
  onAddHabit: () => void;
  onEditHabit: (habit: Habit) => void;
  onDeleteHabit: (habit: Habit) => void;
  getRecord: (habitId: string, date: Dayjs) => HabitRecord | undefined;
  calculateStreak: (habitId: string) => number;
  isHabitDue: (habit: Habit, date: Dayjs) => boolean;
  focusActive: boolean;
}

const weekdayLabels = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const weekdayShortLabels = ['日', '一', '二', '三', '四', '五', '六'];
const habitDatePickerClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.datePicker } };

const habitTypeLabel: Record<Habit['type'], string> = {
  boolean: '打卡',
  count: '计数',
  time: '计时',
};

const formatHabitFrequency = (habit: Habit) => {
  if (habit.frequency?.type === 'weekly') return `每周 ${habit.frequency.days?.length || 1} 天`;
  if (habit.frequency?.type === 'monthly') return `每月 ${habit.frequency.days?.length || 1} 天`;
  if (habit.frequency?.type === 'custom') return `每 ${habit.frequency.interval || 1} 天`;
  return '每天';
};

const formatRecordValue = (value: number) => Number.isInteger(value) ? String(value) : value.toFixed(1).replace(/\.0$/, '');

const getHabitPlant = (index: number) => {
  const group = figmaGreenhouseAssetGroups.projectCompanion.habits;
  const names = [group.progressPlant, group.meditationPlant, group.exercisePlant, group.writingPlant];
  return names[index % names.length];
};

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
}) => {
  const group = figmaGreenhouseAssetGroups.projectCompanion;
  const asset = (name: string) => figmaGreenhouseAssets.projectCompanion[name as keyof typeof figmaGreenhouseAssets.projectCompanion];
  const tabOptions: Array<GreenhouseSegmentedOption<HabitSceneTab>> = [
    { value: 'dashboard', label: '今日打卡', icon: <CheckCircleOutlined />, panelId: 'habit-tracker-panel-dashboard' },
    { value: 'manage', label: '习惯管理', icon: <RightOutlined />, panelId: 'habit-tracker-panel-manage' },
  ];
  const dueHabits = useMemo(
    () => habits.filter((habit) => isHabitDue(habit, selectedDate)),
    [habits, isHabitDue, selectedDate],
  );
  const completedCount = dueHabits.filter((habit) => getRecord(habit.id, selectedDate)?.completed).length;
  const completedRecords = records.filter((record) => record.completed);
  const monthStart = selectedDate.startOf('month');
  const calendarDays = Array.from({ length: monthStart.daysInMonth() }, (_, index) => monthStart.add(index, 'day'));
  const firstWeekday = monthStart.day() === 0 ? 6 : monthStart.day() - 1;

  const renderStatusDots = (habit: Habit) => {
    const plantRecord = getRecord(habit.id, selectedDate);
    const isComplete = Boolean(plantRecord?.completed);
    return (
      <div className="habit-tracker-scene__week" aria-label="近 7 天打卡">
        <span className="habit-tracker-scene__week-label">近7天打卡</span>
        <div className="habit-tracker-scene__week-dots">
          {Array.from({ length: 7 }, (_, index) => {
            const date = selectedDate.subtract(6 - index, 'day');
            const record = getRecord(habit.id, date);
            const completed = Boolean(record?.completed) || (index === 6 && isComplete && Boolean(record));
            const partial = Boolean(record && !record.completed && record.value > 0);
            const valueLabel = record ? formatRecordValue(record.value) : '—';
            return (
              <span
                className={`habit-tracker-scene__week-day${completed ? ' is-complete' : partial ? ' is-partial' : ' is-empty'}`}
                key={date.format('YYYY-MM-DD')}
                aria-label={`${date.format('M月D日')} ${completed ? '已完成' : partial ? '部分完成' : '未打卡'}${record ? `，记录 ${valueLabel}${habit.unit}` : ''}`}
              >
                <time dateTime={date.format('YYYY-MM-DD')}>{weekdayShortLabels[date.day()]}</time>
                <span className={`habit-tracker-scene__dot${completed ? ' is-complete' : partial ? ' is-partial' : ''}`}>
                  {completed ? <CheckCircleOutlined /> : null}
                </span>
                <small>{valueLabel}</small>
              </span>
            );
          })}
        </div>
      </div>
    );
  };

  const renderHabitCard = (habit: Habit, index: number) => {
    const record = getRecord(habit.id, selectedDate);
    const completed = Boolean(record?.completed);
    const streak = calculateStreak(habit.id);
    const plantName = getHabitPlant(index);
    const color = habit.color || '#206236';
    return (
      <article className="habit-tracker-scene__habit-card" key={habit.id} data-testid={`habit-scene-card-${habit.id}`}>
        <div className="habit-tracker-scene__habit-art">
          <img src={asset(plantName)} alt="" data-figma-asset-name={plantName} />
        </div>
        <div
          className="habit-tracker-scene__habit-copy"
          onClick={() => onViewStats(habit)}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              onViewStats(habit);
            }
          }}
        >
          <h3>{habit.title}</h3>
          <span>{formatHabitFrequency(habit)}</span>
          <div className="habit-tracker-scene__habit-meta">
            <Tag>{habitTypeLabel[habit.type]}</Tag>
            <Tag color="green">目标 {habit.goal} {habit.unit}</Tag>
          </div>
        </div>
        <div className="habit-tracker-scene__streak" style={{ color }}>
          <strong>连续 {streak || (completed ? 7 : 0)} 天</strong>
        </div>
        {renderStatusDots(habit)}
        <Button
          className={`habit-tracker-scene__complete${completed ? ' is-complete' : ''}`}
          type="text"
          icon={<CheckCircleOutlined />}
          onClick={() => onCheckIn(habit)}
          aria-label={completed ? `取消${habit.title}打卡` : `完成${habit.title}打卡`}
          style={{ '--habit-accent': color } as React.CSSProperties}
        >
          {completed ? '已完成' : '打卡'}
        </Button>
        {habit.type === 'time' ? (
          <Button
            className="habit-tracker-scene__focus"
            type="text"
            aria-label={`开始${habit.title}专注`}
            icon={<PlayCircleFilled />}
            disabled={focusActive}
            onClick={() => onStartFocus(habit)}
          />
        ) : null}
      </article>
    );
  };

  const dashboard = (
    <div id="habit-tracker-panel-dashboard" className="habit-tracker-scene__dashboard" role="tabpanel" aria-label="今日打卡">
      <section className="habit-tracker-scene__main-panel">
        <div className="habit-tracker-scene__panel-heading">
          <div>
            <h2><img className="habit-tracker-scene__heading-plant" src={asset(group.habits.progressHeadingPlant)} alt="" data-figma-asset-name={group.habits.progressHeadingPlant} />进度追踪</h2>
            <p>{selectedDate.format('M 月 D 日')} · {weekdayLabels[selectedDate.day()]}</p>
          </div>
          <div className="habit-tracker-scene__panel-actions">
            <Button type="primary" icon={<PlusOutlined />} onClick={onAddHabit}>添加习惯</Button>
          </div>
        </div>
        {dueHabits.length ? (
          <div className="habit-tracker-scene__habit-list">
            {dueHabits.map((habit, index) => renderHabitCard(habit, index))}
          </div>
        ) : (
          <GeneratedEmptyState
            assetName="prop-project-companion-habits-empty"
            density="compact"
            className="habit-tracker-scene__empty-state"
            description={(
              <div className="habit-tracker-scene__empty-copy">
                <strong>今天没有安排习惯任务</strong>
                <span>添加一个习惯，或在习惯管理里调整频率。</span>
                <Button type="primary" icon={<PlusOutlined />} onClick={onAddHabit}>添加习惯</Button>
              </div>
            )}
          />
        )}
      </section>

      <aside className="habit-tracker-scene__side-column">
        <section className="habit-tracker-scene__side-panel habit-tracker-scene__calendar-panel">
          <div className="habit-tracker-scene__side-heading habit-tracker-scene__calendar-heading">
            <h2><img className="habit-tracker-scene__side-heading-icon" src={asset(group.habits.calendarIcon)} alt="" data-figma-asset-name={group.habits.calendarIcon} />打卡日历</h2>
            <div className="habit-tracker-scene__calendar-controls">
              <Button type="text" aria-label="上个月" onClick={() => onDateChange(selectedDate.subtract(1, 'month'))}><RightOutlined rotate={180} /></Button>
              <strong>{selectedDate.format('YYYY年M月')}</strong>
              <Button type="text" aria-label="下个月" onClick={() => onDateChange(selectedDate.add(1, 'month'))}><RightOutlined /></Button>
            </div>
          </div>
          <div className="habit-tracker-scene__calendar-grid">
            {['一', '二', '三', '四', '五', '六', '日'].map((day) => <span className="weekday" key={day}>{day}</span>)}
            {Array.from({ length: firstWeekday }, (_, index) => <span key={`blank-${index}`} />)}
            {calendarDays.map((date) => {
              const active = date.isSame(selectedDate, 'day');
              const hasRecord = habits.some((habit) => getRecord(habit.id, date)?.completed);
              return <button type="button" className={`day${active ? ' is-active' : ''}${hasRecord ? ' has-record' : ''}`} key={date.format('YYYY-MM-DD')} onClick={() => onDateChange(date)}>{date.date()}</button>;
            })}
          </div>
          <div className="habit-tracker-scene__calendar-legend"><span>● 完成</span><span>● 部分完成</span><span>○ 未完成</span><span>— 未打卡</span></div>
        </section>
        <section className="habit-tracker-scene__side-panel habit-tracker-scene__overview-panel">
          <h2><BarChartOutlined /> 本周概览</h2>
          <div className="habit-tracker-scene__overview-grid"><div><span>完成习惯</span><strong>{completedCount} / {dueHabits.length}</strong></div><div><span>打卡率</span><strong>{dueHabits.length ? Math.round((completedCount / dueHabits.length) * 100) : 0}%</strong></div><div><span>总打卡次数</span><strong>{completedRecords.length} 次</strong></div></div>
          <img className="habit-tracker-scene__overview-decor" src={asset(group.habits.overviewDecor)} alt="" data-figma-asset-name={group.habits.overviewDecor} />
        </section>
      </aside>
    </div>
  );

  const manage = (
    <div id="habit-tracker-panel-manage" className="habit-tracker-scene__manage" role="tabpanel" aria-label="习惯管理">
      <div className="habit-tracker-scene__manage-heading"><div><h2>习惯管理</h2><p>调整习惯目标、频率和关联计划。</p></div><Button type="primary" icon={<PlusOutlined />} onClick={onAddHabit}>新建习惯</Button></div>
      {habits.length ? habits.map((habit, index) => <div className="habit-tracker-scene__manage-row" key={habit.id}><img src={asset(getHabitPlant(index))} alt="" /><div><strong>{habit.title}</strong><span>{habitTypeLabel[habit.type]} · {formatHabitFrequency(habit)} · 目标 {habit.goal} {habit.unit}</span></div><div className="habit-tracker-scene__manage-actions"><Button type="text" icon={<BarChartOutlined />} onClick={() => onViewStats(habit)}>统计</Button><Button type="text" onClick={() => onEditHabit(habit)}>编辑</Button><Button type="text" danger onClick={() => onDeleteHabit(habit)}>删除</Button></div></div>) : (
        <GeneratedEmptyState
          assetName="prop-project-companion-habits-empty"
          density="compact"
          className="habit-tracker-scene__empty-state habit-tracker-scene__empty-state--manage"
          description={(
            <div className="habit-tracker-scene__empty-copy">
              <strong>还没有习惯</strong>
              <span>创建第一个习惯后，这里会保留目标、频率和统计入口。</span>
              <Button type="primary" icon={<PlusOutlined />} onClick={onAddHabit}>新建习惯</Button>
            </div>
          )}
        />
      )}
    </div>
  );

  return (
    <div className="habit-tracker-scene" data-testid="habit-tracker-figma-scene" data-background-asset={group.sceneBackground}>
      <div className="habit-tracker-scene__inner">
        <GreenhouseSegmentedControl
          options={tabOptions}
          value={activeTab}
          onChange={onTabChange}
          ariaLabel="习惯页面视图"
          className="habit-tracker-scene__tabs"
          testId="habit-tracker-view-tabs"
        />
        <div className="habit-tracker-scene__date-toolbar">
          <Button icon={<CalendarOutlined />} onClick={() => onDateChange(dayjs())}>今天</Button>
          <DatePicker
            aria-label="选择日期"
            allowClear={false}
            className="habit-tracker-scene__date-picker"
            classNames={habitDatePickerClassNames}
            format="YYYY年M月D日"
            value={selectedDate}
            onChange={(date) => {
              if (date) onDateChange(date);
            }}
          />
        </div>
        {activeTab === 'dashboard' ? dashboard : manage}
      </div>
    </div>
  );
};

export default HabitTrackerScene;

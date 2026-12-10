import React, { useEffect, useMemo, useState } from 'react';
import { App, Calendar, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs, { type Dayjs } from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { archiveHabit, saveHabit, upsertHabitRecord } from '../commands/habits';
import type { DBData, Habit, HabitRecord } from '../types';
import { findActiveHabitRecord, isActiveHabit, isActiveHabitRecord } from '../utils/syncFilters';
import HabitForm from '../components/HabitForm';
import PageLoadingState from '../components/PageLoadingState';
import { PaperModal } from '../components/paper';
import PaperEmptyState from './ProjectCompanion/components/PaperEmptyState';
import HabitTrackerScene from './HabitTracker/HabitTrackerScene';
import { PROJECT_COMPANION_CREATE_EVENT, useProjectCompanionToast } from './ProjectCompanion/pcToastContext';

interface HabitTrackerProps {
  onNavigate?: (key: string) => void;
  embedded?: boolean;
  railNode?: HTMLElement | null;
  railVisible?: boolean;
}

const HabitTracker: React.FC<HabitTrackerProps> = ({ embedded = false, railNode = null, railVisible = false }) => {
  const { message } = App.useApp();
  const showPcToast = useProjectCompanionToast();
  const [habits, setHabits] = useState<Habit[]>([]);
  const [records, setRecords] = useState<HabitRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedDate, setSelectedDate] = useState<Dayjs>(dayjs());
  const [isFormVisible, setIsFormVisible] = useState(false);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'manage'>('dashboard');
  const [statsVisible, setStatsVisible] = useState(false);
  const [selectedStatsHabit, setSelectedStatsHabit] = useState<Habit | null>(null);
  const visibleHabits = useMemo(() => habits.filter(isActiveHabit), [habits]);

  const fetchData = async () => {
    setLoading(true);
    try {
      const db = await getDB();
      setHabits(db.habits || []);
      setRecords(db.habitRecords || []);
    } catch (error) {
      console.error('Failed to load habits:', error);
      message.error('加载习惯数据失败');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchData();
  }, []);

  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData; value?: unknown } | undefined;
      if (!detail?.key) return;
      if (detail.key === 'habits' && Array.isArray(detail.value)) setHabits(detail.value as Habit[]);
      if (detail.key === 'habitRecords' && Array.isArray(detail.value)) setRecords(detail.value as HabitRecord[]);
    };
    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
  }, []);

  // 顶栏「新建习惯」请求（决策 P-5：弹窗沿用应用统一外壳）。
  useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { section?: string } | undefined;
      if (detail?.section === 'habits') {
        setEditingHabit(null);
        setIsFormVisible(true);
      }
    };
    window.addEventListener(PROJECT_COMPANION_CREATE_EVENT, handler as EventListener);
    return () => window.removeEventListener(PROJECT_COMPANION_CREATE_EVENT, handler as EventListener);
  }, []);

  const isHabitDue = (habit: Habit, date: Dayjs) => {
    if (!habit?.frequency || !isActiveHabit(habit)) return false;
    const { type, days, interval } = habit.frequency;
    if (type === 'daily') return true;
    if (type === 'weekly') return days?.includes(date.day()) ?? false;
    if (type === 'monthly') return days?.includes(date.date()) ?? false;
    if (type === 'custom' && interval) return date.diff(dayjs(habit.createdAt), 'day') % interval === 0;
    return false;
  };

  const getRecord = (habitId: string, date: Dayjs) => findActiveHabitRecord(records, habitId, date.format('YYYY-MM-DD'));

  const calculateStreak = (habitId: string) => {
    const habit = visibleHabits.find((item) => item.id === habitId);
    if (!habit) return 0;
    let streak = 0;
    let current = dayjs();
    while (streak <= 365 && isHabitDue(habit, current)) {
      if (!getRecord(habitId, current)?.completed) break;
      streak += 1;
      current = current.subtract(1, 'day');
    }
    return streak;
  };

  const handleCheckIn = async (habit: Habit, value?: number, date?: Dayjs) => {
    // 七天点阵可点本周期任意一天（过去/今天）；缺省仍写选中日。
    const targetDate = date ?? selectedDate;
    const existingRecord = getRecord(habit.id, targetDate);
    const nextValue = value ?? (existingRecord?.completed ? 0 : habit.goal);
    const result = await upsertHabitRecord({
      id: existingRecord?.id,
      habitId: habit.id,
      date: targetDate.format('YYYY-MM-DD'),
      value: nextValue,
    });
    setRecords(result.records);
  };

  const handleDeleteHabit = async (habit: Habit) => {
    const result = await archiveHabit(habit.id);
    if (result.habits) setHabits(result.habits);
    showPcToast(`已删除习惯「${habit.title}」`);
  };

  const handleSaveHabit = async (habitData: Partial<Habit> & { id?: string }) => {
    const nowIso = new Date().toISOString();
    const existingHabit = habitData.id ? habits.find((habit) => habit.id === habitData.id) : undefined;
    const nextHabit: Habit = existingHabit
      ? { ...existingHabit, ...habitData, updatedAt: nowIso, deletedAt: existingHabit.deletedAt ?? null }
      : {
          ...(habitData as Habit),
          id: uuidv4(),
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
          archived: false,
        };
    const result = await saveHabit(nextHabit, nowIso);
    setHabits(result.habits);
    setIsFormVisible(false);
    setEditingHabit(null);
    showPcToast(existingHabit ? '已更新习惯' : '已添加习惯');
  };

  if (loading) {
    return (
      <div className="habit-tracker-page" data-testid="habit-tracker-page" data-material="paper">
        <PageLoadingState size={48} />
      </div>
    );
  }

  const selectedRecords = selectedStatsHabit
    ? records.filter((record) => record.habitId === selectedStatsHabit.id && isActiveHabitRecord(record))
    : [];

  return (
    <div className={`habit-tracker-page${embedded ? ' habit-tracker-page--embedded' : ''}`} data-testid="habit-tracker-page">
      <HabitTrackerScene
        habits={visibleHabits}
        records={records}
        selectedDate={selectedDate}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onDateChange={setSelectedDate}
        onCheckIn={handleCheckIn}
        onViewStats={(habit) => { setSelectedStatsHabit(habit); setStatsVisible(true); }}
        onStartFocus={(habit) => {
          if (localStorage.getItem('focus_active') === '1') {
            message.warning('请先结束当前专注');
            return;
          }
          window.dispatchEvent(new CustomEvent('start-focus-habit', { detail: habit }));
        }}
        onAddHabit={() => { setEditingHabit(null); setIsFormVisible(true); }}
        onEditHabit={(habit) => { setEditingHabit(habit); setIsFormVisible(true); }}
        onDeleteHabit={handleDeleteHabit}
        getRecord={getRecord}
        calculateStreak={calculateStreak}
        isHabitDue={isHabitDue}
        focusActive={localStorage.getItem('focus_active') === '1'}
        railNode={railNode}
        railVisible={railVisible}
      />

      <HabitForm
        visible={isFormVisible}
        onCancel={() => { setIsFormVisible(false); setEditingHabit(null); }}
        onSave={handleSaveHabit}
        initialValues={editingHabit}
      />

      {selectedStatsHabit ? (
        <PaperModal
          title={selectedStatsHabit.title}
          subtitle="习惯统计"
          open={statsVisible}
          onClose={() => setStatsVisible(false)}
          kind="detail"
          size="standard"
          width={560}
          dataTestId="habit-stats-modal"
          closeLabel="关闭习惯统计"
        >
          <div className="habit-stats-grid">
            <div className="habit-stats-cell">
              <strong className="habit-stats-value habit-stats-value--current">
                {calculateStreak(selectedStatsHabit.id)}
              </strong>
              <span className="habit-stats-label">当前连续</span>
            </div>
            <div className="habit-stats-cell">
              <strong className="habit-stats-value">
                {selectedRecords.filter((record) => record.completed).length}
              </strong>
              <span className="habit-stats-label">累计打卡</span>
            </div>
          </div>
          <div className="habit-stats-section-head">打卡日历</div>
          <ConfigProvider locale={zhCN}>
            <Calendar
              fullscreen={false}
              headerRender={() => null}
              value={selectedDate}
              onSelect={(date) => setSelectedDate(date)}
              fullCellRender={(date) => (
                <div
                  className="habit-stats-day"
                  data-done={getRecord(selectedStatsHabit.id, date)?.completed ? 'true' : 'false'}
                  style={{
                    background: getRecord(selectedStatsHabit.id, date)?.completed
                      ? `${selectedStatsHabit.color || '#206236'}30`
                      : 'transparent',
                  }}
                >
                  {date.date()}
                </div>
              )}
            />
          </ConfigProvider>
          {selectedRecords.length === 0 ? (
            <PaperEmptyState
              icon="cardHabits"
              density="inline"
              className="habit-tracker-page__stats-empty"
              title="暂无记录"
            />
          ) : null}
        </PaperModal>
      ) : null}
    </div>
  );
};

export default HabitTracker;

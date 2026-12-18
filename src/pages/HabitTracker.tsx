import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App, Calendar, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs, { type Dayjs } from 'dayjs';
import { v4 as uuidv4 } from 'uuid';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { archiveHabit, saveHabit, upsertHabitRecord } from '../commands/habits';
import type { AppSettings, DBData, Habit, HabitRecord } from '../types';
import type { FocusSessionSnapshot } from '../shared/focusSessionTypes';
import { normalizeDayStartHour, resolveLogicalDate } from '../utils/logicalDate';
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

const MAX_STREAK_LOOKBACK_DAYS = 730;
const getHabitCheckInKey = (habitId: string, dateStr: string) => `${habitId}::${dateStr}`;
const isFocusSnapshotActive = (snapshot: FocusSessionSnapshot | null | undefined): boolean =>
  snapshot?.status === 'running' || snapshot?.status === 'paused';

const HabitTracker: React.FC<HabitTrackerProps> = ({ embedded = false, railNode = null, railVisible = false }) => {
  const { message } = App.useApp();
  const showPcToast = useProjectCompanionToast();
  const [habits, setHabits] = useState<Habit[]>([]);
  const [records, setRecords] = useState<HabitRecord[]>([]);
  const [dayStartHour, setDayStartHour] = useState<number>(0);
  const [loading, setLoading] = useState(true);
  const hasUserChangedDateRef = useRef(false);
  const [selectedDate, setSelectedDate] = useState<Dayjs>(() => resolveLogicalDate(undefined, 0));
  const [focusActive, setFocusActive] = useState(false);
  const pendingCheckInsRef = useRef<Set<string>>(new Set());
  const [pendingCheckInKeys, setPendingCheckInKeys] = useState<Set<string>>(() => new Set());
  const [isFormVisible, setIsFormVisible] = useState(false);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'manage'>('dashboard');
  const [statsVisible, setStatsVisible] = useState(false);
  const [selectedStatsHabit, setSelectedStatsHabit] = useState<Habit | null>(null);
  const visibleHabits = useMemo(() => habits.filter(isActiveHabit), [habits]);

  const fetchData = useCallback(async (showLoading = true) => {
    if (showLoading) {
      setLoading(true);
    }
    try {
      const db = await getDB();
      setHabits(db.habits || []);
      setRecords(db.habitRecords || []);
      const nextDayStartHour = normalizeDayStartHour(db.settings?.schedule?.dayStartHour);
      setDayStartHour(nextDayStartHour);
      if (!hasUserChangedDateRef.current) {
        setSelectedDate(resolveLogicalDate(undefined, nextDayStartHour));
      }
    } catch (error) {
      console.error('Failed to load habits:', error);
      message.error('加载习惯数据失败');
    } finally {
      if (showLoading) {
        setLoading(false);
      }
    }
  }, [message]);

  useEffect(() => {
    void fetchData(true);
  }, [fetchData]);

  useEffect(() => {
    const applyDbUpdate = (key?: keyof DBData | 'all', value?: unknown) => {
      if (!key) return;
      if (key === 'all') {
        if (value && typeof value === 'object') {
          const snapshot = value as Partial<DBData>;
          if (Array.isArray(snapshot.habits)) setHabits(snapshot.habits);
          if (Array.isArray(snapshot.habitRecords)) setRecords(snapshot.habitRecords);
          if (snapshot.settings && typeof snapshot.settings === 'object') {
            const nextDayStartHour = normalizeDayStartHour((snapshot.settings as AppSettings).schedule?.dayStartHour);
            setDayStartHour(nextDayStartHour);
            if (!hasUserChangedDateRef.current) {
              setSelectedDate(resolveLogicalDate(undefined, nextDayStartHour));
            }
          }
        } else {
          void fetchData(false);
        }
        return;
      }
      if (key === 'habits') {
        if (Array.isArray(value)) setHabits(value as Habit[]);
        else void fetchData(false);
        return;
      }
      if (key === 'habitRecords') {
        if (Array.isArray(value)) setRecords(value as HabitRecord[]);
        else void fetchData(false);
        return;
      }
      if (key === 'settings') {
        if (value && typeof value === 'object') {
          const nextDayStartHour = normalizeDayStartHour((value as AppSettings).schedule?.dayStartHour);
          setDayStartHour(nextDayStartHour);
          if (!hasUserChangedDateRef.current) {
            setSelectedDate(resolveLogicalDate(undefined, nextDayStartHour));
          }
        } else {
          void fetchData(false);
        }
      }
    };

    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: keyof DBData | 'all'; value?: unknown } | undefined;
      applyDbUpdate(detail?.key, detail?.value);
    };

    window.addEventListener(DB_UPDATED_EVENT, handler as EventListener);
    const unsubscribeIpc = window.electronAPI?.dbSubscribeUpdated?.((payload) => {
      applyDbUpdate(payload?.key, payload?.value);
    });

    return () => {
      window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
      unsubscribeIpc?.();
    };
  }, [fetchData]);

  useEffect(() => {
    let cancelled = false;
    const api = typeof window === 'undefined' ? undefined : window.electronAPI;

    if (api?.focusSessionGetSnapshot) {
      void Promise.resolve(api.focusSessionGetSnapshot())
        .then((snapshot) => {
          if (!cancelled) {
            setFocusActive(isFocusSnapshotActive(snapshot));
          }
        })
        .catch(() => {
          // 回退环境下忽略初始快照读取异常
        });
    }

    const unsubscribe = api?.focusSessionSubscribe?.((snapshot) => {
      setFocusActive(isFocusSnapshotActive(snapshot));
    });

    return () => {
      cancelled = true;
      unsubscribe?.();
    };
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

  const isHabitDue = useCallback((habit: Habit, date: Dayjs) => {
    if (!habit?.frequency || !isActiveHabit(habit)) return false;
    const { type, days, interval } = habit.frequency;
    if (type === 'daily') return true;
    if (type === 'weekly') return days?.includes(date.day()) ?? false;
    if (type === 'monthly') return days?.includes(date.date()) ?? false;
    if (type === 'custom' && typeof interval === 'number' && interval >= 1) {
      const createdStart = dayjs(habit.createdAt).startOf('day');
      if (!createdStart.isValid()) return false;
      const diff = date.startOf('day').diff(createdStart, 'day');
      return diff >= 0 && diff % interval === 0;
    }
    return false;
  }, []);

  const getRecord = useCallback(
    (habitId: string, date: Dayjs) => findActiveHabitRecord(records, habitId, date.format('YYYY-MM-DD')),
    [records],
  );

  const calculateStreak = useCallback((habitId: string) => {
    const habit = visibleHabits.find((item) => item.id === habitId);
    if (!habit) return 0;

    const logicalToday = resolveLogicalDate(undefined, dayStartHour);
    const createdDate = habit.createdAt ? dayjs(habit.createdAt).startOf('day') : null;
    const hasValidCreatedDate = Boolean(createdDate && createdDate.isValid());
    if (habit.frequency?.type === 'custom' && hasValidCreatedDate && logicalToday.isBefore(createdDate!, 'day')) {
      return 0;
    }

    const isTodayDue = isHabitDue(habit, logicalToday);
    const isTodayCompleted = Boolean(getRecord(habitId, logicalToday)?.completed);
    let current = isTodayDue && !isTodayCompleted ? logicalToday.subtract(1, 'day') : logicalToday;
    let streak = 0;

    for (let scanned = 0; scanned < MAX_STREAK_LOOKBACK_DAYS; scanned += 1) {
      if (habit.frequency?.type === 'custom' && hasValidCreatedDate && current.isBefore(createdDate!, 'day')) {
        break;
      }
      if (!isHabitDue(habit, current)) {
        current = current.subtract(1, 'day');
        continue;
      }
      if (!getRecord(habitId, current)?.completed) {
        break;
      }
      streak += 1;
      current = current.subtract(1, 'day');
    }

    return streak;
  }, [visibleHabits, dayStartHour, isHabitDue, getRecord]);

  const handleDateChange = useCallback((date: Dayjs) => {
    const logicalToday = resolveLogicalDate(undefined, dayStartHour);
    const normalized = date.startOf('day');
    hasUserChangedDateRef.current = true;
    setSelectedDate(normalized.isAfter(logicalToday, 'day') ? logicalToday : normalized);
  }, [dayStartHour]);

  const handleCheckIn = async (habit: Habit, value?: number, date?: Dayjs) => {
    // 七天点阵可点本周期任意一天（过去/今天）；缺省仍写选中日。
    const logicalToday = resolveLogicalDate(undefined, dayStartHour);
    const targetDate = (date ?? selectedDate).startOf('day');
    if (targetDate.isAfter(logicalToday, 'day')) {
      message.warning('未来日期不可打卡');
      return;
    }

    const dateStr = targetDate.format('YYYY-MM-DD');
    const pendingKey = getHabitCheckInKey(habit.id, dateStr);
    if (pendingCheckInsRef.current.has(pendingKey)) {
      return;
    }

    pendingCheckInsRef.current.add(pendingKey);
    setPendingCheckInKeys(new Set(pendingCheckInsRef.current));
    try {
      const existingRecord = getRecord(habit.id, targetDate);
      const nextValue = value ?? (existingRecord?.completed ? 0 : habit.goal);
      const result = await upsertHabitRecord({
        id: existingRecord?.id,
        habitId: habit.id,
        date: dateStr,
        value: nextValue,
      });
      setRecords(result.records);
    } catch (error) {
      console.error('Failed to check in habit:', error);
      message.error('打卡保存失败，请重试');
    } finally {
      pendingCheckInsRef.current.delete(pendingKey);
      setPendingCheckInKeys(new Set(pendingCheckInsRef.current));
    }
  };

  const handleDeleteHabit = async (habit: Habit) => {
    try {
      const result = await archiveHabit(habit.id);
      if (result.habits) setHabits(result.habits);
      showPcToast(`已删除习惯「${habit.title}」`);
    } catch (error) {
      console.error('Failed to archive habit:', error);
      message.error('删除习惯失败，请重试');
    }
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
    try {
      const result = await saveHabit(nextHabit, nowIso);
      setHabits(result.habits);
      setIsFormVisible(false);
      setEditingHabit(null);
      showPcToast(existingHabit ? '已更新习惯' : '已添加习惯');
    } catch (error) {
      console.error('Failed to save habit:', error);
      message.error('保存习惯失败，请重试');
      throw error;
    }
  };

  if (loading) {
    return (
      <div className="habit-tracker-page" data-testid="habit-tracker-page" data-material="paper">
        <PageLoadingState size={48} />
      </div>
    );
  }

  const logicalToday = resolveLogicalDate(undefined, dayStartHour);
  const selectedRecords = selectedStatsHabit
    ? records.filter((record) => record.habitId === selectedStatsHabit.id && isActiveHabitRecord(record))
    : [];
  const selectedCompletedCount = new Set(
    selectedRecords
      .filter((record) => record.completed)
      .map((record) => record.date),
  ).size;

  return (
    <div className={`habit-tracker-page${embedded ? ' habit-tracker-page--embedded' : ''}`} data-testid="habit-tracker-page">
      <HabitTrackerScene
        habits={visibleHabits}
        records={records}
        selectedDate={selectedDate}
        dayStartHour={dayStartHour}
        pendingCheckInKeys={pendingCheckInKeys}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onDateChange={handleDateChange}
        onCheckIn={handleCheckIn}
        onViewStats={(habit) => { setSelectedStatsHabit(habit); setStatsVisible(true); }}
        onStartFocus={(habit) => {
          if (focusActive) {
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
        focusActive={focusActive}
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
                {selectedCompletedCount}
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
              disabledDate={(date) => date.isAfter(logicalToday, 'day')}
              onSelect={(date) => handleDateChange(date)}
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

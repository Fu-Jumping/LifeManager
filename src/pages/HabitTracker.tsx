import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App, Calendar, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import dayjs, { type Dayjs } from 'dayjs';
import updateLocale from 'dayjs/plugin/updateLocale';
import 'dayjs/locale/zh-cn';
import { v4 as uuidv4 } from 'uuid';
import { DB_UPDATED_EVENT, getDB } from '../services/db';
import { archiveHabit, saveHabit, upsertHabitRecord } from '../commands/habits';
import type { AppSettings, DBData, Habit, HabitRecord } from '../types';
import type { FocusSessionSnapshot } from '../shared/focusSessionTypes';
import { useLogicalToday } from '../hooks/useLogicalToday';
import { calculateHabitStreak, isHabitDueOnDate } from '../utils/habitSchedule';
import { formatLogicalDate, normalizeDayStartHour, resolveLogicalDate } from '../utils/logicalDate';
import { findActiveHabitRecord, isActiveHabit, isActiveHabitRecord } from '../utils/syncFilters';
import HabitForm from '../components/HabitForm';
import PageLoadingState from '../components/PageLoadingState';
import { PaperModal } from '../components/paper';
import { DSGhostButton } from '../components/design-system';
import PaperEmptyState from './ProjectCompanion/components/PaperEmptyState';
import HabitTrackerScene from './HabitTracker/HabitTrackerScene';
import { PROJECT_COMPANION_CREATE_EVENT, useProjectCompanionToast } from './ProjectCompanion/pcToastContext';

dayjs.extend(updateLocale);

interface HabitTrackerProps {
  onNavigate?: (key: string) => void;
  embedded?: boolean;
  active?: boolean;
  railNode?: HTMLElement | null;
  railVisible?: boolean;
}

const normalizeStartOfWeek = (value: unknown): 0 | 1 => (value === 0 ? 0 : 1);
const getHabitCheckInKey = (habitId: string, dateStr: string) => `${habitId}::${dateStr}`;
const isFocusSnapshotActive = (snapshot: FocusSessionSnapshot | null | undefined): boolean =>
  snapshot?.status === 'running' || snapshot?.status === 'paused';

const HabitTracker: React.FC<HabitTrackerProps> = ({
  embedded = false,
  active = true,
  railNode = null,
  railVisible = false,
}) => {
  const { message } = App.useApp();
  const showPcToast = useProjectCompanionToast();
  const [habits, setHabits] = useState<Habit[]>([]);
  const [records, setRecords] = useState<HabitRecord[]>([]);
  const [dayStartHour, setDayStartHour] = useState<number>(0);
  const [startOfWeek, setStartOfWeek] = useState<0 | 1>(1);
  const [loading, setLoading] = useState(true);
  const hasUserChangedDateRef = useRef(false);
  const hookLogicalToday = useLogicalToday(dayStartHour, { enabled: active });
  const [activationToday, setActivationToday] = useState<{ hour: number; base: string; date: string } | null>(null);
  const logicalTodayStr = useMemo(
    () => (
      activationToday && activationToday.hour === dayStartHour && activationToday.base === hookLogicalToday
        ? activationToday.date
        : formatLogicalDate(undefined, dayStartHour)
    ),
    [activationToday, dayStartHour, hookLogicalToday],
  );
  const logicalToday = useMemo(() => dayjs(logicalTodayStr), [logicalTodayStr]);
  const prevActiveRef = useRef(active);
  const [selectedDate, setSelectedDate] = useState<Dayjs>(() => resolveLogicalDate(undefined, 0));
  const [focusActive, setFocusActive] = useState(false);
  const pendingCheckInsRef = useRef<Set<string>>(new Set());
  const [pendingCheckInKeys, setPendingCheckInKeys] = useState<Set<string>>(() => new Set());
  const deletingHabitIdsRef = useRef<Set<string>>(new Set());
  const [deletingHabitIds, setDeletingHabitIds] = useState<Set<string>>(() => new Set());
  const startingFocusRef = useRef(false);
  const [isFormVisible, setIsFormVisible] = useState(false);
  const [editingHabit, setEditingHabit] = useState<Habit | null>(null);
  const [activeTab, setActiveTab] = useState<'dashboard' | 'manage'>('dashboard');
  const [statsVisible, setStatsVisible] = useState(false);
  const [selectedStatsHabitId, setSelectedStatsHabitId] = useState<string | null>(null);
  const [statsMonth, setStatsMonth] = useState<Dayjs>(() => resolveLogicalDate(undefined, 0).startOf('month'));
  const visibleHabits = useMemo(() => habits.filter(isActiveHabit), [habits]);
  const selectedStatsHabit = useMemo(
    () => (selectedStatsHabitId ? visibleHabits.find((habit) => habit.id === selectedStatsHabitId) ?? null : null),
    [selectedStatsHabitId, visibleHabits],
  );

  useEffect(() => {
    if (loading) return;
    if (editingHabit && !visibleHabits.some((habit) => habit.id === editingHabit.id)) {
      setEditingHabit(null);
      setIsFormVisible(false);
    }
    if (statsVisible && selectedStatsHabitId && !visibleHabits.some((habit) => habit.id === selectedStatsHabitId)) {
      setSelectedStatsHabitId(null);
      setStatsVisible(false);
    }
  }, [editingHabit, loading, selectedStatsHabitId, statsVisible, visibleHabits]);

  const applyScheduleSettings = useCallback((schedule?: AppSettings['schedule']) => {
    const nextDayStartHour = normalizeDayStartHour(schedule?.dayStartHour);
    const nextStartOfWeek = normalizeStartOfWeek(schedule?.startOfWeek);
    setDayStartHour(nextDayStartHour);
    setStartOfWeek(nextStartOfWeek);
    dayjs.updateLocale('zh-cn', { weekStart: nextStartOfWeek });
    if (!hasUserChangedDateRef.current) {
      setSelectedDate(resolveLogicalDate(undefined, nextDayStartHour));
    }
  }, []);

  useEffect(() => {
    if (active && !prevActiveRef.current) {
      const freshToday = formatLogicalDate(undefined, dayStartHour);
      if (freshToday !== hookLogicalToday) {
        setActivationToday({ hour: dayStartHour, base: hookLogicalToday, date: freshToday });
      }
      if (!hasUserChangedDateRef.current) {
        setSelectedDate((prev) => (prev.format('YYYY-MM-DD') === freshToday ? prev : dayjs(freshToday)));
      }
    }
    prevActiveRef.current = active;
  }, [active, dayStartHour, hookLogicalToday]);

  useEffect(() => {
    if (!hasUserChangedDateRef.current) {
      setSelectedDate((prev) => (prev.format('YYYY-MM-DD') === logicalTodayStr ? prev : dayjs(logicalTodayStr)));
    }
  }, [logicalTodayStr]);

  const mountedRef = useRef(true);
  const habitsSeqRef = useRef(0);
  const recordsSeqRef = useRef(0);
  const settingsSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchData = useCallback(async (showLoading = true) => {
    const habitsSeq = ++habitsSeqRef.current;
    const recordsSeq = ++recordsSeqRef.current;
    const settingsSeq = ++settingsSeqRef.current;
    if (showLoading) {
      setLoading(true);
    }
    try {
      const db = await getDB();
      if (!mountedRef.current) return;
      if (habitsSeq === habitsSeqRef.current) setHabits(db.habits || []);
      if (recordsSeq === recordsSeqRef.current) setRecords(db.habitRecords || []);
      if (settingsSeq === settingsSeqRef.current) applyScheduleSettings(db.settings?.schedule);
    } catch (error) {
      if (!mountedRef.current) return;
      console.error('Failed to load habits:', error);
      message.error('加载习惯数据失败');
    } finally {
      if (showLoading && mountedRef.current) {
        setLoading(false);
      }
    }
  }, [applyScheduleSettings, message]);

  useEffect(() => {
    void fetchData(true);
  }, [fetchData]);

  useEffect(() => {
    const applyDbUpdate = (key?: keyof DBData | 'all', value?: unknown) => {
      if (!key) return;
      if (key === 'all') {
        if (value && typeof value === 'object') {
          const snapshot = value as Partial<DBData>;
          if (Array.isArray(snapshot.habits)) {
            habitsSeqRef.current += 1;
            setHabits(snapshot.habits);
          }
          if (Array.isArray(snapshot.habitRecords)) {
            recordsSeqRef.current += 1;
            setRecords(snapshot.habitRecords);
          }
          if (snapshot.settings && typeof snapshot.settings === 'object') {
            settingsSeqRef.current += 1;
            applyScheduleSettings((snapshot.settings as AppSettings).schedule);
          }
        } else {
          void fetchData(false);
        }
        return;
      }
      if (key === 'habits') {
        if (Array.isArray(value)) {
          habitsSeqRef.current += 1;
          setHabits(value as Habit[]);
        } else {
          void fetchData(false);
        }
        return;
      }
      if (key === 'habitRecords') {
        if (Array.isArray(value)) {
          recordsSeqRef.current += 1;
          setRecords(value as HabitRecord[]);
        } else {
          void fetchData(false);
        }
        return;
      }
      if (key === 'settings') {
        if (value && typeof value === 'object') {
          settingsSeqRef.current += 1;
          applyScheduleSettings((value as AppSettings).schedule);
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

    return () => {
      window.removeEventListener(DB_UPDATED_EVENT, handler as EventListener);
    };
  }, [applyScheduleSettings, fetchData]);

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

  const isHabitDue = useCallback(
    (habit: Habit, date: Dayjs) => isHabitDueOnDate(habit, date, dayStartHour),
    [dayStartHour],
  );

  const isHabitDueForStats = useCallback(
    (habit: Habit, date: Dayjs) => {
      const activeRecord = findActiveHabitRecord(records, habit.id, date.format('YYYY-MM-DD'));
      return isHabitDueOnDate(habit, date, dayStartHour, {
        respectCreatedAt: true,
        hasRecord: Boolean(activeRecord && (activeRecord.completed || activeRecord.value > 0)),
      });
    },
    [dayStartHour, records],
  );

  const getRecord = useCallback(
    (habitId: string, date: Dayjs) => findActiveHabitRecord(records, habitId, date.format('YYYY-MM-DD')),
    [records],
  );

  const calculateStreak = useCallback((habitId: string) => {
    const habit = visibleHabits.find((item) => item.id === habitId);
    if (!habit) return 0;
    return calculateHabitStreak(habit, records, logicalTodayStr, dayStartHour);
  }, [visibleHabits, records, logicalTodayStr, dayStartHour]);

  const handleDateChange = useCallback((date: Dayjs) => {
    const currentLogicalToday = dayjs(logicalTodayStr);
    const normalized = date.startOf('day');
    const clamped = normalized.isAfter(currentLogicalToday, 'day') ? currentLogicalToday : normalized;
    hasUserChangedDateRef.current = !clamped.isSame(currentLogicalToday, 'day');
    setSelectedDate(clamped);
  }, [logicalTodayStr]);

  const handleCheckIn = async (habit: Habit, value?: number, date?: Dayjs) => {
    // 七天点阵可点本周期任意排期日（过去/今天）；缺省仍写选中日。
    const currentLogicalToday = dayjs(logicalTodayStr);
    const targetDate = (date ?? selectedDate).startOf('day');
    if (targetDate.isAfter(currentLogicalToday, 'day')) {
      message.warning('未来日期不可打卡');
      return;
    }
    if (!isHabitDue(habit, targetDate)) {
      message.info('休息日无需打卡');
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
      const effectiveGoal =
        habit.type === 'boolean' || typeof habit.goal !== 'number' || !Number.isFinite(habit.goal) || habit.goal < 0.01
          ? 1
          : habit.goal;
      const nextValue = value ?? (existingRecord?.completed ? 0 : effectiveGoal);
      const result = await upsertHabitRecord({
        id: existingRecord?.id,
        habitId: habit.id,
        date: dateStr,
        value: nextValue,
      });
      recordsSeqRef.current += 1;
      setRecords(result.records);
      if (result.record.completed) {
        showPcToast(`已完成「${habit.title}」打卡`);
      } else if (result.record.value > 0) {
        showPcToast(`已记录「${habit.title}」进度`);
      } else {
        showPcToast(`已取消「${habit.title}」打卡`);
      }
    } catch (error) {
      console.error('Failed to check in habit:', error);
      message.error('打卡保存失败，请重试');
    } finally {
      pendingCheckInsRef.current.delete(pendingKey);
      setPendingCheckInKeys(new Set(pendingCheckInsRef.current));
    }
  };

  const handleDeleteHabit = async (habit: Habit) => {
    if (deletingHabitIdsRef.current.has(habit.id)) return;
    deletingHabitIdsRef.current.add(habit.id);
    setDeletingHabitIds(new Set(deletingHabitIdsRef.current));
    try {
      const result = await archiveHabit(habit.id);
      if (result.habits) {
        habitsSeqRef.current += 1;
        setHabits(result.habits);
      }
      if (selectedStatsHabitId === habit.id) {
        setStatsVisible(false);
        setSelectedStatsHabitId(null);
      }
      if (editingHabit?.id === habit.id) {
        setIsFormVisible(false);
        setEditingHabit(null);
      }
      if (result.changed) {
        showPcToast(`已删除习惯「${habit.title}」`);
      }
    } catch (error) {
      console.error('Failed to archive habit:', error);
      message.error('删除习惯失败，请重试');
    } finally {
      deletingHabitIdsRef.current.delete(habit.id);
      setDeletingHabitIds(new Set(deletingHabitIdsRef.current));
    }
  };

  const handleSaveHabit = async (habitData: Partial<Habit> & { id?: string }) => {
    const nowIso = new Date().toISOString();
    const existingHabit = habitData.id ? habits.find((habit) => habit.id === habitData.id) : undefined;
    const resolvedStartDate = habitData.startDate
      ?? existingHabit?.startDate
      ?? (habitData.frequency?.type === 'custom' ? logicalTodayStr : undefined);
    const nextHabit: Habit = existingHabit
      ? {
          ...existingHabit,
          ...habitData,
          ...(resolvedStartDate ? { startDate: resolvedStartDate } : {}),
          updatedAt: nowIso,
          deletedAt: existingHabit.deletedAt ?? null,
        }
      : {
          ...(habitData as Habit),
          id: uuidv4(),
          startDate: habitData.startDate ?? logicalTodayStr,
          createdAt: nowIso,
          updatedAt: nowIso,
          deletedAt: null,
          archived: false,
        };
    try {
      const result = await saveHabit(nextHabit, nowIso, existingHabit ? { rejectIfDeleted: true } : undefined);
      habitsSeqRef.current += 1;
      setHabits(result.habits);
      if (result.records) {
        recordsSeqRef.current += 1;
        setRecords(result.records);
      }
      setIsFormVisible(false);
      setEditingHabit(null);
      showPcToast(existingHabit ? '已更新习惯' : '已添加习惯');
    } catch (error) {
      console.error('Failed to save habit:', error);
      message.error(existingHabit ? '该习惯可能已删除或归档，保存失败' : '保存习惯失败，请重试');
      throw error;
    }
  };

  const statsCalendarLocale = useMemo(() => ({
    ...zhCN,
    Calendar: zhCN.Calendar ? { ...zhCN.Calendar } : undefined,
    DatePicker: zhCN.DatePicker ? { ...zhCN.DatePicker } : undefined,
  }), []);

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
        logicalTodayStr={logicalTodayStr}
        dayStartHour={dayStartHour}
        startOfWeek={startOfWeek}
        active={active}
        pendingCheckInKeys={pendingCheckInKeys}
        deletingHabitIds={deletingHabitIds}
        activeTab={activeTab}
        onTabChange={setActiveTab}
        onDateChange={handleDateChange}
        onCheckIn={handleCheckIn}
        onViewStats={(habit) => {
          setSelectedStatsHabitId(habit.id);
          setStatsMonth(selectedDate.startOf('month'));
          setStatsVisible(true);
        }}
        onStartFocus={(habit) => {
          if (focusActive) {
            message.warning({ key: 'habit-focus-active', content: '请先结束当前专注' });
            return;
          }
          if (startingFocusRef.current) return;
          startingFocusRef.current = true;
          window.setTimeout(() => {
            startingFocusRef.current = false;
          }, 500);
          window.dispatchEvent(new CustomEvent('start-focus-habit', { detail: habit }));
        }}
        onAddHabit={() => { setEditingHabit(null); setIsFormVisible(true); }}
        onEditHabit={(habit) => { setEditingHabit(habit); setIsFormVisible(true); }}
        onDeleteHabit={handleDeleteHabit}
        getRecord={getRecord}
        calculateStreak={calculateStreak}
        isHabitDue={isHabitDue}
        isHabitDueForStats={isHabitDueForStats}
        focusActive={focusActive}
        railNode={railNode}
        railVisible={railVisible}
      />

      <HabitForm
        visible={isFormVisible}
        onCancel={() => { setIsFormVisible(false); setEditingHabit(null); }}
        onSave={handleSaveHabit}
        initialValues={editingHabit}
        logicalTodayStr={logicalTodayStr}
        dayStartHour={dayStartHour}
      />

      {selectedStatsHabit ? (() => {
        const canGoNextStatsMonth = statsMonth.isBefore(logicalToday.startOf('month'), 'month');
        const statsAccent = selectedStatsHabit.color || 'var(--lm-paper-accent)';
        return (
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
            <div className="habit-stats-section-head">
              <span>打卡日历</span>
              <div className="habit-stats-month-nav">
                <DSGhostButton
                  size="sm"
                  iconOnly
                  icon="chevron-left"
                  aria-label="统计上个月"
                  onClick={() => setStatsMonth((prev) => prev.subtract(1, 'month'))}
                />
                <span className="habit-stats-month-label">{statsMonth.format('YYYY年M月')}</span>
                <DSGhostButton
                  size="sm"
                  iconOnly
                  icon="chevron-right"
                  aria-label="统计下个月"
                  disabled={!canGoNextStatsMonth}
                  onClick={() => {
                    if (!canGoNextStatsMonth) return;
                    const nextMonth = statsMonth.add(1, 'month');
                    setStatsMonth(nextMonth.isAfter(logicalToday, 'month') ? logicalToday.startOf('month') : nextMonth);
                  }}
                />
              </div>
            </div>
            <ConfigProvider locale={statsCalendarLocale}>
              <Calendar
                key={`habit-stats-calendar-${startOfWeek}`}
                fullscreen={false}
                headerRender={() => null}
                value={statsMonth}
                disabledDate={(date) => date.isAfter(logicalToday, 'day')}
                onSelect={(date) => setStatsMonth(date.startOf('month'))}
                fullCellRender={(date) => {
                  const dayRecord = getRecord(selectedStatsHabit.id, date);
                  const done = Boolean(dayRecord?.completed);
                  const partial = Boolean(dayRecord && !dayRecord.completed && dayRecord.value > 0);
                  const isToday = date.isSame(logicalToday, 'day');
                  const isOutside = !date.isSame(statsMonth, 'month');
                  const isFuture = date.isAfter(logicalToday, 'day');
                  return (
                    <div
                      className={`habit-stats-day${done ? ' is-done' : ''}${partial ? ' is-partial' : ''}${isToday ? ' is-today' : ''}${isOutside ? ' is-outside-month' : ''}${isFuture ? ' is-future' : ''}`}
                      data-done={done ? 'true' : 'false'}
                      style={{ '--habit-stats-accent': statsAccent } as React.CSSProperties}
                    >
                      {date.date()}
                    </div>
                  );
                }}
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
        );
      })() : null}
    </div>
  );
};

export default HabitTracker;

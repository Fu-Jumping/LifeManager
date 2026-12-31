import React, { useCallback, useEffect, useRef, useState } from 'react';
import { InputNumber, Slider, Row, Col } from 'antd';
import dayjs from 'dayjs';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import {
  addWaterIntake,
  setDailyWaterAmount,
  setWaterGoal,
  softDeleteWaterIntake,
} from '../../../commands/wellness';
import {
  DEFAULT_WATER_GOAL_ML,
  MAX_WATER_GOAL_ML,
  MIN_WATER_GOAL_ML,
  normalizeDailyWaterRecord,
  normalizeWaterAmount,
  resolvePositiveWaterGoal,
  WaterDailyLimitExceededError,
} from '../../../commands/waterModel';
import { formatLogicalDate } from '../../../utils/logicalDate';
import { updateUserSettings } from '../../../commands/settings';
import { useLogicalToday } from '../../../hooks/useLogicalToday';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import { findWaterRecordForDate } from '../../../services/wellnessTrends';
import { isSoftDeleted } from '../../../utils/syncFilters';
import type { DailyWater } from '../../../types';
import { PaperModal } from '../../../components/paper';
import { DSButton } from '../../../components/design-system';
import { useTransientScrollbar } from '../../../hooks/useTransientScrollbar';
import { useHealthToast } from '../../HealthRecord/components/HealthToastContext';
import waterCupAsset from '../../../assets/home-v1/cards/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG4.png';

/* 饮水面板（原型 .diet-side-surface / .water-*，14285-14490 + JS 32463-32487）。
   目标循环钮（1500/2000/2500/3000，写真实设置与当日目标）+「自定义」入口保留 PaperModal 任意值
   （决策 H-5）；水杯网格点击置量；四格快捷（+200/+350/+500/撤回）；逐笔列表收归饮水舱内并保留删除。
   撤回 = 软删最近一笔真实 intake（决策 H-6：撤销位仅用于饮水撤回场景）。 */

const WATER_CUP_ML = 200;
const WATER_GOAL_PRESETS = [1500, 2000, 2500, 3000];
const MAX_WATER_CUPS_DISPLAY = 30;

interface WaterTrackerProps {
  date: string;
  todayText?: string;
  dayStartHour?: number;
}

const buildEmptyWaterRecord = (date: string, goal: number): DailyWater => normalizeDailyWaterRecord(
  {
    date,
    goal: resolvePositiveWaterGoal(goal),
    intakes: [],
  },
  resolvePositiveWaterGoal(goal),
);

const resolveDbWaterState = (
  db: Awaited<ReturnType<typeof getDB>>,
  targetDate: string,
) => {
  const settingGoal = resolvePositiveWaterGoal(db.settings?.diet?.dailyWaterGoal);
  const recordInDb = findWaterRecordForDate(db.waterRecords, targetDate);
  const record = recordInDb
    ? normalizeDailyWaterRecord(recordInDb, settingGoal)
    : buildEmptyWaterRecord(targetDate, settingGoal);
  return {
    settingGoal,
    recordInDb,
    record,
  };
};

const sortActiveIntakesDesc = (record: DailyWater) =>
  [...(record.intakes || [])]
    .filter((intake) => !isSoftDeleted(intake.deletedAt))
    .sort(
      (left, right) =>
        right.createdAt.localeCompare(left.createdAt)
        || right.intakeId.localeCompare(left.intakeId),
    );

const WaterTracker: React.FC<WaterTrackerProps> = ({
  date,
  todayText: todayTextProp,
  dayStartHour: dayStartHourProp,
}) => {
  const waterRecordCacheRef = useRef<Map<string, DailyWater>>(new Map());
  const [waterRecord, setWaterRecord] = useState<DailyWater>(() => (
    buildEmptyWaterRecord(date, DEFAULT_WATER_GOAL_ML)
  ));
  const [loadedDate, setLoadedDate] = useState<string | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [isGoalModalVisible, setIsGoalModalVisible] = useState(false);
  const [targetGoal, setTargetGoal] = useState<number | null>(DEFAULT_WATER_GOAL_ML);
  const [goalError, setGoalError] = useState<string | null>(null);
  const [savingGoal, setSavingGoal] = useState(false);
  const [dbDayStartHour, setDbDayStartHour] = useState(0);
  const { showToast } = useHealthToast();
  const intakeScrollbar = useTransientScrollbar();

  const effectiveDayStartHour = dayStartHourProp ?? dbDayStartHour;
  const hookTodayText = useLogicalToday(effectiveDayStartHour, { enabled: !todayTextProp });
  const computedTodayText = React.useMemo(() => {
    void hookTodayText;
    return formatLogicalDate(undefined, effectiveDayStartHour);
  }, [effectiveDayStartHour, hookTodayText]);
  const resolvedTodayText = todayTextProp ?? computedTodayText;
  const resolvedTodayTextRef = useRef(resolvedTodayText);
  resolvedTodayTextRef.current = resolvedTodayText;

  const isMountedRef = useRef(true);
  const activeDateRef = useRef(date);
  activeDateRef.current = date;
  const loadedDateRef = useRef<string | null>(loadedDate);
  const latestFetchSeqRef = useRef(0);
  const latestWaterRecordRef = useRef<DailyWater>(waterRecord);
  const waterMutationQueueRef = useRef<Promise<void>>(Promise.resolve());
  const activeLocalMutationCountRef = useRef(0);
  const pendingRefetchAfterMutationRef = useRef(false);
  const pendingCacheResetAfterMutationRef = useRef(false);
  const fetchWaterRef = useRef<() => Promise<void>>(async () => {});
  const goalChangeSeqRef = useRef(0);
  const savingGoalRef = useRef(false);
  const deletingIntakeIdsRef = useRef<Set<string>>(new Set());

  fetchWaterRef.current = () => fetchWater();

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const isDateReady = useCallback((targetDate: string) => (
    activeDateRef.current === targetDate
    && loadedDateRef.current === targetDate
    && latestWaterRecordRef.current.date === targetDate
  ), []);

  const getLoadedRecordSnapshot = useCallback((targetDate: string): DailyWater | null => {
    if (
      activeDateRef.current === targetDate
      && loadedDateRef.current === targetDate
      && latestWaterRecordRef.current.date === targetDate
    ) {
      return latestWaterRecordRef.current;
    }
    return waterRecordCacheRef.current.get(targetDate) ?? null;
  }, []);

  const enqueueWaterMutation = useCallback((task: () => Promise<void>) => {
    activeLocalMutationCountRef.current += 1;
    const run = waterMutationQueueRef.current
      .then(task, task)
      .finally(() => {
        activeLocalMutationCountRef.current = Math.max(0, activeLocalMutationCountRef.current - 1);
        if (activeLocalMutationCountRef.current === 0 && isMountedRef.current) {
          const needsCacheReset = pendingCacheResetAfterMutationRef.current;
          const needsRefetch = (
            pendingRefetchAfterMutationRef.current
            || needsCacheReset
            || loadedDateRef.current !== activeDateRef.current
          );
          if (needsRefetch) {
            pendingRefetchAfterMutationRef.current = false;
            pendingCacheResetAfterMutationRef.current = false;
            if (needsCacheReset) {
              waterRecordCacheRef.current.clear();
              loadedDateRef.current = null;
            }
            void fetchWaterRef.current();
          }
        }
      });
    waterMutationQueueRef.current = run.catch(() => {});
    return run;
  }, []);

  const commitWaterRecord = useCallback((targetDate: string, nextRecord: DailyWater) => {
    waterRecordCacheRef.current.set(targetDate, nextRecord);
    if (isMountedRef.current && activeDateRef.current === targetDate) {
      latestWaterRecordRef.current = nextRecord;
      loadedDateRef.current = targetDate;
      setWaterRecord(nextRecord);
      setLoadedDate(targetDate);
      setLoadError(false);
    }
  }, []);

  const fetchWater = useCallback(async (isCancelled?: () => boolean) => {
    const requestId = ++latestFetchSeqRef.current;
    const targetDate = date;
    if (isMountedRef.current && activeDateRef.current === targetDate) {
      setLoadError(false);
    }
    try {
      const db = await getDB();
      if (
        !isMountedRef.current
        || isCancelled?.()
        || latestFetchSeqRef.current !== requestId
        || activeDateRef.current !== targetDate
      ) {
        return;
      }
      if (activeLocalMutationCountRef.current > 0) {
        pendingRefetchAfterMutationRef.current = true;
        return;
      }
      const { record: nextRecord } = resolveDbWaterState(db, targetDate);
      commitWaterRecord(targetDate, nextRecord);
      setDbDayStartHour(db.settings?.schedule?.dayStartHour ?? 0);
    } catch (error) {
      if (
        isMountedRef.current
        && !isCancelled?.()
        && latestFetchSeqRef.current === requestId
        && activeDateRef.current === targetDate
      ) {
        console.error('Failed to fetch water record:', error);
        if (loadedDateRef.current !== targetDate) {
          setLoadError(true);
        }
      }
    }
  }, [commitWaterRecord, date]);

  fetchWaterRef.current = () => fetchWater();

  useEffect(() => {
    let cancelled = false;
    const isCancelled = () => cancelled;
    const cachedRecord = waterRecordCacheRef.current.get(date);
    setLoadError(false);
    if (!savingGoalRef.current) {
      setIsGoalModalVisible(false);
      setGoalError(null);
    }
    if (cachedRecord) {
      latestWaterRecordRef.current = cachedRecord;
      loadedDateRef.current = date;
      setWaterRecord(cachedRecord);
      setLoadedDate(date);
    } else {
      const empty = buildEmptyWaterRecord(date, DEFAULT_WATER_GOAL_ML);
      latestWaterRecordRef.current = empty;
      loadedDateRef.current = null;
      setWaterRecord(empty);
      setLoadedDate(null);
    }

    void fetchWater(isCancelled);

    const handleDbUpdate = (event: Event) => {
      const detail = (event as CustomEvent).detail as { key?: string } | undefined;
      if (!detail || !detail.key || detail.key === 'waterRecords' || detail.key === 'settings') {
        if (activeLocalMutationCountRef.current > 0) {
          pendingRefetchAfterMutationRef.current = true;
          pendingCacheResetAfterMutationRef.current = true;
          return;
        }
        waterRecordCacheRef.current.clear();
        loadedDateRef.current = null;
        setLoadedDate(null);
        setLoadError(false);
        void fetchWater(isCancelled);
        return;
      }
    };

    window.addEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    return () => {
      cancelled = true;
      window.removeEventListener(DB_UPDATED_EVENT, handleDbUpdate);
    };
  }, [date, fetchWater]);

  const isToday = date === resolvedTodayText;
  const displayedRecord = waterRecord.date === date
    ? waterRecord
    : (waterRecordCacheRef.current.get(date) ?? buildEmptyWaterRecord(date, DEFAULT_WATER_GOAL_ML));
  const isHydrated = loadedDate === date && waterRecord.date === date;
  const loading = !isHydrated && !loadError;
  const controlsDisabled = !isHydrated;
  const goal = resolvePositiveWaterGoal(displayedRecord.goal);
  const amount = normalizeWaterAmount(displayedRecord.amount, 0);
  const rawPercent = Math.round((amount / goal) * 100);
  const reached = amount >= goal;
  const remainMl = Math.max(0, goal - amount);
  const remainCups = Math.ceil(remainMl / WATER_CUP_ML);
  const cupCount = Math.max(1, Math.ceil(goal / WATER_CUP_ML));
  const filledCups = amount >= goal ? cupCount : Math.min(cupCount, Math.round(amount / WATER_CUP_ML));
  const renderedCupCount = Math.min(MAX_WATER_CUPS_DISPLAY, cupCount);

  const activeIntakes = sortActiveIntakesDesc(displayedRecord);

  const performAddWater = async (targetDate: string, nextAmount: number, label?: string) => {
    const db = await getDB();
    const { settingGoal, recordInDb, record: dbRecord } = resolveDbWaterState(db, targetDate);
    const currentSnapshot = getLoadedRecordSnapshot(targetDate) ?? dbRecord;
    const defaultGoal = recordInDb
      ? resolvePositiveWaterGoal(recordInDb.goal, settingGoal)
      : resolvePositiveWaterGoal(db.settings?.diet?.dailyWaterGoal, currentSnapshot.goal);
    const { record } = await addWaterIntake(
      {
        date: targetDate,
        amount: nextAmount,
        time: dayjs().format('HH:mm'),
      },
      {
        defaultGoal,
      },
    );

    if (activeDateRef.current === targetDate) {
      latestFetchSeqRef.current += 1;
    }
    commitWaterRecord(targetDate, record);
    showToast(label ?? `已记录 +${nextAmount} mL`);

    const reachedGoal = resolvePositiveWaterGoal(record.goal, defaultGoal);
    if (currentSnapshot.amount < reachedGoal && record.amount >= reachedGoal) {
      showToast(targetDate === resolvedTodayTextRef.current ? '今日饮水已达标' : '当日饮水已达标');
    }
  };

  const addWater = (nextAmount: number, label?: string) => {
    const targetDate = date;
    if (!isDateReady(targetDate)) {
      return Promise.resolve();
    }
    return enqueueWaterMutation(async () => {
      try {
        await performAddWater(targetDate, nextAmount, label);
      } catch (error) {
        if (error instanceof WaterDailyLimitExceededError) {
          showToast(error.message);
        } else {
          console.error(error);
          showToast('记录失败');
        }
      }
    });
  };

  const applyWaterGoal = (
    nextGoal: number,
    viaPreset: boolean,
    capturedSeq = ++goalChangeSeqRef.current,
    previousSnapshotOverride?: DailyWater,
  ) => {
    const targetDate = date;
    if (!isDateReady(targetDate)) {
      return Promise.resolve();
    }
    if (
      !viaPreset
      && (!Number.isFinite(nextGoal) || nextGoal < MIN_WATER_GOAL_ML || nextGoal > MAX_WATER_GOAL_ML)
    ) {
      setGoalError(`请输入 ${MIN_WATER_GOAL_ML} ~ ${MAX_WATER_GOAL_ML} mL 之间的饮水目标`);
      return Promise.resolve();
    }
    setGoalError(null);
    const safeGoal = resolvePositiveWaterGoal(Math.round(nextGoal), goal);
    if (!viaPreset) {
      if (savingGoalRef.current) return Promise.resolve();
      savingGoalRef.current = true;
      setSavingGoal(true);
    }
    return enqueueWaterMutation(async () => {
      let rollbackSnapshot =
        previousSnapshotOverride
        ?? getLoadedRecordSnapshot(targetDate)
        ?? buildEmptyWaterRecord(targetDate, goal);
      try {
        const db = await getDB();
        const { recordInDb, record: dbRecord } = resolveDbWaterState(db, targetDate);
        rollbackSnapshot = dbRecord;
        const isHistoricalDate = targetDate !== resolvedTodayTextRef.current;
        let nextRecord: DailyWater;

        if (isHistoricalDate) {
          const { record } = await setWaterGoal(
            {
              date: targetDate,
              goal: safeGoal,
            },
            {
              defaultGoal: safeGoal,
            },
          );
          nextRecord = record;
          waterRecordCacheRef.current.clear();
        } else if (recordInDb) {
          const { record } = await setWaterGoal(
            {
              date: targetDate,
              goal: safeGoal,
            },
            {
              defaultGoal: safeGoal,
            },
          );
          try {
            await updateUserSettings({
              diet: {
                dailyWaterGoal: safeGoal,
              },
            });
          } catch (settingsError) {
            await setWaterGoal(
              {
                date: targetDate,
                goal: rollbackSnapshot.goal,
              },
              {
                defaultGoal: rollbackSnapshot.goal,
              },
            ).catch(() => {});
            throw settingsError;
          }
          nextRecord = record;
          waterRecordCacheRef.current.clear();
        } else {
          await updateUserSettings({
            diet: {
              dailyWaterGoal: safeGoal,
            },
          });
          waterRecordCacheRef.current.clear();
          nextRecord = normalizeDailyWaterRecord(
            {
              ...rollbackSnapshot,
              goal: safeGoal,
              goalUpdatedAt: new Date().toISOString(),
            },
            safeGoal,
          );
        }

        if (activeDateRef.current === targetDate) {
          latestFetchSeqRef.current += 1;
        }
        if (goalChangeSeqRef.current === capturedSeq) {
          commitWaterRecord(targetDate, nextRecord);
        }

        if (isMountedRef.current) {
          showToast(
            isHistoricalDate
              ? `当日饮水目标已调整为 ${safeGoal} mL`
              : `每日饮水目标已调整为 ${safeGoal} mL`,
          );
          if (!viaPreset) {
            setIsGoalModalVisible(false);
          }
          if (activeDateRef.current === targetDate && goalChangeSeqRef.current === capturedSeq) {
            void fetchWater();
          }
        }
      } catch (error) {
        console.error(error);
        if (isMountedRef.current) {
          showToast('更新失败');
        }
        if (activeDateRef.current === targetDate && goalChangeSeqRef.current === capturedSeq) {
          commitWaterRecord(targetDate, rollbackSnapshot);
        }
      } finally {
        if (!viaPreset) {
          savingGoalRef.current = false;
          if (isMountedRef.current) {
            setSavingGoal(false);
          }
        }
      }
    });
  };

  const handleSaveCustomGoal = () => {
    if (!isDateReady(date)) return;
    if (savingGoalRef.current || savingGoal) return;
    if (
      targetGoal === null
      || !Number.isFinite(targetGoal)
      || targetGoal < MIN_WATER_GOAL_ML
      || targetGoal > MAX_WATER_GOAL_ML
    ) {
      setGoalError(`请输入 ${MIN_WATER_GOAL_ML} ~ ${MAX_WATER_GOAL_ML} mL 之间的饮水目标`);
      return;
    }
    setGoalError(null);
    const capturedSeq = ++goalChangeSeqRef.current;
    const preMutationSnapshot = getLoadedRecordSnapshot(date) ?? latestWaterRecordRef.current;
    void applyWaterGoal(targetGoal, false, capturedSeq, preMutationSnapshot);
  };

  const cycleWaterGoal = () => {
    if (!isDateReady(date)) return;
    const capturedSeq = ++goalChangeSeqRef.current;
    const preMutationSnapshot = getLoadedRecordSnapshot(date) ?? latestWaterRecordRef.current;
    const latestGoal = resolvePositiveWaterGoal(preMutationSnapshot.goal);
    const index = WATER_GOAL_PRESETS.indexOf(latestGoal);
    const nextGoal = WATER_GOAL_PRESETS[(index + 1) % WATER_GOAL_PRESETS.length] ?? WATER_GOAL_PRESETS[0];
    const optimistic = { ...preMutationSnapshot, goal: nextGoal };
    latestWaterRecordRef.current = optimistic;
    setWaterRecord(optimistic);
    void applyWaterGoal(nextGoal, true, capturedSeq, preMutationSnapshot);
  };

  /** 水杯点击置量（原型 JS 32471-32477）：第 N 杯置到 N×200；已达当前杯时回退一杯（含第 1 杯归零），超额时由原子命令一次对齐。 */
  const setCupAmount = (targetMl: number) => {
    const targetDate = date;
    if (!isDateReady(targetDate)) {
      return Promise.resolve();
    }
    return enqueueWaterMutation(async () => {
      let isDecrease = false;
      try {
        const db = await getDB();
        const { settingGoal, recordInDb, record: dbRecord } = resolveDbWaterState(db, targetDate);
        const current = getLoadedRecordSnapshot(targetDate) ?? dbRecord;
        const currentAmount = normalizeWaterAmount(current.amount, 0);
        const defaultGoal = recordInDb
          ? resolvePositiveWaterGoal(recordInDb.goal, settingGoal)
          : resolvePositiveWaterGoal(db.settings?.diet?.dailyWaterGoal, current.goal);
        const currentCupCount = Math.max(1, Math.ceil(defaultGoal / WATER_CUP_ML));
        const cupIndex = Math.max(1, Math.ceil(targetMl / WATER_CUP_ML));
        const currentFilledCups = currentAmount >= defaultGoal
          ? currentCupCount
          : Math.min(currentCupCount, Math.round(currentAmount / WATER_CUP_ML));
        const isClickingTopLitCup =
          currentAmount === targetMl
          || (
            cupIndex === currentFilledCups
            && currentAmount > (cupIndex - 1) * WATER_CUP_ML
            && currentAmount <= targetMl
          );
        const effectiveTarget = isClickingTopLitCup
          ? Math.max(0, (cupIndex - 1) * WATER_CUP_ML)
          : normalizeWaterAmount(targetMl, 0);

        if (currentAmount === effectiveTarget) return;
        isDecrease = effectiveTarget < currentAmount;

        const { changed, record } = await setDailyWaterAmount(
          targetDate,
          effectiveTarget,
          {
            defaultGoal,
            time: dayjs().format('HH:mm'),
          },
        );
        if (!changed) return;

        if (activeDateRef.current === targetDate) {
          latestFetchSeqRef.current += 1;
        }
        commitWaterRecord(targetDate, record);
        if (!isMountedRef.current) return;
        if (effectiveTarget > currentAmount) {
          showToast(`已置水量到 ${record.amount} mL`);
          const reachedGoal = resolvePositiveWaterGoal(record.goal, defaultGoal);
          if (currentAmount < reachedGoal && record.amount >= reachedGoal) {
            showToast(targetDate === resolvedTodayTextRef.current ? '今日饮水已达标' : '当日饮水已达标');
          }
        } else {
          showToast(`已回退水量到 ${record.amount} mL`);
        }
      } catch (error) {
        console.error(error);
        if (!isMountedRef.current) return;
        if (error instanceof WaterDailyLimitExceededError) {
          showToast(error.message);
          return;
        }
        showToast(isDecrease ? '撤回失败' : '更新饮水量失败');
      }
    });
  };

  /** 撤回最近一笔真实饮水记录（既有 softDeleteWaterIntake 能力）。 */
  const undoLatestIntake = () => {
    const targetDate = date;
    if (!isDateReady(targetDate)) {
      return Promise.resolve();
    }
    return enqueueWaterMutation(async () => {
      try {
        const db = await getDB();
        const { settingGoal, recordInDb, record: dbRecord } = resolveDbWaterState(db, targetDate);
        const current = getLoadedRecordSnapshot(targetDate) ?? dbRecord;
        const newestIntake = sortActiveIntakesDesc(current)[0];
        if (!newestIntake) return;
        const defaultGoal = recordInDb
          ? resolvePositiveWaterGoal(recordInDb.goal, settingGoal)
          : resolvePositiveWaterGoal(db.settings?.diet?.dailyWaterGoal, current.goal);
        const { changed, record } = await softDeleteWaterIntake(
          {
            date: targetDate,
            intakeId: newestIntake.intakeId,
          },
          {
            defaultGoal,
          },
        );
        if (!changed) {
          showToast('这条饮水记录已不存在');
          return;
        }
        if (activeDateRef.current === targetDate) {
          latestFetchSeqRef.current += 1;
        }
        commitWaterRecord(targetDate, record);
        showToast(`已撤回 ${newestIntake.amount} mL 饮水记录`);
      } catch (error) {
        console.error(error);
        showToast('撤回失败');
      }
    });
  };

  return (
    <>
      <aside
        className={`diet-side-surface${reached ? ' is-reached' : ''}`}
        data-testid="water-tracker"
        aria-label="饮水记录"
        aria-busy={loading}
        data-water-hydrated={isHydrated ? 'true' : 'false'}
        data-water-percent-raw={rawPercent}
      >
        <header className="section-head">
          <div className="section-head__title">
            <img className="board-glyph" src={waterCupAsset} alt="" />
            <h3>{isToday ? '今日饮水' : '当日饮水'}</h3>
          </div>
          <div className="water-head-meta">
            <button
              type="button"
              className="water-goal-btn"
              data-testid="water-goal-cycle"
              title="点击切换每日饮水目标"
              disabled={controlsDisabled}
              onClick={cycleWaterGoal}
            >
              目标 {goal} mL ↻
            </button>
            <button
              type="button"
              className="water-goal-btn"
              data-testid="water-goal-settings"
              disabled={controlsDisabled}
              onClick={() => {
                if (!isDateReady(date)) return;
                setGoalError(null);
                setTargetGoal(goal);
                setIsGoalModalVisible(true);
              }}
            >
              自定义
            </button>
            <span className={`water-pct-inline${reached ? ' is-done' : ''}`} data-testid="water-percent-text">
              {reached ? '已达标' : `${rawPercent}%`}
            </span>
          </div>
        </header>

        <div className="water-figure">
          <div className="water-figure__main">
            <strong className="water-figure__now">{amount}</strong>
            <span className="water-figure__goal">/ {goal} mL</span>
          </div>
          <span className="water-figure__cups">{filledCups} / {cupCount} 杯</span>
        </div>

        <div
          className="water-bar"
          role="progressbar"
          aria-label="饮水进度"
          aria-valuemin={0}
          aria-valuemax={goal}
          aria-valuenow={amount}
          aria-valuetext={`${amount} / ${goal} mL（${rawPercent}%）`}
        >
          <span style={{ inlineSize: `${Math.min(100, Math.max(0, rawPercent))}%` }} />
        </div>

        <p className="water-hint">
          {reached
            ? `已完成${isToday ? '今日' : '当日'}补水目标${rawPercent > 100 ? `（${rawPercent}%）` : ''}，保持均匀小口喝水节奏即可。`
            : `距目标还差 ${remainMl} mL（约 ${remainCups} 杯），点下方水杯或快捷按钮即可补记。`}
        </p>

        <div className="water-cups" data-testid="water-cups">
          {Array.from({ length: renderedCupCount }, (_, index) => {
            const cupTargetMl = Math.min(goal, (index + 1) * WATER_CUP_ML);
            return (
              <button
                key={index + 1}
                type="button"
                className={`water-cup${index < filledCups ? ' is-filled' : ''}`}
                data-cup={index + 1}
                disabled={controlsDisabled}
                aria-pressed={index < filledCups}
                aria-label={`第 ${index + 1} 杯，共 ${cupTargetMl} 毫升`}
                title={`第 ${index + 1} 杯 · ${cupTargetMl} mL`}
                onClick={() => void setCupAmount(cupTargetMl)}
              >
                <img src={waterCupAsset} alt="" />
              </button>
            );
          })}
        </div>

        <div className="water-actions" role="group" aria-label="快速补水">
          <button type="button" className="water-seg-btn" data-testid="water-quick-200" disabled={controlsDisabled} onClick={() => void addWater(200)}>+200 mL</button>
          <button type="button" className="water-seg-btn" data-testid="water-quick-350" disabled={controlsDisabled} onClick={() => void addWater(350)}>+350 mL</button>
          <button type="button" className="water-seg-btn" data-testid="water-quick-500" disabled={controlsDisabled} onClick={() => void addWater(500)}>+500 mL</button>
          <button
            type="button"
            className="water-seg-btn"
            data-testid="water-undo"
            disabled={controlsDisabled || activeIntakes.length === 0}
            onClick={() => void undoLatestIntake()}
          >
            撤回
          </button>
        </div>

        {/* 逐笔饮水记录收归饮水舱内部，与左侧饮食流形成清晰的“左吃右喝”职责边界。 */}
        <section className="water-intake-panel" aria-label="逐笔饮水记录">
          {!isHydrated ? null : (
            <header className="section-head water-intake-panel__head">
              <div className="section-head__title">
                <h3>{isToday ? '今日饮水记录' : '当日饮水记录'}</h3>
              </div>
              <div className="section-head__meta">共 {activeIntakes.length} 次</div>
            </header>
          )}

          <div
            data-testid="water-intake-scroll"
            data-record-count={isHydrated ? activeIntakes.length : 0}
            className={`water-intake-scroll ${intakeScrollbar.scrollbarClassName}`}
            onScroll={intakeScrollbar.handleScroll}
          >
            {!isHydrated ? (
              loadError ? (
                <div className="water-intake-note" data-testid="water-load-error">
                  <span>饮水记录加载失败，请重试。</span>{' '}
                  <button
                    type="button"
                    className="water-goal-btn"
                    data-testid="water-load-retry"
                    onClick={() => void fetchWater()}
                  >
                    重试
                  </button>
                </div>
              ) : (
                <span className="water-intake-note">正在同步饮水记录...</span>
              )
            ) : activeIntakes.length > 0 ? (
              <div className="water-intake-list">
                {activeIntakes.map((intake) => (
                  <div
                    key={intake.intakeId}
                    className="water-intake-item"
                  >
                    <span className="water-intake-item__time">{intake.time}</span>
                    <strong className="water-intake-item__amount">{intake.amount} mL</strong>
                    <button
                      type="button"
                      className="water-intake-item__delete"
                      data-testid={`water-intake-delete-${intake.intakeId}`}
                      aria-label={`删除 ${intake.time} 的 ${intake.amount} mL 记录`}
                      disabled={controlsDisabled}
                      onClick={() => {
                        const targetDate = date;
                        if (!isDateReady(targetDate)) return;
                        if (deletingIntakeIdsRef.current.has(intake.intakeId)) return;
                        deletingIntakeIdsRef.current.add(intake.intakeId);
                        void enqueueWaterMutation(async () => {
                          try {
                            const db = await getDB();
                            const { settingGoal, recordInDb, record: dbRecord } = resolveDbWaterState(db, targetDate);
                            const current = getLoadedRecordSnapshot(targetDate) ?? dbRecord;
                            const defaultGoal = recordInDb
                              ? resolvePositiveWaterGoal(recordInDb.goal, settingGoal)
                              : resolvePositiveWaterGoal(db.settings?.diet?.dailyWaterGoal, current.goal);
                            const { changed, record } = await softDeleteWaterIntake(
                              {
                                date: targetDate,
                                intakeId: intake.intakeId,
                              },
                              {
                                defaultGoal,
                              },
                            );
                            if (!changed) {
                              showToast('这条饮水记录已不存在');
                              return;
                            }
                            if (activeDateRef.current === targetDate) {
                              latestFetchSeqRef.current += 1;
                            }
                            commitWaterRecord(targetDate, record);
                            showToast('已撤销这次饮水记录');
                          } catch (error) {
                            console.error(error);
                            showToast('删除失败');
                          } finally {
                            deletingIntakeIdsRef.current.delete(intake.intakeId);
                          }
                        });
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <span className="water-intake-note">
                {isHydrated
                  ? (isToday ? '今天还没有记录饮水，先喝第一口吧。' : '当天还没有记录饮水，先喝第一口吧。')
                  : ''}
              </span>
            )}
          </div>
        </section>
      </aside>

      <PaperModal
        className="water-goal-paper-modal"
        title="设置每日饮水目标"
        open={isGoalModalVisible}
        subtitle={`${date} · 当前目标 ${goal} mL`}
        onClose={() => {
          if (!savingGoal) {
            setGoalError(null);
            setIsGoalModalVisible(false);
          }
        }}
        kind="form"
        size="compact"
        width={560}
        fixedFooter
        closeLabel="关闭饮水目标设置"
        dataTestId="water-goal-paper-modal"
        footer={[
          <DSButton
            key="cancel"
            mode="outlined"
            intent="solid"
            disabled={savingGoal}
            onClick={() => {
              setGoalError(null);
              setIsGoalModalVisible(false);
            }}
          >
            取消
          </DSButton>,
          <DSButton key="save" loading={savingGoal} disabled={controlsDisabled} onClick={handleSaveCustomGoal}>
            保存
          </DSButton>,
        ]}
      >
        <div className="paper-form-stack">
          <section className="paper-section-card">
            <Row gutter={16} align="middle">
              <Col span={16}>
                <Slider
                  min={MIN_WATER_GOAL_ML}
                  max={MAX_WATER_GOAL_ML}
                  step={100}
                  value={targetGoal ?? goal}
                  onChange={(value) => {
                    setGoalError(null);
                    setTargetGoal(value);
                  }}
                  marks={{ 1000: '1L', 2000: '2L', 3000: '3L', 4000: '4L' }}
                />
              </Col>
              <Col span={8}>
                <div className="water-goal-number">
                  <InputNumber
                    step={100}
                    precision={0}
                    status={goalError ? 'error' : undefined}
                    aria-label="每日饮水目标（mL）"
                    value={targetGoal}
                    onChange={(value) => {
                      setGoalError(null);
                      setTargetGoal(typeof value === 'number' && Number.isFinite(value) ? value : null);
                    }}
                    onPressEnter={(event) => {
                      if (isImeComposingEvent(event)) return;
                      handleSaveCustomGoal();
                    }}
                    style={{ width: '100%' }}
                  />
                  <span className="water-goal-number__unit">mL</span>
                </div>
              </Col>
            </Row>
            {goalError ? (
              <p
                role="alert"
                data-testid="water-goal-error"
                style={{
                  margin: '10px 0 0',
                  fontSize: 12.5,
                  color: 'var(--lm-paper-danger, #cf1322)',
                }}
              >
                {goalError}
              </p>
            ) : null}
          </section>
          <section className="paper-section-card">
            <p className="water-goal-modal__hint">建议成年人的每日饮水量在 2000 mL 到 2500 mL 之间。</p>
          </section>
        </div>
      </PaperModal>
    </>
  );
};

export default WaterTracker;

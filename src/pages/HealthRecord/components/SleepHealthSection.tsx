import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { saveSleepRecord } from '../../../commands/wellness';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import { DSButton, FigmaIcon } from '../../../components/design-system';
import { DB_UPDATED_EVENT, getDB } from '../../../services/db';
import {
  dedupeSleepRecordsByDate,
  resolveNetSleepDurationMinutes,
  summarizeSleepTrend,
} from '../../../services/wellnessTrends';
import { QUALITY_OPTIONS, WAKE_ENERGY_OPTIONS, SLEEP_TAGS } from '../../../components/Sleep/constants';
import SleepRecordModal from '../../../components/Sleep/SleepRecordModal';
import type { SleepRecord } from '../../../types';
import { isActiveSyncEntity } from '../../../utils/syncFilters';
import { parseHourMinute } from '../../../utils/logicalDate';
import {
  computeSleepKpis,
  fmtDur,
  fmtSpan,
  hasMainNightSleep,
  isNapOnlySleepRecord,
  minToHm,
  resolveNapMinutes,
  resolveSingleNapMinutes,
  resolveSleepWindow,
  SLEEP_CHART_SPAN,
  SLEEP_CHART_START,
  sleepChartPct,
  weekdayLabel,
} from './healthMetrics';
import boardSleepAsset from '../../../assets/home-v1/cards/imgImageDszeNxMpTIq2ALr6UadbQFi1COdkbG1.png';
import boardMoodAsset from '../../../assets/home-v1/cards/img1F970SmilingFaceWithHearts1024Px01021.png';
import boardSleepChartAsset from '../../../assets/decarding/sleep.png';
import SleepQuickAdjust, { type SleepQuickAdjustPatch } from './SleepQuickAdjust';
import { MAX_SLEEP_MEMO_LENGTH, sanitizeSleepMemo } from '../../../shared/sleepSanitize';
import { useHealthToast } from './HealthToastContext';
import { useHealthCsvImport } from './HealthCsvContext';
import {
  clearRendererDirty,
  markRendererDirty,
  trackInflightRendererFlush,
} from '../../../services/externalAgentLeaseState';

/* 睡眠作息主舞台（原型 .health-kpi-strip + .sleep-core + .sleep-chart + .sleep-empty，
   32601-33194）。KPI 4 格 + 昨夜睡眠快速调节（决策 H-1 双通道之一，另一通道为完整编辑弹窗）
   + 主观感受（五档滑块 / 全量 20 项归因 / 一句话备注）+ 节律图（7/14 天 + tooltip + 点选切日）
   + 空态两套文案。全部写真实 saveSleepRecord。 */

interface SleepHealthSectionProps {
  selectedDate: Dayjs;
  todayText?: string;
  onSelectDate?: (date: Dayjs) => void;
}

type SleepPatchInput =
  | (Partial<SleepRecord> & { duration?: number })
  | ((base: SleepRecord) => Partial<SleepRecord> & { duration?: number });

interface QueuedSleepPatch {
  targetId: string;
  targetDate: string;
  fallbackBase: SleepRecord;
  patchOrUpdater: SleepPatchInput;
  nowIso: string;
}

const CHART_Y_LINES: Array<[number, string]> = [
  [0, '21:00'],
  [25, '00:00'],
  [50, '03:00'],
  [75, '06:00'],
  [100, '09:00'],
];

const QUICK_RECORD_LATENCY_MINUTES = 15;
const QUICK_RECORD_MIN_NET_MINUTES = 60;
const QUICK_RECORD_MAX_DURATION_MINUTES = 1435;
const QUICK_RECORD_MAX_NET_MINUTES = QUICK_RECORD_MAX_DURATION_MINUTES - QUICK_RECORD_LATENCY_MINUTES;
const SLEEP_CHART_END = SLEEP_CHART_START + SLEEP_CHART_SPAN;
const COMMON_SLEEP_FACTOR_VALUES = new Set([
  'caffeine',
  'late_screen',
  'stress',
  'reading',
  'exercise',
  'meditation',
]);

const formatDuration = (minutes: number): string => fmtDur(minutes);
const formatTrendRangeLabel = (startDate: string, endDate: string): string =>
  `${startDate.slice(5).replace('-', '/')} – ${endDate.slice(5).replace('-', '/')}`;

const normalizeScore1To5 = (value: unknown): 1 | 2 | 3 | 4 | 5 | null => {
  if (typeof value !== 'number' || !Number.isFinite(value) || !Number.isInteger(value)) {
    return null;
  }
  if (value < 1 || value > 5) {
    return null;
  }
  return value as 1 | 2 | 3 | 4 | 5;
};

const SleepHealthSection: React.FC<SleepHealthSectionProps> = ({
  selectedDate,
  todayText,
  onSelectDate,
}) => {
  const { message } = App.useApp();
  const { showToast } = useHealthToast();
  const { openCsvImport } = useHealthCsvImport();
  const selectedDateText = selectedDate.format('YYYY-MM-DD');
  const resolvedTodayText = todayText ?? dayjs().format('YYYY-MM-DD');
  const [records, setRecords] = useState<SleepRecord[]>([]);
  const [editorVisible, setEditorVisible] = useState(false);
  const [saveState, setSaveState] = useState<'saved' | 'saving' | 'error'>('saved');
  const [chartRange, setChartRange] = useState<7 | 14>(7);
  const [chartTip, setChartTip] = useState<{ date: string } | null>(null);
  const [factorsExpanded, setFactorsExpanded] = useState(false);
  const [memoDraft, setMemoDraft] = useState<string | null>(null);
  const memoDraftRef = useRef<string | null>(null);
  memoDraftRef.current = memoDraft;
  const lastCommittedDraftRef = useRef<string | null>(null);
  const lastCommittedEchoRef = useRef<{ recordId: string; memo: string | undefined } | null>(null);
  const saveTimerRef = useRef<number>(0);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const memoTimerRef = useRef<number>(0);
  const pendingRecordRef = useRef<SleepRecord | null>(null);
  const inFlightCountRef = useRef(0);
  const hasBatchErrorRef = useRef(false);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const fetchSeqRef = useRef(0);
  const quickRecordingRef = useRef(false);
  const openingEditorRef = useRef(false);
  const selectedDateRef = useRef(selectedDateText);
  selectedDateRef.current = selectedDateText;
  const pendingMemoRef = useRef<{ value: string; record: SleepRecord } | null>(null);
  const queuedPatchesRef = useRef<QueuedSleepPatch[]>([]);
  const lastPersistedRecordsRef = useRef<SleepRecord[]>([]);

  const buildRecordWithQueuedPatches = useCallback((targetId: string, base: SleepRecord): SleepRecord => {
    let acc = base;
    for (const item of queuedPatchesRef.current) {
      if (item.targetId !== targetId) continue;
      const patch = typeof item.patchOrUpdater === 'function'
        ? item.patchOrUpdater(acc)
        : item.patchOrUpdater;
      acc = {
        ...acc,
        ...patch,
        source: 'manual',
        sourceUpdatedAt: item.nowIso,
        updatedAt: item.nowIso,
      };
    }
    return acc;
  }, []);

  const applyQueuedPatchesToList = useCallback((list: SleepRecord[]): SleepRecord[] => {
    if (queuedPatchesRef.current.length === 0) return list;
    const queuedIds = new Set(queuedPatchesRef.current.map((item) => item.targetId));
    return list.map((item) => (queuedIds.has(item.id) ? buildRecordWithQueuedPatches(item.id, item) : item));
  }, [buildRecordWithQueuedPatches]);

  const syncLastPersistedRecord = useCallback((persistedList: SleepRecord[]) => {
    lastPersistedRecordsRef.current = persistedList;
  }, []);

  const fetchSleepRecords = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    try {
      const db = await getDB();
      if (seq !== fetchSeqRef.current) return;
      const active = (db.sleepRecords ?? []).filter(isActiveSyncEntity);
      syncLastPersistedRecord(active);
      setRecords(applyQueuedPatchesToList(active));
    } catch (error) {
      console.error('Failed to fetch sleep records', error);
    }
  }, [applyQueuedPatchesToList, syncLastPersistedRecord]);

  useEffect(() => {
    void fetchSleepRecords();
    const handler = (event: Event) => {
      const detail = (event as CustomEvent).detail as
        | { key?: string; value?: unknown }
        | undefined;
      if (!detail?.key || detail.key === 'all') {
        void fetchSleepRecords();
        return;
      }
      if (detail.key !== 'sleepRecords') {
        return;
      }

      if (Array.isArray(detail.value)) {
        fetchSeqRef.current += 1;
        const incoming = (detail.value as SleepRecord[]).filter(isActiveSyncEntity);
        syncLastPersistedRecord(incoming);
        setRecords(applyQueuedPatchesToList(incoming));
        return;
      }

      void fetchSleepRecords();
    };
    window.addEventListener(DB_UPDATED_EVENT, handler);
    return () => window.removeEventListener(DB_UPDATED_EVENT, handler);
  }, [applyQueuedPatchesToList, fetchSleepRecords, syncLastPersistedRecord]);

  useEffect(() => () => {
    mountedRef.current = false;
    window.clearTimeout(saveTimerRef.current);
    window.clearTimeout(memoTimerRef.current);
    memoTimerRef.current = 0;
    const pendingMemo = pendingMemoRef.current;
    pendingMemoRef.current = null;
    clearRendererDirty('sleep-health');
    if (pendingMemo) {
      const nowIso = new Date().toISOString();
      const nextMemo = sanitizeSleepMemo(pendingMemo.value);
      const base =
        pendingRecordRef.current
        && pendingRecordRef.current.id === pendingMemo.record.id
        && pendingRecordRef.current.date === pendingMemo.record.date
          ? pendingRecordRef.current
          : pendingMemo.record;
      const hasQueuedForTarget = queuedPatchesRef.current.some(
        (item) => item.targetId === pendingMemo.record.id,
      );
      if (hasQueuedForTarget || nextMemo !== sanitizeSleepMemo(base.memo)) {
        const flushPromise = saveQueueRef.current
          .then(() => {
            const latestBase =
              lastPersistedRecordsRef.current.find((item) => item.id === pendingMemo.record.id)
              ?? base;
            if (nextMemo === sanitizeSleepMemo(latestBase.memo)) {
              return undefined;
            }
            const nextRecord: SleepRecord = {
              ...latestBase,
              memo: nextMemo,
              source: 'manual',
              sourceUpdatedAt: nowIso,
              updatedAt: nowIso,
            };
            return saveSleepRecord(nextRecord, nowIso, { rejectIfDeleted: true });
          })
          .then(() => undefined)
          .catch(() => undefined);
        saveQueueRef.current = flushPromise;
        trackInflightRendererFlush('sleep-health', flushPromise);
      }
    } else if (inFlightCountRef.current > 0 || queuedPatchesRef.current.length > 0) {
      trackInflightRendererFlush('sleep-health', saveQueueRef.current);
    }
  }, []);

  const dedupedRecords = useMemo(() => dedupeSleepRecordsByDate(records), [records]);

  const selectedRecord = useMemo(
    () => dedupedRecords.find((item) => item.date === selectedDateText) ?? null,
    [dedupedRecords, selectedDateText],
  );

  /** 统一保存通道：记录补丁意图 → 串行队列执行时基于最新已落盘快照合并 → 400ms 后置「已自动保存」。 */
  const commitSleepPatch = useCallback((patchOrUpdater: SleepPatchInput, targetRecordOverride?: SleepRecord) => {
    const baseCandidate = targetRecordOverride ?? selectedRecord;
    const currentBase =
      pendingRecordRef.current &&
      baseCandidate &&
      pendingRecordRef.current.id === baseCandidate.id &&
      pendingRecordRef.current.date === baseCandidate.date
        ? pendingRecordRef.current
        : baseCandidate;
    if (!currentBase) return;
    const nowIso = new Date().toISOString();
    const persistedBase =
      lastPersistedRecordsRef.current.find((item) => item.id === currentBase.id)
      ?? currentBase;
    const entry: QueuedSleepPatch = {
      targetId: currentBase.id,
      targetDate: currentBase.date,
      fallbackBase: persistedBase,
      patchOrUpdater,
      nowIso,
    };
    queuedPatchesRef.current = [...queuedPatchesRef.current, entry];
    const optimisticRecord = buildRecordWithQueuedPatches(entry.targetId, persistedBase);
    if (selectedDateRef.current === entry.targetDate) {
      pendingRecordRef.current = optimisticRecord;
    }
    setRecords((prev) => prev.map((item) => (item.id === entry.targetId ? optimisticRecord : item)));
    markRendererDirty('sleep-health', '睡眠记录');
    inFlightCountRef.current += 1;
    window.clearTimeout(saveTimerRef.current);
    setSaveState('saving');
    saveQueueRef.current = saveQueueRef.current.then(async () => {
      try {
        const latestBase =
          lastPersistedRecordsRef.current.find((item) => item.id === entry.targetId)
          ?? entry.fallbackBase;
        const patch = typeof entry.patchOrUpdater === 'function'
          ? entry.patchOrUpdater(latestBase)
          : entry.patchOrUpdater;
        const nextRecord: SleepRecord = {
          ...latestBase,
          ...patch,
          source: 'manual',
          sourceUpdatedAt: entry.nowIso,
          updatedAt: entry.nowIso,
        };
        const saveResult = await saveSleepRecord(nextRecord, entry.nowIso, { rejectIfDeleted: true });
        queuedPatchesRef.current = queuedPatchesRef.current.filter((item) => item !== entry);
        const persistedRecord = saveResult?.record ?? nextRecord;
        const nextPersistedList = Array.isArray(saveResult?.records)
          ? saveResult.records.filter(isActiveSyncEntity)
          : (lastPersistedRecordsRef.current.some((item) => item.id === persistedRecord.id)
            ? lastPersistedRecordsRef.current.map((item) => (item.id === persistedRecord.id ? persistedRecord : item))
            : [...lastPersistedRecordsRef.current, persistedRecord]);
        syncLastPersistedRecord(nextPersistedList);
        const reconciledTarget = buildRecordWithQueuedPatches(entry.targetId, persistedRecord);
        if (entry.targetDate === selectedDateRef.current) {
          pendingRecordRef.current = reconciledTarget;
        }
        if (mountedRef.current) {
          setRecords((prev) => prev.map((item) => (item.id === entry.targetId ? reconciledTarget : item)));
        }
      } catch (error) {
        queuedPatchesRef.current = queuedPatchesRef.current.filter((item) => item !== entry);
        console.error('Failed to save sleep record', error);
        hasBatchErrorRef.current = true;
        const persistedForTarget = lastPersistedRecordsRef.current.find((item) => item.id === entry.targetId);
        const revertedForTarget = persistedForTarget
          ? buildRecordWithQueuedPatches(entry.targetId, persistedForTarget)
          : null;
        if (
          entry.targetDate === selectedDateRef.current
          && pendingRecordRef.current?.id === entry.targetId
        ) {
          pendingRecordRef.current = revertedForTarget;
        }
        if (mountedRef.current) {
          if (revertedForTarget) {
            setRecords((prev) => prev.map((item) => (item.id === entry.targetId ? revertedForTarget : item)));
          }
          message.error('保存失败');
          void fetchSleepRecords();
        }
      } finally {
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
        if (inFlightCountRef.current === 0) {
          if (pendingMemoRef.current === null) {
            clearRendererDirty('sleep-health');
          }
          if (mountedRef.current) {
            window.clearTimeout(saveTimerRef.current);
            if (hasBatchErrorRef.current) {
              hasBatchErrorRef.current = false;
              setSaveState('error');
            } else {
              saveTimerRef.current = window.setTimeout(() => {
                if (mountedRef.current) setSaveState('saved');
              }, 400);
            }
          }
        }
      }
    });
  }, [buildRecordWithQueuedPatches, fetchSleepRecords, message, selectedRecord, syncLastPersistedRecord]);

  const commitSleepPatchRef = useRef(commitSleepPatch);
  commitSleepPatchRef.current = commitSleepPatch;

  const prevMemoContextRef = useRef<{ date: string; id: string | undefined }>({
    date: selectedDateText,
    id: selectedRecord?.id,
  });

  useEffect(() => {
    const prev = prevMemoContextRef.current;
    const nextId = selectedRecord?.id;
    if (prev.date === selectedDateText && prev.id === nextId) {
      return;
    }
    const isInitialHydrationForSameDate = (
      prev.date === selectedDateText
      && prev.id === undefined
      && nextId !== undefined
    );
    prevMemoContextRef.current = { date: selectedDateText, id: nextId };
    if (
      isInitialHydrationForSameDate
      && pendingMemoRef.current
      && pendingMemoRef.current.record.date === selectedDateText
      && pendingMemoRef.current.record.id === nextId
    ) {
      return;
    }
    window.clearTimeout(memoTimerRef.current);
    memoTimerRef.current = 0;
    const pendingMemo = pendingMemoRef.current;
    pendingMemoRef.current = null;
    lastCommittedDraftRef.current = null;
    lastCommittedEchoRef.current = null;
    if (
      pendingMemo
      && (pendingMemo.record.date !== selectedDateText || pendingMemo.record.id !== nextId)
    ) {
      const nextMemo = sanitizeSleepMemo(pendingMemo.value);
      const base =
        pendingRecordRef.current
        && pendingRecordRef.current.id === pendingMemo.record.id
        && pendingRecordRef.current.date === pendingMemo.record.date
          ? pendingRecordRef.current
          : pendingMemo.record;
      const prevMemo = sanitizeSleepMemo(base.memo);
      if (nextMemo !== prevMemo) {
        commitSleepPatchRef.current({ memo: nextMemo }, base);
      } else if (inFlightCountRef.current === 0) {
        clearRendererDirty('sleep-health');
      }
    }
    setMemoDraft(null);
  }, [selectedDateText, selectedRecord?.id]);

  useEffect(() => {
    if (pendingMemoRef.current !== null) {
      return;
    }
    if (memoDraftRef.current !== null && memoDraftRef.current !== lastCommittedDraftRef.current) {
      return;
    }
    const incomingMemo = sanitizeSleepMemo(selectedRecord?.memo);
    const echo = lastCommittedEchoRef.current;
    if (echo && echo.recordId === selectedRecord?.id && echo.memo === incomingMemo) {
      return;
    }
    lastCommittedDraftRef.current = null;
    lastCommittedEchoRef.current = null;
    setMemoDraft(null);
  }, [selectedRecord?.id, selectedRecord?.memo]);

  const handleQuickAdjustCommit = useCallback((patch: SleepQuickAdjustPatch) => {
    commitSleepPatch(patch);
  }, [commitSleepPatch]);

  const openFullEditor = useCallback(async () => {
    if (openingEditorRef.current || editorVisible) return;
    const targetDate = selectedDateRef.current;

    if (pendingMemoRef.current) {
      window.clearTimeout(memoTimerRef.current);
      memoTimerRef.current = 0;
      const pendingMemo = pendingMemoRef.current;
      pendingMemoRef.current = null;
      const nextMemo = sanitizeSleepMemo(pendingMemo.value);
      const base =
        pendingRecordRef.current
        && pendingRecordRef.current.id === pendingMemo.record.id
        && pendingRecordRef.current.date === pendingMemo.record.date
          ? pendingRecordRef.current
          : pendingMemo.record;
      const prevMemo = sanitizeSleepMemo(base.memo);
      lastCommittedDraftRef.current = null;
      lastCommittedEchoRef.current = null;
      if (nextMemo !== prevMemo) {
        commitSleepPatch({ memo: nextMemo }, base);
      } else if (inFlightCountRef.current === 0) {
        clearRendererDirty('sleep-health');
      }
      setMemoDraft(null);
    }

    if (inFlightCountRef.current === 0) {
      setEditorVisible(true);
      return;
    }

    openingEditorRef.current = true;
    try {
      while (inFlightCountRef.current > 0) {
        await saveQueueRef.current;
      }
    } finally {
      openingEditorRef.current = false;
    }
    if (mountedRef.current && selectedDateRef.current === targetDate) {
      setEditorVisible(true);
    }
  }, [commitSleepPatch, editorVisible]);

  useEffect(() => {
    if (!selectedRecord) {
      pendingRecordRef.current = null;
      return;
    }
    if (
      inFlightCountRef.current === 0 ||
      pendingRecordRef.current?.id !== selectedRecord.id ||
      pendingRecordRef.current?.date !== selectedRecord.date
    ) {
      pendingRecordRef.current = selectedRecord;
    }
  }, [selectedRecord]);

  const kpis = useMemo(
    () => computeSleepKpis(dedupedRecords, resolvedTodayText),
    [dedupedRecords, resolvedTodayText],
  );
  const regular = kpis.reg;

  // 近七天睡眠趋势洞察（窗口锚点跟随选中日，对齐 GUARDRAILS 口径）
  const trend = useMemo(
    () => summarizeSleepTrend(dedupedRecords, selectedDateText),
    [dedupedRecords, selectedDateText],
  );

  const previousRecord = useMemo(
    () => dedupedRecords.find((item) => item.date === dayjs(selectedDateText).subtract(1, 'day').format('YYYY-MM-DD')) ?? null,
    [dedupedRecords, selectedDateText],
  );
  const previousOvernightRecord = useMemo(() => {
    if (!previousRecord || !previousRecord.bedTime || !previousRecord.wakeTime) {
      return null;
    }
    const prevWin = resolveSleepWindow(previousRecord);
    if (prevWin.isNapOnly || prevWin.inBed <= 0) {
      return null;
    }
    const bedParsed = parseHourMinute(previousRecord.bedTime, { allow24: true });
    const bedMin = bedParsed ? bedParsed.totalMinutes % 1440 : null;
    return prevWin.wake >= 1440 || (bedMin !== null && bedMin < 360) ? previousRecord : null;
  }, [previousRecord]);
  const previousOvernightMmDd = previousOvernightRecord
    ? previousOvernightRecord.date.slice(5).replace('-', '/')
    : null;
  const previousNet = previousRecord && hasMainNightSleep(previousRecord)
    ? (previousRecord.duration > 0
      ? resolveNetSleepDurationMinutes(previousRecord)
      : resolveSleepWindow(previousRecord).net)
    : null;

  /** 备注：600ms 防抖自动保存（原型 input 直写 + 队列保存的等价表达）。 */
  const commitMemo = useCallback((value: string, targetRecord?: SleepRecord, clearDraft = false) => {
    pendingMemoRef.current = null;
    const base = targetRecord ?? selectedRecord;
    const normalized = sanitizeSleepMemo(value);
    if (clearDraft) {
      lastCommittedDraftRef.current = null;
      lastCommittedEchoRef.current = null;
      setMemoDraft(null);
    } else {
      lastCommittedDraftRef.current = value;
      lastCommittedEchoRef.current = base ? { recordId: base.id, memo: normalized } : null;
    }
    commitSleepPatch({ memo: normalized }, targetRecord);
  }, [commitSleepPatch, selectedRecord]);

  const handleMemoChange = (value: string) => {
    setMemoDraft(value);
    window.clearTimeout(memoTimerRef.current);
    const targetRecord = pendingRecordRef.current?.date === selectedDateText
      ? pendingRecordRef.current
      : selectedRecord;
    if (!targetRecord) return;
    pendingMemoRef.current = { value, record: targetRecord };
    markRendererDirty('sleep-health', '睡眠记录');
    memoTimerRef.current = window.setTimeout(() => commitMemo(value, targetRecord), 600);
  };

  /** 空态快速补记（原型 quickRecordSleep 33151-33172，按近期均值或默认作息写真实记录）。 */
  const quickRecordSleep = useCallback(async () => {
    if (quickRecordingRef.current) return;
    quickRecordingRef.current = true;
    const hasHistory = kpis.count > 0;
    const latencyMinutes = QUICK_RECORD_LATENCY_MINUTES;
    const net = hasHistory
      ? Math.min(
        QUICK_RECORD_MAX_NET_MINUTES,
        Math.max(QUICK_RECORD_MIN_NET_MINUTES, Math.round(kpis.avgNet / 5) * 5),
      )
      : 465;
    const bedMin = hasHistory && kpis.avgBedMin !== null ? Math.round(kpis.avgBedMin / 5) * 5 : 23 * 60;
    const nowIso = new Date().toISOString();
    const record: SleepRecord = {
      id: `sleep-${Date.now()}`,
      date: selectedDateText,
      bedTime: minToHm(bedMin),
      wakeTime: minToHm(bedMin + latencyMinutes + net),
      duration: net + latencyMinutes,
      quality: (hasHistory ? Math.max(1, Math.min(5, Math.round(kpis.avgQuality) || 3)) : 4) as SleepRecord['quality'],
      tags: [],
      memo: undefined,
      sleepLatencyMinutes: latencyMinutes,
      nightAwakenings: 0,
      wakeEnergy: (hasHistory ? Math.max(1, Math.min(5, Math.round(kpis.avgQuality) || 3)) : 4) as SleepRecord['wakeEnergy'],
      naps: [],
      source: 'manual',
      sourceUpdatedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
      deletedAt: null,
    };
    markRendererDirty('sleep-health', '睡眠记录');
    window.clearTimeout(saveTimerRef.current);
    inFlightCountRef.current += 1;
    setSaveState('saving');
    const run = saveQueueRef.current.then(async () => {
      try {
        const saveResult = await saveSleepRecord(record, nowIso);
        const persistedRecord = saveResult?.record ?? record;
        const nextPersistedList = Array.isArray(saveResult?.records)
          ? saveResult.records.filter(isActiveSyncEntity)
          : (lastPersistedRecordsRef.current.some((item) => item.id === persistedRecord.id)
            ? lastPersistedRecordsRef.current.map((item) => (item.id === persistedRecord.id ? persistedRecord : item))
            : [...lastPersistedRecordsRef.current, persistedRecord]);
        syncLastPersistedRecord(nextPersistedList);
        if (mountedRef.current) {
          showToast(hasHistory ? '已按近期均值补记这一晚' : '已补记一晚默认睡眠，可拖动滑块微调');
        }
      } catch (error) {
        console.error('Failed to quick record sleep', error);
        hasBatchErrorRef.current = true;
        if (mountedRef.current) {
          message.error('保存失败');
        }
      } finally {
        quickRecordingRef.current = false;
        inFlightCountRef.current = Math.max(0, inFlightCountRef.current - 1);
        if (inFlightCountRef.current === 0) {
          if (pendingMemoRef.current === null) {
            clearRendererDirty('sleep-health');
          }
          if (mountedRef.current) {
            window.clearTimeout(saveTimerRef.current);
            if (hasBatchErrorRef.current) {
              hasBatchErrorRef.current = false;
              setSaveState('error');
            } else {
              saveTimerRef.current = window.setTimeout(() => {
                if (mountedRef.current) setSaveState('saved');
              }, 400);
            }
          }
        }
      }
    });
    saveQueueRef.current = run;
    await run;
  }, [kpis, message, selectedDateText, showToast, syncLastPersistedRecord]);

  const chartDays = useMemo(() => {
    const today = dayjs(resolvedTodayText);
    const days: Array<{ date: string; record: SleepRecord | null }> = [];
    for (let index = chartRange - 1; index >= 0; index -= 1) {
      const date = today.subtract(index, 'day').format('YYYY-MM-DD');
      days.push({ date, record: dedupedRecords.find((item) => item.date === date) ?? null });
    }
    return days;
  }, [chartRange, dedupedRecords, resolvedTodayText]);

  // 节律图 tooltip 定位用列中心百分比 + CSS translate(-50%,-118%)，随容器缩放保持对齐。
  const record = selectedRecord;
  const recordIsNapOnly = record ? isNapOnlySleepRecord(record) : false;
  const recordNapMinutes = record ? resolveNapMinutes(record) : 0;
  const normalizedRecordQuality = record ? normalizeScore1To5(record.quality) : null;
  const hasRecordQuality = normalizedRecordQuality !== null;
  const safeRecordQuality = normalizedRecordQuality ?? 0;

  return (
    <>
      <div className="health-kpi-strip" data-testid="health-kpi-strip" aria-label="近期睡眠概况">
        <div className="health-kpi-cell">
          <span>近 7 晚均值</span>
          {kpis.count ? (
            <strong>{formatDuration(kpis.avgNet)}</strong>
          ) : (
            <span className="health-kpi-cell__empty">—</span>
          )}
          <small>{kpis.count ? `在床 ${formatDuration(kpis.avgInBed)}` : '暂无记录'}</small>
        </div>
        <div className="health-kpi-cell">
          <span>入睡规律度</span>
          {kpis.count ? (
            <strong>{regular.label}</strong>
          ) : (
            <span className="health-kpi-cell__empty">暂无数据</span>
          )}
          <small>{regular.label !== '样本不足' ? `波动 ±${regular.sd} 分` : (kpis.count > 0 ? '需至少 2 晚' : '—')}</small>
        </div>
        <div className="health-kpi-cell">
          <span>平均睡眠质量</span>
          {kpis.avgQuality ? (
            <strong>{kpis.avgQuality.toFixed(1)} <em>/ 5</em></strong>
          ) : (
            <span className="health-kpi-cell__empty">— / 5</span>
          )}
        </div>
        <div className="health-kpi-cell" title="净睡眠达到 7 小时及以上的天数占比">
          <span>作息达标率</span>
          {kpis.count ? (
            <strong>{`${kpis.goal}%`}</strong>
          ) : (
            <span className="health-kpi-cell__empty">—</span>
          )}
        </div>
      </div>

      {record ? (
        <div className="sleep-core" data-testid="health-sleep-workspace">
          <section className="sleep-pane-left" aria-label="昨夜睡眠时间与直接调节">
            <header className="section-head">
              <div className="section-head__title">
                <img className="board-glyph" src={boardSleepAsset} alt="" />
                <h3>{recordIsNapOnly ? '当日午睡' : '昨夜睡眠'}</h3>
              </div>
              <div className="section-head__meta sleep-head-tools">
                <button
                  type="button"
                  className="health-btn health-btn--quiet health-btn--xs"
                  data-testid="sleep-full-edit-button"
                  onClick={() => void openFullEditor()}
                >
                  完整编辑
                </button>
                <span
                  className={`sleep-save${saveState === 'saving' ? ' is-saving' : ''}${saveState === 'error' ? ' is-error' : ''}`}
                  data-testid="sleep-save-state"
                >
                  {saveState === 'saving' ? '保存中…' : saveState === 'error' ? '保存失败' : '✓ 已自动保存'}
                </span>
              </div>
            </header>

            {recordIsNapOnly ? (
              <div data-testid="sleep-nap-only-summary">
                <div className="sleep-hero">
                  <div>
                    <span className="sleep-hero__label">午睡总时长</span>
                    <strong className="sleep-hero__value" data-testid="sleep-nap-total-duration">
                      {fmtDur(recordNapMinutes)}
                    </strong>
                  </div>
                  <div className="sleep-hero__side">
                    <span>午睡次数 <strong>{(record.naps ?? []).length} 次</strong></span>
                    <span>夜间主睡眠 <strong>未记录</strong></span>
                  </div>
                </div>
                <div
                  data-testid="sleep-nap-list"
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                    marginBlockStart: 12,
                  }}
                >
                  {(record.naps ?? []).map((nap, index) => {
                    const napMinutes = resolveSingleNapMinutes(nap);
                    return (
                      <div
                        key={nap.id || `nap-${index}`}
                        data-testid="sleep-nap-item"
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '8px 12px',
                          borderRadius: 8,
                          border: '1px solid var(--lm-paper-line)',
                          background: 'var(--lm-paper-surface)',
                          color: 'var(--lm-paper-text)',
                          fontSize: 12.5,
                        }}
                      >
                        <span style={{ fontVariantNumeric: 'tabular-nums', fontWeight: 600 }}>
                          {nap.startTime || '--:--'} → {nap.endTime || '--:--'}
                        </span>
                        <span style={{ color: 'var(--lm-paper-text-secondary)', flex: '1 1 auto', minWidth: 0 }}>
                          {nap.note || ''}
                        </span>
                        <strong style={{ color: 'var(--lm-paper-accent-strong)', fontVariantNumeric: 'tabular-nums' }}>
                          {fmtSpan(napMinutes)}
                        </strong>
                      </div>
                    );
                  })}
                </div>
                <div style={{ marginBlockStart: 14 }}>
                  <DSButton
                    size="sm"
                    mode="outlined"
                    intent="themed"
                    icon="edit"
                    onClick={() => void openFullEditor()}
                  >
                    补充夜间睡眠
                  </DSButton>
                </div>
              </div>
            ) : (
              <SleepQuickAdjust
                key={record.id}
                record={record}
                previousNet={previousNet}
                onCommit={handleQuickAdjustCommit}
              />
            )}
          </section>

          <section className="sleep-pane-right" aria-label="主观感受与影响归因">
            <header className="section-head">
              <div className="section-head__title">
                <img className="board-glyph" src={boardMoodAsset} alt="" />
                <h3>主观感受与归因</h3>
              </div>
              <span className="section-head__meta">修改后自动保存</span>
            </header>

            <div className="seg-field">
              <div className="sleep-quality-head">
                <span className="seg-field__label">睡眠质量</span>
                <span className={`sleep-quality-mood${hasRecordQuality && safeRecordQuality <= 2 ? ' is-muted' : ''}`}>
                  <img src={boardMoodAsset} alt="" />
                  <span>{hasRecordQuality ? QUALITY_OPTIONS[safeRecordQuality - 1]?.label : '未评分'}</span>
                </span>
              </div>
              <div className="seg" data-seg="quality" style={{ '--i': hasRecordQuality ? safeRecordQuality - 1 : 0 } as React.CSSProperties} role="group" aria-label="睡眠质量">
                {hasRecordQuality ? <span className="seg__thumb" aria-hidden="true" /> : null}
                {QUALITY_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className={`seg__item${safeRecordQuality === option.value ? ' is-on' : ''}`}
                    aria-pressed={safeRecordQuality === option.value}
                    data-testid={`sleep-quality-seg-${option.value}`}
                    onClick={() => {
                      if (record.quality !== option.value) commitSleepPatch({ quality: option.value });
                    }}
                  >
                    <b>{option.value}</b>
                    <span>{option.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="seg-field">
              <span className="seg-field__label">晨间精力</span>
              {(() => {
                const safeWakeEnergy = normalizeScore1To5(record.wakeEnergy);
                const hasWakeEnergy = safeWakeEnergy !== null;
                return (
                  <div
                    className="seg"
                    data-seg="energy"
                    style={{ '--i': hasWakeEnergy ? safeWakeEnergy - 1 : 0 } as React.CSSProperties}
                    role="group"
                    aria-label="晨间精力"
                  >
                    {hasWakeEnergy ? <span className="seg__thumb" aria-hidden="true" /> : null}
                    {WAKE_ENERGY_OPTIONS.map((option) => (
                      <button
                        key={option.value}
                        type="button"
                        className={`seg__item${safeWakeEnergy === option.value ? ' is-on' : ''}`}
                        aria-pressed={safeWakeEnergy === option.value}
                        data-testid={`sleep-energy-seg-${option.value}`}
                        onClick={() => {
                          if (safeWakeEnergy !== option.value) commitSleepPatch({ wakeEnergy: option.value });
                        }}
                      >
                        <b>{option.value}</b>
                        <span>{option.label}</span>
                      </button>
                    ))}
                  </div>
                );
              })()}
            </div>

            <div className="factor-block">
              <div className="factor-block__head">
                <span>影响归因</span>
                <span>点选昨夜发生的情况</span>
              </div>
              <div className="factor-chips" data-testid="sleep-factor-chips">
                {(() => {
                  const selectedTags = new Set(record.tags ?? []);
                  const collapsedTags = SLEEP_TAGS.filter(
                    (tag) => COMMON_SLEEP_FACTOR_VALUES.has(tag.value) || selectedTags.has(tag.value),
                  );
                  const visibleTags = factorsExpanded ? SLEEP_TAGS : collapsedTags;
                  const hiddenFactorCount = SLEEP_TAGS.length - collapsedTags.length;

                  return (
                    <>
                      {visibleTags.map((tag) => {
                        const on = selectedTags.has(tag.value);
                        return (
                          <button
                            key={tag.value}
                            type="button"
                            className={`factor-chip${on ? ' is-on' : ''}`}
                            aria-pressed={on}
                            data-testid={`sleep-factor-${tag.value}`}
                            onClick={() => {
                              commitSleepPatch((base) => {
                                const currentTags = base.tags ?? [];
                                const isSelected = currentTags.includes(tag.value);
                                return {
                                  tags: isSelected
                                    ? currentTags.filter((value) => value !== tag.value)
                                    : [...currentTags, tag.value],
                                };
                              });
                            }}
                          >
                            {tag.label}
                          </button>
                        );
                      })}
                      {(hiddenFactorCount > 0 || factorsExpanded) ? (
                        <button
                          type="button"
                          className="factor-chip factor-chip--more"
                          aria-expanded={factorsExpanded}
                          data-testid="sleep-factor-expand-toggle"
                          onClick={() => setFactorsExpanded((prev) => !prev)}
                        >
                          {factorsExpanded ? '收起常用项' : `+ 更多归因 (${hiddenFactorCount})`}
                        </button>
                      ) : null}
                    </>
                  );
                })()}
              </div>
            </div>

            <label className="sleep-note">
              <span>睡前 / 梦境一句话</span>
              <input
                type="text"
                maxLength={MAX_SLEEP_MEMO_LENGTH}
                data-testid="sleep-note-input"
                value={memoDraft ?? (record.memo ?? '')}
                placeholder="例如：睡前读了 20 分钟书，睡得比较沉"
                onChange={(event) => handleMemoChange(event.target.value)}
                onBlur={() => {
                  const currentDraft = memoDraftRef.current;
                  if (currentDraft === null) return;
                  window.clearTimeout(memoTimerRef.current);
                  memoTimerRef.current = 0;
                  const nextMemo = sanitizeSleepMemo(currentDraft);
                  const prevMemo = sanitizeSleepMemo(record.memo);
                  if (nextMemo !== prevMemo) {
                    commitMemo(currentDraft, undefined, true);
                  } else {
                    pendingMemoRef.current = null;
                    lastCommittedDraftRef.current = null;
                    if (inFlightCountRef.current === 0) {
                      clearRendererDirty('sleep-health');
                    }
                    setMemoDraft(null);
                  }
                }}
                onKeyDown={(event) => {
                  if (isImeComposingEvent(event)) return;
                  if (event.key === 'Enter') {
                    const currentDraft = memoDraftRef.current;
                    if (currentDraft === null) return;
                    window.clearTimeout(memoTimerRef.current);
                    memoTimerRef.current = 0;
                    const nextMemo = sanitizeSleepMemo(currentDraft);
                    const prevMemo = sanitizeSleepMemo(record.memo);
                    if (nextMemo !== prevMemo) {
                      commitMemo(currentDraft, undefined, true);
                    } else {
                      pendingMemoRef.current = null;
                      lastCommittedDraftRef.current = null;
                      if (inFlightCountRef.current === 0) {
                        clearRendererDirty('sleep-health');
                      }
                      setMemoDraft(null);
                    }
                  }
                }}
              />
            </label>
          </section>
        </div>
      ) : (
        <section className="sleep-empty" data-testid="sleep-empty">
          <FigmaIcon name="moon" size={36} className="sleep-empty__icon" />
          <h3>{selectedDateText.slice(5).replace('-', '/')} 还没有睡眠记录</h3>
          {previousOvernightRecord && previousOvernightMmDd ? (
            <p data-testid="sleep-empty-overnight-hint">
              睡眠记录默认按醒来日期归属；前一天（{previousOvernightMmDd}）有一条夜间睡眠记录，如需查看可跳转前一天
            </p>
          ) : null}
          <p>
            {kpis.count
              ? kpis.avgBedMin !== null
                ? (() => {
                    const previewBedMin = Math.round(kpis.avgBedMin / 5) * 5;
                    const previewNet = Math.min(
                      QUICK_RECORD_MAX_NET_MINUTES,
                      Math.max(QUICK_RECORD_MIN_NET_MINUTES, Math.round(kpis.avgNet / 5) * 5),
                    );
                    return `近 ${kpis.count} 晚平均 ${fmtDur(kpis.avgNet)}，约 ${minToHm(previewBedMin)} 上床、${minToHm(previewBedMin + QUICK_RECORD_LATENCY_MINUTES + previewNet)} 起床。可以按均值补一笔，或导入手表 / 手环数据。`;
                  })()
                : `近 ${kpis.count} 晚平均 ${fmtDur(kpis.avgNet)}，入睡时刻分布跨度较大（均值 —）。可以按均值补一笔，或导入手表 / 手环数据。`
              : '还没有历史睡眠数据。点击下方按钮先按常见作息（23:00 入睡 · 07:00 起床）补记一晚，之后拖动滑块即可调整，或导入手表 / 手环数据。'}
          </p>
          <div className="sleep-empty__actions">
            {previousOvernightRecord && previousOvernightMmDd ? (
              <DSButton
                size="md"
                mode="outlined"
                intent="themed"
                icon="arrow-left"
                data-testid="sleep-empty-view-previous"
                onClick={() => onSelectDate?.(dayjs(previousOvernightRecord.date))}
              >
                查看 {previousOvernightMmDd} 记录
              </DSButton>
            ) : null}
            <button
              type="button"
              className="health-btn health-btn--primary"
              data-testid="sleep-quick-record"
              onClick={() => void quickRecordSleep()}
            >
              {kpis.count ? '按均值快速记录' : '快速记一晚'}
            </button>
            <button
              type="button"
              className="health-btn health-btn--quiet"
              data-testid="sleep-empty-record"
              onClick={() => void openFullEditor()}
            >
              记录睡眠
            </button>
            <button
              type="button"
              className="health-btn health-btn--quiet"
              data-testid="sleep-empty-csv"
              onClick={openCsvImport}
            >
              导入 CSV
            </button>
          </div>
        </section>
      )}

      <section className="sleep-chart" aria-label="作息节律图表" data-testid="health-sleep-chart">
        <header className="section-head">
          <div className="section-head__title">
            <img className="board-glyph" src={boardSleepChartAsset} alt="" />
            <h3>作息节律</h3>
          </div>
          <div className="range-switch" role="group" aria-label="图表时间范围">
            <button
              type="button"
              className={`range-switch__btn${chartRange === 7 ? ' is-on' : ''}`}
              data-testid="sleep-chart-range-7"
              onClick={() => setChartRange(7)}
            >
              7 天
            </button>
            <button
              type="button"
              className={`range-switch__btn${chartRange === 14 ? ' is-on' : ''}`}
              data-testid="sleep-chart-range-14"
              onClick={() => setChartRange(14)}
            >
              14 天
            </button>
          </div>
        </header>

        <div
          className={`chart-body${chartRange === 14 ? ' is-dense' : ''}`}
          onPointerLeave={() => setChartTip(null)}
        >
          <div className="chart-yaxis" aria-hidden="true">
            {CHART_Y_LINES.map(([top, label]) => (
              <span key={label} style={{ insetBlockStart: `${top}%` }}>{label}</span>
            ))}
          </div>
          <div className="chart-stage">
            <div className="chart-lines" aria-hidden="true">
              {CHART_Y_LINES.map(([top]) => (
                <span key={top} style={{ insetBlockStart: `${top}%` }} />
              ))}
            </div>
            <div className="chart-targets" aria-hidden="true">
              <span style={{ insetBlockStart: `${sleepChartPct(23 * 60)}%` }}><em>23:00</em></span>
              <span style={{ insetBlockStart: `${sleepChartPct(7 * 60)}%` }}><em>07:00</em></span>
            </div>
            <div className="chart-cols">
              {chartDays.map((day) => {
                const win = day.record ? resolveSleepWindow(day.record) : null;
                const hasNightBar = Boolean(win && !win.isNapOnly && win.inBed > 0);
                const normalizedBed = hasNightBar && win ? (win.bed < 720 ? win.bed + 1440 : win.bed) : 0;
                const normalizedWake = hasNightBar && win ? normalizedBed + win.inBed : 0;
                const intersectsChartWindow = hasNightBar
                  && normalizedWake > SLEEP_CHART_START
                  && normalizedBed < SLEEP_CHART_END;
                const rawTop = intersectsChartWindow ? sleepChartPct(normalizedBed) : 0;
                const rawBottom = intersectsChartWindow ? sleepChartPct(normalizedWake) : 0;
                const barTop = intersectsChartWindow ? Math.min(rawTop, 97) : 0;
                const barSize = intersectsChartWindow
                  ? Math.min(100 - barTop, Math.max(3, rawBottom - barTop))
                  : 0;
                const dayLabel = day.date.slice(5).replace('-', '/');
                const weekday = day.date === resolvedTodayText ? '今天' : weekdayLabel(day.date);
                const colNet = day.record && win
                  ? (win.isNapOnly
                    ? win.net
                    : (day.record.duration > 0 ? resolveNetSleepDurationMinutes(day.record) : win.net))
                  : 0;
                const colSummaryLabel = win
                  ? (win.isNapOnly ? `，午睡 ${fmtDur(colNet)}` : `，净睡眠 ${fmtDur(colNet)}`)
                  : '，暂无记录';
                return (
                  <div
                    key={day.date}
                    role="button"
                    tabIndex={0}
                    aria-label={`${dayLabel} ${weekday}${colSummaryLabel}`}
                    className={`chart-col${day.date === selectedDateText ? ' is-selected' : ''}`}
                    data-date={day.date}
                    data-testid="sleep-chart-col"
                    onPointerEnter={() => {
                      if (day.record) setChartTip({ date: day.date });
                    }}
                    onPointerLeave={() => setChartTip(null)}
                    onFocus={() => {
                      if (day.record) setChartTip({ date: day.date });
                    }}
                    onBlur={() => setChartTip((current) => (current?.date === day.date ? null : current))}
                    onClick={() => onSelectDate?.(dayjs(day.date))}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        onSelectDate?.(dayjs(day.date));
                      }
                    }}
                  >
                    <div className="chart-slot">
                      {intersectsChartWindow ? (
                        <div
                          className="chart-bar"
                          style={{ insetBlockStart: `${barTop}%`, blockSize: `${barSize}%` }}
                        />
                      ) : hasNightBar ? (
                        <span
                          className="chart-out-of-range"
                          data-testid="sleep-chart-out-of-range"
                          aria-hidden="true"
                        />
                      ) : (
                        <span className="chart-missing" />
                      )}
                    </div>
                    <span className="chart-x">
                      <b>{dayLabel}</b>
                      <em>{weekday}</em>
                    </span>
                  </div>
                );
              })}
            </div>
            {chartTip ? (() => {
              const tipRecord = dedupedRecords.find((item) => item.date === chartTip.date);
              if (!tipRecord) return null;
              const tipWin = resolveSleepWindow(tipRecord);
              const tipNet = tipWin.isNapOnly
                ? tipWin.net
                : (tipRecord.duration > 0 ? resolveNetSleepDurationMinutes(tipRecord) : tipWin.net);
              const colIndex = chartDays.findIndex((day) => day.date === chartTip.date);
              const colCount = chartDays.length || 1;
              const tipNormalizedBed = tipWin.bed < 720 ? tipWin.bed + 1440 : tipWin.bed;
              const tipNormalizedWake = tipNormalizedBed + tipWin.inBed;
              const tipInWindow = !tipWin.isNapOnly
                && tipWin.inBed > 0
                && tipNormalizedWake > SLEEP_CHART_START
                && tipNormalizedBed < SLEEP_CHART_END;
              const tipTop = tipInWindow ? sleepChartPct(tipNormalizedBed) : 50;
              const tipQuality = normalizeScore1To5(tipRecord.quality);
              const tipWakeEnergy = normalizeScore1To5(tipRecord.wakeEnergy);
              const tipQualityText = tipQuality !== null ? String(tipQuality) : '-';
              const tipWakeEnergyText = tipWakeEnergy !== null ? String(tipWakeEnergy) : '-';
              const rawLeftPct = ((colIndex + 0.5) / colCount) * 100;
              let insetInlineStart = `${rawLeftPct}%`;
              let tipTranslateX = '-50%';
              if (colIndex === 0) {
                insetInlineStart = '0%';
                tipTranslateX = '0%';
              } else if (colIndex === colCount - 1) {
                insetInlineStart = '100%';
                tipTranslateX = '-100%';
              } else if (colCount >= 14 && colIndex === 1) {
                tipTranslateX = '-20%';
              } else if (colCount >= 14 && colIndex === colCount - 2) {
                tipTranslateX = '-80%';
              }
              return (
                <div
                  className="chart-tip"
                  data-testid="sleep-chart-tip"
                  style={{
                    insetInlineStart,
                    insetBlockStart: `${Math.max(0, tipTop)}%`,
                    transform: `translate(${tipTranslateX}, -118%)`,
                  }}
                >
                  <b>{chartTip.date.slice(5).replace('-', '/')} {weekdayLabel(chartTip.date)}</b>
                  <br />
                  {tipWin.isNapOnly ? (
                    <>午睡 {(tipRecord.naps ?? []).length} 次 · <b>{fmtDur(tipNet)}</b></>
                  ) : (
                    <>{tipRecord.bedTime} → {tipRecord.wakeTime} · <b>{fmtDur(tipNet)}</b></>
                  )}
                  <br />
                  <em>质量 {tipQualityText}/5 · 精力 {tipWakeEnergyText}/5</em>
                </div>
              );
            })() : null}
          </div>
        </div>
      </section>

      <section className="sleep-trend" aria-label="近七天睡眠趋势洞察" data-testid="health-sleep-trend-panel">
        <header className="section-head">
          <div className="section-head__title">
            <h3>睡眠趋势洞察</h3>
          </div>
          <span className="section-head__meta" data-testid="sleep-trend-range">
            {`近七天 · ${formatTrendRangeLabel(trend.window.startDate, trend.window.endDate)}`}
          </span>
        </header>
        <div className="sleep-trend__body">
          <span className="sleep-trend-line" data-testid="sleep-trend-duration">
            平均睡眠时长 <strong>{trend.averageDurationMinutes !== null ? formatDuration(Math.round(trend.averageDurationMinutes)) : '-'}</strong>
          </span>
          <span className="sleep-trend-line">
            规律性波动：入睡 <strong>±{trend.bedTimeRegularityDeltaMinutes !== null ? Math.round(trend.bedTimeRegularityDeltaMinutes) : '-'} 分钟</strong>，起床 <strong>±{trend.wakeTimeRegularityDeltaMinutes !== null ? Math.round(trend.wakeTimeRegularityDeltaMinutes) : '-'} 分钟</strong>
          </span>
          <span className="sleep-trend-line">
            恢复感均值 <strong>{trend.wakeEnergyAverage !== null ? trend.wakeEnergyAverage.toFixed(1) : '-'} / 5</strong>
          </span>
          <span className="sleep-trend-line">
            结构总览：夜间 <strong>{(trend.totalNightMinutes / 60).toFixed(1)}h</strong>，午睡 <strong>{(trend.totalNapMinutes / 60).toFixed(1)}h</strong>
          </span>
          <span className="sleep-trend-line sleep-trend-line--advice" data-testid="sleep-trend-advice">
            {`建议：${trend.suggestion.replace(/^建议[：:]?\s*/, '')}`}
          </span>
        </div>
      </section>

      <SleepRecordModal
        visible={editorVisible}
        currentDate={selectedDateText}
        onCancel={() => setEditorVisible(false)}
        onSuccess={() => {
          setEditorVisible(false);
          void fetchSleepRecords();
        }}
      />
    </>
  );
};

export default SleepHealthSection;

import React, { useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { SleepRecord } from '../../../types';
import { parseHourMinute } from '../../../utils/logicalDate';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import { HealthToastContext } from './HealthToastContext';
import {
  SLEEP_TRACK_SPAN,
  SLEEP_TRACK_START,
  fmtDur,
  fmtSpan,
  hmToMin,
  minToHm,
  resolveSleepWindow,
  sleepTrackPct,
} from './healthMetrics';
import { ProtoMoonSolidIcon, ProtoSunSolidIcon } from './healthPrototypeIcons';

/* 当晚睡眠快速调节（原型 .sleep-hero / .sleep-track / .sleep-times / .sleep-compare，14827-15045 +
   JS 32868-33053）。双 handle 拖动（pointer 事件）、方向键 5 分钟步进（Shift 15 分钟）、点击轨道
   对齐最近端点；时间胶囊行内编辑（在床 60-960 分钟且净睡眠 ≥30 分钟才接受，JS 33008-33022）；
   校验通过后经 onCommit 写同一 saveSleepRecord（决策 H-1 双通道）。 */

export interface SleepQuickAdjustPatch {
  bedTime: string;
  wakeTime: string;
  sleepLatencyMinutes: number;
  nightAwakenings?: number;
  duration: number;
}

interface SleepQuickAdjustProps {
  record: SleepRecord;
  previousNet: number | null;
  onCommit: (patch: SleepQuickAdjustPatch) => void;
}

const TICKS: Array<[number, string]> = [
  [0, '20:00'],
  [18.75, '23:00'],
  [37.5, '02:00'],
  [56.25, '05:00'],
  [75, '08:00'],
  [100, '12:00'],
];

const SLEEP_TRACK_END = SLEEP_TRACK_START + SLEEP_TRACK_SPAN;
const READONLY_TRACK_MESSAGE = '当前作息超出夜间轨道，请点击「完整编辑」调整起止时间';

const roundToStep = (value: number): number => Math.round(value / 5) * 5;

/** 把 HH:mm 换算到 20:00 → 次日 12:00 的扩展分钟域。 */
const toTrackMinutes = (time: string): number => {
  const minutes = hmToMin(time);
  return minutes < SLEEP_TRACK_START ? minutes + 1440 : minutes;
};

const isRecordOutOfTrack = (bedTime: string, wakeTime: string): boolean => {
  const parsedBed = parseHourMinute(bedTime, { allow24: false });
  const parsedWake = parseHourMinute(wakeTime, { allow24: false });
  if (!parsedBed || !parsedWake) return true;
  const bed = toTrackMinutes(bedTime);
  const wake = toTrackMinutes(wakeTime);
  return bed < SLEEP_TRACK_START || bed > SLEEP_TRACK_END || wake < SLEEP_TRACK_START || wake > SLEEP_TRACK_END || bed >= wake;
};

type SleepChipEditorKind = 'bed' | 'wake' | 'latency' | null;

const resolveRoundedLatency = (value?: number): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.round(value);
};

const clampBed = (value: number, wake: number, latencyMinutes: number, currentBed?: number): number => {
  const safeLatency = Math.max(0, Number.isFinite(latencyMinutes) ? latencyMinutes : 0);
  const baseMax = Math.min(SLEEP_TRACK_END, wake - safeLatency - 30);
  const upperBound = currentBed !== undefined && currentBed > baseMax
    ? Math.min(SLEEP_TRACK_END, currentBed)
    : Math.max(SLEEP_TRACK_START, baseMax);
  return Math.max(SLEEP_TRACK_START, Math.min(roundToStep(value), upperBound));
};

const clampWake = (value: number, bed: number, latencyMinutes: number, currentWake?: number): number => {
  const safeLatency = Math.max(0, Number.isFinite(latencyMinutes) ? latencyMinutes : 0);
  const baseMin = Math.max(SLEEP_TRACK_START, bed + safeLatency + 30);
  const lowerBound = currentWake !== undefined && currentWake < baseMin
    ? Math.max(SLEEP_TRACK_START, currentWake)
    : Math.min(SLEEP_TRACK_END, baseMin);
  return Math.min(SLEEP_TRACK_END, Math.max(roundToStep(value), lowerBound));
};

const SleepQuickAdjust: React.FC<SleepQuickAdjustProps> = ({
  record,
  previousNet,
  onCommit,
}) => {
  const toast = useContext(HealthToastContext);
  const [bedMinutes, setBedMinutes] = useState(() => toTrackMinutes(record.bedTime));
  const [wakeMinutes, setWakeMinutes] = useState(() => toTrackMinutes(record.wakeTime));
  const [latency, setLatency] = useState(() => resolveRoundedLatency(record.sleepLatencyMinutes));
  const [awakenings, setAwakenings] = useState<number | undefined>(() => record.nightAwakenings);
  const [chipEditor, setChipEditor] = useState<SleepChipEditorKind>(null);
  const [chipDraft, setChipDraft] = useState('');
  const [chipError, setChipError] = useState<string | null>(null);
  const dragRef = useRef<{ kind: 'bed' | 'wake'; rect: DOMRect } | null>(null);
  const dragCleanupRef = useRef<(() => void) | null>(null);
  const chipCommittedRef = useRef(false);
  const [dragging, setDragging] = useState<'bed' | 'wake' | null>(null);
  // 拖动期间的最新值镜像：pointerup 提交时闭包里的 state 已过期，用 ref 保证提交真实拖动结果。
  const latestRef = useRef({ bed: bedMinutes, wake: wakeMinutes, latency, awakenings });

  useEffect(() => () => {
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
  }, []);

  const isOutOfTrack = isRecordOutOfTrack(record.bedTime, record.wakeTime);

  useEffect(() => {
    setChipError(null);
  }, [record.id, record.bedTime, record.wakeTime, record.sleepLatencyMinutes]);

  useEffect(() => {
    if (dragging || chipEditor) return;
    const nextBed = toTrackMinutes(record.bedTime);
    const nextWake = toTrackMinutes(record.wakeTime);
    const nextLatency = resolveRoundedLatency(record.sleepLatencyMinutes);
    setBedMinutes(nextBed);
    setWakeMinutes(nextWake);
    setLatency(nextLatency);
    setAwakenings(record.nightAwakenings);
    latestRef.current = { bed: nextBed, wake: nextWake, latency: nextLatency, awakenings: record.nightAwakenings };
  }, [chipEditor, dragging, record.bedTime, record.nightAwakenings, record.sleepLatencyMinutes, record.wakeTime]);

  const activeBedTime = isOutOfTrack ? record.bedTime : minToHm(bedMinutes);
  const activeWakeTime = isOutOfTrack ? record.wakeTime : minToHm(wakeMinutes);

  const isClockUnchanged = activeBedTime === record.bedTime && activeWakeTime === record.wakeTime;
  const hasStoredDuration = typeof record.duration === 'number' && Number.isFinite(record.duration) && record.duration > 0;
  const win = resolveSleepWindow({
    ...record,
    bedTime: activeBedTime,
    wakeTime: activeWakeTime,
    sleepLatencyMinutes: latency,
  }, { preferClock: !isClockUnchanged || !hasStoredDuration });

  const commitValues = useCallback((next: { bed: number; wake: number; latency: number }, nextAwakenings?: number) => {
    const bedTime = isOutOfTrack ? record.bedTime : minToHm(next.bed);
    const wakeTime = isOutOfTrack ? record.wakeTime : minToHm(next.wake);
    const clockChanged = bedTime !== record.bedTime || wakeTime !== record.wakeTime;
    const storedDurationValid = typeof record.duration === 'number' && Number.isFinite(record.duration) && record.duration > 0;
    const nextDuration = clockChanged || !storedDurationValid
      ? resolveSleepWindow({
          ...record,
          bedTime,
          wakeTime,
          sleepLatencyMinutes: next.latency,
        }, { preferClock: true }).inBed
      : Math.round(record.duration);
    onCommit({
      bedTime,
      wakeTime,
      sleepLatencyMinutes: next.latency,
      nightAwakenings: nextAwakenings !== undefined ? nextAwakenings : awakenings,
      duration: nextDuration,
    });
  }, [awakenings, isOutOfTrack, onCommit, record]);

  const applyMinutes = useCallback((kind: 'bed' | 'wake', rawMinutes: number) => {
    if (kind === 'bed') {
      const nextBed = clampBed(rawMinutes, latestRef.current.wake, latestRef.current.latency, latestRef.current.bed);
      latestRef.current = { ...latestRef.current, bed: nextBed };
      setBedMinutes(nextBed);
    } else {
      const nextWake = clampWake(rawMinutes, latestRef.current.bed, latestRef.current.latency, latestRef.current.wake);
      latestRef.current = { ...latestRef.current, wake: nextWake };
      setWakeMinutes(nextWake);
    }
  }, []);

  const bedPct = sleepTrackPct(bedMinutes);
  const wakePct = sleepTrackPct(wakeMinutes);
  const latencyEnd = Math.min(wakePct, bedPct + (latency / SLEEP_TRACK_SPAN) * 100);

  const railRef = useRef<HTMLDivElement | null>(null);

  const handleRailPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isOutOfTrack || (typeof event.button === 'number' && event.button !== 0)) return;
    if ((event.target as HTMLElement).closest('[data-handle]')) return;
    const rect = railRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const clicked = SLEEP_TRACK_START + ratio * SLEEP_TRACK_SPAN;
    const kind = Math.abs(clicked - bedMinutes) <= Math.abs(clicked - wakeMinutes) ? 'bed' : 'wake';
    const nextBed = kind === 'bed' ? clampBed(clicked, wakeMinutes, latency, bedMinutes) : bedMinutes;
    const nextWake = kind === 'wake' ? clampWake(clicked, bedMinutes, latency, wakeMinutes) : wakeMinutes;
    latestRef.current = { ...latestRef.current, bed: nextBed, wake: nextWake, latency };
    setBedMinutes(nextBed);
    setWakeMinutes(nextWake);
    commitValues({ bed: nextBed, wake: nextWake, latency });
  };

  const startHandleDrag = (kind: 'bed' | 'wake', event: React.PointerEvent<HTMLButtonElement>) => {
    if (isOutOfTrack || (typeof event.button === 'number' && event.button !== 0)) return;
    event.preventDefault();
    if (typeof event.currentTarget.focus === 'function') {
      event.currentTarget.focus({ preventScroll: true });
    }
    const rect = railRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return;
    dragCleanupRef.current?.();
    latestRef.current = { ...latestRef.current, bed: bedMinutes, wake: wakeMinutes, latency };
    dragRef.current = { kind, rect };
    setDragging(kind);
    let committed = false;
    const onMove = (moveEvent: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.rect.width <= 0) return;
      const ratio = Math.min(1, Math.max(0, (moveEvent.clientX - drag.rect.left) / drag.rect.width));
      applyMinutes(drag.kind, SLEEP_TRACK_START + ratio * SLEEP_TRACK_SPAN);
    };
    const cleanupListeners = () => {
      dragRef.current = null;
      setDragging(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      if (dragCleanupRef.current === cleanupListeners) {
        dragCleanupRef.current = null;
      }
    };
    const onUp = () => {
      if (committed) return;
      committed = true;
      cleanupListeners();
      commitValues({
        bed: latestRef.current.bed,
        wake: latestRef.current.wake,
        latency: latestRef.current.latency,
      });
    };
    dragCleanupRef.current = cleanupListeners;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleHandleKeyDown = (kind: 'bed' | 'wake', event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (isOutOfTrack) return;
    if (
      event.key !== 'ArrowLeft'
      && event.key !== 'ArrowRight'
      && event.key !== 'ArrowUp'
      && event.key !== 'ArrowDown'
    ) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (dragRef.current) {
      return;
    }
    const step = event.shiftKey ? 15 : 5;
    const delta = (event.key === 'ArrowRight' || event.key === 'ArrowUp') ? step : -step;
    const base = kind === 'bed' ? bedMinutes : wakeMinutes;
    const nextBed = kind === 'bed' ? clampBed(base + delta, wakeMinutes, latency, bedMinutes) : bedMinutes;
    const nextWake = kind === 'wake' ? clampWake(base + delta, bedMinutes, latency, wakeMinutes) : wakeMinutes;
    latestRef.current = { ...latestRef.current, bed: nextBed, wake: nextWake, latency };
    setBedMinutes(nextBed);
    setWakeMinutes(nextWake);
    commitValues({ bed: nextBed, wake: nextWake, latency });
  };

  const maxLatencyMinutes = Math.max(0, Math.min(360, win.inBed - 30));

  const openChipEditor = (kind: Exclude<SleepChipEditorKind, null>) => {
    if (isOutOfTrack && kind !== 'latency') return;
    chipCommittedRef.current = false;
    setChipError(null);
    setChipEditor(kind);
    setChipDraft(kind === 'latency' ? String(latency) : (kind === 'bed' ? activeBedTime : activeWakeTime));
  };

  const commitChipEditor = () => {
    if (chipCommittedRef.current) return;
    chipCommittedRef.current = true;
    const kind = chipEditor;
    setChipEditor(null);
    if (!kind) return;
    if (kind === 'latency') {
      const parsedLatency = Number(chipDraft);
      if (Number.isFinite(parsedLatency) && Math.round(parsedLatency) === latency) {
        setChipError(null);
        return;
      }
      const roundedLatency = Number.isFinite(parsedLatency) ? Math.round(parsedLatency) : 0;
      const value = Math.max(0, Math.min(maxLatencyMinutes, roundedLatency));
      setChipError(null);
      if (value === latency) {
        return;
      }
      latestRef.current = { ...latestRef.current, bed: bedMinutes, wake: wakeMinutes, latency: value };
      setLatency(value);
      commitValues({ bed: bedMinutes, wake: wakeMinutes, latency: value });
      return;
    }
    if (isOutOfTrack) return;
    const parsedTime = parseHourMinute(chipDraft.trim(), { allow24: false });
    if (!parsedTime) {
      setChipError('请输入有效的 HH:mm 时间（00:00–23:59）');
      return;
    }
    const normalizedTime = `${String(parsedTime.hour).padStart(2, '0')}:${String(parsedTime.minute).padStart(2, '0')}`;
    const candidateBed = kind === 'bed' ? normalizedTime : minToHm(bedMinutes);
    const candidateWake = kind === 'wake' ? normalizedTime : minToHm(wakeMinutes);
    const bed = toTrackMinutes(candidateBed);
    const wake = toTrackMinutes(candidateWake);
    if (bed < SLEEP_TRACK_START || bed > SLEEP_TRACK_END || wake < SLEEP_TRACK_START || wake > SLEEP_TRACK_END || bed >= wake) {
      setChipError(READONLY_TRACK_MESSAGE);
      return;
    }
    const inBed = wake - bed;
    const net = Math.max(0, inBed - latency);
    if (inBed < 60) {
      const msg = '快捷微调在床时长至少需 1 小时，短时小睡请用「完整编辑」';
      setChipError(msg);
      toast?.showToast(msg);
      return;
    }
    if (inBed > 960) {
      const msg = '在床时长不能超过 16 小时，请检查起止时间';
      setChipError(msg);
      toast?.showToast(msg);
      return;
    }
    if (net < 30) {
      const msg = '净睡眠时长不能少于 30 分钟，请调整起止时间或入睡耗时';
      setChipError(msg);
      toast?.showToast(msg);
      return;
    }
    setChipError(null);
    latestRef.current = { ...latestRef.current, bed, wake, latency };
    setBedMinutes(bed);
    setWakeMinutes(wake);
    commitValues({ bed, wake, latency });
  };

  const cycleAwakenings = () => {
    const current = latestRef.current;
    const baseAwakenings = current.awakenings ?? 0;
    if (baseAwakenings > 4) {
      toast?.showToast('夜醒次数超过 4 次，请点击「完整编辑」调整');
      return;
    }
    const next = baseAwakenings >= 4 ? 0 : baseAwakenings + 1;
    latestRef.current = { ...current, awakenings: next };
    setAwakenings(next);
    commitValues({ bed: current.bed, wake: current.wake, latency: current.latency }, next);
  };

  const diff = previousNet != null ? win.net - previousNet : null;

  const renderChipSlot = (kind: Exclude<SleepChipEditorKind, null>, label: string, testId: string) => {
    if (chipEditor === kind) {
      return (
        <input
          type={kind === 'latency' ? 'number' : 'time'}
          className="chip"
          value={chipDraft}
          min={kind === 'latency' ? 0 : undefined}
          max={kind === 'latency' ? maxLatencyMinutes : undefined}
          step={kind === 'latency' ? 5 : undefined}
          aria-label={kind === 'latency' ? '入睡耗时（分钟）' : (kind === 'bed' ? '入睡时间' : '起床时间')}
          autoFocus
          onChange={(event) => setChipDraft(event.target.value)}
          onBlur={commitChipEditor}
          onKeyDown={(event) => {
            if (isImeComposingEvent(event)) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              commitChipEditor();
            }
            if (event.key === 'Escape') {
              chipCommittedRef.current = true;
              setChipError(null);
              setChipEditor(null);
            }
          }}
        />
      );
    }
    const chipDisabled = isOutOfTrack && kind !== 'latency';
    return (
      <button
        type="button"
        className="chip"
        data-testid={testId}
        disabled={chipDisabled}
        title={chipDisabled ? READONLY_TRACK_MESSAGE : undefined}
        onClick={() => openChipEditor(kind)}
      >
        {label}
      </button>
    );
  };

  return (
    <>
      <div className="sleep-hero">
        <div>
          <span className="sleep-hero__label">净睡眠</span>
          <strong className="sleep-hero__value" data-testid="sleep-net-value">{fmtDur(win.net)}</strong>
        </div>
        <div className="sleep-hero__side">
          <span>在床总时长 <strong data-testid="sleep-inbed-value">{fmtDur(win.inBed)}</strong></span>
          <span>睡眠效率 <strong data-testid="sleep-eff-value">{Math.round((win.net / Math.max(1, win.inBed)) * 100)}%</strong></span>
        </div>
      </div>

      <div
        className={`sleep-track${isOutOfTrack ? ' is-readonly' : ''}`}
        data-testid="sleep-quick-track"
        data-readonly={isOutOfTrack ? 'true' : 'false'}
        data-sleep-dragging={dragging ? 'true' : undefined}
      >
        <div className="sleep-track__ticks" aria-hidden="true">
          {TICKS.map(([left, label]) => (
            <span key={label} style={{ insetInlineStart: `${left}%` }}>{label}</span>
          ))}
        </div>
        <div
          className="sleep-track__rail"
          ref={railRef}
          title={isOutOfTrack ? READONLY_TRACK_MESSAGE : '点击轨道可快速对齐最近时间点'}
          onPointerDown={handleRailPointerDown}
        >
          <div
            className="sleep-track__goal"
            style={{
              insetInlineStart: `${sleepTrackPct(23 * 60)}%`,
              inlineSize: `${sleepTrackPct(7 * 60) - sleepTrackPct(23 * 60)}%`,
            }}
            aria-hidden="true"
          />
          {!isOutOfTrack ? (
            <>
              <div
                className="sleep-track__latency"
                style={{ insetInlineStart: `${bedPct}%`, inlineSize: `${Math.max(0, latencyEnd - bedPct)}%` }}
              />
              <div
                className="sleep-track__bar"
                style={{ insetInlineStart: `${latencyEnd}%`, inlineSize: `${Math.max(0, wakePct - latencyEnd)}%` }}
              />
              <button
                type="button"
                role="slider"
                className={`sleep-handle${dragging === 'bed' ? ' is-dragging' : ''}`}
                data-handle="bed"
                data-testid="sleep-handle-bed"
                style={{ insetInlineStart: `${bedPct}%` }}
                aria-label="拖动或按方向键调整入睡时间"
                aria-valuemin={SLEEP_TRACK_START}
                aria-valuemax={Math.max(SLEEP_TRACK_START, bedMinutes > wakeMinutes - latency - 30 ? bedMinutes : wakeMinutes - latency - 30)}
                aria-valuenow={bedMinutes}
                aria-valuetext={minToHm(bedMinutes)}
                onPointerDown={(event) => startHandleDrag('bed', event)}
                onKeyDown={(event) => handleHandleKeyDown('bed', event)}
              >
                <ProtoMoonSolidIcon />
                <em className="sleep-handle__tip">{minToHm(bedMinutes)}</em>
              </button>
              <button
                type="button"
                role="slider"
                className={`sleep-handle${dragging === 'wake' ? ' is-dragging' : ''}`}
                data-handle="wake"
                data-testid="sleep-handle-wake"
                style={{ insetInlineStart: `${wakePct}%` }}
                aria-label="拖动或按方向键调整起床时间"
                aria-valuemin={Math.min(SLEEP_TRACK_END, wakeMinutes < bedMinutes + latency + 30 ? wakeMinutes : bedMinutes + latency + 30)}
                aria-valuemax={SLEEP_TRACK_END}
                aria-valuenow={wakeMinutes}
                aria-valuetext={minToHm(wakeMinutes)}
                onPointerDown={(event) => startHandleDrag('wake', event)}
                onKeyDown={(event) => handleHandleKeyDown('wake', event)}
              >
                <ProtoSunSolidIcon />
                <em className="sleep-handle__tip">{minToHm(wakeMinutes)}</em>
              </button>
            </>
          ) : null}
        </div>
        {isOutOfTrack ? (
          <div className="sleep-track__readonly-note" data-testid="sleep-track-readonly-note">
            {READONLY_TRACK_MESSAGE}
          </div>
        ) : chipError ? (
          <div className="sleep-track__readonly-note" role="alert" data-testid="sleep-chip-error">
            {chipError}
          </div>
        ) : null}
      </div>

      <div className="sleep-times" data-testid="sleep-times">
        {renderChipSlot('bed', `入睡 ${activeBedTime}`, 'sleep-bed-chip')}
        {renderChipSlot('wake', `起床 ${activeWakeTime}`, 'sleep-wake-chip')}
        {renderChipSlot('latency', `入睡耗时 ${latency}m`, 'sleep-latency-chip')}
        <button
          type="button"
          className={`chip sleep-awake-chip${(awakenings ?? 0) >= 2 ? ' is-warn' : ''}`}
          data-testid="sleep-awakenings-chip"
          title="点击切换夜醒次数"
          onClick={cycleAwakenings}
        >
          夜醒 {awakenings ?? 0} 次
        </button>
      </div>

      <div className="sleep-compare" data-testid="sleep-compare">
        {previousNet != null ? (
          <span className={`sleep-compare__chip${diff != null && diff < 0 ? ' is-down' : ''}`}>
            较前一晚 {diff != null && diff >= 0 ? '+' : '−'}{fmtSpan(Math.abs(diff ?? 0))}
          </span>
        ) : (
          <span className="sleep-compare__hint">没有前一晚数据可对比</span>
        )}
        {!isOutOfTrack ? (
          <span className="sleep-compare__hint" data-testid="sleep-compare-late">
            {(() => {
              const bedMin = hmToMin(activeBedTime);
              const bedLate = (bedMin < 720 ? bedMin + 1440 : bedMin) - 23 * 60;
              return `目标 23:00 入睡 · ${bedLate <= 0 ? '已达标' : `实际晚 ${fmtSpan(bedLate)}`}`;
            })()}
          </span>
        ) : null}
      </div>
    </>
  );
};

export default SleepQuickAdjust;

import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { SleepRecord } from '../../../types';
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
  nightAwakenings: number;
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
  const bed = toTrackMinutes(bedTime);
  const wake = toTrackMinutes(wakeTime);
  return bed > SLEEP_TRACK_END || wake > SLEEP_TRACK_END || bed >= wake;
};

type SleepChipEditorKind = 'bed' | 'wake' | 'latency' | null;

const clampBed = (value: number, wake: number, latencyMinutes: number): number =>
  Math.max(SLEEP_TRACK_START, Math.min(roundToStep(value), wake - latencyMinutes - 30));

const clampWake = (value: number, bed: number, latencyMinutes: number): number =>
  Math.min(SLEEP_TRACK_START + SLEEP_TRACK_SPAN, Math.max(roundToStep(value), bed + latencyMinutes + 30));

const SleepQuickAdjust: React.FC<SleepQuickAdjustProps> = ({
  record,
  previousNet,
  onCommit,
}) => {
  const [bedMinutes, setBedMinutes] = useState(() => toTrackMinutes(record.bedTime));
  const [wakeMinutes, setWakeMinutes] = useState(() => toTrackMinutes(record.wakeTime));
  const [latency, setLatency] = useState(() => Math.max(0, record.sleepLatencyMinutes ?? 0));
  const [awakenings, setAwakenings] = useState(() => record.nightAwakenings ?? 0);
  const [chipEditor, setChipEditor] = useState<SleepChipEditorKind>(null);
  const [chipDraft, setChipDraft] = useState('');
  const dragRef = useRef<{ kind: 'bed' | 'wake'; rect: DOMRect } | null>(null);
  const [dragging, setDragging] = useState<'bed' | 'wake' | null>(null);
  // 拖动期间的最新值镜像：pointerup 提交时闭包里的 state 已过期，用 ref 保证提交真实拖动结果。
  const latestRef = useRef({ bed: bedMinutes, wake: wakeMinutes, latency });

  const isOutOfTrack = isRecordOutOfTrack(record.bedTime, record.wakeTime);

  useEffect(() => {
    if (dragging || chipEditor) return;
    const nextBed = toTrackMinutes(record.bedTime);
    const nextWake = toTrackMinutes(record.wakeTime);
    const nextLatency = Math.max(0, record.sleepLatencyMinutes ?? 0);
    setBedMinutes(nextBed);
    setWakeMinutes(nextWake);
    setLatency(nextLatency);
    setAwakenings(record.nightAwakenings ?? 0);
    latestRef.current = { bed: nextBed, wake: nextWake, latency: nextLatency };
  }, [chipEditor, dragging, record.bedTime, record.nightAwakenings, record.sleepLatencyMinutes, record.wakeTime]);

  const activeBedTime = isOutOfTrack ? record.bedTime : minToHm(bedMinutes);
  const activeWakeTime = isOutOfTrack ? record.wakeTime : minToHm(wakeMinutes);

  const win = resolveSleepWindow({
    ...record,
    bedTime: activeBedTime,
    wakeTime: activeWakeTime,
    sleepLatencyMinutes: latency,
  });

  const commitValues = useCallback((next: { bed: number; wake: number; latency: number }, nextAwakenings?: number) => {
    const bedTime = isOutOfTrack ? record.bedTime : minToHm(next.bed);
    const wakeTime = isOutOfTrack ? record.wakeTime : minToHm(next.wake);
    const resolvedWin = resolveSleepWindow({
      ...record,
      bedTime,
      wakeTime,
      sleepLatencyMinutes: next.latency,
    });
    onCommit({
      bedTime,
      wakeTime,
      sleepLatencyMinutes: next.latency,
      nightAwakenings: nextAwakenings ?? awakenings,
      duration: resolvedWin.inBed,
    });
  }, [awakenings, isOutOfTrack, onCommit, record]);

  const applyMinutes = useCallback((kind: 'bed' | 'wake', rawMinutes: number) => {
    if (kind === 'bed') {
      const nextBed = clampBed(rawMinutes, latestRef.current.wake, latestRef.current.latency);
      latestRef.current = { ...latestRef.current, bed: nextBed };
      setBedMinutes(nextBed);
    } else {
      const nextWake = clampWake(rawMinutes, latestRef.current.bed, latestRef.current.latency);
      latestRef.current = { ...latestRef.current, wake: nextWake };
      setWakeMinutes(nextWake);
    }
  }, []);

  const bedPct = sleepTrackPct(bedMinutes);
  const wakePct = sleepTrackPct(wakeMinutes);
  const latencyEnd = Math.min(wakePct, bedPct + (latency / SLEEP_TRACK_SPAN) * 100);

  const railRef = useRef<HTMLDivElement | null>(null);

  const handleRailPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (isOutOfTrack) return;
    if ((event.target as HTMLElement).closest('[data-handle]')) return;
    const rect = railRef.current?.getBoundingClientRect();
    if (!rect) return;
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const clicked = SLEEP_TRACK_START + ratio * SLEEP_TRACK_SPAN;
    const kind = Math.abs(clicked - bedMinutes) <= Math.abs(clicked - wakeMinutes) ? 'bed' : 'wake';
    const nextBed = kind === 'bed' ? clampBed(clicked, wakeMinutes, latency) : bedMinutes;
    const nextWake = kind === 'wake' ? clampWake(clicked, bedMinutes, latency) : wakeMinutes;
    latestRef.current = { bed: nextBed, wake: nextWake, latency };
    setBedMinutes(nextBed);
    setWakeMinutes(nextWake);
    commitValues({ bed: nextBed, wake: nextWake, latency });
  };

  const startHandleDrag = (kind: 'bed' | 'wake', event: React.PointerEvent<HTMLButtonElement>) => {
    if (isOutOfTrack) return;
    event.preventDefault();
    const rect = railRef.current?.getBoundingClientRect();
    if (!rect) return;
    latestRef.current = { bed: bedMinutes, wake: wakeMinutes, latency };
    dragRef.current = { kind, rect };
    setDragging(kind);
    const onMove = (moveEvent: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const ratio = Math.min(1, Math.max(0, (moveEvent.clientX - drag.rect.left) / drag.rect.width));
      applyMinutes(drag.kind, SLEEP_TRACK_START + ratio * SLEEP_TRACK_SPAN);
    };
    const onUp = () => {
      dragRef.current = null;
      setDragging(null);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      commitValues({
        bed: latestRef.current.bed,
        wake: latestRef.current.wake,
        latency: latestRef.current.latency,
      });
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleHandleKeyDown = (kind: 'bed' | 'wake', event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (isOutOfTrack) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.shiftKey ? 15 : 5;
    const delta = event.key === 'ArrowRight' ? step : -step;
    const base = kind === 'bed' ? bedMinutes : wakeMinutes;
    const nextBed = kind === 'bed' ? clampBed(base + delta, wakeMinutes, latency) : bedMinutes;
    const nextWake = kind === 'wake' ? clampWake(base + delta, bedMinutes, latency) : wakeMinutes;
    latestRef.current = { bed: nextBed, wake: nextWake, latency };
    setBedMinutes(nextBed);
    setWakeMinutes(nextWake);
    commitValues({ bed: nextBed, wake: nextWake, latency });
  };

  const openChipEditor = (kind: Exclude<SleepChipEditorKind, null>) => {
    if (isOutOfTrack && kind !== 'latency') return;
    setChipEditor(kind);
    setChipDraft(kind === 'latency' ? String(latency) : (kind === 'bed' ? activeBedTime : activeWakeTime));
  };

  const commitChipEditor = () => {
    const kind = chipEditor;
    setChipEditor(null);
    if (!kind) return;
    if (kind === 'latency') {
      const value = Math.max(0, Math.min(120, Number(chipDraft) || 0));
      latestRef.current = { bed: bedMinutes, wake: wakeMinutes, latency: value };
      setLatency(value);
      commitValues({ bed: bedMinutes, wake: wakeMinutes, latency: value });
      return;
    }
    if (isOutOfTrack) return;
    if (!/^\d{1,2}:\d{2}$/.test(chipDraft.trim())) return;
    const candidateBed = kind === 'bed' ? chipDraft.trim() : minToHm(bedMinutes);
    const candidateWake = kind === 'wake' ? chipDraft.trim() : minToHm(wakeMinutes);
    const bed = toTrackMinutes(candidateBed);
    const wake = toTrackMinutes(candidateWake);
    const inBed = wake - bed;
    const net = Math.max(0, inBed - latency);
    if (inBed < 60 || inBed > 960 || net < 30) return;
    latestRef.current = { bed, wake, latency };
    setBedMinutes(bed);
    setWakeMinutes(wake);
    commitValues({ bed, wake, latency });
  };

  const cycleAwakenings = () => {
    const next = awakenings >= 4 ? 0 : awakenings + 1;
    setAwakenings(next);
    commitValues({ bed: bedMinutes, wake: wakeMinutes, latency }, next);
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
          max={kind === 'latency' ? 120 : undefined}
          step={kind === 'latency' ? 5 : undefined}
          aria-label={kind === 'latency' ? '入睡耗时（分钟）' : (kind === 'bed' ? '入睡时间' : '起床时间')}
          autoFocus
          onChange={(event) => setChipDraft(event.target.value)}
          onBlur={commitChipEditor}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            if (event.key === 'Enter') {
              event.preventDefault();
              commitChipEditor();
            }
            if (event.key === 'Escape') {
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
                className={`sleep-handle${dragging === 'bed' ? ' is-dragging' : ''}`}
                data-handle="bed"
                data-testid="sleep-handle-bed"
                style={{ insetInlineStart: `${bedPct}%` }}
                aria-label="拖动或按左右方向键调整入睡时间"
                onPointerDown={(event) => startHandleDrag('bed', event)}
                onKeyDown={(event) => handleHandleKeyDown('bed', event)}
              >
                <ProtoMoonSolidIcon />
                <em className="sleep-handle__tip">{minToHm(bedMinutes)}</em>
              </button>
              <button
                type="button"
                className={`sleep-handle${dragging === 'wake' ? ' is-dragging' : ''}`}
                data-handle="wake"
                data-testid="sleep-handle-wake"
                style={{ insetInlineStart: `${wakePct}%` }}
                aria-label="拖动或按左右方向键调整起床时间"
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
        ) : null}
      </div>

      <div className="sleep-times" data-testid="sleep-times">
        {renderChipSlot('bed', `入睡 ${activeBedTime}`, 'sleep-bed-chip')}
        {renderChipSlot('wake', `起床 ${activeWakeTime}`, 'sleep-wake-chip')}
        {renderChipSlot('latency', `入睡耗时 ${latency}m`, 'sleep-latency-chip')}
        <button
          type="button"
          className={`chip sleep-awake-chip${awakenings >= 2 ? ' is-warn' : ''}`}
          data-testid="sleep-awakenings-chip"
          title="点击切换夜醒次数"
          onClick={cycleAwakenings}
        >
          夜醒 {awakenings} 次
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
        <span className="sleep-compare__hint" data-testid="sleep-compare-late">
          {(() => {
            const bedMin = hmToMin(activeBedTime);
            const bedLate = (bedMin < 720 ? bedMin + 1440 : bedMin) - 23 * 60;
            return `目标 23:00 入睡 · ${bedLate <= 0 ? '已达标' : `实际晚 ${fmtSpan(bedLate)}`}`;
          })()}
        </span>
      </div>
    </>
  );
};

export default SleepQuickAdjust;

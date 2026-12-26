import type { FocusLog } from '../../types';
import { parseExportClockMinutes } from './exportFormatters';

export interface NormalizedFocusSegment {
  tag: string;
  start: number;
  end: number;
  duration: number;
  colorIdx: number;
}

export interface MergedFocusSession {
  tag: string;
  start: number;
  end: number;
  totalDuration: number;
  count: number;
  colorIdx: number;
}

export const buildNormalizedFocusSegments = (logs: FocusLog[]): {
  segments: NormalizedFocusSegment[];
  tagColorMap: Map<string, number>;
} => {
  const tagTotals = new Map<string, number>();
  logs.forEach((log) => {
    const duration = Number(log.duration);
    if (!Number.isFinite(duration) || duration <= 0) return;
    const tag = log.tag?.trim() || '无标签';
    tagTotals.set(tag, (tagTotals.get(tag) || 0) + duration);
  });

  const orderedTags = Array.from(tagTotals.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);
  const tagColorMap = new Map<string, number>();
  orderedTags.forEach((name, idx) => tagColorMap.set(name, idx));

  const segments: NormalizedFocusSegment[] = [];
  logs.forEach((log) => {
    const duration = Number(log.duration);
    if (!Number.isFinite(duration) || duration <= 0) return;
    const start = parseExportClockMinutes(log.startTime);
    if (start === null) return;
    const parsedEnd = parseExportClockMinutes(log.endTime);
    let end = parsedEnd === null ? start + duration : parsedEnd;
    if (end < start) {
      end += 24 * 60;
    } else if (end === start) {
      end = start + duration;
    }
    const span = Math.min(end - start, 24 * 60);
    if (span <= 0) return;
    end = start + span;
    const tag = log.tag?.trim() || '无标签';
    segments.push({
      tag,
      start,
      end,
      duration,
      colorIdx: tagColorMap.get(tag) ?? 0,
    });
  });

  segments.sort((a, b) => a.start - b.start);
  return { segments, tagColorMap };
};

export const mergeConsecutiveFocusLogs = (
  logs: FocusLog[],
  maxGapMinutes = 15,
): MergedFocusSession[] => {
  const { segments } = buildNormalizedFocusSegments(logs);
  if (!segments.length) return [];

  const merged: MergedFocusSession[] = [];
  segments.forEach((seg) => {
    const prev = merged[merged.length - 1];
    if (
      prev
      && prev.tag === seg.tag
      && seg.start - prev.end <= maxGapMinutes
      && seg.start >= prev.end - 5
    ) {
      prev.end = Math.max(prev.end, seg.end);
      prev.totalDuration += seg.duration;
      prev.count += 1;
    } else {
      merged.push({
        tag: seg.tag,
        start: seg.start,
        end: seg.end,
        totalDuration: seg.duration,
        count: 1,
        colorIdx: seg.colorIdx,
      });
    }
  });
  return merged;
};

export const computeCroppedFocusAxis = (segments: NormalizedFocusSegment[]): {
  axisStart: number;
  axisEnd: number;
} => {
  if (!segments.length) {
    return { axisStart: 0, axisEnd: 1440 };
  }
  let minStart = 1440;
  let maxEnd = 0;
  segments.forEach((seg) => {
    const clampedStart = Math.max(0, Math.min(1440, seg.start));
    const clampedEnd = Math.max(0, Math.min(2880, seg.end));
    if (clampedStart < minStart) minStart = clampedStart;
    if (clampedEnd > maxEnd) maxEnd = clampedEnd;
  });

  let axisStart = minStart > 60 ? Math.max(0, Math.floor((minStart - 1) / 60) * 60) : 0;
  let axisEnd = maxEnd > 1440
    ? Math.min(2880, Math.ceil(maxEnd / 60) * 60)
    : ((1440 - maxEnd) > 60 ? Math.min(1440, (Math.floor(maxEnd / 60) + 1) * 60) : 1440);

  if (axisEnd - axisStart < 240) {
    const upperLimit = maxEnd > 1440 ? 2880 : 1440;
    const need = 240 - (axisEnd - axisStart);
    const addLeft = Math.min(axisStart, Math.floor(need / 2 / 60) * 60);
    axisStart -= addLeft;
    axisEnd = Math.min(upperLimit, axisEnd + (need - addLeft));
    if (axisEnd - axisStart < 240) {
      axisStart = Math.max(0, axisEnd - 240);
    }
  }
  return { axisStart, axisEnd };
};

export const computeDayPeriodTotals = (segments: NormalizedFocusSegment[]) => {
  const result = {
    morning: { mins: 0, count: 0 },
    afternoon: { mins: 0, count: 0 },
    evening: { mins: 0, count: 0, overnightMins: 0 },
  };
  segments.forEach((seg) => {
    const span = Math.max(1, seg.end - seg.start);
    const scale = span > seg.duration ? seg.duration / span : 1;
    const mOverlap = Math.max(0, Math.min(seg.end, 720) - Math.max(seg.start, 0));
    const aOverlap = Math.max(0, Math.min(seg.end, 1080) - Math.max(seg.start, 720));
    const eOverlap = Math.max(0, Math.min(seg.end, 1440) - Math.max(seg.start, 1080));
    const overnightOverlap = Math.max(0, seg.end - Math.max(seg.start, 1440));
    if (mOverlap > 0) {
      result.morning.mins += mOverlap * scale;
      result.morning.count += 1;
    }
    if (aOverlap > 0) {
      result.afternoon.mins += aOverlap * scale;
      result.afternoon.count += 1;
    }
    if (eOverlap > 0 || overnightOverlap > 0) {
      result.evening.mins += (eOverlap + overnightOverlap) * scale;
      result.evening.overnightMins += overnightOverlap * scale;
      result.evening.count += 1;
    }
  });
  return result;
};

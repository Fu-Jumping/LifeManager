import type { FocusLog } from '../../types';
import { normalizeDayStartHour } from '../../utils/logicalDate';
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

export const buildNormalizedFocusSegments = (
  logs: FocusLog[],
  dayStartHour = 0,
): {
  segments: NormalizedFocusSegment[];
  tagColorMap: Map<string, number>;
} => {
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  const dayStartMinutes = normalizedHour * 60;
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
    let start = parseExportClockMinutes(log.startTime);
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
    if (normalizedHour > 0 && start < dayStartMinutes) {
      start += 24 * 60;
      end += 24 * 60;
    }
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
  dayStartHour = 0,
): MergedFocusSession[] => {
  const { segments } = buildNormalizedFocusSegments(logs, dayStartHour);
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

export const computeCroppedFocusAxis = (
  segments: NormalizedFocusSegment[],
  dayStartHour = 0,
): {
  axisStart: number;
  axisEnd: number;
} => {
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  const minBound = normalizedHour * 60;
  const maxBound = 1440 + minBound;
  if (!segments.length) {
    return { axisStart: minBound, axisEnd: maxBound };
  }
  let minStart = maxBound;
  let maxEnd = minBound;
  segments.forEach((seg) => {
    const shiftedStart = normalizedHour > 0 && seg.start < minBound ? seg.start + 1440 : seg.start;
    const shiftedEnd = normalizedHour > 0 && seg.start < minBound ? seg.end + 1440 : seg.end;
    const clampedStart = Math.max(minBound, Math.min(maxBound, shiftedStart));
    const clampedEnd = Math.max(minBound, Math.min(2880, shiftedEnd));
    if (clampedStart < minStart) minStart = clampedStart;
    if (clampedEnd > maxEnd) maxEnd = clampedEnd;
  });

  let axisStart = minStart > minBound + 60
    ? Math.max(minBound, Math.floor((minStart - 1) / 60) * 60)
    : minBound;
  let axisEnd = maxEnd > 1440
    ? Math.min(2880, Math.ceil(maxEnd / 60) * 60)
    : ((1440 - maxEnd) > 60 ? Math.min(1440, (Math.floor(maxEnd / 60) + 1) * 60) : 1440);

  if (axisEnd - axisStart < 240) {
    const upperLimit = maxEnd > 1440 ? 2880 : 1440;
    const need = 240 - (axisEnd - axisStart);
    const addLeft = Math.min(axisStart - minBound, Math.floor(need / 2 / 60) * 60);
    axisStart -= addLeft;
    axisEnd = Math.min(upperLimit, axisEnd + (need - addLeft));
    if (axisEnd - axisStart < 240) {
      axisStart = Math.max(minBound, axisEnd - 240);
    }
  }
  return { axisStart, axisEnd };
};

export const computeDayPeriodTotals = (
  segments: NormalizedFocusSegment[],
  dayStartHour = 0,
) => {
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  const dayStartMinutes = normalizedHour * 60;
  const result = {
    morning: { mins: 0, count: 0 },
    afternoon: { mins: 0, count: 0 },
    evening: { mins: 0, count: 0, overnightMins: 0 },
  };
  segments.forEach((seg) => {
    const segStart = normalizedHour > 0 && seg.start < dayStartMinutes ? seg.start + 1440 : seg.start;
    const segEnd = normalizedHour > 0 && seg.start < dayStartMinutes ? seg.end + 1440 : seg.end;
    const span = Math.max(1, segEnd - segStart);
    const scale = span > seg.duration ? seg.duration / span : 1;
    const mOverlap = Math.max(0, Math.min(segEnd, 720) - Math.max(segStart, dayStartMinutes));
    const aOverlap = Math.max(0, Math.min(segEnd, 1080) - Math.max(segStart, 720));
    const eOverlap = Math.max(0, Math.min(segEnd, 1440) - Math.max(segStart, 1080));
    const overnightOverlap = Math.max(0, segEnd - Math.max(segStart, 1440));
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

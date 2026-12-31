import { describe, expect, it } from 'vitest';
import dayjs from 'dayjs';
import {
  buildFocusLogDraftFromForm,
  findFocusLogConflicts,
  isFocusLogDraftInFuture,
  isLogicalDayEndBoundary,
  resolveFocusFormTimeRange,
} from './focusLogForm';

describe('focusLogForm', () => {
  it('treats the selected date as the end date when only endTime is provided', () => {
    const draft = buildFocusLogDraftFromForm({
      date: '2026-03-20',
      endTime: '00:10',
      duration: 20,
      tag: 'Late Focus',
    });

    expect(draft).toMatchObject({
      date: '2026-03-19',
      startTime: '23:50',
      endTime: '00:10',
      duration: 20,
      tag: 'Late Focus',
    });
  });

  it('detects conflicts on the next-day slice for a cross-midnight draft', () => {
    const draft = buildFocusLogDraftFromForm({
      date: '2026-03-19',
      startTime: '23:50',
      endTime: '00:10',
      duration: 20,
      tag: 'Night Study',
      allowCrossMidnight: true,
    });

    const conflicts = findFocusLogConflicts(draft, [
      {
        id: 'existing-1',
        date: '2026-03-20',
        startTime: '00:05',
        endTime: '00:20',
        duration: 15,
        tag: 'After Midnight',
      },
    ]);

    expect(conflicts).toHaveLength(1);
    expect(conflicts[0]).toMatchObject({
      id: 'existing-1',
      date: '2026-03-20',
      startTime: '00:05',
      endTime: '00:20',
    });
  });

  it('flags a cross-midnight draft as future when its true end datetime is after now', () => {
    const draft = buildFocusLogDraftFromForm({
      date: '2026-03-19',
      startTime: '23:50',
      duration: 30,
      tag: 'Future Slice',
    });

    expect(isFocusLogDraftInFuture(draft, dayjs('2026-03-19T23:55:00'))).toBe(true);
    expect(isFocusLogDraftInFuture(draft, dayjs('2026-03-20T00:30:00'))).toBe(false);
  });

  it('does not treat sibling slices from the same session as conflicts while editing', () => {
    const draft = buildFocusLogDraftFromForm({
      date: '2026-03-19',
      startTime: '23:50',
      endTime: '00:10',
      duration: 20,
      tag: 'Night Study',
      sessionId: 'session-1',
      allowCrossMidnight: true,
    });

    const conflicts = findFocusLogConflicts(
      draft,
      [
        {
          id: 'focus-1',
          sessionId: 'session-1',
          date: '2026-03-19',
          startTime: '23:50',
          endTime: '00:00',
          duration: 10,
          tag: 'Night Study',
        },
        {
          id: 'focus-2',
          sessionId: 'session-1',
          date: '2026-03-20',
          startTime: '00:00',
          endTime: '00:10',
          duration: 10,
          tag: 'Night Study',
        },
      ],
      { excludeIds: ['focus-1'], excludeSessionIds: ['session-1'] },
    );

    expect(conflicts).toEqual([]);
  });

  it('rejects equal startTime and endTime', () => {
    expect(() => buildFocusLogDraftFromForm({
      date: '2026-03-19',
      startTime: '10:00',
      endTime: '10:00',
      duration: 0,
      tag: 'Zero',
    })).toThrow('开始时间与结束时间不能相同');
  });

  it('rejects endTime earlier than startTime unless allowCrossMidnight is true', () => {
    expect(() => buildFocusLogDraftFromForm({
      date: '2026-03-19',
      startTime: '23:50',
      endTime: '00:10',
      duration: 20,
      tag: 'Night Study',
    })).toThrow('结束时间不能早于开始时间；如跨零点请勾选“跨午夜”');
  });

  it('ignores soft-deleted focus logs when checking conflicts', () => {
    const draft = buildFocusLogDraftFromForm({
      date: '2026-03-19',
      startTime: '10:00',
      endTime: '10:30',
      duration: 30,
      tag: 'Morning Focus',
    });

    const conflicts = findFocusLogConflicts(draft, [
      {
        id: 'deleted-log',
        date: '2026-03-19',
        startTime: '10:10',
        endTime: '10:20',
        duration: 10,
        tag: 'Deleted',
        deletedAt: '2026-03-19T11:00:00.000Z',
      },
    ]);

    expect(conflicts).toEqual([]);
  });

  it('detects real conflicts and rejects false conflicts under dayStartHour > 0', () => {
    const draft = buildFocusLogDraftFromForm(
      {
        date: '2026-04-10',
        startTime: '00:30',
        endTime: '01:30',
        duration: 60,
        tag: 'Late Study',
      },
      { dayStartHour: 4, dateKind: 'logical' },
    );

    const conflicts = findFocusLogConflicts(
      draft,
      [
        {
          id: 'real-overlap',
          date: '2026-04-10',
          startTime: '23:30',
          endTime: '01:00',
          duration: 90,
          tag: 'Overlap',
        },
        {
          id: 'previous-logical-day',
          date: '2026-04-09',
          startTime: '23:30',
          endTime: '01:00',
          duration: 90,
          tag: 'Yesterday',
        },
      ],
      { dayStartHour: 4, draftDateKind: 'logical' },
    );

    expect(conflicts.map((item) => item.id)).toEqual(['real-overlap']);

    const futureDraft = buildFocusLogDraftFromForm(
      {
        date: '2026-04-10',
        startTime: '02:30',
        endTime: '03:30',
        duration: 60,
        tag: 'Future Late Study',
      },
      { dayStartHour: 4, dateKind: 'logical' },
    );
    expect(isFocusLogDraftInFuture(futureDraft, dayjs('2026-04-11T01:30:00'), { dayStartHour: 4, dateKind: 'logical' })).toBe(true);
  });

  it('rejects duration >= 1440, <= 0, or greater than the start/end span', () => {
    expect(() => buildFocusLogDraftFromForm({
      date: '2026-03-19',
      startTime: '10:00',
      duration: 1440,
      tag: 'Too Long',
    })).toThrow('专注时长须在 1 到 1439 分钟之间');

    expect(() => buildFocusLogDraftFromForm({
      date: '2026-03-19',
      startTime: '10:00',
      duration: 0,
      tag: 'Zero',
    })).toThrow('专注时长须在 1 到 1439 分钟之间');

    expect(() => buildFocusLogDraftFromForm({
      date: '2026-03-19',
      startTime: '10:00',
      endTime: '10:30',
      duration: 60,
      tag: 'Over Span',
    })).toThrow('专注时长不能超过起止时间跨度');
  });

  it('CALFOC-4: supports dayStartHour (0..12) end-boundary ranges without requiring allowCrossMidnight', () => {
    expect(isLogicalDayEndBoundary('04:00', 4, 'logical')).toBe(true);
    expect(isLogicalDayEndBoundary('04:00', 4, 'physical')).toBe(false);
    expect(isLogicalDayEndBoundary('00:00', 0, 'logical')).toBe(false);
    expect(isLogicalDayEndBoundary('12:00', 12, 'logical')).toBe(true);

    const lateSplitFirstSlice = resolveFocusFormTimeRange({
      date: '2026-04-10',
      startTime: '23:30',
      endTime: '04:00',
      allowCrossMidnight: false,
      dayStartHour: 4,
      dateKind: 'logical',
    });
    expect(lateSplitFirstSlice).toMatchObject({
      ok: true,
      durationMinutes: 270,
      isLogicalEndBoundary: true,
    });

    const earlyMorningToBoundary = resolveFocusFormTimeRange({
      date: '2026-04-10',
      startTime: '02:00',
      endTime: '04:00',
      allowCrossMidnight: false,
      dayStartHour: 4,
      dateKind: 'logical',
    });
    expect(earlyMorningToBoundary).toMatchObject({
      ok: true,
      durationMinutes: 120,
      isLogicalEndBoundary: true,
    });

    const noonBoundary = resolveFocusFormTimeRange({
      date: '2026-04-10',
      startTime: '09:30',
      endTime: '12:00',
      allowCrossMidnight: false,
      dayStartHour: 12,
      dateKind: 'logical',
    });
    expect(noonBoundary).toMatchObject({
      ok: true,
      durationMinutes: 150,
      isLogicalEndBoundary: true,
    });

    // 等于自身起止时刻仍拒绝
    const sameBoundary = resolveFocusFormTimeRange({
      date: '2026-04-10',
      startTime: '04:00',
      endTime: '04:00',
      allowCrossMidnight: false,
      dayStartHour: 4,
      dateKind: 'logical',
    });
    expect(sameBoundary).toMatchObject({ ok: false, reason: 'same' });

    // 超过换日点（02:00-04:30）未勾选跨午夜仍拒绝
    const pastBoundary = resolveFocusFormTimeRange({
      date: '2026-04-10',
      startTime: '02:00',
      endTime: '04:30',
      allowCrossMidnight: false,
      dayStartHour: 4,
      dateKind: 'logical',
    });
    expect(pastBoundary).toMatchObject({ ok: false, reason: 'end_before_start' });

    // buildFocusLogDraftFromForm 直接构出有效草稿
    const draft1 = buildFocusLogDraftFromForm(
      {
        date: '2026-04-10',
        startTime: '23:30',
        endTime: '04:00',
        duration: 270,
        tag: '系统切片第一段',
        allowCrossMidnight: false,
      },
      { dayStartHour: 4, dateKind: 'logical' },
    );
    expect(draft1).toMatchObject({
      date: '2026-04-10',
      startTime: '23:30',
      endTime: '04:00',
      duration: 270,
    });
  });

  it('TM-06: respects allowCrossMidnight and advances 00:00 under dayStartHour=0 when only endTime is provided', () => {
    const crossMidnightEndOnly = buildFocusLogDraftFromForm(
      {
        date: '2026-04-01',
        endTime: '00:30',
        duration: 60,
        tag: '跨午夜结束补录',
        allowCrossMidnight: true,
      },
      { dayStartHour: 0, dateKind: 'logical' },
    );
    expect(crossMidnightEndOnly).toMatchObject({
      date: '2026-04-01',
      startTime: '23:30',
      endTime: '00:30',
      duration: 60,
    });

    const zeroBoundaryEndOnly = buildFocusLogDraftFromForm(
      {
        date: '2026-04-01',
        endTime: '00:00',
        duration: 60,
        tag: '零点结束补录',
      },
      { dayStartHour: 0, dateKind: 'logical' },
    );
    expect(zeroBoundaryEndOnly).toMatchObject({
      date: '2026-04-01',
      startTime: '23:00',
      endTime: '00:00',
      duration: 60,
    });

    // dayStartHour > 0 且仅填凌晨结束时间（01:00 < 04:00）并勾选跨午夜时，不得双重 +1 天导致跳到次日
    const logicalEarlyMorningEndOnly = buildFocusLogDraftFromForm(
      {
        date: '2026-04-10',
        endTime: '01:00',
        duration: 90,
        tag: '熬夜结束补录',
        allowCrossMidnight: true,
      },
      { dayStartHour: 4, dateKind: 'logical' },
    );
    expect(logicalEarlyMorningEndOnly).toMatchObject({
      date: '2026-04-10',
      startTime: '23:30',
      endTime: '01:00',
      duration: 90,
    });
  });

  it('TM-33: treats 24-hour full-day slices (startTime === endTime) as +1 day for conflicts and future checks', () => {
    const fullDaySlice = {
      id: 'slice-24h',
      date: '2026-04-10',
      startTime: '04:00',
      endTime: '04:00',
      duration: 1440,
      tag: '全天切片',
    };
    const draft = buildFocusLogDraftFromForm(
      {
        date: '2026-04-10',
        startTime: '10:00',
        endTime: '11:00',
        duration: 60,
        tag: '重叠测试',
      },
      { dayStartHour: 4, dateKind: 'logical' },
    );
    expect(findFocusLogConflicts(draft, [fullDaySlice], { dayStartHour: 4 }).map((item) => item.id)).toEqual([
      'slice-24h',
    ]);
    expect(
      isFocusLogDraftInFuture(fullDaySlice, dayjs('2026-04-10T12:00:00'), { dayStartHour: 4, dateKind: 'logical' }),
    ).toBe(true);
    expect(
      isFocusLogDraftInFuture(fullDaySlice, dayjs('2026-04-11T05:00:00'), { dayStartHour: 4, dateKind: 'logical' }),
    ).toBe(false);
  });

  it('TM-10: validates DST gap on the final resolved calendar date after cross-midnight/boundary shift', () => {
    // 非 DST 缺口时区仍需验证 23:00 -> 24:00 及跨日顺序不误判
    const to24 = resolveFocusFormTimeRange({
      date: '2026-03-08',
      startTime: '23:00',
      endTime: '24:00',
      allowCrossMidnight: false,
      dayStartHour: 0,
      dateKind: 'logical',
    });
    expect(to24).toMatchObject({ ok: true, durationMinutes: 60 });

    const crossNextDay = resolveFocusFormTimeRange({
      date: '2026-03-08',
      startTime: '23:00',
      endTime: '02:00',
      allowCrossMidnight: true,
      dayStartHour: 0,
      dateKind: 'logical',
    });
    expect(crossNextDay).toMatchObject({ ok: true, durationMinutes: 180 });
  });
});

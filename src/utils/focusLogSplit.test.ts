import { describe, expect, it } from 'vitest';
import { splitFocusSpanAcrossMidnight } from './focusLogSplit';

describe('splitFocusSpanAcrossMidnight', () => {
  it('returns one record for a same-day span', () => {
    const logs = splitFocusSpanAcrossMidnight({
      date: '2026-03-19',
      startTime: '10:00',
      endTime: '10:30',
      duration: 30,
      tag: 'Study',
    });

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      date: '2026-03-19',
      startTime: '10:00',
      endTime: '10:30',
      duration: 30,
      tag: 'Study',
    });
  });

  it('splits a cross-midnight span into two daily logs', () => {
    const logs = splitFocusSpanAcrossMidnight({
      date: '2026-03-19',
      startTime: '23:50',
      endTime: '00:10',
      duration: 20,
      tag: 'Deep Work',
      taskId: 'task-1',
      habitId: 'habit-1',
    });

    expect(logs).toHaveLength(2);
    expect(
      logs.map((log) => ({
        date: log.date,
        startTime: log.startTime,
        endTime: log.endTime,
        duration: log.duration,
        taskId: log.taskId,
        habitId: log.habitId,
      })),
    ).toEqual([
      {
        date: '2026-03-19',
        startTime: '23:50',
        endTime: '00:00',
        duration: 10,
        taskId: 'task-1',
        habitId: 'habit-1',
      },
      {
        date: '2026-03-20',
        startTime: '00:00',
        endTime: '00:10',
        duration: 10,
        taskId: 'task-1',
        habitId: 'habit-1',
      },
    ]);
  });

  it('keeps a late-night span before dayStartHour unsplit on the logical day', () => {
    const logs = splitFocusSpanAcrossMidnight(
      {
        date: '2026-12-17',
        startTime: '23:30',
        endTime: '01:30',
        duration: 120,
        tag: 'Late Study',
      },
      { dayStartHour: 3 },
    );

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      date: '2026-12-17',
      startTime: '23:30',
      endTime: '01:30',
      duration: 120,
    });
  });

  it('splits at dayStartHour when the span crosses the logical day boundary', () => {
    const logs = splitFocusSpanAcrossMidnight(
      {
        date: '2026-12-17',
        startTime: '23:30',
        endTime: '04:00',
        duration: 270,
        tag: 'All Nighter',
      },
      { dayStartHour: 3 },
    );

    expect(logs).toHaveLength(2);
    expect(logs.map((log) => ({
      date: log.date,
      startTime: log.startTime,
      endTime: log.endTime,
      duration: log.duration,
    }))).toEqual([
      {
        date: '2026-12-17',
        startTime: '23:30',
        endTime: '03:00',
        duration: 210,
      },
      {
        date: '2026-12-18',
        startTime: '03:00',
        endTime: '04:00',
        duration: 60,
      },
    ]);
  });

  it('assigns an early-morning span before dayStartHour to the previous logical day', () => {
    const logs = splitFocusSpanAcrossMidnight(
      {
        date: '2026-12-18',
        startTime: '01:00',
        endTime: '02:00',
        duration: 60,
        tag: 'After Midnight',
      },
      { dayStartHour: 3 },
    );

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      date: '2026-12-17',
      startTime: '01:00',
      endTime: '02:00',
      duration: 60,
    });
  });

  it('keeps logical date idempotent when dateKind is logical for early-morning logs', () => {
    const logs = splitFocusSpanAcrossMidnight(
      {
        date: '2026-04-10',
        startTime: '01:00',
        endTime: '01:30',
        duration: 30,
        tag: 'Late Edit',
      },
      { dayStartHour: 4, dateKind: 'logical' },
    );

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      date: '2026-04-10',
      startTime: '01:00',
      endTime: '01:30',
      duration: 30,
    });
  });

  it('drops zero-minute ghost slices while preserving total duration', () => {
    const logs = splitFocusSpanAcrossMidnight({
      date: '2026-03-19',
      startTime: '23:59',
      endTime: '00:01',
      duration: 1,
      tag: 'Short Cross Midnight',
    });

    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({
      date: '2026-03-19',
      duration: 1,
    });
  });

  it('falls back safely to one record when date/time is invalid or duration is NaN', () => {
    const invalidTime = splitFocusSpanAcrossMidnight({
      date: '2026-04-10',
      startTime: 'bad',
      endTime: '10:00',
      duration: 30,
      tag: 'Bad Time',
    });
    expect(invalidTime).toHaveLength(1);
    expect(invalidTime[0]).toMatchObject({ date: '2026-04-10', duration: 30 });

    const nanDuration = splitFocusSpanAcrossMidnight({
      date: '2026-04-10',
      startTime: '09:00',
      endTime: '09:30',
      duration: Number.NaN,
      tag: 'NaN Duration',
    });
    expect(nanDuration).toHaveLength(1);
    expect(nanDuration[0]).toMatchObject({ date: '2026-04-10', duration: 0 });
  });
});

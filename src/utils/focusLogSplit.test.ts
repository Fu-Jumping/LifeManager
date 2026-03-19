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
});

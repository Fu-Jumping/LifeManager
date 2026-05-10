// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizeDailyWaterRecord } from '../commands/waterModel';
import { mergeSettings } from '../shared/settings';
import type {
  Course,
  CourseException,
  DailyWater,
  DBData,
  DietFavorite,
  DietRecord,
  Semester,
  SleepRecord,
  TaskOccurrenceRecord,
  WeeklyReview,
} from '../types';
import type { SyncRecordEnvelope } from '../types/sync';
import { applySyncRecordsToSnapshot } from './syncApply';

const createSnapshot = (): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [
    {
      id: 'review-1',
      startDate: '2026-03-16',
      endDate: '2026-03-22',
      content: 'Existing review',
      nextWeekPlan: 'Keep going',
      statsSnapshot: {
        totalFocusMinutes: 180,
        completedTasks: 6,
        completionRate: 0.6,
      },
      createdAt: '2026-03-23T08:00:00.000Z',
      updatedAt: '2026-03-23T08:00:00.000Z',
      deletedAt: null,
    },
  ],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [
    normalizeDailyWaterRecord({
      id: 'water:2026-03-23',
      date: '2026-03-23',
      goal: 2000,
      goalUpdatedAt: '2026-03-23T08:00:00.000Z',
      createdAt: '2026-03-23T08:00:00.000Z',
      updatedAt: '2026-03-23T09:00:00.000Z',
      intakes: [
        {
          intakeId: 'intake-a',
          time: '09:00',
          amount: 200,
          createdAt: '2026-03-23T09:00:00.000Z',
          updatedAt: '2026-03-23T09:00:00.000Z',
        },
      ],
    }),
  ],
  settings: mergeSettings({}),
});

describe('syncApply expanded domains', () => {
  it('applies taskOccurrence records with last-write-wins semantics', () => {
    const occurrence: TaskOccurrenceRecord = {
      id: 'task-1:2026-03-24',
      taskId: 'task-1',
      occurrenceDate: '2026-03-24',
      statusOverride: 'completed',
      createdAt: '2026-03-24T08:00:00.000Z',
      updatedAt: '2026-03-24T10:00:00.000Z',
    };

    const result = applySyncRecordsToSnapshot(createSnapshot(), [
      {
        domain: 'taskOccurrences',
        recordId: occurrence.id,
        operation: 'upsert',
        payload: occurrence,
        updatedAt: occurrence.updatedAt,
        deviceId: 'device-remote',
        idempotencyKey: 'remote-task-occurrence-1',
      },
      {
        domain: 'taskOccurrences',
        recordId: occurrence.id,
        operation: 'delete',
        payload: null,
        updatedAt: '2026-03-24T11:00:00.000Z',
        deletedAt: '2026-03-24T11:00:00.000Z',
        deviceId: 'device-remote',
        idempotencyKey: 'remote-task-occurrence-delete-1',
      },
    ] as SyncRecordEnvelope[]);

    expect(result.appliedCount).toBe(2);
    expect(result.snapshot.taskOccurrences).toEqual([
      expect.objectContaining({
        id: 'task-1:2026-03-24',
        deletedAt: '2026-03-24T11:00:00.000Z',
        updatedAt: '2026-03-24T11:00:00.000Z',
      }),
    ]);
  });

  it('does not apply identical water record echoes back onto the same snapshot', () => {
    const localWaterRecord = normalizeDailyWaterRecord({
      id: 'water:2026-03-23',
      date: '2026-03-23',
      goal: 2000,
      goalUpdatedAt: '2026-03-23T10:03:00.000Z',
      createdAt: '2026-03-23T10:03:00.000Z',
      updatedAt: '2026-03-23T10:03:00.000Z',
      intakes: [
        {
          intakeId: 'intake-a',
          time: '10:03',
          amount: 300,
          createdAt: '2026-03-23T10:03:00.000Z',
          updatedAt: '2026-03-23T10:03:00.000Z',
          deletedAt: null,
        },
      ],
    });

    const result = applySyncRecordsToSnapshot(
      {
        ...createSnapshot(),
        waterRecords: [localWaterRecord],
      },
      [
        {
          domain: 'waterRecords',
          recordId: localWaterRecord.id,
          operation: 'upsert',
          payload: structuredClone(localWaterRecord),
          updatedAt: localWaterRecord.updatedAt,
          deletedAt: localWaterRecord.deletedAt,
          deviceId: 'device-self',
          idempotencyKey: 'self-water-echo-1',
        },
      ] satisfies SyncRecordEnvelope[],
    );
    expect(result.appliedCount).toBe(0);
    expect(result.snapshot.waterRecords).toEqual([localWaterRecord]);
  });

  it('applies expanded-domain pull records and merges waterRecords by goal and intakeId', () => {
    const sleepRecord: SleepRecord = {
      id: 'sleep-1',
      date: '2026-03-23',
      bedTime: '23:30',
      wakeTime: '07:30',
      duration: 480,
      quality: 4,
      tags: ['stable'],
      createdAt: '2026-03-23T10:01:00.000Z',
      updatedAt: '2026-03-23T10:01:00.000Z',
      deletedAt: null,
    };
    const dietRecord: DietRecord = {
      id: 'diet-1',
      date: '2026-03-23',
      time: '12:00',
      type: 'lunch',
      name: 'Chicken Rice',
      tags: ['homemade'],
      createdAt: '2026-03-23T10:02:00.000Z',
      updatedAt: '2026-03-23T10:02:00.000Z',
      deletedAt: null,
    };
    const dietFavorite: DietFavorite = {
      id: 'favorite-1',
      name: 'Chicken Rice',
      icons: ['FaBowlRice', 'FaDrumstickBite'],
      tags: ['homemade'],
      feeling: 'perfect',
      createdAt: '2026-03-23T10:02:30.000Z',
      updatedAt: '2026-03-23T10:02:30.000Z',
      deletedAt: null,
      lastUsedAt: null,
    };
    const course: Course = {
      id: 'course-1',
      name: 'Linear Algebra',
      teacher: 'Prof. Banach',
      color: '#1677ff',
      defaultLocation: 'Room 101',
      schedule: [
        {
          id: 'course-schedule-1',
          dayOfWeek: 1,
          startTime: '08:00',
          endTime: '09:35',
          location: 'Room 101',
          weekType: 'all',
          startWeek: 1,
          endWeek: 16,
        },
      ],
      semesterId: 'semester-1',
      createdAt: '2026-03-23T10:03:00.000Z',
      updatedAt: '2026-03-23T10:03:00.000Z',
      deletedAt: null,
    };
    const courseException: CourseException = {
      id: 'course-exception-1',
      courseId: 'course-1',
      originalDate: '2026-03-24',
      type: 'modify',
      newStartTime: '10:00',
      newEndTime: '11:35',
      newLocation: 'Room 202',
      createdAt: '2026-03-23T10:04:00.000Z',
      updatedAt: '2026-03-23T10:04:00.000Z',
      deletedAt: null,
    };
    const semester: Semester = {
      id: 'semester-1',
      name: '2026 Spring',
      startDate: '2026-02-23',
      totalWeeks: 18,
      isCurrent: true,
      createdAt: '2026-03-23T10:05:00.000Z',
      updatedAt: '2026-03-23T10:05:00.000Z',
      deletedAt: null,
    };
    const remoteWaterRecord: DailyWater = normalizeDailyWaterRecord({
      id: 'water:2026-03-23',
      date: '2026-03-23',
      goal: 2500,
      goalUpdatedAt: '2026-03-23T10:06:00.000Z',
      createdAt: '2026-03-23T08:00:00.000Z',
      updatedAt: '2026-03-23T10:06:00.000Z',
      intakes: [
        {
          intakeId: 'intake-b',
          time: '10:06',
          amount: 500,
          createdAt: '2026-03-23T10:06:00.000Z',
          updatedAt: '2026-03-23T10:06:00.000Z',
        },
      ],
    });

    const result = applySyncRecordsToSnapshot(createSnapshot(), [
      {
        domain: 'sleepRecords',
        recordId: sleepRecord.id,
        operation: 'upsert',
        payload: sleepRecord,
        updatedAt: sleepRecord.updatedAt,
        deviceId: 'device-remote',
        idempotencyKey: 'remote-sleep-1',
      },
      {
        domain: 'dietRecords',
        recordId: dietRecord.id,
        operation: 'upsert',
        payload: dietRecord,
        updatedAt: dietRecord.updatedAt,
        deviceId: 'device-remote',
        idempotencyKey: 'remote-diet-1',
      },
      {
        domain: 'dietFavorites',
        recordId: dietFavorite.id,
        operation: 'upsert',
        payload: dietFavorite,
        updatedAt: dietFavorite.updatedAt,
        deviceId: 'device-remote',
        idempotencyKey: 'remote-diet-favorite-1',
      },
      {
        domain: 'courses',
        recordId: course.id,
        operation: 'upsert',
        payload: course,
        updatedAt: course.updatedAt,
        deviceId: 'device-remote',
        idempotencyKey: 'remote-course-1',
      },
      {
        domain: 'courseExceptions',
        recordId: courseException.id,
        operation: 'upsert',
        payload: courseException,
        updatedAt: courseException.updatedAt,
        deviceId: 'device-remote',
        idempotencyKey: 'remote-course-exception-1',
      },
      {
        domain: 'semesters',
        recordId: semester.id,
        operation: 'upsert',
        payload: semester,
        updatedAt: semester.updatedAt,
        deviceId: 'device-remote',
        idempotencyKey: 'remote-semester-1',
      },
      {
        domain: 'waterRecords',
        recordId: remoteWaterRecord.id,
        operation: 'upsert',
        payload: remoteWaterRecord,
        updatedAt: remoteWaterRecord.updatedAt,
        deviceId: 'device-remote',
        idempotencyKey: 'remote-water-1',
      },
      {
        domain: 'weeklyReviews',
        recordId: 'review-1',
        operation: 'delete',
        payload: null,
        updatedAt: '2026-03-23T10:07:00.000Z',
        deletedAt: '2026-03-23T10:07:00.000Z',
        deviceId: 'device-remote',
        idempotencyKey: 'remote-review-1-delete',
      },
    ] satisfies SyncRecordEnvelope[]);

    expect(result.appliedCount).toBe(8);
    expect(result.snapshot.sleepRecords).toEqual([
      expect.objectContaining({
        ...sleepRecord,
        naps: [],
        source: 'sync',
        sourceUpdatedAt: sleepRecord.updatedAt,
      }),
    ]);
    expect(result.snapshot.dietRecords).toEqual([dietRecord]);
    expect(result.snapshot.dietFavorites).toEqual([dietFavorite]);
    expect(result.snapshot.courses).toEqual([course]);
    expect(result.snapshot.courseExceptions).toEqual([courseException]);
    expect(result.snapshot.semesters).toEqual([semester]);
    expect(result.snapshot.weeklyReviews).toEqual([
      expect.objectContaining({
        id: 'review-1',
        deletedAt: '2026-03-23T10:07:00.000Z',
        updatedAt: '2026-03-23T10:07:00.000Z',
      }),
    ]);
    expect(result.snapshot.waterRecords).toEqual([
      expect.objectContaining({
        id: 'water:2026-03-23',
        goal: 2500,
        goalUpdatedAt: '2026-03-23T10:06:00.000Z',
        amount: 700,
      }),
    ]);
    expect(
      result.snapshot.waterRecords[0]?.intakes.map((intake) => intake.intakeId),
    ).toEqual(['intake-a', 'intake-b']);
  });

  it('preserves local sleep enhanced fields when sync upserts core sleep payload', () => {
    const localSleepRecord: SleepRecord = {
      id: 'sleep-local-1',
      date: '2026-03-23',
      bedTime: '23:10',
      wakeTime: '07:00',
      duration: 470,
      quality: 3,
      tags: ['manual-fixed'],
      sleepLatencyMinutes: 25,
      nightAwakenings: 2,
      wakeEnergy: 4,
      naps: [
        {
          id: 'nap-local-1',
          startTime: '13:00',
          endTime: '13:20',
          duration: 20,
          source: 'manual',
        },
      ],
      source: 'manual',
      sourceUpdatedAt: '2026-03-23T09:00:00.000Z',
      createdAt: '2026-03-23T08:00:00.000Z',
      updatedAt: '2026-03-23T09:00:00.000Z',
      deletedAt: null,
    };
    const remoteCorePayload: SleepRecord = {
      id: 'sleep-local-1',
      date: '2026-03-23',
      bedTime: '22:50',
      wakeTime: '06:40',
      duration: 470,
      quality: 4,
      tags: ['synced'],
      createdAt: '2026-03-23T08:00:00.000Z',
      updatedAt: '2026-03-23T11:00:00.000Z',
      deletedAt: null,
    };

    const result = applySyncRecordsToSnapshot(
      {
        ...createSnapshot(),
        sleepRecords: [localSleepRecord],
      },
      [
        {
          domain: 'sleepRecords',
          recordId: remoteCorePayload.id,
          operation: 'upsert',
          payload: remoteCorePayload,
          updatedAt: '2026-03-23T11:00:00.000Z',
          deviceId: 'device-remote',
          idempotencyKey: 'remote-sleep-core-upsert-1',
        },
      ] satisfies SyncRecordEnvelope[],
    );

    expect(result.appliedCount).toBe(1);
    expect(result.snapshot.sleepRecords).toEqual([
      expect.objectContaining({
        id: 'sleep-local-1',
        bedTime: '22:50',
        wakeTime: '06:40',
        quality: 4,
        tags: ['synced'],
        sleepLatencyMinutes: 25,
        nightAwakenings: 2,
        wakeEnergy: 4,
        naps: [
          expect.objectContaining({
            id: 'nap-local-1',
            duration: 20,
          }),
        ],
        source: 'manual',
        sourceUpdatedAt: '2026-03-23T09:00:00.000Z',
      }),
    ]);
  });
});

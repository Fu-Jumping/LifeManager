// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { normalizeExpandedSyncCollections } from './expandedSyncNormalization';

describe('expandedSyncNormalization sleep migration', () => {
  it('backfills legacy sleep records with local enhanced defaults', () => {
    const normalized = normalizeExpandedSyncCollections({
      sleepRecords: [
        {
          id: 'sleep-legacy-1',
          date: '2026-03-23',
          bedTime: '23:20',
          wakeTime: '07:10',
          duration: 470,
          quality: 4,
          tags: ['legacy'],
          createdAt: '2026-03-23T00:00:00.000Z',
          updatedAt: '2026-03-23T07:10:00.000Z',
          deletedAt: null,
        },
      ],
    } as any);

    expect(normalized.sleepRecords).toEqual([
      expect.objectContaining({
        id: 'sleep-legacy-1',
        source: 'manual',
        sourceUpdatedAt: '2026-03-23T07:10:00.000Z',
        naps: [],
      }),
    ]);
    expect(normalized.sleepRecords[0]).not.toHaveProperty('memo');
    expect(normalized.sleepRecords[0]).not.toHaveProperty('sleepLatencyMinutes');
    expect(normalized.sleepRecords[0]).not.toHaveProperty('nightAwakenings');
    expect(normalized.sleepRecords[0]).not.toHaveProperty('wakeEnergy');
  });

  it('keeps valid enhanced fields and normalizes invalid source to manual', () => {
    const normalized = normalizeExpandedSyncCollections({
      sleepRecords: [
        {
          id: 'sleep-1',
          date: '2026-03-23',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 5,
          tags: [],
          sleepLatencyMinutes: 15,
          nightAwakenings: 1,
          wakeEnergy: 5,
          naps: [
            {
              id: 'nap-1',
              startTime: '13:00',
              endTime: '13:20',
              duration: 20,
              source: 'import-huawei',
            },
          ],
          source: 'unexpected-source',
          sourceUpdatedAt: '2026-03-23T08:00:00.000Z',
          createdAt: '2026-03-23T00:00:00.000Z',
          updatedAt: '2026-03-23T08:00:00.000Z',
          deletedAt: null,
        },
      ],
    } as any);

    expect(normalized.sleepRecords[0]).toEqual(
      expect.objectContaining({
        source: 'manual',
        sleepLatencyMinutes: 15,
        nightAwakenings: 1,
        wakeEnergy: 5,
        naps: [
          expect.objectContaining({
            id: 'nap-1',
            source: 'import-huawei',
          }),
        ],
      }),
    );
  });
});

describe('expandedSyncNormalization optional field stability', () => {
  it('does not add undefined-valued optional fields to diet records or favorites', () => {
    const normalized = normalizeExpandedSyncCollections({
      dietRecords: [
        {
          id: 'diet-1',
          date: '2026-03-23',
          time: '12:00',
          type: 'lunch',
          name: 'Lunch',
          tags: [],
          createdAt: '2026-03-23T12:00:00.000Z',
          updatedAt: '2026-03-23T12:00:00.000Z',
          deletedAt: null,
        },
      ],
      dietFavorites: [
        {
          id: 'favorite-1',
          name: 'Lunch',
          icons: [],
          tags: [],
          createdAt: '2026-03-23T12:00:00.000Z',
          updatedAt: '2026-03-23T12:00:00.000Z',
          deletedAt: null,
          lastUsedAt: null,
        },
      ],
    } as any);

    expect(normalized.dietRecords[0]).toEqual({
      id: 'diet-1',
      date: '2026-03-23',
      time: '12:00',
      type: 'lunch',
      name: 'Lunch',
      tags: [],
      createdAt: '2026-03-23T12:00:00.000Z',
      updatedAt: '2026-03-23T12:00:00.000Z',
      deletedAt: null,
    });
    expect(normalized.dietRecords[0]).not.toHaveProperty('image');
    expect(normalized.dietRecords[0]).not.toHaveProperty('icon');
    expect(normalized.dietRecords[0]).not.toHaveProperty('icons');
    expect(normalized.dietRecords[0]).not.toHaveProperty('feeling');
    expect(normalized.dietRecords[0]).not.toHaveProperty('cost');
    expect(normalized.dietRecords[0]).not.toHaveProperty('healthScore');
    expect(normalized.dietFavorites?.[0]).not.toHaveProperty('feeling');
  });

  it('preserves Course note and linkedTaskIds without adding undefined optional fields when absent', () => {
    const normalized = normalizeExpandedSyncCollections({
      courses: [
        {
          id: 'course-with-meta',
          name: '软件工程',
          color: '#1688be',
          semesterId: 'sem-1',
          schedule: [],
          note: '重点章节第3章',
          linkedTaskIds: ['task-a', 'task-b'],
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'course-plain',
          name: '高等数学',
          color: '#2a8851',
          semesterId: 'sem-1',
          schedule: [],
          createdAt: '2026-12-01T00:00:00.000Z',
          updatedAt: '2026-12-01T00:00:00.000Z',
          deletedAt: null,
        },
      ],
    } as any);

    expect(normalized.courses[0].note).toBe('重点章节第3章');
    expect(normalized.courses[0].linkedTaskIds).toEqual(['task-a', 'task-b']);
    expect(normalized.courses[1]).not.toHaveProperty('note');
    expect(normalized.courses[1]).not.toHaveProperty('linkedTaskIds');
  });

  it('rejects invalid calendar dates and converts diet fallback time in local timezone', () => {
    const normalized = normalizeExpandedSyncCollections({
      dietRecords: [
        {
          id: 'diet-invalid-date',
          date: '2026-99-99',
          time: '99:99',
          type: 'lunch',
          name: 'Invalid',
          tags: [],
        },
        {
          id: 'diet-local-fallback',
          date: '2026-04-10',
          time: '20:00',
          type: 'dinner',
          name: 'Dinner',
          tags: [],
        },
      ],
    } as any);

    expect(normalized.dietRecords[0].createdAt).toBe('1970-01-01T00:00:00.000Z');
    expect(normalized.dietRecords[1].createdAt).toBe(new Date(2026, 3, 10, 20, 0, 0, 0).toISOString());
  });

  it('T11-09: migrates legacy singular dietFavorite.icon into icons array when icons is missing or empty', () => {
    const normalized = normalizeExpandedSyncCollections({
      dietFavorites: [
        {
          id: 'fav-legacy-icon',
          name: '经典番茄面',
          icon: 'FaBowlFood',
          tags: ['homemade'],
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
          deletedAt: null,
          lastUsedAt: null,
        },
        {
          id: 'fav-empty-icons-with-legacy',
          name: '豆浆油条',
          icons: [],
          icon: 'FaMugHot',
          tags: [],
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
          deletedAt: null,
          lastUsedAt: null,
        },
        {
          id: 'fav-modern-icons',
          name: '牛油果沙拉',
          icons: ['FaLeaf', 'FaSeedling'],
          icon: 'FaBowlFood',
          tags: [],
          createdAt: '2026-03-01T00:00:00.000Z',
          updatedAt: '2026-03-01T00:00:00.000Z',
          deletedAt: null,
          lastUsedAt: null,
        },
      ],
    } as any);

    expect(normalized.dietFavorites?.[0]?.icons).toEqual(['FaBowlFood']);
    expect(normalized.dietFavorites?.[0]).not.toHaveProperty('icon');
    expect(normalized.dietFavorites?.[1]?.icons).toEqual(['FaMugHot']);
    expect(normalized.dietFavorites?.[2]?.icons).toEqual(['FaLeaf', 'FaSeedling']);
  });

  it('T03-11: rounds non-negative finite diet calories and drops negative or non-finite values consistently', () => {
    const normalized = normalizeExpandedSyncCollections({
      dietRecords: [
        {
          id: 'diet-cal-decimal',
          date: '2026-12-24',
          time: '12:00',
          type: 'lunch',
          name: '鸡胸肉饭',
          tags: [],
          calories: 523.6,
        },
        {
          id: 'diet-cal-zero',
          date: '2026-12-24',
          time: '15:00',
          type: 'snack',
          name: '无糖茶',
          tags: [],
          calories: 0,
        },
        {
          id: 'diet-cal-negative',
          date: '2026-12-24',
          time: '18:00',
          type: 'dinner',
          name: '无效热量',
          tags: [],
          calories: -50,
        },
        {
          id: 'diet-cal-nan',
          date: '2026-12-24',
          time: '20:00',
          type: 'snack',
          name: '非数字热量',
          tags: [],
          calories: Number.NaN,
        },
      ],
    } as any);

    expect(normalized.dietRecords[0]?.calories).toBe(524);
    expect(normalized.dietRecords[1]?.calories).toBe(0);
    expect(normalized.dietRecords[2]).not.toHaveProperty('calories');
    expect(normalized.dietRecords[3]).not.toHaveProperty('calories');
  });

  it('respects dayStartHour and avoids 1900 year offset when backfilling missing diet createdAt (TM-69)', () => {
    const earlyMorning = normalizeExpandedSyncCollections(
      {
        settings: { schedule: { dayStartHour: 4 } } as any,
        dietRecords: [
          {
            id: 'diet-late-snack',
            date: '2026-04-10',
            time: '01:30',
            type: 'snack',
            name: '夜宵',
            tags: [],
          },
          {
            id: 'diet-low-year',
            date: '0050-05-01',
            time: '08:00',
            type: 'breakfast',
            name: '历史边界',
            tags: [],
          },
        ],
      } as any,
    );

    expect(earlyMorning.dietRecords[0]?.createdAt).toBe(
      new Date(2026, 3, 11, 1, 30, 0, 0).toISOString(),
    );
    const lowYearDate = new Date(0);
    lowYearDate.setFullYear(50, 4, 1);
    lowYearDate.setHours(8, 0, 0, 0);
    expect(earlyMorning.dietRecords[1]?.createdAt).toBe(lowYearDate.toISOString());
  });

  it('sanitizes malformed nested tags, course schedules, diet icons, and numeric IDs safely', () => {
    const normalized = normalizeExpandedSyncCollections({
      courses: [
        {
          id: 101,
          name: '操作系统',
          semesterId: 2026,
          schedule: [null, 'bad-slot', { dayOfWeek: 1, startTime: '08:00', endTime: '09:40' }],
        },
      ],
      semesters: [
        {
          id: 2026,
          name: '2026 春',
          startDate: '2026-02-23',
          totalWeeks: 18,
          isCurrent: true,
        },
      ],
      weeklyReviews: [
        {
          id: 77,
          startDate: '2026-04-13',
          endDate: '2026-04-19',
          content: '复盘内容',
        },
      ],
      sleepRecords: [
        {
          id: 'sleep-dirty-tags',
          date: '2026-04-20',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          tags: ['深睡', null, 42, { bad: true }],
        },
      ],
      dietRecords: [
        {
          id: 'diet-dirty',
          date: '2026-04-20',
          time: '12:00',
          type: 'lunch',
          name: '清炒西兰花',
          tags: ['清淡', null, 99],
          icons: ['FaLeaf', '', null, 123],
        },
        {
          id: 'diet-bad-icons-type',
          date: '2026-04-20',
          time: '18:00',
          type: 'dinner',
          name: '粥',
          tags: [],
          icons: 'not-an-array',
        },
      ],
      dietFavorites: [
        {
          id: 501,
          name: '燕麦牛奶',
          icons: ['FaMugHot'],
          tags: ['早餐', undefined, 0],
        },
      ],
    } as any);

    expect(normalized.courses[0].id).toBe('101');
    expect(normalized.courses[0].semesterId).toBe('2026');
    expect(normalized.courses[0].schedule).toEqual([
      { dayOfWeek: 1, startTime: '08:00', endTime: '09:40' },
    ]);
    expect(normalized.semesters[0].id).toBe('2026');
    expect(normalized.weeklyReviews[0].id).toBe('77');
    expect(normalized.sleepRecords[0].tags).toEqual(['深睡']);
    expect(normalized.dietRecords[0].tags).toEqual(['清淡']);
    expect(normalized.dietRecords[0].icons).toEqual(['FaLeaf']);
    expect(normalized.dietRecords[1]).not.toHaveProperty('icons');
    expect(normalized.dietFavorites?.[0].id).toBe('501');
    expect(normalized.dietFavorites?.[0].tags).toEqual(['早餐']);
  });
});

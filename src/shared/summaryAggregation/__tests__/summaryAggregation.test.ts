import { describe, expect, it } from 'vitest';
import type { DBData, FocusLog, Habit, HabitRecord, ProgressRecord, ReflectionLetter, SleepRecord, Task } from '../../../types';
import {
  buildDailySummaryPayload,
  buildMonthlySummaryPayload,
  buildNextWeekPlanDocument,
  buildProjectDailyTrend,
  buildRangeSummaryPayload,
  buildSummaryExportPayload,
  buildWeeklySummaryPayload,
  formatWeekdayPure,
  getCoreSpirit,
  getDailyQuoteForDate,
  isFuturePeriod,
  MAX_RANGE_DAILY_ENUM_DAYS,
  parseNextWeekPlanNotes,
  resolveSummaryExportWindow,
  resolveWeeklySnapshotFallback,
} from '../index';

const makeEmptyDB = (overrides: Partial<DBData> = {}): DBData => ({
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
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  reflectionLetters: [],
  settings: {
    general: { username: '青竹用户' },
    schedule: { startOfWeek: 1, dayStartHour: 0 },
    focus: {},
    notifications: {},
    interface: {},
    diet: { dailyWaterGoal: 2200 },
    dailySummary: { sections: {} },
  } as unknown as DBData['settings'],
  ...overrides,
});

describe('src/shared/summaryAggregation — Contract A & DC-01..DC-16 / XV-02', () => {
  describe('dailyQuote (AI-04 pure TS daily quote)', () => {
    it('returns deterministic daily quotes for valid YYYY-MM-DD dates and falls back to CORE_SPIRIT on invalid dates', () => {
      const q1 = getDailyQuoteForDate('2026-12-25');
      const q2 = getDailyQuoteForDate('2026-12-25');
      const qOther = getDailyQuoteForDate('2026-12-26');

      expect(q1).toBeTruthy();
      expect(q1).toBe(q2);
      expect(q1).not.toBe(qOther);
      expect(getDailyQuoteForDate('2026-02-31')).toBe(getCoreSpirit());
      expect(getDailyQuoteForDate()).toBe(getCoreSpirit());
    });
  });

  describe('windowRules (DC-03 & DC-08 future blocking & suggestedFallback)', () => {
    it('blocks future day, future week, future month, future custom range, and detects future year', () => {
      const today = '2026-12-25';

      const futureDay = resolveSummaryExportWindow({ template: 'daily', date: '2026-12-26', logicalToday: today });
      expect(futureDay.allowed).toBe(false);
      expect(futureDay.warningMessage).toContain('未来日期');

      const futureWeek = resolveSummaryExportWindow({ template: 'weekly', startDate: '2026-12-28', logicalToday: today, startOfWeek: 1 });
      expect(futureWeek.allowed).toBe(false);
      expect(futureWeek.warningMessage).toBe('未来周不可导出');

      const futureMonth = resolveSummaryExportWindow({ template: 'monthly', startDate: '2027-01-01', logicalToday: today });
      expect(futureMonth.allowed).toBe(false);
      expect(futureMonth.warningMessage).toBe('未来月不可导出');

      const futureRange = resolveSummaryExportWindow({ template: 'range', startDate: '2026-12-26', endDate: '2026-12-31', logicalToday: today });
      expect(futureRange.allowed).toBe(false);
      expect(futureRange.warningMessage).toBe('未来区间不可导出');

      expect(isFuturePeriod({ kind: 'year', year: 2027, logicalToday: today })).toBe(true);
      expect(isFuturePeriod({ kind: 'year', year: 2026, logicalToday: today })).toBe(false);
      expect(isFuturePeriod({ kind: 'week', startDate: '2026-12-28', logicalToday: today, startOfWeek: 1 })).toBe(true);
    });

    it('provides structured suggestedFallback on mid-week and mid-month restrictions', () => {
      // 2026-12-23 is Wednesday in week 2026-12-21..2026-12-27
      const midWeek = resolveSummaryExportWindow({
        template: 'weekly',
        date: '2026-12-23',
        logicalToday: '2026-12-23',
        startOfWeek: 1,
      });
      expect(midWeek.allowed).toBe(false);
      expect(midWeek.suggestedFallback).toEqual({
        template: 'range',
        startDate: '2026-12-21',
        endDate: '2026-12-23',
      });

      const midMonth = resolveSummaryExportWindow({
        template: 'monthly',
        date: '2026-12-10',
        logicalToday: '2026-12-10',
      });
      expect(midMonth.allowed).toBe(false);
      expect(midMonth.suggestedFallback).toEqual({
        template: 'range',
        startDate: '2026-12-01',
        endDate: '2026-12-10',
      });
    });

    it('shifts to previous week on first day of current week and previous month on 1st of month', () => {
      const monday = resolveSummaryExportWindow({
        template: 'weekly',
        date: '2026-12-21',
        logicalToday: '2026-12-21',
        startOfWeek: 1,
      });
      expect(monday.allowed).toBe(true);
      expect(monday.startDate).toBe('2026-12-14');
      expect(monday.endDate).toBe('2026-12-20');
      expect(monday.noticeMessage).toContain('上周');

      const firstOfMonth = resolveSummaryExportWindow({
        template: 'monthly',
        date: '2027-01-01',
        logicalToday: '2027-01-01',
      });
      expect(firstOfMonth.allowed).toBe(true);
      expect(firstOfMonth.startDate).toBe('2026-12-01');
      expect(firstOfMonth.endDate).toBe('2026-12-31');
      expect(firstOfMonth.noticeMessage).toContain('上月');
    });
  });

  describe('daily aggregation (DC-07, DC-09, DC-16, mediaPaths)', () => {
    it('collects local mediaPaths cleanly (skipping UNC/remote/oversized), fills water goal, trims focus tags, and aligns dailyQuote', () => {
      const db = makeEmptyDB({
        tasks: [
          {
            id: 't-range-plan-end',
            title: '跨天计划',
            status: 'completed',
            dateMode: 'range',
            planDate: '2026-12-24',
            endDate: '2026-12-26',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-24T08:00:00Z',
            updatedAt: '2026-12-25T08:00:00Z',
          },
          {
            id: 't-single-start-wins',
            title: '按 startDate 归属',
            status: 'todo',
            dateMode: 'single',
            startDate: '2026-12-25',
            planDate: '2026-12-20',
            endDate: '2026-12-30',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-20T08:00:00Z',
            updatedAt: '2026-12-25T08:00:00Z',
          },
        ],
        focusLogs: [
          {
            id: 'f1',
            date: '2026-12-25',
            startTime: '09:00',
            endTime: '10:30',
            duration: 90,
            tag: '  算法刷题  ',
          },
        ],
        journals: {
          '2026-12-25': {
            date: '2026-12-25',
            lifeLog: [
              '今日复盘 ![图1](E:/photos/a (1).png)',
              '![外链](https://example.com/a.png)',
              '![UNC](\\\\server\\share\\bad.png)',
              '![UNCFile](file://server/share/bad2.png)',
              '```md\n![代码块内忽略](E:/photos/ignored.png)\n```',
            ].join('\n'),
          },
        },
        dietRecords: [
          {
            id: 'd1',
            date: '2026-12-25',
            time: '12:00',
            type: 'lunch',
            name: '清炒西兰花',
            image: 'E:\\meals\\lunch.jpg',
            tags: ['homemade'],
            createdAt: '2026-12-25T12:00:00Z',
            updatedAt: '2026-12-25T12:00:00Z',
          },
          {
            id: 'd-other-day',
            date: '2026-12-24',
            time: '12:00',
            type: 'lunch',
            name: '昨日餐食',
            image: 'E:\\meals\\yesterday.jpg',
            tags: ['canteen'],
            createdAt: '2026-12-24T12:00:00Z',
            updatedAt: '2026-12-24T12:00:00Z',
          },
        ],
        waterRecords: [
          {
            id: 'w1',
            date: '2026-12-25',
            amount: 1600,
            goal: 0,
            goalUpdatedAt: '2026-12-25T08:00:00Z',
            intakes: [],
            createdAt: '2026-12-25T08:00:00Z',
            updatedAt: '2026-12-25T15:00:00Z',
          },
        ],
      });

      const payload = buildDailySummaryPayload(db, '2026-12-25');
      expect(payload.stats.completion).toBe('1/2');
      expect(payload.stats.focus).toBe('1h 30min');
      expect(payload.focusLogs[0]?.tag).toBe('算法刷题');
      // DC-09: missing/0 goal falls back to settings.diet.dailyWaterGoal (2200)
      expect(payload.waterRecord?.goal).toBe(2200);
      expect(payload.waterRecord?.amount).toBe(1600);
      expect(payload.dailyQuote).toBe(getDailyQuoteForDate('2026-12-25'));
      expect(payload.dietRecords).toHaveLength(1);
      expect(payload.mediaPaths).toEqual([
        'E:/meals/lunch.jpg',
        'E:/photos/a (1).png',
      ]);
    });
  });

  describe('weekly aggregation (DC-01, DC-04, DC-06, DC-08, DC-11, DC-12, DC-13, DC-15, DC-16)', () => {
    it('computes project trends (combining focus + manual minute records), sleep influence (with alias merge & Map safety), and hides empty dietStats', () => {
      const timeProject: Task = {
        id: 'proj-time',
        title: '英语听说',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'progress',
        startDate: '2026-12-01',
        timeSpent: 150,
        progressConfig: { type: 'time', total: 10, unit: '小时', currentCount: 150 },
        projectMeta: { kind: 'continuous', status: 'in_progress', manualStatus: null },
        createdAt: '2026-12-01T08:00:00Z',
        updatedAt: '2026-12-20T08:00:00Z',
      };

      const focusLogs: FocusLog[] = [
        { id: 'f1', taskId: 'proj-time', date: '2026-12-14', startTime: '09:00', endTime: '10:00', duration: 60, tag: '  toString  ' },
        { id: 'f2', taskId: 'proj-time', date: '2026-12-15', startTime: '09:00', endTime: '09:30', duration: 30, tag: '   ' },
      ];
      const progressRecords: ProgressRecord[] = [
        // Manual minute progress must be summed with focusLogs (DC-04)
        { id: 'pr1', taskId: 'proj-time', date: '2026-12-14', unitType: 'minute', delta: 45, source: 'manual', createdAt: '2026-12-14T11:00:00Z' },
        // Focus-sourced duplicate must NOT be double counted
        { id: 'pr-dup', taskId: 'proj-time', date: '2026-12-14', unitType: 'minute', delta: 60, source: 'focus', createdAt: '2026-12-14T10:00:00Z' },
        { id: 'pr2', taskId: 'proj-time', date: '2026-12-16', unitType: 'minute', delta: 15, source: 'daily', createdAt: '2026-12-16T11:00:00Z' },
      ];

      // 5 nights of sleep: 2 nights with 'exercise' (quality 5), 2 nights with '酒精'/'饮酒' aliases (quality 2), 1 neutral night (quality 3)
      const sleepRecords: SleepRecord[] = [
        { id: 's1', date: '2026-12-14', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: 5, tags: ['exercise', 'toString'], createdAt: '', updatedAt: '' },
        { id: 's2', date: '2026-12-15', bedTime: '23:00', wakeTime: '07:00', duration: 480, quality: 5, tags: ['exercise'], createdAt: '', updatedAt: '' },
        { id: 's3', date: '2026-12-16', bedTime: '23:30', wakeTime: '07:00', duration: 450, quality: 2, tags: ['酒精', 'alcohol'], createdAt: '', updatedAt: '' },
        { id: 's4', date: '2026-12-17', bedTime: '23:30', wakeTime: '07:00', duration: 450, quality: 2, tags: ['饮酒'], createdAt: '', updatedAt: '' },
        { id: 's5', date: '2026-12-18', bedTime: '23:15', wakeTime: '07:00', duration: 465, quality: 3, tags: [], createdAt: '', updatedAt: '' },
      ];

      const habits: Habit[] = [
        {
          id: 'h-mon-wed',
          title: '周一三跑步',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'weekly', days: [1, 3] }, // Mon & Wed
          archived: false,
          startDate: '2026-12-01',
          createdAt: '2026-12-01T08:00:00Z',
        },
        {
          id: 'h-future',
          title: '下周才建的新习惯',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'daily' },
          archived: false,
          startDate: '2026-12-22',
          createdAt: '2026-12-22T08:00:00Z',
        },
      ];
      const habitRecords: HabitRecord[] = [
        { id: 'hr1', habitId: 'h-mon-wed', date: '2026-12-14', value: 1, completed: true }, // Monday done; Wed 12-16 missed
      ];

      const reflectionLetters: ReflectionLetter[] = [
        {
          id: 'letter-overlap',
          weekStart: '2026-12-13',
          weekEnd: '2026-12-19',
          generatedAt: '2026-12-19T22:00:00Z',
          observations: [{ dimension: 'focus', dataStatus: 'sufficient', text: '专注节奏稳定', evidence: [] }],
          suggestedAction: { title: '保持节奏', status: 'suggested' },
          encouragement: '继续加油',
          privacyLevel: 'S1-local',
          derivedFrom: ['focusLogs'],
          createdAt: '2026-12-19T22:00:00Z',
          updatedAt: '2026-12-19T22:00:00Z',
        },
      ];

      const db = makeEmptyDB({
        tasks: [timeProject],
        focusLogs,
        progressRecords,
        sleepRecords,
        habits,
        habitRecords,
        reflectionLetters,
      });

      const payload = buildWeeklySummaryPayload(db, '2026-12-14', '2026-12-20', {
        logicalToday: '2026-12-25',
      });

      // DC-16#1: pure weekday labels without dayjs locale side effects
      expect(payload.dailyFocus.map((d) => d.label)).toEqual(['周一', '周二', '周三', '周四', '周五', '周六', '周日']);
      expect(formatWeekdayPure('2026-12-25')).toBe('周五');

      // DC-01 & DC-04: project trend combines focus + non-focus minute records
      expect(payload.progressTasks).toHaveLength(1);
      expect(payload.progressTasks[0]?.trend).toEqual([105, 30, 15, 0, 0, 0, 0]);

      // DC-01 & DC-11: sleep influence merges '酒精'/'饮酒'/'alcohol' -> '饮酒' and survives 'toString' tag
      expect(payload.sleepStats?.influence?.positive.map((f) => f.name)).toContain('运动');
      expect(payload.sleepStats?.influence?.negative.map((f) => f.name)).toContain('饮酒');

      // DC-11 & DC-16#6: tagDistribution handles 'toString' via Map and trims whitespace tags
      expect(payload.tagDistribution).toEqual([
        { name: 'toString', value: 60 },
        { name: '无标签', value: 30 },
      ]);

      // DC-08: empty meals + 0 water -> dietStats is undefined
      expect(payload.dietStats).toBeUndefined();

      // DC-15: future habit filtered out in historical week, remaining habit has 3-state matrix
      expect(payload.habits.map((h) => h.id)).toEqual(['h-mon-wed']);
      expect(payload.habits[0]?.dailyStates).toEqual([
        'done',     // Mon 12-14
        'not_due',  // Tue 12-15
        'missed',   // Wed 12-16
        'not_due',  // Thu 12-17
        'not_due',  // Fri 12-18
        'not_due',  // Sat 12-19
        'not_due',  // Sun 12-20
      ]);
      expect(payload.habits[0]?.dailyChecks).toEqual([true, false, false, false, false, false, false]);

      // DC-06: overlapping reflection exposes windowStart / windowEnd / isExactMatch: false
      expect(payload.aiReflection).toMatchObject({
        windowStart: '2026-12-13',
        windowEnd: '2026-12-19',
        isExactMatch: false,
      });
    });

    it('DC-12: preserves null avgQuality when sleep records lack subjective quality ratings', () => {
      const db = makeEmptyDB({
        sleepRecords: [
          {
            id: 's-import-no-quality',
            date: '2026-12-14',
            bedTime: '23:00',
            wakeTime: '07:00',
            duration: 480,
            quality: 0 as unknown as SleepRecord['quality'],
            tags: [],
            createdAt: '',
            updatedAt: '',
          },
        ],
      });

      const payload = buildWeeklySummaryPayload(db, '2026-12-14', '2026-12-20', {
        logicalToday: '2026-12-25',
      });
      expect(payload.sleepStats).toMatchObject({
        avgDuration: 480,
        avgQuality: null,
        totalRecords: 1,
      });
    });

    it('DC-13: shares snapshot fallback and nextWeekPlan assembly consistently across entries', () => {
      const db = makeEmptyDB({
        weeklyReviews: [
          {
            id: 'wr-hist',
            startDate: '2026-12-07',
            endDate: '2026-12-13',
            content: '历史复盘 ![图](E:/review/pic.png)',
            nextWeekPlan: '- [12-14] 已保存计划\n\n补充说明：\n早睡早起',
            statsSnapshot: {
              totalFocusMinutes: 600,
              completedTasks: 12,
              completionRate: 80,
            },
            createdAt: '2026-12-13T20:00:00Z',
            updatedAt: '2026-12-13T20:00:00Z',
          },
        ],
      });

      const historical = buildWeeklySummaryPayload(db, '2026-12-07', '2026-12-13', {
        logicalToday: '2026-12-25',
      });
      expect(historical.usedSnapshotFallback).toBe(true);
      expect(historical.stats.totalFocus).toBe(600);
      expect(historical.stats.completionRate).toBe('80%');
      expect(historical.stats.completionDetail).toBe('完成 12 项（历史快照）');
      expect(historical.nextWeekPlan).toBe('- [12-14] 已保存计划\n\n补充说明：\n早睡早起');
      expect(historical.mediaPaths).toEqual(['E:/review/pic.png']);

      // Current week synthesizes nextWeekPlan dynamically from next week's tasks + notes
      const currentDb = makeEmptyDB({
        tasks: [
          {
            id: 'next-task-1',
            title: '下周核心评审',
            status: 'todo',
            dateMode: 'single',
            startDate: '2026-12-29',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: '2026-12-25T08:00:00Z',
            updatedAt: '2026-12-25T08:00:00Z',
          },
        ],
        weeklyReviews: [
          {
            id: 'wr-cur',
            startDate: '2026-12-21',
            endDate: '2026-12-27',
            content: '本周总结',
            nextWeekPlan: '补充说明：\n保持节奏',
            createdAt: '2026-12-25T10:00:00Z',
            updatedAt: '2026-12-25T10:00:00Z',
          },
        ],
      });
      const current = buildWeeklySummaryPayload(currentDb, '2026-12-21', '2026-12-27', {
        logicalToday: '2026-12-27',
      });
      expect(current.usedSnapshotFallback).toBe(false);
      expect(current.nextWeekPlan).toBe('- [12-29] 下周核心评审\n\n补充说明：\n保持节奏');
      expect(parseNextWeekPlanNotes(current.nextWeekPlan)).toBe('保持节奏');
      expect(buildNextWeekPlanDocument([], '仅备注')).toBe('补充说明：\n仅备注');

      expect(
        resolveWeeklySnapshotFallback({
          allowSnapshot: false,
          snapshot: { totalFocusMinutes: 500, completedTasks: 5, completionRate: 50 },
          liveFocusMinutes: 0,
          hasLiveFocus: false,
          completedTasks: 0,
          activeTaskTotal: 0,
          completionRate: 0,
        }).isUsingSnapshot,
      ).toBe(false);
    });
  });

  describe('monthly & range aggregation (DC-05, DC-08, XV-02 >400d / >1100d protection)', () => {
    it('DC-05: excludes future projects from historical month export, restores as-of cumulative metrics, and counts active projects accurately', () => {
      const janProject: Task = {
        id: 'proj-jan',
        title: '一月启动四月完成',
        status: 'completed',
        isDailyPlan: false,
        dateMode: 'progress',
        startDate: '2026-01-05',
        timeSpent: 0,
        progressConfig: { type: 'count', total: 10, unit: '章', currentCount: 10 },
        projectMeta: {
          kind: 'continuous',
          status: 'completed',
          completedAt: '2026-04-10',
          completionSource: 'auto',
        },
        createdAt: '2026-01-05T08:00:00Z',
        updatedAt: '2026-04-10T08:00:00Z',
      };
      const pausedProject: Task = {
        id: 'proj-paused',
        title: '一月搁置项目',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'progress',
        startDate: '2026-01-01',
        timeSpent: 0,
        progressConfig: { type: 'count', total: 5, unit: '次', currentCount: 1 },
        projectMeta: { kind: 'continuous', status: 'paused', manualStatus: 'paused' },
        createdAt: '2026-01-01T08:00:00Z',
        updatedAt: '2026-01-02T08:00:00Z',
      };
      const aprilProject: Task = {
        id: 'proj-april',
        title: '四月新建未来项目',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'progress',
        startDate: '2026-04-01',
        timeSpent: 0,
        progressConfig: { type: 'count', total: 8, unit: '次', currentCount: 4 },
        projectMeta: { kind: 'continuous', status: 'in_progress' },
        createdAt: '2026-04-01T08:00:00Z',
        updatedAt: '2026-04-15T08:00:00Z',
      };

      const db = makeEmptyDB({
        tasks: [janProject, pausedProject, aprilProject],
        progressRecords: [
          { id: 'r1', taskId: 'proj-jan', date: '2026-01-15', unitType: 'count', delta: 4, createdAt: '2026-01-15T08:00:00Z' },
          { id: 'r2', taskId: 'proj-jan', date: '2026-04-10', unitType: 'count', delta: 6, createdAt: '2026-04-10T08:00:00Z' },
        ],
      });

      const janMonth = buildMonthlySummaryPayload(db, '2026-01-01', '2026-01-31', {
        logicalToday: '2026-05-01',
      });

      // April project is excluded
      expect(janMonth.progressTasks.map((t) => t.id)).toEqual(['proj-jan', 'proj-paused']);
      // Jan project progress restored to 4/10 (not 10/10 completed) without mutating source DB
      const projectedJan = janMonth.progressTasks[0]!;
      expect(projectedJan.progressConfig?.currentCount).toBe(4);
      expect(projectedJan.historicalStatus).toBe('in_progress');
      expect(projectedJan.metricsScope).toBe('as_of');
      expect(janProject.progressConfig?.currentCount).toBe(10); // original object untouched
      // Active count excludes paused project
      expect(janMonth.activeProjectCount).toBe(1);
    });

    it('XV-02 & DC-16#3: handles >400d ranges cleanly and auto-switches >1100d ranges to monthly buckets without hanging', () => {
      const db = makeEmptyDB({
        focusLogs: [
          { id: 'f-2023', date: '2023-02-10', startTime: '09:00', endTime: '10:00', duration: 60, tag: '研究' },
          { id: 'f-2026', date: '2026-11-15', startTime: '09:00', endTime: '11:00', duration: 120, tag: '研究' },
        ],
      });

      const range500d = buildRangeSummaryPayload(db, '2025-07-01', '2026-12-01', {
        logicalToday: '2026-12-25',
      });
      expect(range500d.aggregationGranularity).toBe('day');
      expect(range500d.dailyFocus.length).toBeGreaterThan(400);
      expect(range500d.dailyFocus.length).toBeLessThanOrEqual(MAX_RANGE_DAILY_ENUM_DAYS);
      expect(range500d.rangeWarning).toContain('400');

      const range4Years = buildRangeSummaryPayload(db, '2023-01-01', '2026-12-25', {
        logicalToday: '2026-12-25',
      });
      expect(range4Years.aggregationGranularity).toBe('month');
      expect(range4Years.rangeTruncated).toBe(true);
      expect(range4Years.stats.totalFocus).toBe(180);
      expect(range4Years.dailyFocus.length).toBe(48);
      expect(range4Years.dailyFocus.find((d) => d.label === '2023-02')?.value).toBe(60);
      expect(range4Years.dailyFocus.find((d) => d.label === '2026-11')?.value).toBe(120);
    });

    it('buildSummaryExportPayload routes all 4 templates uniformly through Contract A', () => {
      const db = makeEmptyDB();
      const daily = buildSummaryExportPayload(db, { template: 'daily', date: '2026-12-25' }, { logicalToday: '2026-12-25' });
      const weekly = buildSummaryExportPayload(db, { template: 'weekly', date: '2026-12-18' }, { logicalToday: '2026-12-25' });
      const monthly = buildSummaryExportPayload(db, { template: 'monthly', date: '2026-11-15' }, { logicalToday: '2026-12-25' });
      const range = buildSummaryExportPayload(db, { template: 'range', startDate: '2026-12-01', endDate: '2026-12-10' }, { logicalToday: '2026-12-25' });

      expect(daily.template).toBe('daily');
      expect(daily.window.allowed).toBe(true);
      expect(weekly.template).toBe('weekly');
      expect(weekly.window.startDate).toBe('2026-12-14');
      expect(weekly.window.endDate).toBe('2026-12-20');
      expect(monthly.template).toBe('monthly');
      expect(monthly.window.startDate).toBe('2026-11-01');
      expect(monthly.window.endDate).toBe('2026-11-30');
      expect(range.template).toBe('range');
      expect(range.window.fileNameToken).toBe('2026-12-01_2026-12-10');
    });

    it('buildProjectDailyTrend combines focusLogs and non-focus minute progressRecords directly', () => {
      const task: Task = {
        id: 'p-direct',
        title: 'Direct',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'progress',
        startDate: '2026-12-01',
        timeSpent: 90,
        progressConfig: { type: 'time', total: 3, unit: '小时', currentCount: 90 },
        createdAt: '',
        updatedAt: '',
      };
      const trend = buildProjectDailyTrend({
        task,
        rangeStart: '2026-12-01',
        rangeEnd: '2026-12-03',
        effectiveEndStr: '2026-12-02',
        focusLogs: [
          { id: 'f1', taskId: 'p-direct', date: '2026-12-01', startTime: '09:00', endTime: '09:30', duration: 30, tag: '' },
          { id: 'f-future', taskId: 'p-direct', date: '2026-12-03', startTime: '09:00', endTime: '09:30', duration: 30, tag: '' },
        ],
        progressRecords: [
          { id: 'r1', taskId: 'p-direct', date: '2026-12-01', unitType: 'minute', delta: 20, source: 'manual', createdAt: '' },
          { id: 'r2', taskId: 'p-direct', date: '2026-12-02', unitType: 'minute', delta: 40, source: 'detail', createdAt: '' },
        ],
      });
      expect(trend).toEqual([50, 40, 0]);
    });
  });
});

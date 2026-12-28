// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { DBData } from '../../../src/types';
import { createSignatureTools } from './signatureTools';
import type { AgentToolContext } from './toolContract';
import { createAgentToolRegistry } from './toolRegistry';

const ISO = '2026-10-18T08:00:00.000Z';

const makeContext = (overrides: Partial<AgentToolContext> = {}): AgentToolContext => ({
  runId: 'run-sig-1',
  sessionId: 'session-sig-1',
  nowIso: '2026-10-18T09:00:00.000Z',
  userInput: '帮我分析一下精力预算和规律',
  ...overrides,
});

const makeEmptySnapshot = (): DBData => ({
  tasks: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  countdowns: [],
  journals: {},
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
});

describe('signatureTools', () => {
  describe('planning.get_energy_budget', () => {
    it('calculates academic week courses (odd/even, Sunday 0 or 7, cancel/modify exceptions), tasks, sleep energy, peak focus hours, and clamping', async () => {
      // 2026-09-07 (周一) 为第 1 周起点：
      // 2026-10-12 (周一) 为第 6 周 (even)
      // 2026-10-18 (周日) 为第 6 周周日
      // 2026-10-19 (周一) 为第 7 周 (odd)
      const snapshot: DBData = {
        ...makeEmptySnapshot(),
        semesters: [
          {
            id: 'sem-old',
            name: '旧学期',
            startDate: '2026-03-02',
            totalWeeks: 16,
            isCurrent: false,
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'sem-cur',
            name: '2026秋',
            startDate: '2026-09-07',
            totalWeeks: 16,
            isCurrent: true,
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
        courses: [
          {
            id: 'c-mon-even',
            name: '编译原理实验',
            color: '#3b82f6',
            semesterId: 'sem-cur',
            schedule: [
              {
                id: 's1',
                dayOfWeek: 1,
                startTime: '08:00',
                endTime: '10:00', // 120m
                weekType: 'even',
                startWeek: 1,
                endWeek: 16,
              },
            ],
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'c-mon-odd',
            name: '高等数学',
            color: '#10b981',
            semesterId: 'sem-cur',
            schedule: [
              {
                id: 's2',
                dayOfWeek: 1,
                startTime: '10:00',
                endTime: '11:30', // 90m
                weekType: 'odd',
                startWeek: 1,
                endWeek: 16,
              },
            ],
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'c-sun-zero',
            name: '周日研讨课',
            color: '#f59e0b',
            semesterId: 'sem-cur',
            schedule: [
              {
                id: 's3',
                dayOfWeek: 0, // Sunday as 0
                startTime: '14:00',
                endTime: '15:30', // 90m
                weekType: 'all',
                startWeek: 1,
                endWeek: 16,
              },
            ],
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'c-sun-seven',
            name: '周日英语角',
            color: '#ef4444',
            semesterId: 'sem-cur',
            schedule: [
              {
                id: 's4',
                dayOfWeek: 7, // Sunday as 7
                startTime: '16:00',
                endTime: '17:00', // 60m -> 将被 cancel
                weekType: 'all',
                startWeek: 1,
                endWeek: 16,
              },
            ],
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'c-old',
            name: '旧学期已结课',
            color: '#6b7280',
            semesterId: 'sem-old',
            schedule: [
              {
                id: 's5',
                dayOfWeek: 1,
                startTime: '08:00',
                endTime: '12:00',
                weekType: 'all',
                startWeek: 1,
                endWeek: 16,
              },
            ],
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
        courseExceptions: [
          {
            id: 'ex-cancel',
            courseId: 'c-sun-seven',
            originalDate: '2026-10-18',
            type: 'cancel',
            reason: '教师出差停课',
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'ex-modify',
            courseId: 'c-sun-zero',
            originalDate: '2026-10-18',
            type: 'modify',
            newStartTime: '14:00',
            newEndTime: '16:00', // 改长到 120m
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
        tasks: [
          {
            id: 'task-1',
            title: '完成项目报告',
            status: 'todo',
            planDate: '2026-10-18',
            isDailyPlan: true,
            estimatedTime: 180,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'task-no-est',
            title: '回复邮件（无估时默认30m）',
            status: 'todo',
            startDate: '2026-10-18',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'task-done',
            title: '已完成不算入未来负荷',
            status: 'completed',
            planDate: '2026-10-18',
            isDailyPlan: true,
            estimatedTime: 120,
            timeSpent: 120,
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'task-deleted',
            title: '已删除任务',
            status: 'todo',
            planDate: '2026-10-18',
            isDailyPlan: true,
            estimatedTime: 120,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
            deletedAt: ISO,
          },
        ],
        // 近 3 天 (2026-10-15 ~ 2026-10-17) 均睡 480 分钟且质量 4 -> energyLevel: 'high', cap: 360
        sleepRecords: [
          {
            id: 'sl1',
            date: '2026-10-15',
            bedTime: '23:00',
            wakeTime: '07:00',
            duration: 480,
            quality: 4,
            tags: [],
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'sl2',
            date: '2026-10-16',
            bedTime: '23:10',
            wakeTime: '07:10',
            duration: 480,
            quality: 4,
            tags: [],
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'sl3',
            date: '2026-10-17',
            bedTime: '23:00',
            wakeTime: '07:00',
            duration: 480,
            quality: 5,
            tags: [],
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
        focusLogs: [
          {
            id: 'fl1',
            date: '2026-10-10',
            startTime: '09:15',
            endTime: '11:15',
            duration: 120,
            tag: '深度',
          },
          {
            id: 'fl2',
            date: '2026-10-11',
            startTime: '09:30',
            endTime: '10:30',
            duration: 60,
            tag: '深度',
          },
          {
            id: 'fl3',
            date: '2026-10-12',
            startTime: '19:00',
            endTime: '21:30',
            duration: 150,
            tag: '代码',
          },
          {
            id: 'fl4',
            date: '2026-10-13',
            startTime: '14:00',
            endTime: '15:00',
            duration: 60,
            tag: '阅读',
          },
        ],
      };

      const bus = createAgentToolRegistry(
        createSignatureTools({ getSnapshot: () => snapshot }),
      );

      // 传 20 天区间，应自动截断到 14 天
      const outcome = await bus.executeToolCall(
        {
          id: 'eb1',
          name: 'planning.get_energy_budget',
          args: { startDate: '2026-10-18', endDate: '2026-11-10' },
        },
        makeContext(),
      );

      expect(outcome.kind).toBe('ok');
      if (outcome.kind === 'ok') {
        const data = outcome.data as {
          dayCount: number;
          endDate: string;
          clampedToMaxRange: boolean;
          energyLevel: string;
          recommendedFocusCapMinutes: number;
          peakHours: string[];
          days: Array<{
            date: string;
            academicWeek: number;
            courseMinutes: number;
            courseNames: string[];
            cancelledCourses: string[];
            plannedTaskMinutes: number;
            tasksWithoutEstimateCount: number;
            remainingFreeMinutes: number;
            overloaded: boolean;
          }>;
        };

        expect(data.dayCount).toBe(14);
        expect(data.endDate).toBe('2026-10-31');
        expect(data.clampedToMaxRange).toBe(true);
        expect(data.energyLevel).toBe('high');
        expect(data.recommendedFocusCapMinutes).toBe(360);
        expect(data.peakHours).toEqual(['09', '19']);

        // 2026-10-18 (周日, 第6周): 周日研讨课改长到 120m，周日英语角停课；任务 180 + 30 = 210m -> 总计 330m <= 360m
        const sun = data.days[0]!;
        expect(sun.date).toBe('2026-10-18');
        expect(sun.academicWeek).toBe(6);
        expect(sun.courseMinutes).toBe(120);
        expect(sun.courseNames).toEqual(['周日研讨课']);
        expect(sun.cancelledCourses).toEqual(['周日英语角']);
        expect(sun.plannedTaskMinutes).toBe(210);
        expect(sun.tasksWithoutEstimateCount).toBe(1);
        expect(sun.remainingFreeMinutes).toBe(30);
        expect(sun.overloaded).toBe(false);

        // 2026-10-19 (周一, 第7周 odd): 应命中 高等数学 90m，跳过 even 编译原理实验
        const monOdd = data.days[1]!;
        expect(monOdd.date).toBe('2026-10-19');
        expect(monOdd.academicWeek).toBe(7);
        expect(monOdd.courseMinutes).toBe(90);
        expect(monOdd.courseNames).toEqual(['高等数学']);

        // 2026-10-26 (周一, 第8周 even): 应命中 编译原理实验 120m
        const monEven = data.days.find((d) => d.date === '2026-10-26')!;
        expect(monEven.academicWeek).toBe(8);
        expect(monEven.courseMinutes).toBe(120);
        expect(monEven.courseNames).toEqual(['编译原理实验']);
      }
    });

    it('derives unknown and low sleep energy levels and flags overloaded days accurately', async () => {
      const lowSleepSnapshot: DBData = {
        ...makeEmptySnapshot(),
        sleepRecords: [
          {
            id: 's1',
            date: '2026-10-17',
            bedTime: '02:00',
            wakeTime: '07:00',
            duration: 300,
            quality: 2,
            tags: [],
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
        tasks: [
          {
            id: 't-heavy',
            title: '超负荷任务',
            status: 'todo',
            planDate: '2026-10-18',
            isDailyPlan: true,
            estimatedTime: 240,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
      };

      const busLow = createAgentToolRegistry(
        createSignatureTools({ getSnapshot: () => lowSleepSnapshot }),
      );
      const lowRes = await busLow.executeToolCall(
        {
          id: 'eb-low',
          name: 'planning.get_energy_budget',
          args: { startDate: '2026-10-18', endDate: '2026-10-18' },
        },
        makeContext(),
      );
      expect(lowRes.kind).toBe('ok');
      if (lowRes.kind === 'ok') {
        const data = lowRes.data as {
          energyLevel: string;
          recommendedFocusCapMinutes: number;
          overloadedDaysCount: number;
          days: Array<{ remainingFreeMinutes: number; overloaded: boolean }>;
        };
        expect(data.energyLevel).toBe('low');
        expect(data.recommendedFocusCapMinutes).toBe(210);
        expect(data.overloadedDaysCount).toBe(1);
        expect(data.days[0]).toMatchObject({ remainingFreeMinutes: 0, overloaded: true });
      }

      const busUnknown = createAgentToolRegistry(
        createSignatureTools({ getSnapshot: makeEmptySnapshot }),
      );
      const unknownRes = await busUnknown.executeToolCall(
        {
          id: 'eb-unk',
          name: 'planning.get_energy_budget',
          args: { startDate: '2026-10-18', endDate: '2026-10-18' },
        },
        makeContext(),
      );
      expect(unknownRes.kind).toBe('ok');
      if (unknownRes.kind === 'ok') {
        expect(unknownRes.data).toMatchObject({
          energyLevel: 'unknown',
          recommendedFocusCapMinutes: 270,
        });
      }
    });
  });

  describe('patterns.correlate', () => {
    it('validates at least 2 distinct dimensions', async () => {
      const bus = createAgentToolRegistry(
        createSignatureTools({ getSnapshot: makeEmptySnapshot }),
      );

      const dupDims = await bus.executeToolCall(
        {
          id: 'c1',
          name: 'patterns.correlate',
          args: { dimensions: ['sleep', 'sleep'] },
        },
        makeContext(),
      );
      expect(dupDims).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
    });

    it('enforces HARD HONESTY INVARIANT when validSampleDays < 5 (including ignoring empty placeholders & deleted records)', async () => {
      // 只有 4 天有效交叉样本（第5天是软删除睡眠和空饮水占位）
      const sparseSnapshot: DBData = {
        ...makeEmptySnapshot(),
        sleepRecords: [
          ...['2026-10-10', '2026-10-11', '2026-10-12', '2026-10-13'].map((d, idx) => ({
            id: `s-${idx}`,
            date: d,
            bedTime: '23:00',
            wakeTime: '07:00',
            duration: 450,
            quality: 4 as const,
            tags: [],
            createdAt: ISO,
            updatedAt: ISO,
          })),
          {
            id: 's-deleted',
            date: '2026-10-14',
            bedTime: '23:00',
            wakeTime: '07:00',
            duration: 480,
            quality: 5,
            tags: [],
            createdAt: ISO,
            updatedAt: ISO,
            deletedAt: ISO,
          },
        ],
        journals: {
          '2026-10-10': { date: '2026-10-10', lifeLog: 'a', mood: '开心' },
          '2026-10-11': { date: '2026-10-11', lifeLog: 'b', mood: '充实' },
          '2026-10-12': { date: '2026-10-12', lifeLog: 'c', mood: '平静' },
          '2026-10-13': { date: '2026-10-13', lifeLog: 'd', mood: '疲惫' },
          '2026-10-14': { date: '2026-10-14', lifeLog: 'e', mood: '' },
        },
        waterRecords: [
          {
            id: 'w-empty',
            date: '2026-10-15',
            amount: 0,
            goal: 2000,
            goalUpdatedAt: ISO,
            intakes: [],
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
      };

      const bus = createAgentToolRegistry(
        createSignatureTools({
          getSnapshot: () => sparseSnapshot,
          now: () => '2026-10-18T00:00:00.000Z',
        }),
      );

      const outcome = await bus.executeToolCall(
        {
          id: 'pc-sparse',
          name: 'patterns.correlate',
          args: { dimensions: ['sleep', 'mood', 'water'] },
        },
        makeContext(),
      );

      expect(outcome.kind).toBe('ok');
      if (outcome.kind === 'ok') {
        const data = outcome.data as {
          validSampleDays: number;
          dataSufficiency: string;
          correlations: unknown[];
          honestyNote: string;
        };
        expect(data.validSampleDays).toBe(4);
        expect(data.dataSufficiency).toBe('insufficient');
        expect(data.correlations).toEqual([]);
        expect(data.honestyNote).toContain('有效样本不足 5 天，暂不能得出可靠规律');
        expect(data.honestyNote).toContain('4');
      }
    });

    it('computes Pearson correlations accurately when >= 5 valid sample days exist and handles zero variance cleanly', async () => {
      // 6 天样本：
      // - 睡眠时长从 300 递增到 500 -> mood 从 疲惫/焦虑 递增到 开心（强正相关）
      // - 睡眠时长递增 -> focus 递减（用于验证负相关计算）
      // - water 每天恒定 2000/2000 = 1.0（零方差 -> pearsonR: null，不出 NaN）
      const days = [
        { date: '2026-10-10', sleep: 300, mood: '焦虑', focus: 180 },
        { date: '2026-10-11', sleep: 340, mood: '疲惫', focus: 150 },
        { date: '2026-10-12', sleep: 380, mood: '思考', focus: 120 },
        { date: '2026-10-13', sleep: 420, mood: '平静', focus: 90 },
        { date: '2026-10-14', sleep: 460, mood: '充实', focus: 60 },
        { date: '2026-10-15', sleep: 500, mood: '开心', focus: 30 },
      ];

      const richSnapshot: DBData = {
        ...makeEmptySnapshot(),
        sleepRecords: days.map((d, idx) => ({
          id: `s-${idx}`,
          date: d.date,
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: d.sleep,
          quality: 4,
          tags: [],
          createdAt: ISO,
          updatedAt: ISO,
        })),
        journals: Object.fromEntries(
          days.map((d) => [d.date, { date: d.date, lifeLog: 'log', mood: d.mood }]),
        ),
        focusLogs: days.map((d, idx) => ({
          id: `f-${idx}`,
          date: d.date,
          startTime: '09:00',
          endTime: '11:00',
          duration: d.focus,
          tag: '学习',
        })),
        waterRecords: days.map((d, idx) => ({
          id: `w-${idx}`,
          date: d.date,
          amount: 2000,
          goal: 2000,
          goalUpdatedAt: ISO,
          intakes: [],
          createdAt: ISO,
          updatedAt: ISO,
        })),
      };

      const bus = createAgentToolRegistry(
        createSignatureTools({
          getSnapshot: () => richSnapshot,
          now: () => '2026-10-18T00:00:00.000Z',
        }),
      );

      const outcome = await bus.executeToolCall(
        {
          id: 'pc-rich',
          name: 'patterns.correlate',
          args: {
            dimensions: ['sleep', 'mood', 'focus', 'water'],
            startDate: '2026-10-10',
            endDate: '2026-10-15',
          },
        },
        makeContext(),
      );

      expect(outcome.kind).toBe('ok');
      if (outcome.kind === 'ok') {
        const data = outcome.data as {
          validSampleDays: number;
          dataSufficiency: string;
          correlations: Array<{
            dimensionA: string;
            dimensionB: string;
            sampleDays: number;
            pearsonR: number | null;
            direction: string;
            strength: string;
          }>;
        };

        expect(data.validSampleDays).toBe(6);
        expect(data.dataSufficiency).toBe('limited');

        const sleepMood = data.correlations.find(
          (c) => c.dimensionA === 'sleep' && c.dimensionB === 'mood',
        );
        expect(sleepMood).toMatchObject({
          sampleDays: 6,
          direction: 'positive',
          strength: 'strong',
        });
        expect(sleepMood?.pearsonR).toBeGreaterThan(0.95);

        const sleepFocus = data.correlations.find(
          (c) => c.dimensionA === 'sleep' && c.dimensionB === 'focus',
        );
        expect(sleepFocus).toMatchObject({
          sampleDays: 6,
          pearsonR: -1,
          direction: 'negative',
          strength: 'strong',
        });

        const sleepWater = data.correlations.find(
          (c) => c.dimensionA === 'sleep' && c.dimensionB === 'water',
        );
        expect(sleepWater).toMatchObject({
          sampleDays: 6,
          pearsonR: null,
          direction: 'flat',
          strength: 'none',
        });
      }
    });

    it('supports diet heuristic scoring, habits completion counts, and returns empty correlations if pairwise overlap < 5 despite validSampleDays >= 5', async () => {
      // 3 天仅记录 sleep + diet，另外 3 天仅记录 focus + habits -> validSampleDays = 6，但每对交集仅 3 天 (< 5)
      const disjointSnapshot: DBData = {
        ...makeEmptySnapshot(),
        sleepRecords: ['2026-10-01', '2026-10-02', '2026-10-03'].map((d, idx) => ({
          id: `sl-${idx}`,
          date: d,
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 450,
          quality: 4,
          tags: [],
          createdAt: ISO,
          updatedAt: ISO,
        })),
        dietRecords: ['2026-10-01', '2026-10-02', '2026-10-03'].map((d, idx) => ({
          id: `di-${idx}`,
          date: d,
          time: '12:00',
          type: 'lunch',
          name: '清淡餐',
          tags: ['healthy', 'light'],
          feeling: 'perfect',
          createdAt: ISO,
          updatedAt: ISO,
        })),
        focusLogs: ['2026-10-04', '2026-10-05', '2026-10-06'].map((d, idx) => ({
          id: `fl-${idx}`,
          date: d,
          startTime: '10:00',
          endTime: '11:00',
          duration: 60,
          tag: '阅读',
        })),
        habits: [
          {
            id: 'h1',
            title: '晨读',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'daily' },
            color: '#10b981',
            createdAt: '2026-10-01T00:00:00.000Z',
          },
        ],
        habitRecords: ['2026-10-04', '2026-10-05', '2026-10-06'].map((d, idx) => ({
          id: `hr-${idx}`,
          habitId: 'h1',
          date: d,
          value: 1,
          completed: true,
        })),
      };

      const bus = createAgentToolRegistry(
        createSignatureTools({
          getSnapshot: () => disjointSnapshot,
          now: () => '2026-10-18T00:00:00.000Z',
        }),
      );

      const outcome = await bus.executeToolCall(
        {
          id: 'pc-disjoint',
          name: 'patterns.correlate',
          args: {
            dimensions: ['sleep', 'diet', 'focus', 'habits'],
            startDate: '2026-10-01',
            endDate: '2026-10-10',
          },
        },
        makeContext(),
      );

      expect(outcome.kind).toBe('ok');
      if (outcome.kind === 'ok') {
        const data = outcome.data as {
          validSampleDays: number;
          correlations: unknown[];
          dimensionCoverage: Record<string, number>;
        };
        expect(data.validSampleDays).toBe(6);
        expect(data.dimensionCoverage).toEqual({ sleep: 3, diet: 3, focus: 3, habits: 3 });
        expect(data.correlations).toEqual([]);
      }
    });
  });

  describe('Wave 3: planning.get_energy_budget multi-mode tasks & naps', () => {
    it('counts recurring, range, and active progress tasks plus nap minutes in rolling sleep context', async () => {
      const snapshot: DBData = {
        ...makeEmptySnapshot(),
        sleepRecords: [
          {
            id: 's-nap',
            date: '2026-10-17',
            bedTime: '00:30',
            wakeTime: '07:00',
            duration: 390,
            quality: 4,
            tags: [],
            naps: [{ id: 'nap-1', startTime: '13:00', endTime: '14:10', duration: 70 }],
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
        tasks: [
          {
            id: 't-range',
            title: '区间项目冲刺',
            status: 'todo',
            dateMode: 'range',
            startDate: '2026-10-18',
            endDate: '2026-10-20',
            isDailyPlan: true,
            estimatedTime: 60,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 't-rec',
            title: '每日背单词',
            status: 'todo',
            dateMode: 'recurring',
            startDate: '2026-10-01',
            planDate: '2026-10-01',
            recurringRule: { frequency: 'daily', interval: 1 },
            isDailyPlan: true,
            estimatedTime: 45,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 't-proj',
            title: '持续刷题项目',
            status: 'todo',
            dateMode: 'progress',
            startDate: '2026-10-10',
            isDailyPlan: true,
            estimatedTime: 50,
            timeSpent: 0,
            progressConfig: { type: 'count', total: 100, unit: '题', currentCount: 20, logs: [] },
            projectMeta: { kind: 'continuous', status: 'in_progress' },
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
      };

      const bus = createAgentToolRegistry(createSignatureTools({ getSnapshot: () => snapshot }));
      const res = await bus.executeToolCall(
        {
          id: 'eb-w3',
          name: 'planning.get_energy_budget',
          args: { startDate: '2026-10-18', endDate: '2026-10-19' },
        },
        makeContext(),
      );
      expect(res.kind).toBe('ok');
      if (res.kind === 'ok') {
        const data = res.data as {
          energyLevel: string;
          recommendedFocusCapMinutes: number;
          days: Array<{
            date: string;
            plannedTaskCount: number;
            plannedTaskMinutes: number;
            ongoingProjectTasks?: Array<{ taskId: string; title: string; totalEstimatedMinutes?: number }>;
          }>;
        };
        // 390 + 70 nap = 460 >= 450 & quality 4 >= 3.5 -> high (360 min)
        expect(data.energyLevel).toBe('high');
        expect(data.recommendedFocusCapMinutes).toBe(360);
        // AI-087: 60 (range) + 45 (recurring) = 105 min, 2 tasks; cross-day project separated into ongoingProjectTasks
        expect(data.days[0]).toMatchObject({
          date: '2026-10-18',
          plannedTaskCount: 2,
          plannedTaskMinutes: 105,
          ongoingProjectTasks: [
            { taskId: 't-proj', title: '持续刷题项目', totalEstimatedMinutes: 50 },
          ],
        });
        expect(data.days[1]).toMatchObject({
          date: '2026-10-19',
          plannedTaskCount: 2,
          plannedTaskMinutes: 105,
          ongoingProjectTasks: [
            { taskId: 't-proj', title: '持续刷题项目', totalEstimatedMinutes: 50 },
          ],
        });
      }
    });

    it('AI-087 & AI-159: excludes archived tasks from energy budget, includes naps/dedupes sleep in patterns.correlate, and skips unknown moods', async () => {
      const snapshot: DBData = {
        ...makeEmptySnapshot(),
        tasks: [
          {
            id: 't-archived',
            title: '已归档任务',
            status: 'todo',
            dateMode: 'single',
            planDate: '2026-10-18',
            startDate: '2026-10-18',
            archived: true,
            isDailyPlan: true,
            estimatedTime: 120,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
        sleepRecords: [
          {
            id: 's-dup-nap',
            date: '2026-10-11',
            bedTime: '',
            wakeTime: '',
            duration: 0,
            quality: 3,
            tags: [],
            naps: [{ id: 'n1', startTime: '13:00', endTime: '13:30', duration: 30 }],
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 's-1',
            date: '2026-10-11',
            bedTime: '23:00',
            wakeTime: '06:00',
            duration: 420,
            quality: 4,
            tags: [],
            naps: [{ id: 'n2', startTime: '13:00', endTime: '13:40', duration: 40 }],
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 's-2',
            date: '2026-10-12',
            bedTime: '23:00',
            wakeTime: '06:00',
            duration: 420,
            quality: 4,
            tags: [],
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 's-3',
            date: '2026-10-13',
            bedTime: '23:00',
            wakeTime: '06:00',
            duration: 420,
            quality: 4,
            tags: [],
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 's-4',
            date: '2026-10-14',
            bedTime: '23:00',
            wakeTime: '06:00',
            duration: 420,
            quality: 4,
            tags: [],
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 's-5',
            date: '2026-10-15',
            bedTime: '23:00',
            wakeTime: '06:00',
            duration: 420,
            quality: 4,
            tags: [],
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
        journals: {
          '2026-10-11': { date: '2026-10-11', lifeLog: 'a', mood: '未知自定义词xyz', updatedAt: ISO },
          '2026-10-12': { date: '2026-10-12', lifeLog: 'b', mood: '未知自定义词xyz', updatedAt: ISO },
          '2026-10-13': { date: '2026-10-13', lifeLog: 'c', mood: 'calm', updatedAt: ISO },
          '2026-10-14': { date: '2026-10-14', lifeLog: 'd', mood: 'happy', updatedAt: ISO },
          '2026-10-15': { date: '2026-10-15', lifeLog: 'e', mood: 'tired', updatedAt: ISO },
        },
      };

      const bus = createAgentToolRegistry(createSignatureTools({ getSnapshot: () => snapshot }));
      const budgetRes = await bus.executeToolCall(
        { id: 'eb-arch', name: 'planning.get_energy_budget', args: { startDate: '2026-10-18', endDate: '2026-10-18' } },
        makeContext(),
      );
      expect(budgetRes.kind).toBe('ok');
      if (budgetRes.kind === 'ok') {
        const d0 = (budgetRes.data as { days: Array<{ plannedTaskCount: number; plannedTaskMinutes: number }> }).days[0]!;
        expect(d0.plannedTaskCount).toBe(0);
        expect(d0.plannedTaskMinutes).toBe(0);
      }

      const corrRes = await bus.executeToolCall(
        {
          id: 'corr-mood-skip',
          name: 'patterns.correlate',
          args: { dimensions: ['sleep', 'mood'], startDate: '2026-10-11', endDate: '2026-10-15' },
        },
        makeContext(),
      );
      expect(corrRes.kind).toBe('ok');
      if (corrRes.kind === 'ok') {
        const data = corrRes.data as { validSampleDays: number; dimensionCoverage: Record<string, number> };
        // Unknown moods on 10-11 and 10-12 skipped -> only 3 mood days, sleep deduped to 5 days
        expect(data.dimensionCoverage.sleep).toBe(5);
        expect(data.dimensionCoverage.mood).toBe(3);
        expect(data.validSampleDays).toBe(3);
      }
    });

    it('LM-043: deriveSleepEnergyContext deduplicates same-day sleep, deducts latency, and merges overlapping naps', async () => {
      const snapshot: DBData = {
        ...makeEmptySnapshot(),
        sleepRecords: [
          {
            id: 's-old',
            date: '2026-10-17',
            bedTime: '23:00',
            wakeTime: '06:00',
            duration: 420,
            quality: 2,
            tags: [],
            createdAt: ISO,
            updatedAt: '2026-10-17T06:00:00.000Z',
          },
          {
            id: 's-new',
            date: '2026-10-17',
            bedTime: '23:00',
            wakeTime: '07:00',
            duration: 420,
            sleepLatencyMinutes: 60,
            quality: 4,
            tags: [],
            naps: [
              { id: 'n1', startTime: '13:00', endTime: '14:00', duration: 60 },
              { id: 'n2', startTime: '13:30', endTime: '14:30', duration: 60 },
            ],
            createdAt: ISO,
            updatedAt: '2026-10-17T08:00:00.000Z',
          },
        ],
      };
      const bus = createAgentToolRegistry(createSignatureTools({ getSnapshot: () => snapshot }));
      const res = await bus.executeToolCall(
        { id: 'eb-dedup', name: 'planning.get_energy_budget', args: { startDate: '2026-10-18', endDate: '2026-10-18' } },
        makeContext(),
      );
      expect(res.kind).toBe('ok');
      if (res.kind === 'ok') {
        const data = res.data as { sleepContext: { sampleDays: number; avgSleepMinutes: number; energyLevel: string } };
        // net night = 420 - 60 = 360; merged nap = 90 -> 450 (not 420+420+120=960)
        expect(data.sleepContext.sampleDays).toBe(1);
        expect(data.sleepContext.avgSleepMinutes).toBe(450);
      }
    });
  });
});

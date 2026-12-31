import { describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';

import { buildHomeV1FixtureDb } from '../../../test/homeV1Fixture';
import { homeV1Assets } from '../../../assets/home-v1/homeV1AssetManifest';
import { buildHomeDuration, buildHomeSummaryModel, buildTaskDateLabel, isHabitDueOnDate } from '../homeModel';
import { countMarkdownVisibleChars } from '../../../utils/markdownPlainText';

const today = () => dayjs().format('YYYY-MM-DD');

describe('homeModel', () => {
  it('formats durations into number/unit parts', () => {
    const duration = buildHomeDuration(867);
    expect(duration.text).toBe('14h27min');
    expect(duration.parts).toEqual([
      { text: '14', unit: false },
      { text: 'h', unit: true },
      { text: '27', unit: false },
      { text: 'min', unit: true },
    ]);
    expect(buildHomeDuration(45).text).toBe('45min');
    expect(buildHomeDuration(0).text).toBe('0min');
  });

  it('builds the design card order with overdue, recurring and future tasks', () => {
    const model = buildHomeSummaryModel(buildHomeV1FixtureDb(), today());
    expect(model.tasks.map((task) => task.title)).toEqual([
      'LifeManager',
      '职业大赛提交',
      '网课',
      '英语课演讲',
      '更换群头像',
      '感官科学课演讲',
    ]);
    expect(model.tasks[0].dateLabel).toBe('昨天');
    expect(model.tasks[0].dateTone).toBe('muted');
    expect(model.tasks[1].dateLabel).toBe('今天');
    expect(model.tasks[2].recurring).toBe(true);
    expect(model.tasks[4].recurring).toBe(true);
    expect(model.tasks[4].dateLabel).toMatch(/^\d{1,2}\/\d{1,2}$/);
  });

  it('derives sleep delta, week average and the low-energy warning', () => {
    const data = buildHomeV1FixtureDb();
    const model = buildHomeSummaryModel(data, today());
    expect(model.sleep.duration.text).toBe('14h27min');
    expect(model.sleep.yesterdayDeltaMinutes).toBe(419);
    expect(model.sleep.weekAverageMinutes).toBe(477);
    // 档位 5 的显示文字已按原型改为「很好」（记录仍存数字档位）
    expect(model.sleep.qualityLabel).toBe('很好');
    expect(model.sleep.warning).toBeNull();

    const lowQuality = buildHomeV1FixtureDb();
    lowQuality.sleepRecords = lowQuality.sleepRecords.map((record) => (
      record.date === today() ? { ...record, quality: 2 } : record
    ));
    expect(buildHomeSummaryModel(lowQuality, today()).sleep.warning).toContain('精力较低');
  });

  it('derives water cups, meals and hidden meal count', () => {
    const data = buildHomeV1FixtureDb();
    const model = buildHomeSummaryModel(data, today());
    expect(model.diet.waterAmount).toBe(1600);
    expect(model.diet.waterGoal).toBe(2000);
    expect(model.diet.waterPercent).toBe(80);
    expect(model.diet.filledCups).toBe(8);
    expect(model.diet.cupCount).toBe(10);
    expect(model.diet.meals.map((meal) => meal.time)).toEqual([
      '07:00',
      '07:30',
      '11:52',
      '14:50',
      '18:00',
    ]);
    expect(model.diet.hiddenMealCount).toBe(0);

    const manyMeals = buildHomeV1FixtureDb();
    manyMeals.dietRecords = [
      ...manyMeals.dietRecords,
      { ...manyMeals.dietRecords[0], id: 'extra-meal', time: '21:00' },
    ];
    const manyModel = buildHomeSummaryModel(manyMeals, today());
    expect(manyModel.diet.meals).toHaveLength(5);
    expect(manyModel.diet.hiddenMealCount).toBe(1);
  });

  it('orders completed habits first and derives streaks', () => {
    const model = buildHomeSummaryModel(buildHomeV1FixtureDb(), today());
    expect(model.habits.map((habit) => habit.title)).toEqual(['早起', '阅读', '1km 校园跑']);
    expect(model.habits[0].completed).toBe(true);
    expect(model.habits[0].streak).toBe(14);
    expect(model.habits[1].streak).toBe(7);
    expect(model.habits[1].secondaryLabel).toBe('专注 0/30min');
    expect(model.habits[2].secondaryLabel).toBe('0/1 次');
  });

  it('derives focus total, yesterday delta and timeline segments', () => {
    const model = buildHomeSummaryModel(buildHomeV1FixtureDb(), today());
    expect(model.focus.totalMinutes).toBe(228);
    expect(model.focus.totalDuration.text).toBe('3h48min');
    expect(model.focus.yesterdayDeltaMinutes).toBe(72);
    expect(model.focus.segments).toHaveLength(5);
    expect(model.focus.segments[0].leftPct).toBeCloseTo((8 * 60 + 10) / (24 * 60) * 100, 3);
    expect(model.focus.segments[0].widthPct).toBeCloseTo((35 / (24 * 60)) * 100, 3);
  });

  it('derives journal chars and edit time', () => {
    const data = buildHomeV1FixtureDb();
    const model = buildHomeSummaryModel(data, today());
    expect(model.journal.value).toContain('亲爱的付老师');
    expect(model.journal.chars).toBe(countMarkdownVisibleChars(data.journals[today()].lifeLog));
    expect(model.journal.updatedLabel).toBe('13:00');
  });

  it('formats the design date label', () => {
    const model = buildHomeSummaryModel(buildHomeV1FixtureDb(), '2026-03-18');
    expect(model.dateLabel).toBe('2026 年 3 月 18 日');
    expect(model.weekdayLabel).toBe('星期三');
  });

  it('evaluates custom habit intervals by calendar day start and ignores dates before creation', () => {
    const habit = {
      id: 'habit-custom',
      title: '隔日复盘',
      type: 'boolean' as const,
      goal: 1,
      unit: '次',
      frequency: { type: 'custom' as const, interval: 2 },
      archived: false,
      createdAt: '2026-03-10 22:30:00',
    };

    expect(isHabitDueOnDate(habit, '2026-03-08')).toBe(false);
    expect(isHabitDueOnDate(habit, '2026-03-10')).toBe(true);
    expect(isHabitDueOnDate(habit, '2026-03-11')).toBe(false);
    expect(isHabitDueOnDate(habit, '2026-03-12')).toBe(true);
  });

  it('does not mark range or endDate tasks as overdue while currentDate <= endDate', () => {
    const data = buildHomeV1FixtureDb();
    data.tasks = [
      {
        id: 'range-active',
        title: '进行中区间任务',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'range',
        startDate: '2026-03-15',
        endDate: '2026-03-20',
        timeSpent: 0,
        createdAt: '2026-03-15T00:00:00.000Z',
        updatedAt: '2026-03-15T00:00:00.000Z',
      },
    ];

    const activeModel = buildHomeSummaryModel(data, '2026-03-18');
    const activeView = activeModel.tasks.find((task) => task.id === 'range-active');
    expect(activeView).toBeDefined();
    expect(activeView?.dateTone).toBe('muted');

    // 当天刚好等于 endDate 也不逾期
    const endDayModel = buildHomeSummaryModel(data, '2026-03-20');
    expect(endDayModel.tasks.find((task) => task.id === 'range-active')?.dateTone).toBe('muted');

    // 直接验证 buildTaskDateLabel 对区间任务的逾期锚点：<= endDate 为 muted，> endDate 才标 error
    const rangeTask = data.tasks[0];
    expect(buildTaskDateLabel(rangeTask, '2026-03-20').tone).toBe('muted');
    expect(buildTaskDateLabel(rangeTask, '2026-03-21').tone).toBe('error');
  });

  it('shows nowPct on focus timeline when viewing logical today during pre-dawn dayStartHour window', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 18, 2, 30, 0));
    try {
      const data = buildHomeV1FixtureDb();
      data.settings = {
        ...data.settings!,
        schedule: {
          ...data.settings!.schedule,
          dayStartHour: 4,
        },
      };

      const model = buildHomeSummaryModel(data, '2026-03-17');
      expect(model.focus.nowPct).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('excludes archived and project tasks from tomorrow plan count and resolves companion custom name', () => {
    const data = buildHomeV1FixtureDb();
    const tomorrowStr = dayjs('2026-03-18').add(1, 'day').format('YYYY-MM-DD');
    data.tasks = [
      {
        id: 't-valid',
        title: 'Valid tomorrow',
        status: 'todo',
        isDailyPlan: true,
        planDate: tomorrowStr,
        timeSpent: 0,
        createdAt: '2026-03-18T00:00:00.000Z',
        updatedAt: '2026-03-18T00:00:00.000Z',
      },
      {
        id: 't-archived',
        title: 'Archived tomorrow',
        status: 'todo',
        isDailyPlan: true,
        planDate: tomorrowStr,
        archived: true,
        timeSpent: 0,
        createdAt: '2026-03-18T00:00:00.000Z',
        updatedAt: '2026-03-18T00:00:00.000Z',
      },
      {
        id: 't-project',
        title: 'Project tomorrow',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'progress',
        planDate: tomorrowStr,
        progressConfig: { type: 'count', total: 10, currentCount: 1, unit: '章' },
        timeSpent: 0,
        createdAt: '2026-03-18T00:00:00.000Z',
        updatedAt: '2026-03-18T00:00:00.000Z',
      },
    ];
    data.settings = {
      ...data.settings!,
      general: { ...data.settings!.general, username: 'AccountName' },
      companion: {
        ...data.settings!.companion,
        useCustomName: true,
        customName: '阿晴',
      },
    };

    const model = buildHomeSummaryModel(data, '2026-03-18');
    expect(model.metrics.planCount).toBe(1);
    expect(model.username).toBe('阿晴');
    expect(model.focus.segments.every((seg) => Boolean(seg.label))).toBe(true);
  });

  it('CORE-11 & STAT-05: sorts pre-dawn entries after daytime under dayStartHour, skips zero-length spans, splits cross-midnight spans and uses nowMs', () => {
    const data = buildHomeV1FixtureDb();
    data.settings = {
      ...data.settings!,
      schedule: {
        ...data.settings!.schedule,
        dayStartHour: 4,
      },
    };
    data.dietRecords = [
      {
        id: 'd-dawn-snack',
        date: '2026-04-10',
        time: '01:00',
        type: 'snack',
        name: '夜宵',
        tags: [],
        createdAt: '2026-04-11T01:00:00',
        updatedAt: '2026-04-11T01:00:00',
      },
      {
        id: 'd-morning',
        date: '2026-04-10',
        time: '09:00',
        type: 'breakfast',
        name: '早餐',
        tags: [],
        createdAt: '2026-04-10T09:00:00',
        updatedAt: '2026-04-10T09:00:00',
      },
    ];
    data.focusLogs = [
      {
        id: 'f-zero',
        date: '2026-04-10',
        startTime: '09:00',
        endTime: '09:00',
        duration: 0,
        tag: '零长',
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'f-cross',
        date: '2026-04-10',
        startTime: '23:30',
        endTime: '01:30',
        duration: 120,
        tag: '夜读',
        createdAt: '',
        updatedAt: '',
      },
    ];

    const nowMs = new Date(2026, 3, 11, 2, 30, 0).getTime();
    const model = buildHomeSummaryModel(data, '2026-04-10', nowMs);

    expect(model.diet.meals.map((meal) => meal.time)).toEqual(['09:00', '01:00']);
    expect(model.diet.meals[1].icons[0]).toBe(homeV1Assets.foodTea);
    expect(model.focus.segments.map((seg) => seg.label)).toEqual([
      '00:00-01:30 · 1h30min',
      '23:30-24:00 · 30min',
    ]);
    expect(model.focus.nowPct).toBeCloseTo((2 * 60 + 30) / (24 * 60) * 100, 3);
  });

  it('STAT-07 & STAT-12 & STAT-14: keeps weekly habit streak across rest days, unifies tomorrow count and respects startOfWeek=0', () => {
    const data = buildHomeV1FixtureDb();
    data.settings = {
      ...data.settings!,
      schedule: {
        ...data.settings!.schedule,
        startOfWeek: 0,
        dayStartHour: 4,
      },
    };
    data.habits = [
      {
        id: 'h-mwf',
        title: '健身',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'weekly', days: [1, 3, 5] },
        archived: false,
        createdAt: '2026-03-01T00:00:00.000Z',
      },
      {
        id: 'h-custom-dawn',
        title: '隔日写作',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'custom', interval: 2 },
        archived: false,
        createdAt: new Date(2026, 3, 11, 2, 0, 0).toISOString(),
      },
    ];
    // 2026-04-12 is Sunday; logical creation date of h-custom-dawn is 2026-04-10.
    // Due dates for h-mwf: Mon 04-06, Wed 04-08, Fri 04-10 (3 consecutive scheduled days).
    data.habitRecords = [
      { id: 'r1', habitId: 'h-mwf', date: '2026-04-06', value: 1, completed: true, createdAt: '', updatedAt: '' },
      { id: 'r2', habitId: 'h-mwf', date: '2026-04-08', value: 1, completed: true, createdAt: '', updatedAt: '' },
      { id: 'r3', habitId: 'h-mwf', date: '2026-04-10', value: 1, completed: true, createdAt: '', updatedAt: '' },
    ];
    data.tasks = [
      {
        id: 't-done',
        title: '已完成明日任务',
        status: 'completed',
        isDailyPlan: true,
        planDate: '2026-04-13',
        timeSpent: 0,
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 't-range',
        title: '跨明日区间任务',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'range',
        startDate: '2026-04-12',
        endDate: '2026-04-14',
        timeSpent: 0,
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 't-rec',
        title: '明日重复任务',
        status: 'todo',
        isDailyPlan: false,
        dateMode: 'recurring',
        startDate: '2026-04-10',
        recurringRule: { frequency: 'daily', interval: 1 },
        timeSpent: 0,
        createdAt: '',
        updatedAt: '',
      },
    ];

    expect(isHabitDueOnDate(data.habits[1], '2026-04-10', 4)).toBe(true);
    expect(isHabitDueOnDate(data.habits[1], '2026-04-12', 4)).toBe(true);
    expect(isHabitDueOnDate(data.habits[1], '2026-04-11', 4)).toBe(false);

    const sundayModel = buildHomeSummaryModel(data, '2026-04-12');
    // startOfWeek=0: 2026-04-12 (Sunday) starts week 16 (ISO Monday-start week is 15)
    expect(sundayModel.weekLabel).toBe('第 16 周');
    expect(sundayModel.metrics.planCount).toBe(2);

    const fridayModel = buildHomeSummaryModel(data, '2026-04-10');
    expect(fridayModel.habits.find((h) => h.id === 'h-mwf')?.streak).toBe(3);
  });

  it('T05-04: aligns Home sleep card with wellnessTrends (net duration minus latency, dedupe by date, nap-only handling, and 7-day average)', () => {
    const data = buildHomeV1FixtureDb();
    data.sleepRecords = [
      // Duplicate stale record for today with 0 duration -> dedupeSleepRecordsByDate must pick the valid one
      {
        id: 'sleep-today-stale',
        date: '2026-04-10',
        bedTime: '00:00',
        wakeTime: '00:00',
        duration: 0,
        quality: 1,
        tags: [],
        createdAt: '2026-04-10T01:00:00.000Z',
        updatedAt: '2026-04-10T01:00:00.000Z',
      },
      // Valid night sleep: 480 in-bed - 30 latency = 450 net minutes
      {
        id: 'sleep-today-valid',
        date: '2026-04-10',
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 480,
        sleepLatencyMinutes: 30,
        quality: 4,
        tags: [],
        createdAt: '2026-04-10T07:00:00.000Z',
        updatedAt: '2026-04-10T07:05:00.000Z',
      },
      // Yesterday: 330 in-bed - 40 latency = 290 net minutes (< 300 -> low energy if viewed directly)
      {
        id: 'sleep-yesterday',
        date: '2026-04-09',
        bedTime: '00:30',
        wakeTime: '06:00',
        duration: 330,
        sleepLatencyMinutes: 40,
        quality: 3,
        tags: [],
        createdAt: '2026-04-09T06:00:00.000Z',
        updatedAt: '2026-04-09T06:00:00.000Z',
      },
      // Nap-only day on 2026-04-08 -> must be excluded from 7-day night average
      {
        id: 'sleep-nap-only',
        date: '2026-04-08',
        bedTime: '00:00',
        wakeTime: '00:00',
        duration: 0,
        quality: 3,
        tags: [],
        naps: [{ id: 'nap-1', startTime: '13:00', endTime: '13:45', duration: 45 }],
        createdAt: '2026-04-08T14:00:00.000Z',
        updatedAt: '2026-04-08T14:00:00.000Z',
      },
    ];

    const todayModel = buildHomeSummaryModel(data, '2026-04-10');
    expect(todayModel.sleep.record?.id).toBe('sleep-today-valid');
    expect(todayModel.sleep.duration.minutes).toBe(450);
    expect(todayModel.sleep.duration.text).toBe('7h30min');
    expect(todayModel.sleep.yesterdayDeltaMinutes).toBe(160); // 450 - 290
    expect(todayModel.sleep.weekAverageMinutes).toBe(370); // (450 + 290) / 2, excluding nap-only

    // Viewing yesterday: raw duration 330 >= 300, net duration 290 < 300 -> triggers warning
    const yesterdayModel = buildHomeSummaryModel(data, '2026-04-09');
    expect(yesterdayModel.sleep.duration.minutes).toBe(290);
    expect(yesterdayModel.sleep.warning).toContain('精力较低');
    // Yesterday's previous day (2026-04-08) is nap-only, so delta against night sleep is null
    expect(yesterdayModel.sleep.yesterdayDeltaMinutes).toBeNull();

    // Viewing nap-only day: shows nap total (45min), nap summary, NO false low-energy warning, NO 00:00-00:00
    const napModel = buildHomeSummaryModel(data, '2026-04-08');
    expect(napModel.sleep.duration.minutes).toBe(45);
    expect(napModel.sleep.duration.text).toBe('45min');
    expect(napModel.sleep.rangeLabel).toBe('13:00-13:45');
    expect(napModel.sleep.bedTime).toBe('');
    expect(napModel.sleep.wakeTime).toBe('');
    expect(napModel.sleep.qualityLabel).toBe('午睡 1 次');
    expect(napModel.sleep.warning).toBeNull();
  });

  it('T12-07 & T11-07: picks latest updatedAt among duplicate waterRecords and clamps dailyWaterGoal reads to 500..5000', () => {
    const dupData = buildHomeV1FixtureDb();
    dupData.waterRecords = [
      {
        id: 'water-old',
        date: today(),
        amount: 600,
        goal: 2000,
        goalUpdatedAt: '2026-04-10T08:00:00.000Z',
        intakes: [],
        createdAt: '2026-04-10T08:00:00.000Z',
        updatedAt: '2026-04-10T08:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'water-latest',
        date: today(),
        amount: 1500,
        goal: 2000,
        goalUpdatedAt: '2026-04-10T18:00:00.000Z',
        intakes: [],
        createdAt: '2026-04-10T08:00:00.000Z',
        updatedAt: '2026-04-10T18:00:00.000Z',
        deletedAt: null,
      },
    ];
    const dupModel = buildHomeSummaryModel(dupData, today());
    expect(dupModel.diet.waterAmount).toBe(1500);
    expect(dupModel.diet.waterPercent).toBe(75);

    const highGoalData = buildHomeV1FixtureDb();
    highGoalData.waterRecords = [];
    highGoalData.settings = {
      ...highGoalData.settings!,
      diet: { dailyWaterGoal: 9000 },
    };
    expect(buildHomeSummaryModel(highGoalData, today()).diet.waterGoal).toBe(5000);

    const lowGoalData = buildHomeV1FixtureDb();
    lowGoalData.waterRecords = [];
    lowGoalData.settings = {
      ...lowGoalData.settings!,
      diet: { dailyWaterGoal: 100 },
    };
    expect(buildHomeSummaryModel(lowGoalData, today()).diet.waterGoal).toBe(500);
  });

  it('LM-079 (Q8) & LM-086: counts markdown visible chars and respects habit createdAt when checking due dates', () => {
    const mdData = buildHomeV1FixtureDb();
    mdData.journals[today()] = {
      ...mdData.journals[today()],
      lifeLog: '**加粗**',
    };
    expect(buildHomeSummaryModel(mdData, today()).journal.chars).toBe(2);

    const midWeekHabit = {
      id: 'h-midweek',
      title: '周中新建习惯',
      type: 'boolean' as const,
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' as const },
      archived: false,
      createdAt: '2026-05-06T08:00:00.000Z',
      updatedAt: '2026-05-06T08:00:00.000Z',
    };
    expect(isHabitDueOnDate(midWeekHabit, '2026-05-05', 0, { respectCreatedAt: true, hasRecord: false })).toBe(false);
    expect(isHabitDueOnDate(midWeekHabit, '2026-05-05', 0, { respectCreatedAt: true, hasRecord: true })).toBe(true);
    expect(isHabitDueOnDate(midWeekHabit, '2026-05-06', 0, { respectCreatedAt: true, hasRecord: false })).toBe(true);
  });

  it('Round 4: ignores zero-duration focus logs for hasRecords and yesterdayHasRecords parity with Statistics', () => {
    const data = buildHomeV1FixtureDb();
    data.focusLogs = [
      {
        id: 'f-zero-today',
        date: '2026-06-18',
        startTime: '09:00',
        endTime: '09:00',
        duration: 0,
        tag: '空记录',
        createdAt: '',
        updatedAt: '',
      },
      {
        id: 'f-zero-yesterday',
        date: '2026-06-17',
        startTime: '09:00',
        endTime: '09:00',
        duration: 0,
        tag: '空记录',
        createdAt: '',
        updatedAt: '',
      },
    ];

    const model = buildHomeSummaryModel(data, '2026-06-18');
    expect(model.focus.totalMinutes).toBe(0);
    expect(model.focus.hasRecords).toBe(false);
    expect(model.focus.yesterdayHasRecords).toBe(false);
    expect(model.focus.yesterdayDeltaMinutes).toBeNull();
  });
});

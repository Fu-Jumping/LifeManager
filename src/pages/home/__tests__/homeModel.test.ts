import { afterEach, describe, expect, it, vi } from 'vitest';
import dayjs from 'dayjs';

import { buildHomeV1FixtureDb } from '../../../test/homeV1Fixture';
import { buildHomeDuration, buildHomeSummaryModel, buildTaskDateLabel, isHabitDueOnDate } from '../homeModel';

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
    expect(model.journal.chars).toBe(data.journals[today()].lifeLog.length);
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
});

import { describe, expect, it } from 'vitest';
import {
  applyAIAssistantTaskPlanDateResolution,
  extractTodayWeekdayConflict,
  formatAIAssistantTaskPlanDateLabel,
  resolveAIAssistantRelativePlanDate,
} from './taskDateResolution';
import type { AIAssistantParsePayload } from '../../types/ai';

const createPayload = (
  tasks: AIAssistantParsePayload['tasks'],
): AIAssistantParsePayload => ({
  clarifications: [],
  clarificationQuestions: [],
  tasks,
  taskUpdates: [],
  dailySummaryDraft: null,
  weeklyReviewDraft: null,
  sleepCandidate: null,
  focusCandidates: [],
  dietCandidates: [],
  habitRecordCandidates: [],
  habitCandidates: [],
  waterCandidate: null,
  unclassifiedText: '',
});

describe('taskDateResolution', () => {
  it('formats task plan date labels as today, tomorrow, or the explicit date', () => {
    expect(formatAIAssistantTaskPlanDateLabel({
      isDailyPlan: false,
    }, '2026-05-08')).toBe('今天');
    expect(formatAIAssistantTaskPlanDateLabel({
      isDailyPlan: true,
    }, '2026-05-08')).toBe('明天');
    expect(formatAIAssistantTaskPlanDateLabel({
      isDailyPlan: false,
      planDate: '2026-05-12',
    }, '2026-05-08')).toBe('2026-05-12');
  });

  it('resolves common relative date phrases against the anchor date', () => {
    expect(resolveAIAssistantRelativePlanDate('昨天补饮食', '2026-05-08')).toBe('2026-05-07');
    expect(resolveAIAssistantRelativePlanDate('前天补睡眠', '2026-05-08')).toBe('2026-05-06');
    expect(resolveAIAssistantRelativePlanDate('昨晚补睡眠', '2026-05-08')).toBe('2026-05-07');
    expect(resolveAIAssistantRelativePlanDate('后天提交实验', '2026-05-08')).toBe('2026-05-10');
    expect(resolveAIAssistantRelativePlanDate('大后天复盘', '2026-05-08')).toBe('2026-05-11');
    expect(resolveAIAssistantRelativePlanDate('三天后交作业', '2026-05-08')).toBe('2026-05-11');
    expect(resolveAIAssistantRelativePlanDate('10天后答辩', '2026-05-08')).toBe('2026-05-18');
    expect(resolveAIAssistantRelativePlanDate('下周三找导师', '2026-05-08')).toBe('2026-05-13');
    expect(resolveAIAssistantRelativePlanDate('下下周一开组会', '2026-05-08')).toBe('2026-05-18');
  });

  it('resolves explicit month-day expressions to the nearest future date', () => {
    expect(resolveAIAssistantRelativePlanDate('5月12日交作业', '2026-05-08')).toBe('2026-05-12');
    expect(resolveAIAssistantRelativePlanDate('5-12 交作业', '2026-05-08')).toBe('2026-05-12');
    expect(resolveAIAssistantRelativePlanDate('12号提交材料', '2026-05-28')).toBe('2026-06-12');
    expect(resolveAIAssistantRelativePlanDate('1月3日返校', '2026-05-28')).toBe('2027-01-03');
  });
});

describe('taskDateResolution P2-3: bare weekday and eval case anchoring', () => {
  it('resolves bare weekday words to the nearest upcoming occurrence including today', () => {
    // 2026-10-12 是周一：本周五=10-16、本周日=10-18。
    expect(resolveAIAssistantRelativePlanDate('周日晚', '2026-10-12')).toBe('2026-10-18');
    expect(resolveAIAssistantRelativePlanDate('周五理发', '2026-10-12')).toBe('2026-10-16');
    // 已过的星期几滚到下一周。
    expect(resolveAIAssistantRelativePlanDate('周三交', '2026-10-16')).toBe('2026-10-21');
    expect(resolveAIAssistantRelativePlanDate('星期天打篮球', '2026-10-16')).toBe('2026-10-18');
  });

  it('keeps next-week weekday ahead of the bare weekday fallback (R14)', () => {
    expect(resolveAIAssistantRelativePlanDate('下周五之前要把简历改完', '2026-10-12')).toBe('2026-10-23');
    expect(resolveAIAssistantRelativePlanDate('下周三前完成数学作业', '2026-10-12')).toBe('2026-10-21');
  });

  it('bumps explicit month-day dates to the next future occurrence (R16)', () => {
    expect(resolveAIAssistantRelativePlanDate('5月1日回家', '2026-10-12')).toBe('2027-05-01');
  });

  it('does not fabricate a date for vague expressions (R19)', () => {
    expect(resolveAIAssistantRelativePlanDate('明年3月初返校', '2026-10-12')).toBeNull();
    expect(resolveAIAssistantRelativePlanDate('月底之前交总结', '2026-10-12')).toBeNull();
  });
});

describe('taskDateResolution weekend words (R26)', () => {
  it('resolves 这周末/周末 to this week Saturday with a Monday anchor', () => {
    // 2026-10-12 是周一：本周六 = 10-17。
    expect(resolveAIAssistantRelativePlanDate('这周末交房租', '2026-10-12')).toBe('2026-10-17');
    expect(resolveAIAssistantRelativePlanDate('周末买电池', '2026-10-12')).toBe('2026-10-17');
    expect(resolveAIAssistantRelativePlanDate('本周末大扫除', '2026-10-12')).toBe('2026-10-17');
  });

  it('keeps the weekend on the anchor day when the anchor is already Saturday', () => {
    expect(resolveAIAssistantRelativePlanDate('这周末交房租', '2026-10-17')).toBe('2026-10-17');
  });

  it('resolves 下周末 to next week Saturday (R26)', () => {
    expect(resolveAIAssistantRelativePlanDate('下周末去爬山', '2026-10-12')).toBe('2026-10-24');
    expect(resolveAIAssistantRelativePlanDate('下周末', '2026-10-17')).toBe('2026-10-24');
  });

  it('keeps existing weekday words ahead of the weekend fallback', () => {
    // 下周六（下周的周六）先于周末兜底命中：10-24，不被周末分支吞掉。
    expect(resolveAIAssistantRelativePlanDate('下周六取快递', '2026-10-12')).toBe('2026-10-24');
    expect(resolveAIAssistantRelativePlanDate('明天交作业', '2026-10-12')).toBe('2026-10-13');
  });
});

describe('taskDateResolution user-text anchor cross validation (R35)', () => {
  it('overrides a model-computed ISO planDate with the raw user text anchor when the title has no date word', () => {
    // R35 实测失败形状：候选 title=交实验报告（无日期词），模型自算错误 ISO
    // 2026-10-23 经 planDate 兜底原样通过；原始用户输入含裸「周五」应为 10-16。
    const payload = createPayload([
      {
        title: '交实验报告',
        planDate: '2026-10-23',
        isDailyPlan: false,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '周五下午4点交实验报告',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-16');
  });

  // 2026-11-11 R2：「明天起连续四天」的区间起点是明天，不是今天——归一化阶段
  // 只有 activeDate 可当锚点，校准 planDate 后必须在此重算 dateRange。
  it('recalibrates a finite date range against the resolved planDate (R2)', () => {
    const payload = createPayload([
      {
        title: '赶毕设',
        planDate: '明天',
        dateRangePhrase: '连续四天',
        dateRange: { startDate: '2026-11-11', endDate: '2026-11-14', days: 4 },
        isDailyPlan: false,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-11-11');

    expect(resolved.tasks[0]?.planDate).toBe('2026-11-12');
    expect(resolved.tasks[0]?.dateRange).toEqual({
      startDate: '2026-11-12',
      endDate: '2026-11-15',
      days: 4,
    });
  });

  it('keeps an explicit range phrase stable when the start day is already resolved (R2)', () => {
    const payload = createPayload([
      {
        title: '去杭州出差',
        dateRangePhrase: '11月12日到15日',
        dateRange: { startDate: '2026-11-12', endDate: '2026-11-15', days: 4 },
        isDailyPlan: false,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-11-11', {
      userText: '11月12日到15日去杭州出差',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-11-12');
    expect(resolved.tasks[0]?.dateRange).toEqual({
      startDate: '2026-11-12',
      endDate: '2026-11-15',
      days: 4,
    });
  });

  it('resolves task update candidates against the raw user text anchor', () => {
    const payload = createPayload([]);
    payload.taskUpdates = [
      { targetHint: '实验报告', planDate: '2026-10-23' },
    ];

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '周五下午4点交实验报告',
    });

    expect(resolved.taskUpdates[0]?.planDate).toBe('2026-10-16');
  });

  it('keeps the candidate ISO planDate untouched when the user text has no date words', () => {
    const payload = createPayload([
      {
        title: '整理衣柜',
        planDate: '2026-10-23',
        isDailyPlan: false,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '帮我把家里收拾一下',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-23');
  });

  it('stays backward compatible when userText is not provided', () => {
    const payload = createPayload([
      {
        title: '交实验报告',
        planDate: '2026-10-23',
        isDailyPlan: false,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12');

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-23');
  });
});

describe('taskDateResolution v3 批次1：多意图就近锚定与节令词', () => {
  it('parses M月D号 (号 suffix) as a full month-day date (R42)', () => {
    expect(resolveAIAssistantRelativePlanDate('12月31号晚上跨年', '2026-10-12')).toBe('2026-12-31');
  });

  it('resolves 元旦 and 跨年 seasonal words (R42)', () => {
    expect(resolveAIAssistantRelativePlanDate('元旦当天看场电影', '2026-10-12')).toBe('2027-01-01');
    expect(resolveAIAssistantRelativePlanDate('和室友一起跨年', '2026-10-12')).toBe('2026-12-31');
  });

  it('anchors each candidate to its nearest date word instead of the first match (M03)', () => {
    const payload = createPayload([
      {
        title: '交励志奖学金表格',
        planDate: '2026-10-10',
        isDailyPlan: false,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '补记一下：前天晚上10点睡的，早上7点起的，睡得一般；另外周四要交励志奖学金表格',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-15');
  });

  it('pairs cross-year candidates by their own anchors (R42)', () => {
    const payload = createPayload([
      { title: '和室友一起跨年', planDate: '2026-10-31', isDailyPlan: false },
      { title: '和室友一起看电影', planDate: '2026-10-31', isDailyPlan: false },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '12月31号晚上和室友一起跨年，元旦当天再一起看场电影',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-12-31');
    expect(resolved.tasks[1]?.planDate).toBe('2027-01-01');
  });

  it('anchors parallel reschedule updates to their own weekday words (A28)', () => {
    const payload = createPayload([]);
    const withUpdates: AIAssistantParsePayload = {
      ...payload,
      taskUpdates: [
        { targetHint: '高数作业', planDate: '2026-10-15' },
        { targetHint: '实验报告', planDate: '2026-10-15' },
      ],
    };

    const resolved = applyAIAssistantTaskPlanDateResolution(withUpdates, '2026-10-12', {
      userText: '高数作业改到周四晚上八点，实验报告改到周五早上九点',
    });

    expect(resolved.taskUpdates[0]?.planDate).toBe('2026-10-15');
    expect(resolved.taskUpdates[1]?.planDate).toBe('2026-10-16');
  });

  it('keeps whole-text first-match behavior when the candidate title is absent from userText', () => {
    const payload = createPayload([
      {
        title: '家庭聚会',
        planDate: '2026-10-23',
        isDailyPlan: false,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '明天上午开会，下午去趟超市',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-13');
  });
});

describe('taskDateResolution v3 批次3：自我更正取最后一个日期词（R38）', () => {
  it('resolves the corrected date word when a self-correction cue is present (R38)', () => {
    // 就近锚定会把「明天」判得比更正后的「后天」更近（标题夹在两句中间）；
    // 更正语在场时最终意图收尾于句末，必须取最后一个日期词。
    const payload = createPayload([
      {
        title: '开题准备',
        planDate: '2026-10-13',
        isDailyPlan: true,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '明天下午加一个开题准备，等等，还是放后天吧',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-14');
    expect(resolved.tasks[0]?.isDailyPlan).toBe(false);
  });

  it('applies the same rule to 算了-style corrections', () => {
    const payload = createPayload([
      {
        title: '做PPT',
        planDate: '2026-10-14',
        isDailyPlan: false,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '周三要做PPT，算了，还是放周五吧',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-16');
  });

  it('applies the rule to task update candidates', () => {
    const payload = createPayload([]);
    const withUpdates: AIAssistantParsePayload = {
      ...payload,
      taskUpdates: [
        { targetHint: '高数作业', planDate: '2026-10-15' },
      ],
    };

    const resolved = applyAIAssistantTaskPlanDateResolution(withUpdates, '2026-10-12', {
      userText: '高数作业改到周四，不对，还是改到周五',
    });

    expect(resolved.taskUpdates[0]?.planDate).toBe('2026-10-16');
  });

  it('takes the last date word even when the candidate title is absent from userText', () => {
    const payload = createPayload([
      {
        title: '家庭聚会',
        planDate: '2026-10-23',
        isDailyPlan: false,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '明天上午开会，不对，还是后天吧',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-14');
  });

  it('keeps the candidate planDate untouched when a correction targets counts, not dates (X04)', () => {
    const payload = createPayload([
      {
        title: '跑步打卡',
        planDate: '2026-10-13',
        isDailyPlan: true,
      },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '这周已经跑步三次了……哦不对，是两次，刚才记岔了',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-13');
  });
});

describe('taskDateResolution v3 批次1：今天星期矛盾检测（R43）', () => {
  it('detects a today-weekday claim that contradicts the anchor date', () => {
    expect(extractTodayWeekdayConflict('今天周日，我去爬了山', '2026-10-12')).toEqual({
      claimedWeekdayLabel: '周日',
      actualWeekdayLabel: '周一',
      claimedRecentDate: '2026-10-11',
      anchorDate: '2026-10-12',
    });
    expect(extractTodayWeekdayConflict('今天是星期天，休息', '2026-10-12')).not.toBeNull();
  });

  it('ignores non-today weekday references and matching claims', () => {
    expect(extractTodayWeekdayConflict('这周三下午去趟邮局', '2026-10-12')).toBeNull();
    expect(extractTodayWeekdayConflict('下周日交材料', '2026-10-12')).toBeNull();
    expect(extractTodayWeekdayConflict('上周日我休息', '2026-10-12')).toBeNull();
    expect(extractTodayWeekdayConflict('明天是周五', '2026-10-12')).toBeNull();
    expect(extractTodayWeekdayConflict('今天周三，照常上课', '2026-10-14')).toBeNull();
  });
});

// JT11（内容分拣专项）：同日时段词子句锚定。「下午要补实验数据整理，后天还有
// 组会」里时段词明确把候选钉在当天，但它不是日期词——整句就近会让更远的
// 「后天」赢走。修复语义：候选所在子句内显式日期词 > 同日时段词（锚定当天）
// > 回退整句就近（旧行为零变化）。
describe('taskDateResolution 内容分拣专项：同日时段词子句锚定 (JT11)', () => {
  const JT11_USER_TEXT = '今天状态一般。上午效率不高，刷了会儿手机有点自责。下午要补上落下的实验数据整理，后天还有组会要汇报';

  it('「下午」子句锚定当天，「后天」子句各自锚定（JT11 原句形状）', () => {
    const payload = createPayload([
      { title: '补上落下的实验数据整理', planDate: '', isDailyPlan: false },
      { title: '组会汇报', planDate: '', isDailyPlan: false },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: JT11_USER_TEXT,
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-12');
    expect(resolved.tasks[1]?.planDate).toBe('2026-10-14');
  });

  it('子句内显式日期词优先于时段词（明天下午 → 明天）', () => {
    const payload = createPayload([
      { title: '会议室开会', planDate: '', isDailyPlan: false },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '明天下午三点去会议室开会',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-13');
  });

  it('子句无日期无时段词时回退整句就近（旧行为兜底）', () => {
    const payload = createPayload([
      { title: '给小王带书', planDate: '', isDailyPlan: false },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '周五交周报，另外记得给小王带书',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-16');
  });

  it('时段词子句不再被邻近日期词抢走（跨句防串）', () => {
    const payload = createPayload([
      { title: '打印店取件', planDate: '', isDailyPlan: false },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '周五要交季度总结。晚上去打印店取件',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-12');
  });

  it('顿号是列举语义不切子句（明天买苹果、香蕉 → 香蕉仍明天）', () => {
    const payload = createPayload([
      { title: '香蕉', planDate: '', isDailyPlan: false },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '明天买苹果、香蕉和橙子',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-13');
  });
});

// 2.1.34 观察处理②：今晚/明晚 升格为日期词后，capture 候选锚定可确定性兜底
// （此前只靠模型自算，「明晚」词面在词法层无兜底）。
describe('taskDateResolution 内容分拣专项：今晚/明晚日期词 (2.1.34)', () => {
  it('今晚锚定当天、明晚锚定明天', () => {
    const payload = createPayload([
      { title: '去机场接朋友', planDate: '', isDailyPlan: false },
      { title: '交周报', planDate: '', isDailyPlan: false },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '今晚要去机场接朋友，明晚还要交周报',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-12');
    expect(resolved.tasks[1]?.planDate).toBe('2026-10-13');
  });

  it('子句级锚定兼容：今晚子句不串给其他候选', () => {
    const payload = createPayload([
      { title: '打印店取件', planDate: '', isDailyPlan: false },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '周五要交季度总结。今晚顺路去打印店取件',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-12');
  });
});

describe('taskDateResolution 口语化探索轮：明早/今儿日期词 (CV29/CV23)', () => {
  it('明早锚定明天、今儿锚定当天（子句级不串候选）', () => {
    const payload = createPayload([
      { title: '背单词', planDate: '', isDailyPlan: false },
      { title: '跑步', planDate: '', isDailyPlan: false },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '就是这个我今晚得背单词，还有明早跑步来着',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-12');
    expect(resolved.tasks[1]?.planDate).toBe('2026-10-13');
  });

  it('今儿单任务锚定当天', () => {
    const payload = createPayload([
      { title: '交报告', planDate: '', isDailyPlan: false },
    ]);

    const resolved = applyAIAssistantTaskPlanDateResolution(payload, '2026-10-12', {
      userText: '今儿中午开了个会',
    });

    expect(resolved.tasks[0]?.planDate).toBe('2026-10-12');
  });
});

describe('任务字段修复：更新候选日期污染防线（TF46，2026-11-16）', () => {
  const ANCHOR = '2026-10-12';
  const createUpdatePayload = (
    taskUpdates: AIAssistantParsePayload['taskUpdates'],
  ): AIAssistantParsePayload => ({
    ...createPayload([]),
    taskUpdates,
  });

  it('无日期词面的改时间指令不发明 planDate（时段词兜底对更新候选禁用）', () => {
    const resolved = applyAIAssistantTaskPlanDateResolution(
      createUpdatePayload([
        { targetHint: '班会', startTime: '14:00' },
      ]),
      ANCHOR,
      { userText: '班会改到下午2点' },
    );
    expect(resolved.taskUpdates[0]?.planDate).toBeUndefined();
  });

  it('候选自行幻觉的 planDate=今天 被剔除（子句无今天词面不背书）', () => {
    const resolved = applyAIAssistantTaskPlanDateResolution(
      createUpdatePayload([
        { targetHint: '班会', startTime: '14:00', planDate: '今天' },
      ]),
      ANCHOR,
      { userText: '班会改到下午2点' },
    );
    expect(resolved.taskUpdates[0]?.planDate).toBeUndefined();
  });

  it('跨子句日期词不串：其它子句的「周五」不得成为改期目标', () => {
    const resolved = applyAIAssistantTaskPlanDateResolution(
      createUpdatePayload([
        { targetHint: '班会', startTime: '14:00', planDate: '今天' },
      ]),
      ANCHOR,
      { userText: '班会改到下午2点，另外周五取快递' },
    );
    expect(resolved.taskUpdates[0]?.planDate).toBeUndefined();
    expect(resolved.taskUpdates[0]?.startTime).toBe('14:00');
  });

  it('用户词面说今天时保留（把X提前到今天）', () => {
    const resolved = applyAIAssistantTaskPlanDateResolution(
      createUpdatePayload([
        { targetHint: '买礼物', planDate: '今天' },
      ]),
      ANCHOR,
      { userText: '把买礼物提前到今天' },
    );
    expect(resolved.taskUpdates[0]?.planDate).toBe('2026-10-12');
  });

  it('跨轮沿用的非今天日期保留（时间改到四点，planDate 沿用明天）', () => {
    const resolved = applyAIAssistantTaskPlanDateResolution(
      createUpdatePayload([
        { targetHint: '开组会', startTime: '16:00', planDate: '2026-10-13' },
      ]),
      ANCHOR,
      { userText: '时间改到四点' },
    );
    expect(resolved.taskUpdates[0]?.planDate).toBe('2026-10-13');
    expect(resolved.taskUpdates[0]?.startTime).toBe('16:00');
  });

  it('tasks 路径回归：子句时段词锚定今天（JT11）不受更新候选防线影响', () => {
    const resolved = applyAIAssistantTaskPlanDateResolution(
      createPayload([
        { title: '补实验记录', planDate: '', isDailyPlan: false },
      ]),
      ANCHOR,
      { userText: '明天交周报。下午要补上实验记录' },
    );
    expect(resolved.tasks[0]?.planDate).toBe('2026-10-12');
  });

  it('AI-04：显式起止区间短语按原始 anchorDate 解析，避免双重偏移', () => {
    const resolved = applyAIAssistantTaskPlanDateResolution(
      createPayload([
        {
          title: '去杭州出差',
          dateRangePhrase: '明天到后天',
          isDailyPlan: false,
        },
      ]),
      '2026-05-10',
      { userText: '明天到后天去杭州出差' },
    );
    expect(resolved.tasks[0]?.planDate).toBe('2026-05-11');
    expect(resolved.tasks[0]?.isDailyPlan).toBe(true);
    expect(resolved.tasks[0]?.dateRange).toEqual({
      startDate: '2026-05-11',
      endDate: '2026-05-12',
      days: 2,
    });
  });

  it('AI-20：今早/今儿 词面可合法保留今天 planDate', () => {
    const resolved = applyAIAssistantTaskPlanDateResolution(
      createUpdatePayload([
        { targetHint: '周报', planDate: '今天' },
      ]),
      ANCHOR,
      { userText: '把周报改到今早' },
    );
    expect(resolved.taskUpdates[0]?.planDate).toBe(ANCHOR);

    const resolved2 = applyAIAssistantTaskPlanDateResolution(
      createUpdatePayload([
        { targetHint: '周报', planDate: '今天' },
      ]),
      ANCHOR,
      { userText: '把周报改到今儿' },
    );
    expect(resolved2.taskUpdates[0]?.planDate).toBe(ANCHOR);
  });
});

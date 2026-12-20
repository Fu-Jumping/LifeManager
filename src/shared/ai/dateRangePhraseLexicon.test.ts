import { describe, expect, it } from 'vitest';
import {
  DATE_RANGE_ANCHOR_PATTERN,
  MAX_DATE_RANGE_DAYS,
  describeDateRange,
  findFirstDateRangePhrase,
  parseDateRangePhrase,
} from './dateRangePhraseLexicon';

// 锚点固定 2026-11-11（周三），与 AIAssistant 页面测试基准日一致。
const ANCHOR = '2026-11-11';

describe('dateRangePhraseLexicon：显式区间短语', () => {
  it('解析「M月D日 到 M月D日」并给出含首尾天数', () => {
    expect(parseDateRangePhrase('11月12日到11月15日', ANCHOR)).toEqual({
      startDate: '2026-11-12',
      endDate: '2026-11-15',
      days: 4,
    });
  });

  it('解析同月省略月份的「11月12日 至 15日」', () => {
    expect(parseDateRangePhrase('11月12日 至 15日', ANCHOR)).toEqual({
      startDate: '2026-11-12',
      endDate: '2026-11-15',
      days: 4,
    });
  });

  it('解析相对词端点「明天到后天」', () => {
    expect(parseDateRangePhrase('明天到后天', ANCHOR)).toEqual({
      startDate: '2026-11-12',
      endDate: '2026-11-13',
      days: 2,
    });
  });

  it('解析「本周六到周日」', () => {
    expect(parseDateRangePhrase('周六到周日', ANCHOR)).toEqual({
      startDate: '2026-11-14',
      endDate: '2026-11-15',
      days: 2,
    });
  });

  it('端点倒置时自动纠正', () => {
    expect(parseDateRangePhrase('11月15日到11月12日', ANCHOR)).toEqual({
      startDate: '2026-11-12',
      endDate: '2026-11-15',
      days: 4,
    });
  });

  it('JSON 风格日期端点也可解析（2026-12-01 至 2026-12-05）', () => {
    expect(parseDateRangePhrase('2026-12-01 至 2026-12-05', ANCHOR)).toEqual({
      startDate: '2026-12-01',
      endDate: '2026-12-05',
      days: 5,
    });
  });
});

describe('dateRangePhraseLexicon：有限持续天数', () => {
  it('解析「连续四天」为锚点起算 4 天', () => {
    expect(parseDateRangePhrase('连续四天', ANCHOR)).toEqual({
      startDate: '2026-11-11',
      endDate: '2026-11-14',
      days: 4,
    });
  });

  it('解析「接下来3天」为锚点起算 3 天', () => {
    expect(parseDateRangePhrase('接下来3天', ANCHOR)).toEqual({
      startDate: '2026-11-11',
      endDate: '2026-11-13',
      days: 3,
    });
  });

  it('解析后置限定的「三天内」', () => {
    expect(parseDateRangePhrase('三天内', ANCHOR)).toEqual({
      startDate: '2026-11-11',
      endDate: '2026-11-13',
      days: 3,
    });
  });

  it('裸「3天后」不视为有限区间（属偏移词）', () => {
    expect(parseDateRangePhrase('3天后', ANCHOR)).toBeNull();
  });

  it('「每天」不视为有限区间（属周期规则）', () => {
    expect(parseDateRangePhrase('每天', ANCHOR)).toBeNull();
  });

  it('单日短语不生成区间', () => {
    expect(parseDateRangePhrase('明天', ANCHOR)).toBeNull();
  });
});

describe('dateRangePhraseLexicon：边界与失败兜底', () => {
  it('跨年时可解析并保留完整年份', () => {
    expect(parseDateRangePhrase('1月2日到1月4日', '2026-12-30')).toEqual({
      startDate: '2027-01-02',
      endDate: '2027-01-04',
      days: 3,
    });
  });

  it('超过跨度上限时返回 null', () => {
    // 同年内的长跨度：1 月 10 日 → 12 月 20 日 ≈ 345 天，超出上限。
    expect(parseDateRangePhrase('1月10日到12月20日', '2026-01-05')).toBeNull();
    expect(MAX_DATE_RANGE_DAYS).toBe(90);
  });

  it('非法锚点或空短语返回 null', () => {
    expect(parseDateRangePhrase('11月12日到11月15日', 'not-a-date')).toBeNull();
    expect(parseDateRangePhrase('   ', ANCHOR)).toBeNull();
  });

  it('描述文案同年省略年份、跨年保留完整日期', () => {
    expect(describeDateRange({ startDate: '2026-11-12', endDate: '2026-11-15', days: 4 }))
      .toBe('11-12 至 11-15 · 共 4 天');
    expect(describeDateRange({ startDate: '2026-12-30', endDate: '2027-01-02', days: 4 }))
      .toBe('2026-12-30 至 2027-01-02 · 共 4 天');
  });
});

describe('dateRangePhraseLexicon：原文定位', () => {
  it('从长句里取出首个可解析区间短语并给出下标', () => {
    const matched = findFirstDateRangePhrase('下周要去杭州出差，11月12日到15日都在外地', ANCHOR);
    expect(matched?.phrase).toBe('11月12日到15日');
    expect(matched?.value).toEqual({
      startDate: '2026-11-12',
      endDate: '2026-11-15',
      days: 4,
    });
    expect(matched?.index).toBe('下周要去杭州出差，'.length);
  });

  it('跳过「每N天」周期说法，继续找后面的真实区间', () => {
    const matched = findFirstDateRangePhrase('月底前每三天复查一次，连续4天出差', ANCHOR);
    expect(matched?.phrase).toBe('连续4天');
    expect(matched?.value.startDate).toBe('2026-11-11');
  });

  it('无区间短语时返回 null', () => {
    expect(findFirstDateRangePhrase('今天把报告写完', ANCHOR)).toBeNull();
  });

  it('锚定模式可独立复用（导出给 capture 兜底消费）', () => {
    DATE_RANGE_ANCHOR_PATTERN.lastIndex = 0;
    expect(DATE_RANGE_ANCHOR_PATTERN.test('11月12日到15日')).toBe(true);
  });
});

describe('dateRangePhraseLexicon 本周端点与周级时长（任务字段修复 TF34/TF35，2026-11-16）', () => {
  it('解析「本周一到本周五」（基线 DAY_TOKEN 无本周X 退化单日）', () => {
    expect(parseDateRangePhrase('本周一到本周五', ANCHOR)).toEqual({
      startDate: '2026-11-09',
      endDate: '2026-11-13',
      days: 5,
    });
  });

  it('解析「这周六到这周日」', () => {
    expect(parseDateRangePhrase('这周六到这周日', ANCHOR)).toEqual({
      startDate: '2026-11-14',
      endDate: '2026-11-15',
      days: 2,
    });
  });

  it('解析周级时长「接下来两周」= 14 天', () => {
    expect(parseDateRangePhrase('接下来两周', ANCHOR)).toEqual({
      startDate: '2026-11-11',
      endDate: '2026-11-24',
      days: 14,
    });
  });

  it('解析后置限定周级「两周内」= 14 天', () => {
    expect(parseDateRangePhrase('两周内', ANCHOR)).toEqual({
      startDate: '2026-11-11',
      endDate: '2026-11-24',
      days: 14,
    });
  });

  it('「接下来一周」= 7 天（周单位放宽 amount≥1）', () => {
    expect(parseDateRangePhrase('接下来一周', ANCHOR)).toEqual({
      startDate: '2026-11-11',
      endDate: '2026-11-17',
      days: 7,
    });
  });

  it('天级时长回归不受单位扩展影响', () => {
    expect(parseDateRangePhrase('接下来3天', ANCHOR)).toEqual({
      startDate: '2026-11-11',
      endDate: '2026-11-13',
      days: 3,
    });
  });

  it('findFirstDateRangePhrase 在整句中命中本周端点区间', () => {
    const matched = findFirstDateRangePhrase('本周一到本周五都在准备期末考试', ANCHOR);
    expect(matched?.phrase).toBe('本周一到本周五');
  });

  it('AI-06：终点继承起点月/周、支持今日明日与礼拜、跨年闰日 2/29', () => {
    expect(parseDateRangePhrase('11月12日到15日', '2026-10-01')).toEqual({
      startDate: '2026-11-12',
      endDate: '2026-11-15',
      days: 4,
    });
    expect(parseDateRangePhrase('下周一到周五', '2026-11-10')).toEqual({
      startDate: '2026-11-16',
      endDate: '2026-11-20',
      days: 5,
    });
    expect(parseDateRangePhrase('今日到明日', ANCHOR)).toEqual({
      startDate: '2026-11-11',
      endDate: '2026-11-12',
      days: 2,
    });
    expect(parseDateRangePhrase('礼拜一到礼拜三', ANCHOR)).toEqual({
      startDate: '2026-11-16',
      endDate: '2026-11-18',
      days: 3,
    });
    expect(parseDateRangePhrase('2月29日到3月2日', '2027-12-01')).toEqual({
      startDate: '2028-02-29',
      endDate: '2028-03-02',
      days: 3,
    });
  });
});

import { describe, expect, it } from 'vitest';
import { describeRecurring, parseRecurringPhrase } from './recurringPhraseLexicon';

describe('recurringPhraseLexicon', () => {
  it('工作日展开为周一至周五（探索测试 E19 根因：不得丢成 daily）', () => {
    expect(parseRecurringPhrase('工作日')).toEqual({
      frequency: 'weekly',
      interval: 1,
      byDay: [1, 2, 3, 4, 5],
    });
    expect(parseRecurringPhrase('工作日每天早上')).toEqual({
      frequency: 'weekly',
      interval: 1,
      byDay: [1, 2, 3, 4, 5],
    });
  });

  it('隔天/每隔一天解析为 daily interval 2（探索测试 E17/E21 根因：不得丢成单日）', () => {
    expect(parseRecurringPhrase('隔天')).toEqual({ frequency: 'daily', interval: 2 });
    expect(parseRecurringPhrase('每隔一天')).toEqual({ frequency: 'daily', interval: 2 });
    expect(parseRecurringPhrase('每隔一天给工位的多肉浇一次水')).toEqual({
      frequency: 'daily',
      interval: 2,
    });
  });

  it('每N天取间隔数（中文数字与阿拉伯数字）', () => {
    expect(parseRecurringPhrase('每3天')).toEqual({ frequency: 'daily', interval: 3 });
    expect(parseRecurringPhrase('每隔三天')).toEqual({ frequency: 'daily', interval: 3 });
    expect(parseRecurringPhrase('每两天')).toEqual({ frequency: 'daily', interval: 2 });
  });

  it('每两周解析为 weekly interval 2（探索测试 E18 根因：不得丢成每周）', () => {
    expect(parseRecurringPhrase('每两周')).toEqual({ frequency: 'weekly', interval: 2 });
    expect(parseRecurringPhrase('每两星期交一次阶段汇报')).toEqual({ frequency: 'weekly', interval: 2 });
  });

  it('每周X落到对应星期（dayjs 惯例 0=周日）', () => {
    expect(parseRecurringPhrase('每周三')).toEqual({ frequency: 'weekly', interval: 1, byDay: [3] });
    expect(parseRecurringPhrase('每周日')).toEqual({ frequency: 'weekly', interval: 1, byDay: [0] });
    expect(parseRecurringPhrase('每周天')).toEqual({ frequency: 'weekly', interval: 1, byDay: [0] });
  });

  it('每周区间展开（每周一至周五）', () => {
    expect(parseRecurringPhrase('每周一至周五')).toEqual({
      frequency: 'weekly',
      interval: 1,
      byDay: [1, 2, 3, 4, 5],
    });
    expect(parseRecurringPhrase('每周一到周五')).toEqual({
      frequency: 'weekly',
      interval: 1,
      byDay: [1, 2, 3, 4, 5],
    });
  });

  it('每周/每月/每天基础形态', () => {
    expect(parseRecurringPhrase('每周')).toEqual({ frequency: 'weekly', interval: 1 });
    expect(parseRecurringPhrase('每个月')).toEqual({ frequency: 'monthly', interval: 1 });
    expect(parseRecurringPhrase('每天')).toEqual({ frequency: 'daily', interval: 1 });
    expect(parseRecurringPhrase('每日')).toEqual({ frequency: 'daily', interval: 1 });
  });

  it('词表外短语返回 null', () => {
    expect(parseRecurringPhrase('明天下午三点')).toBeNull();
    expect(parseRecurringPhrase('偶尔')).toBeNull();
  });

  it('工作日优先于每天（工作日每天不落 daily）', () => {
    const rule = parseRecurringPhrase('工作日每天早上');
    expect(rule?.frequency).toBe('weekly');
    expect(rule?.byDay).toEqual([1, 2, 3, 4, 5]);
  });

  it('describeRecurring 输出可读文案', () => {
    expect(describeRecurring({ frequency: 'daily', interval: 1 })).toBe('每天');
    expect(describeRecurring({ frequency: 'daily', interval: 2 })).toBe('每 2 天');
    expect(describeRecurring({ frequency: 'weekly', interval: 1, byDay: [3] })).toBe('每周三');
    expect(describeRecurring({ frequency: 'weekly', interval: 1, byDay: [1, 2, 3, 4, 5] }))
      .toBe('工作日（周一至周五）');
    expect(describeRecurring({ frequency: 'weekly', interval: 2 })).toBe('每 2 周');
    expect(describeRecurring({ frequency: 'monthly', interval: 1 })).toBe('每月');
  });
});

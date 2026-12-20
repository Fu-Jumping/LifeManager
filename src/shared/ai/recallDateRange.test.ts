// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { resolveMonthDateRange, resolveRecallDateRange } from './recallDateRange';

// 2026-10-12 是周一，作为锚点日。
const ANCHOR = '2026-10-12';

describe('resolveRecallDateRange', () => {
  it('maps the week-before-last weekday to its full natural week', () => {
    expect(resolveRecallDateRange('上上周三我干了啥', ANCHOR)).toEqual({
      label: '上上周',
      start: '2026-09-28',
      end: '2026-10-04',
    });
  });

  it('maps bare last week to Monday through Sunday', () => {
    expect(resolveRecallDateRange('上周', ANCHOR)).toEqual({
      label: '上周',
      start: '2026-10-05',
      end: '2026-10-11',
    });
  });

  it('maps this-week phrasings to the active week', () => {
    expect(resolveRecallDateRange('本周进展如何', ANCHOR)).toEqual({
      label: '本周',
      start: '2026-10-12',
      end: '2026-10-18',
    });
    expect(resolveRecallDateRange('这周吃了什么', ANCHOR)).toEqual({
      label: '本周',
      start: '2026-10-12',
      end: '2026-10-18',
    });
  });

  it('keeps 上上周 matched before 上周 because the literal contains it', () => {
    expect(resolveRecallDateRange('上上周', ANCHOR)).toEqual({
      label: '上上周',
      start: '2026-09-28',
      end: '2026-10-04',
    });
  });

  it('keeps a weekday-qualified range inside its own full week', () => {
    expect(resolveRecallDateRange('上周三', ANCHOR)).toEqual({
      label: '上周',
      start: '2026-10-05',
      end: '2026-10-11',
    });
  });

  it('returns null when no week anchor word appears', () => {
    expect(resolveRecallDateRange('最近睡眠怎么样', ANCHOR)).toBeNull();
    expect(resolveRecallDateRange('', ANCHOR)).toBeNull();
  });

  it('returns null for invalid anchor dates', () => {
    expect(resolveRecallDateRange('上周', '2026-10-12T00:00:00Z')).toBeNull();
    expect(resolveRecallDateRange('上周', 'not-a-date')).toBeNull();
    expect(resolveRecallDateRange('上周', '')).toBeNull();
  });

  it('keeps a Sunday anchor inside its own Monday-started week', () => {
    // 2026-10-18 是周日：本周 = 2026-10-12 ~ 2026-10-18（周日归入前一周起算的周）。
    expect(resolveRecallDateRange('这周吃了什么', '2026-10-18')).toEqual({
      label: '本周',
      start: '2026-10-12',
      end: '2026-10-18',
    });
  });

  it('accepts 天 as the weekday word for a qualified range', () => {
    expect(resolveRecallDateRange('上周天我干了啥', ANCHOR)).toEqual({
      label: '上周',
      start: '2026-10-05',
      end: '2026-10-11',
    });
  });

  it('returns null for future-week anchors（下周不是回忆区间）', () => {
    expect(resolveRecallDateRange('下周有什么课', ANCHOR)).toBeNull();
  });
});

describe('2026-11-10 花费月口径：resolveMonthDateRange', () => {
  const ANCHOR = '2026-05-24';

  it('本月按自然月聚合', () => {
    expect(resolveMonthDateRange('这个月花了多少', ANCHOR)).toEqual({
      label: '本月',
      start: '2026-05-01',
      end: '2026-05-31',
    });
    expect(resolveMonthDateRange('本月开销多大', ANCHOR)).toEqual({
      label: '本月',
      start: '2026-05-01',
      end: '2026-05-31',
    });
  });

  it('上月跨年与非月末锚点都取上月自然月', () => {
    expect(resolveMonthDateRange('上个月花了多少', ANCHOR)).toEqual({
      label: '上月',
      start: '2026-04-01',
      end: '2026-04-30',
    });
    expect(resolveMonthDateRange('上月伙食费多少', '2026-01-15')).toEqual({
      label: '上月',
      start: '2025-12-01',
      end: '2025-12-31',
    });
  });

  it('无月词返回 null；周锚点仍由周分支优先', () => {
    expect(resolveMonthDateRange('这周花了多少', ANCHOR)).toBeNull();
    expect(resolveRecallDateRange('上周花了多少', ANCHOR)?.label).toBe('上周');
  });
});

// ── 2026-11-17 历史材料读取轮：回看链路组合区间解析 ──
import {
  resolveRecallChainDateRange,
  resolveRecallOrMonthDateRange,
  resolveRecallSingleDayDateRange,
} from './recallDateRange';

describe('2026-11-17 回看链路：resolveRecallOrMonthDateRange（周→月）', () => {
  it('月词解析成自然月（上月/本月）', () => {
    expect(resolveRecallOrMonthDateRange('上个月我干了什么', ANCHOR)).toEqual({
      label: '上月',
      start: '2026-09-01',
      end: '2026-09-30',
    });
    expect(resolveRecallOrMonthDateRange('这个月我做了什么', ANCHOR)).toEqual({
      label: '本月',
      start: '2026-10-01',
      end: '2026-10-31',
    });
  });

  it('周词在场时周分支优先（周月同现不落到月）', () => {
    expect(resolveRecallOrMonthDateRange('上周和上个月哪个更忙', ANCHOR)?.label).toBe('上周');
  });

  it('无周月词返回 null', () => {
    expect(resolveRecallOrMonthDateRange('最近睡眠怎么样', ANCHOR)).toBeNull();
  });
});

describe('2026-11-17 回看链路：resolveRecallSingleDayDateRange（过去侧单日）', () => {
  it('相对偏移词（昨天/前天/大前天/今天）', () => {
    expect(resolveRecallSingleDayDateRange('昨天我干了啥', ANCHOR)).toEqual({
      label: '当日', start: '2026-10-11', end: '2026-10-11',
    });
    expect(resolveRecallSingleDayDateRange('前天发生了什么', ANCHOR)).toEqual({
      label: '当日', start: '2026-10-10', end: '2026-10-10',
    });
    expect(resolveRecallSingleDayDateRange('大前天的记录', ANCHOR)).toEqual({
      label: '当日', start: '2026-10-09', end: '2026-10-09',
    });
    expect(resolveRecallSingleDayDateRange('今天回顾一下', ANCHOR)).toEqual({
      label: '当日', start: '2026-10-12', end: '2026-10-12',
    });
  });

  it('N天前（阿拉伯与中文数字）', () => {
    expect(resolveRecallSingleDayDateRange('三天前我做了什么', ANCHOR)).toEqual({
      label: '当日', start: '2026-10-09', end: '2026-10-09',
    });
    expect(resolveRecallSingleDayDateRange('5天前吃了什么', ANCHOR)).toEqual({
      label: '当日', start: '2026-10-07', end: '2026-10-07',
    });
    expect(resolveRecallSingleDayDateRange('十五天前', ANCHOR)).toEqual({
      label: '当日', start: '2026-09-27', end: '2026-09-27',
    });
  });

  it('显式日期就近过去取年份（M月D日/M-D/裸D号）', () => {
    expect(resolveRecallSingleDayDateRange('9月12日发生了什么', ANCHOR)).toEqual({
      label: '当日', start: '2026-09-12', end: '2026-09-12',
    });
    expect(resolveRecallSingleDayDateRange('10月20日的记录', ANCHOR)).toEqual({
      label: '当日', start: '2025-10-20', end: '2025-10-20',
    });
    expect(resolveRecallSingleDayDateRange('15号要去哪了', ANCHOR)).toEqual({
      label: '当日', start: '2026-09-15', end: '2026-09-15',
    });
    expect(resolveRecallSingleDayDateRange('8号干了什么', ANCHOR)).toEqual({
      label: '当日', start: '2026-10-08', end: '2026-10-08',
    });
  });

  it('裸周X取向前最近含当天；带下/这/本前缀不收', () => {
    expect(resolveRecallSingleDayDateRange('周五那天我干了啥', ANCHOR)).toEqual({
      label: '当日', start: '2026-10-09', end: '2026-10-09',
    });
    expect(resolveRecallSingleDayDateRange('这周五要交什么', ANCHOR)).toBeNull();
    expect(resolveRecallSingleDayDateRange('下周五的课', ANCHOR)).toBeNull();
  });

  it('无效锚点与超界日期返回 null', () => {
    expect(resolveRecallSingleDayDateRange('昨天', 'not-a-date')).toBeNull();
    expect(resolveRecallSingleDayDateRange('13月40日的记录', ANCHOR)).toBeNull();
    expect(resolveRecallSingleDayDateRange('回看2月30日', ANCHOR)).toBeNull();
    expect(resolveRecallSingleDayDateRange('回看2024-03-10', ANCHOR)).toEqual({
      label: '当日',
      start: '2024-03-10',
      end: '2024-03-10',
    });
    expect(resolveRecallSingleDayDateRange('31号写了什么', '2026-03-10')).toEqual({
      label: '当日',
      start: '2026-01-31',
      end: '2026-01-31',
    });
  });
});

describe('2026-11-17 回看链路：resolveRecallChainDateRange（周→月→单日）', () => {
  it('三层优先级：周 > 月 > 单日', () => {
    expect(resolveRecallChainDateRange('上周三我干了啥', ANCHOR)?.label).toBe('上周');
    expect(resolveRecallChainDateRange('上个月我干了什么', ANCHOR)?.label).toBe('上月');
    expect(resolveRecallChainDateRange('9月12日发生了什么', ANCHOR)?.label).toBe('当日');
    expect(resolveRecallChainDateRange('9月12日发生了什么', ANCHOR)?.start).toBe('2026-09-12');
  });

  it('无任何锚点词返回 null', () => {
    expect(resolveRecallChainDateRange('帮我记个任务', ANCHOR)).toBeNull();
    expect(resolveRecallChainDateRange('', ANCHOR)).toBeNull();
  });
});

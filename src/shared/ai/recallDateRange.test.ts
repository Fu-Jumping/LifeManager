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

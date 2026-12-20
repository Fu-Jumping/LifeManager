import { describe, expect, it } from 'vitest';
import {
  collectDatePhraseMatches,
  parseChineseNumber,
  resolveFirstDatePhrase,
  resolveRelativeOffsetDate,
  TIME_OF_DAY_ANCHOR_PATTERN,
} from './datePhraseLexicon';

// 锚点固定 2026-10-12（周一），与 taskDateResolution.test.ts 主锚点一致，
// 便于迁移等价性对照。
const ANCHOR = '2026-10-12';

describe('datePhraseLexicon 迁移等价（原 taskDateResolution 词法）', () => {
  it('resolveFirstDatePhrase 保留词类优先级（R14/裸周X/R26）', () => {
    // 下周X 优先于裸周X 兜底：下周五 = 10-23。
    expect(resolveFirstDatePhrase('下周五之前要把简历改完', ANCHOR)).toBe('2026-10-23');
    // 裸周X = 自锚点日起最近该星期几（含当天）。
    expect(resolveFirstDatePhrase('周五交作业', ANCHOR)).toBe('2026-10-16');
  });

  it('M月D号 与节令词（R42）', () => {
    expect(resolveFirstDatePhrase('12月31号提交材料', ANCHOR)).toBe('2026-12-31');
    expect(resolveFirstDatePhrase('元旦聚餐', ANCHOR)).toBe('2027-01-01');
    expect(resolveFirstDatePhrase('跨年那天', ANCHOR)).toBe('2026-12-31');
  });

  it('相对偏移词与 N天后（中文数字）', () => {
    expect(resolveFirstDatePhrase('明天交作业', ANCHOR)).toBe('2026-10-13');
    expect(resolveFirstDatePhrase('前天开始不舒服', ANCHOR)).toBe('2026-10-10');
    expect(resolveFirstDatePhrase('3天后复诊', ANCHOR)).toBe('2026-10-15');
    expect(resolveFirstDatePhrase('十天后答辩', ANCHOR)).toBe('2026-10-22');
  });

  it('周末词族（R26 语义）', () => {
    // 周一锚点：最近周六 = 本周六。
    expect(resolveFirstDatePhrase('周末打扫卫生', ANCHOR)).toBe('2026-10-17');
    expect(resolveFirstDatePhrase('这周末大扫除', ANCHOR)).toBe('2026-10-17');
    expect(resolveFirstDatePhrase('下周末出游', ANCHOR)).toBe('2026-10-24');
  });

  it('收集器重叠跳过：上上周三 不被 上周X/裸周X 吞掉', () => {
    const matches = collectDatePhraseMatches('上上周三的会议', ANCHOR);
    expect(matches).toHaveLength(1);
    expect(matches[0]).toMatchObject({ index: 0, date: '2026-09-30' });
  });

  it('锚点非法时收集为空', () => {
    expect(collectDatePhraseMatches('明天交作业', 'not-a-date')).toEqual([]);
    expect(resolveFirstDatePhrase('明天交作业', '2026-13-40')).toBeNull();
  });
});

describe('datePhraseLexicon 包1 新增词类（G1 补词）', () => {
  it('上周X / 上上周X：过去自然周锚定（补记场景）', () => {
    expect(resolveFirstDatePhrase('补记上周三的午餐', ANCHOR)).toBe('2026-10-07');
    expect(resolveFirstDatePhrase('上上周五的周报补一下', ANCHOR)).toBe('2026-10-02');
    expect(resolveFirstDatePhrase('上周周天的自习', ANCHOR)).toBe('2026-10-11');
  });

  it('这周X / 本周X：本周自然周锚定（与查询侧同语义）', () => {
    expect(resolveFirstDatePhrase('这周三组会', ANCHOR)).toBe('2026-10-14');
    expect(resolveFirstDatePhrase('本周六取快递', ANCHOR)).toBe('2026-10-17');
  });

  it('上周末 / 上上周末：过去自然周周六，先于周末兜底命中', () => {
    expect(resolveFirstDatePhrase('上周末爬山', ANCHOR)).toBe('2026-10-10');
    expect(resolveFirstDatePhrase('上上周末的聚会', ANCHOR)).toBe('2026-10-03');
  });

  it('新增词类不破坏既有词类优先级（下周X 仍先于新增过去词）', () => {
    // 周一锚点：下周五 = 2026-10-23（下周词类先于新增过去周词类，互不重叠）。
    expect(resolveFirstDatePhrase('下周五交表', ANCHOR)).toBe('2026-10-23');
  });
});

describe('resolveRelativeOffsetDate（查询侧 offset 词直查）', () => {
  it('全词表命中', () => {
    expect(resolveRelativeOffsetDate('前天吃了什么', ANCHOR)).toBe('2026-10-10');
    expect(resolveRelativeOffsetDate('昨天睡了多久', ANCHOR)).toBe('2026-10-11');
    expect(resolveRelativeOffsetDate('昨晚睡得如何', ANCHOR)).toBe('2026-10-11');
    expect(resolveRelativeOffsetDate('昨夜有没有翻身', ANCHOR)).toBe('2026-10-11');
    expect(resolveRelativeOffsetDate('今天有什么任务', ANCHOR)).toBe(ANCHOR);
    expect(resolveRelativeOffsetDate('明天要干嘛', ANCHOR)).toBe('2026-10-13');
    expect(resolveRelativeOffsetDate('明日日程', ANCHOR)).toBe('2026-10-13');
    expect(resolveRelativeOffsetDate('后天有什么课', ANCHOR)).toBe('2026-10-14');
    expect(resolveRelativeOffsetDate('大后天答辩', ANCHOR)).toBe('2026-10-15');
    expect(resolveRelativeOffsetDate('3天后有什么任务', ANCHOR)).toBe('2026-10-15');
    expect(resolveRelativeOffsetDate('十天以后不算', ANCHOR)).toBeNull();
  });

  it('大后天 先于 后天 匹配（字面量包含）', () => {
    expect(resolveRelativeOffsetDate('大后天', ANCHOR)).toBe('2026-10-15');
  });

  it('无 offset 词时返回 null（不越权解析其它词类）', () => {
    expect(resolveRelativeOffsetDate('下周五交表', ANCHOR)).toBeNull();
    expect(resolveRelativeOffsetDate('10月20日交表', ANCHOR)).toBeNull();
    expect(resolveRelativeOffsetDate('随便说点什么', ANCHOR)).toBeNull();
  });
});

describe('parseChineseNumber（词法所有权在 lexicon，保持既有导出）', () => {
  it('数字与中文数字', () => {
    expect(parseChineseNumber('12')).toBe(12);
    expect(parseChineseNumber('十')).toBe(10);
    expect(parseChineseNumber('二十三')).toBe(23);
    expect(parseChineseNumber('两')).toBe(2);
    expect(parseChineseNumber('abc')).toBeNull();
  });
});

// JT11：同日时段锚点词（单一拥有者登记）。仅供 capture 候选锚定消费；
// 查询侧与改期侧刻意不消费（课表时段筛选与改期语义各有自己的解析）。
describe('TIME_OF_DAY_ANCHOR_PATTERN（同日时段锚点词面锁定）', () => {
  it('六个同日时段词各自命中（「今晚」已升格为日期词移出本表）', () => {
    for (const word of ['早上', '上午', '中午', '下午', '傍晚', '晚上']) {
      expect(TIME_OF_DAY_ANCHOR_PATTERN.test(`记得${word}交材料`)).toBe(true);
    }
    expect(TIME_OF_DAY_ANCHOR_PATTERN.test('今晚交周报')).toBe(false);
  });
});

// 2.1.34 观察处理②：今晚/明晚 升格为日期词（capture 收集器 + 查询偏移双表登记）。
describe('今晚/明晚 日期词（2.1.34 观察处理②）', () => {
  it('capture 收集器：今晚→当天、明晚→明天（2026-10-12 周一锚点）', () => {
    expect(resolveFirstDatePhrase('今晚要交周报', ANCHOR)).toBe('2026-10-12');
    expect(resolveFirstDatePhrase('明晚要交周报', ANCHOR)).toBe('2026-10-13');
    // 收集器按词类优先序而非文本序返回，排序后比较。
    expect(collectDatePhraseMatches('今晚买蛋糕，明晚送人', ANCHOR).map((m) => m.date).sort()).toEqual(['2026-10-12', '2026-10-13']);
  });

  it('查询偏移直查：今晚/明晚', () => {
    expect(resolveRelativeOffsetDate('今晚吃了啥', ANCHOR)).toBe('2026-10-12');
    expect(resolveRelativeOffsetDate('明晚有课吗', ANCHOR)).toBe('2026-10-13');
  });
});

// 2026-11-17 口语化探索轮（CV23/CV29）：明早/今早 升格日期词，今儿/明儿 儿化别名。
describe('明早/今早/今儿/明儿 日期词（2026-11-17 口语化探索轮）', () => {
  it('capture 收集器：明早→明天、今早→当天、明儿→明天、今儿→当天（长词先于短词）', () => {
    expect(resolveFirstDatePhrase('明早跑步', ANCHOR)).toBe('2026-10-13');
    expect(resolveFirstDatePhrase('今早八点开会', ANCHOR)).toBe('2026-10-12');
    expect(resolveFirstDatePhrase('明儿要交报告', ANCHOR)).toBe('2026-10-13');
    expect(resolveFirstDatePhrase('今儿中午吃了麻辣香锅', ANCHOR)).toBe('2026-10-12');
    // 「今儿个/明儿个」先于「今儿/明儿」命中（字面量包含）。
    expect(resolveFirstDatePhrase('明儿个还得早起', ANCHOR)).toBe('2026-10-13');
    expect(resolveFirstDatePhrase('今儿个先到这儿', ANCHOR)).toBe('2026-10-12');
    // 收集器多词并存不互吞。
    expect(collectDatePhraseMatches('今儿买蛋糕，明儿送人', ANCHOR).map((m) => m.date).sort()).toEqual(['2026-10-12', '2026-10-13']);
  });

  it('查询偏移直查：明早/今早/今儿/明儿', () => {
    expect(resolveRelativeOffsetDate('明早有课吗', ANCHOR)).toBe('2026-10-13');
    expect(resolveRelativeOffsetDate('今早睡过头了', ANCHOR)).toBe('2026-10-12');
    expect(resolveRelativeOffsetDate('今儿吃了啥', ANCHOR)).toBe('2026-10-12');
    expect(resolveRelativeOffsetDate('明儿有啥安排', ANCHOR)).toBe('2026-10-13');
  });
});

describe('AI-07/AI-20 补齐与修复回归', () => {
  it('优先匹配四位年、支持星期/礼拜前缀、排除量词后的数字范围、周日不跳下周末', () => {
    expect(resolveFirstDatePhrase('2027年8月10日返校', ANCHOR)).toBe('2027-08-10');
    expect(resolveFirstDatePhrase('下星期三交材料', ANCHOR)).toBe('2026-10-21');
    expect(resolveFirstDatePhrase('下礼拜五开会', ANCHOR)).toBe('2026-10-23');
    expect(resolveFirstDatePhrase('明天完成1-2章作业', ANCHOR)).toBe('2026-10-13');
    expect(resolveFirstDatePhrase('本周末大扫除', '2026-10-18')).toBe('2026-10-18');
    expect(resolveFirstDatePhrase('2月29日提醒', '2027-12-01')).toBe('2028-02-29');
    expect(resolveFirstDatePhrase('29号缴费', '2026-01-31')).toBe('2026-03-29');
    expect(resolveFirstDatePhrase('昨夜记录', ANCHOR)).toBe('2026-10-11');
    expect(resolveFirstDatePhrase('今日待办', ANCHOR)).toBe(ANCHOR);
    expect(resolveFirstDatePhrase('明日复盘', ANCHOR)).toBe('2026-10-13');
  });
});

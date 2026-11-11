import { describe, expect, it } from 'vitest';
import { GENERIC_TARGET_KEYWORDS, isGenericOnlyHint, isGenericTargetKeyword } from './genericTargetKeywords';

// 名单单一拥有者（2.1.34 迁入自 taskUpdateTargetSuggestions）：迁移等价锁定 +
// 判定语义锁定。两侧评分组件与提案构建器三方消费，加词/删词先改 genericTargetKeywords。
describe('genericTargetKeywords（通用词眼停用名单单一拥有者）', () => {
  it('名单逐词锁定', () => {
    expect(GENERIC_TARGET_KEYWORDS).toEqual([
      '报告',
      '作业',
      '论文',
      '练习',
      '复习',
      '考试',
      '汇报',
      '总结',
      '打卡',
    ]);
  });

  it('判定函数语义：整段、碎片、大小写与空白', () => {
    expect(isGenericTargetKeyword('报告')).toBe(true);
    expect(isGenericTargetKeyword(' 报告 ')).toBe(true);
    expect(isGenericTargetKeyword('实验')).toBe(false);
    expect(isGenericOnlyHint('报告')).toBe(true);
    expect(isGenericOnlyHint('报告、作业')).toBe(true);
    expect(isGenericOnlyHint('开题报告')).toBe(false);
    expect(isGenericOnlyHint('交报告')).toBe(false);
    expect(isGenericOnlyHint('')).toBe(false);
  });
});

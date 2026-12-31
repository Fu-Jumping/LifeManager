// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  detectUnverifiedWriteClaim,
  hasExplicitWriteRequest,
} from './responseGuards';
import { DEFAULT_AGENT_SYSTEM_PROMPT } from './runPreflight';
import { loadSkillCatalog } from '../skills/skillLoader';

describe('AI-02: summary export hallucination guards & prompt boundaries', () => {
  it('recognizes explicit summary image export requests in hasExplicitWriteRequest', () => {
    const positiveCases = [
      '帮我导出今天的总结图',
      '请帮我生成本周总结长图',
      '把上个月的总结保存图片',
      '帮我生成今天的海报',
      '截图导出今天的每日总结',
      '导出今天的总结',
      '帮我输出本周总结图片',
      '把最近两周生成区间总结图',
    ];
    for (const input of positiveCases) {
      expect(hasExplicitWriteRequest(input), `expected explicit export request: ${input}`).toBe(true);
    }
  });

  it('does not misclassify capability questions, how-to questions, negated requests, or plain text summary requests', () => {
    const negativeCases = [
      '你能帮我导出总结图吗？',
      '你可以导出周总结长图吗？',
      '支不支持生成海报？',
      '今天能导出这周的周总结图吗？',
      '怎么导出总结图？',
      '先别导出总结图',
      '不要生成海报',
      '不用保存图片',
      '帮我文字复盘一下本周的进展',
    ];
    for (const input of negativeCases) {
      expect(hasExplicitWriteRequest(input), `expected non-write request: ${input}`).toBe(false);
    }
  });

  it('flags unverified summary image export claims in detectUnverifiedWriteClaim while sparing honest/negated replies', () => {
    const fakeClaims = [
      '已为你导出今天总结图，保存到默认目录了。',
      '已经帮你生成了本周总结长图。',
      '今天的总结图已保存到默认导出目录。',
      '已导出到你的默认文件夹里啦。',
      '导出好了，你可以直接查看。',
      '长图已生成，请查收。',
      '海报已生成，已放在你的导出目录。',
      '已将今天总结导出为PNG图片。',
    ];
    for (const reply of fakeClaims) {
      expect(detectUnverifiedWriteClaim(reply), `expected fake export claim detected: ${reply}`).toBe(true);
    }

    const honestReplies = [
      '目前还没为你导出今天总结图，我先帮你确认导出窗口。',
      '暂时无法导出本周总结图，因为周中暂未开放本周导出窗口。',
      '要不要我帮你导出今天的总结图？',
      '需要我帮你生成本周总结长图吗？',
      '等你确认后，我可以为你导出区间总结图。',
    ];
    for (const reply of honestReplies) {
      expect(detectUnverifiedWriteClaim(reply), `expected honest reply spared: ${reply}`).toBe(false);
    }
  });

  it('documents summary export tools and window rules in system prompt and reflection-and-insights skill within budget', () => {
    expect(DEFAULT_AGENT_SYSTEM_PROMPT.length).toBeLessThanOrEqual(2000);
    expect(DEFAULT_AGENT_SYSTEM_PROMPT).toContain('summary.export_image');
    expect(DEFAULT_AGENT_SYSTEM_PROMPT).toContain('summary.get_export_payload');
    expect(DEFAULT_AGENT_SYSTEM_PROMPT).toContain('range');

    const catalog = loadSkillCatalog();
    const reflectionSkill = catalog.byName.get('reflection-and-insights');
    expect(reflectionSkill).toBeDefined();
    expect(reflectionSkill!.body.length).toBeLessThanOrEqual(900);
    expect(reflectionSkill!.body).toContain('summary.get_export_payload');
    expect(reflectionSkill!.body).toContain('summary.export_image');
    expect(reflectionSkill!.body).toContain('range');
  });
});

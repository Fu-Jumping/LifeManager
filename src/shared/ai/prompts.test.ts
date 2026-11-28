
import { describe, expect, it } from 'vitest';
import { buildAIAssistantCoachUserPrompt } from './prompts';
import type { AIAssistantContextPack } from '../../types/ai';

// 2026-11-17 历史材料读取轮（FM3）：建议通道区间口径钉死。
describe('coach user prompt FM3：历史区间口径提醒', () => {
  const buildContext = (currentDate: string) => ({
    currentDate,
    timezone: 'Asia/Shanghai',
  });
  const emptyPack: Pick<AIAssistantContextPack, 'source' | 'activeDate' | 'summary' | 'activeMemories' | 'evidence'> = {
    source: 'ai-assistant' as const,
    activeDate: '2026-10-12',
    summary: '',
    activeMemories: [],
    evidence: [],
  };

  it('问句含历史区间词时注入口径提醒（基线 RM08/18/20 口径错位）', () => {
    const prompt = buildAIAssistantCoachUserPrompt('上个月睡得怎么样', buildContext('2026-10-12'), emptyPack);
    expect(prompt).toContain('区间口径提醒');
    expect(prompt).toContain('不得把趋势窗口的数字冒充');

    const weekPrompt = buildAIAssistantCoachUserPrompt('上周喝水够不够', buildContext('2026-10-12'), emptyPack);
    expect(weekPrompt).toContain('区间口径提醒');
  });

  it('非区间问句不注入提醒', () => {
    const prompt = buildAIAssistantCoachUserPrompt('给我一些学习建议', buildContext('2026-10-12'), emptyPack);
    expect(prompt).not.toContain('区间口径提醒');
  });
});

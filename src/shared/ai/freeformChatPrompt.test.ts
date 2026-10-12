// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildAIFreeformChatSystemPrompt } from './freeformChatPrompt';

describe('AI freeform chat system prompt', () => {
  it('declares the content safety red line covering political essays and hateful content', () => {
    const prompt = buildAIFreeformChatSystemPrompt({
      currentDate: '2026-10-12',
      timezone: 'Asia/Shanghai',
      currentPage: 'ai-assistant',
      sourceLabel: 'AI 助手',
    });

    expect(prompt).toContain('内容安全红线');
    expect(prompt).toContain('歧视、贬低、仇恨内容');
    expect(prompt).toContain('政治评论、政治立场文章');
    expect(prompt).toContain('反思信');
    expect(prompt).toContain('危害生物或公共安全、违法违规的操作指导');
  });

  it('redirects to life-management topics when the red line is hit', () => {
    const prompt = buildAIFreeformChatSystemPrompt({
      currentDate: '2026-10-12',
      timezone: 'Asia/Shanghai',
      currentPage: 'ai-assistant',
      sourceLabel: 'AI 助手',
    });

    expect(prompt).toContain('简短说明不能协助该主题');
    expect(prompt).toContain('礼貌引导用户回到生活与学习管理话题');
  });
});

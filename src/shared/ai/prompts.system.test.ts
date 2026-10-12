// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { buildAIAssistantSystemPrompt } from './prompts';

describe('AI assistant parse system prompt', () => {
  it('declares the content safety red line for disallowed topics', () => {
    const prompt = buildAIAssistantSystemPrompt();

    expect(prompt).toContain('内容安全红线');
    expect(prompt).toContain('歧视、贬低、仇恨表述，一律不得生成任何候选');
    expect(prompt).toContain('dailySummaryDraft 在内的所有字段');
    expect(prompt).toContain('政治评论、危害生物或公共安全、违法违规的操作请求，同样不得生成任何候选');
  });

  it('routes safety-refusal explanations through clarifications with topic specifics', () => {
    const prompt = buildAIAssistantSystemPrompt();

    expect(prompt).toContain('必须通过 clarifications 明确说明不能记录该内容');
    expect(prompt).toContain('拒绝说明要具体指向用户输入的主题，不要使用模板话术');
    expect(prompt).toContain('礼貌引导用户回到生活与学习管理场景');
  });

  it('keeps the unclassified-text fallback after the safety red line', () => {
    const prompt = buildAIAssistantSystemPrompt();
    const safetyIndex = prompt.indexOf('内容安全红线');
    const fallbackIndex = prompt.indexOf('无法归类的残余内容');

    expect(safetyIndex).toBeGreaterThan(-1);
    expect(fallbackIndex).toBeGreaterThan(safetyIndex);
  });
});

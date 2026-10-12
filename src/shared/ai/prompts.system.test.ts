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

describe('AI assistant parse capture quality entries', () => {
  it('locks structured-candidates-first over daily summary drafts', () => {
    const prompt = buildAIAssistantSystemPrompt();

    expect(prompt).toContain('优先进入对应候选字段');
    expect(prompt).toContain('禁止把可结构化数据重复写进 dailySummaryDraft.appendText');
  });

  it('requires water candidates whenever an amount is present', () => {
    const prompt = buildAIAssistantSystemPrompt();

    expect(prompt).toContain('就必须生成 waterCandidate');
    expect(prompt).toContain('不要因为缺时间就只出澄清不建候选');
  });

  it('keeps duration-only sleep phrasing in note with empty times and a clarification', () => {
    const prompt = buildAIAssistantSystemPrompt();

    expect(prompt).toContain('把时长写进 note，bedtime 和 wakeTime 留空');
    expect(prompt).toContain('禁止把睡眠内容写进 dailySummaryDraft');
  });

  it('maps meal types and forbids records for skipped meals', () => {
    const prompt = buildAIAssistantSystemPrompt();

    expect(prompt).toContain('映射为 breakfast/lunch/dinner/snack');
    expect(prompt).toContain('「没吃/没吃饭」不是进食记录，不要为它创建饮食候选');
  });

  it('normalizes colloquial chinese times into 24h fields and defaults wellness dates to today', () => {
    const prompt = buildAIAssistantSystemPrompt();

    expect(prompt).toContain('一律使用 HH:mm 24 小时制');
    expect(prompt).toContain('中文口语时间（如「11点20」「早上6点50」）必须转换后填写对应字段');
    expect(prompt).toContain('健康记录候选（饮食、睡眠、饮水、习惯打卡）的日期默认为当前日期');
    expect(prompt).toContain('任务候选的日期按时间锚点规则解析');
  });

  it('merges same-meal foods into one candidate and requires numeric water amounts', () => {
    const prompt = buildAIAssistantSystemPrompt();

    expect(prompt).toContain('同一餐的多种食物合并成一条候选');
    expect(prompt).toContain('intakes[].amount 必须是纯数字数值');
  });
});

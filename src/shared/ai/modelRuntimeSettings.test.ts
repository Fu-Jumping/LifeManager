import { describe, expect, it } from 'vitest';
import {
  isAIReplyLength,
  isExplicitAIReasoningEffort,
  normalizeAIReasoningEffort,
  normalizeAIReplyLength,
  resolveAIModelRuntimeSettings,
} from './modelRuntimeSettings';

describe('resolveAIModelRuntimeSettings', () => {
  it('maps fast mode to a lightweight streaming profile', () => {
    const settings = resolveAIModelRuntimeSettings({
      mode: 'fast',
      model: 'gpt-test',
      providerCapabilities: {
        supportsStreaming: true,
      },
    });

    expect(settings).toMatchObject({
      mode: 'fast',
      model: 'gpt-test',
      temperature: 0.3,
      topP: 1,
      maxTokens: 2048,
      contextWindow: 16000,
      streaming: true,
      autoCollapseThinking: true,
    });
  });

  it('maps standard mode to the balanced default profile', () => {
    const settings = resolveAIModelRuntimeSettings({
      mode: 'standard',
      model: 'gpt-test',
      providerCapabilities: {
        streaming: true,
      },
    });

    expect(settings).toMatchObject({
      mode: 'standard',
      model: 'gpt-test',
      temperature: 0.7,
      topP: 1,
      maxTokens: 4096,
      contextWindow: 32000,
      streaming: true,
      autoCollapseThinking: true,
    });
  });

  it('maps deep mode to larger limits and provider reasoning effort when supported', () => {
    const settings = resolveAIModelRuntimeSettings({
      mode: 'deep',
      model: 'gpt-test',
      providerCapabilities: {
        supportsReasoningEffort: true,
        supportsStreaming: true,
      },
    });

    expect(settings.maxTokens).toBeGreaterThan(4096);
    expect(settings.contextWindow).toBeGreaterThan(32000);
    expect(settings.customParameters).toMatchObject({
      reasoning_effort: 'high',
    });
  });

  it('preserves explicit custom parameters in custom mode', () => {
    const settings = resolveAIModelRuntimeSettings({
      mode: 'custom',
      model: 'gpt-test',
      providerCapabilities: {
        supportsStreaming: false,
      },
      custom: {
        model: 'custom-model',
        temperature: 0.2,
        topP: 0.8,
        maxTokens: 1234,
        contextWindow: 45678,
        streaming: true,
        autoCollapseThinking: false,
        customParameters: {
          vendor_flag: 'keep-me',
          reasoning_effort: 'medium',
        },
      },
    });

    expect(settings).toEqual({
      mode: 'custom',
      model: 'custom-model',
      temperature: 0.2,
      topP: 0.8,
      maxTokens: 1234,
      contextWindow: 45678,
      streaming: true,
      autoCollapseThinking: false,
      customParameters: {
        vendor_flag: 'keep-me',
        reasoning_effort: 'medium',
      },
    });
  });

  it('omits deep reasoning parameters when the provider does not support them', () => {
    const settings = resolveAIModelRuntimeSettings({
      mode: 'deep',
      model: 'gpt-test',
      providerCapabilities: {
        supportsStreaming: true,
      },
    });

    expect(settings.customParameters ?? {}).not.toHaveProperty('reasoning_effort');
    expect(settings.customParameters ?? {}).not.toHaveProperty('thinking');
  });

  it('uses { thinking: { type: "enabled" } } for deep mode when provider supportsThinking (AI-060)', () => {
    const settings = resolveAIModelRuntimeSettings({
      mode: 'deep',
      model: 'deepseek-reasoner',
      providerCapabilities: {
        supportsStreaming: true,
        supportsThinking: true,
      },
    });

    expect(settings.customParameters).toEqual({
      thinking: { type: 'enabled' },
    });
  });

  it('LLM-27: emits Responses-compatible reasoning parameters when surface is responses', () => {
    const responsesEffort = resolveAIModelRuntimeSettings({
      mode: 'deep',
      model: 'o3-mini',
      surface: 'responses',
      providerCapabilities: {
        supportsStreaming: true,
        supportsReasoningEffort: true,
      },
    });
    expect(responsesEffort.customParameters).toEqual({
      reasoning: { effort: 'high' },
    });

    const responsesThinkingOnly = resolveAIModelRuntimeSettings({
      mode: 'deep',
      model: 'custom',
      surface: 'responses',
      providerCapabilities: {
        supportsStreaming: true,
        supportsThinking: true,
      },
    });
    expect(responsesThinkingOnly.customParameters).toEqual({});
  });
});

describe('reasoning effort helpers', () => {
  it('只认可 low/medium/high 为显式思考强度', () => {
    expect(isExplicitAIReasoningEffort('low')).toBe(true);
    expect(isExplicitAIReasoningEffort('medium')).toBe(true);
    expect(isExplicitAIReasoningEffort('high')).toBe(true);
    expect(isExplicitAIReasoningEffort('default')).toBe(false);
    expect(isExplicitAIReasoningEffort('minimal')).toBe(false);
    expect(isExplicitAIReasoningEffort(undefined)).toBe(false);
    expect(isExplicitAIReasoningEffort('')).toBe(false);
  });

  it('normalize 把缺省与非法值回落为 default', () => {
    expect(normalizeAIReasoningEffort('high')).toBe('high');
    expect(normalizeAIReasoningEffort('default')).toBe('default');
    expect(normalizeAIReasoningEffort(undefined)).toBe('default');
    expect(normalizeAIReasoningEffort('bogus')).toBe('default');
    expect(normalizeAIReasoningEffort(3)).toBe('default');
  });
});

describe('reply length helpers', () => {
  it('recognizes concise/balanced/detailed as valid reply lengths', () => {
    expect(isAIReplyLength('concise')).toBe(true);
    expect(isAIReplyLength('balanced')).toBe(true);
    expect(isAIReplyLength('detailed')).toBe(true);
    expect(isAIReplyLength('invalid')).toBe(false);
    expect(isAIReplyLength(undefined)).toBe(false);
  });

  it('defaults missing or invalid replyLength to detailed', () => {
    expect(normalizeAIReplyLength(undefined)).toBe('detailed');
    expect(normalizeAIReplyLength('bogus')).toBe('detailed');
    expect(normalizeAIReplyLength('concise')).toBe('concise');
    expect(normalizeAIReplyLength('balanced')).toBe('balanced');
    expect(normalizeAIReplyLength('bogus', 'balanced')).toBe('balanced');
  });
});

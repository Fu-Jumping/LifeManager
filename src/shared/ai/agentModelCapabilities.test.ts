// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MODEL_NATIVE_TOOL_CAPABILITY_CACHE_TTL_MS,
  clearModelNativeToolCapabilityCache,
  isModelNativeToolUnsupported,
  markModelNativeToolSupported,
  markModelNativeToolUnsupported,
  resetAgentModelCapabilityCacheForTests,
  resolveAgentModelToolProfile,
} from './agentModelCapabilities';

describe('agentModelCapabilities', () => {
  beforeEach(() => {
    resetAgentModelCapabilityCacheForTests();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('resolves OpenAI and Azure OpenAI profiles with strict schema and reasoning effort only on reasoning models', () => {
    const gpt41 = resolveAgentModelToolProfile('openai', 'gpt-4.1-mini');
    expect(gpt41.nativeToolsMode).toBe('supported');
    expect(gpt41.allowStrictToolSchema).toBe(true);
    expect(gpt41.supportsReasoningEffort).toBe(false);

    const o3 = resolveAgentModelToolProfile('openai', 'o3-mini');
    expect(o3.nativeToolsMode).toBe('supported');
    expect(o3.allowStrictToolSchema).toBe(true);
    expect(o3.supportsReasoningEffort).toBe(true);

    const gpt5 = resolveAgentModelToolProfile('azure-openai', 'gpt-5-mini');
    expect(gpt5.nativeToolsMode).toBe('supported');
    expect(gpt5.allowStrictToolSchema).toBe(true);
    expect(gpt5.supportsReasoningEffort).toBe(true);

    const o4 = resolveAgentModelToolProfile('azure-openai', 'o4-mini');
    expect(o4.supportsReasoningEffort).toBe(true);
  });

  it('resolves DeepSeek and DashScope Qwen thinking-loop constraints', () => {
    for (const model of ['deepseek-chat', 'deepseek-reasoner', 'deepseek-flash', 'deepseek-v3', 'deepseek-v4-flash']) {
      const profile = resolveAgentModelToolProfile('deepseek', model);
      expect(profile.nativeToolsMode).toBe('supported');
      expect(profile.preserveReasoningContentInToolLoop).toBe(true);
      expect(profile.forbidToolChoiceRequiredWhenThinking).toBe(true);
      expect(profile.allowStrictToolSchema).toBe(false);
    }

    for (const model of ['qwen-plus', 'qwen3-32b', 'qwq-32b']) {
      const profile = resolveAgentModelToolProfile('dashscope-qwen', model);
      expect(profile.nativeToolsMode).toBe('supported');
      expect(profile.preserveReasoningContentInToolLoop).toBe(true);
      expect(profile.forbidToolChoiceRequiredWhenThinking).toBe(true);
      expect(profile.supportsDashscopeEnableThinking).toBe(true);
    }
  });

  it('resolves Gemini, Moonshot Kimi, and Zhipu vendor profiles', () => {
    const gemini = resolveAgentModelToolProfile('gemini-openai', 'gemini-2.5-flash');
    expect(gemini.nativeToolsMode).toBe('supported');
    expect(gemini.preserveExtraContent).toBe(true);
    expect(gemini.preserveReasoningContentInToolLoop).toBe(true);

    const gemini3 = resolveAgentModelToolProfile('gemini-openai', 'gemini-3-pro-preview');
    expect(gemini3.nativeToolsMode).toBe('supported');
    expect(gemini3.preserveExtraContent).toBe(true);

    const kimi = resolveAgentModelToolProfile('moonshot-kimi', 'kimi-k2-0905-preview');
    expect(kimi.nativeToolsMode).toBe('supported');
    expect(kimi.opaqueToolCallId).toBe(true);
    expect(kimi.preserveReasoningContentInToolLoop).toBe(true);

    const moonshot = resolveAgentModelToolProfile('moonshot-kimi', 'moonshot-v1-32k');
    expect(moonshot.nativeToolsMode).toBe('supported');
    expect(moonshot.opaqueToolCallId).toBe(true);

    const glm4 = resolveAgentModelToolProfile('zhipu', 'glm-4.5-flash');
    expect(glm4.nativeToolsMode).toBe('supported');
    expect(glm4.preserveReasoningContentInToolLoop).toBe(true);

    const glmZ1 = resolveAgentModelToolProfile('zhipu', 'glm-z1-air');
    expect(glmZ1.nativeToolsMode).toBe('supported');
  });

  it('distinguishes mainline vs unknown models on SiliconFlow and defaults relays to probe', () => {
    for (const model of [
      'Qwen/Qwen3-8B',
      'deepseek-ai/DeepSeek-V3',
      'deepseek-ai/DeepSeek-R1',
      'THUDM/GLM-4-9B-0414',
      'moonshotai/Kimi-K2-Instruct',
    ]) {
      const profile = resolveAgentModelToolProfile('siliconflow', model);
      expect(profile.nativeToolsMode).toBe('supported');
      expect(profile.preserveReasoningContentInToolLoop).toBe(true);
    }

    const unknownSiliconFlow = resolveAgentModelToolProfile('siliconflow', 'meta-llama/Llama-3.1-8B');
    expect(unknownSiliconFlow.nativeToolsMode).toBe('probe');
    expect(unknownSiliconFlow.preserveReasoningContentInToolLoop).toBe(true);

    expect(resolveAgentModelToolProfile('new-api', 'gpt-4.1-mini').nativeToolsMode).toBe('probe');
    expect(
      resolveAgentModelToolProfile('custom-openai-compatible', 'my-local-model').nativeToolsMode,
    ).toBe('probe');
  });

  it('caches runtime native tool support and unsupported fallbacks cleanly', () => {
    expect(isModelNativeToolUnsupported('new-api', 'Custom-Model')).toBe(false);

    markModelNativeToolSupported('new-api', 'Custom-Model');
    expect(resolveAgentModelToolProfile('new-api', 'custom-model').nativeToolsMode).toBe('supported');
    expect(isModelNativeToolUnsupported('new-api', 'custom-model')).toBe(false);

    markModelNativeToolUnsupported('new-api', '  custom-model  ');
    expect(isModelNativeToolUnsupported('new-api', 'Custom-Model')).toBe(true);
    expect(resolveAgentModelToolProfile('new-api', 'Custom-Model').nativeToolsMode).toBe(
      'xml-fallback',
    );
    expect(resolveAgentModelToolProfile('openai', 'Custom-Model').nativeToolsMode).toBe(
      'supported',
    );

    resetAgentModelCapabilityCacheForTests();
    expect(isModelNativeToolUnsupported('new-api', 'Custom-Model')).toBe(false);
    expect(resolveAgentModelToolProfile('new-api', 'Custom-Model').nativeToolsMode).toBe('probe');
  });

  it('recognizes GLM-5 models and enables OpenAI-compliant dot-tool encoding universally across providers (ISS-053/054/059)', () => {
    const zhipuGlm5 = resolveAgentModelToolProfile('zhipu', 'glm-5.3-flash');
    expect(zhipuGlm5.nativeToolsMode).toBe('supported');
    expect(zhipuGlm5.encodeDotToolNames).toBe(true);

    const sfGlm5 = resolveAgentModelToolProfile('siliconflow', 'zai-org/GLM-5.3-Flash');
    expect(sfGlm5.nativeToolsMode).toBe('supported');
    expect(sfGlm5.forbidToolChoiceRequiredWhenThinking).toBe(true);
    expect(sfGlm5.encodeDotToolNames).toBe(true);

    const sfKimi = resolveAgentModelToolProfile('siliconflow', 'Pro/moonshotai/Kimi-K2.6');
    expect(sfKimi.nativeToolsMode).toBe('supported');
    expect(sfKimi.opaqueToolCallId).toBe(true);
    expect(sfKimi.encodeDotToolNames).toBe(true);

    const officialKimi = resolveAgentModelToolProfile('moonshot-kimi', 'kimi-k2-0905-preview');
    expect(officialKimi.encodeDotToolNames).toBe(true);

    const deepseekFlash = resolveAgentModelToolProfile('deepseek', 'deepseek-flash');
    expect(deepseekFlash.nativeToolsMode).toBe('supported');
    expect(deepseekFlash.encodeDotToolNames).toBe(true);

    const openaiGpt = resolveAgentModelToolProfile('openai', 'gpt-4.1-mini');
    expect(openaiGpt.encodeDotToolNames).toBe(true);
  });

  it('exposes accurate contextWindowTokens, supportsStreamIncludeUsage, and supportsToolChoiceNone across providers', () => {
    expect(resolveAgentModelToolProfile('openai', 'gpt-4.1-mini').contextWindowTokens).toBe(128_000);
    expect(resolveAgentModelToolProfile('openai', 'gpt-4o').contextWindowTokens).toBe(128_000);
    expect(resolveAgentModelToolProfile('openai', 'o3-mini').contextWindowTokens).toBe(128_000);
    expect(resolveAgentModelToolProfile('azure-openai', 'gpt-5-mini').contextWindowTokens).toBe(128_000);
    expect(resolveAgentModelToolProfile('deepseek', 'deepseek-chat').contextWindowTokens).toBe(128_000);
    expect(resolveAgentModelToolProfile('gemini-openai', 'gemini-2.5-flash').contextWindowTokens).toBe(1_000_000);
    expect(resolveAgentModelToolProfile('gemini-openai', 'gemini-3-pro-preview').contextWindowTokens).toBe(1_000_000);
    expect(resolveAgentModelToolProfile('new-api', 'google/gemini-2.5-pro').contextWindowTokens).toBe(1_000_000);
    expect(resolveAgentModelToolProfile('dashscope-qwen', 'qwen-plus').contextWindowTokens).toBe(128_000);
    expect(resolveAgentModelToolProfile('moonshot-kimi', 'kimi-k2-0905-preview').contextWindowTokens).toBe(128_000);
    expect(resolveAgentModelToolProfile('zhipu', 'glm-5.3-flash').contextWindowTokens).toBe(128_000);
    expect(resolveAgentModelToolProfile('custom-openai-compatible', 'my-local-model').contextWindowTokens).toBe(64_000);
    expect(resolveAgentModelToolProfile('siliconflow', 'meta-llama/Llama-3.1-8B').contextWindowTokens).toBe(64_000);

    expect(resolveAgentModelToolProfile('deepseek', 'deepseek-chat').supportsStreamIncludeUsage).toBe(true);
    expect(resolveAgentModelToolProfile('dashscope-qwen', 'qwen-plus').supportsStreamIncludeUsage).toBe(true);
    expect(resolveAgentModelToolProfile('gemini-openai', 'gemini-2.5-flash').supportsStreamIncludeUsage).toBe(true);
    expect(resolveAgentModelToolProfile('siliconflow', 'Qwen/Qwen3-8B').supportsStreamIncludeUsage).toBe(true);
    expect(resolveAgentModelToolProfile('new-api', 'gpt-4.1-mini').supportsStreamIncludeUsage).toBe(true);
    expect(resolveAgentModelToolProfile('zhipu', 'glm-4.5-flash').supportsStreamIncludeUsage).toBe(false);
    expect(resolveAgentModelToolProfile('custom-openai-compatible', 'my-local-model').supportsStreamIncludeUsage).toBe(false);

    expect(resolveAgentModelToolProfile('openai', 'gpt-4.1-mini').supportsToolChoiceNone).toBe(true);
    expect(resolveAgentModelToolProfile('deepseek', 'deepseek-reasoner').supportsToolChoiceNone).toBe(true);
    expect(resolveAgentModelToolProfile('azure-openai', 'gpt-4.1-mini').supportsToolChoiceNone).toBe(true);
  });

  it('isolates runtime capability cache strictly by normalized baseUrl while keeping 2-arg query backward-compatible', () => {
    const relayA = 'https://Relay-A.Example.com/v1/';
    const relayANormalized = 'https://relay-a.example.com/v1';
    const relayB = 'https://relay-b.example.com/v1';

    markModelNativeToolUnsupported('new-api', 'shared-model', relayA);

    // Relay A hits xml-fallback regardless of trailing slash / casing differences.
    expect(isModelNativeToolUnsupported('new-api', 'shared-model', relayANormalized)).toBe(true);
    const profileA = resolveAgentModelToolProfile('new-api', 'shared-model', relayANormalized);
    expect(profileA.nativeToolsMode).toBe('xml-fallback');
    expect(profileA.supportsToolChoiceNone).toBe(false);

    // Relay B for the exact same preset + model is NOT polluted!
    expect(isModelNativeToolUnsupported('new-api', 'shared-model', relayB)).toBe(false);
    const profileB = resolveAgentModelToolProfile('new-api', 'shared-model', relayB);
    expect(profileB.nativeToolsMode).toBe('probe');
    expect(profileB.supportsToolChoiceNone).toBe(true);

    // Marking Relay B supported does not affect Relay A's xml-fallback state.
    markModelNativeToolSupported('new-api', 'shared-model', relayB);
    expect(resolveAgentModelToolProfile('new-api', 'shared-model', relayB).nativeToolsMode).toBe('supported');
    expect(resolveAgentModelToolProfile('new-api', 'shared-model', relayANormalized).nativeToolsMode).toBe('xml-fallback');

    // Backward-compatible 2-arg query (baseUrl omitted) matches scoped unsupported entries too.
    expect(isModelNativeToolUnsupported('new-api', 'shared-model')).toBe(true);
    expect(isModelNativeToolUnsupported('new-api', 'other-model')).toBe(false);
  });

  it('expires cached native tool capability after TTL and supports targeted clearing (AI-063)', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T07:00:00.000Z'));

    markModelNativeToolUnsupported('new-api', 'temp-down-model', 'https://relay-a.example.com/v1');
    markModelNativeToolUnsupported('new-api', 'temp-down-model', 'https://relay-b.example.com/v1');

    expect(
      isModelNativeToolUnsupported('new-api', 'temp-down-model', 'https://relay-a.example.com/v1'),
    ).toBe(true);

    // 仅清理 relay-a，不影响 relay-b
    clearModelNativeToolCapabilityCache({
      providerPreset: 'new-api',
      model: 'temp-down-model',
      baseUrl: 'https://relay-a.example.com/v1/',
    });
    expect(
      isModelNativeToolUnsupported('new-api', 'temp-down-model', 'https://relay-a.example.com/v1'),
    ).toBe(false);
    expect(
      isModelNativeToolUnsupported('new-api', 'temp-down-model', 'https://relay-b.example.com/v1'),
    ).toBe(true);

    // 经过 30 分钟 TTL 后自动失效并恢复为 probe
    vi.advanceTimersByTime(MODEL_NATIVE_TOOL_CAPABILITY_CACHE_TTL_MS - 1);
    expect(
      resolveAgentModelToolProfile('new-api', 'temp-down-model', 'https://relay-b.example.com/v1')
        .nativeToolsMode,
    ).toBe('xml-fallback');

    vi.advanceTimersByTime(1);
    expect(
      isModelNativeToolUnsupported('new-api', 'temp-down-model', 'https://relay-b.example.com/v1'),
    ).toBe(false);
    expect(
      isModelNativeToolUnsupported('new-api', 'temp-down-model'),
    ).toBe(false);
    expect(
      resolveAgentModelToolProfile('new-api', 'temp-down-model', 'https://relay-b.example.com/v1')
        .nativeToolsMode,
    ).toBe('probe');

    // 字符串 key 清理与无参全量清理
    markModelNativeToolSupported('custom-openai-compatible', 'my-model');
    clearModelNativeToolCapabilityCache('custom-openai-compatible::my-model');
    expect(resolveAgentModelToolProfile('custom-openai-compatible', 'my-model').nativeToolsMode).toBe('probe');
    markModelNativeToolUnsupported('custom-openai-compatible', 'other-model');
    clearModelNativeToolCapabilityCache();
    expect(isModelNativeToolUnsupported('custom-openai-compatible', 'other-model')).toBe(false);
  });
});

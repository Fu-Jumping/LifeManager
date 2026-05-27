import { describe, expect, it } from 'vitest';
import { resolveAIModelRuntimeSettings } from './modelRuntimeSettings';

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
});

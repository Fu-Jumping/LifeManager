import { describe, expect, it } from 'vitest';
import { resolveAIEndpointProfile } from './endpointProfile';
import { AI_PROVIDER_PRESETS } from './providerPresets';

describe('resolveAIEndpointProfile', () => {
  it('keeps official tier for matching official endpoints', () => {
    expect(resolveAIEndpointProfile('openai', 'https://api.openai.com/v1/')).toEqual({
      endpointTier: 'official',
      warnings: [],
      normalizedBaseUrl: 'https://api.openai.com/v1',
    });
  });

  it('downgrades official presets to gateway tier for relay-style endpoints', () => {
    expect(resolveAIEndpointProfile('openai', 'https://relay.example.com/v1')).toEqual({
      endpointTier: 'gateway',
      warnings: ['当前 Base URL 不属于所选 provider 的官方 endpoint，已按网关/兼容渠道处理。'],
      normalizedBaseUrl: 'https://relay.example.com/v1',
    });
  });

  it('keeps official tier for siliconflow official endpoints', () => {
    expect(resolveAIEndpointProfile('siliconflow', 'https://api.siliconflow.com/v1')).toEqual({
      endpointTier: 'official',
      warnings: [],
      normalizedBaseUrl: 'https://api.siliconflow.com/v1',
    });
  });

  it('keeps official tier for zhipu official endpoints', () => {
    expect(resolveAIEndpointProfile('zhipu', 'https://open.bigmodel.cn/api/paas/v4')).toEqual({
      endpointTier: 'official',
      warnings: [],
      normalizedBaseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    });
  });

  it('keeps official tier for both moonshot-kimi official hosts (AI-009)', () => {
    expect(resolveAIEndpointProfile('moonshot-kimi', 'https://api.moonshot.ai/v1')).toEqual({
      endpointTier: 'official',
      warnings: [],
      normalizedBaseUrl: 'https://api.moonshot.ai/v1',
    });
    expect(resolveAIEndpointProfile('moonshot-kimi', 'https://api.moonshot.cn/v1')).toEqual({
      endpointTier: 'official',
      warnings: [],
      normalizedBaseUrl: 'https://api.moonshot.cn/v1',
    });
  });

  it('recognizes defaultBaseUrl of every official provider preset as official with no warnings (AI-009)', () => {
    const officialPresets = AI_PROVIDER_PRESETS.filter(
      (preset) => preset.endpointTier === 'official' && preset.defaultBaseUrl,
    );
    expect(officialPresets.length).toBeGreaterThan(0);

    for (const preset of officialPresets) {
      const profile = resolveAIEndpointProfile(preset.id, preset.defaultBaseUrl);
      expect(profile.endpointTier, `${preset.id} (${preset.defaultBaseUrl})`).toBe('official');
      expect(profile.warnings, `${preset.id} (${preset.defaultBaseUrl})`).toEqual([]);
    }
  });

  it('LLM-08: recognizes dashscope-intl and api.z.ai and exposes regionalBaseUrls for regional presets', () => {
    expect(
      resolveAIEndpointProfile('dashscope-qwen', 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1'),
    ).toMatchObject({ endpointTier: 'official', warnings: [] });
    expect(
      resolveAIEndpointProfile('zhipu', 'https://api.z.ai/api/paas/v4'),
    ).toMatchObject({ endpointTier: 'official', warnings: [] });

    const kimi = AI_PROVIDER_PRESETS.find((item) => item.id === 'moonshot-kimi');
    const siliconflow = AI_PROVIDER_PRESETS.find((item) => item.id === 'siliconflow');
    expect(kimi?.regionalBaseUrls?.map((r) => r.baseUrl)).toEqual([
      'https://api.moonshot.cn/v1',
      'https://api.moonshot.ai/v1',
    ]);
    expect(siliconflow?.regionalBaseUrls?.map((r) => r.baseUrl)).toEqual([
      'https://api.siliconflow.cn/v1',
      'https://api.siliconflow.com/v1',
    ]);
  });
});

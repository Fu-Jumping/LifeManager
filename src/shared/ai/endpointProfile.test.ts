import { describe, expect, it } from 'vitest';
import { resolveAIEndpointProfile } from './endpointProfile';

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
});

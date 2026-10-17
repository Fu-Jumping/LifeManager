import { describe, expect, it } from 'vitest';
import { resolveAIToolCapabilityBadges } from './aiToolCapabilityState';

const byLabel = (
  badges: ReturnType<typeof resolveAIToolCapabilityBadges>,
  label: string,
) => {
  const badge = badges.find((item) => item.label === label);
  if (!badge) {
    throw new Error(`Missing capability badge: ${label}`);
  }
  return badge;
};

describe('resolveAIToolCapabilityBadges', () => {
  it('returns Cherry Studio style capability badges in a stable order', () => {
    const badges = resolveAIToolCapabilityBadges({
      providerCapabilities: {
        structuredOutputs: true,
        toolCalling: true,
        streaming: true,
        supportsWebSearch: true,
        supportsVision: true,
        supportsFiles: true,
        supportsImages: true,
        supportsReasoningEffort: true,
      },
    });

    expect(badges.map((badge) => badge.label)).toEqual([
      '结构化',
      '工具',
      '联网',
      '视觉',
      '文件',
      '图片',
      '思考',
      '流式',
    ]);
    expect(badges.every((badge) => badge.enabled)).toBe(true);
    // 能力#11 诚实化：徽章说明声明这是 provider 能力快照，非当前工具面。
    for (const badge of badges) {
      expect(badge.note).toContain('能力快照');
      expect(badge.note).toContain('不代表');
    }
  });

  it('prefers recent validation results over provider presets per capability', () => {
    const badges = resolveAIToolCapabilityBadges({
      validationCapabilities: {
        structuredOutputs: true,
        toolCalling: false,
        streaming: false,
      },
      providerCapabilities: {
        structuredOutputs: false,
        toolCalling: true,
        streaming: true,
        supportsWebSearch: true,
      },
    });

    expect(byLabel(badges, '工具')).toMatchObject({
      enabled: false,
      source: 'validated',
    });
    expect(byLabel(badges, '流式')).toMatchObject({
      enabled: false,
      source: 'validated',
    });
    expect(byLabel(badges, '联网')).toMatchObject({
      enabled: true,
      source: 'preset',
    });
  });

  it('uses user custom overrides only as display fallback', () => {
    const badges = resolveAIToolCapabilityBadges({
      providerCapabilities: {
        structuredOutputs: true,
      },
      customCapabilities: {
        structured: false,
        webSearch: true,
      },
    });

    expect(byLabel(badges, '结构化')).toMatchObject({
      enabled: true,
      source: 'preset',
    });
    expect(byLabel(badges, '联网')).toMatchObject({
      enabled: true,
      source: 'custom',
    });
  });
});

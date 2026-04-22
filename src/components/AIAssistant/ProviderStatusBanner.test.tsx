import { App as AntdApp } from 'antd';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { describe, expect, it, vi } from 'vitest';
import type { AIConnectionValidationResult } from '../../shared/ai/providerTypes';
import ProviderStatusBanner from './ProviderStatusBanner';

const createValidationResult = (
  overrides: Partial<AIConnectionValidationResult> = {},
): AIConnectionValidationResult => ({
  ok: true,
  providerPreset: 'openai',
  providerKind: 'openai-compatible',
  endpointTier: 'gateway',
  normalizedBaseUrl: 'https://relay.example.com/v1',
  normalizedModel: 'relay-model',
  secretVersion: 1,
  surface: 'chat-completions',
  readiness: 'yellow',
  capabilities: {
    structuredOutputs: false,
    toolCalling: false,
    streaming: false,
    multiTurn: false,
    chineseStable: false,
  },
  capabilityChecks: {
    structuredOutputs: {
      available: false,
      level: 'limited',
      detail: '当前使用兼容回退链路，严格结构化输出按受限处理',
    },
    toolCalling: {
      available: false,
      level: 'limited',
      detail: '当前使用兼容回退链路，工具调用按受限处理',
    },
    streaming: {
      available: false,
      level: 'limited',
      detail: '当前属于网关/兼容渠道，只有已验证的能力建议直接依赖，其余能力按受限处理。',
    },
    multiTurn: {
      available: false,
      level: 'limited',
      detail: '当前属于网关/兼容渠道，只有已验证的能力建议直接依赖，其余能力按受限处理。',
    },
    chineseStable: {
      available: false,
      level: 'limited',
      detail: '当前属于网关/兼容渠道，只有已验证的能力建议直接依赖，其余能力按受限处理。',
    },
  },
  testedAt: '2026-04-18T12:00:00.000Z',
  latencyMs: 120,
  message: '连接成功，但当前 endpoint 使用兼容回退链路',
  warnings: [
    '当前 Base URL 不属于所选 provider 的官方 endpoint，已按网关/兼容渠道处理。',
    '当前 provider 属于网关/中转渠道，本次结果只代表这条网关 endpoint 的当前能力。',
    '当前使用兼容回退链路，严格结构化输出和工具调用按受限处理。',
    '当前属于网关/兼容渠道，只有已验证的能力建议直接依赖，其余能力按受限处理。',
  ],
  error: null,
  ...overrides,
});

describe('ProviderStatusBanner', () => {
  it('shows endpoint tier, capability evidence and warnings for limited gateway validations', () => {
    render(
      <AntdApp>
        <ProviderStatusBanner
          configured
          providerLabel="OpenAI"
          baseUrl="https://relay.example.com/v1"
          model="relay-model"
          lastValidatedAt="2026-04-18T12:00:00.000Z"
          streamingEnabled
          streamingAvailable
          hasKey
          storageMode="safe-storage"
          validationResult={createValidationResult()}
          validationMatchesCurrentConfig
          presetReadiness="green"
          onOpenSettings={vi.fn()}
        />
      </AntdApp>,
    );

    expect(screen.getByTestId('ai-provider-banner-limited')).toBeInTheDocument();
    expect(screen.getByText('网关渠道')).toBeInTheDocument();
    expect(screen.getByText('兼容回退链路')).toBeInTheDocument();
    expect(screen.getAllByText((_, element) => element?.textContent === '结构化输出：受限').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText((_, element) => element?.textContent === '工具调用：受限').length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText('当前 provider 属于网关/中转渠道，本次结果只代表这条网关 endpoint 的当前能力。')).toBeInTheDocument();
    expect(screen.getByText('仅依赖已验证项')).toBeInTheDocument();
  });
});

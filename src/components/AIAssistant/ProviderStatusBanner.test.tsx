import type { ComponentProps } from 'react';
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
  const renderBanner = (
    props: Partial<ComponentProps<typeof ProviderStatusBanner>> = {},
  ) => {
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
          {...props}
        />
      </AntdApp>,
    );
  };

  it('uses compact copy when the device is not configured', () => {
    renderBanner({
      configured: false,
      validationResult: null,
      hasKey: false,
    });

    expect(screen.getByTestId('ai-provider-banner-unconfigured')).toBeInTheDocument();
    expect(screen.getByText('先补齐 provider、Base URL、模型和 API Key。')).toBeInTheDocument();
  });

  it('uses compact copy for unvalidated configurations', () => {
    renderBanner({
      validationResult: null,
    });

    expect(screen.getByTestId('ai-provider-banner-unvalidated')).toBeInTheDocument();
    expect(screen.getByText('先测试连接，再开始解析。')).toBeInTheDocument();
  });

  it('uses compact copy when the saved validation is stale', () => {
    renderBanner({
      validationMatchesCurrentConfig: false,
      validationDriftLabels: ['Base URL', '模型'],
    });

    expect(screen.getByTestId('ai-provider-banner-stale')).toBeInTheDocument();
    expect(screen.getByText('配置已变更，请重新测试连接。')).toBeInTheDocument();
    expect(screen.getByText('已变化项：Base URL、模型')).toBeInTheDocument();
  });

  it('uses compact recovery copy for invalid configurations', () => {
    renderBanner({
      validationResult: createValidationResult({
        ok: false,
        readiness: 'red',
        error: {
          code: 'unauthorized',
          message: 'API key invalid',
          retryable: false,
        },
      }),
    });

    expect(screen.getByTestId('ai-provider-banner-invalid')).toBeInTheDocument();
    expect(screen.getByText('API key invalid')).toBeInTheDocument();
    expect(screen.getByText('检查 API Key、Base URL 和 provider 是否匹配。')).toBeInTheDocument();
  });

  it('shows compact copy for limited gateway validations while preserving evidence tags', () => {
    renderBanner();

    expect(screen.getByTestId('ai-provider-banner-limited')).toBeInTheDocument();
    expect(screen.getByText('当前可用，但部分能力受限。')).toBeInTheDocument();
    expect(screen.getByText('网关渠道')).toBeInTheDocument();
    expect(screen.getByText('兼容回退链路')).toBeInTheDocument();
    expect(
      screen.getAllByText((_, element) => element?.textContent === '结构化输出：受限').length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getAllByText((_, element) => element?.textContent === '工具调用：受限').length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      screen.getByText('当前 provider 属于网关/中转渠道，本次结果只代表这条网关 endpoint 的当前能力。'),
    ).toBeInTheDocument();
    expect(screen.getByText('仅依赖已验证项')).toBeInTheDocument();
  });

  it('uses compact copy for ready configurations', () => {
    renderBanner({
      validationResult: createValidationResult({
        endpointTier: 'official',
        readiness: 'green',
        surface: 'responses',
        normalizedBaseUrl: 'https://api.openai.com/v1',
        normalizedModel: 'gpt-4.1-mini',
      }),
    });

    expect(screen.getByTestId('ai-provider-banner-ready')).toBeInTheDocument();
    expect(screen.getByText('连接测试已通过，可直接解析。')).toBeInTheDocument();
  });
});

import React from 'react';
import { DSButton, DSTag, type DSTagColor } from '../design-system';
import { isProviderFallbackSurface } from '../../shared/ai/surfacePolicy';
import type {
  AIConnectionValidationResult,
  AIProviderCapabilities,
  AIProviderCapabilityCheck,
  AIProviderReadiness,
  AISecretStorageMode,
} from '../../shared/ai/providerTypes';

const Text: React.FC<React.HTMLAttributes<HTMLSpanElement> & { type?: 'secondary' }> = ({
  type,
  style,
  children,
  ...rest
}) => (
  <span
    style={{
      color: type === 'secondary' ? 'var(--lm-paper-text-secondary)' : 'var(--lm-paper-text)',
      ...style,
    }}
    {...rest}
  >
    {children}
  </span>
);

const Space: React.FC<{
  orientation?: 'horizontal' | 'vertical';
  size?: number | [number, number];
  wrap?: boolean;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}> = ({ orientation = 'horizontal', size = 8, wrap = false, style, children }) => (
  <div
    style={{
      display: 'flex',
      flexDirection: orientation === 'vertical' ? 'column' : 'row',
      flexWrap: wrap ? 'wrap' : 'nowrap',
      gap: Array.isArray(size) ? `${size[1]}px ${size[0]}px` : `${size}px`,
      minWidth: 0,
      ...style,
    }}
  >
    {children}
  </div>
);

const TAG_COLOR_MAP: Record<string, DSTagColor> = {
  green: 'green',
  orange: 'yellow',
  gold: 'yellow',
  blue: 'blue',
  purple: 'purple',
  red: 'red',
  default: 'grey',
};

const Tag: React.FC<{
  color?: string;
  title?: string;
  children?: React.ReactNode;
}> = ({ color, title, children }) => (
  <DSTag color={color ? (TAG_COLOR_MAP[color] ?? 'themed') : 'grey'} title={title}>
    {children}
  </DSTag>
);

const Button: React.FC<{
  type?: 'primary' | 'default';
  onClick?: () => void;
  children?: React.ReactNode;
}> = ({ type = 'default', onClick, children }) => (
  <DSButton
    htmlType="button"
    mode={type === 'primary' ? 'primary' : 'secondary'}
    size="md"
    onClick={onClick}
  >
    {children}
  </DSButton>
);

const ALERT_TONES = {
  error: {
    border: 'var(--lm-paper-danger)',
    background: 'var(--lm-paper-danger-soft)',
    color: 'var(--lm-paper-danger-strong)',
  },
  warning: {
    border: 'var(--lm-paper-warn)',
    background: 'var(--lm-paper-warn-soft)',
    color: 'var(--lm-paper-warn-strong)',
  },
  success: {
    border: 'var(--lm-paper-accent-line)',
    background: 'var(--lm-paper-accent-soft)',
    color: 'var(--lm-paper-accent-strong)',
  },
  info: {
    border: 'var(--lm-paper-accent-line)',
    background: 'var(--lm-paper-accent-soft)',
    color: 'var(--lm-paper-accent-strong)',
  },
} as const;

const Alert: React.FC<{
  type?: keyof typeof ALERT_TONES;
  showIcon?: boolean;
  title?: React.ReactNode;
  description?: React.ReactNode;
  'data-testid'?: string;
}> = ({ type = 'info', title, description, ...rest }) => {
  const tone = ALERT_TONES[type];
  return (
    <div
      role={type === 'error' ? 'alert' : 'status'}
      data-testid={rest['data-testid']}
      style={{
        border: `1px solid ${tone.border}`,
        borderRadius: 'var(--lm-paper-radius-md)',
        background: tone.background,
        color: tone.color,
        padding: '10px 12px',
        fontSize: 13,
        lineHeight: 1.55,
      }}
    >
      <strong style={{ display: 'block', fontWeight: 600 }}>{title}</strong>
      {description !== undefined ? <div style={{ marginTop: 6 }}>{description}</div> : null}
    </div>
  );
};

interface ProviderStatusBannerProps {
  configured: boolean;
  providerLabel?: string;
  baseUrl?: string;
  model?: string;
  lastValidatedAt?: string | null;
  streamingEnabled?: boolean;
  streamingAvailable?: boolean;
  hasKey: boolean;
  storageMode?: AISecretStorageMode;
  validationResult?: AIConnectionValidationResult | null;
  validationMatchesCurrentConfig?: boolean;
  validationDriftLabels?: string[];
  presetReadiness?: AIProviderReadiness;
  onOpenSettings: () => void;
}

const CAPABILITY_LABELS: Array<{
  key: keyof AIProviderCapabilities;
  label: string;
}> = [
  { key: 'structuredOutputs', label: '结构化输出' },
  { key: 'toolCalling', label: '工具调用' },
  { key: 'streaming', label: '流式输出' },
  { key: 'multiTurn', label: '多轮上下文' },
  { key: 'chineseStable', label: '中文稳定性' },
];

const getReadinessColor = (readiness: AIProviderReadiness): string => {
  if (readiness === 'green') {
    return 'green';
  }
  if (readiness === 'yellow') {
    return 'orange';
  }
  return 'red';
};

const getReadinessLabel = (readiness: AIProviderReadiness): string => {
  if (readiness === 'green') {
    return '稳定';
  }
  if (readiness === 'yellow') {
    return '兼容';
  }
  return '不可用';
};

const getEndpointTierLabel = (
  tier: AIConnectionValidationResult['endpointTier'] | undefined,
): string | null => {
  if (tier === 'official') {
    return '官方渠道';
  }

  if (tier === 'gateway') {
    return '网关渠道';
  }

  if (tier === 'custom') {
    return '自定义渠道';
  }

  return null;
};

const getSurfaceLabel = (
  result: AIConnectionValidationResult,
): string => {
  if (isProviderFallbackSurface(result.providerPreset, result.surface)) {
    return '兼容回退链路';
  }

  return result.surface === 'responses'
    ? 'Responses 主链'
    : 'Chat Completions 主链';
};

const getCapabilityCheckMeta = (
  check: AIProviderCapabilityCheck | undefined,
  available: boolean,
): { color: string; suffix: string } => {
  if (!check) {
    return {
      color: available ? 'green' : 'default',
      suffix: available ? '可用' : '不可用',
    };
  }

  if (check.level === 'verified') {
    return {
      color: 'green',
      suffix: '已验证',
    };
  }

  if (check.level === 'inferred') {
    return {
      color: 'blue',
      suffix: '推定',
    };
  }

  if (check.level === 'preset') {
    return {
      color: 'default',
      suffix: '预设',
    };
  }

  if (check.level === 'unverified') {
    return {
      color: 'orange',
      suffix: '待验证',
    };
  }

  if (check.level === 'limited') {
    return {
      color: 'orange',
      suffix: '受限',
    };
  }

  return {
    color: 'default',
    suffix: '不支持',
  };
};

const renderCapabilityTags = (
  capabilities: AIProviderCapabilities,
  capabilityChecks?: AIConnectionValidationResult['capabilityChecks'],
) => (
  <Space wrap size={[8, 8]}>
    {CAPABILITY_LABELS.map((item) => {
      const check = capabilityChecks?.[item.key];
      const meta = getCapabilityCheckMeta(check, capabilities[item.key]);

      return (
        <Tag
          key={item.key}
          color={meta.color}
          title={check?.detail}
        >
          {`${item.label}：${meta.suffix}`}
        </Tag>
      );
    })}
  </Space>
);

const getValidationRecoveryHint = (
  validationResult: AIConnectionValidationResult | null | undefined,
): string | null => {
  const code = validationResult?.error?.code;

  if (!code) {
    return null;
  }

  if (code === 'unauthorized' || code === 'forbidden') {
    return '检查 API Key、Base URL 和 provider 是否匹配。';
  }

  if (code === 'timeout' || code === 'network') {
    return '检查网络或代理后重试。';
  }

  if (code === 'rate-limit') {
    return '稍后重试，或切换额度更充足的模型/渠道。';
  }

  if (code === 'bad-response') {
    return '检查 provider 是否返回了有效的模型列表。';
  }

  if (code === 'bad-request' || code === 'not-found') {
    return '检查 Base URL、模型名和 endpoint 路径。';
  }

  if (code === 'server-error') {
    return '稍后重新测试；持续失败再切换 provider。';
  }

  return '回到 AI 设置重新测试连接。';
};

const renderValidationEvidence = (
  validationResult: AIConnectionValidationResult,
) => (
  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
    <Space wrap size={[8, 8]}>
      {getEndpointTierLabel(validationResult.endpointTier) ? (
        <Tag color={validationResult.endpointTier === 'official' ? 'blue' : 'orange'}>
          {getEndpointTierLabel(validationResult.endpointTier)}
        </Tag>
      ) : null}
      <Tag color={getReadinessColor(validationResult.readiness)}>
        {getReadinessLabel(validationResult.readiness)}
      </Tag>
      <Tag color={isProviderFallbackSurface(validationResult.providerPreset, validationResult.surface) ? 'orange' : 'blue'}>
        {getSurfaceLabel(validationResult)}
      </Tag>
      {validationResult.endpointTier && validationResult.endpointTier !== 'official' ? (
        <Tag color="gold">
          仅依赖已验证项
        </Tag>
      ) : null}
    </Space>
    {renderCapabilityTags(
      validationResult.capabilities,
      validationResult.capabilityChecks,
    )}
    {validationResult.warnings?.length ? (
      <Space orientation="vertical" size={4} style={{ width: '100%' }}>
        {validationResult.warnings.map((warning) => (
          <Text key={warning} type="secondary">
            {warning}
          </Text>
        ))}
      </Space>
    ) : null}
  </Space>
);

const renderSharedDetails = ({
  providerLabel,
  hasKey,
  storageMode,
  baseUrl,
  model,
  lastValidatedAt,
  streamingEnabled,
  streamingAvailable,
  presetReadiness,
}: Pick<
  ProviderStatusBannerProps,
  | 'providerLabel'
  | 'hasKey'
  | 'storageMode'
  | 'baseUrl'
  | 'model'
  | 'lastValidatedAt'
  | 'streamingEnabled'
  | 'streamingAvailable'
  | 'presetReadiness'
>) => (
  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
    <Space wrap>
      <Tag color="blue">{providerLabel ?? '自定义 Provider'}</Tag>
      <Tag color={hasKey ? 'green' : 'default'}>
        {hasKey ? 'API Key 已就绪' : 'API Key 缺失'}
      </Tag>
      <Tag color={storageMode === 'session-only' ? 'orange' : 'default'}>
        {storageMode === 'session-only' ? '仅会话保存' : '安全存储'}
      </Tag>
      {presetReadiness ? (
        <Tag color={getReadinessColor(presetReadiness)}>
          {presetReadiness === 'green' ? '稳定档' : presetReadiness === 'yellow' ? '兼容档' : '不可用'}
        </Tag>
      ) : null}
      {streamingEnabled ? (
        <Tag color={streamingAvailable ? 'green' : 'orange'}>
          {streamingAvailable ? '流式解析开启' : '流式解析不可用'}
        </Tag>
      ) : (
        <Tag>流式解析关闭</Tag>
      )}
    </Space>
    <Text>Base URL: {baseUrl ?? '未配置'}</Text>
    <Text>模型: {model ?? '未配置'}</Text>
    <Text>最近验证: {lastValidatedAt ?? '尚未验证'}</Text>
  </Space>
);

const ProviderStatusBanner: React.FC<ProviderStatusBannerProps> = ({
  configured,
  providerLabel,
  baseUrl,
  model,
  lastValidatedAt,
  streamingEnabled,
  streamingAvailable,
  hasKey,
  storageMode,
  validationResult,
  validationMatchesCurrentConfig = true,
  validationDriftLabels = [],
  presetReadiness,
  onOpenSettings,
}) => {
  if (!configured) {
    return (
      <Alert
        data-testid="ai-provider-banner-unconfigured"
        type="warning"
        showIcon
        title="当前设备还没有完成 AI 接入"
        description={(
          <Space orientation="vertical" size={8}>
            <Text>先补齐 provider、Base URL、模型和 API Key。</Text>
            <div>
              <Button type="primary" onClick={onOpenSettings}>
                打开 AI 设置
              </Button>
            </div>
          </Space>
        )}
      />
    );
  }

  const bannerFooter = (
    <div>
      <Button onClick={onOpenSettings}>
        调整 AI 设置
      </Button>
    </div>
  );

  if (!validationResult) {
    return (
      <Alert
        data-testid="ai-provider-banner-unvalidated"
        type="warning"
        showIcon
        title="当前配置尚未验证"
        description={(
          <Space orientation="vertical" size={8} style={{ width: '100%' }}>
            <Text>先测试连接，再开始解析。</Text>
            {renderSharedDetails({
              providerLabel,
              hasKey,
              storageMode,
              baseUrl,
              model,
              lastValidatedAt,
              streamingEnabled,
              streamingAvailable,
              presetReadiness,
            })}
            {bannerFooter}
          </Space>
        )}
      />
    );
  }

  if (!validationMatchesCurrentConfig) {
    return (
      <Alert
        data-testid="ai-provider-banner-stale"
        type="warning"
        showIcon
        title="当前配置与最近一次验证结果不一致"
        description={(
          <Space orientation="vertical" size={8} style={{ width: '100%' }}>
            <Text>配置已变更，请重新测试连接。</Text>
            {validationDriftLabels.length > 0 ? (
              <Text>{`已变化项：${validationDriftLabels.join('、')}`}</Text>
            ) : null}
            {renderSharedDetails({
              providerLabel,
              hasKey,
              storageMode,
              baseUrl,
              model,
              lastValidatedAt: validationResult.testedAt,
              streamingEnabled,
              streamingAvailable,
              presetReadiness,
            })}
            {renderValidationEvidence(validationResult)}
            {bannerFooter}
          </Space>
        )}
      />
    );
  }

  if (!validationResult.ok) {
    const recoveryHint = getValidationRecoveryHint(validationResult);

    return (
      <Alert
        data-testid="ai-provider-banner-invalid"
        type="error"
        showIcon
        title="最近一次连接测试失败"
        description={(
          <Space orientation="vertical" size={8} style={{ width: '100%' }}>
            <Text>{validationResult.error?.message ?? validationResult.message}</Text>
            {recoveryHint ? (
              <Text>{recoveryHint}</Text>
            ) : null}
            {renderSharedDetails({
              providerLabel,
              hasKey,
              storageMode,
              baseUrl,
              model,
              lastValidatedAt: validationResult.testedAt,
              streamingEnabled,
              streamingAvailable,
              presetReadiness,
            })}
            {renderValidationEvidence(validationResult)}
            {bannerFooter}
          </Space>
        )}
      />
    );
  }

  if (validationResult.readiness === 'yellow') {
    return (
      <Alert
        data-testid="ai-provider-banner-limited"
        type="warning"
        showIcon
        title="当前连接可用，但能力受限"
        description={(
          <Space orientation="vertical" size={8} style={{ width: '100%' }}>
            <Text>
              {isProviderFallbackSurface(validationResult.providerPreset, validationResult.surface)
                ? '当前可用，但部分能力受限。'
                : validationResult.message}
            </Text>
            {renderSharedDetails({
              providerLabel,
              hasKey,
              storageMode,
              baseUrl,
              model,
              lastValidatedAt: validationResult.testedAt,
              streamingEnabled,
              streamingAvailable,
              presetReadiness,
            })}
            {renderValidationEvidence(validationResult)}
            {bannerFooter}
          </Space>
        )}
      />
    );
  }

  return (
    <Alert
      data-testid="ai-provider-banner-ready"
      type="success"
      showIcon
      title="当前设备已接入 AI 助手"
      description={(
        <Space orientation="vertical" size={8} style={{ width: '100%' }}>
          <Text>连接测试已通过，可直接解析。</Text>
          {renderSharedDetails({
            providerLabel,
            hasKey,
            storageMode,
            baseUrl,
            model,
            lastValidatedAt: validationResult.testedAt,
            streamingEnabled,
            streamingAvailable,
            presetReadiness,
          })}
          {renderValidationEvidence(validationResult)}
          {bannerFooter}
        </Space>
      )}
    />
  );
};

export default ProviderStatusBanner;

import React from 'react';
import { Alert, Button, Form, Input, Select, Space, Switch, Tag, Typography } from 'antd';
import type { FormInstance } from 'antd';
import type {
  AIConnectionValidationResult,
  AIProviderCapabilityCheck,
  AIProviderCapabilities,
  AIProviderPreset,
  AISecretStatus,
} from '../../shared/ai/providerTypes';
import {
  AI_PROVIDER_PRESETS,
  getAIProviderPreset,
} from '../../shared/ai/providerPresets';
import { resolveAIEndpointProfile } from '../../shared/ai/endpointProfile';

const { Title, Paragraph, Text } = Typography;

interface UserOptionsAiTabProps {
  form: FormInstance;
  sectionTitleStyle: React.CSSProperties;
  aiSecretStatus: AISecretStatus | null;
  aiSecretLoading: boolean;
  aiKeyDraft: string;
  aiValidationLoading: boolean;
  aiValidationResult: AIConnectionValidationResult | null;
  onAiKeyDraftChange: (value: string) => void;
  onSaveAiApiKey: () => void;
  onClearAiApiKey: () => void;
  onValidateAiConnection: () => void;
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

const getSecretStatusAlert = (status: AISecretStatus | null) => {
  if (!status) {
    return {
      type: 'warning' as const,
      message: '无法读取本机 AI 密钥状态',
      description: '保存 API Key 前，请先确认桌面端预加载桥接已正常工作。',
    };
  }

  if (status.storageMode === 'safe-storage') {
    return status.hasKey
      ? {
          type: 'success' as const,
          message: 'API Key 已保存在本机安全存储中',
          description: '密钥不会进入 lowdb、同步链路或导出文件。',
        }
      : {
          type: 'info' as const,
          message: '当前设备尚未保存 API Key',
          description: '保存后只在这台设备可用，不会同步到其他设备。',
        };
  }

  return status.hasKey
    ? {
        type: 'warning' as const,
        message: '当前环境只能会话内保存 API Key',
        description: '重启应用后需要重新填写 API Key。',
      }
    : {
        type: 'warning' as const,
        message: '当前环境不支持持久化安全存储',
        description: '你仍可临时使用 API Key，但它只在本次启动会话内有效。',
      };
};

const getReadinessColor = (readiness: 'green' | 'yellow' | 'red'): string => {
  if (readiness === 'green') {
    return 'green';
  }
  if (readiness === 'yellow') {
    return 'orange';
  }
  return 'red';
};

const getReadinessLabel = (readiness: 'green' | 'yellow' | 'red'): string => {
  if (readiness === 'green') {
    return '稳定';
  }
  if (readiness === 'yellow') {
    return '兼容';
  }
  return '不可用';
};

const buildPreviewCapabilityChecks = (
  capabilities: AIProviderCapabilities,
  endpointTier: AIConnectionValidationResult['endpointTier'] | undefined,
): AIConnectionValidationResult['capabilityChecks'] => {
  const isOfficial = endpointTier === 'official';
  const supportedDetail = isOfficial
    ? '当前按 provider preset 预览，仍需完成连接测试后再确认真实能力。'
    : '当前属于网关/自定义兼容渠道，能力需要先通过连接测试验证。';

  return {
    structuredOutputs: capabilities.structuredOutputs
      ? {
          available: isOfficial,
          level: isOfficial ? 'preset' : 'unverified',
          detail: supportedDetail,
        }
      : {
          available: false,
          level: 'unsupported',
          detail: '当前 provider preset 不宣称支持严格结构化输出',
        },
    toolCalling: capabilities.toolCalling
      ? {
          available: isOfficial,
          level: isOfficial ? 'preset' : 'unverified',
          detail: supportedDetail,
        }
      : {
          available: false,
          level: 'unsupported',
          detail: '当前 provider preset 不宣称支持工具调用',
        },
    streaming: capabilities.streaming
      ? {
          available: isOfficial,
          level: isOfficial ? 'preset' : 'unverified',
          detail: supportedDetail,
        }
      : {
          available: false,
          level: 'unsupported',
          detail: '当前 provider preset 不宣称支持流式输出',
        },
    multiTurn: capabilities.multiTurn
      ? {
          available: isOfficial,
          level: isOfficial ? 'preset' : 'unverified',
          detail: supportedDetail,
        }
      : {
          available: false,
          level: 'unsupported',
          detail: '当前 provider preset 不宣称支持多轮上下文',
        },
    chineseStable: capabilities.chineseStable
      ? {
          available: isOfficial,
          level: isOfficial ? 'preset' : 'unverified',
          detail: supportedDetail,
        }
      : {
          available: false,
          level: 'unsupported',
          detail: '当前 provider preset 不宣称支持中文稳定性',
        },
  };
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

const getEndpointTierDetail = (
  tier: AIConnectionValidationResult['endpointTier'] | undefined,
): string => {
  if (tier === 'official') {
    return '按所选 provider 的官方 endpoint 处理，可以把最近一次验证结果当成当前主判断。';
  }

  if (tier === 'gateway') {
    return '当前经由网关或中转渠道接入，能连通不等于所有能力都稳定可用。';
  }

  if (tier === 'custom') {
    return '当前按自定义 OpenAI 兼容 endpoint 处理，只建议依赖明确验证过的能力。';
  }

  return '当前还无法判断这条 endpoint 的接入层级。';
};

const getCapabilityEvidenceLabel = (
  check: AIProviderCapabilityCheck | undefined,
): string => {
  if (!check) {
    return '未说明';
  }

  if (check.level === 'verified' || check.level === 'inferred') {
    return '最近测试';
  }

  if (check.level === 'preset') {
    return '预设能力';
  }

  if (check.level === 'unverified') {
    return '待验证';
  }

  if (check.level === 'limited') {
    return '受限链路';
  }

  return '不支持';
};

const getCapabilityExecutionHint = (
  capabilityKey: keyof AIProviderCapabilities,
  check: AIProviderCapabilityCheck | undefined,
  endpointTier: AIConnectionValidationResult['endpointTier'] | undefined,
): string => {
  if (!check) {
    return '请先完成连接测试，再判断这项能力是否适合依赖。';
  }

  if (check.level === 'verified') {
    return '这项能力已经过本地探测，可以按当前链路使用。';
  }

  if (check.level === 'inferred') {
    return '当前按主链能力推定可用，正式依赖前仍建议按真实场景复核。';
  }

  if (check.level === 'preset') {
    return endpointTier === 'official'
      ? '当前只来自 provider 预设声明，尚未单独做这一项探测。'
      : '当前只来自 provider 预设声明，网关/自定义渠道下不要把它当成稳定保证。';
  }

  if (check.level === 'unverified') {
    return '这项能力还没有被当前 endpoint 证明过，先做连接测试。';
  }

  if (check.level === 'limited') {
    if (capabilityKey === 'structuredOutputs' || capabilityKey === 'toolCalling') {
      return '当前链路不适合直接依赖严格结构化输出或工具调用。';
    }

    return '当前链路对这项能力只按受限处理。';
  }

  return '当前 provider 预设不宣称支持这项能力。';
};

const getCapabilityLineDescription = (
  capabilityKey: keyof AIProviderCapabilities,
  check: AIProviderCapabilityCheck | undefined,
  endpointTier: AIConnectionValidationResult['endpointTier'] | undefined,
): string => {
  const detail = check?.detail?.trim();
  if (detail) {
    return detail;
  }

  return getCapabilityExecutionHint(capabilityKey, check, endpointTier);
};

const getReadinessExecutionSummary = (options: {
  validationResult: AIConnectionValidationResult | null;
  endpointTier: AIConnectionValidationResult['endpointTier'] | undefined;
  readiness: 'green' | 'yellow' | 'red';
}): {
  label: string;
  detail: string;
} => {
  if (!options.validationResult) {
    return {
      label: '先完成连接测试',
      detail: options.endpointTier === 'official'
        ? '当前展示的大部分能力还只是 provider 预设，不应直接当成真实可用性结论。'
        : '当前属于网关或自定义渠道，未测试前只应把这些信息当成预览，不要直接依赖。',
    };
  }

  if (!options.validationResult.ok || options.readiness === 'red') {
    return {
      label: '当前不建议直接投入使用',
      detail: '先修正 API Key、Base URL 或模型，再重新测试连接；在红灯状态下不要继续依赖解析和写入。',
    };
  }

  if (options.readiness === 'yellow') {
    return {
      label: '可以连通，但应只依赖已验证项',
      detail: options.endpointTier === 'official'
        ? '当前链路存在兼容回退或能力限制，结构化输出与工具调用需要格外保守。'
        : '当前通过的是网关或自定义兼容链路，优先使用最近测试明确证明过的能力。',
    };
  }

  return {
    label: '可以按当前基线接入',
    detail: '当前 provider、endpoint 与模型已经通过最近一次验证，可继续使用 AI 解析与候选确认流程。',
  };
};

const buildValidationAlert = (
  result: AIConnectionValidationResult | null,
): {
  type: 'warning' | 'error' | 'success';
  title: string;
  description: string;
} => {
  if (!result) {
    return {
      type: 'warning',
      title: '当前配置尚未验证',
      description: '修改 Provider、Base URL 或模型后，需要重新测试连接再保存。',
    };
  }

  if (!result.ok) {
    return {
      type: 'error',
      title: '最近一次连接测试失败',
      description: result.error?.message ?? result.message,
    };
  }

  if (result.readiness === 'yellow') {
    return {
      type: 'warning',
      title: '连接可用，但当前接入能力受限',
      description:
        result.surface === 'chat-completions'
          ? '当前 endpoint 通过兼容回退工作，结构化输出和工具调用能力会更弱。'
          : result.message,
    };
  }

  return {
    type: 'success',
    title: '最近一次连接测试已通过',
    description: result.message,
  };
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
    {CAPABILITY_LABELS.map((item) => (
      (() => {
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
      })()
    ))}
  </Space>
);

const renderCapabilityBreakdown = (
  capabilities: AIProviderCapabilities,
  capabilityChecks: AIConnectionValidationResult['capabilityChecks'] | undefined,
  endpointTier: AIConnectionValidationResult['endpointTier'] | undefined,
) => (
  <div
    style={{
      border: '1px solid var(--color-border, rgba(5, 5, 5, 0.06))',
      borderRadius: 12,
      padding: 12,
      background: 'var(--color-bg-container, #fff)',
    }}
  >
    <Space orientation="vertical" size={10} style={{ width: '100%' }}>
      {CAPABILITY_LABELS.map((item) => {
        const check = capabilityChecks?.[item.key];
        const meta = getCapabilityCheckMeta(check, capabilities[item.key]);
        const evidenceLabel = getCapabilityEvidenceLabel(check);
        const description = getCapabilityLineDescription(item.key, check, endpointTier);

        return (
          <div key={item.key}>
            <Space wrap size={[8, 8]} style={{ width: '100%' }}>
              <Text strong>{item.label}</Text>
              <Tag color={meta.color}>{meta.suffix}</Tag>
              <Tag>{`依据：${evidenceLabel}`}</Tag>
            </Space>
            <Text type="secondary">{description}</Text>
          </div>
        );
      })}
    </Space>
  </div>
);

const UserOptionsAiTab: React.FC<UserOptionsAiTabProps> = ({
  form,
  sectionTitleStyle,
  aiSecretStatus,
  aiSecretLoading,
  aiKeyDraft,
  aiValidationLoading,
  aiValidationResult,
  onAiKeyDraftChange,
  onSaveAiApiKey,
  onClearAiApiKey,
  onValidateAiConnection,
}) => {
  const providerPreset = Form.useWatch('aiProviderPreset', form) as AIProviderPreset | undefined;
  const baseUrlPreview = Form.useWatch('aiBaseUrl', form) as string | undefined;
  const selectedPreset = getAIProviderPreset(providerPreset ?? 'openai');
  const endpointPreview = resolveAIEndpointProfile(
    providerPreset ?? 'openai',
    baseUrlPreview,
  );
  const secretStatusAlert = getSecretStatusAlert(aiSecretStatus);
  const validationAlert = buildValidationAlert(aiValidationResult);
  const displayedCapabilities = aiValidationResult?.capabilities ?? selectedPreset?.capabilities;
  const displayedEndpointTier = aiValidationResult?.endpointTier ?? endpointPreview.endpointTier;
  const displayedCapabilityChecks = aiValidationResult?.capabilityChecks
    ?? (
      displayedCapabilities
        ? buildPreviewCapabilityChecks(displayedCapabilities, displayedEndpointTier)
        : undefined
    );
  const displayedWarnings = aiValidationResult?.warnings ?? endpointPreview.warnings;
  const displayedReadiness = aiValidationResult?.readiness
    ?? (displayedEndpointTier === 'official' ? selectedPreset?.readiness ?? 'yellow' : 'yellow');
  const readinessSummary = getReadinessExecutionSummary({
    validationResult: aiValidationResult,
    endpointTier: displayedEndpointTier,
    readiness: displayedReadiness,
  });

  const handleProviderChange = (nextPresetId: AIProviderPreset) => {
    const previousPreset = getAIProviderPreset(
      (form.getFieldValue('aiProviderPreset') as AIProviderPreset | undefined) ?? 'openai',
    );
    const nextPreset = getAIProviderPreset(nextPresetId);
    const currentBaseUrl = form.getFieldValue('aiBaseUrl') as string | undefined;
    const currentModel = form.getFieldValue('aiModel') as string | undefined;

    const nextValues: Record<string, string | AIProviderPreset | undefined> = {
      aiProviderPreset: nextPresetId,
    };

    if (!currentBaseUrl || currentBaseUrl === previousPreset?.defaultBaseUrl) {
      nextValues.aiBaseUrl = nextPreset?.defaultBaseUrl;
    }

    if (!currentModel || currentModel === previousPreset?.modelPlaceholder) {
      nextValues.aiModel = nextPreset?.modelPlaceholder;
    }

    form.setFieldsValue(nextValues);
  };

  return (
    <Form form={form} layout="vertical">
      <Title level={4} style={sectionTitleStyle}>AI 助手</Title>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 20 }}
        title="AI 先做整理和分发，不直接接管你的数据"
        description="这里配置的是当前设备的模型接入方式。API Key 只保存在本机，不进同步、不进导出，AI 页面会直接复用这里的 provider 和 model。"
      />

      <Form.Item
        name="aiProviderPreset"
        label="Provider 预设"
        rules={[{ required: true, message: '请选择 AI provider' }]}
      >
        <Select
          placeholder="选择要接入的模型服务"
          onChange={handleProviderChange}
          options={AI_PROVIDER_PRESETS.map((preset) => ({
            value: preset.id,
            label: preset.label,
          }))}
        />
      </Form.Item>

      {selectedPreset ? (
        <Alert
          type={displayedReadiness === 'green' ? 'info' : 'warning'}
          showIcon
          style={{ marginBottom: 16 }}
          title={selectedPreset.label}
          description={(
            <Space orientation="vertical" size={10} style={{ width: '100%' }}>
              <Text>{selectedPreset.description}</Text>
              <Space wrap size={[8, 8]}>
                <Tag color={getReadinessColor(displayedReadiness)}>
                  {getReadinessLabel(displayedReadiness)}
                </Tag>
                {getEndpointTierLabel(displayedEndpointTier) ? (
                  <Tag color={displayedEndpointTier === 'official' ? 'blue' : 'orange'}>
                    {getEndpointTierLabel(displayedEndpointTier)}
                  </Tag>
                ) : null}
                <Tag color={selectedPreset.allowChatCompletionsFallback ? 'orange' : 'blue'}>
                  {selectedPreset.allowChatCompletionsFallback ? '允许回退' : '原生链路'}
                </Tag>
                {displayedEndpointTier && displayedEndpointTier !== 'official' ? (
                  <Tag color="gold">
                    仅依赖已验证项
                  </Tag>
                ) : null}
              </Space>
              {displayedCapabilities
                ? renderCapabilityTags(displayedCapabilities, displayedCapabilityChecks)
                : null}
              <div
                style={{
                  border: '1px solid var(--color-border, rgba(5, 5, 5, 0.06))',
                  borderRadius: 12,
                  padding: 12,
                  background: 'var(--color-bg-layout, rgba(0, 0, 0, 0.02))',
                }}
              >
                <Space orientation="vertical" size={6} style={{ width: '100%' }}>
                  <Text strong>执行判断</Text>
                  <Text>{`渠道判断：${getEndpointTierLabel(displayedEndpointTier) ?? '未识别'}`}</Text>
                  <Text type="secondary">{getEndpointTierDetail(displayedEndpointTier)}</Text>
                  <Text>{`当前建议：${readinessSummary.label}`}</Text>
                  <Text type="secondary">{readinessSummary.detail}</Text>
                </Space>
              </div>
              {displayedCapabilities
                ? renderCapabilityBreakdown(
                  displayedCapabilities,
                  displayedCapabilityChecks,
                  displayedEndpointTier,
                )
                : null}
              {displayedWarnings.length > 0 ? (
                <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                  {displayedWarnings.map((warning) => (
                    <Text key={warning} type="secondary">
                      {warning}
                    </Text>
                  ))}
                </Space>
              ) : null}
            </Space>
          )}
        />
      ) : null}

      <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
        <Form.Item
          name="aiBaseUrl"
          label="Base URL"
          style={{ flex: '1 1 320px' }}
        >
          <Input
            aria-label="AI Base URL"
            placeholder={selectedPreset?.defaultBaseUrl ?? 'https://api.example.com/v1'}
          />
        </Form.Item>
        <Form.Item
          name="aiModel"
          label="模型"
          style={{ flex: '1 1 260px' }}
        >
          <Input
            aria-label="AI Model"
            placeholder={selectedPreset?.modelPlaceholder ?? 'your-model-name'}
          />
        </Form.Item>
      </div>

      <Form.Item
        name="aiEnableStreaming"
        label="启用流式输出"
        valuePropName="checked"
        extra="开启后，AI 解析会优先走流式请求链路；候选结果仍会在本轮解析完成后统一展示。"
      >
        <Switch
          aria-label="启用流式输出"
          checkedChildren="开启"
          unCheckedChildren="关闭"
        />
      </Form.Item>

      <Form.Item
        name="aiAllowWellnessWrites"
        label="允许 AI 写入健康记录"
        valuePropName="checked"
        extra="关闭后，AI 页面里的睡眠、饮食、饮水只保留候选预览和人工校正，不会直接写入正式记录。"
      >
        <Switch
          aria-label="允许 AI 写入健康记录"
          checkedChildren="开启"
          unCheckedChildren="关闭"
        />
      </Form.Item>

      <Alert
        type={secretStatusAlert.type}
        showIcon
        style={{ marginBottom: 16 }}
        title={secretStatusAlert.message}
        description={secretStatusAlert.description}
      />

      <Form.Item
        label={<label htmlFor="ai-api-key-input">API Key</label>}
        style={{ marginBottom: 12 }}
      >
        <Input.Password
          id="ai-api-key-input"
          placeholder="输入当前设备使用的 API Key"
          value={aiKeyDraft}
          onChange={(event) => onAiKeyDraftChange(event.target.value)}
        />
      </Form.Item>

      <Space wrap size={12}>
        <Button
          aria-label="测试连接"
          data-testid="ai-settings-validate-connection"
          onClick={onValidateAiConnection}
          loading={aiValidationLoading}
        >
          测试连接
        </Button>
        <Button
          type="primary"
          aria-label="保存 API Key"
          data-testid="ai-settings-save-api-key"
          onClick={onSaveAiApiKey}
          loading={aiSecretLoading}
        >
          保存 API Key
        </Button>
        <Button
          danger
          aria-label="清除 API Key"
          data-testid="ai-settings-clear-api-key"
          onClick={onClearAiApiKey}
          disabled={aiSecretLoading || !aiSecretStatus?.hasKey}
        >
          清除 API Key
        </Button>
      </Space>

      <Alert
        type={validationAlert.type}
        showIcon
        style={{ marginTop: 16, marginBottom: 0 }}
        title={validationAlert.title}
        description={(
          <Space orientation="vertical" size={8} style={{ width: '100%' }}>
            <Text>{validationAlert.description}</Text>
            {aiValidationResult ? (
              <>
                <Space wrap size={[8, 8]}>
                  {getEndpointTierLabel(aiValidationResult.endpointTier) ? (
                    <Tag color={aiValidationResult.endpointTier === 'official' ? 'blue' : 'orange'}>
                      {getEndpointTierLabel(aiValidationResult.endpointTier)}
                    </Tag>
                  ) : null}
                  <Tag color={getReadinessColor(aiValidationResult.readiness)}>
                    {getReadinessLabel(aiValidationResult.readiness)}
                  </Tag>
                  {aiValidationResult.endpointTier && aiValidationResult.endpointTier !== 'official' ? (
                    <Tag color="gold">
                      仅依赖已验证项
                    </Tag>
                  ) : null}
                </Space>
                {renderCapabilityTags(
                  aiValidationResult.capabilities,
                  aiValidationResult.capabilityChecks,
                )}
                <div
                  style={{
                    border: '1px solid var(--color-border, rgba(5, 5, 5, 0.06))',
                    borderRadius: 12,
                    padding: 12,
                    background: 'var(--color-bg-layout, rgba(0, 0, 0, 0.02))',
                  }}
                >
                  <Space orientation="vertical" size={6} style={{ width: '100%' }}>
                    <Text strong>验证后的执行判断</Text>
                    <Text>{`渠道判断：${getEndpointTierLabel(aiValidationResult.endpointTier) ?? '未识别'}`}</Text>
                    <Text type="secondary">{getEndpointTierDetail(aiValidationResult.endpointTier)}</Text>
                    <Text>{`当前建议：${getReadinessExecutionSummary({
                      validationResult: aiValidationResult,
                      endpointTier: aiValidationResult.endpointTier,
                      readiness: aiValidationResult.readiness,
                    }).label}`}</Text>
                    <Text type="secondary">{getReadinessExecutionSummary({
                      validationResult: aiValidationResult,
                      endpointTier: aiValidationResult.endpointTier,
                      readiness: aiValidationResult.readiness,
                    }).detail}</Text>
                  </Space>
                </div>
                {renderCapabilityBreakdown(
                  aiValidationResult.capabilities,
                  aiValidationResult.capabilityChecks,
                  aiValidationResult.endpointTier,
                )}
                <Text>最近测试时间：{aiValidationResult.testedAt}</Text>
                <Text>归一化 Base URL：{aiValidationResult.normalizedBaseUrl || '未识别'}</Text>
                <Text>归一化模型：{aiValidationResult.normalizedModel || '未识别'}</Text>
                {aiValidationResult.warnings?.length ? (
                  <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                    {aiValidationResult.warnings.map((warning) => (
                      <Text key={warning} type="secondary">
                        {warning}
                      </Text>
                    ))}
                  </Space>
                ) : null}
              </>
            ) : null}
          </Space>
        )}
      />

      <Paragraph type="secondary" style={{ marginTop: 16, marginBottom: 0 }}>
        <Text strong>说明：</Text>
        AI 配置属于当前设备本地设置。换电脑、换账号或换 endpoint 后，都需要分别配置和验证。
      </Paragraph>
    </Form>
  );
};

export default UserOptionsAiTab;

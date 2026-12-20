import React, { Suspense, useState } from 'react';
import { AutoComplete, Form, Select, Space, Typography } from 'antd';
import type { FormInstance } from 'antd';
import { DSButton, DSGhostButton, DSInput, DSSwitch, FigmaIcon } from '../design-system';
import ExternalAgentStatusPanel from './ExternalAgentStatusPanel';

const ExternalAgentHubModal = React.lazy(() => import('./ExternalAgentHubModal'));
import type {
  AIConnectionValidationResult,
  AIModelDiscoveryResult,
  AIProviderPreset,
  AISecretStatus,
} from '../../shared/ai/providerTypes';
import {
  AI_PROVIDER_PRESETS,
  getAIProviderPreset,
} from '../../shared/ai/providerPresets';
import { resolveAIEndpointProfile } from '../../shared/ai/endpointProfile';
import { toAppUserFriendlyError, toSettingsUserFriendlyWarning } from '../../shared/userFacingErrors';
import { paperFloatingPanelClassNames } from '../paper';

const { Title, Text } = Typography;

interface UserOptionsAiTabProps {
  form: FormInstance;
  sectionTitleStyle: React.CSSProperties;
  aiSecretStatus: AISecretStatus | null;
  aiKeyDraft: string;
  aiValidationLoading: boolean;
  aiValidationResult: AIConnectionValidationResult | null;
  aiModelDiscoveryLoading: boolean;
  aiModelDiscoveryResult: AIModelDiscoveryResult | null;
  aiWebSearchKeyStatus: boolean | null;
  aiWebSearchKeyDraft: string;
  aiWebSearchKeySaving: boolean;
  showWebSearchKey: boolean;
  onAiKeyDraftChange: (value: string) => void;
  onValidateAiConnection: () => void;
  onAiProviderPresetChange: (
    nextPresetId: AIProviderPreset,
    nextBaseUrl?: string,
  ) => void;
  onAiBaseUrlCommit: () => void;
  onAiKeyBlur: () => void;
  onAiKeyPressEnter: () => void;
  onAiWebSearchKeyDraftChange: (value: string) => void;
  onToggleShowWebSearchKey: () => void;
  onSaveWebSearchKey: () => void;
  onClearWebSearchKey: () => void;
}

const PROVIDER_DISPLAY_META: Record<AIProviderPreset, { primary: string; secondary: string }> = {
  openai: { primary: 'OpenAI', secondary: 'OpenAI' },
  'azure-openai': { primary: 'Azure OpenAI', secondary: 'Azure OpenAI' },
  deepseek: { primary: '深度求索', secondary: 'DeepSeek' },
  'dashscope-qwen': { primary: '通义千问', secondary: 'Qwen / DashScope' },
  'gemini-openai': { primary: 'Gemini', secondary: 'Gemini OpenAI' },
  'moonshot-kimi': { primary: 'Kimi', secondary: 'Moonshot' },
  siliconflow: { primary: '硅基流动', secondary: 'SiliconFlow' },
  zhipu: { primary: '智谱', secondary: 'Zhipu / GLM' },
  'new-api': { primary: '中转接口', secondary: 'New API' },
  'custom-openai-compatible': { primary: '自定义兼容接口', secondary: 'OpenAI Compatible' },
};

const PROVIDER_OPTION_ORDER: readonly AIProviderPreset[] = [
  'deepseek',
  'dashscope-qwen',
  'moonshot-kimi',
  'siliconflow',
  'zhipu',
  'openai',
  'azure-openai',
  'gemini-openai',
  'new-api',
  'custom-openai-compatible',
];

const renderProviderSelectedLabel = (providerPreset: AIProviderPreset): React.ReactNode => {
  const displayMeta = PROVIDER_DISPLAY_META[providerPreset];
  if (!displayMeta) {
    return providerPreset;
  }
  const preset = getAIProviderPreset(providerPreset);
  return (
    <Space size={8} align="center" style={{ minWidth: 0 }}>
      {preset?.logoSrc ? (
        <img
          src={preset.logoSrc}
          alt=""
          width={16}
          height={16}
          style={{ display: 'block', flexShrink: 0, borderRadius: 4 }}
        />
      ) : (
        <span
          aria-hidden="true"
          style={{
            width: 16,
            height: 16,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 4,
            background: 'var(--lm-ds-fill-1)',
            color: 'var(--lm-ds-label-secondary)',
            fontSize: 8,
            fontWeight: 600,
            flexShrink: 0,
          }}
        >
          {preset?.logoText ?? displayMeta.primary.slice(0, 2).toUpperCase()}
        </span>
      )}
      <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {displayMeta.primary}
      </span>
    </Space>
  );
};

const renderProviderLabel = (providerPreset: AIProviderPreset): React.ReactNode => {
  const displayMeta = PROVIDER_DISPLAY_META[providerPreset];
  const preset = getAIProviderPreset(providerPreset);
  return (
    <Space size={10} align="center">
      {preset?.logoSrc ? (
        <img
          src={preset.logoSrc}
          alt={preset.logoAlt ?? `${displayMeta.primary} logo`}
          width={20}
          height={20}
          style={{ display: 'block', flexShrink: 0, borderRadius: 6 }}
        />
      ) : (
        <span
          aria-label={preset?.logoAlt ?? `${displayMeta.primary} text badge`}
          style={{
            width: 20,
            height: 20,
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: 6,
            background: 'var(--lm-ds-fill-1)',
            color: 'var(--lm-ds-label-secondary)',
            fontSize: 9,
            fontWeight: 600,
            flexShrink: 0,
            letterSpacing: 0.2,
          }}
        >
          {preset?.logoText ?? displayMeta.primary.slice(0, 2).toUpperCase()}
        </span>
      )}
      <Space orientation="vertical" size={0} style={{ lineHeight: 1.15 }}>
        <span>{displayMeta.primary}</span>
        <Text type="secondary">{displayMeta.secondary}</Text>
      </Space>
    </Space>
  );
};

const getSecretStatusLine = (
  status: AISecretStatus | null,
): { type: 'secondary' | 'success' | 'warning'; text: string } => {
  if (!status) {
    return {
      type: 'warning',
      text: '无法读取本机 API Key 状态。',
    };
  }

  if (status.storageMode === 'safe-storage') {
    return status.hasKey
      ? {
          type: 'success',
          text: 'API Key 已保存在本机安全存储。',
        }
      : {
          type: 'secondary',
          text: '当前设备尚未保存 API Key。',
        };
  }

  return status.hasKey
    ? {
        type: 'warning',
        text: '当前环境仅在打开软件期间临时保存 API Key，关闭后需要重新填写。',
      }
    : {
        type: 'warning',
        text: '当前环境不支持长期安全保存密钥。',
      };
};

const getValidationStatusLine = (
  result: AIConnectionValidationResult | null,
): { type: 'secondary' | 'success' | 'warning' | 'danger'; text: string } => {
  if (!result) {
    return {
      type: 'secondary',
      text: '当前配置尚未验证。',
    };
  }

  if (!result.ok) {
    return {
      type: 'danger',
      text: toAppUserFriendlyError(result.error?.message ?? result.message, '连接失败，请核对配置后重试。'),
    };
  }

  if (result.readiness === 'yellow') {
    return {
      type: 'warning',
      text: toAppUserFriendlyError(result.message, result.message),
    };
  }

  return {
    type: 'success',
    text: toAppUserFriendlyError(result.message, result.message),
  };
};

const getValidationStatusMeta = (
  result: AIConnectionValidationResult | null,
): { icon: React.ReactNode; label: string; color: string; background: string } => {
  if (!result) {
    return {
      icon: <FigmaIcon name="question-circle-filled" size={14} />,
      label: '未验证',
      color: 'var(--lm-ds-label-secondary)',
      background: 'var(--lm-ds-fill-2)',
    };
  }

  if (!result.ok) {
    return {
      icon: <FigmaIcon name="close-circle-filled" size={14} />,
      label: '连接失败',
      color: 'var(--lm-ds-error-on-bg)',
      background: 'var(--lm-ds-error-bg)',
    };
  }

  if (result.readiness === 'yellow') {
    return {
      icon: <FigmaIcon name="exclamation-circle-filled" size={14} />,
      label: '需要注意',
      color: 'var(--lm-ds-warning-on-bg)',
      background: 'var(--lm-ds-warning-bg)',
    };
  }

  return {
    icon: <FigmaIcon name="check-circle-filled" size={14} />,
    label: '连接正常',
    color: 'var(--lm-ds-success-on-bg)',
    background: 'var(--lm-ds-success-bg)',
  };
};

const getModelDiscoveryLine = (
  loading: boolean,
  result: AIModelDiscoveryResult | null,
): { type: 'secondary' | 'success' | 'warning' | 'danger'; text: string } | null => {
  if (loading) {
    return {
      type: 'secondary',
      text: '正在获取模型列表...',
    };
  }

  if (!result) {
    return null;
  }

  if (!result.ok) {
    return {
      type: 'warning',
      text: `${toAppUserFriendlyError(result.error?.message ?? result.message, '获取模型列表失败')}，可继续手动填写。`,
    };
  }

  if (result.models.length === 0) {
    return {
      type: 'warning',
      text: result.message,
    };
  }

  return {
    type: 'success',
    text: result.message,
  };
};

const getProviderModelHint = (
  providerPreset: AIProviderPreset | undefined,
): string | null => {
  switch (providerPreset) {
    case 'moonshot-kimi':
      return '建议优先选择响应更快的 Kimi 模型；长文本整理对慢思考模型更耗时。';
    case 'siliconflow':
      return '建议优先选择 Qwen/GLM 一类格式稳定的模型；部分 DeepSeek/R1 类模型更容易在结果外附带多余说明。';
    case 'zhipu':
      return '建议优先选择 flash 等轻量快速模型；重推理模型更容易拖慢出字速度。';
    case 'dashscope-qwen':
      return '当前官方通道整理长篇日记的稳定性略有波动，建议按需实测后再用。';
    case 'new-api':
    case 'custom-openai-compatible':
      return '中转或自定义线路更适合处理日常短句；长篇日记或总结容易出现格式偏差，建议优先用官方直连。';
    default:
      return null;
  }
};

const UserOptionsAiTab: React.FC<UserOptionsAiTabProps> = ({
  form,
  sectionTitleStyle,
  aiSecretStatus,
  aiKeyDraft,
  aiValidationLoading,
  aiValidationResult,
  aiModelDiscoveryLoading,
  aiModelDiscoveryResult,
  aiWebSearchKeyStatus,
  aiWebSearchKeyDraft,
  aiWebSearchKeySaving,
  showWebSearchKey,
  onAiKeyDraftChange,
  onValidateAiConnection,
  onAiProviderPresetChange,
  onAiBaseUrlCommit,
  onAiKeyBlur,
  onAiKeyPressEnter,
  onAiWebSearchKeyDraftChange,
  onToggleShowWebSearchKey,
  onSaveWebSearchKey,
  onClearWebSearchKey,
}) => {
  const [showApiKey, setShowApiKey] = useState(false);
  const [hasOpenedExternalHub, setHasOpenedExternalHub] = useState(false);
  const [isExternalHubOpen, setIsExternalHubOpen] = useState(false);
  const providerPreset = Form.useWatch('aiProviderPreset', form) as AIProviderPreset | undefined;
  const baseUrlPreview = Form.useWatch('aiBaseUrl', form) as string | undefined;
  const webSearchProvider = Form.useWatch('aiWebSearchProvider', form) as 'tavily' | 'native' | undefined;
  const isTavilySearchProvider = webSearchProvider !== 'native';
  const selectedPreset = getAIProviderPreset(providerPreset ?? 'openai');
  const endpointPreview = resolveAIEndpointProfile(
    providerPreset ?? 'openai',
    baseUrlPreview,
  );
  const secretStatusLine = getSecretStatusLine(aiSecretStatus);
  const validationStatusLine = getValidationStatusLine(aiValidationResult);
  const validationStatusMeta = getValidationStatusMeta(aiValidationResult);
  const modelDiscoveryLine = getModelDiscoveryLine(
    aiModelDiscoveryLoading,
    aiModelDiscoveryResult,
  );
  const providerModelHint = getProviderModelHint(providerPreset);
  const inlineWarnings = Array.from(new Set([
    ...(aiValidationResult?.warnings ?? []),
    ...(aiModelDiscoveryResult?.warnings ?? []),
    ...(
      aiValidationResult?.warnings?.length
        ? []
        : endpointPreview.warnings
    ),
  ]));
  const modelOptions = (aiModelDiscoveryResult?.models ?? []).map((item) => ({
    value: item.id,
    label: item.label,
  }));
  const providerOptions = PROVIDER_OPTION_ORDER.map((presetId) => ({
    value: presetId,
    label: renderProviderLabel(presetId),
  }));
  const fallbackProviderOptions = AI_PROVIDER_PRESETS
    .filter((preset) => !PROVIDER_OPTION_ORDER.includes(preset.id))
    .map((preset) => ({
    value: preset.id,
    label: renderProviderLabel(preset.id),
  }));

  const handleProviderChange = (nextPresetId: AIProviderPreset) => {
    const nextPreset = getAIProviderPreset(nextPresetId);
    form.setFieldsValue({
      aiProviderPreset: nextPresetId,
      aiBaseUrl: nextPreset?.defaultBaseUrl,
      aiModel: undefined,
    });
    onAiProviderPresetChange(nextPresetId, nextPreset?.defaultBaseUrl);
  };

  const handleOpenExternalHub = () => {
    setHasOpenedExternalHub(true);
    setIsExternalHubOpen(true);
  };

  return (
    <>
      <Title level={4} style={sectionTitleStyle}>AI 助手</Title>

      <div className="user-options-paper__card-stack">
        <section className="user-options-paper__section-card">
          <Title level={5} style={{ marginTop: 0 }}>接入信息</Title>
          <Form.Item
            name="aiProviderPreset"
            label="提供商"
            rules={[{ required: true, message: '请选择 AI 服务商' }]}
          >
            <Select
              placeholder="选择要接入的模型服务"
              onChange={handleProviderChange}
              options={[...providerOptions, ...fallbackProviderOptions]}
              labelRender={({ value }) => renderProviderSelectedLabel(value as AIProviderPreset)}
              classNames={{ popup: { root: `${paperFloatingPanelClassNames.select} settings-paper-floating` } }}
            />
          </Form.Item>

          <div className="user-options-paper__form-grid user-options-paper__form-grid--two">
            <Form.Item
              name="aiBaseUrl"
              label="Base URL"
            >
              <DSInput
                aria-label="AI Base URL"
                placeholder={selectedPreset?.defaultBaseUrl ?? 'https://api.example.com/v1'}
                onBlur={onAiBaseUrlCommit}
                onPressEnter={onAiBaseUrlCommit}
              />
            </Form.Item>
            <Form.Item
              name="aiModel"
              label="模型"
              extra={
                modelDiscoveryLine || providerModelHint ? (
                  <Space orientation="vertical" size={2} style={{ marginTop: 4 }}>
                    {modelDiscoveryLine ? (
                      <Text type={modelDiscoveryLine.type} style={{ fontSize: 12 }}>
                        {modelDiscoveryLine.text}
                      </Text>
                    ) : null}
                    {providerModelHint ? (
                      <Text type="secondary" style={{ fontSize: 12 }}>
                        {providerModelHint}
                      </Text>
                    ) : null}
                  </Space>
                ) : undefined
              }
              validateStatus={modelDiscoveryLine?.type === 'danger' ? 'error' : undefined}
            >
              <AutoComplete
                style={{ width: '100%' }}
                options={modelOptions}
                filterOption={(inputValue, option) =>
                  String(option?.value ?? '').toLowerCase().includes(inputValue.toLowerCase())
                }
                classNames={{ popup: { root: `${paperFloatingPanelClassNames.select} settings-paper-floating` } }}
              >
                <DSInput
                  aria-label="AI Model"
                  placeholder={selectedPreset?.modelPlaceholder ?? '输入模型名称'}
                />
              </AutoComplete>
            </Form.Item>
          </div>

          <Form.Item
            htmlFor="ai-api-key-input"
            label="API Key"
            style={{ marginBottom: 0 }}
          >
            <DSInput
              id="ai-api-key-input"
              type={showApiKey ? 'text' : 'password'}
              placeholder="输入当前设备使用的 API Key"
              value={aiKeyDraft}
              onChange={(event) => onAiKeyDraftChange(event.target.value)}
              onBlur={onAiKeyBlur}
              onPressEnter={onAiKeyPressEnter}
              suffix={(
                <DSGhostButton
                  iconOnly
                  size="sm"
                  icon={showApiKey ? 'eye-off' : 'eye'}
                  aria-label={showApiKey ? '隐藏 API Key' : '显示 API Key'}
                  onClick={() => setShowApiKey((prev) => !prev)}
                />
              )}
            />
          </Form.Item>
        </section>

        <section className="user-options-paper__section-card">
          <Title level={5} style={{ marginTop: 0 }}>连接与权限</Title>
          <div
            data-testid="ai-settings-switch-row"
            className="user-options-paper__form-grid user-options-paper__form-grid--two"
          >
            <Form.Item
              name="aiEnableStreaming"
              label="启用流式输出"
              valuePropName="checked"
            >
              <DSSwitch aria-label="启用流式输出" />
            </Form.Item>

            <Form.Item
              name="aiAllowWellnessWrites"
              label="允许 AI 写入健康记录"
              valuePropName="checked"
            >
              <DSSwitch aria-label="允许 AI 写入健康记录" />
            </Form.Item>
          </div>

          <Form.Item
            name="aiReplyLength"
            label="默认回复篇幅与风格"
          >
            <Select
              aria-label="默认回复篇幅与风格"
              data-testid="ai-settings-reply-length"
              classNames={{ popup: { root: `${paperFloatingPanelClassNames.select} settings-paper-floating` } }}
              options={[
                { value: 'detailed', label: '详尽（分块小标题 + 正文分点 + 总结，默认）' },
                { value: 'balanced', label: '中等（1～2 段正文配少量要点）' },
                { value: 'concise', label: '简洁（2～4 句自然口语直达重点）' },
              ]}
            />
          </Form.Item>

          <Space wrap size={12}>
            <DSButton
              intent="solid"
              mode="outlined"
              aria-label="测试连接"
              data-testid="ai-settings-validate-connection"
              onClick={onValidateAiConnection}
              loading={aiValidationLoading}
            >
              测试连接
            </DSButton>
          </Space>

          <Space
            orientation="vertical"
            size={6}
            style={{ width: '100%', marginTop: 16 }}
          >
            <Text type={secretStatusLine.type}>{secretStatusLine.text}</Text>
            <div
              data-testid="ai-validation-status"
              className="user-options-paper__inline-status"
            >
              <span
                aria-label={validationStatusMeta.label}
                role="img"
                style={{
                  width: 22,
                  height: 22,
                  borderRadius: '50%',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: validationStatusMeta.color,
                  background: validationStatusMeta.background,
                  flexShrink: 0,
                }}
              >
                {validationStatusMeta.icon}
              </span>
              <Text type={validationStatusLine.type} style={{ marginBottom: 0 }}>
                {validationStatusLine.text}
              </Text>
            </div>
            {inlineWarnings
              .map((warning) => toSettingsUserFriendlyWarning(warning))
              .filter(Boolean)
              .map((warning) => (
                <Text key={warning} type="warning">{warning}</Text>
              ))}
          </Space>
        </section>

        <ExternalAgentStatusPanel onOpenHub={handleOpenExternalHub} />

        <section
          className="user-options-paper__section-card"
          aria-label="联网搜索设置"
          data-testid="ai-web-search-settings"
        >
          <Title level={5} style={{ marginTop: 0 }}>联网搜索</Title>
          <div className="user-options-paper__form-grid user-options-paper__form-grid--two">
            <Form.Item
              name="aiWebSearchEnabled"
              label="启用联网搜索"
              valuePropName="checked"
              extra="仅开启「联网增强」的对话会调用外部搜索。"
            >
              <DSSwitch aria-label="启用联网搜索" data-testid="ai-web-search-enabled" />
            </Form.Item>
            <Form.Item name="aiWebSearchProvider" label="搜索路径">
              <Select
                aria-label="搜索路径"
                data-testid="ai-web-search-provider"
                classNames={{ popup: { root: `${paperFloatingPanelClassNames.select} settings-paper-floating` } }}
                options={[
                  { value: 'tavily', label: 'Tavily 搜索服务' },
                  { value: 'native', label: '模型原生搜索（暂未接入）', disabled: true },
                ]}
              />
            </Form.Item>
          </div>

          <div
            style={
              isTavilySearchProvider
                ? undefined
                : { opacity: 0.5, pointerEvents: 'none' }
            }
            aria-hidden={!isTavilySearchProvider}
          >
            <Form.Item
              name="aiWebSearchEndpoint"
              label="Tavily 接口地址"
              extra="留空默认 https://api.tavily.com/search"
            >
              <DSInput
                aria-label="Tavily 接口地址"
                placeholder="https://api.tavily.com/search"
                disabled={!isTavilySearchProvider}
                allowClear
              />
            </Form.Item>
            <Form.Item
              label="Tavily API Key"
              style={{ marginBottom: 0 }}
              extra={
                aiWebSearchKeyStatus === null
                  ? '密钥仅保存在本机加密存储。'
                  : (aiWebSearchKeyStatus
                      ? '已保存密钥（仅保存在本机加密存储），输入新值可替换。'
                      : '尚未保存密钥；未保存时联网搜索不可用。')
              }
            >
              <Space size={8} style={{ width: '100%' }} orientation="vertical">
                <DSInput
                  type={showWebSearchKey ? 'text' : 'password'}
                  aria-label="Tavily API Key"
                  data-testid="ai-web-search-key"
                  value={aiWebSearchKeyDraft}
                  disabled={!isTavilySearchProvider}
                  onChange={(event) => onAiWebSearchKeyDraftChange(event.target.value)}
                  placeholder={aiWebSearchKeyStatus ? '已保存（输入新值可更换）' : '输入 Tavily API Key'}
                  autoComplete="new-password"
                  suffix={(
                    <DSGhostButton
                      iconOnly
                      size="sm"
                      icon={showWebSearchKey ? 'eye-off' : 'eye'}
                      aria-label={showWebSearchKey ? '隐藏 Tavily API Key' : '显示 Tavily API Key'}
                      onClick={onToggleShowWebSearchKey}
                    />
                  )}
                />
                <Space size={8} wrap>
                  <DSButton
                    intent="solid"
                    mode="outlined"
                    data-testid="ai-web-search-key-save"
                    onClick={onSaveWebSearchKey}
                    loading={aiWebSearchKeySaving}
                    disabled={!isTavilySearchProvider || aiWebSearchKeyStatus === null || !aiWebSearchKeyDraft.trim()}
                  >
                    保存密钥
                  </DSButton>
                  {aiWebSearchKeyStatus ? (
                    <DSButton
                      intent="danger"
                      mode="outlined"
                      data-testid="ai-web-search-key-clear"
                      onClick={onClearWebSearchKey}
                      loading={aiWebSearchKeySaving}
                      disabled={!isTavilySearchProvider}
                    >
                      清除密钥
                    </DSButton>
                  ) : null}
                </Space>
              </Space>
            </Form.Item>
          </div>
        </section>
      </div>

      {hasOpenedExternalHub ? (
        <Suspense fallback={null}>
          <ExternalAgentHubModal
            open={isExternalHubOpen}
            onClose={() => setIsExternalHubOpen(false)}
            stackLevel={2}
          />
        </Suspense>
      ) : null}
    </>
  );
};

export default UserOptionsAiTab;

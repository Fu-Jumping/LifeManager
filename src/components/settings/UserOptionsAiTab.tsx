import React, { Suspense, useEffect, useRef, useState } from 'react';
import { AutoComplete, Select } from 'antd';
import type {
  AIConnectionValidationResult,
  AIModelDiscoveryResult,
  AIProviderPreset,
  AISecretStatus,
} from '../../shared/ai/providerTypes';
import type { ExternalClientConfigTargetId } from '../../shared/externalAgentTypes';
import {
  AI_PROVIDER_PRESETS,
  getAIProviderPreset,
} from '../../shared/ai/providerPresets';
import { resolveAIEndpointProfile } from '../../shared/ai/endpointProfile';
import { toAppUserFriendlyError, toSettingsUserFriendlyWarning } from '../../shared/userFacingErrors';
import type { AIWebSearchSettingsDisplayConfig } from './useSettingsAutosave';
import type { AppSettings, AppSettingsPatch } from '../../types';
import type { AIReplyLength } from '../../types/aiChat';
import { REPLY_LENGTH_OPTIONS } from '../AIAssistant/replyLengthOptions';
import type { AISecretStatusWithMeta } from '../../services/aiSecretStore';
import { DSButton, DSGhostButton, DSInput, DSSwitch, FigmaIcon } from '../design-system';
import { PaperModal, paperFloatingPanelClassNames } from '../paper';
import ExternalAgentStatusPanel from './ExternalAgentStatusPanel';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSection,
  SettingsSegmentedRadio,
} from './SettingsControls';
import type { SettingsSearchMatchState } from './settingsSearch';
import type { CommitSettingsOptions } from './useSettingsAutosave';

const ExternalAgentHubModal = React.lazy(() => import('./ExternalAgentHubModal'));

interface UserOptionsAiTabProps {
  visible?: boolean;
  resetSessionToken?: number;
  settings: AppSettings;
  webSearchConfig: AIWebSearchSettingsDisplayConfig;
  search: SettingsSearchMatchState;
  sectionRef?: (node: HTMLElement | null) => void;
  aiSecretStatus: AISecretStatusWithMeta | null;
  aiKeyDraft: string;
  aiSecretLoading: boolean;
  aiValidationLoading: boolean;
  aiValidationResult: AIConnectionValidationResult | null;
  aiModelDiscoveryLoading: boolean;
  aiModelDiscoveryResult: AIModelDiscoveryResult | null;
  aiEndpointNeedsKeyConfirm?: boolean;
  aiWebSearchKeyStatus: AISecretStatus | null;
  aiWebSearchKeyDraft: string;
  aiWebSearchKeySaving: boolean;
  showWebSearchKey: boolean;
  onCommit: (
    patch: AppSettingsPatch | null,
    options?: CommitSettingsOptions,
  ) => void;
  onAiKeyDraftChange: (value: string) => void;
  onAiKeySaveClick: () => void;
  onAiKeyClearClick: () => void;
  onAiKeyBlur: () => void;
  onAiKeyPressEnter: () => void;
  onValidateAiConnection: () => void;
  onRefreshModels: () => void;
  onAiProviderPresetChange: (
    nextPresetId: AIProviderPreset,
    nextBaseUrl?: string,
  ) => void;
  onAiBaseUrlCommit: (nextBaseUrl?: string) => void;
  onAiConfigFieldMutated: () => void;
  onAiWebSearchKeyDraftChange: (value: string) => void;
  onToggleShowWebSearchKey: () => void;
  onSaveWebSearchKey: () => void;
  onClearWebSearchKey: () => void;
  initialAiProviderPreset?: AIProviderPreset;
  onOpenMemoryCenter?: () => void;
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

const REPLY_LENGTH_DESC: Record<AIReplyLength, string> = {
  concise: '2～4 句自然口语直达重点',
  balanced: '1～2 段正文配少量要点',
  detailed: '分块小标题 + 正文分点 + 总结',
};

const selectPopupClassNames = {
  popup: { root: `${paperFloatingPanelClassNames.select} settings-paper-floating` },
};

const renderProviderLogo = (providerPreset: AIProviderPreset, size: number, alt: string, textBadgeLabel?: string) => {
  const displayMeta = PROVIDER_DISPLAY_META[providerPreset];
  const preset = getAIProviderPreset(providerPreset);
  if (preset?.logoSrc) {
    const isMono = providerPreset === 'openai';
    return (
      <img
        src={preset.logoSrc}
        alt={alt}
        width={size}
        height={size}
        className={isMono ? 'ai-provider-logo ai-provider-logo--mono' : 'ai-provider-logo'}
        style={{ display: 'block', flexShrink: 0, borderRadius: size >= 20 ? 5 : 4 }}
      />
    );
  }
  return (
    <span
      aria-label={textBadgeLabel}
      aria-hidden={textBadgeLabel ? undefined : true}
      className="ai-provider-text-badge"
      style={{ width: size, height: size }}
    >
      {preset?.logoText ?? displayMeta.primary.slice(0, 2).toUpperCase()}
    </span>
  );
};

const renderProviderSelectedLabel = (providerPreset: AIProviderPreset): React.ReactNode => {
  const displayMeta = PROVIDER_DISPLAY_META[providerPreset];
  if (!displayMeta) return providerPreset;
  return (
    <span className="ai-provider-selected">
      {renderProviderLogo(providerPreset, 16, '')}
      <span className="ai-provider-selected__text">{displayMeta.primary}</span>
    </span>
  );
};

const renderProviderOptionLabel = (providerPreset: AIProviderPreset): React.ReactNode => {
  const displayMeta = PROVIDER_DISPLAY_META[providerPreset];
  const preset = getAIProviderPreset(providerPreset);
  return (
    <span className="ai-provider-option">
      {renderProviderLogo(
        providerPreset,
        20,
        preset?.logoAlt ?? `${displayMeta.primary} logo`,
        preset?.logoAlt ?? `${displayMeta.primary} text badge`,
      )}
      <span className="ai-provider-option__copy">
        <span className="ai-provider-option__primary">{displayMeta.primary}</span>
        <span className="ai-provider-option__secondary">{displayMeta.secondary}</span>
      </span>
    </span>
  );
};

const getSecretStatusLine = (
  status: AISecretStatusWithMeta | null,
): { tone: 'muted' | 'success' | 'warn'; text: string } => {
  if (!status) {
    return { tone: 'warn', text: '无法读取本机 API Key 状态。' };
  }
  if (status.decryptFailed) {
    return {
      tone: 'warn',
      text: '本机已保存的 API Key 暂时无法解密，原密钥仍保留在本地，请检查系统钥匙串或重新填写保存。',
    };
  }
  const maskedSuffix = status.maskedHint ? `（${status.maskedHint}）` : '';
  if (status.storageMode === 'safe-storage') {
    return status.hasKey
      ? { tone: 'success', text: `API Key 已加密保存在本机安全存储${maskedSuffix}。` }
      : { tone: 'muted', text: '当前设备尚未保存 API Key。' };
  }
  return status.hasKey
    ? { tone: 'warn', text: `当前环境仅在本次打开期间临时保存 API Key${maskedSuffix}，关闭后需重新填写。` }
    : { tone: 'warn', text: '当前环境不支持长期安全保存密钥。' };
};

const getWebSearchSecretStatusLine = (
  status: AISecretStatus | null,
): { tone: 'muted' | 'success' | 'warn'; text: string } => {
  if (!status) {
    return { tone: 'muted', text: '密钥仅保存在本机加密存储。' };
  }
  if (status.decryptFailed) {
    return {
      tone: 'warn',
      text: '已保存的 Tavily 密钥暂时无法解密，原密钥仍保留在本地，可重新填写或点击清除。',
    };
  }
  if (status.storageMode === 'session-only') {
    return status.hasKey
      ? { tone: 'warn', text: '当前环境仅在本次打开期间临时保存 Tavily 密钥，关闭后需重新填写。' }
      : { tone: 'warn', text: '当前环境不支持长期安全保存 Tavily 密钥。' };
  }
  return status.hasKey
    ? { tone: 'success', text: '已保存密钥（仅保存在本机加密存储），输入新值可替换。' }
    : { tone: 'muted', text: '尚未保存密钥；未保存时联网搜索暂不可用。' };
};

const CAPABILITY_LABELS: ReadonlyArray<{ key: keyof NonNullable<AIConnectionValidationResult['capabilityChecks']>; label: string }> = [
  { key: 'structuredOutputs', label: '结构化输出' },
  { key: 'toolCalling', label: '工具调用' },
  { key: 'streaming', label: '流式输出' },
  { key: 'multiTurn', label: '多轮对话' },
  { key: 'chineseStable', label: '中文稳定' },
];

const CAPABILITY_LEVEL_META: Record<string, { tone: 'success' | 'warn' | 'muted' | 'danger'; text: string }> = {
  verified: { tone: 'success', text: '已验证' },
  inferred: { tone: 'success', text: '推断支持' },
  preset: { tone: 'muted', text: '默认支持' },
  unverified: { tone: 'warn', text: '待验证' },
  limited: { tone: 'warn', text: '受限' },
  unsupported: { tone: 'danger', text: '不支持' },
};

const getValidationMeta = (
  result: AIConnectionValidationResult | null,
): {
  tone: 'idle' | 'success' | 'warn' | 'danger';
  icon: 'info' | 'check-circle-filled' | 'exclamation-circle-filled' | 'close-circle-filled';
  label: string;
  text: string;
} => {
  if (!result) {
    return {
      tone: 'idle',
      icon: 'info',
      label: '未验证',
      text: '当前配置尚未验证。',
    };
  }
  if (!result.ok) {
    return {
      tone: 'danger',
      icon: 'close-circle-filled',
      label: '连接失败',
      text: toAppUserFriendlyError(result.error?.message ?? result.message, '连接失败，请核对配置后重试。'),
    };
  }
  if (result.readiness === 'yellow') {
    return {
      tone: 'warn',
      icon: 'exclamation-circle-filled',
      label: '需要注意',
      text: toAppUserFriendlyError(result.message, result.message),
    };
  }
  return {
    tone: 'success',
    icon: 'check-circle-filled',
    label: '连接正常',
    text: toAppUserFriendlyError(result.message, result.message),
  };
};

const getModelDiscoveryLine = (
  loading: boolean,
  result: AIModelDiscoveryResult | null,
): { tone: 'muted' | 'success' | 'warn'; text: string } | null => {
  if (loading) {
    return { tone: 'muted', text: '正在获取模型列表...' };
  }
  if (!result) {
    return null;
  }
  if (!result.ok) {
    return {
      tone: 'warn',
      text: `${toAppUserFriendlyError(result.error?.message ?? result.message, '获取模型列表失败')}，可继续手动填写。`,
    };
  }
  if (result.models.length === 0) {
    return { tone: 'warn', text: result.message };
  }
  return { tone: 'success', text: result.message };
};

const getProviderModelHint = (providerPreset: AIProviderPreset | undefined): string | null => {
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
  visible = true,
  resetSessionToken,
  settings,
  webSearchConfig,
  search,
  sectionRef,
  aiSecretStatus,
  aiKeyDraft,
  aiSecretLoading,
  aiValidationLoading,
  aiValidationResult,
  aiModelDiscoveryLoading,
  aiModelDiscoveryResult,
  aiEndpointNeedsKeyConfirm = false,
  aiWebSearchKeyStatus,
  aiWebSearchKeyDraft,
  aiWebSearchKeySaving,
  showWebSearchKey,
  onCommit,
  onAiKeyDraftChange,
  onAiKeySaveClick,
  onAiKeyClearClick,
  onAiKeyBlur,
  onAiKeyPressEnter,
  onValidateAiConnection,
  onRefreshModels,
  onAiProviderPresetChange,
  onAiBaseUrlCommit,
  onAiConfigFieldMutated,
  onAiWebSearchKeyDraftChange,
  onToggleShowWebSearchKey,
  onSaveWebSearchKey,
  onClearWebSearchKey,
  initialAiProviderPreset,
  onOpenMemoryCenter,
}) => {
  const [showApiKey, setShowApiKey] = useState(false);
  const [clearKeyConfirmOpen, setClearKeyConfirmOpen] = useState(false);
  const [hasOpenedExternalHub, setHasOpenedExternalHub] = useState(false);
  const [isExternalHubOpen, setIsExternalHubOpen] = useState(false);
  const [externalHubInstallTargetId, setExternalHubInstallTargetId] = useState<ExternalClientConfigTargetId | null>(null);

  useEffect(() => {
    if (!visible) {
      setShowApiKey(false);
      setClearKeyConfirmOpen(false);
      setIsExternalHubOpen(false);
    }
  }, [visible]);

  const prevResetSessionTokenRef = useRef(resetSessionToken);
  useEffect(() => {
    if (
      resetSessionToken !== undefined
      && resetSessionToken !== prevResetSessionTokenRef.current
    ) {
      prevResetSessionTokenRef.current = resetSessionToken;
      setShowApiKey(false);
      setClearKeyConfirmOpen(false);
      setIsExternalHubOpen(false);
    }
  }, [resetSessionToken]);

  const ai = settings.ai ?? {
    providerPreset: 'openai' as const,
    baseUrl: 'https://api.openai.com/v1',
    model: undefined,
    enableStreaming: true,
    allowWellnessWrites: true,
    replyLength: 'detailed' as const,
    lastValidatedAt: null,
    lastValidation: null,
  };
  const providerPreset = ai.providerPreset ?? 'openai';
  const highlightedPresetMeta = initialAiProviderPreset && initialAiProviderPreset !== providerPreset
    ? PROVIDER_DISPLAY_META[initialAiProviderPreset]
    : null;
  const effectiveWebSearchEnabled = ai.enableWebSearch ?? webSearchConfig.enabled ?? false;
  const outboundPolicy = ai.outboundPolicy ?? 'query-only';
  const baseUrlValue = ai.baseUrl ?? '';
  const modelValue = ai.model ?? '';
  const replyLength: AIReplyLength = ai.replyLength ?? 'detailed';
  const selectedPreset = getAIProviderPreset(providerPreset);
  const endpointPreview = resolveAIEndpointProfile(providerPreset, baseUrlValue);

  const secretStatusLine = getSecretStatusLine(aiSecretStatus);
  const webSearchSecretStatusLine = getWebSearchSecretStatusLine(aiWebSearchKeyStatus);
  const validationMeta = getValidationMeta(aiValidationResult);
  const modelDiscoveryLine = getModelDiscoveryLine(aiModelDiscoveryLoading, aiModelDiscoveryResult);
  const providerModelHint = getProviderModelHint(providerPreset);
  const regionalBaseUrls = selectedPreset?.regionalBaseUrls ?? [];

  const inlineWarnings = Array.from(new Set(
    [
      ...(aiValidationResult?.warnings ?? []),
      ...(aiModelDiscoveryResult?.warnings ?? []),
      ...(aiValidationResult?.warnings?.length ? [] : endpointPreview.warnings),
    ]
      .map((warning) => toSettingsUserFriendlyWarning(warning))
      .filter(Boolean),
  ));

  const modelOptions = (aiModelDiscoveryResult?.models ?? []).map((item) => ({
    value: item.id,
    label: item.label,
  }));

  const providerOptions = PROVIDER_OPTION_ORDER.map((presetId) => ({
    value: presetId,
    label: renderProviderOptionLabel(presetId),
  }));
  const fallbackProviderOptions = AI_PROVIDER_PRESETS
    .filter((preset) => !PROVIDER_OPTION_ORDER.includes(preset.id))
    .map((preset) => ({
      value: preset.id,
      label: renderProviderOptionLabel(preset.id),
    }));

  const handleProviderChange = (nextPresetId: AIProviderPreset) => {
    const nextPreset = getAIProviderPreset(nextPresetId);
    onCommit({
      ai: {
        providerPreset: nextPresetId,
        baseUrl: nextPreset?.defaultBaseUrl ?? '',
        model: '',
        lastValidatedAt: null,
        lastValidation: null,
      },
    }, {
      immediate: true,
      onError: (reverted) => {
        onAiProviderPresetChange(
          reverted.ai.providerPreset ?? 'openai',
          reverted.ai.baseUrl,
        );
      },
    });
    onAiProviderPresetChange(nextPresetId, nextPreset?.defaultBaseUrl);
  };

  const handleOpenExternalHub = (targetId?: ExternalClientConfigTargetId) => {
    setExternalHubInstallTargetId(targetId ?? null);
    setHasOpenedExternalHub(true);
    setIsExternalHubOpen(true);
  };

  const showWebSearchDetails = effectiveWebSearchEnabled
    || (search.isSearching && search.matchesItem('ai-web-search'));

  return (
    <SettingsSection
      id="ai"
      title="AI 助手"
      hidden={!search.matchesSection('ai')}
      sectionRef={sectionRef}
    >
      <SettingsGroup title="模型接入" hidden={!search.matchesGroup('ai-connection')}>
        <div className="set-block" hidden={!search.matchesItem('ai-provider')}>
          <div
            className="field-group"
            data-testid="ai-provider-field"
            data-highlighted-preset={initialAiProviderPreset ?? undefined}
          >
            <label className="field-label" htmlFor="settings-ai-provider">提供商</label>
            {highlightedPresetMeta && initialAiProviderPreset ? (
              <div
                className="status-banner"
                data-tone="info"
                data-testid="ai-provider-preset-hint"
                style={{ marginBottom: 8 }}
              >
                <div className="status-banner__copy">
                  <span>当前推荐前往配置「{highlightedPresetMeta.primary}」（{highlightedPresetMeta.secondary}）。</span>
                </div>
                <DSButton
                  size="sm"
                  intent="themed"
                  mode="outlined"
                  onClick={() => handleProviderChange(initialAiProviderPreset)}
                >
                  切换到 {highlightedPresetMeta.primary}
                </DSButton>
              </div>
            ) : null}
            <Select
              id="settings-ai-provider"
              aria-label="提供商"
              value={providerPreset}
              placeholder="选择要接入的模型服务"
              onChange={handleProviderChange}
              options={[...providerOptions, ...fallbackProviderOptions]}
              labelRender={({ value }) => renderProviderSelectedLabel(value as AIProviderPreset)}
              classNames={selectPopupClassNames}
              style={{ width: '100%' }}
            />
          </div>

          <div className="param-grid-2 mt-12">
            <div className="field-group">
              <label className="field-label" htmlFor="settings-ai-baseurl">接口地址（Base URL）</label>
              <DSInput
                id="settings-ai-baseurl"
                aria-label="AI Base URL"
                spellCheck={false}
                autoCorrect="off"
                autoCapitalize="none"
                value={baseUrlValue}
                placeholder={selectedPreset?.defaultBaseUrl ?? 'https://api.example.com/v1'}
                onChange={(event) => {
                  const nextUrl = event.target.value;
                  onAiConfigFieldMutated();
                  onCommit({
                    ai: {
                      baseUrl: nextUrl,
                      lastValidatedAt: null,
                      lastValidation: null,
                    },
                  });
                }}
                onBlur={(event) => onAiBaseUrlCommit(event.currentTarget.value)}
                onPressEnter={(event) => onAiBaseUrlCommit(event.currentTarget.value)}
              />
              {regionalBaseUrls.length > 1 ? (
                <div
                  style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}
                  data-testid="ai-regional-base-url-switch"
                  role="group"
                  aria-label="切换区域地址"
                >
                  {regionalBaseUrls.map((region) => {
                    const normalizedCurrent = baseUrlValue.trim().replace(/\/+$/, '');
                    const normalizedRegion = region.baseUrl.replace(/\/+$/, '');
                    const isActive = normalizedCurrent === normalizedRegion;
                    return (
                      <DSButton
                        key={region.id}
                        size="sm"
                        intent={isActive ? 'themed' : 'solid'}
                        mode={isActive ? 'primary' : 'outlined'}
                        data-testid={`ai-region-btn-${region.id}`}
                        aria-pressed={isActive}
                        onClick={() => {
                          onAiConfigFieldMutated();
                          onCommit({
                            ai: {
                              baseUrl: region.baseUrl,
                              lastValidatedAt: null,
                              lastValidation: null,
                            },
                          }, { immediate: true });
                          onAiBaseUrlCommit(region.baseUrl);
                        }}
                      >
                        {region.label}
                      </DSButton>
                    );
                  })}
                </div>
              ) : null}
            </div>

            <div className="field-group" data-testid="ai-model-field">
              <label className="field-label" htmlFor="settings-ai-model">模型名称</label>
              <div className="input-action-pair">
                <div style={{ flex: '1 1 auto', minWidth: 0 }}>
                  <AutoComplete
                    style={{ width: '100%' }}
                    value={modelValue}
                    options={modelOptions}
                    filterOption={(inputValue, option) =>
                      String(option?.value ?? '').toLowerCase().includes(inputValue.toLowerCase())
                    }
                    classNames={selectPopupClassNames}
                    onChange={(nextModel) => {
                      onAiConfigFieldMutated();
                      onCommit({
                        ai: {
                          model: nextModel ?? '',
                          lastValidatedAt: null,
                          lastValidation: null,
                        },
                      });
                    }}
                  >
                    <DSInput
                      id="settings-ai-model"
                      aria-label="AI Model"
                      spellCheck={false}
                      autoCorrect="off"
                      autoCapitalize="none"
                      placeholder={selectedPreset?.modelPlaceholder ?? '输入模型名称'}
                    />
                  </AutoComplete>
                </div>
                <DSButton
                  intent="solid"
                  mode="outlined"
                  loading={aiModelDiscoveryLoading}
                  disabled={aiModelDiscoveryLoading || !baseUrlValue.trim() || !aiSecretStatus?.hasKey}
                  title={!aiSecretStatus?.hasKey ? '请先保存 API Key 后再拉取模型列表' : undefined}
                  onClick={onRefreshModels}
                >
                  拉取列表
                </DSButton>
              </div>
              {!modelValue.trim() ? (
                <span className="field-hint field-hint--warn" data-testid="ai-model-empty-hint">
                  当前尚未选择或填写模型名称，请先输入或点击「拉取列表」选择一个模型后再开始对话
                </span>
              ) : null}
              {modelDiscoveryLine ? (
                <span className={`field-hint field-hint--${modelDiscoveryLine.tone}`}>
                  {modelDiscoveryLine.text}
                </span>
              ) : modelValue.trim() ? (
                <span className="field-hint">可直接输入模型名称，或点击拉取服务商可用模型</span>
              ) : null}
              {providerModelHint ? (
                <span className="field-hint">{providerModelHint}</span>
              ) : null}
            </div>
          </div>
          {aiEndpointNeedsKeyConfirm ? (
            <span
              className="field-hint field-hint--warn"
              data-testid="ai-endpoint-key-confirm-hint"
              role="status"
            >
              服务商或接口地址已变更，已暂停自动拉取；手动点击「测试连接」或「拉取列表」会将当前已保存密钥发往新地址，请先确认或更新密钥。
            </span>
          ) : null}
        </div>

        <div className="set-block" hidden={!search.matchesItem('ai-key')}>
          <div className="field-group">
            <label className="field-label" htmlFor="ai-api-key-input">接口密钥（API Key）</label>
            <div className="input-action-pair input-action-pair--wrap">
              <div className="input-with-eye">
                <DSInput
                  id="ai-api-key-input"
                  aria-label="API Key"
                  type={showApiKey ? 'text' : 'password'}
                  placeholder={
                    aiSecretStatus?.hasKey
                      ? (
                        aiSecretStatus.maskedHint
                          ? `已保存（${aiSecretStatus.maskedHint}），输入新值可替换`
                          : '已保存，输入新值可替换'
                      )
                      : '粘贴当前设备使用的密钥'
                  }
                  autoComplete="new-password"
                  value={aiKeyDraft}
                  onChange={(event) => onAiKeyDraftChange(event.target.value)}
                  onBlur={onAiKeyBlur}
                  onPressEnter={onAiKeyPressEnter}
                  suffix={(
                    <DSGhostButton
                      size="sm"
                      shape="rounded"
                      iconOnly
                      className="eye-btn"
                      aria-label={showApiKey ? '隐藏 API Key' : '显示 API Key'}
                      aria-pressed={showApiKey}
                      icon={<FigmaIcon name={showApiKey ? 'eye-off' : 'eye'} size={14} />}
                      onClick={() => setShowApiKey((prev) => !prev)}
                    />
                  )}
                />
              </div>
              <DSButton
                intent="themed"
                mode="primary"
                data-testid="ai-settings-save-api-key"
                loading={aiSecretLoading}
                disabled={aiSecretLoading || !aiKeyDraft.trim()}
                onClick={onAiKeySaveClick}
              >
                保存密钥
              </DSButton>
              {aiSecretStatus?.hasKey || aiSecretStatus?.decryptFailed ? (
                <DSButton
                  intent="solid"
                  mode="outlined"
                  data-testid="ai-settings-clear-api-key"
                  disabled={aiSecretLoading}
                  onClick={() => setClearKeyConfirmOpen(true)}
                >
                  清除
                </DSButton>
              ) : null}
            </div>
            {aiSecretStatus?.hasKey && !aiKeyDraft.trim() ? (
              <span className="field-hint field-hint--warn" data-testid="ai-key-empty-draft-hint">
                输入框已清空，不会自动删除本机密钥；如需彻底删除，请点击「清除」并确认。
              </span>
            ) : null}
            <span className={`field-hint field-hint--${secretStatusLine.tone}`}>
              {secretStatusLine.text}
            </span>
          </div>
        </div>

        <div hidden={!search.matchesItem('ai-validate')}>
          <SettingsRow
            name="连接测试"
            description="检查当前接口地址、模型名称与密钥是否可正常连接"
            stackNarrow
            control={(
              <DSButton
                intent="solid"
                mode="outlined"
                icon="refresh"
                aria-label="测试连接"
                data-testid="ai-settings-validate-connection"
                onClick={onValidateAiConnection}
                loading={aiValidationLoading}
              >
                测试连接
              </DSButton>
            )}
          />
          <div
            data-testid="ai-validation-status"
            role="status"
            aria-live="polite"
            className={
              validationMeta.tone === 'idle'
                ? 'validation-idle-line'
                : 'status-banner'
            }
            data-tone={validationMeta.tone}
          >
            <span
              className="status-banner__icon"
              aria-label={validationMeta.label}
              role="img"
            >
              <FigmaIcon name={validationMeta.icon} size={14} />
            </span>
            <div className="status-banner__copy">
              {validationMeta.tone !== 'idle' ? <strong>{validationMeta.label}</strong> : null}
              <span>{validationMeta.text}</span>
              {inlineWarnings.map((warning) => (
                <span key={warning} className="status-banner__warn">{warning}</span>
              ))}
              {aiValidationResult?.capabilityChecks ? (
                <div
                  data-testid="ai-validation-capability-checks"
                  style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}
                >
                  {CAPABILITY_LABELS.map(({ key, label }) => {
                    const check = aiValidationResult.capabilityChecks?.[key];
                    if (!check) return null;
                    const meta = CAPABILITY_LEVEL_META[check.level] ?? CAPABILITY_LEVEL_META.unverified;
                    return (
                      <span
                        key={key}
                        className={`field-hint field-hint--${meta.tone}`}
                        title={check.detail}
                        data-testid={`ai-cap-check-${key}`}
                        data-level={check.level}
                        style={{
                          padding: '1px 6px',
                          borderRadius: 4,
                          border: '1px solid currentColor',
                          fontSize: 12,
                          lineHeight: 1.5,
                        }}
                      >
                        {label}：{meta.text}
                      </span>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </SettingsGroup>

      <SettingsGroup title="对话体验与权限" hidden={!search.matchesGroup('ai-chat')}>
        <SettingsRow
          name="逐字显示回复"
          description="边生成边逐字显示，不用等整段回复完成"
          htmlFor="settings-sw-ai-stream"
          hidden={!search.matchesItem('ai-stream')}
          control={(
            <DSSwitch
              id="settings-sw-ai-stream"
              aria-label="启用流式输出"
              checked={Boolean(ai.enableStreaming)}
              onChange={(enableStreaming) => onCommit({
                ai: { enableStreaming },
              }, { immediate: true })}
            />
          )}
        />

        <SettingsRow
          name="允许 AI 写入健康记录"
          description="允许在对话确认后记录睡眠、饮食与饮水数据"
          htmlFor="settings-sw-ai-wellness"
          hidden={!search.matchesItem('ai-wellness')}
          control={(
            <DSSwitch
              id="settings-sw-ai-wellness"
              aria-label="允许 AI 写入健康记录"
              checked={ai.allowWellnessWrites !== false}
              onChange={(allowWellnessWrites) => onCommit({
                ai: { allowWellnessWrites },
              }, { immediate: true })}
            />
          )}
        />

        <SettingsRow
          name="自动执行低风险修改"
          description="允许直接完成可撤销的日常小改动，重要修改仍需确认"
          htmlFor="settings-sw-ai-auto-low-risk"
          hidden={!search.matchesItem('ai-auto-low-risk')}
          control={(
            <DSSwitch
              id="settings-sw-ai-auto-low-risk"
              aria-label="自动执行低风险修改"
              data-testid="ai-settings-auto-low-risk"
              checked={ai.autoLowRiskWrites !== false}
              onChange={(autoLowRiskWrites) => onCommit({
                ai: { autoLowRiskWrites },
              }, { immediate: true })}
            />
          )}
        />

        <SettingsRow
          name="允许 AI 读取本机记录"
          description="允许对话按需查询任务、习惯、专注、健康与日程信息"
          htmlFor="settings-sw-ai-local-read"
          hidden={!search.matchesItem('ai-local-read')}
          control={(
            <DSSwitch
              id="settings-sw-ai-local-read"
              aria-label="允许 AI 读取本机记录"
              data-testid="ai-settings-local-read"
              checked={ai.allowLocalRecordsRead !== false}
              onChange={(allowLocalRecordsRead) => onCommit({
                ai: { allowLocalRecordsRead },
              }, { immediate: true })}
            />
          )}
        />

        <SettingsRow
          name="笔记库仅允许只读"
          description="开启后 AI 只可检索阅读笔记，不能新建或修改笔记文件"
          htmlFor="settings-sw-ai-notes-readonly"
          hidden={!search.matchesItem('ai-notes-readonly')}
          control={(
            <DSSwitch
              id="settings-sw-ai-notes-readonly"
              aria-label="笔记库仅允许只读"
              data-testid="ai-settings-notes-readonly"
              checked={ai.notesReadOnly === true}
              onChange={(notesReadOnly) => onCommit({
                ai: { notesReadOnly },
              }, { immediate: true })}
            />
          )}
        />

        <SettingsRow
          name="联网外发数据策略"
          description="控制开启联网搜索时允许发往外部搜索接口的内容范围"
          stackNarrow
          hidden={!search.matchesItem('ai-outbound-policy')}
          control={(
            <SettingsSegmentedRadio
              name="lm-opt-ai-outbound-policy"
              ariaLabel="联网外发数据策略"
              testId="ai-settings-outbound-policy"
              options={[
                { value: 'local-only', label: '仅本地' },
                { value: 'query-only', label: '仅搜索词' },
                { value: 'confirm-local', label: '发前确认' },
              ]}
              value={outboundPolicy}
              onChange={(nextPolicy) => onCommit({
                ai: { outboundPolicy: nextPolicy },
              }, { immediate: true })}
            />
          )}
        />

        {onOpenMemoryCenter ? (
          <SettingsRow
            name="个人画像与记忆中心"
            description="查看、管理或清理 AI 记住的偏好与对话记忆"
            stackNarrow
            hidden={!search.matchesItem('ai-memory-center')}
            control={(
              <DSButton
                intent="solid"
                mode="outlined"
                icon="memory-stack"
                data-testid="ai-settings-open-memory-center"
                onClick={onOpenMemoryCenter}
              >
                打开记忆中心
              </DSButton>
            )}
          />
        ) : null}

        <SettingsRow
          name="默认回复篇幅"
          description={REPLY_LENGTH_DESC[replyLength]}
          stackNarrow
          hidden={!search.matchesItem('ai-reply-length')}
          control={(
            <SettingsSegmentedRadio
              name="lm-opt-ai-reply-length"
              ariaLabel="默认回复篇幅"
              testId="ai-settings-reply-length"
              options={REPLY_LENGTH_OPTIONS}
              value={replyLength}
              onChange={(nextLength) => onCommit({
                ai: { replyLength: nextLength },
              }, { immediate: true })}
            />
          )}
        />
      </SettingsGroup>

      <SettingsGroup
        title="联网搜索"
        hidden={!search.matchesGroup('ai-web-search')}
        testId="ai-web-search-settings"
        ariaLabel="联网搜索设置"
      >
        <div className="set-row-group" hidden={!search.matchesItem('ai-web-search')}>
          <SettingsRow
            name="启用联网搜索"
            description="仅在对话中开启「联网增强」时调用 Tavily 搜索"
            htmlFor="settings-sw-web-search"
            control={(
              <DSSwitch
                id="settings-sw-web-search"
                aria-label="启用联网搜索"
                data-testid="ai-web-search-enabled"
                checked={effectiveWebSearchEnabled}
                onChange={(enabled) => onCommit({
                  ai: { enableWebSearch: enabled },
                }, {
                  immediate: true,
                  webSearchPatch: { enabled, provider: 'tavily' },
                })}
              />
            )}
          />

          {showWebSearchDetails ? (
            <div className="sub-panel">
              {webSearchConfig.legacyProviderNotice || webSearchConfig.provider === 'native' ? (
                <div
                  className="status-banner"
                  data-tone="warn"
                  data-testid="ai-web-search-legacy-notice"
                  style={{ marginBottom: 12 }}
                >
                  <div className="status-banner__copy">
                    <span>
                      {webSearchConfig.legacyProviderNotice
                        || '当前所选联网搜索模式暂不可用，请切换为专用搜索服务（Tavily）。'}
                    </span>
                  </div>
                  <DSButton
                    size="sm"
                    intent="themed"
                    mode="outlined"
                    data-testid="ai-web-search-switch-tavily"
                    onClick={() => onCommit(null, {
                      immediate: true,
                      webSearchPatch: { provider: 'tavily' },
                    })}
                  >
                    切换为 Tavily
                  </DSButton>
                </div>
              ) : null}
              <div className="field-group">
                <label className="field-label" htmlFor="settings-tavily-url">Tavily 接口地址</label>
                <DSInput
                  id="settings-tavily-url"
                  aria-label="Tavily 接口地址"
                  spellCheck={false}
                  autoCorrect="off"
                  autoCapitalize="none"
                  placeholder="https://api.tavily.com/search（留空用默认）"
                  value={webSearchConfig.endpoint ?? ''}
                  allowClear
                  onChange={(event) => onCommit(null, {
                    webSearchPatch: { endpoint: event.target.value },
                  })}
                />
                {webSearchConfig.invalidEndpointError ? (
                  <span
                    className="field-hint field-hint--warn"
                    data-testid="ai-web-search-invalid-endpoint"
                    role="status"
                  >
                    {webSearchConfig.invalidEndpointError}
                  </span>
                ) : null}
              </div>

              <div className="field-group mt-12">
                <label className="field-label" htmlFor="settings-tavily-key">Tavily API Key</label>
                <div className="input-action-pair input-action-pair--wrap">
                  <div className="input-with-eye">
                    <DSInput
                      id="settings-tavily-key"
                      type={showWebSearchKey ? 'text' : 'password'}
                      aria-label="Tavily API Key"
                      data-testid="ai-web-search-key"
                      value={aiWebSearchKeyDraft}
                      onChange={(event) => onAiWebSearchKeyDraftChange(event.target.value)}
                      placeholder={aiWebSearchKeyStatus?.hasKey ? '已保存（输入新值可更换）' : '输入 Tavily API Key'}
                      autoComplete="new-password"
                      suffix={(
                        <DSGhostButton
                          size="sm"
                          shape="rounded"
                          iconOnly
                          className="eye-btn"
                          aria-label={showWebSearchKey ? '隐藏 Tavily API Key' : '显示 Tavily API Key'}
                          aria-pressed={showWebSearchKey}
                          icon={<FigmaIcon name={showWebSearchKey ? 'eye-off' : 'eye'} size={14} />}
                          onClick={onToggleShowWebSearchKey}
                        />
                      )}
                    />
                  </div>
                  <DSButton
                    intent="solid"
                    mode="outlined"
                    data-testid="ai-web-search-key-save"
                    onClick={onSaveWebSearchKey}
                    loading={aiWebSearchKeySaving}
                    disabled={aiWebSearchKeyStatus === null || !aiWebSearchKeyDraft.trim() || aiWebSearchKeySaving}
                  >
                    保存密钥
                  </DSButton>
                  {aiWebSearchKeyStatus?.hasKey || aiWebSearchKeyStatus?.decryptFailed ? (
                    <DSButton
                      intent="danger"
                      mode="outlined"
                      data-testid="ai-web-search-key-clear"
                      onClick={onClearWebSearchKey}
                      loading={aiWebSearchKeySaving}
                      disabled={aiWebSearchKeySaving}
                    >
                      清除密钥
                    </DSButton>
                  ) : null}
                </div>
                <span className={`field-hint field-hint--${webSearchSecretStatusLine.tone}`}>
                  {webSearchSecretStatusLine.text}
                </span>
              </div>
            </div>
          ) : null}
        </div>
      </SettingsGroup>

      <ExternalAgentStatusPanel
        onOpenHub={handleOpenExternalHub}
        hidden={!search.matchesGroup('ai-external-agent')}
        forceExpand={search.isSearching && search.matchesItem('ai-external-agent')}
      />

      {hasOpenedExternalHub ? (
        <Suspense fallback={null}>
          <ExternalAgentHubModal
            open={isExternalHubOpen}
            initialInstallTargetId={externalHubInstallTargetId}
            onClose={() => {
              setIsExternalHubOpen(false);
              setExternalHubInstallTargetId(null);
            }}
            stackLevel={2}
          />
        </Suspense>
      ) : null}

      <PaperModal
        open={clearKeyConfirmOpen}
        onClose={() => setClearKeyConfirmOpen(false)}
        closeDisabled={aiSecretLoading}
        kind="form"
        size="compact"
        width={420}
        stackLevel={2}
        fixedFooter
        destroyOnHidden
        title="确认清除已保存的 API Key？"
        dataTestId="ai-settings-clear-api-key-modal"
        footer={(
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <DSButton
              intent="solid"
              mode="outlined"
              disabled={aiSecretLoading}
              onClick={() => setClearKeyConfirmOpen(false)}
            >
              取消
            </DSButton>
            <DSButton
              intent="danger"
              mode="primary"
              loading={aiSecretLoading}
              disabled={aiSecretLoading}
              data-testid="ai-settings-clear-api-key-confirm"
              onClick={() => {
                setClearKeyConfirmOpen(false);
                onAiKeyClearClick();
              }}
            >
              确认清除
            </DSButton>
          </div>
        )}
      >
        <div style={{ lineHeight: 1.6 }}>
          清除后将从本机安全存储中移除当前 API Key，再次使用 AI 助手前需要重新填写并保存密钥。
        </div>
      </PaperModal>
    </SettingsSection>
  );
};

export default UserOptionsAiTab;

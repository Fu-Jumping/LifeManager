export type AIProviderKind = 'openai-compatible' | 'azure-openai';
export type AIProviderEndpointTier = 'official' | 'gateway' | 'custom';
export type AIProviderCapabilityCheckLevel =
  | 'verified'
  | 'inferred'
  | 'preset'
  | 'unverified'
  | 'limited'
  | 'unsupported';

export type AIProviderPreset =
  | 'openai'
  | 'azure-openai'
  | 'deepseek'
  | 'dashscope-qwen'
  | 'gemini-openai'
  | 'moonshot-kimi'
  | 'siliconflow'
  | 'zhipu'
  | 'new-api'
  | 'custom-openai-compatible';

export type AIValidationSurface = 'responses' | 'chat-completions';
export type AIProviderSurfaceRole = 'primary' | 'fallback';

export interface AIProviderPresetDefinition {
  id: AIProviderPreset;
  kind: AIProviderKind;
  endpointTier: AIProviderEndpointTier;
  label: string;
  description: string;
  logoSrc?: string;
  logoAlt?: string;
  logoKind?: 'image' | 'text-badge';
  logoText?: string;
  defaultBaseUrl?: string;
  defaultBaseUrlIsPlaceholder?: boolean;
  modelPlaceholder?: string;
  readiness: AIProviderReadiness;
  capabilities: AIProviderCapabilities;
  primarySurface?: AIValidationSurface;
  fallbackSurface?: AIValidationSurface;
}

export type AISecretStorageMode = 'safe-storage' | 'session-only';

export interface AISecretEndpointBinding {
  providerPreset: string;
  endpointKey: string;
}

export interface AISecretStatus {
  hasKey: boolean;
  storageMode: AISecretStorageMode;
  canPersist: boolean;
  secretVersion: number;
  confirmedEndpoint?: AISecretEndpointBinding | null;
  decryptFailed?: boolean;
}

export interface AISecretValueSnapshot {
  apiKey: string | null;
  status: AISecretStatus;
}

export interface AIProviderCapabilities {
  structuredOutputs: boolean;
  toolCalling: boolean;
  streaming: boolean;
  multiTurn: boolean;
  chineseStable: boolean;
}

export interface AIProviderCapabilitySnapshot extends Partial<AIProviderCapabilities> {
  supportsStructuredOutputs?: boolean;
  supportsTools?: boolean;
  supportsStreaming?: boolean;
  supportsWebSearch?: boolean;
  supportsVision?: boolean;
  supportsFiles?: boolean;
  supportsImages?: boolean;
  supportsReasoningEffort?: boolean;
  supportsThinking?: boolean;
}

export interface AIProviderCapabilityCheck {
  available: boolean;
  level: AIProviderCapabilityCheckLevel;
  detail: string;
}

export type AIProviderCapabilityChecks = Record<
  keyof AIProviderCapabilities,
  AIProviderCapabilityCheck
>;

export type AIProviderReadiness = 'green' | 'yellow' | 'red';

export type AIConnectionValidationErrorCode =
  | 'missing-api-key'
  | 'missing-base-url'
  | 'missing-model'
  | 'timeout'
  | 'network'
  | 'bad-response'
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'rate-limit'
  | 'bad-request'
  | 'server-error'
  | 'cancelled'
  | 'unknown';

export interface AIConnectionValidationError {
  code: AIConnectionValidationErrorCode;
  statusCode?: number;
  retryable: boolean;
  message: string;
}

export interface AIConnectionValidationInput {
  providerPreset: AIProviderPreset;
  baseUrl?: string;
  model?: string;
}

export interface AIModelDiscoveryInput {
  providerPreset: AIProviderPreset;
  baseUrl?: string;
}

export interface AIModelOption {
  id: string;
  label: string;
}

export interface AIConnectionValidationResult {
  ok: boolean;
  providerPreset: AIProviderPreset;
  providerKind: AIProviderKind;
  endpointTier?: AIProviderEndpointTier;
  normalizedBaseUrl: string;
  normalizedModel: string;
  secretVersion: number;
  surface: AIValidationSurface;
  readiness: AIProviderReadiness;
  capabilities: AIProviderCapabilities;
  capabilityChecks?: AIProviderCapabilityChecks;
  testedAt: string;
  latencyMs: number;
  message: string;
  warnings?: string[];
  error: AIConnectionValidationError | null;
}

export interface AIModelDiscoveryResult {
  ok: boolean;
  providerPreset: AIProviderPreset;
  providerKind: AIProviderKind;
  endpointTier?: AIProviderEndpointTier;
  normalizedBaseUrl: string;
  secretVersion: number;
  discoveredAt: string;
  latencyMs: number;
  message: string;
  warnings?: string[];
  models: AIModelOption[];
  error: AIConnectionValidationError | null;
}

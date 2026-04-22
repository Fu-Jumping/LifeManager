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
  | 'new-api'
  | 'custom-openai-compatible';

export interface AIProviderPresetDefinition {
  id: AIProviderPreset;
  kind: AIProviderKind;
  endpointTier: AIProviderEndpointTier;
  label: string;
  description: string;
  defaultBaseUrl?: string;
  modelPlaceholder?: string;
  readiness: AIProviderReadiness;
  capabilities: AIProviderCapabilities;
  allowChatCompletionsFallback?: boolean;
}

export type AISecretStorageMode = 'safe-storage' | 'session-only';

export interface AISecretStatus {
  hasKey: boolean;
  storageMode: AISecretStorageMode;
  canPersist: boolean;
  secretVersion: number;
}

export interface AIProviderCapabilities {
  structuredOutputs: boolean;
  toolCalling: boolean;
  streaming: boolean;
  multiTurn: boolean;
  chineseStable: boolean;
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
export type AIValidationSurface = 'responses' | 'chat-completions';

export type AIConnectionValidationErrorCode =
  | 'missing-api-key'
  | 'missing-base-url'
  | 'missing-model'
  | 'timeout'
  | 'network'
  | 'unauthorized'
  | 'forbidden'
  | 'not-found'
  | 'rate-limit'
  | 'bad-request'
  | 'server-error'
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

import type {
  AIConnectionValidationInput,
  AIConnectionValidationResult,
  AIProviderPreset,
} from '../shared/ai/providerTypes';

export interface AIConnectionValidationService {
  validateConnection: (
    input: AIConnectionValidationInput,
  ) => Promise<AIConnectionValidationResult>;
}

export interface AIConnectionValidationComparableConfig {
  providerPreset?: AIProviderPreset | null;
  baseUrl?: string | null;
  model?: string | null;
  secretVersion?: number | null;
}

export const normalizeEndpointForComparison = (value: string | null | undefined): string => {
  if (typeof value !== 'string') {
    return '';
  }
  const trimmed = value.trim().replace(/\/+$/, '');
  if (!trimmed) {
    return '';
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.origin && parsed.origin !== 'null') {
      const normalizedPath = parsed.pathname.replace(/\/+$/, '');
      return `${parsed.origin.toLowerCase()}${normalizedPath}${parsed.search}`.replace(/\/+$/, '');
    }
    return trimmed;
  } catch {
    return trimmed;
  }
};

const normalizeComparableBaseUrl = normalizeEndpointForComparison;

const normalizeComparableModel = (value: string | null | undefined): string =>
  typeof value === 'string' ? value.trim() : '';

const normalizeComparableSecretVersion = (
  value: number | null | undefined,
): number | null =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0
    ? value
    : null;

export const normalizeAIValidationComparableConfig = (
  config: AIConnectionValidationComparableConfig,
): {
  providerPreset: AIProviderPreset;
  baseUrl: string;
  model: string;
  secretVersion: number | null;
} => ({
  providerPreset: config.providerPreset ?? 'openai',
  baseUrl: normalizeComparableBaseUrl(config.baseUrl),
  model: normalizeComparableModel(config.model),
  secretVersion: normalizeComparableSecretVersion(config.secretVersion),
});

export const doesAIValidationMatchConfig = (
  config: AIConnectionValidationComparableConfig,
  validationResult: AIConnectionValidationResult | null | undefined,
): boolean => {
  if (!validationResult) {
    return false;
  }

  const normalizedConfig = normalizeAIValidationComparableConfig(config);
  return (
    normalizedConfig.providerPreset === validationResult.providerPreset
    && normalizedConfig.baseUrl === normalizeComparableBaseUrl(validationResult.normalizedBaseUrl)
    && normalizedConfig.model === validationResult.normalizedModel
    && normalizedConfig.secretVersion !== null
    && normalizedConfig.secretVersion === validationResult.secretVersion
  );
};

export const getAIValidationMismatchLabels = (
  config: AIConnectionValidationComparableConfig,
  validationResult: AIConnectionValidationResult | null | undefined,
): string[] => {
  if (!validationResult) {
    return [];
  }

  const normalizedConfig = normalizeAIValidationComparableConfig(config);
  const labels: string[] = [];

  if (normalizedConfig.providerPreset !== validationResult.providerPreset) {
    labels.push('AI 服务商');
  }

  if (normalizedConfig.baseUrl !== normalizeComparableBaseUrl(validationResult.normalizedBaseUrl)) {
    labels.push('Base URL');
  }

  if (normalizedConfig.model !== validationResult.normalizedModel) {
    labels.push('模型');
  }

  if (
    normalizedConfig.secretVersion === null
    || normalizedConfig.secretVersion !== validationResult.secretVersion
  ) {
    labels.push('API Key');
  }

  return labels;
};

export const createAIConnectionValidationService = (): AIConnectionValidationService => ({
  validateConnection: async (input) => {
    if (!window.electronAPI?.aiValidateConnection) {
      throw new Error('aiValidateConnection is unavailable');
    }

    return window.electronAPI.aiValidateConnection(input);
  },
});

export const aiConnectionValidationService = createAIConnectionValidationService();

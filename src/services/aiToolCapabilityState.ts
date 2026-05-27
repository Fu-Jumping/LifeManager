import type {
  AIConnectionValidationResult,
  AIProviderCapabilitySnapshot,
} from '../shared/ai/providerTypes';

export type AIToolCapabilityBadgeSource = 'validated' | 'preset' | 'custom';

export type AIToolCapabilityBadgeKey =
  | 'structured'
  | 'tools'
  | 'webSearch'
  | 'vision'
  | 'files'
  | 'images'
  | 'thinking'
  | 'streaming';

export interface AIToolCapabilityBadge {
  key: AIToolCapabilityBadgeKey;
  label: string;
  enabled: boolean;
  source: AIToolCapabilityBadgeSource;
}

export type AIToolCapabilityCustomDisplay = Partial<
  Record<AIToolCapabilityBadgeKey, boolean>
>;

export interface ResolveAIToolCapabilityBadgesInput {
  validationResult?: Pick<
    AIConnectionValidationResult,
    'ok' | 'capabilities'
  > | null;
  validationCapabilities?: AIProviderCapabilitySnapshot | null;
  providerCapabilities?: AIProviderCapabilitySnapshot | null;
  customCapabilities?: AIToolCapabilityCustomDisplay | null;
}

interface CapabilityBadgeDefinition {
  key: AIToolCapabilityBadgeKey;
  label: string;
  read: (capabilities: AIProviderCapabilitySnapshot | null | undefined) =>
    boolean | undefined;
}

const firstBoolean = (
  ...values: Array<boolean | undefined>
): boolean | undefined => values.find((value) => typeof value === 'boolean');

const CAPABILITY_BADGE_DEFINITIONS: CapabilityBadgeDefinition[] = [
  {
    key: 'structured',
    label: '结构化',
    read: (capabilities) => firstBoolean(
      capabilities?.supportsStructuredOutputs,
      capabilities?.structuredOutputs,
    ),
  },
  {
    key: 'tools',
    label: '工具',
    read: (capabilities) => firstBoolean(
      capabilities?.supportsTools,
      capabilities?.toolCalling,
    ),
  },
  {
    key: 'webSearch',
    label: '联网',
    read: (capabilities) => capabilities?.supportsWebSearch,
  },
  {
    key: 'vision',
    label: '视觉',
    read: (capabilities) => capabilities?.supportsVision,
  },
  {
    key: 'files',
    label: '文件',
    read: (capabilities) => capabilities?.supportsFiles,
  },
  {
    key: 'images',
    label: '图片',
    read: (capabilities) => capabilities?.supportsImages,
  },
  {
    key: 'thinking',
    label: '思考',
    read: (capabilities) => firstBoolean(
      capabilities?.supportsReasoningEffort,
      capabilities?.supportsThinking,
    ),
  },
  {
    key: 'streaming',
    label: '流式',
    read: (capabilities) => firstBoolean(
      capabilities?.supportsStreaming,
      capabilities?.streaming,
    ),
  },
];

const getValidationCapabilities = (
  input: ResolveAIToolCapabilityBadgesInput,
): AIProviderCapabilitySnapshot | null | undefined => {
  if (input.validationCapabilities) {
    return input.validationCapabilities;
  }

  return input.validationResult?.ok
    ? input.validationResult.capabilities
    : null;
};

const resolveBadge = (
  definition: CapabilityBadgeDefinition,
  input: ResolveAIToolCapabilityBadgesInput,
): AIToolCapabilityBadge => {
  const validationValue = definition.read(getValidationCapabilities(input));
  if (typeof validationValue === 'boolean') {
    return {
      key: definition.key,
      label: definition.label,
      enabled: validationValue,
      source: 'validated',
    };
  }

  const presetValue = definition.read(input.providerCapabilities);
  if (typeof presetValue === 'boolean') {
    return {
      key: definition.key,
      label: definition.label,
      enabled: presetValue,
      source: 'preset',
    };
  }

  const customValue = input.customCapabilities?.[definition.key];
  if (typeof customValue === 'boolean') {
    return {
      key: definition.key,
      label: definition.label,
      enabled: customValue,
      source: 'custom',
    };
  }

  return {
    key: definition.key,
    label: definition.label,
    enabled: false,
    source: 'preset',
  };
};

export const resolveAIToolCapabilityBadges = (
  input: ResolveAIToolCapabilityBadgesInput,
): AIToolCapabilityBadge[] =>
  CAPABILITY_BADGE_DEFINITIONS.map((definition) => resolveBadge(definition, input));

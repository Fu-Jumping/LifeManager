import type { AISecretStatus } from './providerTypes';

export type AISecretStatusSnapshot = AISecretStatus & {
  maskedHint?: string;
  presetStatuses?: Record<string, AISecretStatusSnapshot>;
  targetProviderPreset?: string;
};

const stripStatusEnvelope = (
  status: AISecretStatusSnapshot,
): AISecretStatusSnapshot => {
  const {
    presetStatuses: _presetStatuses,
    targetProviderPreset: _targetProviderPreset,
    ...rest
  } = status;
  return rest;
};

export const resolveSecretStatusTargetPreset = (
  status: AISecretStatusSnapshot | null | undefined,
): string | undefined => {
  const explicit = status?.targetProviderPreset?.trim();
  if (explicit) {
    return explicit;
  }
  const bound = status?.confirmedEndpoint?.providerPreset?.trim();
  return bound || undefined;
};

export const mergeAISecretStatusEvent = (
  prev: AISecretStatusSnapshot | null,
  incoming: AISecretStatusSnapshot,
): { status: AISecretStatusSnapshot; needsRefresh: boolean } => {
  if (incoming.presetStatuses && Object.keys(incoming.presetStatuses).length > 0) {
    return { status: incoming, needsRefresh: false };
  }

  const targetPreset = resolveSecretStatusTargetPreset(incoming);
  const cleanIncoming = stripStatusEnvelope(incoming);

  if (targetPreset) {
    const nextPresetStatuses: Record<string, AISecretStatusSnapshot> = prev?.presetStatuses
      ? { ...prev.presetStatuses }
      : {};
    if (!prev?.presetStatuses) {
      const prevBoundPreset = resolveSecretStatusTargetPreset(prev);
      if (prev && prevBoundPreset && prevBoundPreset !== targetPreset) {
        nextPresetStatuses[prevBoundPreset] = stripStatusEnvelope(prev);
      }
    }
    nextPresetStatuses[targetPreset] = cleanIncoming;

    if (!prev) {
      return {
        status: {
          ...cleanIncoming,
          targetProviderPreset: targetPreset,
          presetStatuses: nextPresetStatuses,
        },
        needsRefresh: false,
      };
    }

    const prevBoundPreset = resolveSecretStatusTargetPreset(prev);
    const shouldUpdateTopLevel = prevBoundPreset === targetPreset;
    return {
      status: {
        ...prev,
        ...(shouldUpdateTopLevel ? cleanIncoming : {}),
        presetStatuses: nextPresetStatuses,
      },
      needsRefresh: false,
    };
  }

  if (prev?.presetStatuses && Object.keys(prev.presetStatuses).length > 0) {
    return { status: prev, needsRefresh: true };
  }

  return { status: cleanIncoming, needsRefresh: false };
};

export const resolveSecretStatusForProvider = (
  status: AISecretStatusSnapshot | null,
  providerPresetId: string,
): AISecretStatus | null => {
  if (!status) {
    return null;
  }
  const normalizedPreset = providerPresetId.trim();
  if (
    normalizedPreset
    && status.presetStatuses
    && Object.prototype.hasOwnProperty.call(status.presetStatuses, normalizedPreset)
  ) {
    return status.presetStatuses[normalizedPreset]!;
  }

  if (normalizedPreset) {
    const boundPreset = resolveSecretStatusTargetPreset(status);
    if (boundPreset && boundPreset !== normalizedPreset) {
      return {
        hasKey: false,
        storageMode: status.storageMode,
        canPersist: status.canPersist,
        secretVersion: 0,
      };
    }
  }

  return status;
};

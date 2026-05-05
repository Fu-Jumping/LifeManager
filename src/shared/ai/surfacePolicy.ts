import { getAIProviderPreset } from './providerPresets';
import type {
  AIProviderPreset,
  AIProviderSurfaceRole,
  AIValidationSurface,
} from './providerTypes';

export const getProviderPrimarySurface = (
  providerPreset: AIProviderPreset,
): AIValidationSurface => {
  const preset = getAIProviderPreset(providerPreset);
  return preset?.primarySurface ?? 'responses';
};

export const getProviderFallbackSurface = (
  providerPreset: AIProviderPreset,
): AIValidationSurface | null => {
  const preset = getAIProviderPreset(providerPreset);
  return preset?.fallbackSurface ?? null;
};

export const getProviderSurfaceRole = (
  providerPreset: AIProviderPreset,
  surface: AIValidationSurface,
): AIProviderSurfaceRole => {
  return getProviderPrimarySurface(providerPreset) === surface
    ? 'primary'
    : 'fallback';
};

export const isProviderFallbackSurface = (
  providerPreset: AIProviderPreset,
  surface: AIValidationSurface,
): boolean => getProviderSurfaceRole(providerPreset, surface) === 'fallback';

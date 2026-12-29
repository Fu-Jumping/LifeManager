import type { AIModelOption } from '../../shared/ai/providerTypes';

/** 模型发现缓存有效期（ms）：同一 provider + baseUrl + secretVersion 期间内不重复请求。 */
export const AI_MODEL_OPTIONS_CACHE_TTL_MS = 5 * 60 * 1000;

export interface ResolvedAIModelOption extends AIModelOption {
  /** 是否为当前生效模型（置顶展示，缺失于发现列表时补入并标注「当前」）。 */
  isCurrent: boolean;
}

export interface AIModelOptionsCacheEntry {
  cachedAt: number;
  models: AIModelOption[];
}

export const buildAIModelOptionsCacheKey = (
  providerPreset: string,
  baseUrl: string,
  secretVersion: number,
): string => `${providerPreset}|${baseUrl.trim().replace(/\/+$/, '')}|${secretVersion}`;

export const isAIModelOptionsCacheFresh = (cachedAt: number, now: number): boolean =>
  now - cachedAt < AI_MODEL_OPTIONS_CACHE_TTL_MS;

/**
 * 合并发现结果与当前生效模型：当前模型恒在且置顶；发现列表去重后按 id 字典序。
 * 发现失败（空列表）时仍返回仅含当前模型的列表，保证选择器永远可选当前值。
 */
export const mergeAIModelOptions = (
  discovered: AIModelOption[],
  currentModel: string,
): ResolvedAIModelOption[] => {
  const trimmedCurrent = currentModel.trim();
  const seen = new Set<string>();
  const rest: ResolvedAIModelOption[] = [];

  if (trimmedCurrent) {
    seen.add(trimmedCurrent);
  }

  for (const item of discovered) {
    const id = item.id.trim();
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);
    rest.push({ id, label: item.label || id, isCurrent: false });
  }

  rest.sort((left, right) => left.id.localeCompare(right.id, 'en'));

  if (!trimmedCurrent) {
    return rest;
  }

  return [
    { id: trimmedCurrent, label: trimmedCurrent, isCurrent: true },
    ...rest,
  ];
};

export const filterAIModelOptions = (
  options: ResolvedAIModelOption[],
  keyword: string,
): ResolvedAIModelOption[] => {
  const query = keyword.trim().toLowerCase();
  if (!query) {
    return options;
  }

  return options.filter(
    (option) =>
      option.id.toLowerCase().includes(query)
      || option.label.toLowerCase().includes(query),
  );
};

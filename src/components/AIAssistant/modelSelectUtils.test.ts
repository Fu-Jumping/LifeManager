import { describe, expect, it } from 'vitest';
import {
  AI_MODEL_OPTIONS_CACHE_TTL_MS,
  buildAIModelOptionsCacheKey,
  filterAIModelOptions,
  isAIModelOptionsCacheFresh,
  mergeAIModelOptions,
} from './modelSelectUtils';

describe('buildAIModelOptionsCacheKey', () => {
  it('normalizes trailing slashes on the base url', () => {
    expect(buildAIModelOptionsCacheKey('siliconflow', 'https://api.siliconflow.cn/v1/', 3))
      .toBe(buildAIModelOptionsCacheKey('siliconflow', 'https://api.siliconflow.cn/v1', 3));
  });

  it('separates providers, urls, and secret versions', () => {
    const base = buildAIModelOptionsCacheKey('siliconflow', 'https://api.siliconflow.cn/v1', 1);
    expect(buildAIModelOptionsCacheKey('openai', 'https://api.siliconflow.cn/v1', 1)).not.toBe(base);
    expect(buildAIModelOptionsCacheKey('siliconflow', 'https://api.openai.com/v1', 1)).not.toBe(base);
    expect(buildAIModelOptionsCacheKey('siliconflow', 'https://api.siliconflow.cn/v1', 2)).not.toBe(base);
  });
});

describe('isAIModelOptionsCacheFresh', () => {
  it('treats entries inside the TTL as fresh and older ones as stale', () => {
    const cachedAt = 1_000_000;
    expect(isAIModelOptionsCacheFresh(cachedAt, cachedAt + AI_MODEL_OPTIONS_CACHE_TTL_MS - 1)).toBe(true);
    expect(isAIModelOptionsCacheFresh(cachedAt, cachedAt + AI_MODEL_OPTIONS_CACHE_TTL_MS)).toBe(false);
  });
});

describe('mergeAIModelOptions', () => {
  it('pins the current model first and sorts the rest by id', () => {
    const merged = mergeAIModelOptions(
      [
        { id: 'Qwen/Qwen3-8B', label: 'Qwen/Qwen3-8B' },
        { id: 'deepseek-ai/DeepSeek-V3', label: 'deepseek-ai/DeepSeek-V3' },
        { id: 'THUDM/GLM-4-9B', label: 'THUDM/GLM-4-9B' },
      ],
      'Qwen/Qwen3-8B',
    );

    // 其余按 localeCompare 字典序（大小写不敏感：deepseek < THUDM）。
    expect(merged.map((item) => item.id)).toEqual([
      'Qwen/Qwen3-8B',
      'deepseek-ai/DeepSeek-V3',
      'THUDM/GLM-4-9B',
    ]);
    expect(merged[0].isCurrent).toBe(true);
    expect(merged.slice(1).every((item) => !item.isCurrent)).toBe(true);
  });

  it('appends the current model even when discovery missed it', () => {
    const merged = mergeAIModelOptions(
      [{ id: 'a-model', label: 'a-model' }],
      'my-custom-model',
    );

    expect(merged[0]).toMatchObject({ id: 'my-custom-model', isCurrent: true });
    expect(merged).toHaveLength(2);
  });

  it('always returns the current model as a selectable fallback on empty discovery', () => {
    const merged = mergeAIModelOptions([], 'only-model');

    expect(merged).toEqual([{ id: 'only-model', label: 'only-model', isCurrent: true }]);
  });

  it('deduplicates ids and drops empty entries', () => {
    const merged = mergeAIModelOptions(
      [
        { id: 'a-model', label: 'a-model' },
        { id: 'a-model', label: 'a-model' },
        { id: '  ', label: '' },
      ],
      'a-model',
    );

    expect(merged).toHaveLength(1);
  });

  it('returns discovery order only when current model is blank', () => {
    const merged = mergeAIModelOptions([{ id: 'b-model', label: 'b-model' }], '  ');

    expect(merged).toEqual([{ id: 'b-model', label: 'b-model', isCurrent: false }]);
  });
});

describe('filterAIModelOptions', () => {
  const options = [
    { id: 'Qwen/Qwen3-8B', label: 'Qwen/Qwen3-8B', isCurrent: true },
    { id: 'deepseek-ai/DeepSeek-V3', label: 'deepseek-ai/DeepSeek-V3', isCurrent: false },
  ];

  it('matches ids case-insensitively by substring', () => {
    expect(filterAIModelOptions(options, 'qwen')).toHaveLength(1);
    expect(filterAIModelOptions(options, 'DEEPSEEK')[0].id).toBe('deepseek-ai/DeepSeek-V3');
  });

  it('returns the full list for blank keywords', () => {
    expect(filterAIModelOptions(options, '   ')).toHaveLength(2);
  });

  it('UV-20: matches display label in addition to id', () => {
    const labeled = [
      { id: 'vendor/m1', label: '通义旗舰模型', isCurrent: false },
      { id: 'vendor/m2', label: '轻量快速模型', isCurrent: false },
    ];
    expect(filterAIModelOptions(labeled, '旗舰')).toEqual([labeled[0]]);
  });
});

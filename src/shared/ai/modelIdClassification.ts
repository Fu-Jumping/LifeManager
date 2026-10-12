import type { AIModelOption } from './providerTypes';

/**
 * 嵌入（embedding）与重排（rerank）模型的 id 名称模式（大小写不敏感子串匹配）。
 * `/models` 端点不返回模型类型元数据，只能按命名识别；主流 chat 模型 id 不含这些子串。
 * `clip` 覆盖多模态嵌入（如 jina-clip-v2）。
 */
export const EMBEDDING_RERANK_MODEL_ID_PATTERNS: readonly string[] = [
  'embedding',
  'embed',
  'bge-',
  'rerank',
  'ranker',
  'gte-',
  'e5-',
  'voyage-',
  'm3e-',
  'clip',
];

export const isEmbeddingOrRerankModelId = (id: string): boolean => {
  const normalized = id.trim().toLowerCase();
  if (!normalized) {
    return false;
  }

  return EMBEDDING_RERANK_MODEL_ID_PATTERNS.some((pattern) =>
    normalized.includes(pattern));
};

/**
 * 模型发现统一收口：嵌入与重排模型压根不进入发现结果（设置页与聊天选择器共用此链路）。
 * 只过滤，不排序不去重——后者仍归各消费方的合并逻辑。
 */
export const excludeNonChatModels = (models: AIModelOption[]): AIModelOption[] =>
  models.filter((model) => model.id.trim() && !isEmbeddingOrRerankModelId(model.id));

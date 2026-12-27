import type { AIModelOption } from './providerTypes';

/**
 * 嵌入（embedding）与重排（rerank）模型的 id 名称模式。
 * `/models` 端点不返回模型类型元数据，只能按命名识别；
 * 短模式（`embed`、`bge-`、`gte-`、`e5-`、`voyage-`、`m3e-`、`clip`）使用分隔符/词边界匹配，
 * 避免误伤 `eclipse-chat`、`code5-turbo`、`base5-pro` 等正常对话模型。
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

const EMBEDDING_RERANK_MODEL_ID_REGEXES: readonly RegExp[] = [
  /embedding/,
  /(?:^|[-_/.:])embed(?:der)?(?:$|[-_/.:])/,
  /(?:^|[-_/.:])bge-/,
  /rerank/,
  /ranker/,
  /(?:^|[-_/.:])gte-/,
  /(?:^|[-_/.:])e5-/,
  /(?:^|[-_/.:])voyage-/,
  /(?:^|[-_/.:])m3e-/,
  /(?:^|[-_/.:])clip(?:$|[-_/.:])/,
];

export const isEmbeddingOrRerankModelId = (id: string): boolean => {
  const normalized = id.trim().toLowerCase();
  if (!normalized) {
    return false;
  }

  return EMBEDDING_RERANK_MODEL_ID_REGEXES.some((pattern) =>
    pattern.test(normalized));
};

/**
 * 模型发现统一收口：嵌入与重排模型压根不进入发现结果（设置页与聊天选择器共用此链路）。
 * 只过滤，不排序不去重——后者仍归各消费方的合并逻辑。
 */
export const excludeNonChatModels = (models: AIModelOption[]): AIModelOption[] =>
  models.filter((model) => model.id.trim() && !isEmbeddingOrRerankModelId(model.id));

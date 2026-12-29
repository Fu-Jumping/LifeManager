import type { AIModelOption } from './providerTypes';

/**
 * 嵌入（embedding）、重排（rerank）、语音、生图、生视频、内容审核与实时语音等非对话模型的 id 名称模式。
 * `/models` 端点不返回模型类型元数据，只能按命名识别；
 * 短模式使用分隔符/词边界匹配，避免误伤 `eclipse-chat`、`code5-turbo`、`base5-pro` 等正常对话模型。
 */
export const EMBEDDING_RERANK_MODEL_ID_PATTERNS: readonly string[] = [
  'embedding',
  'embed',
  'bge',
  'rerank',
  'ranker',
  'gte',
  'e5',
  'voyage',
  'm3e',
  'clip',
  'tts',
  'whisper',
  'transcribe',
  'dall-e',
  'gpt-image',
  'moderation',
  'realtime',
  'sora',
  'imagen',
  'veo',
  'flux',
  'sdxl',
  'stable-diffusion',
  'cogview',
  'cogvideo',
  'wanx',
  'cosyvoice',
  'sensevoice',
  'paraformer',
  'kolors',
];

const EMBEDDING_RERANK_MODEL_ID_REGEXES: readonly RegExp[] = [
  /embedding/,
  /(?:^|[-_/.:])embed(?:der)?(?:$|[-_/.:])/,
  /(?:^|[-_/.:])bge(?:$|[-_/.:])/,
  /rerank/,
  /ranker/,
  /(?:^|[-_/.:])gte(?:$|[-_/.:])/,
  /(?:^|[-_/.:])e5(?:$|[-_/.:])/,
  /(?:^|[-_/.:])voyage(?:$|[-_/.:])/,
  /(?:^|[-_/.:])m3e(?:$|[-_/.:])/,
  /(?:^|[-_/.:])clip(?:$|[-_/.:])/,
  /(?:^|[-_/.:])tts(?:$|[-_/.:])/,
  /(?:^|[-_/.:])whisper(?:$|[-_/.:])/,
  /(?:^|[-_/.:])transcribe(?:$|[-_/.:])/,
  /(?:^|[-_/.:])dall[-_]?e(?:$|[-_/.:])/,
  /(?:^|[-_/.:])gpt[-_]?image(?:$|[-_/.:])/,
  /(?:^|[-_/.:])moderation(?:$|[-_/.:])/,
  /(?:^|[-_/.:])realtime(?:$|[-_/.:])/,
  /(?:^|[-_/.:])sora(?:$|[-_/.:])/,
  /(?:^|[-_/.:])imagen(?:$|[-_/.:])/,
  /(?:^|[-_/.:])veo(?:$|[-_/.:])/,
  /(?:^|[-_/.:])flux(?:$|[-_/.:])/,
  /(?:^|[-_/.:])sdxl(?:$|[-_/.:])/,
  /(?:^|[-_/.:])stable[-_]?diffusion(?:$|[-_/.:])/,
  /(?:^|[-_/.:])cogview(?:$|[-_/.:])/,
  /(?:^|[-_/.:])cogvideox?(?:$|[-_/.:])/,
  /(?:^|[-_/.:])wanx(?:$|[-_/.:])/,
  /(?:^|[-_/.:])cosyvoice(?:$|[-_/.:])/,
  /(?:^|[-_/.:])sensevoice(?:$|[-_/.:])/,
  /(?:^|[-_/.:])paraformer(?:$|[-_/.:])/,
  /(?:^|[-_/.:])kolors(?:$|[-_/.:])/,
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
 * 模型发现统一收口：非对话模型压根不进入发现结果（设置页与聊天选择器共用此链路）。
 * 只过滤，不排序不去重——后者仍归各消费方的合并逻辑。
 */
export const excludeNonChatModels = (models: AIModelOption[]): AIModelOption[] =>
  models.filter((model) => model.id.trim() && !isEmbeddingOrRerankModelId(model.id));

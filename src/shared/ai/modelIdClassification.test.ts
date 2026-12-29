import { describe, expect, it } from 'vitest';
import {
  excludeNonChatModels,
  isEmbeddingOrRerankModelId,
} from './modelIdClassification';

describe('isEmbeddingOrRerankModelId', () => {
  it('识别常见嵌入与重排模型 id（含 SiliconFlow 真实命名）', () => {
    const excluded = [
      'BAAI/bge-m3',
      'BAAI/bge-large-zh-v1.5',
      'Pro/BAAI/bge-reranker-v2-m3',
      'netease-youdao/bce-embedding-base_v1',
      'netease-youdao/bce-reranker-base_v1',
      'Qwen/Qwen3-Embedding-0.6B',
      'text-embedding-3-small',
      'doubao-embedding-large-text',
      'nomic-embed-text',
      'intfloat/e5-large-v2',
      'Alibaba-NLP/gte-multilingual-base',
      'jina-clip-v2',
      'voyage-3-lite',
      'm3e-base',
      'bge_m3',
      'e5:large',
      'tts-1',
      'whisper-1',
      'gpt-4o-transcribe',
      'dall-e-3',
      'gpt-image-1',
      'omni-moderation-latest',
      'gpt-4o-realtime-preview',
      'sora-2',
      'imagen-3',
      'veo-2',
      'FLUX.1-dev',
      'sdxl-turbo',
      'stable-diffusion-xl',
      'cogview-3',
      'cogvideox',
      'wanx-v1',
      'cosyvoice-v1',
      'sensevoice-small',
      'paraformer-realtime',
      'kolors-v1',
    ];

    for (const id of excluded) {
      expect(isEmbeddingOrRerankModelId(id), id).toBe(true);
    }
  });

  it('不误伤对话模型 id', () => {
    const kept = [
      'gpt-4o',
      'gpt-4.1-mini',
      'deepseek-ai/DeepSeek-V3',
      'Qwen/Qwen3-8B',
      'qwen2.5-72b-instruct',
      'THUDM/GLM-4-9B',
      'moonshot-v1-8k',
      'claude-3-5-sonnet',
      'eclipse-chat',
      'code5-turbo',
      'base5-pro',
      'magte-chat',
      'am3e-assistant',
      'embedded-chat',
    ];

    for (const id of kept) {
      expect(isEmbeddingOrRerankModelId(id), id).toBe(false);
    }
  });
});

describe('excludeNonChatModels', () => {
  it('过滤嵌入与重排模型，保留其余项与原顺序', () => {
    expect(excludeNonChatModels([
      { id: 'BAAI/bge-m3', label: 'BAAI/bge-m3' },
      { id: 'Qwen/Qwen3-8B', label: 'Qwen/Qwen3-8B' },
      { id: 'BAAI/bge-reranker-v2-m3', label: 'BAAI/bge-reranker-v2-m3' },
      { id: 'deepseek-ai/DeepSeek-V3', label: 'deepseek-ai/DeepSeek-V3' },
    ])).toEqual([
      { id: 'Qwen/Qwen3-8B', label: 'Qwen/Qwen3-8B' },
      { id: 'deepseek-ai/DeepSeek-V3', label: 'deepseek-ai/DeepSeek-V3' },
    ]);
  });

  it('剔除空 id 并允许全部被过滤', () => {
    expect(excludeNonChatModels([
      { id: '  ', label: ' ' },
      { id: 'text-embedding-3-large', label: 'text-embedding-3-large' },
    ])).toEqual([]);
  });
});

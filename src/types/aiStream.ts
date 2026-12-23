import type { AIAssistantCitation, AIAssistantParseErrorCode } from './ai';
import type { ElectronAPI } from './electronApi';

// 渲染进程流事件合同（与主进程 electron/ai/streamBridge.ts 的 AIStreamDeltaPayload 同形）。
// 主进程 → 渲染进程经 'ai:stream-delta' 通道按 runId 关联推送；事件丢失只影响
// 实时性，不影响正确性（整段返回兜底）。

export type AIChatStreamEventKind =
  | 'text-delta'
  | 'reasoning-delta'
  | 'status'
  | 'reset'
  | 'replace-final-reply'
  | 'done'
  | 'error'
  | 'tool-call-start'
  | 'tool-call-result'
  | 'skill-loaded'
  | 'proposal-created'
  | 'ui-artifact-open'
  | 'ui-state-snapshot'
  | 'ui-state-delta';

export interface AIChatStreamEvent {
  runId: string;
  kind: AIChatStreamEventKind;
  /** 正文/思考增量片段，或 status 事件的过程文案；done/error 时为空串或错误说明。 */
  payload: string;
  at: string;
  /** 可选：产生该流事件的多步循环步序。 */
  stepIndex?: number;
}

/** 联网搜索配置（设备本地项：electron-store，不进 settings JSON；key 走 secretStore）。 */
export interface AIWebSearchSettingsConfig {
  enabled: boolean;
  provider: 'native' | 'tavily';
  endpoint?: string;
}

/** 联网搜索结果类型（与 electron/ai/webSearch.ts 的 AIWebSearchRunResult 同形）。 */
export interface AIWebSearchIpcResult {
  ok: boolean;
  status: 'searched' | 'disabled' | 'unavailable' | 'error' | 'cancelled';
  message?: string;
  answer: string;
  citations: AIAssistantCitation[];
  error?: {
    code: AIAssistantParseErrorCode;
    retryable: boolean;
    message: string;
  } | null;
}

/** 兼容别名：window.electronAPI 已直连唯一真源 ElectronAPI，不再需要类型强转。 */
export type ElectronAPIWithAIStream = ElectronAPI;

/** 读取强类型 window.electronAPI（浏览器纯预览环境下返回 null）。 */
export const getElectronAPIWithAIStream = (): ElectronAPI | null => {
  if (typeof window === 'undefined' || !window.electronAPI) {
    return null;
  }

  return window.electronAPI;
};

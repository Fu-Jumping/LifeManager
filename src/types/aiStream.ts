import type { AIAssistantCitation, AIAssistantParseErrorCode } from './ai';
import type {
  AgentPendingRunSummary,
  AgentRejectInput,
  AgentRejectResult,
  AgentResumeInput,
  AgentRunInput,
  AgentRunResult,
  AgentUndoInput,
  AgentUndoResult,
} from './aiAgent';
import type {
  AgentMemoryCenterSnapshot,
  MemoryConsolidateRequest,
  MemoryConsolidationResult,
  MemoryForgetResult,
  MemoryItemForgetRequest,
  MemoryItemMutationResult,
  MemoryItemUpdateRequest,
  MemorySnapshotQueryInput,
  ProfileFieldMutationResult,
  ProfileFieldUpsertRequest,
  ProfileProposalResolveResultView,
  ProfileResolveProposalRequest,
  ProfileSetLockRequest,
} from './aiMemory';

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

/** 联网搜索 IPC 结果（与 electron/ai/webSearch.ts 的 AIWebSearchRunResult 同形）。 */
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

/**
 * electronAPI 的流式扩展面（src/global.d.ts 本轮不在本包文件清单内，
 * 消费方经 `window.electronAPI as ElectronAPIWithAIStream | undefined` 读取；
 * preload 侧全部为可选桥接，缺失时走整段兜底）。
 * 四个 AI invoke 在此放宽为可选第二参 runId（preload 已支持，旧调用不传不变）。
 */
type ElectronAPIBase = NonNullable<Window['electronAPI']>;
type AIInvokeOf = {
  aiParseInput: Parameters<NonNullable<ElectronAPIBase['aiParseInput']>>[0];
  aiCoach: Parameters<NonNullable<ElectronAPIBase['aiCoach']>>[0];
  aiFreeformChat: Parameters<NonNullable<ElectronAPIBase['aiFreeformChat']>>[0];
  aiRecallAnswer: Parameters<NonNullable<ElectronAPIBase['aiRecallAnswer']>>[0];
  aiGenerateReflectionLetter: Parameters<NonNullable<ElectronAPIBase['aiGenerateReflectionLetter']>>[0];
};
type AIInvokeResultOf = {
  aiParseInput: ReturnType<NonNullable<ElectronAPIBase['aiParseInput']>>;
  aiCoach: ReturnType<NonNullable<ElectronAPIBase['aiCoach']>>;
  aiFreeformChat: ReturnType<NonNullable<ElectronAPIBase['aiFreeformChat']>>;
  aiRecallAnswer: ReturnType<NonNullable<ElectronAPIBase['aiRecallAnswer']>>;
  aiGenerateReflectionLetter: ReturnType<NonNullable<ElectronAPIBase['aiGenerateReflectionLetter']>>;
};

export interface ElectronAPIWithAIStream
  extends Omit<ElectronAPIBase, keyof AIInvokeOf | 'aiCancelRun' | 'aiWebSearch'> {
  aiParseInput?: (input: AIInvokeOf['aiParseInput'], runId?: string) => AIInvokeResultOf['aiParseInput'];
  aiCoach?: (input: AIInvokeOf['aiCoach'], runId?: string) => AIInvokeResultOf['aiCoach'];
  aiFreeformChat?: (input: AIInvokeOf['aiFreeformChat'], runId?: string) => AIInvokeResultOf['aiFreeformChat'];
  aiRecallAnswer?: (input: AIInvokeOf['aiRecallAnswer'], runId?: string) => AIInvokeResultOf['aiRecallAnswer'];
  aiGenerateReflectionLetter?: (
    input: AIInvokeOf['aiGenerateReflectionLetter'],
    runId?: string,
  ) => AIInvokeResultOf['aiGenerateReflectionLetter'];
  aiCancelRun?: (runId: string) => Promise<boolean>;
  aiStreamSubscribe?: (
    runId: string,
    callback: (event: AIChatStreamEvent) => void,
  ) => () => void;
  aiWebSearch?: (
    input: { query: string; runId?: string },
    runId?: string,
  ) => Promise<AIWebSearchIpcResult>;
  aiWebSearchReadConfig?: () => Promise<AIWebSearchSettingsConfig | null>;
  aiWebSearchSaveConfig?: (
    config: AIWebSearchSettingsConfig,
  ) => Promise<AIWebSearchSettingsConfig | null>;
  aiSearchSecretReadStatus?: () => Promise<{ hasKey: boolean }>;
  aiSearchSecretRead?: () => Promise<{ apiKey: string | null }>;
  aiSearchSecretSave?: (apiKey: string) => Promise<unknown>;
  aiSearchSecretClear?: () => Promise<unknown>;
  aiAgentRun?: (input: AgentRunInput) => Promise<AgentRunResult>;
  aiAgentResume?: (input: AgentResumeInput) => Promise<AgentRunResult>;
  aiAgentReject?: (input: AgentRejectInput) => Promise<AgentRejectResult>;
  aiAgentListPending?: (sessionId?: string) => Promise<AgentPendingRunSummary[]>;
  aiAgentUndo?: (input: AgentUndoInput) => Promise<AgentUndoResult>;
  aiMemoryGetSnapshot?: (query?: MemorySnapshotQueryInput) => Promise<AgentMemoryCenterSnapshot>;
  aiProfileUpsert?: (req: ProfileFieldUpsertRequest) => Promise<ProfileFieldMutationResult>;
  aiProfileSetLock?: (req: ProfileSetLockRequest) => Promise<ProfileFieldMutationResult>;
  aiProfileResolveProposal?: (
    req: ProfileResolveProposalRequest,
  ) => Promise<ProfileProposalResolveResultView>;
  aiMemoryUpdate?: (req: MemoryItemUpdateRequest) => Promise<MemoryItemMutationResult>;
  aiMemoryForget?: (req: MemoryItemForgetRequest) => Promise<MemoryForgetResult>;
  aiMemoryConsolidate?: (req?: MemoryConsolidateRequest) => Promise<MemoryConsolidationResult>;
}

/** 读取带流式扩展的 electronAPI 视图（安全降级：缺失字段走旧路径）。 */
export const getElectronAPIWithAIStream = (): ElectronAPIWithAIStream | null => {
  if (typeof window === 'undefined' || !window.electronAPI) {
    return null;
  }

  return window.electronAPI as unknown as ElectronAPIWithAIStream;
};

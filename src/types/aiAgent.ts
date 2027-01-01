import type { AIProviderPreset, AIValidationSurface } from '../shared/ai/providerTypes';
import type {
  AIAttachedLocalRef,
  AIModelReasoningEffort,
  AIMessageMetricItem,
  AIReplyLength,
} from './ai';

export type { AIAttachedLocalRef, AIMessageMetricItem };

export type AgentEmotionLevel = 'neutral' | 'stressed' | 'distressed' | 'crisis';

export type AgentRouteDecision = 'fast_path' | 'clarify_first' | 'agent_loop';

export type AgentCircadianWindow =
  | 'early_morning'
  | 'morning'
  | 'midday'
  | 'afternoon'
  | 'evening'
  | 'late_night';

export type AgentToolRiskTier = 'read' | 'tier_a' | 'tier_b' | 'tier_c';

export interface AgentActiveViewContext {
  route: string;
  selectedDate?: string;
  selectedTaskId?: string;
  selectedNotePath?: string;
  selectedRange?: {
    start: string;
    end: string;
  };
  extra?: Record<string, string | number | boolean>;
}

export interface AgentExpectedVersion {
  collection: string;
  entityId: string;
  expectedUpdatedAt?: string | null;
  expectedContentHash?: string | null;
  notePath?: string;
  date?: string;
  role?: 'primary' | 'side_effect';
  unrefreshableReason?: 'path_denied' | 'file_too_large' | 'not_file';
}

export interface AgentExportArtifact {
  artifactId: string;
  template: 'daily' | 'weekly' | 'monthly' | 'range';
  templateLabel: string;
  rangeLabel: string;
  fileName: string;
  filePath: string;
  dirDisplayPath: string;
  width: number;
  height: number;
  byteSize: number;
  thumbnailDataUrl: string;
  createdAt: string;
}

export interface AgentExportApprovalPreview {
  template: 'daily' | 'weekly' | 'monthly' | 'range';
  templateLabel: string;
  rangeLabel: string;
  targetDir: string;
  expectedFileName: string;
  reason?: string;
}

export interface AgentPendingActionDraft {
  toolCallId: string;
  toolName: string;
  riskTier: 'tier_b';
  label: string;
  summary: string;
  args: Record<string, unknown>;
  expectedVersions: AgentExpectedVersion[];
  idempotencyKey: string;
  /** 可选自定义乐观锁令牌（如笔记目录/元信息/回收站快照），随断点持久化以支持跨重启校验。 */
  customOccToken?: string;
  /** 总结图导出待确认审批卡只读预览信息（绝不开放任意磁盘路径编辑）。 */
  exportPreview?: AgentExportApprovalPreview;
}

export interface AgentToolTraceItem {
  toolCallId: string;
  toolName: string;
  step: number;
  riskTier: AgentToolRiskTier;
  status: 'succeeded' | 'awaiting_approval' | 'blocked' | 'failed';
  fromCache?: boolean;
  argumentSummary: string;
  resultSummary?: string;
  undoToken?: string;
  exportArtifact?: AgentExportArtifact;
  errorCode?: string;
  errorMessage?: string;
  durationMs: number;
  startedAt?: string;
  finishedAt?: string;
}

export interface AgentClarificationPrompt {
  question: string;
  options: string[];
}

export type AgentClarificationActionKind = 'send' | 'focus-input' | 'cancel-local';

export interface AgentClarificationOption {
  id: string;
  label: string;
  contextAppend?: string;
  actionKind?: AgentClarificationActionKind;
}

export interface AgentClarificationQuestion {
  id: string;
  question: string;
  selectionMode: 'single' | 'multi';
  allowFreeform: boolean;
  options: AgentClarificationOption[];
}

export interface AgentUsageSummary {
  promptTokens: number;
  completionTokens: number;
  cachedInputTokens: number;
  steps: number;
  durationMs: number;
}

export interface AgentRunError {
  code: string;
  message: string;
  retryable: boolean;
  statusCode?: number;
}

export type AgentRunStatus =
  | 'completed'
  | 'awaiting_approval'
  | 'clarify_required'
  | 'cancelled'
  | 'error';

export interface AgentExplicitSkillMeta {
  modeId?: string;
  modeLabel?: string;
  hasUserSupplement?: boolean;
}

export interface AgentRunInput {
  runId?: string;
  sessionId: string;
  assistantMessageId: string;
  providerPreset: AIProviderPreset;
  baseUrl?: string;
  model?: string;
  input: string;
  history?: Array<{ role: 'user' | 'assistant'; content: string }>;
  enableStreaming?: boolean;
  /** 前端联网开关显式状态（false 时后端过滤 web.search 工具并明确提示未开启联网）。 */
  webSearchEnabled?: boolean;
  reasoningEffort?: AIModelReasoningEffort;
  replyLength?: AIReplyLength;
  activeViewContext?: AgentActiveViewContext;
  allowedTools?: string[];
  maxSteps?: number;
  complexMode?: boolean;
  isProactiveSuggestion?: boolean;
  incognito?: boolean;
  /** 用户通过输入框模式标签或快捷入口显式指定的主技能名称。 */
  explicitSkill?: string;
  /** 显式模式补充元信息（用于用户轮次尾部注入补充优先级提示，不改静态 systemPrompt）。 */
  explicitSkillMeta?: AgentExplicitSkillMeta;
  /** 用户通过输入框 `@引用` 附加的本地资料摘要（仅拼入动态用户尾上下文，不改静态 systemPrompt）。 */
  attachedRefs?: AIAttachedLocalRef[];
  /** 用户自定义的换日小时（0-23），用于逻辑“今天”与感知窗口对齐。 */
  dayStartHour?: number;
  /** 用户自定义的周起始日（0=周日，1=周一）。 */
  startOfWeek?: 0 | 1;
  /** 为 true 时，在启动本轮对话前将该会话所有挂起待审批检查点原子标记为 superseded，避免旧卡叠加或续跑污染上下文。 */
  supersedePendingApprovals?: boolean;
  nowIso?: string;
}

export interface AgentRunDiagnostics {
  /** 本轮触发 XML ReAct 备用通道的模型步数。 */
  xmlFallbackSteps: number;
  /** 本轮在原生工具模式下从正文泄漏标签中打捞工具调用的模型步数。 */
  salvagedTextToolCallSteps: number;
  /** 本轮因输出触及长度上限产生空正文而自动重试的次数。 */
  lengthTruncatedRetries: number;
  /** 若最终回复由系统兜底摘要或防伪造提示替代，记录对应原因；正常回复为 null。 */
  fallbackSummaryReason?: string | null;
  /** 最后一次模型调用返回的结束原因（如 stop、tool_calls、length）。 */
  lastFinishReason?: string;
}

export interface AgentReasoningStep {
  step: number;
  text: string;
}

export interface AgentRunResult {
  ok: boolean;
  status: AgentRunStatus;
  runId: string;
  sessionId: string;
  assistantMessageId: string;
  route: AgentRouteDecision;
  emotionLevel: AgentEmotionLevel;
  circadianWindow: AgentCircadianWindow;
  surface?: AIValidationSurface;
  replyText: string;
  reasoning?: string;
  /** 按模型推理步序记录的各次思考正文，供前端时间线分步展开。 */
  reasoningSteps?: AgentReasoningStep[];
  toolTrace: AgentToolTraceItem[];
  pendingActions?: AgentPendingActionDraft[];
  pendingExpiresAt?: string;
  clarificationPrompt?: AgentClarificationPrompt;
  clarificationQuestion?: AgentClarificationQuestion;
  usageSummary: AgentUsageSummary;
  diagnostics?: AgentRunDiagnostics;
  /** 审批恢复流程中数据库写入是否已提交生效（用于后续总结步遇模型报错时向前端准确告知写入状态）。 */
  committedMutations?: boolean;
  error?: AgentRunError | null;
}

export interface AgentResumeInput {
  runId: string;
  approvedToolCallIds?: string[];
  modifiedArgsByToolCallId?: Record<string, Record<string, unknown>>;
  providerPreset: AIProviderPreset;
  baseUrl?: string;
  model?: string;
  enableStreaming?: boolean;
  /** 前端联网开关显式状态（false 时后端过滤 web.search 工具并明确提示未开启联网）。 */
  webSearchEnabled?: boolean;
  reasoningEffort?: AIModelReasoningEffort;
  nowIso?: string;
}

export interface AgentRejectInput {
  runId: string;
  reason?: string;
  nowIso?: string;
}

export interface AgentRejectResult {
  ok: boolean;
  runId: string;
  status: 'rejected' | 'not_found' | 'status_mismatch' | 'expired';
  message: string;
}

export interface AgentRefreshPendingInput {
  runId: string;
  nowIso?: string;
}

export interface AgentRefreshPendingResult {
  ok: boolean;
  runId: string;
  status: 'refreshed' | 'not_found' | 'status_mismatch' | 'expired' | 'unrefreshable' | 'error';
  message: string;
  pendingRun?: AgentPendingRunSummary;
}

export interface AgentListPendingOptions {
  /** 是否允许读取指定无痕会话的内存暂存待审批运行。 */
  incognito?: boolean;
}

export type AgentPendingRunStatus =
  | 'awaiting_approval'
  | 'resumed'
  | 'rejected'
  | 'expired'
  | 'superseded';

export interface AgentPendingRunSummary {
  runId: string;
  sessionId: string;
  assistantMessageId: string;
  status: AgentPendingRunStatus;
  pendingActions: AgentPendingActionDraft[];
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface AgentUndoInput {
  undoToken: string;
  toolName?: string;
  summary?: string;
  /** 检测到助手写入后用户又手动编辑过时，强制覆盖还原。 */
  force?: boolean;
}

export interface AgentUndoResult {
  ok: boolean;
  message: string;
  changedKeys?: string[];
  /** 是否因助手修改后记录又被手动编辑而触发撤销冲突保护。 */
  conflict?: boolean;
  /** 撤销冲突时面向用户的中文提示文案。 */
  conflictMessage?: string;
}

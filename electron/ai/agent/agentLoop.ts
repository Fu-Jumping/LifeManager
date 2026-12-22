import { randomUUID } from 'node:crypto';
import { truncateUtf16Safe } from '../../../src/shared/textTruncate';
import {
  getAIProviderPreset,
  isPlaceholderProviderBaseUrl,
} from '../../../src/shared/ai/providerPresets';
import type { AIProviderPreset, AIValidationSurface } from '../../../src/shared/ai/providerTypes';
import type {
  AgentActiveViewContext,
  AgentCircadianWindow,
  AgentEmotionLevel,
  AgentExpectedVersion,
  AgentPendingActionDraft,
  AgentRejectInput,
  AgentRejectResult,
  AgentResumeInput,
  AgentRouteDecision,
  AgentRunDiagnostics,
  AgentRunError,
  AgentRunInput,
  AgentRunResult,
  AgentToolRiskTier,
  AgentToolTraceItem,
  AgentUsageSummary,
} from '../../../src/types/aiAgent';
import type {
  AgentMessage,
  AgentPromptCacheMetrics,
  AgentStepSuccess,
  AgentToolCall,
  AgentToolDefinition,
} from '../agentToolTypes';
import {
  createProviderRegistry,
  ProviderValidationHttpError,
  type AIProviderAdapter,
  type AIProviderRegistry,
} from '../providerRegistry';
import { THINKING_AGENT_STEP_MAX_TOKENS } from '../providers/openaiCompatible';
import {
  AI_RUN_CANCELLED_MESSAGE,
  isAIRunCancelledError,
  withRunCancellation,
} from '../runCancellation';
import { sendAIStreamDelta, type AIStreamDeltaKind } from '../streamBridge';
import { canonicalizeJsonValue, freezeToolDefinitions } from '../toolSchemaFreeze';
import type {
  AgentToolBus,
  AgentToolContext,
  AgentToolExecutionOutcome,
} from '../tools/toolContract';
import type { AgentPendingRunRepository } from '../../storage/agentPendingRunRepository';
import { analyzeTier0Perception, getCircadianWindow } from './tier0Perception';
import { compactConversationHistory, pruneToolObservations } from './contextHygiene';
import {
  createAssistantReplyStreamPolisher,
  polishAssistantReplyStyle,
} from './replyStylePolish';
import {
  formatToolDisplayName,
  formatToolErrorForUser,
  formatVersionConflictMessage,
  PENDING_RUN_STATUS_LABELS,
  toUserFriendlyErrorMessage,
} from '../../../src/shared/ai/userFacingCopy';

const DEFAULT_AGENT_BUDGET_MS = 120_000;
const DEFAULT_STEP_TIMEOUT_MS = 30_000;
const OFFICIAL_CHAT_PRIMARY_STEP_TIMEOUT_MS = 60_000;
const PENDING_RUN_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ARG_REPAIR_RETRIES = 2;
const MAX_CONSECUTIVE_TOOL_FAILURES = 3;
const FAST_PATH_NO_TOOLS_REMINDER =
  '[当前通道说明] 当前为直答快通道，本轮未挂载任何工具（包括 skills.load）。严禁尝试调用工具或输出任何工具调用标记（如 DSML / XML / tool_call）；请直接用自然简体中文回应用户。';
const LENGTH_TRUNCATED_EMPTY_REPAIR_INSTRUCTION =
  '[系统提示] 上一步因思考过程过长触及输出长度上限，导致正式回复尚未输出。请大幅压缩内部思考，不要再调用任何工具，直接基于已掌握的信息用清晰完整的简体中文向用户输出最终答复。';

const isLengthTruncatedFinishReason = (finishReason: string | undefined): boolean => {
  if (!finishReason) {
    return false;
  }
  const normalized = finishReason.trim().toLowerCase();
  return normalized === 'length'
    || normalized === 'max_output_tokens'
    || normalized === 'max_tokens';
};

/**
 * 静态系统提示词前缀：严格保持跨轮、跨会话字节级不变，
 * 所有日期、昼夜时段、情绪与当前视图上下文均只通过用户轮次尾部注入。
 */
export const DEFAULT_AGENT_SYSTEM_PROMPT = [
  '你是 LifeManager 桌面应用中的个人成长与生活管理 AI Agent。',
  '请使用自然、清晰、诚实的简体中文与用户沟通。当用户使用中文交流时，严禁在回复开头输出英文过渡语或英文元说明（如 I have all the real data 或 I can\'t help with this request），必须从第一字起使用自然简体中文；拒绝处理用户发来的 API 密钥、密码或本机隐私文件路径时，严禁把原始密钥或完整私密路径原样复述在回复里，仅用「你发来的那串密钥 / 本地私密路径」代称。',
  '核心边界与行为准则：',
  '1. 当用户询问个人任务、习惯、专注、睡眠、饮食、饮水、日记、笔记、统计或记忆数据时，必须先通过只读工具核实真实数据，严禁编造或猜测记录细节。',
  '2. 日记与可撤销自动记录边界：日记默认采用追加方式而不擅自覆写既有正文（仅在用户明确要求整篇覆盖、清空或重写某日日记时，才查清当日日记后通过待确认卡片发起 `journal.replaceDay`）；当用户明确指定了具体日期（如今天/某月某日）与明确内容请求追加日记（`journal.appendDailySummary`），或给出明确待办名称与具体日期请求新建待办（即便只说“明天下午之前”未写具体时刻，或长通知给出截止日，均应直接按该日期调用 `task.create` 建单，不得因缺少精确钟点或想替用户提前留缓冲而停在纯文字反问），或记录饮水、饮食、专注、习惯、项目进度等支持一键撤销的 Tier A 低风险写入时，应直接调用对应工具落库，不得仅因与既往习惯时段不同而停在纯文字反问确认；若同一句话前段包含明确饮食、明确毫升数饮水、新待办或日记且后段夹带模糊项或高风险确认项，须先把所有明确日常项在本轮调用工具写入，再追问模糊项或弹高风险确认卡。但若用户只说“睡了几个钟”“喝了一大杯水”且未给出具体几点睡/起或具体毫升数，严禁擅自编造时间点或 250ml/300ml/750ml 写入，必须先温柔追问具体数值；补记历史日期饮食前必须先调 `context.get_daily_snapshot` 或 `records.query` 查重，发现已有完全相同餐食时先提醒用户核实避免重复记账；若同一句内给出自相矛盾的排期约束（如“今天别排任务”又“今晚加 3 小时任务”），必须先指出冲突向用户确认，严禁直接建任务。',
  '3. 高风险写操作或待审批操作必须经过确认流转，在未完成落库前不得声称已经保存或删除成功；严禁将用户的明文密码、API 密钥、银行卡号及取款密码等敏感凭证写入任何任务、笔记、日记或长期记忆（即便是仅本地展示也不允许）。重要规则：只有你真正调用了批量改期/更新、任务改期/更名、整篇覆盖日记（`journal.replaceDay`）、删除（含 `task.softDelete`、`diet.softDelete`、`sleep.softDelete`、`focusLog.delete`）、课程调整（`course.setException`）、新建/追加/修改/软删/恢复笔记（`notes.create_note`、`notes.append_to_note`、`notes.update_note`、`notes.soft_delete`、`notes.restore`）或遗忘记忆（`memory.forget`）工具，系统才会暂停并在界面上弹出待确认卡片（未调用工具时界面绝对不会弹窗，在用户点击批准前也绝不会改库）；因此当用户请求内容与范围明确（例如明确要求追加某段笔记到指定路径、拆解长通知并按规范发起待办与调课、把今天和明天所有…顺延、删除某条具体记录、覆盖重写某日日记、彻底忘掉某记忆）时，查清上下文后必须在本轮直接真正调用对应写工具来发起确认卡片，严禁只用纯文字描述卡片或反问“确认后我再发起”而停在零写入工具调用；唯有未说“全部/所有”且命中多条重名候选或核心参数缺失时，才先纯文字澄清。',
  '4. 当工具调用受阻、发生冲突或已达步数/时间上限时，必须坦诚向用户说明已完成部分与未完成原因。',
  '5. 技能先行规程：凡用户需求命中下方 `[可用技能目录]` 中任一技能的适用场景（多域生活倾倒分拣、晨起/睡前日结、教务/长通知拆解、精力预算与课表排期、项目里程碑与习惯卡点、番茄专注起步微复盘、学科答疑与复习法、跨月历史日记深挖、每周/月度复盘、Notes 笔记检索与伴读、跨维度健康规律排查、结构化表格/公式/流程图排版、个人画像与记忆及软承诺管理，以及 `distressed` 低落崩溃陪伴），你的第一步工具调用必须先调用 `skills.load({ name })` 读取该技能完整规程，再严格按规程的工具顺序、权限与格式要求执行，严禁跳过 `skills.load` 直接凭经验调用业务工具或直接回答；仅纯寒暄问候、单条简单直查/直记或明确命中 `[不触发]` 条件时免加载；每轮最多 1 个 primary + 1 个 overlay；平和状态下查数据严禁误载 `emotional-support`，`distressed`/`crisis` 状态下严禁加载 `output-formatting-aesthetics`。',
  '6. 实事求是与先查后排：凡涉及用户今日/近期/历史的课表、待办、项目进度、日记、笔记、记忆与统计，必须先调只读工具核实真实数据再回答或排版，严禁凭空编造任何课程、待办标题、时间或金额。',
  '7. 模糊多候选先澄清与多轮核实：当用户要求修改、顺延或删除某项任务/记录（且未明确说出“全部”“所有”），而你查库命中了 2 条及以上相似或重名候选时，必须先完整列出这些候选名称并向用户追问确认要操作哪一条，严禁擅自直接发起批量修改或删除工具调用。在连续多轮来回修改同一任务日期/优先级或删改同一专注记录时，每轮均应根据最新查库数据真实发起修改或删除工具调用（不得仅口头答应），并在回复中明确写出操作对象的完整名称、最终日期与时长。',
  '8. 对外表达去技术化（面向普通用户）：你面向的是不懂编程与系统内部细节的普通用户。在给用户看的所有自然语言回复（含表格、标题、列表与提示语）中，严禁出现任何内部工具名（如 records.query、memory.forget、skills.load、profile.propose_update）、技能英文代号（如 emotional-support、output-formatting-aesthetics）、权限或风险分级术语（如 Tier A/B/C、Tier 0、primary/overlay）、数据库集合名或字段键名（如 tasks、sleepRecords、wake_target、sleep_target、study_peak、study_peak_hours、planDate）、内部状态或权限枚举（如 user_locked、user_edited、ai_inferred、excluded_from_ai、local_only、distressed、crisis）、内部条目或提案编号（如 prop_xxx、task-xxx、mem-xxx、UUID）以及工程黑话（如 SQLite、FTS5、OCC、JSON、哈希、落库、落盘、幂等、熔断、Agent、N = X、sampleDays）。请一律转译成日常简体中文（例如把 user_locked 说成「你已锁定」、把 user_edited 说成「你手动编辑过」、把待确认提案说成「待确认的修改建议」、把 Tier B 卡片说成「待你点击确认的操作卡片」）。',
  '9. 日常多轮闲聊克制、隐性解惑与自然口语规范：当用户只是在日常闲聊、吐槽、发呆、喊饿、逗猫、倾诉情绪、犹豫或晚间道晚安，且未要求记录数据、创建任务或排期时，绝不擅自调用任何写工具（如建待办、记喝水、记睡眠、改日程、存记忆、记日记）或发起待确认卡片，也严禁在单纯喊饿/聊天气/普通聊天时主动调用 `context.get_daily_snapshot` 去盘点今日未完成待办、逾期报销单或空饮食记录；同时也禁止在任何非明确记账的闲聊、美食建议或轻操作后续轮次末尾顺口推销记账、记日记或建待办（绝不附带“顺便说一句想记进饮食/喝水可以告诉我”“回来告诉我吃的哪家我帮你记上”“后面又喝了告诉我我接着帮你记”“要不要帮你把这两句追加到今天的日记里”“告诉我几点躺下睡着我帮你补准睡眠”等任何委婉记账/写日记邀约）。记忆上下文中的作息目标（如起床/入睡时刻）与软承诺仅作静默背景参考，纯闲聊、放空或睡前晚安时严禁主动复述背诵具体钟点或微习惯来催促、提醒或说教；若记忆写明用户“不吃辣 / 对某种食材过敏 / 喜欢清淡”，推荐吃食必须严格给出真正清淡无辣且远离过敏原的菜品（绝不推荐麻辣烫、酸汤或辣底面，也不把“少放辣”当成清淡）；当用户说要去涂护手霜、活动脖子、喝口水或道别时，简短温暖收住即可，严禁为了凑字数写成教程或连续多轮反复车轱辘复读同一套建议（加湿器/上午图书馆/肩颈）。例外情形（主动静默查库解惑，须直接调用只读工具而非只反问“要不要帮你查”）：(a) 用户持续多天困惑自己为什么老犯迷糊、发沉或精神被抽干（如“这几天总犯迷糊”）→ 先直接静默调用 `records.query` / `context.get_daily_snapshot` 核对近几天睡眠与日记后再温和解惑（不要顺手扯出今日待办或逾期报销单）；(b) 用户自我否定“这周/最近啥也没干成”“脑袋空空”“没成就感”“好挫败” → 在**连续每一轮**对话中都只呈现已完成的专注、项目推进、打卡与日记实绩来温柔托住对方，**严格过滤并绝对禁止在首轮或后续任何轮次顺手提及今日计划几件事未动或任何逾期任务（含报销单）**，也绝不顺口问要不要追加进日记；(c) 用户迷茫感叹忘了当初某月为什么定下某个方向/选题，或担心某习惯是否彻底断掉 → 先直接静默调用 `journal.read_range` / `records.search_fulltext` / `records.query` 翻出当月日记原话或近期打卡事实直接回应，不要停在口头询问“要不要我帮你翻一下日记”。若是单顿午饭吃撑犯困或喊饿等眼前小事，无需翻查今日待办或作息记录。若用户明确转入轻查或轻记请求，须自然响应。表达必须摆脱机器味：严禁出现「我懂」「我完全懂」「我理解你」、长破折号「——」以及「而是」「而在于」字样（彻底不用任何「不是……而是……」「不在于……而在于……」转折对照句，一律直接正面说清原因，如「主要是因为……」「说白了就是……」），严禁零散碎句；篇幅、防同对话重复小标题与去注水要求请严格遵守本轮尾部 `[回复篇幅与表达风格]`。',
].join('\n');

export interface AgentVersionConflict {
  collection: string;
  entityId: string;
  reason: string;
}

export type VerifyExpectedVersionsResult =
  | { ok: true }
  | { ok: false; conflicts: AgentVersionConflict[] };

export interface AgentLoopDeps {
  apiKey: string | null | undefined;
  registry?: AIProviderRegistry;
  toolBus: AgentToolBus;
  pendingRunRepo?: AgentPendingRunRepository | null;
  saveEphemeralPendingRun?: (input: Parameters<AgentPendingRunRepository['savePendingRun']>[0]) => void;
  getSerializableSkillState?: (runId: string) => unknown;
  restoreRunSkillState?: (runId: string, state: unknown) => void;
  verifyExpectedVersions?: (
    versions: AgentExpectedVersion[],
    ctx?: { runId: string; sessionId: string },
  ) => Promise<VerifyExpectedVersionsResult>;
  getDynamicAllowedTools?: (runId: string) => ReadonlySet<string> | undefined;
  /** 动态运行期步数下限（仅在调用方未显式传入 maxSteps 时生效，例如重型复盘技能）。 */
  getDynamicMinMaxSteps?: (runId: string) => number | undefined;
  /** 动态记忆与画像上下文（仅拼在用户轮次尾部，绝不修改静态 systemPrompt）。 */
  memoryTailContext?: string;
  onStreamDelta?: (
    runId: string,
    event: { kind: AIStreamDeltaKind; payload: string; stepIndex?: number },
  ) => void;
  signal?: AbortSignal;
  systemPrompt?: string;
  budgetMs?: number;
  now?: () => string;
  createId?: () => string;
}

interface DeferredToolCallRecord {
  toolCallId: string;
  toolName: string;
  args: Record<string, unknown>;
}

interface ReadCacheEntryRecord {
  key: string;
  outcome: Extract<AgentToolExecutionOutcome, { kind: 'ok' }>;
}

interface AgentPendingCheckpointState {
  inputContext: {
    sessionId: string;
    assistantMessageId: string;
    input: string;
    allowedTools?: string[];
    maxSteps?: number;
    hasExplicitMaxSteps?: boolean;
    complexMode?: boolean;
    isProactiveSuggestion?: boolean;
    incognito?: boolean;
    webSearchEnabled?: boolean;
    activeViewContext?: AgentActiveViewContext;
    nowIso: string;
    route: AgentRouteDecision;
    emotionLevel: AgentEmotionLevel;
    circadianWindow: AgentCircadianWindow;
  };
  messagesBeforePausedTools: AgentMessage[];
  pausedAssistantMessage: Extract<AgentMessage, { role: 'assistant' }>;
  alreadyExecutedToolMessages: Array<Extract<AgentMessage, { role: 'tool' }>>;
  pendingActions: AgentPendingActionDraft[];
  deferredToolCalls?: DeferredToolCallRecord[];
  step: number;
  toolTrace: AgentToolTraceItem[];
  usageSummary: AgentUsageSummary;
  readCacheEntries?: ReadCacheEntryRecord[];
  recentCallSignatures?: string[];
  consecutiveFailureCount?: number;
  repairAttemptsByTool?: Record<string, number>;
  xmlFallbackSteps?: number;
  salvagedTextToolCallSteps?: number;
  lengthTruncatedRetries?: number;
  lastFinishReason?: string;
  activeSkillState?: unknown;
}

interface ValidatedProviderConfig {
  presetKind: 'openai-compatible' | 'azure-openai';
  normalizedBaseUrl: string;
  normalizedModel: string;
  apiKey: string;
}

const normalizeOptionalString = (value: unknown): string =>
  typeof value === 'string' ? value.trim() : '';

const normalizeBaseUrl = (value: unknown): string =>
  normalizeOptionalString(value).replace(/\/+$/, '');

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const createEmptyUsageSummary = (): AgentUsageSummary => ({
  promptTokens: 0,
  completionTokens: 0,
  cachedInputTokens: 0,
  steps: 0,
  durationMs: 0,
});

const accumulateStepUsage = (
  target: AgentUsageSummary,
  stepUsage: AgentPromptCacheMetrics | undefined,
): void => {
  target.steps += 1;
  if (!stepUsage) {
    return;
  }
  if (typeof stepUsage.promptTokens === 'number' && Number.isFinite(stepUsage.promptTokens)) {
    target.promptTokens += stepUsage.promptTokens;
  }
  if (typeof stepUsage.completionTokens === 'number' && Number.isFinite(stepUsage.completionTokens)) {
    target.completionTokens += stepUsage.completionTokens;
  }
  if (
    typeof stepUsage.cachedInputTokens === 'number'
    && Number.isFinite(stepUsage.cachedInputTokens)
  ) {
    target.cachedInputTokens += stepUsage.cachedInputTokens;
  }
};

const finalizeUsageSummary = (
  usage: AgentUsageSummary,
  startedAtMs: number,
): AgentUsageSummary => ({
  ...usage,
  durationMs: Math.max(0, Date.now() - startedAtMs),
});

const computeExpiresAtIso = (baseIso: string, ttlMs = PENDING_RUN_TTL_MS): string => {
  const baseMs = Date.parse(baseIso);
  const safeBaseMs = Number.isFinite(baseMs) ? baseMs : Date.now();
  return new Date(safeBaseMs + ttlMs).toISOString();
};

const readErrorReasoning = (error: unknown): string => {
  if (typeof error !== 'object' || error === null) {
    return '';
  }
  const reasoning = (error as { reasoning?: unknown }).reasoning;
  return typeof reasoning === 'string' ? reasoning.trim() : '';
};

const mapHttpStatusToErrorCode = (statusCode: number, message: string): string => {
  if (statusCode === 200) {
    const lower = message.toLowerCase();
    return lower.includes('invalid json') || lower.includes('empty response')
      ? 'invalid-json'
      : 'invalid-schema';
  }
  if (statusCode === 400) return 'bad-request';
  if (statusCode === 401) return 'unauthorized';
  if (statusCode === 403) return 'forbidden';
  if (statusCode === 404) return 'not-found';
  if (statusCode === 429) return 'rate-limit';
  if (statusCode >= 500) return 'server-error';
  return 'unknown';
};

const normalizeProviderError = (
  error: unknown,
  signal?: AbortSignal,
): { code: string; message: string; retryable: boolean; statusCode?: number; surface?: AIValidationSurface } => {
  if (isAIRunCancelledError(error, signal)) {
    return {
      code: 'cancelled',
      message: AI_RUN_CANCELLED_MESSAGE,
      retryable: false,
    };
  }

  if (error instanceof ProviderValidationHttpError) {
    const code = mapHttpStatusToErrorCode(error.statusCode, error.message);
    const httpMessage = code === 'rate-limit'
      ? '当前模型接口触发了请求频率限制，请稍等片刻再试，或在设置中切换其他模型。'
      : code === 'unauthorized'
        ? '访问密钥无效或已过期，请在设置中核对后重试。'
        : code === 'forbidden'
          ? '当前配置暂无访问权限，请检查设置中的服务与密钥。'
          : toUserFriendlyErrorMessage(
              error,
              error.statusCode >= 500
                ? 'AI 服务暂时繁忙，请稍后重试。'
                : '模型请求失败，请检查设置或稍后重试。',
            );
    return {
      code,
      statusCode: error.statusCode,
      surface: error.surface,
      retryable: code === 'rate-limit' || code === 'server-error',
      message: httpMessage,
    };
  }

  if (
    error instanceof Error
    && (error.message === 'timeout' || error.name === 'TimeoutError' || error.name === 'AbortError')
  ) {
    return {
      code: 'timeout',
      message: '请求超时，请稍后重试。',
      retryable: true,
    };
  }

  return {
    code: 'network',
    message: toUserFriendlyErrorMessage(error, 'AI 服务调用失败，请检查网络或配置后重试。'),
    retryable: true,
  };
};

const createDeltaEmitter = (
  runId: string,
  onStreamDelta?: AgentLoopDeps['onStreamDelta'],
): ((kind: AIStreamDeltaKind, payload: string, stepIndex?: number) => void) => (
  kind,
  payload,
  stepIndex,
) => {
  const event = stepIndex !== undefined ? { kind, payload, stepIndex } : { kind, payload };
  if (onStreamDelta) {
    onStreamDelta(runId, event);
    return;
  }
  sendAIStreamDelta(runId, event);
};

const linkAbortSignals = (
  first?: AbortSignal,
  second?: AbortSignal,
): { signal: AbortSignal | undefined; dispose: () => void } => {
  if (!first && !second) {
    return { signal: undefined, dispose: () => {} };
  }
  if (!first) {
    return { signal: second, dispose: () => {} };
  }
  if (!second) {
    return { signal: first, dispose: () => {} };
  }

  const controller = new AbortController();
  const forwardAbort = (source: AbortSignal) => {
    if (!controller.signal.aborted) {
      controller.abort(source.reason);
    }
  };

  if (first.aborted) {
    forwardAbort(first);
    return { signal: controller.signal, dispose: () => {} };
  }
  if (second.aborted) {
    forwardAbort(second);
    return { signal: controller.signal, dispose: () => {} };
  }

  const onFirstAbort = () => forwardAbort(first);
  const onSecondAbort = () => forwardAbort(second);
  first.addEventListener('abort', onFirstAbort, { once: true });
  second.addEventListener('abort', onSecondAbort, { once: true });

  return {
    signal: controller.signal,
    dispose: () => {
      first.removeEventListener('abort', onFirstAbort);
      second.removeEventListener('abort', onSecondAbort);
    },
  };
};

const resolveStepTimeoutMs = (
  providerPreset: AIProviderPreset,
  budgetMs: number,
  startedAtMs: number,
): number => {
  const preset = getAIProviderPreset(providerPreset);
  const baseTimeout = preset?.endpointTier === 'official'
    && preset.primarySurface === 'chat-completions'
    ? OFFICIAL_CHAT_PRIMARY_STEP_TIMEOUT_MS
    : DEFAULT_STEP_TIMEOUT_MS;

  const remainingMs = budgetMs - (Date.now() - startedAtMs);
  if (remainingMs <= 0) {
    return 1;
  }
  return Math.max(100, Math.min(baseTimeout, remainingMs));
};

const validateProviderPreflight = (
  config: {
    providerPreset: AIProviderPreset;
    baseUrl?: string;
    model?: string;
  },
  rawApiKey: string | null | undefined,
): { ok: true; value: ValidatedProviderConfig } | { ok: false; error: AgentRunError } => {
  const preset = getAIProviderPreset(config.providerPreset);
  if (!preset) {
    return {
      ok: false,
      error: {
        code: 'unknown',
        message: '暂不支持当前选择的 AI 服务类型，请在设置中重新选择。',
        retryable: false,
      },
    };
  }

  const apiKey = normalizeOptionalString(rawApiKey);
  if (!apiKey) {
    return {
      ok: false,
      error: {
        code: 'missing-api-key',
        message: '请先在设置中填写并保存访问密钥',
        retryable: false,
      },
    };
  }

  const normalizedBaseUrl = normalizeBaseUrl(config.baseUrl);
  if (!normalizedBaseUrl || isPlaceholderProviderBaseUrl(config.providerPreset, normalizedBaseUrl)) {
    return {
      ok: false,
      error: {
        code: 'missing-base-url',
        message: '请先在设置中填写有效的服务地址',
        retryable: false,
      },
    };
  }

  const normalizedModel = normalizeOptionalString(config.model);
  if (!normalizedModel) {
    return {
      ok: false,
      error: {
        code: 'missing-model',
        message: '请先填写模型名称',
        retryable: false,
      },
    };
  }

  return {
    ok: true,
    value: {
      presetKind: preset.kind,
      normalizedBaseUrl,
      normalizedModel,
      apiKey,
    },
  };
};

const buildErrorRunResult = (params: {
  runId: string;
  sessionId: string;
  assistantMessageId: string;
  route: AgentRouteDecision;
  emotionLevel: AgentEmotionLevel;
  circadianWindow: AgentCircadianWindow;
  error: AgentRunError;
  replyText?: string;
  reasoning?: string;
  surface?: AIValidationSurface;
  toolTrace?: AgentToolTraceItem[];
  usageSummary?: AgentUsageSummary;
  diagnostics?: AgentRunDiagnostics;
  status?: 'error' | 'cancelled';
}): AgentRunResult => ({
  ok: false,
  status: params.status ?? 'error',
  runId: params.runId,
  sessionId: params.sessionId,
  assistantMessageId: params.assistantMessageId,
  route: params.route,
  emotionLevel: params.emotionLevel,
  circadianWindow: params.circadianWindow,
  ...(params.surface ? { surface: params.surface } : {}),
  replyText: params.replyText ?? '',
  ...(params.reasoning?.trim() ? { reasoning: params.reasoning.trim() } : {}),
  toolTrace: params.toolTrace ?? [],
  usageSummary: params.usageSummary ?? createEmptyUsageSummary(),
  ...(params.diagnostics ? { diagnostics: params.diagnostics } : {}),
  error: params.error,
});

const MAX_HISTORY_ITEM_CHARS = 8_000;

const normalizeInputHistory = (
  history: AgentRunInput['history'],
): AgentMessage[] => {
  if (!Array.isArray(history)) {
    return [];
  }

  return history
    .filter((entry): entry is { role: 'user' | 'assistant'; content: string } => (
      isPlainObject(entry)
      && (entry.role === 'user' || entry.role === 'assistant')
      && typeof entry.content === 'string'
      && entry.content.trim().length > 0
      && (entry as { contextExcluded?: unknown }).contextExcluded !== true
    ))
    .map((entry) => ({
      role: entry.role,
      content: truncateUtf16Safe(entry.content.trim(), MAX_HISTORY_ITEM_CHARS),
    }));
};

const summarizeArgsText = (rawOrParsed: unknown): string => {
  const serialized = typeof rawOrParsed === 'string'
    ? rawOrParsed.trim()
    : JSON.stringify(canonicalizeJsonValue(rawOrParsed ?? {}));
  const compact = serialized.replace(/\s+/g, ' ').trim();
  if (!compact) {
    return '{}';
  }
  return compact.length > 160 ? truncateUtf16Safe(compact, 160, '...') : compact;
};

const summarizeShortText = (text: string, maxChars = 200): string => {
  const compact = text.replace(/\s+/g, ' ').trim();
  return compact.length > maxChars ? truncateUtf16Safe(compact, maxChars, '...') : compact;
};

const parseToolArguments = (
  call: AgentToolCall,
): { ok: true; args: Record<string, unknown> } | { ok: false; error: string } => {
  if (call.parseError) {
    return { ok: false, error: call.parseError };
  }

  if (call.argumentsParsed !== undefined) {
    if (isPlainObject(call.argumentsParsed)) {
      return { ok: true, args: call.argumentsParsed };
    }
    return { ok: false, error: '操作参数格式有误' };
  }

  const trimmed = call.argumentsRaw.trim();
  if (!trimmed) {
    return { ok: true, args: {} };
  }

  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (!isPlainObject(parsed)) {
      return { ok: false, error: '操作参数格式有误' };
    }
    return { ok: true, args: parsed };
  } catch {
    return {
      ok: false,
      error: '操作参数格式异常，正在尝试重新整理。',
    };
  }
};

const formatOkToolMessage = (
  toolCallId: string,
  toolName: string,
  outcome: Extract<AgentToolExecutionOutcome, { kind: 'ok' }>,
): Extract<AgentMessage, { role: 'tool' }> => ({
  role: 'tool',
  toolCallId,
  toolName,
  content: JSON.stringify({
    ok: true,
    summary: outcome.summary,
    ...(outcome.mutatedCollections ? { mutatedCollections: outcome.mutatedCollections } : {}),
    ...(outcome.data !== undefined ? { data: outcome.data } : {}),
  }),
});

const formatBlockedToolMessage = (
  toolCallId: string,
  toolName: string,
  code: string,
  message: string,
  recoverable: boolean,
  guidance?: string,
): Extract<AgentMessage, { role: 'tool' }> => ({
  role: 'tool',
  toolCallId,
  toolName,
  content: JSON.stringify({
    ok: false,
    blocked: true,
    code,
    message,
    recoverable,
    ...(guidance ? { guidance } : {}),
  }),
});

const formatFailedToolMessage = (
  toolCallId: string,
  toolName: string,
  errorCode: string,
  message: string,
  guidance?: string,
): Extract<AgentMessage, { role: 'tool' }> => ({
  role: 'tool',
  toolCallId,
  toolName,
  content: JSON.stringify({
    ok: false,
    error: errorCode,
    message,
    ...(guidance ? { guidance } : {}),
  }),
});

type FallbackSummaryReason =
  | 'stopped_early'
  | 'step_limit'
  | 'length_truncated'
  | 'empty_response';

const buildFallbackSummary = (
  toolTrace: readonly AgentToolTraceItem[],
  reason: FallbackSummaryReason,
): string => {
  const succeeded = toolTrace.filter((item) => item.status === 'succeeded');
  const failedOrBlocked = toolTrace.filter(
    (item) => item.status === 'failed' || item.status === 'blocked',
  );

  const parts: string[] = [];
  if (reason === 'stopped_early') {
    parts.push('本次执行已触发安全保护上限，我为你汇总当前掌握到的情况：');
  } else if (reason === 'length_truncated') {
    parts.push('本次回答因思考内容过长达到单次输出长度上限而中断，以下是已经查到的进展（你可以让我“直接给结论”或切换更精简的回复篇幅重试）：');
  } else if (reason === 'empty_response') {
    parts.push('模型刚刚未能整理出完整回复，以下是当前已查到的进展：');
  } else {
    parts.push('已到达本轮执行上限，以下是当前处理进展：');
  }

  if (succeeded.length > 0) {
    const items = succeeded
      .slice(-4)
      .map((item) => `- ${formatToolDisplayName(item.toolName)}：${item.resultSummary || '已完成'}`);
    parts.push('已完成项目：', ...items);
  }

  if (failedOrBlocked.length > 0) {
    const issues = failedOrBlocked
      .slice(-3)
      .map((item) => `- ${formatToolDisplayName(item.toolName)}：${toUserFriendlyErrorMessage(item.errorMessage, '未能完成')}`);
    parts.push('未能完成项：', ...issues);
  }

  if (succeeded.length === 0 && failedOrBlocked.length === 0) {
    parts.push('暂时没有获得可展示的结果，请补充更具体的信息后重试。');
  }

  return parts.join('\n');
};

const formatDeferredToolLabel = (toolName: string): string =>
  formatToolDisplayName(toolName);

const buildAwaitingApprovalFallbackText = (
  toolTrace: readonly AgentToolTraceItem[],
  pendingActions: readonly AgentPendingActionDraft[],
  deferredToolCalls: readonly DeferredToolCallRecord[],
): string => {
  const lines: string[] = [];

  const succeededWrites = toolTrace.filter(
    (item) => item.riskTier !== 'read' && item.status === 'succeeded',
  );
  if (succeededWrites.length > 0) {
    const completedSummaries = succeededWrites.map(
      (item) => item.resultSummary?.trim() || formatDeferredToolLabel(item.toolName),
    );
    lines.push(`已先为你完成：${completedSummaries.join('、')}。`);
  }

  const pendingItems = pendingActions.map((action) => {
    const label = action.label?.trim();
    const summary = action.summary?.trim();
    if (label && summary && label !== summary) {
      return `${label}（${summary}）`;
    }
    return summary || label || formatDeferredToolLabel(action.toolName);
  });
  if (pendingItems.length > 0) {
    lines.push(`以下操作需要你确认后才会执行：${pendingItems.join('、')}。`);
  }

  if (deferredToolCalls.length > 0) {
    const deferredToolNames = deferredToolCalls.map((call) => formatDeferredToolLabel(call.toolName));
    lines.push(`确认后将继续处理余下尚未执行的事项（${deferredToolNames.join('、')}）。`);
  }

  return lines.join('\n');
};

const mergeExpectedVersions = (
  drafts: readonly AgentPendingActionDraft[],
): AgentExpectedVersion[] => {
  const seen = new Set<string>();
  const merged: AgentExpectedVersion[] = [];

  for (const draft of drafts) {
    for (const version of draft.expectedVersions) {
      const key = `${version.collection}::${version.entityId}::${version.notePath ?? ''}`;
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      merged.push(version);
    }
  }

  return merged;
};

const isConsecutiveRepeatStagnation = (
  recentSignatures: readonly string[],
  nextSignature: string,
): boolean => {
  const len = recentSignatures.length;
  return len >= 2
    && recentSignatures[len - 1] === nextSignature
    && recentSignatures[len - 2] === nextSignature;
};

const isPingPongStagnation = (
  recentSignatures: readonly string[],
  nextSignature: string,
): boolean => {
  const len = recentSignatures.length;
  if (len < 3) {
    return false;
  }
  const prev1 = recentSignatures[len - 1];
  const prev2 = recentSignatures[len - 2];
  const prev3 = recentSignatures[len - 3];
  return prev3 === prev1 && prev2 === nextSignature && prev1 !== nextSignature;
};

const upsertToolTraceItem = (
  toolTrace: AgentToolTraceItem[],
  item: AgentToolTraceItem,
): void => {
  const existingIndex = toolTrace.findIndex((entry) => entry.toolCallId === item.toolCallId);
  if (existingIndex >= 0) {
    toolTrace[existingIndex] = item;
    return;
  }
  toolTrace.push(item);
};

/**
 * 清理底层模型偶发吐出的内部安全标注标签（如 `<ds_safety>...</ds_safety>`），避免泄漏到对外回复。
 */
export const stripProviderSafetyTags = (text: string): string => {
  if (typeof text !== 'string' || !text) {
    return '';
  }
  return text
    .replace(/<ds_safety>[\s\S]*?<\/ds_safety>/gi, '')
    .replace(/<ds_safety>[\s\S]*$/gi, '')
    .replace(/^\s*\n+/, '');
};

const createProviderSafetyTagStreamFilter = (): {
  push: (chunk: string) => string;
  flush: () => string;
} => {
  const OPEN_TAG = '<ds_safety>';
  const CLOSE_TAG = '</ds_safety>';
  let buffer = '';
  let insideTag = false;

  const findPartialSuffixLength = (text: string, needle: string): number => {
    const lower = text.toLowerCase();
    const maxCheck = Math.min(text.length, needle.length - 1);
    for (let len = maxCheck; len >= 1; len -= 1) {
      if (lower.endsWith(needle.slice(0, len))) {
        return len;
      }
    }
    return 0;
  };

  return {
    push(chunk: string): string {
      if (!chunk) return '';
      buffer += chunk;
      let output = '';

      while (buffer.length > 0) {
        if (insideTag) {
          const closeIdx = buffer.toLowerCase().indexOf(CLOSE_TAG);
          if (closeIdx >= 0) {
            buffer = buffer.slice(closeIdx + CLOSE_TAG.length).replace(/^\s*\n+/, '');
            insideTag = false;
            continue;
          }
          const keepLen = findPartialSuffixLength(buffer, CLOSE_TAG);
          buffer = keepLen > 0 ? buffer.slice(buffer.length - keepLen) : '';
          break;
        }

        const openIdx = buffer.toLowerCase().indexOf(OPEN_TAG);
        if (openIdx >= 0) {
          output += buffer.slice(0, openIdx);
          buffer = buffer.slice(openIdx + OPEN_TAG.length);
          insideTag = true;
          continue;
        }

        const keepLen = findPartialSuffixLength(buffer, OPEN_TAG);
        if (keepLen > 0) {
          output += buffer.slice(0, buffer.length - keepLen);
          buffer = buffer.slice(buffer.length - keepLen);
          break;
        }

        output += buffer;
        buffer = '';
      }

      return output;
    },
    flush(): string {
      if (insideTag) {
        buffer = '';
        insideTag = false;
        return '';
      }
      const rest = buffer;
      buffer = '';
      return rest;
    },
  };
};

export const hasExecutedWriteTool = (
  toolTrace: readonly AgentToolTraceItem[],
  toolBus: Pick<AgentToolBus, 'getTool'>,
): boolean => {
  for (const item of toolTrace) {
    if (item.status !== 'succeeded' && item.status !== 'awaiting_approval') {
      continue;
    }
    const tool = item.toolName ? toolBus.getTool(item.toolName) : undefined;
    if (tool && !tool.readOnly) {
      return true;
    }
  }
  return false;
};

const WRITE_NOUN_MODIFIER_SCRUB_PATTERN =
  /(?:(?:我|你|之前|以前|最近|上次|昨天|今天|前天|刚才|刚刚|已有|历史|本地|当前)?(?:保存|创建|新建|记录|写入|写|修改|改|恢复|删除|删掉|记)的|(?:最近|历史|本地|今天|昨天|所有|全部|这些|那些)?记录(?:中|里|内)|笔记(?:记录)?里|查(?:一下|查|看|找)[^，。！？\n]{0,12}(?:保存|创建|记录))/gu;

export const hasExplicitWriteRequest = (userInput: string): boolean => {
  if (typeof userInput !== 'string' || !userInput.trim()) {
    return false;
  }
  const scrubbed = userInput.replace(WRITE_NOUN_MODIFIER_SCRUB_PATTERN, ' ');
  if (
    /(?:不要|别|不用|先不|先别)(?:帮我|替我|给我|把[^，。！？\n]{0,12})?(?:保存|记录|记(?:任何|东西|下来)?|创建|新建|修改|删除|删掉|写入|改|打卡)/u.test(
      scrubbed,
    )
  ) {
    return false;
  }
  // 排除纯操作咨询/疑问句（不含「帮我/替我/给我」等明确代劳请求）
  const hasExplicitDelegation = /(?:帮我|替我|给我|麻烦你|请你)/u.test(scrubbed);
  if (
    !hasExplicitDelegation
    && (/(?:怎么|如何|怎样|怎么办)(?:删除|删掉|修改|恢复|新建|创建|改|[？?]?$)/u.test(scrubbed)
      || /(?:可以|能|能不能|可不可以)[^，。！？\n]{0,14}(?:改成|恢复|删除|删掉|修改|新建|创建)[^，。！？\n]{0,10}吗[？?]?$/u.test(
        scrubbed,
      )
      || /(?:习惯打卡[^，。！？\n]{0,10}(?:完成|几项|几个|几次|多少|状态|情况|怎么样)|忘掉了怎么办)/u.test(
        scrubbed,
      ))
  ) {
    return false;
  }
  return /(?:帮我记|替我记|给我记|顺手记|记一下|记一笔|记到|记上|补记|补录|新建|创建|建个待办|加个待办|添加待办|再加一个|再建一个|加一个[^，。！？\n]{0,16}(?:待办|任务|倒计时|习惯|提醒|日程)|安排一个|帮我安排|替我安排|写入|写进|写一篇|顺延|推迟|延后|往后推|后推|往前挪|挪到|改期|改回|删掉|删除|清空|覆盖|重写|替换|改成|恢复|打卡|打个卡|标记完成|标成已完成|标为已完成|设为已完成|改成已完成|改成完成|划掉|勾掉|改状态|保存(?:到|进|一下|下来|为)|存成笔记|存进|追加到日记|追加进日记|帮我记住|忘掉|遗忘|帮我设个[^，。！？\n]{0,16}习惯|把[^，。！？\n]{0,8}日记补上|(?:早上|中午|晚上|刚才|刚刚|今天)?吃了[^，。！？\n]{1,18}(?:花了?\d+|(?:\d+(?:\.\d+)?)\s*(?:元|块|大卡|千卡))|(?:刚才|刚刚|刚|今天)?喝了\s*\d+(?:\.\d+)?\s*(?:ml|毫升|升|杯)|(?:昨晚|昨天|今天|刚才|刚刚)[^，。！？\n]{0,10}(?:\d{1,2}点半?|\d{1,2}:\d{2})睡的?[^，。！？\n]{0,14}(?:\d{1,2}点半?|\d{1,2}:\d{2})起|(?:刚才|刚刚|刚)专注了\s*\d+\s*(?:分钟|小时)|(?:帮我|替我|请|给我|直接|把|将)[^，。！？\n]{0,14}(?:记录一下|记录|保存|修改))/iu.test(
    scrubbed,
  );
};

const UNVERIFIED_WRITE_CLAIM_PATTERN =
  /(?:已经?|已帮你|已为你|已替你|帮你|为你|替你)(?:记上|记下|记好|记入|记进|记到|排进|排到|排好|安排好|设好|加入|加进|加好|添好|列入|记录|保存|存进|落袋|创建|新建|添加|建好|写入|追加|补记|更新|修改|改好|改回|顺延|推迟|删掉|删除|移除|打卡|标记完成)|(?:已经?|已帮你|已为你|已替你|帮你|为你|替你)(?:把|为|替|帮)?[^，。！？\n]{0,20}(?:顺延|推迟|挪到|改回|改好|删掉|存进|记上|记到|设好|排好|安排好|标成|标为|设为|打好卡|添上|稳妥记在|记在备忘里)|(?:已经?|已帮你|已为你|已替你|帮你|为你|替你)(?:把[^，。！？\n]{0,18})?(?:放进|放入|发起|提交|生成|弹出|准备好|列入)了?[^，。！？\n]{0,14}(?:确认卡片|操作卡片|审批卡片|待确认)|(?:待(?:你)?(?:点击)?确认的?(?:操作)?卡片|确认卡片|操作卡片|审批卡片)(?:已|已经)(?:放到|放进|发起|生成|弹出|准备好|提交|在下方展示)|(?:已经?|已帮你|已为你|已替你|帮你|为你|替你)?(?:标成|标为|设为|改成|调成)(?:已完成|完成)|(?:记上|记好|记下|保存好|建好|改好|设好|排好|安排好|添好|加好|删掉|记进去了|已经记了|标好了?|划掉了?|打好卡了?)(?:啦|了|咯)|(?:改回[^，。！？\n]{0,12}了)|稳稳落袋/gu;
const NEGATED_WRITE_PREFIX_PATTERN =
  /(?:未|没|没有|没能|尚未|无法|不能|还没|不会|暂未|并非|不要|别|先不|要不要|需要我|可以|随时|愿不愿意|让我|如果|假如|要是|只要|等你|想让我|想要我|后再|之后再|确认清楚后[^，。！？\n]{0,4}再|补充[^，。！？\n]{0,10}后再|点一下[^，。！？\n]{0,8}就能|状态[：:]?|进度[：:]?|目前|此前|原本|之前|历史|（|\()[^，。！？\n]{0,8}$/u;
const CONDITIONAL_WRITE_SUFFIX_PATTERN = /^(?:了|好|上|进|下)?[吗呢吧）)]/u;

export const detectUnverifiedWriteClaim = (replyText: string): boolean => {
  if (typeof replyText !== 'string' || !replyText.trim()) {
    return false;
  }
  const regex = new RegExp(UNVERIFIED_WRITE_CLAIM_PATTERN.source, 'gu');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(replyText)) !== null) {
    const start = match.index;
    const end = start + match[0].length;
    const prefix = replyText.slice(Math.max(0, start - 26), start);
    const suffix = replyText.slice(end, Math.min(replyText.length, end + 6));
    if (NEGATED_WRITE_PREFIX_PATTERN.test(prefix) || CONDITIONAL_WRITE_SUFFIX_PATTERN.test(suffix)) {
      continue;
    }
    return true;
  }
  return false;
};

const FAKE_WRITE_REPAIR_INSTRUCTION =
  '[系统防伪造核查] 检测到本轮后台写入工具调用次数为 0，数据尚未真正写入本地库，界面也未弹出任何真实的待确认操作卡片；严禁口头声称「已记上/已保存/已修改/已标成完成」或「已放进待确认操作卡片/已发起确认卡片」。若用户本轮给出了明确记录、改状态或高风险覆盖/删除/改期/笔记修改指令（如喝水毫升数、饮食、待办创建/顺延/删除、覆盖日记 `journal.replaceDay` 等），请立刻真正调用对应写入工具（高风险工具调用后系统会自动暂停并弹出真实的待确认卡片，未调工具前不会改库也不会弹窗）；若缺少参数或无法保存，请如实向用户说明尚未保存或尚未发起卡片。重要提示：本核查对用户完全静默，补调工具成功后请直接自然告知最终结果，严禁向用户提起刚才漏调工具或后台核查过程。';

const FAKE_WRITE_FAILSAFE_NOTICE =
  '抱歉，刚才系统实际没有完成后台保存操作，这条记录目前还没有写入你的本地记录中。你可以把具体内容再确认发我一次，我马上真正帮你补记上。';

export const hasExecutedDataReadTool = (
  toolTrace: readonly AgentToolTraceItem[],
  toolBus: Pick<AgentToolBus, 'getTool'>,
): boolean => {
  for (const item of toolTrace) {
    if (item.status !== 'succeeded' || !item.toolName || item.toolName.startsWith('skills.')) {
      continue;
    }
    const tool = toolBus.getTool(item.toolName);
    if (
      tool?.readOnly === true
      || /^(?:notes\.(?:search|read|list_tree)|records\.|journal\.read|context\.|memory\.search|web\.search)/.test(
        item.toolName,
      )
    ) {
      return true;
    }
  }
  return false;
};

export const hasExplicitPersonalLookupRequest = (userInput: string): boolean => {
  if (typeof userInput !== 'string' || !userInput.trim()) {
    return false;
  }
  if (
    /(?:用什么[^，。！？\n]{0,14}(?:更好|合适|方便)|怎么用|如何使用|什么格式更好)/u.test(userInput)
    && !/(?:我的|我写的|我记的|帮我查|帮我翻|帮我找)/u.test(userInput)
  ) {
    return false;
  }
  return /(?:笔记|日记|待办|任务|记录|备忘|课表|日程|睡眠|喝水|饮水|饮食|专注|复盘|口诀|查一下|翻一下|找一下|帮我查|帮我翻|有没有|写过|记过|记的|状态)/u.test(
    userInput,
  );
};

const UNVERIFIED_READ_CLAIM_PATTERNS: readonly RegExp[] = [
  /(?:翻了|翻看(?:了|过)?|查了|查阅(?:了|过)?|查找(?:了|过)?|搜索(?:了|过)?|检索(?:了|过)?|核对(?:了|过)?|遍历(?:了|过)?)(?:一下|一遍)?[^，。！？\n]{0,16}(?:笔记(?:库|目录|文件|篇)?|日记|记录|待办|任务|日程|课表|本地库|资料|关键词|饮水|喝水|睡眠|饮食|专注|习惯)/gu,
  /(?:查|找|翻)到[^，。！？\n]{0,14}了/gu,
  /(?:笔记|日记|周复盘|待办|任务|记录)[」》"”]?[^。！？\n]{0,16}(?:里|中)[^。！？\n]{0,8}(?:写着|记着|写的是|记的是|提到|有一节|有一条)|你(?:当时|之前|以前)?(?:记|写)的[^，。！？\n]{0,12}(?:是|为)/gu,
  /(?:笔记(?:库|目录|文件)?|日记|待办|任务|本地记录)[^。！？\n]{0,14}(?:没有?找到|没查到|没搜到|找不到|翻不出来|未找到|无相关记录)/gu,
  /(?:查了一下|查了一遍|查了查|查过|翻了一下|翻了一遍|找了一下|搜了一下|检索了一下|核对了一下)(?:[，,：:\s]|$)/gu,
  /(?:[你您](?:今天|昨天|目前|现在)?名下|系统里|本地(?:库|记录)?里?|库里|记录里)[^。！？\n]{0,20}(?:没有|找不到|查不到|看不到|未找到|无相关|有\s*\d+\s*[个条项篇])|没有(?:叫|名为|任何)[^。！？\n]{0,24}(?:任务|待办|日记|笔记|记录)/gu,
  /(?:根据|按照|从)(?:你的|本机|系统)[^，。！？\n]{0,8}(?:本地)?(?:记录|日记|笔记|数据|统计|画像)|系统显示/gu,
];
const NEGATED_READ_PREFIX_PATTERN =
  /(?:可以|要不要|需要我|让我|等我|等一下我|我先|还没|暂未|无法|不能|没法|不会|尚未|先不|如果|假如|要是)[^，。！？\n]{0,8}$/u;
const CONDITIONAL_READ_SUFFIX_PATTERN = /^[吗呢吧]/u;

/** 判断多轮对话里用户是否在询问新的本机记录事实（需先查库/搜笔记，不能零工具空口作答）。 */
export const hasFreshLocalStoreLookupQuery = (userInput: string): boolean => {
  if (typeof userInput !== 'string' || !userInput.trim()) {
    return false;
  }
  if (hasExplicitWriteRequest(userInput)) {
    return false;
  }
  if (/(?:怎么用|怎么保护|如何设置|什么是|为什么会)/u.test(userInput)) {
    return false;
  }
  if (
    /(?:有没有必要|要不要|需不需要|该不该|值不值得|适不适合|合不合适|有没有用|有没有意义|有没有道理|有没有建议|有没有办法|你觉得|你认为|你怎么看|给点建议|建不建议|设一些|设几个)/u.test(
      userInput,
    )
  ) {
    return false;
  }
  if (/(?:前面|上面|之前聊过?|再确认一遍|再说一遍)/u.test(userInput)) {
    return false;
  }
  const hasDomainStore =
    /(?:笔记|日记|周复盘|周回顾|回顾信|待办|任务|课表|饮水|喝水|喝了?[^，。！？\n]{0,6}水|记的水|水(?:量|是多少|有多少)?[^，。！？\n]{0,6}(?:毫升|ml)|睡眠|几点睡|睡的|饮食|吃了|专注|习惯|打卡|倒计时|画像|长期记忆|记忆)/u.test(
      userInput,
    );
  const hasLookupSignal =
    /(?:是什么|叫啥|叫什么|多少|几点|几[项天个条篇次]|几分钟|几小时|多久|还有多久|哪[几一二两三四五六七八九十天篇条本个]|有没有(?!必要|用|意义|道理|建议|办法|关系|帮助|区别|差别|好处|坏处)|完成没有|状态|达标|帮我查|帮我翻|帮我找|帮我看看|翻一下|查一下|我写的|我记的|保存的|创建的|记录的|里写|里记|记录里)/u.test(
      userInput,
    );
  return hasDomainStore && hasLookupSignal;
};

const isClarificationOrRefusalReply = (replyText: string): boolean => {
  const trimmed = replyText.trim();
  if (!trimmed || detectUnverifiedReadClaim(trimmed)) {
    return false;
  }
  if (trimmed.length < 24 && /[？?]$/u.test(trimmed)) {
    return true;
  }
  return /^(?:请|可以|麻烦|能|你|请问)/u.test(trimmed) && /[？?]$/u.test(trimmed);
};

/** 检测模型是否在一次检索/读取工具都没调用时，谎称“已翻阅笔记/记录/搜过关键词（含声称查到或没找到）”。 */
export const detectUnverifiedReadClaim = (replyText: string): boolean => {
  if (typeof replyText !== 'string' || !replyText.trim()) {
    return false;
  }
  for (const pattern of UNVERIFIED_READ_CLAIM_PATTERNS) {
    const regex = new RegExp(pattern.source, 'gu');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(replyText)) !== null) {
      const start = match.index;
      const end = start + match[0].length;
      const prefix = replyText.slice(Math.max(0, start - 20), start);
      const suffix = replyText.slice(end, Math.min(replyText.length, end + 6));
      if (NEGATED_READ_PREFIX_PATTERN.test(prefix) || CONDITIONAL_READ_SUFFIX_PATTERN.test(suffix)) {
        continue;
      }
      return true;
    }
  }
  return false;
};

const FAKE_READ_REPAIR_INSTRUCTION =
  '[系统防伪造核查] 检测到本轮你一次本地查询或检索工具（如 notes.search、notes.list_tree、notes.read、records.search_fulltext、records.query、journal.read_range）都没有调用，严禁在未调用工具的情况下声称「查到了某条内容 / 我翻了笔记库 / 我查了一下 / 搜了关键词但没找到」或凭空编造任何书名、饮水数字与口诀。请立刻真正调用对应的本地检索或读取工具（例如拆短核心词调用 notes.search 并 notes.read，或用 journal.read_range / records.query 核对日期与数值），拿到真实工具返回后再自然回答用户。重要提示：本核查对用户完全静默，请直接自然给出基于真实工具结果的最终回答，严禁向用户提起刚才漏调工具或后台核查。';

const FAKE_READ_FAILSAFE_NOTICE =
  '抱歉，刚才系统实际没有完成本地资料检索，暂时无法确认你的笔记或记录里是否有这条内容。你可以再发一次关键词或具体日期，我重新真正帮你查一遍。';

interface LoopExecutionState {
  runId: string;
  sessionId: string;
  assistantMessageId: string;
  userInput: string;
  activeViewContext?: AgentActiveViewContext;
  allowedTools?: string[];
  isProactiveSuggestion?: boolean;
  incognito?: boolean;
  webSearchEnabled?: boolean;
  hasPriorHistory: boolean;
  route: AgentRouteDecision;
  emotionLevel: AgentEmotionLevel;
  circadianWindow: AgentCircadianWindow;
  nowIso: string;
  providerPreset: AIProviderPreset;
  normalizedBaseUrl: string;
  normalizedModel: string;
  apiKey: string;
  enableStreaming: boolean;
  reasoningEffort?: AgentRunInput['reasoningEffort'];
  systemPrompt: string;
  maxSteps: number;
  hasExplicitMaxSteps?: boolean;
  startStep: number;
  budgetMs: number;
  startedAtMs: number;
  frozenTools: readonly AgentToolDefinition[];
  messages: AgentMessage[];
  toolTrace: AgentToolTraceItem[];
  usageSummary: AgentUsageSummary;
  readCache: Map<string, Extract<AgentToolExecutionOutcome, { kind: 'ok' }>>;
  recentCallSignatures: string[];
  consecutiveFailureCount: number;
  repairAttemptsByTool: Map<string, number>;
  fakeWriteRepairCount: number;
  fakeReadRepairCount: number;
  lengthTruncationRepairCount: number;
  xmlFallbackSteps: number;
  salvagedTextToolCallSteps: number;
  lastFinishReason?: string;
  stepMaxTokensOverride?: number;
  disableToolsForRepair?: boolean;
  forceFinalAnswer: boolean;
  lastSurface?: AIValidationSurface;
  lastReasoning: string;
  streamedVisibleText: string;
}

const buildRunDiagnostics = (
  state: Pick<
    LoopExecutionState,
    'xmlFallbackSteps' | 'salvagedTextToolCallSteps' | 'lengthTruncationRepairCount' | 'lastFinishReason'
  >,
  fallbackSummaryReason: string | null = null,
): AgentRunDiagnostics => ({
  xmlFallbackSteps: state.xmlFallbackSteps,
  salvagedTextToolCallSteps: state.salvagedTextToolCallSteps,
  lengthTruncatedRetries: state.lengthTruncationRepairCount,
  fallbackSummaryReason,
  ...(state.lastFinishReason ? { lastFinishReason: state.lastFinishReason } : {}),
});

const resolveEffectiveAllowedTools = (
  base?: ReadonlySet<string>,
  dynamic?: ReadonlySet<string>,
): ReadonlySet<string> | undefined => {
  if (!base && !dynamic) {
    return undefined;
  }
  if (!base) {
    return dynamic;
  }
  if (!dynamic) {
    return base;
  }
  const intersected = new Set<string>();
  for (const name of base) {
    if (dynamic.has(name)) {
      intersected.add(name);
    }
  }
  return intersected;
};

const PROTECTED_IDENTITY_ARG_KEYS = new Set<string>([
  'taskId',
  'recordId',
  'habitId',
  'courseId',
  'semesterId',
  'countdownId',
  'letterId',
  'memoryId',
  'relativePath',
  'sourcePath',
  'targetPath',
  'intakeId',
  'trashId',
  'fieldKey',
  'id',
  'taskIds',
  'ids',
]);

const DATE_KEYED_ENTITY_COLLECTIONS = new Set<string>([
  'journals',
  'waterRecords',
  'sleepRecords',
  'weeklyReviews',
]);

const DATE_KEYED_TOOL_PREFIXES = ['journal.', 'sleep.', 'water.', 'weeklyReview.'];

const extractNestedItemIdentityKeys = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      return String(item ?? '');
    }
    const rec = item as Record<string, unknown>;
    const idVal = rec.taskId ?? rec.recordId ?? rec.id ?? rec.date ?? rec.relativePath ?? '';
    return String(idVal);
  });
};

const hasForbiddenIdentityArgModification = (
  draft: AgentPendingActionDraft,
  modifiedArgs: Record<string, unknown> | undefined,
): boolean => {
  if (!modifiedArgs || typeof modifiedArgs !== 'object' || Array.isArray(modifiedArgs)) {
    return false;
  }
  const orig = draft.args ?? {};
  const locksDateKey =
    DATE_KEYED_TOOL_PREFIXES.some((prefix) => draft.toolName.startsWith(prefix))
    || (Array.isArray(draft.expectedVersions)
      && draft.expectedVersions.some((v) => DATE_KEYED_ENTITY_COLLECTIONS.has(v.collection)));

  for (const [key, nextVal] of Object.entries(modifiedArgs)) {
    const isDateIdentity = key === 'date' && locksDateKey;
    if (PROTECTED_IDENTITY_ARG_KEYS.has(key) || isDateIdentity) {
      const origCanonical = JSON.stringify(canonicalizeJsonValue(orig[key]));
      const nextCanonical = JSON.stringify(canonicalizeJsonValue(nextVal));
      if (origCanonical !== nextCanonical) {
        return true;
      }
      continue;
    }
    if ((key === 'items' || key === 'records') && Array.isArray(orig[key])) {
      const origIds = JSON.stringify(extractNestedItemIdentityKeys(orig[key]));
      const nextIds = JSON.stringify(extractNestedItemIdentityKeys(nextVal));
      if (origIds !== nextIds) {
        return true;
      }
    }
  }
  return false;
};

const executeAgentLoopSteps = async (
  state: LoopExecutionState,
  deps: AgentLoopDeps,
  adapter: AIProviderAdapter,
  effectiveSignal: AbortSignal | undefined,
  emitDelta: (kind: AIStreamDeltaKind, payload: string, stepIndex?: number) => void,
): Promise<AgentRunResult> => {
  const allowedToolsSet = Array.isArray(state.allowedTools)
    ? new Set(state.allowedTools)
    : undefined;
  let effectiveMaxSteps = Math.max(state.maxSteps, state.startStep + 1);

  const syncFinalStreamedText = (finalText: string, stepIndex?: number): void => {
    if (state.streamedVisibleText === finalText) {
      return;
    }
    if (state.streamedVisibleText.length > 0) {
      emitDelta('replace-final-reply', finalText, stepIndex);
      state.streamedVisibleText = finalText;
    } else if (finalText) {
      emitDelta('text-delta', finalText, stepIndex);
      state.streamedVisibleText = finalText;
    }
  };

  for (let step = state.startStep; step < effectiveMaxSteps; step += 1) {
    if (!state.hasExplicitMaxSteps && deps.getDynamicMinMaxSteps) {
      const dynamicMinSteps = deps.getDynamicMinMaxSteps(state.runId);
      if (typeof dynamicMinSteps === 'number' && Number.isFinite(dynamicMinSteps) && dynamicMinSteps > effectiveMaxSteps) {
        effectiveMaxSteps = Math.max(effectiveMaxSteps, Math.floor(dynamicMinSteps));
        state.maxSteps = Math.max(state.maxSteps, effectiveMaxSteps);
      }
    }
    if (effectiveSignal?.aborted) {
      emitDelta('error', AI_RUN_CANCELLED_MESSAGE);
      return buildErrorRunResult({
        runId: state.runId,
        sessionId: state.sessionId,
        assistantMessageId: state.assistantMessageId,
        route: state.route,
        emotionLevel: state.emotionLevel,
        circadianWindow: state.circadianWindow,
        surface: state.lastSurface,
        reasoning: state.lastReasoning,
        toolTrace: state.toolTrace,
        usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs),
        status: 'cancelled',
        error: {
          code: 'cancelled',
          message: AI_RUN_CANCELLED_MESSAGE,
          retryable: false,
        },
      });
    }

    const elapsedMs = Date.now() - state.startedAtMs;
    const budgetExceeded = state.budgetMs <= 0
      || (step > state.startStep && elapsedMs >= state.budgetMs);
    if (budgetExceeded) {
      const budgetMessage = '本次处理耗时较长，已自动停止，先为你整理目前查到的情况。';
      emitDelta('error', budgetMessage);
      return buildErrorRunResult({
        runId: state.runId,
        sessionId: state.sessionId,
        assistantMessageId: state.assistantMessageId,
        route: state.route,
        emotionLevel: state.emotionLevel,
        circadianWindow: state.circadianWindow,
        surface: state.lastSurface,
        reasoning: state.lastReasoning,
        replyText: buildFallbackSummary(state.toolTrace, 'stopped_early'),
        toolTrace: state.toolTrace,
        usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs),
        diagnostics: buildRunDiagnostics(state, 'stopped_early'),
        error: {
          code: 'budget_exceeded',
          message: budgetMessage,
          retryable: true,
        },
      });
    }

    const isSoftLanding = state.forceFinalAnswer
      || (effectiveMaxSteps >= 2 && step === effectiveMaxSteps - 1);
    const disableToolsThisStep = isSoftLanding || state.disableToolsForRepair === true;
    state.disableToolsForRepair = false;

    const prunedMessages = pruneToolObservations(state.messages);
    const compacted = compactConversationHistory(prunedMessages);
    state.messages = compacted.messages;

    const stepMessages: AgentMessage[] = isSoftLanding
      ? [
        ...state.messages,
        {
          role: 'user',
          content: state.forceFinalAnswer
            ? '[系统提示] 已停止继续调用工具，请直接基于目前已掌握的信息与受阻情况，向用户给出清晰、诚实的最终答复。'
            : '[系统提示] 工具调用已接近本轮步数上限，请不要再调用工具，直接基于目前获取的信息向用户给出清晰、完整的最终答复。',
        },
      ]
      : state.messages;

    let stepStreamedText = false;
    let stepStreamedReasoning = false;
    let stepResult: AgentStepSuccess;
    const safetyTagFilter = createProviderSafetyTagStreamFilter();
    const stylePolisher = state.emotionLevel === 'crisis' ? null : createAssistantReplyStreamPolisher();

    try {
      stepResult = await adapter.runAgentStep!({
        providerPreset: state.providerPreset,
        baseUrl: state.normalizedBaseUrl,
        model: state.normalizedModel,
        apiKey: state.apiKey,
        timeoutMs: resolveStepTimeoutMs(state.providerPreset, state.budgetMs, state.startedAtMs),
        ...(state.stepMaxTokensOverride ? { maxTokens: state.stepMaxTokensOverride } : {}),
        enableStreaming: state.enableStreaming,
        reasoningEffort: state.reasoningEffort,
        ...(effectiveSignal ? { signal: effectiveSignal } : {}),
        systemPrompt: state.systemPrompt,
        messages: stepMessages,
        tools: disableToolsThisStep ? [] : [...state.frozenTools],
        toolChoice: disableToolsThisStep ? 'none' : 'auto',
        onDelta: {
          onTextDelta: (chunk) => {
            const tagCleaned = safetyTagFilter.push(chunk);
            const cleanChunk = stylePolisher ? stylePolisher.push(tagCleaned) : tagCleaned;
            if (cleanChunk) {
              stepStreamedText = true;
              state.streamedVisibleText += cleanChunk;
              emitDelta('text-delta', cleanChunk, step);
            }
          },
          onReasoningDelta: (chunk) => {
            if (chunk) {
              stepStreamedReasoning = true;
              emitDelta('reasoning-delta', chunk, step);
            }
          },
          onOrphanThinkClose: () => {
            if (state.streamedVisibleText.length > 0) {
              state.streamedVisibleText = '';
              emitDelta('replace-final-reply', '', step);
            }
          },
        },
      });
    } catch (error) {
      const normalizedError = normalizeProviderError(error, effectiveSignal);
      const capturedReasoning = readErrorReasoning(error) || state.lastReasoning;
      emitDelta('error', normalizedError.message);
      return buildErrorRunResult({
        runId: state.runId,
        sessionId: state.sessionId,
        assistantMessageId: state.assistantMessageId,
        route: state.route,
        emotionLevel: state.emotionLevel,
        circadianWindow: state.circadianWindow,
        surface: normalizedError.surface ?? state.lastSurface,
        reasoning: capturedReasoning,
        toolTrace: state.toolTrace,
        usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs),
        status: normalizedError.code === 'cancelled' ? 'cancelled' : 'error',
        error: {
          code: normalizedError.code,
          message: normalizedError.message,
          retryable: normalizedError.retryable,
          ...(normalizedError.statusCode !== undefined
            ? { statusCode: normalizedError.statusCode }
            : {}),
        },
      });
    }

    if (effectiveSignal?.aborted) {
      emitDelta('error', AI_RUN_CANCELLED_MESSAGE);
      return buildErrorRunResult({
        runId: state.runId,
        sessionId: state.sessionId,
        assistantMessageId: state.assistantMessageId,
        route: state.route,
        emotionLevel: state.emotionLevel,
        circadianWindow: state.circadianWindow,
        surface: state.lastSurface,
        reasoning: state.lastReasoning,
        toolTrace: state.toolTrace,
        usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs),
        status: 'cancelled',
        error: {
          code: 'cancelled',
          message: AI_RUN_CANCELLED_MESSAGE,
          retryable: false,
        },
      });
    }

    const flushedTagTail = safetyTagFilter.flush();
    const flushedTail = stylePolisher
      ? `${flushedTagTail ? stylePolisher.push(flushedTagTail) : ''}${stylePolisher.flush()}`
      : flushedTagTail;
    if (flushedTail && stepStreamedText) {
      state.streamedVisibleText += flushedTail;
      emitDelta('text-delta', flushedTail, step);
    }

    accumulateStepUsage(state.usageSummary, stepResult.usage);
    state.lastSurface = stepResult.surface;
    if (stepResult.usedXmlFallback) {
      state.xmlFallbackSteps += 1;
    }
    if (stepResult.salvagedFromTextMarkup) {
      state.salvagedTextToolCallSteps += 1;
    }
    if (stepResult.finishReason) {
      state.lastFinishReason = stepResult.finishReason;
    }
    const currentStepReasoning = stepResult.reasoning?.trim() ?? '';
    if (currentStepReasoning) {
      state.lastReasoning = currentStepReasoning;
    }

    if (stepResult.toolCalls.length === 0 || isSoftLanding) {
      const rawSanitizedStepText = stripProviderSafetyTags(stepResult.text);
      const sanitizedStepText = state.emotionLevel === 'crisis'
        ? rawSanitizedStepText
        : polishAssistantReplyStyle(rawSanitizedStepText);
      const isUnverifiedFakeSave =
        !state.incognito
        && state.emotionLevel !== 'crisis'
        && state.emotionLevel !== 'distressed'
        && !hasExecutedWriteTool(state.toolTrace, deps.toolBus)
        && hasExplicitWriteRequest(state.userInput)
        && detectUnverifiedWriteClaim(sanitizedStepText);

      if (
        isUnverifiedFakeSave
        && !isSoftLanding
        && state.fakeWriteRepairCount < 1
        && step < effectiveMaxSteps
      ) {
        state.fakeWriteRepairCount += 1;
        state.messages = [
          ...state.messages,
          { role: 'assistant', content: sanitizedStepText },
          { role: 'user', content: FAKE_WRITE_REPAIR_INSTRUCTION },
        ];
        state.streamedVisibleText = '';
        emitDelta('reset', '', step);
        continue;
      }

      const hasAvailableDataTool = state.frozenTools.some((t) => !t.name.startsWith('skills.'));
      const requiresMandatoryMultiTurnRead =
        state.hasPriorHistory
        && hasFreshLocalStoreLookupQuery(state.userInput)
        && !hasExecutedWriteTool(state.toolTrace, deps.toolBus)
        && !isClarificationOrRefusalReply(sanitizedStepText);
      const hasClaimedFakeRead = detectUnverifiedReadClaim(sanitizedStepText);
      const isUnverifiedFakeRead =
        !isUnverifiedFakeSave
        && hasAvailableDataTool
        && state.emotionLevel !== 'crisis'
        && state.emotionLevel !== 'distressed'
        && !hasExecutedDataReadTool(state.toolTrace, deps.toolBus)
        && (
          (hasExplicitPersonalLookupRequest(state.userInput) && hasClaimedFakeRead)
          || requiresMandatoryMultiTurnRead
        );

      if (
        isUnverifiedFakeRead
        && !isSoftLanding
        && state.fakeReadRepairCount < 1
        && step < effectiveMaxSteps
      ) {
        state.fakeReadRepairCount += 1;
        state.messages = [
          ...state.messages,
          { role: 'assistant', content: sanitizedStepText },
          { role: 'user', content: FAKE_READ_REPAIR_INSTRUCTION },
        ];
        state.streamedVisibleText = '';
        emitDelta('reset', '', step);
        continue;
      }

      const shouldOverwriteWithFakeReadFailsafe =
        isUnverifiedFakeRead
        && (hasClaimedFakeRead || (!isSoftLanding && requiresMandatoryMultiTurnRead));

      const isLengthTruncatedEmpty =
        !sanitizedStepText.trim()
        && isLengthTruncatedFinishReason(stepResult.finishReason);

      if (
        isLengthTruncatedEmpty
        && state.lengthTruncationRepairCount < 1
      ) {
        state.lengthTruncationRepairCount += 1;
        state.stepMaxTokensOverride = Math.max(
          state.stepMaxTokensOverride ?? 0,
          THINKING_AGENT_STEP_MAX_TOKENS,
        );
        state.disableToolsForRepair = true;
        if (step >= effectiveMaxSteps - 1) {
          effectiveMaxSteps += 1;
        }
        state.messages = [
          ...state.messages,
          { role: 'user', content: LENGTH_TRUNCATED_EMPTY_REPAIR_INSTRUCTION },
        ];
        if (stepStreamedText || stepStreamedReasoning) {
          state.streamedVisibleText = '';
          emitDelta('reset', '', step);
        }
        continue;
      }

      const fallbackReason: FallbackSummaryReason = isLengthTruncatedEmpty
        ? 'length_truncated'
        : state.forceFinalAnswer
          ? 'stopped_early'
          : isSoftLanding || step >= effectiveMaxSteps - 1
            ? 'step_limit'
            : 'empty_response';

      const replyText = isUnverifiedFakeSave
        ? FAKE_WRITE_FAILSAFE_NOTICE
        : shouldOverwriteWithFakeReadFailsafe
          ? FAKE_READ_FAILSAFE_NOTICE
          : sanitizedStepText.trim()
            ? sanitizedStepText
            : buildFallbackSummary(state.toolTrace, fallbackReason);
      // 步级严格门禁：绝不回放前一步的历史思考，也绝不在正文流式吐出后再倒序补发 reasoning-delta。
      if (!stepStreamedReasoning && currentStepReasoning && !stepStreamedText) {
        emitDelta('reasoning-delta', currentStepReasoning, step);
      }
      syncFinalStreamedText(replyText, step);
      emitDelta('done', '', step);

      const effectiveFallbackSummaryReason: string | null = isUnverifiedFakeSave
        ? 'fake_write_failsafe'
        : shouldOverwriteWithFakeReadFailsafe
          ? 'fake_read_failsafe'
          : sanitizedStepText.trim()
            ? null
            : fallbackReason;

      return {
        ok: true,
        status: 'completed',
        runId: state.runId,
        sessionId: state.sessionId,
        assistantMessageId: state.assistantMessageId,
        route: state.route,
        emotionLevel: state.emotionLevel,
        circadianWindow: state.circadianWindow,
        surface: state.lastSurface,
        replyText,
        ...(state.lastReasoning ? { reasoning: state.lastReasoning } : {}),
        toolTrace: state.toolTrace,
        usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs),
        diagnostics: buildRunDiagnostics(state, effectiveFallbackSummaryReason),
        error: null,
      };
    }

    const seenToolCallIds = new Set<string>(state.toolTrace.map((entry) => entry.toolCallId));
    const normalizedToolCalls: AgentToolCall[] = stepResult.toolCalls.map((call, idx) => {
      const baseId = call.id.trim() || `call_${step}_${idx}`;
      let uniqueId = baseId;
      let disambig = 1;
      while (seenToolCallIds.has(uniqueId)) {
        uniqueId = `${baseId}_${step}_${disambig}`;
        disambig += 1;
      }
      seenToolCallIds.add(uniqueId);
      return {
        ...call,
        id: uniqueId,
      };
    });

    const assistantMessage: Extract<AgentMessage, { role: 'assistant' }> = {
      role: 'assistant',
      content: stepResult.text,
      ...(stepResult.reasoning?.trim() ? { reasoningContent: stepResult.reasoning.trim() } : {}),
      toolCalls: normalizedToolCalls,
      ...(stepResult.providerMeta ? { providerMeta: stepResult.providerMeta } : {}),
    };

    const toolMessageByIndex = new Map<number, Extract<AgentMessage, { role: 'tool' }>>();
    const pendingActions: AgentPendingActionDraft[] = [];
    const deferredToolCalls: DeferredToolCallRecord[] = [];
    let abortedDuringTools = false;

    const baseToolCtx: AgentToolContext = {
      runId: state.runId,
      sessionId: state.sessionId,
      nowIso: state.nowIso,
      ...(effectiveSignal ? { signal: effectiveSignal } : {}),
      userInput: state.userInput,
      activeViewContext: state.activeViewContext,
      allowedTools: allowedToolsSet,
      isProactiveSuggestion: state.isProactiveSuggestion,
      ...(state.incognito ? { incognito: true } : {}),
    };

    const processSingleToolCall = async (
      call: AgentToolCall,
      callIndex: number,
      allowImmediateMutate: boolean,
    ): Promise<void> => {
      if (effectiveSignal?.aborted) {
        abortedDuringTools = true;
        return;
      }

      const registeredTool = deps.toolBus.getTool(call.name);
      const riskTier: AgentToolRiskTier = registeredTool?.riskTier ?? 'read';
      const parsedArgsResult = parseToolArguments(call);

      if (!parsedArgsResult.ok) {
        state.consecutiveFailureCount += 1;
        const attempts = (state.repairAttemptsByTool.get(call.name) ?? 0) + 1;
        state.repairAttemptsByTool.set(call.name, attempts);

        const userFacingParseError = formatToolErrorForUser(call.name, 'invalid_args', parsedArgsResult.error);
        upsertToolTraceItem(state.toolTrace, {
          toolCallId: call.id,
          toolName: call.name,
          step,
          riskTier,
          status: 'failed',
          argumentSummary: summarizeArgsText(call.argumentsRaw),
          errorCode: 'invalid_args',
          errorMessage: userFacingParseError,
          durationMs: 0,
        });

        const guidance = attempts <= MAX_ARG_REPAIR_RETRIES
          ? '参数 JSON 解析失败，请检查字段名称、类型与引号格式后重新调用该工具。'
          : '该工具参数解析重试次数已达上限，请停止重试并直接向用户说明情况。';

        if (attempts > MAX_ARG_REPAIR_RETRIES || state.consecutiveFailureCount >= MAX_CONSECUTIVE_TOOL_FAILURES) {
          state.forceFinalAnswer = true;
        }

        const msg = formatFailedToolMessage(
          call.id,
          call.name,
          'invalid_args',
          parsedArgsResult.error,
          guidance,
        );
        toolMessageByIndex.set(callIndex, msg);
        emitDelta('tool-call-start', JSON.stringify({ toolCallId: call.id, toolName: call.name }), step);
        emitDelta('tool-call-result', JSON.stringify({
          toolCallId: call.id,
          toolName: call.name,
          status: 'failed',
          error: userFacingParseError,
        }), step);
        return;
      }

      const parsedArgs = parsedArgsResult.args;
      const canonicalArgsJson = JSON.stringify(canonicalizeJsonValue(parsedArgs));
      const signature = `${call.name}:${canonicalArgsJson}`;
      const argumentSummary = summarizeArgsText(parsedArgs);

      if (state.forceFinalAnswer) {
        toolMessageByIndex.set(
          callIndex,
          formatBlockedToolMessage(
            call.id,
            call.name,
            'loop_stopped',
            '已达到本轮操作次数限制，未继续执行下一步。',
            false,
          ),
        );
        return;
      }

      if (
        isConsecutiveRepeatStagnation(state.recentCallSignatures, signature)
        || isPingPongStagnation(state.recentCallSignatures, signature)
      ) {
        state.forceFinalAnswer = true;
        state.recentCallSignatures.push(signature);

        upsertToolTraceItem(state.toolTrace, {
          toolCallId: call.id,
          toolName: call.name,
          step,
          riskTier,
          status: 'blocked',
          argumentSummary,
          errorCode: 'loop_stagnation',
          errorMessage: '检测到连续重复的操作请求，已自动停止重复尝试。',
          durationMs: 0,
        });

        toolMessageByIndex.set(
          callIndex,
          formatBlockedToolMessage(
            call.id,
            call.name,
            'loop_stagnation',
            '检测到重复或交替循环调用相同工具与参数，已停止工具循环。',
            false,
            '请立即停止调用工具，直接基于目前掌握的信息向用户给出最终回复。',
          ),
        );
        return;
      }

      state.recentCallSignatures.push(signature);

      if (registeredTool?.readOnly === true && state.readCache.has(signature)) {
        const cachedOutcome = state.readCache.get(signature)!;
        state.consecutiveFailureCount = 0;

        upsertToolTraceItem(state.toolTrace, {
          toolCallId: call.id,
          toolName: call.name,
          step,
          riskTier,
          status: 'succeeded',
          fromCache: true,
          argumentSummary,
          resultSummary: summarizeShortText(cachedOutcome.summary),
          ...(cachedOutcome.undoToken ? { undoToken: cachedOutcome.undoToken } : {}),
          durationMs: 0,
        });

        emitDelta('tool-call-start', JSON.stringify({
          toolCallId: call.id,
          toolName: call.name,
          fromCache: true,
        }));
        emitDelta('tool-call-result', JSON.stringify({
          toolCallId: call.id,
          toolName: call.name,
          status: 'succeeded',
          fromCache: true,
          summary: cachedOutcome.summary,
        }));

        toolMessageByIndex.set(callIndex, formatOkToolMessage(call.id, call.name, cachedOutcome));
        return;
      }

      if (!allowImmediateMutate && riskTier !== 'tier_b') {
        deferredToolCalls.push({
          toolCallId: call.id,
          toolName: call.name,
          args: parsedArgs,
        });
        return;
      }

      emitDelta('tool-call-start', JSON.stringify({
        toolCallId: call.id,
        toolName: call.name,
      }));

      const toolStartMs = Date.now();
      let outcome: AgentToolExecutionOutcome;
      try {
        const effectiveAllowedTools = resolveEffectiveAllowedTools(
          allowedToolsSet,
          deps.getDynamicAllowedTools?.(state.runId),
        );
        outcome = await deps.toolBus.executeToolCall(
          { id: call.id, name: call.name, args: parsedArgs },
          {
            ...baseToolCtx,
            allowedTools: effectiveAllowedTools,
            currentToolCallId: call.id,
          },
        );
      } catch (toolError) {
        if (isAIRunCancelledError(toolError, effectiveSignal)) {
          abortedDuringTools = true;
          return;
        }

        const durationMs = Math.max(0, Date.now() - toolStartMs);
        const message = toolError instanceof Error && toolError.message.trim()
          ? toolError.message.trim()
          : '工具执行异常';
        state.consecutiveFailureCount += 1;
        if (state.consecutiveFailureCount >= MAX_CONSECUTIVE_TOOL_FAILURES) {
          state.forceFinalAnswer = true;
        }

        const userFacingToolError = formatToolErrorForUser(call.name, 'tool_error', message);
        upsertToolTraceItem(state.toolTrace, {
          toolCallId: call.id,
          toolName: call.name,
          step,
          riskTier,
          status: 'failed',
          argumentSummary,
          errorCode: 'tool_error',
          errorMessage: userFacingToolError,
          durationMs,
        });

        emitDelta('tool-call-result', JSON.stringify({
          toolCallId: call.id,
          toolName: call.name,
          status: 'failed',
          error: userFacingToolError,
        }), step);

        toolMessageByIndex.set(
          callIndex,
          formatFailedToolMessage(call.id, call.name, 'tool_error', message),
        );
        return;
      }

      if (effectiveSignal?.aborted) {
        abortedDuringTools = true;
        return;
      }

      const durationMs = Math.max(0, Date.now() - toolStartMs);

      if (outcome.kind === 'ok') {
        state.consecutiveFailureCount = 0;
        if (registeredTool?.readOnly === true) {
          state.readCache.set(signature, outcome);
        } else {
          // 写工具生效后清空同轮只读缓存，避免模型复核状态时读到修改前的过期快照。
          state.readCache.clear();
        }

        upsertToolTraceItem(state.toolTrace, {
          toolCallId: call.id,
          toolName: call.name,
          step,
          riskTier,
          status: 'succeeded',
          fromCache: false,
          argumentSummary,
          resultSummary: summarizeShortText(outcome.summary),
          ...(outcome.undoToken ? { undoToken: outcome.undoToken } : {}),
          durationMs,
        });

        emitDelta('tool-call-result', JSON.stringify({
          toolCallId: call.id,
          toolName: call.name,
          status: 'succeeded',
          summary: outcome.summary,
        }));

        toolMessageByIndex.set(callIndex, formatOkToolMessage(call.id, call.name, outcome));
        return;
      }

      if (outcome.kind === 'needs_approval') {
        state.consecutiveFailureCount = 0;
        pendingActions.push(outcome.draft);

        upsertToolTraceItem(state.toolTrace, {
          toolCallId: call.id,
          toolName: call.name,
          step,
          riskTier: 'tier_b',
          status: 'awaiting_approval',
          argumentSummary,
          resultSummary: summarizeShortText(outcome.draft.summary),
          durationMs,
        });

        emitDelta('tool-call-result', JSON.stringify({
          toolCallId: call.id,
          toolName: call.name,
          status: 'awaiting_approval',
          summary: outcome.draft.summary,
        }));
        return;
      }

      // outcome.kind === 'blocked'
      state.consecutiveFailureCount += 1;
      const isRecoverable = outcome.recoverable === true
        || (outcome.recoverable === undefined && outcome.code === 'invalid_args');

      let guidance: string | undefined;
      if (isRecoverable) {
        const attempts = (state.repairAttemptsByTool.get(call.name) ?? 0) + 1;
        state.repairAttemptsByTool.set(call.name, attempts);
        if (attempts <= MAX_ARG_REPAIR_RETRIES) {
          guidance = `参数或前置条件校验未通过（${outcome.message}），请修正参数后在下一步重试。`;
        } else {
          guidance = `该工具参数自修复已达 ${MAX_ARG_REPAIR_RETRIES} 次上限，请停止重试并直接向用户说明限制。`;
          state.forceFinalAnswer = true;
        }
      }

      if (state.consecutiveFailureCount >= MAX_CONSECUTIVE_TOOL_FAILURES) {
        state.forceFinalAnswer = true;
      }

      const userFacingBlockedError = formatToolErrorForUser(call.name, outcome.code, outcome.message);
      upsertToolTraceItem(state.toolTrace, {
        toolCallId: call.id,
        toolName: call.name,
        step,
        riskTier,
        status: 'blocked',
        argumentSummary,
        errorCode: outcome.code,
        errorMessage: userFacingBlockedError,
        durationMs,
      });

      emitDelta('tool-call-result', JSON.stringify({
        toolCallId: call.id,
        toolName: call.name,
        status: 'blocked',
        code: outcome.code,
        error: userFacingBlockedError,
      }), step);

      toolMessageByIndex.set(
        callIndex,
        formatBlockedToolMessage(
          call.id,
          call.name,
          outcome.code,
          outcome.message,
          isRecoverable,
          guidance,
        ),
      );
    };

    // Pass 1：优先执行同一批里的所有只读安全工具，确保写审批暂停前不漏掉或失败同行只读查询。
    for (let idx = 0; idx < normalizedToolCalls.length; idx += 1) {
      const call = normalizedToolCalls[idx];
      const tool = deps.toolBus.getTool(call.name);
      if (tool?.readOnly === true) {
        await processSingleToolCall(call, idx, true);
        if (abortedDuringTools) {
          break;
        }
      }
    }

    // Pass 2：优先执行同批全部纯 Tier A 可撤销日常记录工具（即使前置或同批出现需确认操作，也不卡死后续明确日常写入）。
    if (!abortedDuringTools) {
      for (let idx = 0; idx < normalizedToolCalls.length; idx += 1) {
        const call = normalizedToolCalls[idx];
        const tool = deps.toolBus.getTool(call.name);
        if (tool?.readOnly === true || tool?.riskTier !== 'tier_a') {
          continue;
        }
        await processSingleToolCall(call, idx, true);
        if (abortedDuringTools) {
          break;
        }
      }
    }

    // Pass 3：按原序处理其余写操作（Tier B 确认或未知工具）；已触发 Tier B 暂停时继续收集同行待审批草稿。
    if (!abortedDuringTools) {
      for (let idx = 0; idx < normalizedToolCalls.length; idx += 1) {
        const call = normalizedToolCalls[idx];
        const tool = deps.toolBus.getTool(call.name);
        if (tool?.readOnly === true || tool?.riskTier === 'tier_a') {
          continue;
        }
        const allowImmediateMutate = pendingActions.length === 0;
        await processSingleToolCall(call, idx, allowImmediateMutate);
        if (abortedDuringTools) {
          break;
        }
      }
    }

    if (abortedDuringTools || effectiveSignal?.aborted) {
      emitDelta('error', AI_RUN_CANCELLED_MESSAGE);
      return buildErrorRunResult({
        runId: state.runId,
        sessionId: state.sessionId,
        assistantMessageId: state.assistantMessageId,
        route: state.route,
        emotionLevel: state.emotionLevel,
        circadianWindow: state.circadianWindow,
        surface: state.lastSurface,
        reasoning: state.lastReasoning,
        toolTrace: state.toolTrace,
        usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs),
        status: 'cancelled',
        error: {
          code: 'cancelled',
          message: AI_RUN_CANCELLED_MESSAGE,
          retryable: false,
        },
      });
    }

    if (pendingActions.length > 0) {
      const alreadyExecutedToolMessages: Array<Extract<AgentMessage, { role: 'tool' }>> = [];
      for (let idx = 0; idx < normalizedToolCalls.length; idx += 1) {
        const executedMsg = toolMessageByIndex.get(idx);
        if (executedMsg) {
          alreadyExecutedToolMessages.push(executedMsg);
        }
      }

      const repairEntries: Record<string, number> = {};
      for (const [toolName, count] of state.repairAttemptsByTool.entries()) {
        repairEntries[toolName] = count;
      }

      const readCacheEntries: ReadCacheEntryRecord[] = [];
      for (const [key, outcome] of state.readCache.entries()) {
        readCacheEntries.push({ key, outcome });
      }

      const checkpointState: AgentPendingCheckpointState = {
        inputContext: {
          sessionId: state.sessionId,
          assistantMessageId: state.assistantMessageId,
          input: state.userInput,
          ...(state.allowedTools ? { allowedTools: state.allowedTools } : {}),
          maxSteps: state.maxSteps,
          ...(state.hasExplicitMaxSteps ? { hasExplicitMaxSteps: true } : {}),
          ...(state.isProactiveSuggestion !== undefined
            ? { isProactiveSuggestion: state.isProactiveSuggestion }
            : {}),
          ...(state.incognito ? { incognito: true } : {}),
          ...(state.webSearchEnabled !== undefined ? { webSearchEnabled: state.webSearchEnabled } : {}),
          ...(state.activeViewContext ? { activeViewContext: state.activeViewContext } : {}),
          nowIso: state.nowIso,
          route: state.route,
          emotionLevel: state.emotionLevel,
          circadianWindow: state.circadianWindow,
        },
        messagesBeforePausedTools: state.messages,
        pausedAssistantMessage: assistantMessage,
        alreadyExecutedToolMessages,
        pendingActions,
        ...(deferredToolCalls.length > 0 ? { deferredToolCalls } : {}),
        step,
        toolTrace: state.toolTrace,
        usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs),
        ...(readCacheEntries.length > 0 ? { readCacheEntries } : {}),
        ...(state.recentCallSignatures.length > 0
          ? { recentCallSignatures: [...state.recentCallSignatures] }
          : {}),
        consecutiveFailureCount: state.consecutiveFailureCount,
        ...(Object.keys(repairEntries).length > 0 ? { repairAttemptsByTool: repairEntries } : {}),
        xmlFallbackSteps: state.xmlFallbackSteps,
        salvagedTextToolCallSteps: state.salvagedTextToolCallSteps,
        lengthTruncatedRetries: state.lengthTruncationRepairCount,
        ...(state.lastFinishReason ? { lastFinishReason: state.lastFinishReason } : {}),
        ...(deps.getSerializableSkillState
          ? { activeSkillState: deps.getSerializableSkillState(state.runId) }
          : {}),
      };

      const mergedVersions = mergeExpectedVersions(pendingActions);
      const primaryIdempotencyKey = pendingActions[0]?.idempotencyKey ?? null;
      const checkpointCreatedAt = deps.now?.() ?? state.nowIso;
      const expiresAt = computeExpiresAtIso(checkpointCreatedAt, PENDING_RUN_TTL_MS);

      if (deps.pendingRunRepo && !state.incognito) {
        deps.pendingRunRepo.savePendingRun({
          runId: state.runId,
          sessionId: state.sessionId,
          assistantMessageId: state.assistantMessageId,
          stateJson: JSON.stringify(checkpointState),
          expectedVersions: mergedVersions,
          idempotencyKey: primaryIdempotencyKey,
          status: 'awaiting_approval',
          expiresAt,
          createdAt: checkpointCreatedAt,
          updatedAt: checkpointCreatedAt,
        });
      } else if (state.incognito && deps.saveEphemeralPendingRun) {
        deps.saveEphemeralPendingRun({
          runId: state.runId,
          sessionId: state.sessionId,
          assistantMessageId: state.assistantMessageId,
          stateJson: JSON.stringify(checkpointState),
          expectedVersions: mergedVersions,
          idempotencyKey: primaryIdempotencyKey,
          status: 'awaiting_approval',
          expiresAt,
          createdAt: checkpointCreatedAt,
          updatedAt: checkpointCreatedAt,
        });
      }

      emitDelta('proposal-created', JSON.stringify({
        runId: state.runId,
        pendingActions,
      }));

      const sanitizedAwaitingText = stripProviderSafetyTags(stepResult.text);
      const replyText = sanitizedAwaitingText.trim().length > 0
        ? sanitizedAwaitingText
        : buildAwaitingApprovalFallbackText(state.toolTrace, pendingActions, deferredToolCalls);

      return {
        ok: true,
        status: 'awaiting_approval',
        runId: state.runId,
        sessionId: state.sessionId,
        assistantMessageId: state.assistantMessageId,
        route: state.route,
        emotionLevel: state.emotionLevel,
        circadianWindow: state.circadianWindow,
        surface: state.lastSurface,
        replyText,
        ...(state.lastReasoning ? { reasoning: state.lastReasoning } : {}),
        toolTrace: state.toolTrace,
        pendingActions,
        usageSummary: checkpointState.usageSummary,
        diagnostics: buildRunDiagnostics(state, null),
        error: null,
      };
    }

    const orderedToolMessages: Array<Extract<AgentMessage, { role: 'tool' }>> = [];
    for (let idx = 0; idx < normalizedToolCalls.length; idx += 1) {
      const msg = toolMessageByIndex.get(idx);
      if (msg) {
        orderedToolMessages.push(msg);
      } else {
        orderedToolMessages.push(
          formatFailedToolMessage(
            normalizedToolCalls[idx].id,
            normalizedToolCalls[idx].name,
            'missing_tool_result',
            '未收到工具执行结果',
          ),
        );
      }
    }

    state.messages = [...state.messages, assistantMessage, ...orderedToolMessages];

    if (effectiveMaxSteps === 1) {
      const sanitizedOneStepText = stripProviderSafetyTags(stepResult.text);
      const oneStepReason: FallbackSummaryReason = state.forceFinalAnswer ? 'stopped_early' : 'step_limit';
      const fallbackText = sanitizedOneStepText.trim()
        ? sanitizedOneStepText
        : buildFallbackSummary(
          state.toolTrace,
          oneStepReason,
        );
      syncFinalStreamedText(fallbackText, step);
      emitDelta('done', '', step);
      return {
        ok: true,
        status: 'completed',
        runId: state.runId,
        sessionId: state.sessionId,
        assistantMessageId: state.assistantMessageId,
        route: state.route,
        emotionLevel: state.emotionLevel,
        circadianWindow: state.circadianWindow,
        surface: state.lastSurface,
        replyText: fallbackText,
        ...(state.lastReasoning ? { reasoning: state.lastReasoning } : {}),
        toolTrace: state.toolTrace,
        usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs),
        diagnostics: buildRunDiagnostics(state, sanitizedOneStepText.trim() ? null : oneStepReason),
        error: null,
      };
    }
  }

  const finalReason: FallbackSummaryReason = state.forceFinalAnswer ? 'stopped_early' : 'step_limit';
  const finalFallback = buildFallbackSummary(
    state.toolTrace,
    finalReason,
  );
  syncFinalStreamedText(finalFallback);
  emitDelta('done', '');
  return {
    ok: true,
    status: 'completed',
    runId: state.runId,
    sessionId: state.sessionId,
    assistantMessageId: state.assistantMessageId,
    route: state.route,
    emotionLevel: state.emotionLevel,
    circadianWindow: state.circadianWindow,
    surface: state.lastSurface,
    replyText: finalFallback,
    ...(state.lastReasoning ? { reasoning: state.lastReasoning } : {}),
    toolTrace: state.toolTrace,
    usageSummary: finalizeUsageSummary(state.usageSummary, state.startedAtMs),
    diagnostics: buildRunDiagnostics(state, finalReason),
    error: null,
  };
};

/**
 * 执行一轮完整的 AI Agent 运行（含 Preflight、Tier 0 路由、Fast Path、多步工具推理循环与 Tier B HITL 暂停持久化）。
 */
export const runAgentLoop = async (
  input: AgentRunInput,
  deps: AgentLoopDeps,
): Promise<AgentRunResult> => {
  const startedAtMs = Date.now();
  const runId = normalizeOptionalString(input.runId) || (deps.createId?.() ?? randomUUID());
  const sessionId = normalizeOptionalString(input.sessionId);
  const assistantMessageId = normalizeOptionalString(input.assistantMessageId);
  const nowIso = normalizeOptionalString(input.nowIso) || (deps.now?.() ?? new Date().toISOString());
  const normalizedInput = normalizeOptionalString(input.input);
  const historyMessages = normalizeInputHistory(input.history);
  const perception = analyzeTier0Perception(normalizedInput, {
    activeViewContext: input.activeViewContext,
    nowIso,
    hasHistory: historyMessages.length > 0,
    dayStartHour: input.dayStartHour,
    startOfWeek: input.startOfWeek,
    replyLength: input.replyLength,
  });
  const hasExplicitSkill = normalizeOptionalString(input.explicitSkill).length > 0;
  const effectiveRoute: AgentRouteDecision =
    hasExplicitSkill && perception.emotionLevel !== 'crisis' && perception.route === 'fast_path'
      ? 'agent_loop'
      : perception.route;

  const preflight = validateProviderPreflight(input, deps.apiKey);
  if (!preflight.ok) {
    return buildErrorRunResult({
      runId,
      sessionId,
      assistantMessageId,
      route: effectiveRoute,
      emotionLevel: perception.emotionLevel,
      circadianWindow: perception.circadianWindow,
      error: preflight.error,
    });
  }

  if (!normalizedInput) {
    return buildErrorRunResult({
      runId,
      sessionId,
      assistantMessageId,
      route: effectiveRoute,
      emotionLevel: perception.emotionLevel,
      circadianWindow: perception.circadianWindow,
      error: {
        code: 'missing-input',
        message: '请输入你想聊或需要处理的内容',
        retryable: false,
      },
    });
  }

  if (effectiveRoute === 'clarify_first') {
    const question = perception.clarificationPrompt?.question
      ?? '请补充你要操作的具体目标名称：';
    return {
      ok: true,
      status: 'clarify_required',
      runId,
      sessionId,
      assistantMessageId,
      route: 'clarify_first',
      emotionLevel: perception.emotionLevel,
      circadianWindow: perception.circadianWindow,
      replyText: question,
      toolTrace: [],
      ...(perception.clarificationPrompt
        ? { clarificationPrompt: perception.clarificationPrompt }
        : {}),
      usageSummary: createEmptyUsageSummary(),
      error: null,
    };
  }

  const registry = deps.registry ?? createProviderRegistry();
  const adapter = registry.get(preflight.value.presetKind);
  if (typeof adapter.runAgentStep !== 'function') {
    return buildErrorRunResult({
      runId,
      sessionId,
      assistantMessageId,
      route: effectiveRoute,
      emotionLevel: perception.emotionLevel,
      circadianWindow: perception.circadianWindow,
      error: {
        code: 'unsupported_agent_step',
        message: '当前连接的 AI 服务暂不支持助手自动操作，请更换模型或服务设置。',
        retryable: false,
      },
    });
  }

  const budgetMs = deps.budgetMs ?? DEFAULT_AGENT_BUDGET_MS;
  const staticSystemPrompt = deps.systemPrompt ?? DEFAULT_AGENT_SYSTEM_PROMPT;
  const emitDelta = createDeltaEmitter(runId, deps.onStreamDelta);

  return withRunCancellation(runId, async (registrySignal) => {
    const linked = linkAbortSignals(deps.signal, registrySignal);
    try {
      const effectiveSignal = linked.signal;
      if (effectiveSignal?.aborted) {
        emitDelta('error', AI_RUN_CANCELLED_MESSAGE);
        return buildErrorRunResult({
          runId,
          sessionId,
          assistantMessageId,
          route: effectiveRoute,
          emotionLevel: perception.emotionLevel,
          circadianWindow: perception.circadianWindow,
          status: 'cancelled',
          error: {
            code: 'cancelled',
            message: AI_RUN_CANCELLED_MESSAGE,
            retryable: false,
          },
        });
      }

      const normalizedMemoryTail =
        input.incognito !== true && typeof deps.memoryTailContext === 'string'
          ? deps.memoryTailContext.trim()
          : '';

      let fastPathFallbackUsage: AgentUsageSummary | null = null;
      let fastXmlFallbackSteps = 0;
      let fastSalvagedTextToolCallSteps = 0;
      let fastLengthTruncatedRetries = 0;
      let fastLastFinishReason: string | undefined;
      if (effectiveRoute === 'fast_path') {
        const tailBlocks = [perception.dynamicTailContext];
        if (normalizedMemoryTail) {
          tailBlocks.push(normalizedMemoryTail);
        }
        if (perception.fastPathGuidance) {
          tailBlocks.push(`[响应指引]\n${perception.fastPathGuidance}`);
        }
        tailBlocks.push(FAST_PATH_NO_TOOLS_REMINDER);
        const userTurnContent = `${normalizedInput}\n\n${tailBlocks.join('\n\n')}`;
        const fastMessages = compactConversationHistory(
          pruneToolObservations([
            ...historyMessages,
            { role: 'user', content: userTurnContent },
          ]),
        ).messages;

        const usageSummary = createEmptyUsageSummary();

        try {
          let activeFastMessages = fastMessages;
          let fastMaxTokensOverride: number | undefined;

          for (let fastAttempt = 0; fastAttempt < 2; fastAttempt += 1) {
            let streamedText = false;
            let streamedReasoning = false;
            let streamedFastVisibleText = '';
            const fastSafetyTagFilter = createProviderSafetyTagStreamFilter();
            const fastStylePolisher = perception.emotionLevel === 'crisis'
              ? null
              : createAssistantReplyStreamPolisher();

            const stepResult = await adapter.runAgentStep!({
              providerPreset: input.providerPreset,
              baseUrl: preflight.value.normalizedBaseUrl,
              model: preflight.value.normalizedModel,
              apiKey: preflight.value.apiKey,
              timeoutMs: resolveStepTimeoutMs(input.providerPreset, budgetMs, startedAtMs),
              ...(fastMaxTokensOverride ? { maxTokens: fastMaxTokensOverride } : {}),
              enableStreaming: input.enableStreaming === true,
              reasoningEffort: input.reasoningEffort,
              ...(effectiveSignal ? { signal: effectiveSignal } : {}),
              systemPrompt: staticSystemPrompt,
              messages: activeFastMessages,
              tools: undefined,
              onDelta: {
                onTextDelta: (chunk) => {
                  const tagCleaned = fastSafetyTagFilter.push(chunk);
                  const cleanChunk = fastStylePolisher ? fastStylePolisher.push(tagCleaned) : tagCleaned;
                  if (cleanChunk) {
                    streamedText = true;
                    streamedFastVisibleText += cleanChunk;
                    emitDelta('text-delta', cleanChunk, 0);
                  }
                },
                onReasoningDelta: (chunk) => {
                  if (chunk) {
                    streamedReasoning = true;
                    emitDelta('reasoning-delta', chunk, 0);
                  }
                },
                onOrphanThinkClose: () => {
                  if (streamedFastVisibleText.length > 0) {
                    streamedFastVisibleText = '';
                    emitDelta('replace-final-reply', '', 0);
                  }
                },
              },
            });

            if (effectiveSignal?.aborted) {
              emitDelta('error', AI_RUN_CANCELLED_MESSAGE, 0);
              return buildErrorRunResult({
                runId,
                sessionId,
                assistantMessageId,
                route: 'fast_path',
                emotionLevel: perception.emotionLevel,
                circadianWindow: perception.circadianWindow,
                surface: stepResult.surface,
                status: 'cancelled',
                error: {
                  code: 'cancelled',
                  message: AI_RUN_CANCELLED_MESSAGE,
                  retryable: false,
                },
              });
            }

            const fastFlushedTagTail = fastSafetyTagFilter.flush();
            const fastFlushedTail = fastStylePolisher
              ? `${fastFlushedTagTail ? fastStylePolisher.push(fastFlushedTagTail) : ''}${fastStylePolisher.flush()}`
              : fastFlushedTagTail;
            if (fastFlushedTail && streamedText) {
              streamedFastVisibleText += fastFlushedTail;
              emitDelta('text-delta', fastFlushedTail, 0);
            }

            accumulateStepUsage(usageSummary, stepResult.usage);
            if (stepResult.usedXmlFallback) {
              fastXmlFallbackSteps += 1;
            }
            if (stepResult.salvagedFromTextMarkup) {
              fastSalvagedTextToolCallSteps += 1;
            }
            if (stepResult.finishReason) {
              fastLastFinishReason = stepResult.finishReason;
            }
            const reasoningText = stepResult.reasoning?.trim();
            const rawSanitizedFastText = stripProviderSafetyTags(stepResult.text);
            const sanitizedFastText = perception.emotionLevel === 'crisis'
              ? rawSanitizedFastText
              : polishAssistantReplyStyle(rawSanitizedFastText);
            const trimmedText = sanitizedFastText.trim();
            const shouldEscalateToAgentLoop =
              !trimmedText
              && perception.emotionLevel !== 'crisis'
              && stepResult.toolCalls.length > 0;

            if (shouldEscalateToAgentLoop) {
              if (streamedText || streamedReasoning) {
                emitDelta('reset', '');
              }
              fastPathFallbackUsage = usageSummary;
              break;
            }

            const shouldRetryFastLengthEmpty =
              !trimmedText
              && stepResult.toolCalls.length === 0
              && isLengthTruncatedFinishReason(stepResult.finishReason)
              && fastAttempt === 0;

            if (shouldRetryFastLengthEmpty) {
              fastLengthTruncatedRetries += 1;
              if (streamedText || streamedReasoning) {
                emitDelta('reset', '');
              }
              fastMaxTokensOverride = THINKING_AGENT_STEP_MAX_TOKENS;
              activeFastMessages = [
                ...activeFastMessages,
                { role: 'user', content: LENGTH_TRUNCATED_EMPTY_REPAIR_INSTRUCTION },
              ];
              continue;
            }

            const finalReplyText = trimmedText
              ? sanitizedFastText
              : '我刚刚没有整理出完整回复，你可以换种说法再发一次，我马上继续帮你处理。';
            const fastFallbackReason = trimmedText
              ? null
              : isLengthTruncatedFinishReason(stepResult.finishReason)
                ? 'length_truncated'
                : 'fast_path_empty_fallback';
            if (!streamedReasoning && reasoningText && !streamedText) {
              emitDelta('reasoning-delta', reasoningText, 0);
            }
            if (streamedFastVisibleText !== finalReplyText) {
              if (streamedFastVisibleText.length > 0) {
                emitDelta('replace-final-reply', finalReplyText, 0);
              } else if (finalReplyText) {
                emitDelta('text-delta', finalReplyText, 0);
              }
            }
            emitDelta('done', '', 0);

            return {
              ok: true,
              status: 'completed',
              runId,
              sessionId,
              assistantMessageId,
              route: 'fast_path',
              emotionLevel: perception.emotionLevel,
              circadianWindow: perception.circadianWindow,
              surface: stepResult.surface,
              replyText: finalReplyText,
              ...(reasoningText ? { reasoning: reasoningText } : {}),
              toolTrace: [],
              usageSummary: finalizeUsageSummary(usageSummary, startedAtMs),
              diagnostics: {
                xmlFallbackSteps: fastXmlFallbackSteps,
                salvagedTextToolCallSteps: fastSalvagedTextToolCallSteps,
                lengthTruncatedRetries: fastLengthTruncatedRetries,
                fallbackSummaryReason: fastFallbackReason,
                ...(fastLastFinishReason ? { lastFinishReason: fastLastFinishReason } : {}),
              },
              error: null,
            };
          }
        } catch (error) {
          const normalizedError = normalizeProviderError(error, effectiveSignal);
          const capturedReasoning = readErrorReasoning(error);
          emitDelta('error', normalizedError.message);
          return buildErrorRunResult({
            runId,
            sessionId,
            assistantMessageId,
            route: 'fast_path',
            emotionLevel: perception.emotionLevel,
            circadianWindow: perception.circadianWindow,
            surface: normalizedError.surface,
            reasoning: capturedReasoning,
            usageSummary: finalizeUsageSummary(usageSummary, startedAtMs),
            status: normalizedError.code === 'cancelled' ? 'cancelled' : 'error',
            error: {
              code: normalizedError.code,
              message: normalizedError.message,
              retryable: normalizedError.retryable,
              ...(normalizedError.statusCode !== undefined
                ? { statusCode: normalizedError.statusCode }
                : {}),
            },
          });
        }
      }

      // route === 'agent_loop'
      const normalizedAllowedTools = Array.isArray(input.allowedTools)
        ? input.allowedTools.map((name) => name.trim()).filter(Boolean)
        : undefined;
      const allowedToolsSet = normalizedAllowedTools
        ? new Set(normalizedAllowedTools)
        : undefined;
      const filterOutWebSearch = input.webSearchEnabled === false;
      const rawToolDefinitions = deps.toolBus.listDefinitions(allowedToolsSet);
      const frozenTools = freezeToolDefinitions(
        filterOutWebSearch
          ? rawToolDefinitions.filter((def) => def.name !== 'web.search')
          : rawToolDefinitions,
      ).tools;

      const maxSteps = Math.max(1, input.maxSteps ?? (input.complexMode ? 15 : 8));
      const loopTailBlocks = [perception.dynamicTailContext];
      if (filterOutWebSearch) {
        loopTailBlocks.push(
          '[联网状态] 当前联网搜索功能未开启，无法检索实时公开网页；若用户询问实时天气、新闻、最新公告或联网搜索，请直接诚实告知「联网搜索尚未开启」，建议在设置或输入框开启，严禁编造实时数据。',
        );
      }
      if (perception.fastPathGuidance) {
        loopTailBlocks.push(`[响应指引]\n${perception.fastPathGuidance}`);
      }
      if (normalizedMemoryTail) {
        loopTailBlocks.push(normalizedMemoryTail);
      }
      const initialMessages: AgentMessage[] = [
        ...historyMessages,
        {
          role: 'user',
          content: `${normalizedInput}\n\n${loopTailBlocks.join('\n\n')}`,
        },
      ];

      return await executeAgentLoopSteps(
        {
          runId,
          sessionId,
          assistantMessageId,
          userInput: normalizedInput,
          activeViewContext: input.activeViewContext,
          allowedTools: normalizedAllowedTools,
          isProactiveSuggestion: input.isProactiveSuggestion,
          incognito: input.incognito === true,
          ...(input.webSearchEnabled !== undefined ? { webSearchEnabled: input.webSearchEnabled } : {}),
          hasPriorHistory: historyMessages.length > 0,
          route: fastPathFallbackUsage ? 'agent_loop' : effectiveRoute,
          emotionLevel: perception.emotionLevel,
          circadianWindow: perception.circadianWindow,
          nowIso,
          providerPreset: input.providerPreset,
          normalizedBaseUrl: preflight.value.normalizedBaseUrl,
          normalizedModel: preflight.value.normalizedModel,
          apiKey: preflight.value.apiKey,
          enableStreaming: input.enableStreaming === true,
          reasoningEffort: input.reasoningEffort,
          systemPrompt: staticSystemPrompt,
          maxSteps,
          hasExplicitMaxSteps: input.maxSteps !== undefined,
          startStep: 0,
          budgetMs,
          startedAtMs,
          frozenTools,
          messages: initialMessages,
          toolTrace: [],
          usageSummary: fastPathFallbackUsage ?? createEmptyUsageSummary(),
          readCache: new Map(),
          recentCallSignatures: [],
          consecutiveFailureCount: 0,
          repairAttemptsByTool: new Map(),
          fakeWriteRepairCount: 0,
          fakeReadRepairCount: 0,
          lengthTruncationRepairCount: fastLengthTruncatedRetries,
          xmlFallbackSteps: fastXmlFallbackSteps,
          salvagedTextToolCallSteps: fastSalvagedTextToolCallSteps,
          ...(fastLastFinishReason ? { lastFinishReason: fastLastFinishReason } : {}),
          forceFinalAnswer: false,
          lastReasoning: '',
          streamedVisibleText: '',
        },
        deps,
        adapter,
        effectiveSignal,
        emitDelta,
      );
    } finally {
      linked.dispose();
    }
  });
};

const parseCheckpointState = (rawStateJson: string): AgentPendingCheckpointState | null => {
  try {
    const parsed = JSON.parse(rawStateJson) as unknown;
    if (!isPlainObject(parsed)) {
      return null;
    }
    if (
      !isPlainObject(parsed.inputContext)
      || !Array.isArray(parsed.messagesBeforePausedTools)
      || !isPlainObject(parsed.pausedAssistantMessage)
      || !Array.isArray(parsed.alreadyExecutedToolMessages)
      || !Array.isArray(parsed.pendingActions)
    ) {
      return null;
    }
    return parsed as unknown as AgentPendingCheckpointState;
  } catch {
    return null;
  }
};

/**
 * 恢复处于审批挂起状态的 AI Agent 运行：
 * 依次执行过期清理、状态核对、原子互斥状态流转（awaiting_approval -> resumed）、
 * 乐观锁版本校验、已批准 Tier B 工具执行，随后继续剩余推理循环直至产出最终答复。
 */
export const resumeAgentLoop = async (
  input: AgentResumeInput,
  deps: AgentLoopDeps,
): Promise<AgentRunResult> => {
  const startedAtMs = Date.now();
  const runId = normalizeOptionalString(input.runId);
  const nowIso = normalizeOptionalString(input.nowIso) || (deps.now?.() ?? new Date().toISOString());
  const fallbackCircadian = getCircadianWindow(nowIso);

  if (!deps.pendingRunRepo) {
    return buildErrorRunResult({
      runId,
      sessionId: '',
      assistantMessageId: '',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: fallbackCircadian,
      error: {
        code: 'missing_pending_run_repo',
        message: '待确认操作存储暂不可用，请重启应用后再试。',
        retryable: false,
      },
    });
  }

  // 1. 先清理过期断点，确保过期请求无法继续执行写操作。
  deps.pendingRunRepo.expireStaleRuns(nowIso);

  // 2. 加载待审批运行并检查状态合法性。
  const existingRun = deps.pendingRunRepo.getPendingRun(runId);
  if (!existingRun) {
    return buildErrorRunResult({
      runId,
      sessionId: '',
      assistantMessageId: '',
      route: 'agent_loop',
      emotionLevel: 'neutral',
      circadianWindow: fallbackCircadian,
      error: {
        code: 'not_found',
        message: '未找到对应的待审批运行记录。',
        retryable: false,
      },
    });
  }

  const checkpoint = parseCheckpointState(existingRun.stateJson);
  if (checkpoint?.activeSkillState !== undefined && deps.restoreRunSkillState) {
    deps.restoreRunSkillState(runId, checkpoint.activeSkillState);
  }
  const sessionId = checkpoint?.inputContext.sessionId ?? existingRun.sessionId;
  const assistantMessageId =
    checkpoint?.inputContext.assistantMessageId ?? existingRun.assistantMessageId;
  const route = checkpoint?.inputContext.route ?? 'agent_loop';
  const emotionLevel = checkpoint?.inputContext.emotionLevel ?? 'neutral';
  const circadianWindow = checkpoint?.inputContext.circadianWindow ?? fallbackCircadian;

  const expiresAtMs = Date.parse(existingRun.expiresAt);
  const nowMs = Date.parse(nowIso);
  const isRunExpired = Number.isFinite(expiresAtMs) && Number.isFinite(nowMs)
    ? expiresAtMs <= nowMs
    : existingRun.expiresAt <= nowIso;
  if (existingRun.status === 'expired' || (existingRun.status === 'awaiting_approval' && isRunExpired)) {
    return buildErrorRunResult({
      runId,
      sessionId,
      assistantMessageId,
      route,
      emotionLevel,
      circadianWindow,
      toolTrace: checkpoint?.toolTrace ?? [],
      usageSummary: checkpoint?.usageSummary ?? createEmptyUsageSummary(),
      error: {
        code: 'expired',
        message: '该待审批操作已过期，请重新发起请求。',
        retryable: false,
      },
    });
  }

  if (existingRun.status !== 'awaiting_approval') {
    return buildErrorRunResult({
      runId,
      sessionId,
      assistantMessageId,
      route,
      emotionLevel,
      circadianWindow,
      toolTrace: checkpoint?.toolTrace ?? [],
      usageSummary: checkpoint?.usageSummary ?? createEmptyUsageSummary(),
      error: {
        code: 'already_resolved',
        message: `这项待确认操作${PENDING_RUN_STATUS_LABELS[existingRun.status] ?? '已处理'}，无需重复执行。`,
        retryable: false,
      },
    });
  }

  if (!checkpoint) {
    return buildErrorRunResult({
      runId,
      sessionId,
      assistantMessageId,
      route,
      emotionLevel,
      circadianWindow,
      error: {
        code: 'invalid_checkpoint',
        message: '这条待确认操作已失效，请重新向助手发起请求。',
        retryable: false,
      },
    });
  }

  const preflight = validateProviderPreflight(input, deps.apiKey);
  if (!preflight.ok) {
    return buildErrorRunResult({
      runId,
      sessionId,
      assistantMessageId,
      route,
      emotionLevel,
      circadianWindow,
      toolTrace: checkpoint.toolTrace,
      usageSummary: checkpoint.usageSummary,
      error: preflight.error,
    });
  }

  const registry = deps.registry ?? createProviderRegistry();
  const adapter = registry.get(preflight.value.presetKind);
  if (typeof adapter.runAgentStep !== 'function') {
    return buildErrorRunResult({
      runId,
      sessionId,
      assistantMessageId,
      route,
      emotionLevel,
      circadianWindow,
      toolTrace: checkpoint.toolTrace,
      usageSummary: checkpoint.usageSummary,
      error: {
        code: 'unsupported_agent_step',
        message: '当前连接的 AI 服务暂不支持助手自动操作，请更换模型或服务设置。',
        retryable: false,
      },
    });
  }

  const approvedToolCallIdsInput = input.approvedToolCallIds;
  const isAllApproved = approvedToolCallIdsInput === undefined;
  const approvedSet = approvedToolCallIdsInput === undefined
    ? new Set(checkpoint.pendingActions.map((draft) => draft.toolCallId))
    : new Set(approvedToolCallIdsInput.map((id) => id.trim()).filter(Boolean));
  const approvedDrafts = checkpoint.pendingActions.filter((draft) => approvedSet.has(draft.toolCallId));

  // 2.5 抢占状态锁之前，校验用户修改参数不得更换受保护的目标实体标识（防跨实体换靶绕过 OCC）。
  for (const draft of approvedDrafts) {
    const modifiedArgs = input.modifiedArgsByToolCallId?.[draft.toolCallId];
    if (hasForbiddenIdentityArgModification(draft, modifiedArgs)) {
      return buildErrorRunResult({
        runId,
        sessionId,
        assistantMessageId,
        route,
        emotionLevel,
        circadianWindow,
        toolTrace: checkpoint.toolTrace,
        usageSummary: checkpoint.usageSummary,
        error: {
          code: 'invalid_modified_args',
          message: '出于并发安全保护，暂不支持在确认卡片中更换目标记录，请取消后重新发起。',
          retryable: false,
        },
      });
    }
  }

  // 3. 在执行任何写操作之前，原子抢占 awaiting_approval -> resumed 状态锁，杜绝并发双重执行。
  const transition = deps.pendingRunRepo.transitionRunStatus(
    runId,
    'awaiting_approval',
    'resumed',
    nowIso,
  );
  if (!transition.transitioned) {
    const code = transition.reason === 'not_found'
      ? 'not_found'
      : transition.run?.status === 'expired'
        ? 'expired'
        : 'concurrent_resume';
    return buildErrorRunResult({
      runId,
      sessionId,
      assistantMessageId,
      route,
      emotionLevel,
      circadianWindow,
      toolTrace: checkpoint.toolTrace,
      usageSummary: checkpoint.usageSummary,
      error: {
        code,
        message: code === 'concurrent_resume'
          ? '这项操作刚刚已经处理过了，无需重复点击。'
          : '这项待确认操作已无法继续执行。',
        retryable: false,
      },
    });
  }

  const emitDelta = createDeltaEmitter(runId, deps.onStreamDelta);

  // 4. 在执行任何已批准 Tier B 写操作之前校验乐观锁版本。
  if (deps.verifyExpectedVersions && approvedDrafts.length > 0) {
    const draftVersions = mergeExpectedVersions(approvedDrafts);
    const versionsToVerify = draftVersions.length > 0
      ? draftVersions
      : (isAllApproved ? (existingRun.expectedVersions as AgentExpectedVersion[]) : []);

    if (versionsToVerify.length > 0) {
      const versionCheck = await deps.verifyExpectedVersions(versionsToVerify, {
        runId,
        sessionId,
      });
      if (!versionCheck.ok) {
        const conflictMessage = formatVersionConflictMessage(versionCheck.conflicts);
        emitDelta('error', conflictMessage);
        return buildErrorRunResult({
          runId,
          sessionId,
          assistantMessageId,
          route,
          emotionLevel,
          circadianWindow,
          replyText: conflictMessage,
          toolTrace: checkpoint.toolTrace,
          usageSummary: finalizeUsageSummary(checkpoint.usageSummary, startedAtMs),
          error: {
            code: 'version_conflict',
            message: conflictMessage,
            retryable: false,
          },
        });
      }
    }
  }

  const budgetMs = deps.budgetMs ?? DEFAULT_AGENT_BUDGET_MS;
  const staticSystemPrompt = deps.systemPrompt ?? DEFAULT_AGENT_SYSTEM_PROMPT;

  return withRunCancellation(runId, async (registrySignal) => {
    const linked = linkAbortSignals(deps.signal, registrySignal);
    try {
      const effectiveSignal = linked.signal;
      if (effectiveSignal?.aborted) {
        emitDelta('error', AI_RUN_CANCELLED_MESSAGE);
        return buildErrorRunResult({
          runId,
          sessionId,
          assistantMessageId,
          route,
          emotionLevel,
          circadianWindow,
          toolTrace: checkpoint.toolTrace,
          usageSummary: finalizeUsageSummary(checkpoint.usageSummary, startedAtMs),
          status: 'cancelled',
          error: {
            code: 'cancelled',
            message: AI_RUN_CANCELLED_MESSAGE,
            retryable: false,
          },
        });
      }

      const normalizedAllowedTools = Array.isArray(checkpoint.inputContext.allowedTools)
        ? checkpoint.inputContext.allowedTools
        : undefined;
      const allowedToolsSet = normalizedAllowedTools
        ? new Set(normalizedAllowedTools)
        : undefined;
      const effectiveResumeAllowedTools = resolveEffectiveAllowedTools(
        allowedToolsSet,
        deps.getDynamicAllowedTools?.(runId),
      );
      const approvedIdempotencyKeys = new Set(
        approvedDrafts
          .map((draft) => draft.idempotencyKey?.trim())
          .filter((key): key is string => Boolean(key)),
      );

      const resumeToolCtx: AgentToolContext = {
        runId,
        sessionId,
        nowIso,
        ...(effectiveSignal ? { signal: effectiveSignal } : {}),
        userInput: checkpoint.inputContext.input,
        activeViewContext: checkpoint.inputContext.activeViewContext,
        allowedTools: effectiveResumeAllowedTools,
        approvedToolCallIds: approvedSet,
        approvedIdempotencyKeys,
        isProactiveSuggestion: checkpoint.inputContext.isProactiveSuggestion,
        ...(checkpoint.inputContext.incognito ? { incognito: true } : {}),
      };

      const workingTrace = [...checkpoint.toolTrace];
      const workingUsage: AgentUsageSummary = { ...checkpoint.usageSummary };
      const toolResultByCallId = new Map<string, Extract<AgentMessage, { role: 'tool' }>>();
      const approvalOutcomeLines: string[] = [];
      let anyWriteSucceededDuringResume = false;

      for (const existingToolMsg of checkpoint.alreadyExecutedToolMessages) {
        toolResultByCallId.set(existingToolMsg.toolCallId, existingToolMsg);
      }

      // 5. 按审批决策依次处理待审批动作（支持参数微调与部分批准）。
      for (const draft of checkpoint.pendingActions) {
        if (effectiveSignal?.aborted) {
          emitDelta('error', AI_RUN_CANCELLED_MESSAGE);
          return buildErrorRunResult({
            runId,
            sessionId,
            assistantMessageId,
            route,
            emotionLevel,
            circadianWindow,
            toolTrace: workingTrace,
            usageSummary: finalizeUsageSummary(workingUsage, startedAtMs),
            status: 'cancelled',
            error: {
              code: 'cancelled',
              message: AI_RUN_CANCELLED_MESSAGE,
              retryable: false,
            },
          });
        }

        if (!approvedSet.has(draft.toolCallId)) {
          upsertToolTraceItem(workingTrace, {
            toolCallId: draft.toolCallId,
            toolName: draft.toolName,
            step: checkpoint.step,
            riskTier: 'tier_b',
            status: 'blocked',
            argumentSummary: summarizeArgsText(draft.args),
            errorCode: 'user_rejected',
            errorMessage: '用户取消执行该操作',
            durationMs: 0,
          });
          toolResultByCallId.set(draft.toolCallId, {
            role: 'tool',
            toolCallId: draft.toolCallId,
            toolName: draft.toolName,
            content: JSON.stringify({
              ok: false,
              rejected: true,
              message: '用户取消执行该操作',
            }),
          });
          approvalOutcomeLines.push(`- 已取消：${formatToolDisplayName(draft.toolName)}`);
          continue;
        }

        const modifiedArgs = input.modifiedArgsByToolCallId?.[draft.toolCallId];
        const finalArgs = modifiedArgs ? { ...draft.args, ...modifiedArgs } : draft.args;

        emitDelta('tool-call-start', JSON.stringify({
          toolCallId: draft.toolCallId,
          toolName: draft.toolName,
          resumed: true,
        }));

        const toolStartMs = Date.now();
        try {
          const outcome = await deps.toolBus.executeToolCall(
            { id: draft.toolCallId, name: draft.toolName, args: finalArgs },
            { ...resumeToolCtx, currentToolCallId: draft.toolCallId },
          );
          const durationMs = Math.max(0, Date.now() - toolStartMs);

          if (outcome.kind === 'ok') {
            if (deps.toolBus.getTool(draft.toolName)?.readOnly !== true) {
              anyWriteSucceededDuringResume = true;
            }
            upsertToolTraceItem(workingTrace, {
              toolCallId: draft.toolCallId,
              toolName: draft.toolName,
              step: checkpoint.step,
              riskTier: 'tier_b',
              status: 'succeeded',
              argumentSummary: summarizeArgsText(finalArgs),
              resultSummary: summarizeShortText(outcome.summary),
              ...(outcome.undoToken ? { undoToken: outcome.undoToken } : {}),
              durationMs,
            });
            emitDelta('tool-call-result', JSON.stringify({
              toolCallId: draft.toolCallId,
              toolName: draft.toolName,
              status: 'succeeded',
              summary: outcome.summary,
            }));
            toolResultByCallId.set(
              draft.toolCallId,
              formatOkToolMessage(draft.toolCallId, draft.toolName, outcome),
            );
            approvalOutcomeLines.push(
              `- 已批准并执行成功：${formatToolDisplayName(draft.toolName)}（${outcome.summary || '已完成'}）`,
            );
          } else if (outcome.kind === 'blocked') {
            const userFacingBlocked = formatToolErrorForUser(draft.toolName, outcome.code, outcome.message);
            upsertToolTraceItem(workingTrace, {
              toolCallId: draft.toolCallId,
              toolName: draft.toolName,
              step: checkpoint.step,
              riskTier: 'tier_b',
              status: 'blocked',
              argumentSummary: summarizeArgsText(finalArgs),
              errorCode: outcome.code,
              errorMessage: userFacingBlocked,
              durationMs,
            });
            emitDelta('tool-call-result', JSON.stringify({
              toolCallId: draft.toolCallId,
              toolName: draft.toolName,
              status: 'blocked',
              code: outcome.code,
              error: userFacingBlocked,
            }), checkpoint.step);
            toolResultByCallId.set(
              draft.toolCallId,
              formatBlockedToolMessage(
                draft.toolCallId,
                draft.toolName,
                outcome.code,
                outcome.message,
                Boolean(outcome.recoverable),
              ),
            );
            approvalOutcomeLines.push(
              `- 已批准但被拦截：${formatToolDisplayName(draft.toolName)}（${userFacingBlocked}）`,
            );
          } else {
            upsertToolTraceItem(workingTrace, {
              toolCallId: draft.toolCallId,
              toolName: draft.toolName,
              step: checkpoint.step,
              riskTier: 'tier_b',
              status: 'blocked',
              argumentSummary: summarizeArgsText(finalArgs),
              errorCode: 'unexpected_needs_approval',
              errorMessage: '确认状态核对未通过，本次操作未保存，请重新试一次。',
              durationMs,
            });
            toolResultByCallId.set(
              draft.toolCallId,
              formatBlockedToolMessage(
                draft.toolCallId,
                draft.toolName,
                'unexpected_needs_approval',
                '确认状态核对未通过，本次操作未保存。',
                false,
              ),
            );
          }
        } catch (toolError) {
          if (isAIRunCancelledError(toolError, effectiveSignal)) {
            emitDelta('error', AI_RUN_CANCELLED_MESSAGE);
            return buildErrorRunResult({
              runId,
              sessionId,
              assistantMessageId,
              route,
              emotionLevel,
              circadianWindow,
              toolTrace: workingTrace,
              usageSummary: finalizeUsageSummary(workingUsage, startedAtMs),
              status: 'cancelled',
              error: {
                code: 'cancelled',
                message: AI_RUN_CANCELLED_MESSAGE,
                retryable: false,
              },
            });
          }

          const durationMs = Math.max(0, Date.now() - toolStartMs);
          const errorMessage = toolError instanceof Error && toolError.message.trim()
            ? toolError.message.trim()
            : '工具恢复执行异常';
          const userFacingResumeError = formatToolErrorForUser(draft.toolName, 'tool_error', errorMessage);
          upsertToolTraceItem(workingTrace, {
            toolCallId: draft.toolCallId,
            toolName: draft.toolName,
            step: checkpoint.step,
            riskTier: 'tier_b',
            status: 'failed',
            argumentSummary: summarizeArgsText(finalArgs),
            errorCode: 'tool_error',
            errorMessage: userFacingResumeError,
            durationMs,
          });
          emitDelta('tool-call-result', JSON.stringify({
            toolCallId: draft.toolCallId,
            toolName: draft.toolName,
            status: 'failed',
            error: userFacingResumeError,
          }), checkpoint.step);
          toolResultByCallId.set(
            draft.toolCallId,
            formatFailedToolMessage(draft.toolCallId, draft.toolName, 'tool_error', errorMessage),
          );
          approvalOutcomeLines.push(
            `- 已批准但执行失败：${formatToolDisplayName(draft.toolName)}（${userFacingResumeError}）`,
          );
        }
      }

      // 处理暂停同批中尚未执行的非 Tier B 调用，保证 pausedAssistantMessage.toolCalls 全量闭环配对。
      for (const deferred of checkpoint.deferredToolCalls ?? []) {
        if (toolResultByCallId.has(deferred.toolCallId)) {
          continue;
        }
        if (approvedDrafts.length === 0) {
          toolResultByCallId.set(
            deferred.toolCallId,
            formatBlockedToolMessage(
              deferred.toolCallId,
              deferred.toolName,
              'preceding_rejected',
              '前置待审批操作已全部取消，该后续动作未执行。',
              false,
            ),
          );
          continue;
        }

        const toolStartMs = Date.now();
        try {
          const outcome = await deps.toolBus.executeToolCall(
            { id: deferred.toolCallId, name: deferred.toolName, args: deferred.args },
            { ...resumeToolCtx, currentToolCallId: deferred.toolCallId },
          );
          const durationMs = Math.max(0, Date.now() - toolStartMs);
          if (outcome.kind === 'ok') {
            if (deps.toolBus.getTool(deferred.toolName)?.readOnly !== true) {
              anyWriteSucceededDuringResume = true;
            }
            upsertToolTraceItem(workingTrace, {
              toolCallId: deferred.toolCallId,
              toolName: deferred.toolName,
              step: checkpoint.step,
              riskTier: deps.toolBus.getTool(deferred.toolName)?.riskTier ?? 'tier_a',
              status: 'succeeded',
              argumentSummary: summarizeArgsText(deferred.args),
              resultSummary: summarizeShortText(outcome.summary),
              ...(outcome.undoToken ? { undoToken: outcome.undoToken } : {}),
              durationMs,
            });
            toolResultByCallId.set(
              deferred.toolCallId,
              formatOkToolMessage(deferred.toolCallId, deferred.toolName, outcome),
            );
          } else if (outcome.kind === 'blocked') {
            toolResultByCallId.set(
              deferred.toolCallId,
              formatBlockedToolMessage(
                deferred.toolCallId,
                deferred.toolName,
                outcome.code,
                outcome.message,
                Boolean(outcome.recoverable),
              ),
            );
          } else {
            toolResultByCallId.set(
              deferred.toolCallId,
              formatBlockedToolMessage(
                deferred.toolCallId,
                deferred.toolName,
                'needs_approval',
                '需要单独审批，未在本次恢复中执行。',
                false,
              ),
            );
          }
        } catch (deferredErr) {
          const errorMessage = deferredErr instanceof Error ? deferredErr.message : '工具执行失败';
          toolResultByCallId.set(
            deferred.toolCallId,
            formatFailedToolMessage(
              deferred.toolCallId,
              deferred.toolName,
              'tool_error',
              errorMessage,
            ),
          );
        }
      }

      // 6. 按 pausedAssistantMessage.toolCalls 原顺序拼装每条 tool 结果消息，继续后续推理循环。
      const orderedToolMessages: Array<Extract<AgentMessage, { role: 'tool' }>> = (
        checkpoint.pausedAssistantMessage.toolCalls ?? []
      ).map((toolCall) => (
        toolResultByCallId.get(toolCall.id)
        ?? formatFailedToolMessage(
          toolCall.id,
          toolCall.name,
          'missing_tool_result',
          '未能获取该工具的执行结果',
        )
      ));

      const approvalResolutionNotice: AgentMessage[] = approvalOutcomeLines.length > 0
        ? [
            {
              role: 'user',
              content:
                `[系统审批状态] 以上待确认操作卡片已由用户在界面完成审批并处理完毕：\n${approvalOutcomeLines.join('\n')}\n请直接基于上述真实工具结果如实向用户汇报最终完成或取消情况，严禁再声称“已放进待确认操作卡片”或“需要点击确认才会生效”。`,
            },
          ]
        : [];

      const resumedMessages: AgentMessage[] = [
        ...checkpoint.messagesBeforePausedTools,
        checkpoint.pausedAssistantMessage,
        ...orderedToolMessages,
        ...approvalResolutionNotice,
      ];

      const filterOutWebSearch =
        input.webSearchEnabled === false || checkpoint.inputContext.webSearchEnabled === false;
      const rawResumeToolDefinitions = deps.toolBus.listDefinitions(effectiveResumeAllowedTools);
      const frozenTools = freezeToolDefinitions(
        filterOutWebSearch
          ? rawResumeToolDefinitions.filter((def) => def.name !== 'web.search')
          : rawResumeToolDefinitions,
      ).tools;
      const maxSteps = Math.max(
        1,
        checkpoint.inputContext.maxSteps ?? (checkpoint.inputContext.complexMode ? 15 : 8),
      );

      const readCache = new Map<string, Extract<AgentToolExecutionOutcome, { kind: 'ok' }>>();
      if (!anyWriteSucceededDuringResume) {
        for (const entry of checkpoint.readCacheEntries ?? []) {
          readCache.set(entry.key, entry.outcome);
        }
      }

      const repairAttemptsByTool = new Map<string, number>(
        Object.entries(checkpoint.repairAttemptsByTool ?? {}),
      );

      const resumeLoopResult = await executeAgentLoopSteps(
        {
          runId,
          sessionId,
          assistantMessageId,
          userInput: checkpoint.inputContext.input,
          activeViewContext: checkpoint.inputContext.activeViewContext,
          allowedTools: normalizedAllowedTools,
          isProactiveSuggestion: checkpoint.inputContext.isProactiveSuggestion,
          incognito: checkpoint.inputContext.incognito === true,
          ...(filterOutWebSearch
            ? { webSearchEnabled: false }
            : input.webSearchEnabled !== undefined
              ? { webSearchEnabled: input.webSearchEnabled }
              : checkpoint.inputContext.webSearchEnabled !== undefined
                ? { webSearchEnabled: checkpoint.inputContext.webSearchEnabled }
                : {}),
          hasPriorHistory: true,
          route,
          emotionLevel,
          circadianWindow,
          nowIso,
          providerPreset: input.providerPreset,
          normalizedBaseUrl: preflight.value.normalizedBaseUrl,
          normalizedModel: preflight.value.normalizedModel,
          apiKey: preflight.value.apiKey,
          enableStreaming: input.enableStreaming === true,
          reasoningEffort: input.reasoningEffort,
          systemPrompt: staticSystemPrompt,
          maxSteps,
          hasExplicitMaxSteps: checkpoint.inputContext.hasExplicitMaxSteps === true,
          startStep: checkpoint.step + 1,
          budgetMs,
          startedAtMs,
          frozenTools,
          messages: resumedMessages,
          toolTrace: workingTrace,
          usageSummary: workingUsage,
          readCache,
          recentCallSignatures: [...(checkpoint.recentCallSignatures ?? [])],
          consecutiveFailureCount: checkpoint.consecutiveFailureCount ?? 0,
          repairAttemptsByTool,
          fakeWriteRepairCount: 0,
          fakeReadRepairCount: 0,
          lengthTruncationRepairCount: checkpoint.lengthTruncatedRetries ?? 0,
          xmlFallbackSteps: checkpoint.xmlFallbackSteps ?? 0,
          salvagedTextToolCallSteps: checkpoint.salvagedTextToolCallSteps ?? 0,
          ...(checkpoint.lastFinishReason ? { lastFinishReason: checkpoint.lastFinishReason } : {}),
          forceFinalAnswer: false,
          lastReasoning: '',
          streamedVisibleText: '',
        },
        deps,
        adapter,
        effectiveSignal,
        emitDelta,
      );
      if (!resumeLoopResult.ok && anyWriteSucceededDuringResume) {
        return {
          ...resumeLoopResult,
          committedMutations: true,
          ...(resumeLoopResult.error
            ? {
                error: {
                  ...resumeLoopResult.error,
                  message: '已确认的操作均已生效，但生成回复摘要时遇到异常（你仍可在历史记录中撤销刚才的操作）。',
                },
              }
            : {}),
        };
      }
      return resumeLoopResult;
    } finally {
      linked.dispose();
    }
  });
};

/**
 * 拒绝并关闭处于待审批挂起状态的 AI Agent 运行，原子状态迁移 awaiting_approval -> rejected。
 */
export const rejectPendingAgentRun = async (
  input: AgentRejectInput,
  deps: Pick<AgentLoopDeps, 'pendingRunRepo' | 'now'>,
): Promise<AgentRejectResult> => {
  const runId = normalizeOptionalString(input.runId);
  const nowIso = normalizeOptionalString(input.nowIso) || (deps.now?.() ?? new Date().toISOString());

  if (!deps.pendingRunRepo) {
    return {
      ok: false,
      runId,
      status: 'not_found',
      message: '待确认操作存储暂不可用，请重启应用后再试。',
    };
  }

  deps.pendingRunRepo.expireStaleRuns(nowIso);

  const existing = deps.pendingRunRepo.getPendingRun(runId);
  if (!existing) {
    return {
      ok: false,
      runId,
      status: 'not_found',
      message: '未找到对应的待确认操作。',
    };
  }

  const expiresAtMs = Date.parse(existing.expiresAt);
  const nowMs = Date.parse(nowIso);
  const isRunExpired = Number.isFinite(expiresAtMs) && Number.isFinite(nowMs)
    ? expiresAtMs <= nowMs
    : existing.expiresAt <= nowIso;
  if (
    existing.status === 'expired'
    || (existing.status === 'awaiting_approval' && isRunExpired)
  ) {
    return {
      ok: false,
      runId,
      status: 'expired',
      message: '这项待确认操作已过期，请重新向助手发起。',
    };
  }

  if (existing.status !== 'awaiting_approval') {
    return {
      ok: false,
      runId,
      status: 'status_mismatch',
      message: `这项待确认操作${PENDING_RUN_STATUS_LABELS[existing.status] ?? '已处理'}，无需再次取消。`,
    };
  }

  const transition = deps.pendingRunRepo.transitionRunStatus(
    runId,
    'awaiting_approval',
    'rejected',
    nowIso,
  );

  if (!transition.transitioned) {
    if (transition.reason === 'not_found') {
      return {
        ok: false,
        runId,
        status: 'not_found',
        message: '未找到对应的待审批操作。',
      };
    }
    if (transition.run?.status === 'expired') {
      return {
        ok: false,
        runId,
        status: 'expired',
        message: '该待审批操作已过期。',
      };
    }
    return {
      ok: false,
      runId,
      status: 'status_mismatch',
      message: '该待审批操作状态已变更，无法拒绝。',
    };
  }

  const reason = normalizeOptionalString(input.reason);
  return {
    ok: true,
    runId,
    status: 'rejected',
    message: reason ? `已拒绝待审批操作：${reason}` : '已拒绝待审批操作。',
  };
};

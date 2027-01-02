import { Fragment, memo, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ComponentType, ReactNode } from 'react';
import { Tooltip } from 'antd';
import { paperFloatingPanelClassNames } from '../paper/paperFloatingPanel';
import { getQuickTaskModeById } from '../../shared/ai/quickTaskModes';
import { tryCopyTextSafely } from '../../utils/clipboard';
import { stripMarkdownToPlainText } from '../../utils/markdownPlainText';
import { SectionErrorBoundary } from '../ErrorBoundary';
import {
  CalendarIcon,
  CheckIcon,
  ChevronDownIcon,
  ClipboardIcon,
  CopyIcon,
  FileTextIcon,
  GlobeIcon,
  HistoryIcon,
  LightbulbIcon,
  MoonIcon,
  PenLineIcon,
  RetryIcon,
  SearchIcon,
  SparkleIcon,
  SunIcon,
  UserIcon,
  WrenchIcon,
  BookIcon,
} from './aiWorkbenchIcons';
import {
  AgentPendingApprovalCard,
  type AgentPendingApprovalApproveInput,
  type AgentPendingApprovalDraftState,
  type AgentPendingApprovalEditedValues,
  type AgentPendingApprovalFocusTarget,
} from './AgentPendingApprovalCard';
import { CompletedActionsCard } from './CompletedActionsCard';
import { ExportArtifactCard } from './ExportArtifactCard';
import { ChatMetricsStrip } from './ChatMetricsStrip';
import { formatReplyLatencySummary, resolveMessageMetrics } from './chatMetricsStripUtils';
import { LOCAL_REF_KIND_META } from './aiLocalRefs';
import type { CompletedActionTarget } from './completedActionTargets';
import { renderChatMarkdown, renderChatMarkdownStreaming } from './chatMarkdown';
import { truncateUtf16Safe } from '../../shared/textTruncate';
import {
  ClarificationCard,
  ClarificationStaticCard,
  ReflectionLetterSummaryCard,
} from './chatCards';
import type { ChatClarificationStatusByQuestionId } from './chatCards';
import { getModelModeLabel } from './chatCardUtils';
import {
  containsTechnicalCopyLeak,
  formatToolCompletedStep,
  redactSensitiveText,
  toUserFriendlyErrorMessage,
} from '../../shared/ai/userFacingCopy';
import { DSButton } from '../design-system';
// 思考超长截断尾注：统一由共享反思/对话契约模块提供，保证拆分判定与拼接来源一致。
import { THINKING_TRUNCATION_SUFFIX } from '../../shared/ai/reflectionContract';
import { aiAssistantRenderCounters } from './useAIChatController';
import type { ReflectionLetter } from '../../types';
import type { AgentPendingRunSummary } from '../../types/aiAgent';
import type { AIInspectorSelection } from './useAIChatController';
import type { AIClarificationAnswerInput } from './useAIChatController';
import type {
  AIActionExecution,
  AIAttachedLocalRef,
  AIChatBlock,
  AIChatMessage,
  AIChatMessageQuickMode,
  AIModelRuntimeMode,
  AIToolCallTrace,
} from '../../types/ai';

const renderUserQuickModeIcon = (modeId: string) => {
  const icon = getQuickTaskModeById(modeId)?.icon;
  switch (icon) {
    case 'moon':
      return <MoonIcon size={11} strokeWidth={2.1} />;
    case 'book':
      return <BookIcon size={11} strokeWidth={2.1} />;
    case 'pen-line':
      return <PenLineIcon size={11} strokeWidth={2.1} />;
    case 'history':
      return <HistoryIcon size={11} strokeWidth={2.1} />;
    case 'calendar':
      return <CalendarIcon size={11} strokeWidth={2.1} />;
    case 'sun':
      return <SunIcon size={11} strokeWidth={2.1} />;
    case 'file-text':
      return <FileTextIcon size={11} strokeWidth={2.1} />;
    case 'clipboard':
      return <ClipboardIcon size={11} strokeWidth={2.1} />;
    default:
      return <SparkleIcon size={11} strokeWidth={2.1} />;
  }
};

export interface ChatMessageListProps {
  messages: AIChatMessage[];
  executions: AIActionExecution[];
  /** 复盘信件数据源：reflection-letter 块按 letterId 查找渲染。 */
  reflectionLetters?: ReflectionLetter[];
  /** 消息头模式徽章（只展示，不可切换）。 */
  runtimeMode: AIModelRuntimeMode;
  onInspect: (selection: AIInspectorSelection) => void;
  onUndoExecution: (executionId: string) => void;
  onUndoMultipleExecutions?: (executionIds: string[]) => void;
  onNavigateToExecutionTarget?: (target: CompletedActionTarget, execution: AIActionExecution) => void;
  canNavigateToExecutionTarget?: (target: CompletedActionTarget) => boolean;
  onAnswerClarification: (input: AIClarificationAnswerInput) => void;
  /**
   * 澄清状态表（questionId → pending/answered + 答案摘要）：命中的问题在流内渲染
   * 静态卡（dock 是唯一回答入口），状态表缺省或未命中时保持可交互 ClarificationCard。
   */
  clarificationStatusByQuestionId?: ChatClarificationStatusByQuestionId;
  /** 失败重试：页面把上一条用户消息文本（及当时所选模式与引用资料）原样重发。 */
  onRetry?: (
    text: string,
    quickMode?: AIChatMessageQuickMode,
    attachedRefs?: readonly AIAttachedLocalRef[],
  ) => void;
  /** 引用用户消息：把原文（及当时所选模式与引用资料）回填输入框，由页面负责聚焦。 */
  onEditUserMessage?: (
    text: string,
    quickMode?: AIChatMessageQuickMode,
    attachedRefs?: readonly AIAttachedLocalRef[],
  ) => void;
  /** 将已完成的助手回复一键存入笔记。 */
  onSaveToNote?: (input: { messageId: string; content: string }) => void;
  /** 安全阻断条快捷动作：打开输入栏权限与隐私面板。 */
  onOpenPermissionMenu?: () => void;
  /** 安全阻断条快捷动作：预填只读梳理建议指令到输入框。 */
  onPrefillReadOnlyPrompt?: (promptText: string) => void;
  /** 回合进行中禁用重试、澄清与存入笔记等触发新请求的按钮。 */
  busy?: boolean;
  /** 正在写入本地笔记的消息 ID 集合。 */
  savingNoteMessageIds?: ReadonlySet<string>;
  /** 待审批 Agent 运行列表（按 assistantMessageId 归属到对应回复气泡下方）。 */
  pendingAgentRuns?: AgentPendingRunSummary[];
  /** 受控待审批草稿（勾选与字段编辑），在流内摘要卡与工作台细调卡之间共享。 */
  pendingApprovalDraftByRunId?: Readonly<Record<string, AgentPendingApprovalDraftState>>;
  onPendingApprovalSelectionChange?: (runId: string, nextIds: string[]) => void;
  onPendingApprovalEditsChange?: (
    runId: string,
    nextEditedValues: AgentPendingApprovalEditedValues,
  ) => void;
  busyAgentRunIds?: ReadonlySet<string>;
  busyExecutionIds?: ReadonlySet<string>;
  onApproveAgentRun?: (input: AgentPendingApprovalApproveInput) => void;
  onRejectAgentRun?: (runId: string) => void;
  agentConflictByRunId?: Record<string, string>;
  onRefreshAgentConflict?: (runId: string) => void;
  /** 跨午夜/换日线旧审批卡 ID 集合（STR-28）。 */
  crossMidnightRunIds?: ReadonlySet<string>;
  logicalToday?: string;
  dayStartHour?: number;
  /** 流内报错或摘要卡一键打开工作台并可选聚焦字段。 */
  onOpenApprovalInInspector?: (focus?: AgentPendingApprovalFocusTarget) => void;
  /** 外部写锁禁用撤销提示原因（STR-28）。 */
  undoDisabledReason?: string;
  /** 可选：关联导出成果卡的「撤销导出」动作。 */
  onUndoExportArtifact?: (artifactId: string) => void;
}

/**
 * 单条消息行共享 props 子集（流式#1 渲染收敛）：行内渲染真正需要的字段。
 * 列表层以 useMemo 派生并在消息数组变化时保持引用稳定，配合 ChatMessageItem
 * 的 memo 把每 flush 重渲染收敛到流式那一行。
 */
export interface ChatMessageRowSharedProps {
  executions: AIActionExecution[];
  /** 复盘信件数据源：reflection-letter 块按 letterId 查找渲染。 */
  reflectionLetters?: ReflectionLetter[];
  /** 消息头模式徽章（只展示，不可切换）。 */
  runtimeMode: AIModelRuntimeMode;
  onInspect: (selection: AIInspectorSelection) => void;
  onUndoExecution: (executionId: string) => void;
  onUndoMultipleExecutions?: (executionIds: string[]) => void;
  onNavigateToExecutionTarget?: (target: CompletedActionTarget, execution: AIActionExecution) => void;
  canNavigateToExecutionTarget?: (target: CompletedActionTarget) => boolean;
  onAnswerClarification: (input: AIClarificationAnswerInput) => void;
  /** 澄清状态表：命中的问题流内静态化（判定不依赖 isLatest），未命中保持可交互。 */
  clarificationStatusByQuestionId?: ChatClarificationStatusByQuestionId;
  onRetry?: (
    text: string,
    quickMode?: AIChatMessageQuickMode,
    attachedRefs?: readonly AIAttachedLocalRef[],
  ) => void;
  onEditUserMessage?: (
    text: string,
    quickMode?: AIChatMessageQuickMode,
    attachedRefs?: readonly AIAttachedLocalRef[],
  ) => void;
  onSaveToNote?: (input: { messageId: string; content: string }) => void;
  onOpenPermissionMenu?: () => void;
  onPrefillReadOnlyPrompt?: (promptText: string) => void;
  onApproveAgentRun?: (input: AgentPendingApprovalApproveInput) => void;
  onRejectAgentRun?: (runId: string) => void;
  onRefreshAgentConflict?: (runId: string) => void;
  onPendingApprovalSelectionChange?: (runId: string, nextIds: string[]) => void;
  onPendingApprovalEditsChange?: (
    runId: string,
    nextEditedValues: AgentPendingApprovalEditedValues,
  ) => void;
  busy?: boolean;
  savingNoteMessageIds?: ReadonlySet<string>;
  busyAgentRunIds?: ReadonlySet<string>;
  busyExecutionIds?: ReadonlySet<string>;
  crossMidnightRunIds?: ReadonlySet<string>;
  logicalToday?: string;
  dayStartHour?: number;
  onOpenApprovalInInspector?: (focus?: AgentPendingApprovalFocusTarget) => void;
  undoDisabledReason?: string;
  onUndoExportArtifact?: (artifactId: string) => void;
}

/* ---------- 渲染收敛（流式#1） ----------
 * 渲染计数测试观察统一走 ./useAIChatController 导出的 aiAssistantRenderCounters
 * （组件文件不能承载非组件导出，见该处注释）。 */

const TOOL_CALL_STATUS_LABELS: Record<AIToolCallTrace['status'], string> = {
  succeeded: '已完成',
  running: '进行中',
  pending: '等待确认',
  failed: '未完成',
  blocked: '已暂停',
};

const EMPTY_CONFLICTS_MAP = new Map<string, Readonly<Record<string, string>>>();
const EMPTY_APPROVAL_DRAFTS_MAP = new Map<string, Readonly<Record<string, AgentPendingApprovalDraftState>>>();
const NOOP_APPROVE_AGENT_RUN = (): void => {};
const NOOP_REJECT_AGENT_RUN = (): void => {};
const msgActionTooltipClassNames = { root: paperFloatingPanelClassNames.tooltip };

const resolveAssistantSavableText = (message: AIChatMessage): string => {
  if (typeof message.text === 'string') {
    return message.text;
  }
  return message.blocks
    .filter((block): block is Extract<AIChatBlock, { kind: 'text' }> => block.kind === 'text')
    .map((block) => block.text)
    .join('\n\n');
};

const formatTime = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
};

const getStatusMetaText = (
  status: AIChatMessage['status'],
  runtimeMode: AIModelRuntimeMode,
): string => {
  // 生成中的过程状态统一由消息内「工作过程」时间线承载，页脚不再重复显示。
  if (status === 'streaming') {
    return '';
  }
  if (status === 'failed') {
    return '发送失败';
  }
  return `${getModelModeLabel(runtimeMode)} · 已完成`;
};

/* ---------- 工作过程（时间线整体开合 + 每个步骤独立展开收起，过程内容唯一展示位） ---------- */

/** 思考内容收拢高度：超过该高度时渐进披露（收拢 + 底部渐隐 + 展开按钮）。 */
const THINKING_CLAMP_HEIGHT = 200;

/** 思考文本未展开态的渲染上限（流式#6）：只渲染最近 2000 字符压平文本节点成本，展开后全量。 */
const THINKING_TAIL_CHARS = 2000;

interface ProcessStep {
  key: string;
  stepKind: 'thinking' | 'tool' | 'analysis' | 'citations' | 'legacy-tools';
  label: string;
  /** 折叠态的一行弱化预览（分析步骤为摘要文本，其余为数量）。 */
  detail?: string;
  /** 独立工具时间线节点的状态标识与中文徽章。 */
  status?: AIToolCallTrace['status'];
  statusLabel?: string;
  /** 独立工具时间线节点的 testid。 */
  testId?: string;
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
  content?: ReactNode;
}

const resolveToolStepIcon = (
  toolName: string,
): ComponentType<{ size?: number; strokeWidth?: number }> => {
  const key = toolName.trim();
  if (key === 'web.search') {
    return GlobeIcon;
  }
  if (
    key.startsWith('records.')
    || key.startsWith('notes.search')
    || key.startsWith('notes.list')
    || key.startsWith('notes.read')
    || key === 'journal.read_range'
    || key === 'chat.search_history'
    || key === 'memory.search'
  ) {
    return SearchIcon;
  }
  if (key === 'context.get_daily_snapshot' || key === 'planning.get_energy_budget') {
    return CalendarIcon;
  }
  return WrenchIcon;
};

/** 折叠态一行预览：思考文本取首个非空行，超过 80 字符 JS 层截断（避免极端长行靠 CSS 撑布局）。 */
const THINKING_PREVIEW_MAX_CHARS = 80;

const firstNonEmptyLine = (text: string): string => {
  const line = text.split('\n').map((item) => item.trim()).find(Boolean) ?? '';
  return line.length > THINKING_PREVIEW_MAX_CHARS
    ? truncateUtf16Safe(line, THINKING_PREVIEW_MAX_CHARS, '…')
    : line;
};

const sliceTailUtf16Safe = (text: string, maxChars: number): string => {
  if (text.length <= maxChars) {
    return text;
  }
  let start = text.length - maxChars;
  const firstCode = text.charCodeAt(start);
  if (firstCode >= 0xdc00 && firstCode <= 0xdfff) {
    start += 1;
  }
  return text.slice(start);
};

/** 单例共享 ResizeObserver（STR-27）：避免每个思考步骤各自新建观察器实例。 */
const thinkingResizeListeners = new WeakMap<Element, () => void>();
let sharedThinkingResizeObserver: ResizeObserver | null = null;

const observeThinkingResize = (element: Element, listener: () => void): (() => void) => {
  if (typeof ResizeObserver === 'undefined') {
    return () => {};
  }
  if (!sharedThinkingResizeObserver) {
    sharedThinkingResizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        thinkingResizeListeners.get(entry.target)?.();
      }
    });
  }
  thinkingResizeListeners.set(element, listener);
  sharedThinkingResizeObserver.observe(element);
  return () => {
    thinkingResizeListeners.delete(element);
    sharedThinkingResizeObserver?.unobserve(element);
  };
};

/** 思考全文渐进披露：超长时默认收拢（底部渐隐），展开后限高内部滚动。 */
const ThinkingContent = ({
  text,
  ariaLabel = '思考过程内容',
}: {
  text: string;
  ariaLabel?: string;
}) => {
  const bodyRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // 编排器/流式通道统一软上限为 20000 字符（THINKING_STREAM_CAP = 20000，STR-07）；
  // 此处把主文本与截断尾注拆开：主文本走既有 tail/全文与渐进披露逻辑，尾注独立弱化渲染。
  const truncated = text.endsWith(THINKING_TRUNCATION_SUFFIX);
  const mainText = truncated
    ? text.slice(0, text.length - THINKING_TRUNCATION_SUFFIX.length)
    : text;

  // 流式#6：未展开态只渲染思考文本最近 2000 字符（头部以省略号占位），
  // 每次思考 delta flush 只替换小体积文本节点；展开后渲染全量原文。
  const displayText = expanded || mainText.length <= THINKING_TAIL_CHARS
    ? mainText
    : `……${sliceTailUtf16Safe(mainText, THINKING_TAIL_CHARS)}`;

  // 高度测量抽为共用函数：初次渲染、文本变化、宽度变化、字体就绪四条路径共用。
  const measureOverflow = useCallback(() => {
    const el = bodyRef.current;
    if (!el) {
      return;
    }
    setOverflowing(el.scrollHeight > THINKING_CLAMP_HEIGHT + 8);
  }, []);

  useLayoutEffect(() => {
    measureOverflow();
  }, [displayText, measureOverflow]);

  // 容器宽度变化（如侧栏开合、窗口缩放）复用单个 ResizeObserver（STR-27）。
  useEffect(() => {
    const el = bodyRef.current;
    if (!el) {
      return;
    }
    return observeThinkingResize(el, measureOverflow);
  }, [measureOverflow]);

  // 字体加载完成后行高/字宽可能变化，触发一次重测；无 fonts 能力的环境跳过。
  useEffect(() => {
    if (typeof document === 'undefined' || !document.fonts?.ready) {
      return;
    }
    let cancelled = false;
    document.fonts.ready.then(() => {
      if (!cancelled) {
        measureOverflow();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [measureOverflow]);

  const isTailTruncated = mainText.length > THINKING_TAIL_CHARS;
  const canToggleExpand = overflowing || (!expanded && isTailTruncated) || (expanded && isTailTruncated);

  return (
    <>
      <div
        className={`aiwb-trace__thinkingbox${
          (overflowing || isTailTruncated) && !expanded ? ' aiwb-trace__thinkingbox--clamped' : ''
        }`}
      >
        <div
          ref={bodyRef}
          className={`aiwb-trace__thinking${expanded ? ' aiwb-trace__thinking--expanded' : ''}`}
          role="region"
          aria-label={ariaLabel}
        >
          {displayText}
        </div>
        {truncated ? (
          <span className="aiwb-trace__thinking-truncated">{THINKING_TRUNCATION_SUFFIX.trim()}</span>
        ) : null}
      </div>
      {canToggleExpand ? (
        <button
          type="button"
          className="aiwb-trace__more"
          aria-expanded={expanded}
          aria-label={expanded ? '收起思考内容' : '展开全部思考内容'}
          onClick={() => setExpanded((current) => !current)}
        >
          {expanded ? '收起思考内容' : '展开全部思考内容'}
        </button>
      ) : null}
    </>
  );
};

const isCleanUserFacingDetail = (raw: string | undefined, excludeText: string): string | undefined => {
  const trimmed = typeof raw === 'string' ? raw.trim() : '';
  if (
    !trimmed
    || trimmed === excludeText
    || containsTechnicalCopyLeak(trimmed)
    || /[{}`]|ID[:：]|\bprop_[a-z0-9]+/i.test(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
};

const buildProcessSteps = (
  message: AIChatMessage,
  shared: ChatMessageRowSharedProps,
): ProcessStep[] => {
  const steps: ProcessStep[] = [];
  const usedKeys = new Set<string>();
  const ensureUniqueKey = (candidate: string): string => {
    if (!usedKeys.has(candidate)) {
      usedKeys.add(candidate);
      return candidate;
    }
    let suffix = 2;
    while (usedKeys.has(`${candidate}-${suffix}`)) {
      suffix += 1;
    }
    const resolved = `${candidate}-${suffix}`;
    usedKeys.add(resolved);
    return resolved;
  };

  const thinkingTotal = message.blocks.filter((block) => block.kind === 'thinking').length;
  const toolBlockTotal = message.blocks.filter(
    (block) => block.kind === 'tool-call' && block.toolCalls.length > 0,
  ).length;
  let thinkingOrdinal = 0;

  message.blocks.forEach((block, index) => {
    if (block.kind === 'thinking') {
      thinkingOrdinal += 1;
      const label = thinkingTotal > 1 ? `思考过程 ${thinkingOrdinal}` : '思考过程';
      const stepKey = ensureUniqueKey(
        block.step !== undefined ? `trace-thinking-step-${block.step}` : `trace-thinking-${index}`,
      );
      steps.push({
        key: stepKey,
        stepKind: 'thinking',
        label,
        detail: firstNonEmptyLine(block.text),
        icon: SparkleIcon,
        content: (
          <ThinkingContent
            text={block.text}
            ariaLabel={thinkingTotal > 1 ? `${label} 内容` : '思考过程内容'}
          />
        ),
      });
    } else if (block.kind === 'analysis-summary') {
      steps.push({
        key: ensureUniqueKey(`trace-analysis-${index}`),
        stepKind: 'analysis',
        label: '分析摘要',
        detail: block.summary,
        icon: LightbulbIcon,
        content: (
          <section
            className="aiwb-card aiwb-fieldcard--info"
            role="region"
            aria-label={`分析摘要 ${block.title}`}
          >
            <div className="aiwb-card__main">
              <span className="aiwb-card__icon">
                <LightbulbIcon size={16} strokeWidth={2.1} />
              </span>
              <div className="aiwb-card__spacer">
                <span className="aiwb-card__title">{block.title}</span>
              </div>
            </div>
            <p className="aiwb-card__subtitle" style={{ whiteSpace: 'normal', paddingTop: 6 }}>
              {block.summary}
            </p>
          </section>
        ),
      });
    } else if (block.kind === 'citations' && block.citations.length > 0) {
      steps.push({
        key: ensureUniqueKey(`trace-citations-${index}`),
        stepKind: 'citations',
        label: '查看内容',
        detail: `${block.citations.length} 条`,
        icon: FileTextIcon,
        content: (
          <div className="aiwb-cite">
            {block.citations.map((citation) => (
              <button
                key={citation.evidenceId}
                type="button"
                className="aiwb-chip"
                aria-label={`查看依据 ${citation.label}`}
                onClick={() => shared.onInspect({ tab: 'evidence', citationId: citation.evidenceId })}
              >
                {citation.label}
              </button>
            ))}
          </div>
        ),
      });
    } else if (block.kind === 'tool-call' && block.toolCalls.length > 0) {
      // STR-08：同批工具无论成功、失败或被拦截一律全部列出，不再因有 1 个成功就吞掉失败项，
      // 也不再全失败时截断为 1 条「部分操作未能完成」并隐藏原因。
      const visibleCalls = block.toolCalls;

      const useIndividualToolSteps =
        block.step !== undefined
        || block.toolCalls.some((call) => call.step !== undefined)
        || thinkingTotal > 1
        || toolBlockTotal > 1;

      if (useIndividualToolSteps) {
        for (const toolCall of visibleCalls) {
          const mappedStatus: AIToolCallTrace['status'] = toolCall.status;
          const statusLabel = TOOL_CALL_STATUS_LABELS[mappedStatus] ?? '已完成';
          const isErrorStatus = mappedStatus === 'failed' || mappedStatus === 'blocked';
          const stepText = formatToolCompletedStep(
            toolCall.toolName,
            mappedStatus === 'pending' ? 'awaiting_approval' : mappedStatus,
            toolCall.resultSummary,
          );

          const cleanSummary = isCleanUserFacingDetail(toolCall.resultSummary, stepText);
          const sanitizedError = isErrorStatus && toolCall.errorMessage
            ? toUserFriendlyErrorMessage(
                redactSensitiveText(toolCall.errorMessage),
                mappedStatus === 'blocked'
                  ? '该步骤因安全或权限限制已暂停，请检查权限设置。'
                  : '该步骤未能完成，请稍后重试。',
              )
            : undefined;
          const cleanError = isErrorStatus
            ? (sanitizedError || (mappedStatus === 'blocked'
                ? '该步骤因安全或权限限制已暂停，请检查权限设置。'
                : '该步骤未能完成，请稍后重试。'))
            : undefined;
          const hasExternalNote = Boolean(toolCall.externalDataUsed);
          const hasDetail = Boolean(cleanSummary || cleanError || hasExternalNote);

          steps.push({
            key: ensureUniqueKey(`trace-tool-${toolCall.id}`),
            stepKind: 'tool',
            label: stepText,
            detail: isErrorStatus ? cleanError : undefined,
            status: mappedStatus,
            statusLabel,
            testId: `ai-chat-tool-call-${toolCall.id}`,
            icon: resolveToolStepIcon(toolCall.toolName),
            ...(hasDetail
              ? {
                  content: (
                    <div className="aiwb-fieldcard aiwb-trace__tooldetail">
                      {cleanSummary ? (
                        <p className="aiwb-trace__tooldetail-text">{cleanSummary}</p>
                      ) : null}
                      {cleanError ? (
                        <p
                          className="aiwb-trace__tooldetail-text"
                          role="alert"
                          style={{ color: 'var(--awb-danger-strong, var(--lm-paper-danger-strong))' }}
                        >
                          {cleanError}
                        </p>
                      ) : null}
                      {hasExternalNote ? (
                        <span className="aiwb-trace__tooldetail-meta">已参考联网公开资料</span>
                      ) : null}
                    </div>
                  ),
                }
              : {}),
          });
        }
        return;
      }

      const failedInGroup = visibleCalls.filter(
        (call) => call.status === 'failed' || call.status === 'blocked',
      ).length;
      steps.push({
        key: ensureUniqueKey(`trace-tools-${index}`),
        stepKind: 'legacy-tools',
        label: '处理步骤',
        detail: failedInGroup > 0
          ? `${visibleCalls.length} 步（${failedInGroup} 步未完成）`
          : `${visibleCalls.length} 步`,
        icon: WrenchIcon,
        content: (
          <div className="aiwb-card-stack">
            {visibleCalls.map((toolCall) => {
              const mappedStatus: AIToolCallTrace['status'] = toolCall.status;
              const statusLabel = TOOL_CALL_STATUS_LABELS[mappedStatus] ?? '已完成';
              const isErrorStatus = mappedStatus === 'failed' || mappedStatus === 'blocked';
              const stepText = formatToolCompletedStep(
                toolCall.toolName,
                mappedStatus === 'pending' ? 'awaiting_approval' : mappedStatus,
                toolCall.resultSummary,
              );
              const friendlyReason = isErrorStatus
                ? toUserFriendlyErrorMessage(
                    toolCall.errorMessage ? redactSensitiveText(toolCall.errorMessage) : '',
                    mappedStatus === 'blocked'
                      ? '该步骤因安全或权限限制已暂停，请检查权限设置。'
                      : '该步骤未能完成，请稍后重试。',
                  )
                : null;

              return (
                <div
                  key={toolCall.id}
                  className="aiwb-fieldcard"
                  data-testid={`ai-chat-tool-call-${toolCall.id}`}
                  data-status={mappedStatus}
                  style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0 }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <span style={{ fontWeight: 600, color: 'var(--awb-text-title)' }}>
                      {stepText}
                    </span>
                    <span className={isErrorStatus ? 'aiwb-btn aiwb-btn--state' : 'aiwb-btn aiwb-btn--tag'}>
                      {statusLabel}
                    </span>
                  </div>
                  {friendlyReason ? (
                    <p
                      role="alert"
                      className="aiwb-trace__tooldetail-text"
                      style={{
                        margin: 0,
                        color: 'var(--awb-danger-strong, var(--lm-paper-danger-strong))',
                      }}
                    >
                      {friendlyReason}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        ),
      });
    }
  });

  return steps;
};

const getMonotonicNowMs = (): number => (
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
);

/**
 * 工作过程时间线：外层开关控制步骤列表显隐，单个步骤（多步思考/工作概要/摘要/查看内容）各自开合。
 * 最新一条流式 AI 回复自动展开最新思考步骤，旧回复自动收回；用户手动操作过后只尊重手动状态。
 * memo 化（流式#7）：steps 由 ChatMessageItem 以 useMemo 稳定引用，行内状态变化不牵动时间线重渲染。
 */
const MAX_SEED_DURATION_WINDOW_MS = 30 * 60 * 1000;

const ActivityTrace = memo(({
  steps,
  autoExpand = false,
  isStreaming = false,
  streamStatus,
  durationMs,
  startedAtIso,
}: {
  steps: ProcessStep[];
  /** 该消息是否为流内最新一条 AI 回复（渲染层初始态语义，不落库）。 */
  autoExpand?: boolean;
  isStreaming?: boolean;
  streamStatus?: string;
  durationMs?: number;
  startedAtIso?: string;
}) => {
  const [open, setOpen] = useState(autoExpand);
  const [openSteps, setOpenSteps] = useState<ReadonlySet<string>>(() => new Set());
  const [traceTouched, setTraceTouched] = useState(false);
  const [stepsTouched, setStepsTouched] = useState(false);
  const streamAnchorMsRef = useRef<number | null>(null);
  const baseDurationMsRef = useRef(0);
  const [elapsedSec, setElapsedSec] = useState(0);

  const hasExplicitDuration = typeof durationMs === 'number' && Number.isFinite(durationMs);
  // STR-02：全程统一使用 Math.floor 并保留毫秒级累计，避免审批前 <1s 丢零与收尾时跳秒。
  const normalizedBaseDurationMs = hasExplicitDuration && durationMs > 0 ? durationMs : 0;
  const baseDurationSec = Math.floor(normalizedBaseDurationMs / 1000);

  useEffect(() => {
    if (!isStreaming) {
      if (streamAnchorMsRef.current !== null) {
        const totalMs =
          baseDurationMsRef.current
          + Math.max(0, getMonotonicNowMs() - streamAnchorMsRef.current);
        setElapsedSec(Math.floor(totalMs / 1000));
        streamAnchorMsRef.current = null;
      }
      return;
    }

    // 仅首阶段无累计耗时且发送时刻在合理窗口内时从发送时刻起算；审批续跑（normalizedBaseDurationMs > 0）接着累计，绝不把审批等待算入耗时。
    if (streamAnchorMsRef.current === null) {
      baseDurationMsRef.current = normalizedBaseDurationMs;
      const nowMonotonic = getMonotonicNowMs();
      let initialOffsetMs = 0;
      if (normalizedBaseDurationMs === 0 && startedAtIso) {
        const startedWallMs = Date.parse(startedAtIso);
        const wallElapsed = Date.now() - startedWallMs;
        if (Number.isFinite(wallElapsed) && wallElapsed >= 0 && wallElapsed <= MAX_SEED_DURATION_WINDOW_MS) {
          initialOffsetMs = wallElapsed;
        }
      }
      streamAnchorMsRef.current = nowMonotonic - initialOffsetMs;
      setElapsedSec(Math.floor((normalizedBaseDurationMs + initialOffsetMs) / 1000));
    }

    const updateElapsed = () => {
      const anchor = streamAnchorMsRef.current;
      if (anchor === null) {
        return;
      }
      const totalMs =
        baseDurationMsRef.current
        + Math.max(0, getMonotonicNowMs() - anchor);
      setElapsedSec(Math.floor(totalMs / 1000));
    };
    const timerId = window.setInterval(updateElapsed, 1000);
    return () => {
      window.clearInterval(timerId);
    };
  }, [isStreaming, normalizedBaseDurationMs, startedAtIso]);

  const settledSec = hasExplicitDuration
    ? baseDurationSec
    : (elapsedSec >= 1 ? elapsedSec : 0);
  const displaySec = isStreaming ? elapsedSec : settledSec;

  const streamingLabel = useMemo(() => {
    if (!isStreaming) {
      return '';
    }
    for (let index = steps.length - 1; index >= 0; index -= 1) {
      if (steps[index].status === 'running') {
        return steps[index].label;
      }
    }
    const trimmedStatus = streamStatus?.trim();
    if (trimmedStatus) {
      return trimmedStatus;
    }
    const lastStep = steps[steps.length - 1];
    if (lastStep?.stepKind === 'thinking') {
      return '正在思考…';
    }
    return '正在处理…';
  }, [isStreaming, steps, streamStatus]);

  const latestThinkingKey = useMemo(() => {
    for (let index = steps.length - 1; index >= 0; index -= 1) {
      if (steps[index].stepKind === 'thinking') {
        return steps[index].key;
      }
    }
    return undefined;
  }, [steps]);
  const sectionRef = useRef<HTMLElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // aria-controls 的实例级 id 前缀：同一文档会有多条消息各渲染一份时间线，
  // 步骤 key（trace-thinking-0 等）跨消息重复，直接拼进 id 会撞车，必须带实例前缀。
  const instanceId = useId();
  const traceRevealId = `${instanceId}-trace-reveal`;
  const stepRevealIdOf = (key: string) => `${instanceId}-trace-step-${key}`;

  // 非手动干预下：外层在流式展开、结束后按原契约收起；
  // 多步思考切换时追加展开最新思考而不强行收起前一步（STR-05），避免页面高度猛跳。
  useEffect(() => {
    if (!traceTouched) {
      setOpen(autoExpand);
    }
  }, [autoExpand, traceTouched]);

  useEffect(() => {
    if (stepsTouched) {
      return;
    }
    if (!autoExpand) {
      setOpenSteps(new Set());
      return;
    }
    if (!latestThinkingKey) {
      return;
    }
    setOpenSteps((current) => {
      if (current.has(latestThinkingKey)) {
        return current;
      }
      const next = new Set(current);
      next.add(latestThinkingKey);
      return next;
    });
  }, [autoExpand, stepsTouched, latestThinkingKey]);

  // 外层收起时，若焦点还停在时间线内部（收起态 visibility:hidden 会把节点移出
  // 可聚焦范围），把焦点归还到外层开关按钮，避免焦点丢失。
  useEffect(() => {
    if (open || typeof document === 'undefined') {
      return;
    }
    const section = sectionRef.current;
    const toggle = toggleRef.current;
    if (!section || !toggle) {
      return;
    }
    const active = document.activeElement;
    if (active instanceof Node && section.contains(active)) {
      toggle.focus();
    }
  }, [open]);

  const toggleTrace = () => {
    setTraceTouched(true);
    setOpen((current) => !current);
  };

  const toggleStep = (key: string) => {
    setStepsTouched(true);
    setOpenSteps((current) => {
      const next = new Set(current);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  return (
    <section ref={sectionRef} className="aiwb-trace" aria-label={`工作过程 ${steps.length} 步`}>
      <button
        ref={toggleRef}
        type="button"
        className="aiwb-trace__toggle"
        data-streaming={isStreaming ? 'true' : undefined}
        aria-expanded={open}
        aria-controls={traceRevealId}
        aria-label={open ? '收起工作过程' : '展开工作过程'}
        onClick={toggleTrace}
      >
        {isStreaming ? (
          <span className="aiwb-trace__live-dot aiwb-trace__live-dot--toggle" aria-hidden="true" />
        ) : (
          <WrenchIcon size={12} strokeWidth={2.1} />
        )}
        <span className="aiwb-trace__summary">
          {isStreaming ? streamingLabel : `工作过程 · ${steps.length} 步`}
        </span>
        {displaySec >= 1 ? (
          <span className="aiwb-trace__duration" data-testid="ai-trace-duration">
            {` · ${displaySec} 秒`}
          </span>
        ) : null}
        <span className="aiwb-trace__chevron" data-open={open || undefined} aria-hidden="true">
          <ChevronDownIcon size={12} strokeWidth={2.4} />
        </span>
      </button>
      <div id={traceRevealId} className="aiwb-trace__reveal" data-open={open || undefined}>
        <ol className="aiwb-trace__steps">
          {steps.map((step) => {
            const StepIcon = step.icon;
            const stepOpen = openSteps.has(step.key);
            const hasContent = Boolean(step.content);
            const stepRow = (
              <>
                <span className="aiwb-trace__icon" aria-hidden="true">
                  <StepIcon size={12} strokeWidth={2.1} />
                </span>
                <span className="aiwb-trace__label">
                  <span className="aiwb-trace__label-text">{step.label}</span>
                  {step.detail && !stepOpen ? (
                    <span className="aiwb-trace__detail">{step.detail}</span>
                  ) : null}
                </span>
                {step.statusLabel ? (
                  <span
                    className={`aiwb-trace__status aiwb-trace__status--${step.status ?? 'succeeded'}`}
                  >
                    {step.status === 'running' ? (
                      <span className="aiwb-trace__live-dot" aria-hidden="true" />
                    ) : null}
                    <span>{step.statusLabel}</span>
                  </span>
                ) : null}
                {hasContent ? (
                  <span className="aiwb-trace__stepchevron" aria-hidden="true">
                    <ChevronDownIcon size={12} strokeWidth={2.4} />
                  </span>
                ) : null}
              </>
            );
            return (
              <li
                key={step.key}
                className={`aiwb-trace__step aiwb-trace__step--${step.stepKind}`}
                data-open={stepOpen || undefined}
                data-step-kind={step.stepKind}
                data-status={step.status}
                data-testid={step.testId}
              >
                {hasContent ? (
                  <button
                    type="button"
                    className="aiwb-trace__steprow"
                    aria-expanded={stepOpen}
                    aria-controls={stepRevealIdOf(step.key)}
                    aria-label={`${stepOpen ? '收起' : '展开'}${step.label}`}
                    onClick={() => toggleStep(step.key)}
                  >
                    {stepRow}
                  </button>
                ) : (
                  <div className="aiwb-trace__steprow aiwb-trace__steprow--static">
                    {stepRow}
                  </div>
                )}
                {hasContent ? (
                  <div
                    id={stepRevealIdOf(step.key)}
                    className="aiwb-trace__stepreveal"
                    data-open={stepOpen || undefined}
                  >
                    <div className="aiwb-trace__stepbody">{step.content}</div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
});

/* ---------- 消息操作：复制 / 重试 / 引用 ---------- */

const CopyButton = ({
  text,
  label = '复制回复',
  iconOnly = false,
}: {
  text: string;
  label?: string;
  iconOnly?: boolean;
}) => {
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copied = copyStatus === 'copied';

  useEffect(() => {
    if (copyStatus === 'idle') {
      return;
    }
    const timer = window.setTimeout(() => setCopyStatus('idle'), 1600);
    return () => window.clearTimeout(timer);
  }, [copyStatus]);

  const handleCopy = async () => {
    if (!text) {
      return;
    }
    const ok = await tryCopyTextSafely(text);
    setCopyStatus(ok ? 'copied' : 'failed');
  };

  const statusText = copyStatus === 'copied' ? '已复制' : copyStatus === 'failed' ? '复制失败' : '复制';

  const button = (
    <button
      type="button"
      className={iconOnly ? 'aiwb-msg__action aiwb-msg__action--icon' : 'aiwb-msg__action'}
      aria-label={label}
      data-copied={copied || undefined}
      onClick={() => void handleCopy()}
    >
      {copied
        ? <CheckIcon size={iconOnly ? 14 : 13} strokeWidth={2.2} />
        : <CopyIcon size={iconOnly ? 14 : 13} strokeWidth={2.1} />}
      {iconOnly ? null : <span>{statusText}</span>}
    </button>
  );

  if (!iconOnly) {
    return button;
  }

  return (
    <Tooltip
      title={statusText}
      placement="top"
      mouseEnterDelay={0.18}
      classNames={msgActionTooltipClassNames}
    >
      {button}
    </Tooltip>
  );
};

/**
 * AI 正文 markdown 块：按文本 memo（流式#6 渲染性能治理）。
 * 同一文本的重复渲染直接跳过；配合 chatMarkdown 的 LRU 解析缓存，
 * composer 击键引发的父级重渲染不再触发全列表 markdown 重解析。
 */
const AssistantMarkdownBlock = memo(
  ({
    text,
    streaming = false,
    skipFadeIn = false,
  }: {
    text: string;
    streaming?: boolean;
    skipFadeIn?: boolean;
  }) => {
    const safeText = typeof text === 'string' ? text : '';
    const normalizedText = safeText.replace(/\r\n/g, '\n');
    const streamTrackerRef = useRef<{
      streaming: boolean;
      prevText: string;
      prevVisibleLength: number;
      cuts: number[];
    }>({ streaming: false, prevText: '', prevVisibleLength: 0, cuts: [] });

    /* eslint-disable react-hooks/refs -- 仅在 useMemo 中只读上一次已提交的流式切分快照，新快照延迟到 useLayoutEffect 提交，避免每次 delta 触发第二次同步渲染 */
    const computed = useMemo(() => {
      if (!streaming) {
        return {
          content: renderChatMarkdown(safeText),
          nextTracker: { streaming: false, prevText: '', prevVisibleLength: 0, cuts: [] as number[] },
        };
      }
      const prevTracker = streamTrackerRef.current;
      const isExactSameFrame =
        prevTracker.streaming && normalizedText === prevTracker.prevText;
      const isContinuation = Boolean(
        prevTracker.streaming
        && !skipFadeIn
        && normalizedText.startsWith(prevTracker.prevText)
        && normalizedText.length > prevTracker.prevText.length,
      );
      const renderCuts = isExactSameFrame
        ? prevTracker.cuts
        : isContinuation
          ? prevTracker.cuts
          : undefined;
      // STR-12：replacedFinalReply 触发整段替换时跳过 .aiwb-stream-seg 闪暗淡入。
      const { blocks, visibleLength } = renderChatMarkdownStreaming(normalizedText, renderCuts, {
        skipFadeIn,
      });
      const nextTracker = isExactSameFrame
        ? prevTracker
        : (() => {
            // 行内格式（如 **重点**）闭合时可见字符数可能略微收缩，此时按安全下界裁剪历史切点减少重闪。
            const shrunk = visibleLength < prevTracker.prevVisibleLength;
            const priorCuts = isContinuation && !shrunk
              ? prevTracker.cuts.filter((cut) => cut < visibleLength)
              : [];
            const nextCuts = visibleLength > 0 ? [...priorCuts, visibleLength].slice(-24) : [];
            return {
              streaming: true,
              prevText: normalizedText,
              prevVisibleLength: visibleLength,
              cuts: nextCuts,
            };
          })();
      return {
        content: blocks,
        nextTracker,
      };
    }, [normalizedText, safeText, skipFadeIn, streaming]);

    useLayoutEffect(() => {
      streamTrackerRef.current = computed.nextTracker;
    }, [computed.nextTracker]);

    return (
      <div className="aiwb-msg__rich">
        {computed.content}
      </div>
    );
    /* eslint-enable react-hooks/refs */
  },
);

const renderBlock = (
  block: AIChatBlock,
  message: AIChatMessage,
  shared: ChatMessageRowSharedProps,
) => {
  if (block.kind === 'text') {
    // 仅 AI 正文按 markdown-lite 排版；用户气泡维持纯文本 pre-wrap。
    if (message.role !== 'assistant') {
      return (
        <p key={`${message.id}-text`} className="aiwb-msg__text">{block.text}</p>
      );
    }
    const replacedFinalReply = Boolean(
      (message as { replacedFinalReply?: boolean }).replacedFinalReply,
    );
    return (
      <AssistantMarkdownBlock
        key={`${message.id}-text`}
        text={block.text}
        streaming={message.status === 'streaming'}
        skipFadeIn={replacedFinalReply}
      />
    );
  }

  if (block.kind === 'warning') {
    const isCancelOnlyNotice = block.warnings.every((warning) => {
      const trimmed = warning.trim();
      return trimmed === '已手动停止生成' || trimmed === '回复生成已取消';
    });
    const showGuardActions =
      !isCancelOnlyNotice
      && Boolean(shared.onOpenPermissionMenu || shared.onPrefillReadOnlyPrompt);

    return (
      <div
        key={`${message.id}-warning`}
        className={`aiwb-warning${showGuardActions ? ' ai-guard-box' : ''}`}
        data-testid={showGuardActions ? 'ai-guard-box' : undefined}
        role="alert"
      >
        <div className="aiwb-warning__messages">
          {block.warnings.map((warning, idx) => (
            <span key={`${warning}-${idx}`} className="aiwb-warning__item">{warning}</span>
          ))}
        </div>
        {showGuardActions ? (
          <div className="ai-guard-box__actions">
            {shared.onOpenPermissionMenu ? (
              <button
                type="button"
                className="ai-guard-box__btn"
                data-testid="ai-guard-action-permissions"
                onClick={() => shared.onOpenPermissionMenu?.()}
              >
                调整权限与隐私
              </button>
            ) : null}
            {shared.onPrefillReadOnlyPrompt ? (
              <button
                type="button"
                className="ai-guard-box__btn ai-guard-box__btn--secondary"
                data-testid="ai-guard-action-readonly"
                onClick={() =>
                  shared.onPrefillReadOnlyPrompt?.('请不要执行任何写入操作，只帮我梳理思路并给出建议。')
                }
              >
                改为仅梳理建议
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  if (block.kind === 'execution-status') {
    const blockExecutions = shared.executions.filter((execution) =>
      block.executionIds.includes(execution.id));
    if (blockExecutions.length === 0) {
      return null;
    }
    return (
      <CompletedActionsCard
        key={`${message.id}-executions`}
        messageId={message.id}
        executions={blockExecutions}
        busyExecutionIds={shared.busyExecutionIds}
        busy={shared.busy}
        undoDisabledReason={shared.undoDisabledReason}
        onUndoExecution={shared.onUndoExecution}
        onUndoMultipleExecutions={shared.onUndoMultipleExecutions}
        onNavigateToTarget={shared.onNavigateToExecutionTarget}
        canNavigateToTarget={shared.canNavigateToExecutionTarget}
      />
    );
  }

  if (block.kind === 'clarification') {
    // 静态化判定不依赖 isLatest：状态表命中任一问题即整个 block 静态化，
    // 避免回答后流内卡复活为可交互造成重复回答；未命中的问题按 pending 缺省提示。
    if (
      shared.clarificationStatusByQuestionId
      && block.questions.some((question) => shared.clarificationStatusByQuestionId?.[question.id])
    ) {
      return (
        <ClarificationStaticCard
          key={`${message.id}-clarification`}
          questions={block.questions}
          statusByQuestionId={shared.clarificationStatusByQuestionId}
        />
      );
    }
    return (
      <ClarificationCard
        key={`${message.id}-clarification`}
        questions={block.questions}
        busy={shared.busy}
        onAnswer={shared.onAnswerClarification}
      />
    );
  }

  if (block.kind === 'reflection-letter') {
    const letter = (shared.reflectionLetters ?? []).find((item) => item.id === block.letterId);
    if (!letter) {
      return null;
    }

    return (
      <ReflectionLetterSummaryCard
        key={`${message.id}-letter`}
        letter={letter}
        onInspect={(letterId) => shared.onInspect({
          tab: 'evidence',
          citationId: letterId,
        })}
      />
    );
  }

  if (block.kind === 'export-artifact') {
    const artifactId = block.artifact.artifactId;
    const onUndoExport = shared.onUndoExportArtifact;
    return (
      <ExportArtifactCard
        key={`${message.id}-export-artifact-${artifactId}`}
        artifact={block.artifact}
        onUndo={onUndoExport ? () => onUndoExport(artifactId) : undefined}
        undoDisabled={Boolean(shared.busy || shared.undoDisabledReason)}
        undoDisabledReason={
          shared.undoDisabledReason ?? (shared.busy ? '回复生成中，完成后再撤销' : undefined)
        }
      />
    );
  }

  return null;
};

/** 查找失败回复之前最近一条用户消息文本、快捷模式与引用资料（重试原样重发；不跨越已清空上下文边界）。 */
const findPrecedingUserTurn = (
  messages: AIChatMessage[],
  endIndex: number,
): {
  text: string;
  quickMode?: AIChatMessageQuickMode;
  attachedRefs?: readonly AIAttachedLocalRef[];
} => {
  const targetExcluded = Boolean(messages[endIndex]?.contextExcluded);
  for (let index = endIndex - 1; index >= 0; index -= 1) {
    if (Boolean(messages[index]?.contextExcluded) !== targetExcluded) {
      break;
    }
    if (messages[index].role === 'user') {
      const refs = messages[index].attachedRefs;
      return {
        text: messages[index].text ?? '',
        ...(messages[index].quickMode ? { quickMode: messages[index].quickMode } : {}),
        ...(refs && refs.length > 0 ? { attachedRefs: refs } : {}),
      };
    }
  }
  return { text: '' };
};

/**
 * 单条消息行（memo 化，流式#1）：props 引用不变时跳过重渲染。
 * 真流式增量只更新 streaming 占位消息这一行；其余消息行在 composer 击键、
 * 无关状态变化引发的父级重渲染中直接命中 memo 缓存。
 * 行间共享 props 由列表层 useMemo 派生（shared），消息数组随 flush 变化时
 * 历史行 props 保持逐字段不变。
 */
export const ChatMessageItem = memo(function ChatMessageItem (item: {
  message: AIChatMessage;
  /** 是否为流内最新一条 AI 回复（工作过程自动展开语义）。 */
  isLatest: boolean;
  /** 失败重试文本（父级预解析，保持本组件免于依赖整个消息数组）。 */
  retryText: string;
  /** 失败重试时一并带回的快捷模式标记。 */
  retryQuickMode?: AIChatMessageQuickMode;
  /** 失败重试或重新生成时一并带回的引用资料列表。 */
  retryAttachedRefs?: readonly AIAttachedLocalRef[];
  /** 归属到本条助手回复的执行成果（列表层按 messageId 分组以维持无关行 memo 命中）。 */
  messageExecutions?: readonly AIActionExecution[];
  /** 关联到本条消息的待审批 Agent 运行（列表层按 assistantMessageId 派生以保持非匹配行引用稳定）。 */
  pendingRuns?: readonly AgentPendingRunSummary[];
  /** 本条消息关联待审批运行的共享草稿（勾选与编辑），按消息隔离以保持无关行 memo 命中。 */
  pendingApprovalDraftByRunId?: Readonly<Record<string, AgentPendingApprovalDraftState>>;
  /** 本条消息关联待审批运行的冲突告警文案（列表层派生以隔离跨消息干扰）。 */
  conflictByRunId?: Readonly<Record<string, string>>;
  shared: ChatMessageRowSharedProps;
}) {
  const {
    message,
    isLatest,
    retryText,
    retryQuickMode,
    retryAttachedRefs,
    messageExecutions,
    pendingRuns,
    pendingApprovalDraftByRunId,
    conflictByRunId,
    shared,
  } = item;
  // 渲染计数观察（流式#1 验收线）：effect 仅在本行真实提交渲染时执行，
  // memo 命中跳过渲染时不触发；副作用收敛在 effect 期满足纯渲染约束。
  useEffect(() => {
    aiAssistantRenderCounters.chatMessageItem += 1;
  });
  // 流式#7：工作过程步骤列表按消息与共享 props 记忆化，行内重渲染不再逐步重建 ReactNode。
  const processSteps = useMemo(
    () => buildProcessSteps(message, shared),
    [message, shared],
  );
  const friendlyErrorText = useMemo(
    () => (
      message.errorMessage
        ? toUserFriendlyErrorMessage(message.errorMessage, '回复生成未能完成，请重试。').trim()
        : ''
    ),
    [message.errorMessage],
  );
  const visibleBlocks = useMemo(() => {
    if (!friendlyErrorText || message.role !== 'assistant') {
      return message.blocks;
    }
    const nextBlocks: AIChatBlock[] = [];
    for (const block of message.blocks) {
      if (block.kind === 'text') {
        const trimmed = block.text.trim();
        const normalizedText = toUserFriendlyErrorMessage(trimmed, '').trim();
        if (trimmed === friendlyErrorText || (normalizedText && normalizedText === friendlyErrorText)) {
          continue;
        }
        nextBlocks.push(block);
      } else if (block.kind === 'warning') {
        const remainingWarnings = block.warnings.filter((warning) => {
          const trimmed = warning.trim();
          const normalizedWarning = toUserFriendlyErrorMessage(trimmed, '').trim();
          return trimmed !== friendlyErrorText && normalizedWarning !== friendlyErrorText;
        });
        if (remainingWarnings.length > 0) {
          nextBlocks.push({ ...block, warnings: remainingWarnings });
        }
      } else {
        nextBlocks.push(block);
      }
    }
    return nextBlocks;
  }, [friendlyErrorText, message.blocks, message.role]);
  const completedCardExecutions = useMemo(() => {
    if (message.role !== 'assistant' || !messageExecutions || messageExecutions.length === 0) {
      return [] as readonly AIActionExecution[];
    }
    const blockExecutionIds = new Set<string>();
    for (const block of message.blocks) {
      if (block.kind === 'execution-status') {
        for (const id of block.executionIds) {
          blockExecutionIds.add(id);
        }
      }
    }
    if (blockExecutionIds.size === 0) {
      return messageExecutions;
    }
    return messageExecutions.filter((exec) => !blockExecutionIds.has(exec.id));
  }, [message.blocks, message.role, messageExecutions]);
  const savableText = resolveAssistantSavableText(message);
  const messageMetrics = useMemo(
    () => resolveMessageMetrics(message, shared.reflectionLetters),
    [message, shared.reflectionLetters],
  );
  const canSaveToNote = Boolean(
    shared.onSaveToNote
    && message.role === 'assistant'
    && message.status === 'complete'
    && savableText.trim().length > 0,
  );
  return (message.role === 'user' ? (
    <article
      className={`aiwb-msg--user${message.contextExcluded ? ' aiwb-msg--context-excluded' : ''}`}
      aria-label="我 消息"
      data-message-id={message.id}
      data-context-excluded={message.contextExcluded ? 'true' : undefined}
    >
      <div className="aiwb-msg__row">
        <div className="aiwb-msg__bubble-col">
          {message.quickMode ? (
            <span
              className="aiwb-msg__mode-badge"
              data-testid="ai-msg-mode-badge"
              data-mode-id={message.quickMode.id}
            >
              <span className="aiwb-msg__mode-badge__icon" aria-hidden="true">
                {renderUserQuickModeIcon(message.quickMode.id)}
              </span>
              <span>{message.quickMode.label}</span>
            </span>
          ) : null}
          <div className="aiwb-msg__bubble">
            {message.attachedRefs && message.attachedRefs.length > 0 ? (
              <div
                className="aiwb-msg__refs"
                data-testid="ai-msg-attached-refs"
                aria-label="已引用资料"
              >
                {message.attachedRefs.map((ref) => (
                  <span
                    key={ref.id}
                    className="aiwb-msg__ref-chip"
                    title={stripMarkdownToPlainText(ref.excerpt) || stripMarkdownToPlainText(ref.subtitle) || ref.title}
                  >
                    <span className="aiwb-msg__ref-kind">{LOCAL_REF_KIND_META[ref.kind]?.label ?? '资料'}</span>
                    <span className="aiwb-msg__ref-title">{ref.title}</span>
                  </span>
                ))}
              </div>
            ) : null}
            {message.blocks.map((block, blockIndex) => (
              <div key={`${message.id}-${block.kind}-${blockIndex}`}>
                {renderBlock(block, message, shared)}
              </div>
            ))}
          </div>
        </div>
        <span className="aiwb-avatar aiwb-avatar--user" aria-hidden="true">
          <UserIcon size={16} strokeWidth={2.1} />
        </span>
      </div>
      <span className="aiwb-msg__actions aiwb-msg__actions--user">
        <CopyButton text={message.text ?? ''} label="复制消息" />
        {shared.onEditUserMessage ? (
          <button
            type="button"
            className="aiwb-msg__action"
            aria-label="引用到输入框"
            onClick={() => {
              if (message.attachedRefs && message.attachedRefs.length > 0) {
                shared.onEditUserMessage?.(message.text ?? '', message.quickMode, message.attachedRefs);
              } else if (message.quickMode) {
                shared.onEditUserMessage?.(message.text ?? '', message.quickMode);
              } else {
                shared.onEditUserMessage?.(message.text ?? '');
              }
            }}
          >
            <PenLineIcon size={13} strokeWidth={2.1} />
            <span>引用</span>
          </button>
        ) : null}
      </span>
      {message.errorMessage ? (
        <p className="aiwb-msg__error" role="alert">
          {toUserFriendlyErrorMessage(message.errorMessage, '消息发送未能完成，请重试。')}
        </p>
      ) : (
        <span className="aiwb-msg__time aiwb-msg__time--user">
          {formatTime(message.createdAt)}
        </span>
      )}
    </article>
  ) : (
    <article
      className={`aiwb-msg--assistant${message.status === 'streaming' ? ' aiwb-msg--pending' : ''}${message.contextExcluded ? ' aiwb-msg--context-excluded' : ''}`}
      aria-label="AI 助手 消息"
      data-message-id={message.id}
      data-latest={isLatest ? 'true' : undefined}
      data-context-excluded={message.contextExcluded ? 'true' : undefined}
    >
      <div className="aiwb-msg__content">
        {processSteps.length >= 1 ? (
          <ActivityTrace
            steps={processSteps}
            autoExpand={isLatest && message.status === 'streaming'}
            isStreaming={message.status === 'streaming'}
            streamStatus={message.streamStatus}
            durationMs={message.durationMs}
            startedAtIso={message.createdAt}
          />
        ) : null}
        {messageMetrics ? <ChatMetricsStrip metrics={messageMetrics} /> : null}
        {visibleBlocks.map((block, blockIndex) => {
          const rendered = renderBlock(block, message, shared);
          if (rendered === null) {
            return null;
          }
          return (
            <div key={`${message.id}-${block.kind}-${blockIndex}`} className="aiwb-msg__block">
              {rendered}
            </div>
          );
        })}
        {message.status === 'streaming' && processSteps.length === 0 && (!(message.text ?? '').trim() || Boolean(message.streamStatus)) ? (
          <div className="aiwb-pending" role="status" data-testid="ai-chat-streaming-empty">
            <span className="aiwb-pending__dots" aria-hidden="true">
              <span />
              <span />
              <span />
            </span>
            <span className="aiwb-pending__text">正在生成…</span>
            {message.streamStatus ? (
              <span className="aiwb-pending__status">{message.streamStatus}</span>
            ) : null}
          </div>
        ) : null}
        {completedCardExecutions.length > 0 ? (
          <CompletedActionsCard
            messageId={message.id}
            executions={completedCardExecutions}
            busyExecutionIds={shared.busyExecutionIds}
            busy={shared.busy}
            undoDisabledReason={shared.undoDisabledReason}
            onUndoExecution={shared.onUndoExecution}
            onUndoMultipleExecutions={shared.onUndoMultipleExecutions}
            onNavigateToTarget={shared.onNavigateToExecutionTarget}
            canNavigateToTarget={shared.canNavigateToExecutionTarget}
          />
        ) : null}
        <span className="aiwb-msg__foot">
          <span className="aiwb-msg__time">{formatTime(message.createdAt)}</span>
          {processSteps.length === 0 && message.status === 'complete' ? (() => {
            const firstTokenMs = (message as { firstTokenMs?: number }).firstTokenMs;
            const latencyText = formatReplyLatencySummary({
              durationMs: message.durationMs,
              firstTokenMs,
            });
            return latencyText ? (
              <span className="aiwb-msg__time" data-testid="ai-msg-duration">
                {` · ${latencyText}`}
              </span>
            ) : null;
          })() : null}
          <span
            className={`aiwb-msg__meta${
              message.status === 'streaming'
                ? ' aiwb-msg__status--streaming'
                : message.status === 'failed'
                  ? ' aiwb-msg__status--failed'
                  : ''
            }`}
            data-status={message.status}
          >
            {getStatusMetaText(message.status, shared.runtimeMode)}
          </span>
          <span className="aiwb-msg__actions">
            {savableText.trim().length > 0 ? <CopyButton text={savableText} iconOnly /> : null}
            {canSaveToNote ? (
              <Tooltip
                title={shared.savingNoteMessageIds?.has(message.id) ? '正在存入笔记…' : '存入笔记'}
                placement="top"
                mouseEnterDelay={0.18}
                classNames={msgActionTooltipClassNames}
              >
                <button
                  type="button"
                  className="aiwb-msg__action aiwb-msg__action--icon aiwb-msg__action--save"
                  aria-label="存入笔记"
                  data-testid="ai-msg-save-to-note"
                  disabled={Boolean(shared.busy || shared.savingNoteMessageIds?.has(message.id))}
                  onClick={() => {
                    if (shared.busy || shared.savingNoteMessageIds?.has(message.id)) return;
                    shared.onSaveToNote?.({
                      messageId: message.id,
                      content: savableText,
                    });
                  }}
                >
                  <FileTextIcon size={14} strokeWidth={2.1} />
                </button>
              </Tooltip>
            ) : null}
            {message.status === 'failed' && shared.onRetry && retryText ? (
              <button
                type="button"
                className="aiwb-msg__action"
                aria-label="重试"
                disabled={shared.busy}
                onClick={() => {
                  if (shared.busy) return;
                  if (retryAttachedRefs && retryAttachedRefs.length > 0) {
                    shared.onRetry?.(retryText, retryQuickMode, retryAttachedRefs);
                  } else if (retryQuickMode) {
                    shared.onRetry?.(retryText, retryQuickMode);
                  } else {
                    shared.onRetry?.(retryText);
                  }
                }}
              >
                <RetryIcon size={13} strokeWidth={2.1} />
                <span>重试</span>
              </button>
            ) : null}
            {isLatest && !message.contextExcluded && message.status === 'complete' && shared.onRetry && retryText ? (
              <Tooltip
                title="重新生成"
                placement="top"
                mouseEnterDelay={0.18}
                classNames={msgActionTooltipClassNames}
              >
                <button
                  type="button"
                  className="aiwb-msg__action aiwb-msg__action--icon aiwb-msg__action--regenerate"
                  aria-label="重新生成"
                  data-testid="ai-msg-regenerate"
                  disabled={shared.busy}
                  onClick={() => {
                    if (shared.busy) return;
                    if (retryAttachedRefs && retryAttachedRefs.length > 0) {
                      shared.onRetry?.(retryText, retryQuickMode, retryAttachedRefs);
                    } else if (retryQuickMode) {
                      shared.onRetry?.(retryText, retryQuickMode);
                    } else {
                      shared.onRetry?.(retryText);
                    }
                  }}
                >
                  <RetryIcon size={14} strokeWidth={2.1} />
                </button>
              </Tooltip>
            ) : null}
          </span>
        </span>
        {friendlyErrorText ? (
          <p className="aiwb-msg__error" role="alert">
            {friendlyErrorText}
          </p>
        ) : null}
        {pendingRuns && pendingRuns.length > 0 ? (
          <div className="aiwb-card-stack">
            {pendingRuns.map((run) => (
              <AgentPendingApprovalCard
                key={run.runId}
                pendingRun={run}
                presentation="inline-summary"
                selectedToolCallIds={pendingApprovalDraftByRunId?.[run.runId]?.selectedToolCallIds}
                editedValuesByToolCallId={pendingApprovalDraftByRunId?.[run.runId]?.editedValuesByToolCallId}
                isCrossMidnight={shared.crossMidnightRunIds ? shared.crossMidnightRunIds.has(run.runId) : undefined}
                logicalToday={shared.logicalToday}
                dayStartHour={shared.dayStartHour}
                onSelectedToolCallIdsChange={shared.onPendingApprovalSelectionChange}
                onEditedValuesChange={shared.onPendingApprovalEditsChange}
                onOpenInInspector={(focus) => {
                  if (shared.onOpenApprovalInInspector) {
                    shared.onOpenApprovalInInspector(focus);
                  } else {
                    shared.onInspect({ tab: 'actions' });
                  }
                }}
                busy={Boolean(shared.busy || shared.busyAgentRunIds?.has(run.runId))}
                conflictMessage={conflictByRunId?.[run.runId]}
                onApprove={shared.onApproveAgentRun ?? NOOP_APPROVE_AGENT_RUN}
                onReject={shared.onRejectAgentRun ?? NOOP_REJECT_AGENT_RUN}
                onRefreshOnConflict={shared.onRefreshAgentConflict}
              />
            ))}
          </div>
        ) : null}
      </div>
    </article>
  ));
});

const LONG_CONVERSATION_WINDOW_SIZE = 50;
const LONG_CONVERSATION_LOAD_STEP = 40;
const LONG_CONVERSATION_COLLAPSE_THRESHOLD = 80;

/**
 * 消息流——用户右对齐胶囊气泡，AI 无头像内容列（工作过程/正文/卡片/操作）。
 * memo 化（流式#1）：页面侧回调 useCallback 化后，流式 flush 引发的页面重渲染
 * 在本层直接命中缓存；isLatest 在列表层预计算，行组件不依赖整个消息数组。
 */
export const ChatMessageList = memo(function ChatMessageList (props: ChatMessageListProps) {
  // 行间共享 props 派生：不含 messages（行组件不需要），
  // 流式 flush 只改 messages 时 shared 引用不变 → 非流式历史行全部命中 memo。
  const shared = useMemo<ChatMessageRowSharedProps>(() => ({
    executions: props.executions,
    reflectionLetters: props.reflectionLetters,
    runtimeMode: props.runtimeMode,
    onInspect: props.onInspect,
    onUndoExecution: props.onUndoExecution,
    onUndoMultipleExecutions: props.onUndoMultipleExecutions,
    onNavigateToExecutionTarget: props.onNavigateToExecutionTarget,
    canNavigateToExecutionTarget: props.canNavigateToExecutionTarget,
    onAnswerClarification: props.onAnswerClarification,
    clarificationStatusByQuestionId: props.clarificationStatusByQuestionId,
    onRetry: props.onRetry,
    onEditUserMessage: props.onEditUserMessage,
    onSaveToNote: props.onSaveToNote,
    onOpenPermissionMenu: props.onOpenPermissionMenu,
    onPrefillReadOnlyPrompt: props.onPrefillReadOnlyPrompt,
    onApproveAgentRun: props.onApproveAgentRun,
    onRejectAgentRun: props.onRejectAgentRun,
    onRefreshAgentConflict: props.onRefreshAgentConflict,
    onPendingApprovalSelectionChange: props.onPendingApprovalSelectionChange,
    onPendingApprovalEditsChange: props.onPendingApprovalEditsChange,
    busy: props.busy,
    savingNoteMessageIds: props.savingNoteMessageIds,
    busyAgentRunIds: props.busyAgentRunIds,
    busyExecutionIds: props.busyExecutionIds,
    crossMidnightRunIds: props.crossMidnightRunIds,
    logicalToday: props.logicalToday,
    dayStartHour: props.dayStartHour,
    onOpenApprovalInInspector: props.onOpenApprovalInInspector,
    undoDisabledReason: props.undoDisabledReason,
    onUndoExportArtifact: props.onUndoExportArtifact,
  }), [
    props.executions,
    props.reflectionLetters,
    props.runtimeMode,
    props.onInspect,
    props.onUndoExecution,
    props.onUndoMultipleExecutions,
    props.onNavigateToExecutionTarget,
    props.canNavigateToExecutionTarget,
    props.onAnswerClarification,
    props.clarificationStatusByQuestionId,
    props.onRetry,
    props.onEditUserMessage,
    props.onSaveToNote,
    props.onOpenPermissionMenu,
    props.onPrefillReadOnlyPrompt,
    props.onApproveAgentRun,
    props.onRejectAgentRun,
    props.onRefreshAgentConflict,
    props.onPendingApprovalSelectionChange,
    props.onPendingApprovalEditsChange,
    props.busy,
    props.savingNoteMessageIds,
    props.busyAgentRunIds,
    props.busyExecutionIds,
    props.crossMidnightRunIds,
    props.logicalToday,
    props.dayStartHour,
    props.onOpenApprovalInInspector,
    props.undoDisabledReason,
    props.onUndoExportArtifact,
  ]);

  const executionsByMessageId = useMemo(() => {
    const map = new Map<string, AIActionExecution[]>();
    for (const exec of props.executions) {
      const msgId = exec.messageId?.trim();
      if (!msgId) {
        continue;
      }
      const existing = map.get(msgId);
      if (existing) {
        existing.push(exec);
      } else {
        map.set(msgId, [exec]);
      }
    }
    return map;
  }, [props.executions]);

  const pendingRunsByMessageId = useMemo(() => {
    const map = new Map<string, AgentPendingRunSummary[]>();
    for (const run of props.pendingAgentRuns ?? []) {
      if (run.status !== 'awaiting_approval') {
        continue;
      }
      const existing = map.get(run.assistantMessageId);
      if (existing) {
        existing.push(run);
      } else {
        map.set(run.assistantMessageId, [run]);
      }
    }
    return map;
  }, [props.pendingAgentRuns]);

  const pendingApprovalDraftsByMessageId = useMemo(() => {
    if (!props.pendingApprovalDraftByRunId || pendingRunsByMessageId.size === 0) {
      return EMPTY_APPROVAL_DRAFTS_MAP;
    }
    const map = new Map<string, Readonly<Record<string, AgentPendingApprovalDraftState>>>();
    for (const [messageId, runs] of pendingRunsByMessageId.entries()) {
      const scoped: Record<string, AgentPendingApprovalDraftState> = {};
      let hasAny = false;
      for (const run of runs) {
        const draft = props.pendingApprovalDraftByRunId[run.runId];
        if (draft) {
          scoped[run.runId] = draft;
          hasAny = true;
        }
      }
      if (hasAny) {
        map.set(messageId, scoped);
      }
    }
    return map;
  }, [pendingRunsByMessageId, props.pendingApprovalDraftByRunId]);

  const conflictsByMessageId = useMemo(() => {
    if (!props.agentConflictByRunId || pendingRunsByMessageId.size === 0) {
      return EMPTY_CONFLICTS_MAP;
    }
    const map = new Map<string, Readonly<Record<string, string>>>();
    for (const [messageId, runs] of pendingRunsByMessageId.entries()) {
      const scoped: Record<string, string> = {};
      let hasAny = false;
      for (const run of runs) {
        const conflict = props.agentConflictByRunId[run.runId];
        if (conflict) {
          scoped[run.runId] = conflict;
          hasAny = true;
        }
      }
      if (hasAny) {
        map.set(messageId, scoped);
      }
    }
    return map;
  }, [pendingRunsByMessageId, props.agentConflictByRunId]);

  // 「最新回复」按角色判定（非列表末位）：乐观用户消息入列不再让上一条 AI 回复
  // 闪收；新的 assistant 消息（含流式占位）入列成为最新时，旧回复照常自动收回。
  // 已清空上下文（contextExcluded）的历史回复不再作为最新回复展示「重新生成」。
  const latestAssistantId = useMemo(() => {
    for (let index = props.messages.length - 1; index >= 0; index -= 1) {
      const message = props.messages[index];
      if (message.role === 'assistant' && message.contextExcluded !== true) {
        return message.id;
      }
    }
    return null;
  }, [props.messages]);

  const lastContextExcludedIndex = useMemo(() => {
    for (let index = props.messages.length - 1; index >= 0; index -= 1) {
      if (props.messages[index]?.contextExcluded === true) {
        return index;
      }
    }
    return -1;
  }, [props.messages]);

  const orphanedPendingRuns = useMemo(() => {
    if (pendingRunsByMessageId.size === 0) {
      return [] as AgentPendingRunSummary[];
    }
    const assistantMsgIds = new Set(
      props.messages.filter((m) => m.role === 'assistant').map((m) => m.id),
    );
    const orphans: AgentPendingRunSummary[] = [];
    for (const [messageId, runs] of pendingRunsByMessageId.entries()) {
      if (!assistantMsgIds.has(messageId)) {
        orphans.push(...runs);
      }
    }
    return orphans;
  }, [pendingRunsByMessageId, props.messages]);

  const activeSessionKey = props.messages[0]?.sessionId ?? '';
  const earliestPendingIndex = useMemo(() => {
    if (pendingRunsByMessageId.size === 0) {
      return -1;
    }
    return props.messages.findIndex((m) => pendingRunsByMessageId.has(m.id));
  }, [pendingRunsByMessageId, props.messages]);

  // STR-27：早期挂起审批卡改顶部跳转锚点提示，不再默认强制展开 100+ 条历史消息。
  const defaultStartIndex = useMemo(() => {
    if (props.messages.length <= LONG_CONVERSATION_WINDOW_SIZE) {
      return 0;
    }
    return props.messages.length - LONG_CONVERSATION_WINDOW_SIZE;
  }, [props.messages.length]);

  const [expandedWindow, setExpandedWindow] = useState<{
    sessionKey: string;
    startIndex: number;
  }>(() => ({ sessionKey: activeSessionKey, startIndex: defaultStartIndex }));

  useEffect(() => {
    setExpandedWindow((prev) => {
      if (prev.sessionKey !== activeSessionKey) {
        return { sessionKey: activeSessionKey, startIndex: defaultStartIndex };
      }
      return prev;
    });
  }, [activeSessionKey, defaultStartIndex]);

  const baseVisibleStartIndex = expandedWindow.sessionKey === activeSessionKey
    ? Math.min(expandedWindow.startIndex, Math.max(0, props.messages.length - 1))
    : defaultStartIndex;
  const visibleStartIndex = baseVisibleStartIndex;
  const hasHiddenEarlierPending = earliestPendingIndex >= 0 && earliestPendingIndex < visibleStartIndex;
  const hiddenCount = props.messages.length > 0 ? Math.max(0, visibleStartIndex) : 0;
  const visibleMessages = useMemo(
    () => (hiddenCount > 0 ? props.messages.slice(hiddenCount) : props.messages),
    [hiddenCount, props.messages],
  );
  const canCollapseHistory =
    props.messages.length > LONG_CONVERSATION_COLLAPSE_THRESHOLD
    && visibleMessages.length > LONG_CONVERSATION_COLLAPSE_THRESHOLD;

  return (
    <div className="aiwb-thread">
      {hasHiddenEarlierPending ? (
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            gap: 8,
            flexWrap: 'wrap',
            padding: '4px 0 6px',
          }}
          data-testid="ai-chat-pending-jump-bar"
        >
          <DSButton
            size="sm"
            intent="themed"
            mode="secondary"
            icon="warning"
            data-testid="ai-chat-jump-to-pending"
            onClick={() => {
              const targetMsg = props.messages[earliestPendingIndex];
              setExpandedWindow({
                sessionKey: activeSessionKey,
                startIndex: Math.max(0, earliestPendingIndex),
              });
              if (targetMsg) {
                window.setTimeout(() => {
                  const el = document.querySelector(`[data-message-id="${targetMsg.id}"]`);
                  el?.scrollIntoView?.({ block: 'center' });
                }, 0);
              }
            }}
          >
            {`有更早的待确认操作（第 ${earliestPendingIndex + 1} 条），点击定位`}
          </DSButton>
        </div>
      ) : null}
      {hiddenCount > 0 || canCollapseHistory ? (
        <div
          style={{ display: 'flex', justifyContent: 'center', gap: 8, flexWrap: 'wrap', padding: '4px 0 8px' }}
          data-testid="ai-chat-history-window-bar"
        >
          {hiddenCount > 0 ? (
            <button
              type="button"
              className="aiwb-btn aiwb-btn--secondary"
              data-testid="ai-chat-load-earlier"
              onClick={() => {
                setExpandedWindow({
                  sessionKey: activeSessionKey,
                  startIndex: Math.max(0, visibleStartIndex - LONG_CONVERSATION_LOAD_STEP),
                });
              }}
            >
              {`显示更早的 ${Math.min(hiddenCount, LONG_CONVERSATION_LOAD_STEP)} 条消息（共隐藏 ${hiddenCount} 条）`}
            </button>
          ) : null}
          {canCollapseHistory ? (
            <button
              type="button"
              className="aiwb-btn aiwb-btn--secondary"
              data-testid="ai-chat-collapse-earlier"
              onClick={() => {
                setExpandedWindow({
                  sessionKey: activeSessionKey,
                  startIndex: Math.max(0, props.messages.length - LONG_CONVERSATION_COLLAPSE_THRESHOLD),
                });
              }}
            >
              {`仅看最近 ${LONG_CONVERSATION_COLLAPSE_THRESHOLD} 条`}
            </button>
          ) : null}
        </div>
      ) : null}
      {visibleMessages.map((message, offset) => {
        const index = hiddenCount + offset;
        const isLatestAssistant = message.role === 'assistant' && message.id === latestAssistantId;
        const retryTurn =
          message.role === 'assistant' && (message.status === 'failed' || (isLatestAssistant && message.status === 'complete'))
            ? findPrecedingUserTurn(props.messages, index)
            : { text: '' };
        return (
        <Fragment key={message.id}>
          <SectionErrorBoundary
            resetKey={`${message.id}:${message.status}`}
            title="这条消息暂时无法显示"
            description="消息内容加载时出了点问题，你可以重试显示或继续对话。"
            retryLabel="重试显示"
            testId={`ai-chat-message-error-${message.id}`}
          >
            <ChatMessageItem
              message={message}
              isLatest={isLatestAssistant}
              retryText={retryTurn.text}
              retryQuickMode={retryTurn.quickMode}
              retryAttachedRefs={retryTurn.attachedRefs}
              messageExecutions={
                message.role === 'assistant'
                  ? executionsByMessageId.get(message.id)
                  : undefined
              }
              pendingRuns={
                message.role === 'assistant'
                  ? pendingRunsByMessageId.get(message.id)
                  : undefined
              }
              pendingApprovalDraftByRunId={
                message.role === 'assistant'
                  ? pendingApprovalDraftsByMessageId.get(message.id)
                  : undefined
              }
              conflictByRunId={
                message.role === 'assistant'
                  ? conflictsByMessageId.get(message.id)
                  : undefined
              }
              shared={shared}
            />
          </SectionErrorBoundary>
          {index === lastContextExcludedIndex ? (
            <div
              className="aiwb-context-divider"
              role="separator"
              aria-label="已清空上下文"
              data-testid="ai-chat-context-divider"
            >
              <span className="aiwb-context-divider__label">
                已清空上下文 · 以上对话不再带入后续回复
              </span>
            </div>
          ) : null}
        </Fragment>
        );
      })}
      {orphanedPendingRuns.length > 0 ? (
        <div className="aiwb-card-stack" data-testid="ai-orphaned-pending-runs">
          {orphanedPendingRuns.map((run) => (
            <SectionErrorBoundary
              key={run.runId}
              resetKey={`${run.runId}:${run.status}`}
              title="待确认卡片暂时无法显示"
              description="这条待确认操作显示时出了点问题，你可以重试显示或到工作台查看。"
              retryLabel="重试显示"
              testId={`ai-orphaned-pending-error-${run.runId}`}
            >
              <AgentPendingApprovalCard
                pendingRun={run}
                presentation="inline-summary"
                selectedToolCallIds={props.pendingApprovalDraftByRunId?.[run.runId]?.selectedToolCallIds}
                editedValuesByToolCallId={props.pendingApprovalDraftByRunId?.[run.runId]?.editedValuesByToolCallId}
                isCrossMidnight={shared.crossMidnightRunIds ? shared.crossMidnightRunIds.has(run.runId) : undefined}
                logicalToday={shared.logicalToday}
                dayStartHour={shared.dayStartHour}
                onSelectedToolCallIdsChange={shared.onPendingApprovalSelectionChange}
                onEditedValuesChange={shared.onPendingApprovalEditsChange}
                onOpenInInspector={(focus) => {
                  if (shared.onOpenApprovalInInspector) {
                    shared.onOpenApprovalInInspector(focus);
                  } else {
                    shared.onInspect({ tab: 'actions' });
                  }
                }}
                busy={Boolean(shared.busy || shared.busyAgentRunIds?.has(run.runId))}
                conflictMessage={props.agentConflictByRunId?.[run.runId]}
                onApprove={shared.onApproveAgentRun ?? NOOP_APPROVE_AGENT_RUN}
                onReject={shared.onRejectAgentRun ?? NOOP_REJECT_AGENT_RUN}
                onRefreshOnConflict={shared.onRefreshAgentConflict}
              />
            </SectionErrorBoundary>
          ))}
        </div>
      ) : null}
    </div>
  );
});

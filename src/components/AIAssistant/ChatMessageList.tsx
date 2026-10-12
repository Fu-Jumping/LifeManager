import { useEffect, useState } from 'react';
import type { ComponentType } from 'react';
import {
  AlertIcon,
  BoltIcon,
  CheckIcon,
  ClipboardIcon,
  FileTextIcon,
  LeafIcon,
  LightbulbIcon,
  MessageQuestionIcon,
  MoonIcon,
  RetryIcon,
  CopyIcon,
  PenLineIcon,
  UserIcon,
  WrenchIcon,
  ChevronDownIcon,
} from './aiWorkbenchIcons';
import { ActionProposalCards } from './ActionProposalCards';
import { renderChatMarkdown } from './chatMarkdown';
import {
  CandidateGroupCard,
  ClarificationCard,
  ExecutionCard,
  ReflectionLetterSummaryCard,
} from './chatCards';
import { buildCandidateSummaryRows, getModelModeLabel } from './chatCardUtils';
import { isReflectionProposalId } from '../../services/reflectionActionBridge';
import type { ReflectionLetter } from '../../types';
import type { AIInspectorSelection } from './useAIChatController';
import type { AIClarificationAnswerInput } from './useAIChatController';
import type {
  AIActionExecution,
  AIActionProposal,
  AIChatBlock,
  AIChatMessage,
  AIModelRuntimeMode,
  AIAssistantParsePayload,
} from '../../types/ai';

export interface ChatMessageListProps {
  messages: AIChatMessage[];
  proposals: AIActionProposal[];
  executions: AIActionExecution[];
  /** 复盘信件数据源：reflection-letter 块按 letterId 查找渲染。 */
  reflectionLetters?: ReflectionLetter[];
  /** 消息头模式徽章（只展示，不可切换）。 */
  runtimeMode: AIModelRuntimeMode;
  /** 本轮是否正在生成：为 true 时在消息流末尾渲染进行时指示行。 */
  busy?: boolean;
  /** 进行时阶段文案（按已开启工具定制），缺省为通用三段。 */
  pendingPhases?: string[];
  /** 候选组批量确认/忽略：由页面按现有命令边界编排（批量仅覆盖低风险新建类）。 */
  onConfirmAllCandidates: (payload: AIAssistantParsePayload) => void;
  onIgnoreAllCandidates: (payload: AIAssistantParsePayload) => void;
  onInspect: (selection: AIInspectorSelection) => void;
  onConfirmProposal: (proposalId: string) => void;
  onRejectProposal: (proposalId: string) => void;
  onUndoExecution: (executionId: string) => void;
  onAnswerClarification: (input: AIClarificationAnswerInput) => void;
  /** 失败重试：页面把上一条用户消息文本原样重发。 */
  onRetry?: (text: string) => void;
  /** 引用用户消息：把原文回填输入框，由页面负责聚焦。 */
  onEditUserMessage?: (text: string) => void;
}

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
  if (status === 'streaming') {
    return `${getModelModeLabel(runtimeMode)} · 生成中`;
  }
  if (status === 'failed') {
    return '发送失败';
  }
  return `${getModelModeLabel(runtimeMode)} · 已完成`;
};

/* ---------- 进行时指示（忙碌占位行，纯渲染层，不产生消息实体） ---------- */

const PENDING_PHASES = [
  '正在理解你的请求…',
  '正在检索本地记录…',
  '正在整理结果…',
] as const;

const PendingIndicator = ({ phases }: { phases: string[] }) => {
  const cycle = phases.length > 0 ? phases : [...PENDING_PHASES];
  const [phase, setPhase] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setPhase((current) => (current + 1) % cycle.length);
    }, 1800);
    return () => window.clearInterval(timer);
  }, [cycle.length]);

  return (
    <article
      className="aiwb-msg--assistant aiwb-msg--pending"
      aria-label="AI 助手 处理中"
    >
      <span className="aiwb-avatar aiwb-avatar--assistant" aria-hidden="true">
        <LeafIcon size={18} strokeWidth={2.1} />
      </span>
      <div className="aiwb-msg__content">
        <div className="aiwb-pending" role="status" data-testid="ai-chat-pending">
          <span className="aiwb-pending__dots" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <span className="aiwb-pending__text">{cycle[phase]}</span>
        </div>
      </div>
    </article>
  );
};

/* ---------- 工作过程摘要（从既有 block 派生，不改消息合同） ---------- */

interface TraceStep {
  key: string;
  label: string;
  detail?: string;
  icon: ComponentType<{ size?: number; strokeWidth?: number }>;
  tone?: 'default' | 'warn';
}

const buildTraceSteps = (message: AIChatMessage): TraceStep[] => {
  const steps: TraceStep[] = [];

  message.blocks.forEach((block, index) => {
    if (block.kind === 'analysis-summary') {
      steps.push({
        key: `trace-analysis-${index}`,
        label: '本地分析',
        detail: block.title,
        icon: LightbulbIcon,
      });
    } else if (block.kind === 'citations' && block.citations.length > 0) {
      steps.push({
        key: `trace-citations-${index}`,
        label: '引用依据',
        detail: `${block.citations.length} 条`,
        icon: FileTextIcon,
      });
    } else if (block.kind === 'candidate-set') {
      const rowCount = buildCandidateSummaryRows(block.payload).length;
      if (rowCount > 0) {
        steps.push({
          key: `trace-candidates-${index}`,
          label: '整理候选',
          detail: `${rowCount} 条`,
          icon: ClipboardIcon,
        });
      }
    } else if (block.kind === 'action-proposal' && block.proposalIds.length > 0) {
      steps.push({
        key: `trace-actions-${index}`,
        label: '准备动作',
        detail: `${block.proposalIds.length} 项`,
        icon: BoltIcon,
      });
    } else if (block.kind === 'execution-status' && block.executionIds.length > 0) {
      steps.push({
        key: `trace-executions-${index}`,
        label: '自动执行',
        detail: `${block.executionIds.length} 项`,
        icon: CheckIcon,
      });
    } else if (block.kind === 'clarification') {
      steps.push({
        key: `trace-clarification-${index}`,
        label: '需要澄清',
        icon: MessageQuestionIcon,
      });
    } else if (block.kind === 'tool-call' && block.toolCalls.length > 0) {
      steps.push({
        key: `trace-tools-${index}`,
        label: '调用工具',
        detail: `${block.toolCalls.length} 次`,
        icon: WrenchIcon,
      });
    } else if (block.kind === 'warning' && block.warnings.length > 0) {
      steps.push({
        key: `trace-warning-${index}`,
        label: '安全提示',
        detail: `${block.warnings.length} 条`,
        icon: AlertIcon,
        tone: 'warn',
      });
    } else if (block.kind === 'reflection-letter') {
      steps.push({
        key: `trace-letter-${index}`,
        label: '生成复盘信',
        icon: MoonIcon,
      });
    }
  });

  return steps;
};

const ActivityTrace = ({ steps }: { steps: TraceStep[] }) => {
  const [open, setOpen] = useState(false);

  return (
    <section className="aiwb-trace" aria-label={`工作过程 ${steps.length} 步`}>
      <button
        type="button"
        className="aiwb-trace__toggle"
        aria-expanded={open}
        aria-label={open ? '收起工作过程' : '展开工作过程'}
        onClick={() => setOpen((current) => !current)}
      >
        <WrenchIcon size={12} strokeWidth={2.1} />
        <span className="aiwb-trace__summary">{`工作过程 · ${steps.length} 步`}</span>
        <ChevronDownIcon
          size={11}
          strokeWidth={2.6}
          style={open ? undefined : { transform: 'rotate(180deg)' }}
        />
      </button>
      <div className="aiwb-trace__reveal" data-open={open || undefined}>
        <ol className="aiwb-trace__steps">
          {steps.map((step) => {
            const StepIcon = step.icon;
            return (
              <li key={step.key} className="aiwb-trace__step">
                <span
                  className={`aiwb-trace__icon${
                    step.tone === 'warn' ? ' aiwb-trace__icon--warn' : ''
                  }`}
                  aria-hidden="true"
                >
                  <StepIcon size={12} strokeWidth={2.1} />
                </span>
                <span className="aiwb-trace__label">
                  {step.label}
                  {step.detail ? (
                    <span className="aiwb-trace__detail">{step.detail}</span>
                  ) : null}
                </span>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
};

/* ---------- 消息操作：复制 / 重试 / 引用 ---------- */

const CopyButton = ({
  text,
  label = '复制回复',
}: {
  text: string;
  label?: string;
}) => {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = window.setTimeout(() => setCopied(false), 1600);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const handleCopy = async () => {
    if (!text) {
      return;
    }
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        document.body.removeChild(area);
      }
      setCopied(true);
    } catch {
      // 剪贴板不可用时静默失败，不打断对话。
    }
  };

  return (
    <button
      type="button"
      className="aiwb-msg__action"
      aria-label={label}
      data-copied={copied || undefined}
      onClick={() => void handleCopy()}
    >
      <CopyIcon size={13} strokeWidth={2.1} />
      <span>{copied ? '已复制' : '复制'}</span>
    </button>
  );
};

const renderBlock = (
  block: AIChatBlock,
  message: AIChatMessage,
  props: ChatMessageListProps,
) => {
  if (block.kind === 'text') {
    // 仅 AI 正文按 markdown-lite 排版；用户气泡维持纯文本 pre-wrap。
    if (message.role !== 'assistant') {
      return (
        <p key={`${message.id}-text`} className="aiwb-msg__text">{block.text}</p>
      );
    }
    return (
      <div
        key={`${message.id}-text`}
        className="aiwb-msg__rich"
      >
        {renderChatMarkdown(block.text)}
      </div>
    );
  }

  if (block.kind === 'analysis-summary') {
    return (
      <section
        key={`${message.id}-analysis`}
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
        {block.metrics?.length ? (
          <ul className="aiwb-summary-list" style={{ marginTop: 10 }}>
            {block.metrics.map((metric) => (
              <li key={metric.label} className="aiwb-summary-row">
                <span className="aiwb-summary-row__group">{metric.label}</span>
                <span className="aiwb-summary-row__text">{metric.value}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    );
  }

  if (block.kind === 'citations') {
    return (
      <div key={`${message.id}-citations`} className="aiwb-cite">
        <span>依据：</span>
        {block.citations.map((citation) => (
          <button
            key={citation.evidenceId}
            type="button"
            className="aiwb-chip"
            aria-label={`查看依据 ${citation.label}`}
            onClick={() => props.onInspect({ tab: 'evidence', citationId: citation.evidenceId })}
          >
            {citation.label}
          </button>
        ))}
      </div>
    );
  }

  if (block.kind === 'warning') {
    return (
      <div key={`${message.id}-warning`} className="aiwb-warning" role="alert">
        {block.warnings.map((warning) => (
          <span key={warning} className="aiwb-warning__item">{warning}</span>
        ))}
      </div>
    );
  }

  if (block.kind === 'candidate-set') {
    return (
      <CandidateGroupCard
        key={`${message.id}-candidates`}
        payload={block.payload}
        onConfirmAll={() => props.onConfirmAllCandidates(block.payload)}
        onIgnoreAll={() => props.onIgnoreAllCandidates(block.payload)}
        onInspect={() => props.onInspect({ tab: 'candidates', blockId: message.id })}
      />
    );
  }

  if (block.kind === 'action-proposal') {
    const selected = props.proposals.filter((proposal) =>
      block.proposalIds.includes(proposal.id));
    const reflectionVariant = block.proposalIds.length > 0
      && block.proposalIds.every((proposalId) => isReflectionProposalId(proposalId));

    return (
      <ActionProposalCards
        key={`${message.id}-actions`}
        proposals={selected}
        executions={props.executions}
        variant={reflectionVariant ? 'reflection' : 'default'}
        onConfirm={props.onConfirmProposal}
        onReject={props.onRejectProposal}
        onUndo={props.onUndoExecution}
        onInspect={(proposalId) => props.onInspect({ tab: 'actions', proposalId })}
      />
    );
  }

  if (block.kind === 'execution-status') {
    return (
      <div key={`${message.id}-executions`} className="aiwb-card-stack">
        {props.executions
          .filter((execution) => block.executionIds.includes(execution.id))
          .map((execution) => (
            <ExecutionCard
              key={execution.id}
              execution={execution}
              onUndo={props.onUndoExecution}
            />
          ))}
      </div>
    );
  }

  if (block.kind === 'clarification') {
    return (
      <ClarificationCard
        key={`${message.id}-clarification`}
        questions={block.questions}
        onAnswer={props.onAnswerClarification}
      />
    );
  }

  if (block.kind === 'reflection-letter') {
    const letter = (props.reflectionLetters ?? []).find((item) => item.id === block.letterId);
    if (!letter) {
      return null;
    }

    return (
      <ReflectionLetterSummaryCard
        key={`${message.id}-letter`}
        letter={letter}
        onInspect={(letterId) => props.onInspect({
          tab: 'evidence',
          citationId: letterId,
        })}
      />
    );
  }

  if (block.kind === 'tool-call') {
    return (
      <div key={`${message.id}-tools`} className="aiwb-cite">
        {block.toolCalls.map((toolCall) => (
          <button
            key={toolCall.id}
            type="button"
            className="aiwb-chip"
            aria-label={`查看工具调用 ${toolCall.toolName}`}
            onClick={() => props.onInspect({ tab: 'tools', toolCallId: toolCall.id })}
          >
            {toolCall.toolName}
          </button>
        ))}
      </div>
    );
  }

  return null;
};

/** 查找失败回复之前最近一条用户消息文本（重试原样重发）。 */
const findPrecedingUserText = (
  messages: AIChatMessage[],
  endIndex: number,
): string => {
  for (let index = endIndex - 1; index >= 0; index -= 1) {
    if (messages[index].role === 'user') {
      return messages[index].text ?? '';
    }
  }
  return '';
};

/** 消息流——用户右对齐胶囊气泡，AI 头像 + 内容列（工作过程/正文/卡片/操作）。 */
export const ChatMessageList = (props: ChatMessageListProps) => (
  <div className="aiwb-thread">
    {props.messages.map((message, index) => (
      message.role === 'user' ? (
        <article
          key={message.id}
          className="aiwb-msg--user"
          aria-label="我 消息"
        >
          <div className="aiwb-msg__row">
            <div className="aiwb-msg__bubble">
              {message.blocks.map((block, blockIndex) => (
                <div key={`${message.id}-${block.kind}-${blockIndex}`}>
                  {renderBlock(block, message, props)}
                </div>
              ))}
            </div>
            <span className="aiwb-avatar aiwb-avatar--user" aria-hidden="true">
              <UserIcon size={16} strokeWidth={2.1} />
            </span>
          </div>
          <span className="aiwb-msg__actions aiwb-msg__actions--user">
            <CopyButton text={message.text ?? ''} label="复制消息" />
            {props.onEditUserMessage ? (
              <button
                type="button"
                className="aiwb-msg__action"
                aria-label="引用到输入框"
                onClick={() => props.onEditUserMessage?.(message.text ?? '')}
              >
                <PenLineIcon size={13} strokeWidth={2.1} />
                <span>引用</span>
              </button>
            ) : null}
          </span>
          {message.errorMessage ? (
            <p className="aiwb-msg__error" role="alert">{message.errorMessage}</p>
          ) : (
            <span className="aiwb-msg__time aiwb-msg__time--user">
              {formatTime(message.createdAt)}
            </span>
          )}
        </article>
      ) : (
        <article
          key={message.id}
          className="aiwb-msg--assistant"
          aria-label="AI 助手 消息"
        >
          <span className="aiwb-avatar aiwb-avatar--assistant" aria-hidden="true">
            <LeafIcon size={18} strokeWidth={2.1} />
          </span>
          <div className="aiwb-msg__content">
            {(() => {
              const traceSteps = buildTraceSteps(message);
              return traceSteps.length >= 2
                ? <ActivityTrace steps={traceSteps} />
                : null;
            })()}
            {message.blocks.map((block, blockIndex) => (
              <div key={`${message.id}-${block.kind}-${blockIndex}`}>
                {renderBlock(block, message, props)}
              </div>
            ))}
            <span className="aiwb-msg__foot">
              <span className="aiwb-msg__time">{formatTime(message.createdAt)}</span>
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
                {getStatusMetaText(message.status, props.runtimeMode)}
              </span>
              <span className="aiwb-msg__actions">
                <CopyButton text={message.text ?? ''} />
                {message.status === 'failed' && props.onRetry ? (
                  <button
                    type="button"
                    className="aiwb-msg__action"
                    aria-label="重试"
                    onClick={() => {
                      const retryText = findPrecedingUserText(props.messages, index);
                      if (retryText) {
                        props.onRetry?.(retryText);
                      }
                    }}
                  >
                    <RetryIcon size={13} strokeWidth={2.1} />
                    <span>重试</span>
                  </button>
                ) : null}
              </span>
            </span>
            {message.errorMessage ? (
              <p className="aiwb-msg__error" role="alert">{message.errorMessage}</p>
            ) : null}
          </div>
        </article>
      )
    ))}
    {props.busy ? (
      <PendingIndicator key="ai-chat-pending-row" phases={props.pendingPhases ?? [...PENDING_PHASES]} />
    ) : null}
  </div>
);

import {
  LightbulbIcon,
  LeafIcon,
  UserIcon,
} from './aiWorkbenchIcons';
import { ActionProposalCards } from './ActionProposalCards';
import {
  CandidateGroupCard,
  ClarificationCard,
  ExecutionCard,
  ReflectionLetterSummaryCard,
} from './chatCards';
import { getModelModeLabel } from './chatCardUtils';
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
  /** 候选组批量确认/忽略：由页面按现有命令边界编排（批量仅覆盖低风险新建类）。 */
  onConfirmAllCandidates: (payload: AIAssistantParsePayload) => void;
  onIgnoreAllCandidates: (payload: AIAssistantParsePayload) => void;
  onInspect: (selection: AIInspectorSelection) => void;
  onConfirmProposal: (proposalId: string) => void;
  onRejectProposal: (proposalId: string) => void;
  onUndoExecution: (executionId: string) => void;
  onAnswerClarification: (input: AIClarificationAnswerInput) => void;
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

const renderBlock = (
  block: AIChatBlock,
  message: AIChatMessage,
  props: ChatMessageListProps,
) => {
  if (block.kind === 'text') {
    return (
      <p key={`${message.id}-text`} className="aiwb-msg__text">{block.text}</p>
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
            <LightbulbIcon size={13} strokeWidth={2.1} />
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

/** 规格 AREA-04/05/06：消息流——用户右对齐胶囊气泡，AI 头像 + 内容列（正文/时间/卡片）。 */
export const ChatMessageList = (props: ChatMessageListProps) => (
  <div className="aiwb-thread">
    {props.messages.map((message) => (
      message.role === 'user' ? (
        <article
          key={message.id}
          className="aiwb-msg--user"
          aria-label="我 消息"
        >
          <div className="aiwb-msg__row">
            <div className="aiwb-msg__bubble">
              {message.blocks.map((block, index) => (
                <div key={`${message.id}-${block.kind}-${index}`}>
                  {renderBlock(block, message, props)}
                </div>
              ))}
            </div>
            <span className="aiwb-avatar aiwb-avatar--user" aria-hidden="true">
              <UserIcon size={13} strokeWidth={2.1} />
            </span>
          </div>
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
            <LeafIcon size={15} strokeWidth={2.1} />
          </span>
          <div className="aiwb-msg__content">
            {message.blocks.map((block, index) => (
              <div key={`${message.id}-${block.kind}-${index}`}>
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
            </span>
            {message.errorMessage ? (
              <p className="aiwb-msg__error" role="alert">{message.errorMessage}</p>
            ) : null}
          </div>
        </article>
      )
    ))}
  </div>
);

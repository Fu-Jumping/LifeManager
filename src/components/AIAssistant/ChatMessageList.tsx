import { Button, Tag } from 'antd';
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

const renderBlock = (
  block: AIChatBlock,
  message: AIChatMessage,
  props: ChatMessageListProps,
) => {
  if (block.kind === 'text') {
    return (
      <p key={`${message.id}-text`} className="ai-chat-message__text">{block.text}</p>
    );
  }

  if (block.kind === 'analysis-summary') {
    return (
      <section
        key={`${message.id}-analysis`}
        className="ai-card ai-card--analysis"
        role="region"
        aria-label={`分析摘要 ${block.title}`}
      >
        <div className="ai-card__header">
          <span className="ai-card__title">{block.title}</span>
        </div>
        <p className="ai-card__meta">{block.summary}</p>
        {block.metrics?.length ? (
          <ul className="ai-card__metrics">
            {block.metrics.map((metric) => (
              <li key={metric.label}>
                <span>{metric.label}</span>
                <strong>{metric.value}</strong>
              </li>
            ))}
          </ul>
        ) : null}
      </section>
    );
  }

  if (block.kind === 'citations') {
    return (
      <div key={`${message.id}-citations`} className="ai-chat-citations">
        <span className="ai-chat-citations__label">依据：</span>
        {block.citations.map((citation) => (
          <Button
            key={citation.evidenceId}
            size="small"
            type="text"
            className="ai-chip"
            aria-label={`查看依据 ${citation.label}`}
            onClick={() => props.onInspect({ tab: 'evidence', citationId: citation.evidenceId })}
          >
            {citation.label}
          </Button>
        ))}
      </div>
    );
  }

  if (block.kind === 'warning') {
    return (
      <div key={`${message.id}-warning`} className="ai-chat-warnings" role="alert">
        {block.warnings.map((warning) => (
          <Tag key={warning} color="warning">{warning}</Tag>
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
      <div key={`${message.id}-executions`} className="ai-card-stack">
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
      <div key={`${message.id}-tools`} className="ai-chat-citations">
        {block.toolCalls.map((toolCall) => (
          <Button
            key={toolCall.id}
            size="small"
            type="text"
            className="ai-chip"
            aria-label={`查看工具调用 ${toolCall.toolName}`}
            onClick={() => props.onInspect({ tab: 'tools', toolCallId: toolCall.id })}
          >
            {toolCall.toolName}
          </Button>
        ))}
      </div>
    );
  }

  return null;
};

export const ChatMessageList = (props: ChatMessageListProps) => (
  <div className="ai-chat-message-list">
    {props.messages.map((message) => (
      <article
        key={message.id}
        className={`ai-chat-message ai-chat-message--${message.role}`}
        aria-label={`${message.role === 'user' ? '我' : 'AI 助手'} 消息`}
      >
        {message.role === 'assistant' ? (
          <header className="ai-chat-message__head">
            <span className="ai-chat-avatar ai-chat-avatar--assistant" aria-hidden="true">苗</span>
            <span className="ai-chat-message__author">AI 助手</span>
            <span className="ai-chat-message__time">{formatTime(message.createdAt)}</span>
            <span
              className="ai-chat-message__mode"
              data-status={message.status}
            >
              {message.status === 'streaming'
                ? `${getModelModeLabel(props.runtimeMode)} · 生成中`
                : message.status === 'failed'
                  ? '发送失败'
                  : `${getModelModeLabel(props.runtimeMode)} · 已完成`}
            </span>
          </header>
        ) : null}
        <div className="ai-chat-message__body">
          {message.blocks.map((block, index) => (
            <div key={`${message.id}-${block.kind}-${index}`}>
              {renderBlock(block, message, props)}
            </div>
          ))}
          {message.errorMessage ? (
            <p className="ai-chat-message__error" role="alert">{message.errorMessage}</p>
          ) : null}
        </div>
      </article>
    ))}
  </div>
);

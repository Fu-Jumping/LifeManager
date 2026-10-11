import { Button, Card, Space, Tag, Typography } from 'antd';
import { ActionProposalCards } from './ActionProposalCards';
import { ReflectionLetterBody } from '../reflection-letter/ReflectionLetterBody';
import type { ReflectionLetter } from '../../types';
import type { AIInspectorSelection } from './useAIChatController';
import type {
  AIAssistantParsePayload,
  AIActionExecution,
  AIActionProposal,
  AIChatBlock,
  AIChatMessage,
} from '../../types/ai';

export interface ChatMessageListProps {
  messages: AIChatMessage[];
  proposals: AIActionProposal[];
  executions: AIActionExecution[];
  /** 复盘信件数据源：reflection-letter 块按 letterId 查找渲染。 */
  reflectionLetters?: ReflectionLetter[];
  onInspect: (selection: AIInspectorSelection) => void;
  onConfirmProposal: (proposalId: string) => void;
  onRejectProposal: (proposalId: string) => void;
  onUndoExecution: (executionId: string) => void;
  onAnswerClarification: (input: {
    questionId: string;
    optionId?: string;
    text?: string;
  }) => void;
}

const countCandidates = (payload: AIAssistantParsePayload): number =>
  payload.tasks.length
  + payload.taskUpdates.length
  + (payload.projectProgressCandidates?.length ?? 0)
  + (payload.dailySummaryDraft ? 1 : 0)
  + (payload.weeklyReviewDraft ? 1 : 0)
  + (payload.sleepCandidate ? 1 : 0)
  + payload.focusCandidates.length
  + payload.dietCandidates.length
  + payload.habitRecordCandidates.length
  + payload.habitCandidates.length
  + (payload.waterCandidate ? 1 : 0)
  + (payload.memoryDrafts?.length ?? 0);

const renderBlock = (
  block: AIChatBlock,
  message: AIChatMessage,
  props: ChatMessageListProps,
) => {
  if (block.kind === 'text') {
    return <Typography.Paragraph>{block.text}</Typography.Paragraph>;
  }

  if (block.kind === 'analysis-summary') {
    return (
      <Card
        size="small"
        title={block.title}
        role="region"
        aria-label={`分析摘要 ${block.title}`}
      >
        <Typography.Text>{block.summary}</Typography.Text>
      </Card>
    );
  }

  if (block.kind === 'citations') {
    return (
      <Space wrap>
        {block.citations.map((citation) => (
          <Tag key={citation.evidenceId}>{citation.label}</Tag>
        ))}
      </Space>
    );
  }

  if (block.kind === 'warning') {
    return (
      <Space orientation="vertical">
        {block.warnings.map((warning) => (
          <Tag key={warning} color="warning">{warning}</Tag>
        ))}
      </Space>
    );
  }

  if (block.kind === 'candidate-set') {
    const count = countCandidates(block.payload);
    return (
      <Button onClick={() => props.onInspect({
        tab: 'candidates',
        blockId: message.id,
      })}
      aria-label={`候选摘要 ${count}`}
      >
        {`候选 ${count}`}
      </Button>
    );
  }

  if (block.kind === 'action-proposal') {
    const selected = props.proposals.filter((proposal) =>
      block.proposalIds.includes(proposal.id));
    return (
      <ActionProposalCards
        proposals={selected}
        executions={props.executions}
        onConfirm={props.onConfirmProposal}
        onReject={props.onRejectProposal}
        onUndo={props.onUndoExecution}
        onInspect={(proposalId) => props.onInspect({
          tab: 'actions',
          proposalId,
        })}
      />
    );
  }

  if (block.kind === 'execution-status') {
    return (
      <Space orientation="vertical" role="status" aria-label="执行状态">
        {props.executions
          .filter((execution) => block.executionIds.includes(execution.id))
          .map((execution) => (
            <Tag key={execution.id} color="success">
              {execution.resultSummary}
            </Tag>
          ))}
      </Space>
    );
  }

  if (block.kind === 'clarification') {
    return (
      <Space orientation="vertical">
        {block.questions.map((question) => (
          <Card
            key={question.id}
            size="small"
            title={question.question}
            role="group"
            aria-label={`澄清 ${question.question}`}
          >
            <Space wrap>
              {question.options.map((option) => (
                <Button
                  key={option.id}
                  size="small"
                  onClick={() => props.onAnswerClarification({
                    questionId: question.id,
                    optionId: option.id,
                  })}
                >
                  {option.label}
                </Button>
              ))}
            </Space>
          </Card>
        ))}
      </Space>
    );
  }

  if (block.kind === 'reflection-letter') {
    const letter = (props.reflectionLetters ?? []).find((item) => item.id === block.letterId);
    if (!letter) {
      return null;
    }

    return (
      <article
        className="weekly-reflection-letter ai-chat-reflection-letter"
        data-testid={`ai-chat-reflection-letter-${block.letterId}`}
      >
        <header className="weekly-reflection-letter-header">
          <Typography.Title level={5} style={{ margin: 0 }}>
            本周复盘
          </Typography.Title>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {letter.weekStart} 至 {letter.weekEnd}
            {letter.providerModel ? ` · 由 ${letter.providerModel} 生成` : ''}
          </Typography.Text>
        </header>
        <ReflectionLetterBody letter={letter} testIdPrefix={`ai-chat-reflection-${block.letterId}`} />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          复盘内容只保存在本机（数据分级 S1），不会进入云同步。
        </Typography.Text>
      </article>
    );
  }

  if (block.kind === 'tool-call') {
    return (
      <Space wrap>
        {block.toolCalls.map((toolCall) => (
          <Button
            key={toolCall.id}
            aria-label={`工具调用 ${toolCall.toolName}`}
            onClick={() => props.onInspect({
              tab: 'tools',
              toolCallId: toolCall.id,
            })}
          >
            {toolCall.toolName}
          </Button>
        ))}
      </Space>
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
        aria-label={`${message.role} 消息`}
      >
        {message.blocks.map((block, index) => (
          <div key={`${message.id}-${block.kind}-${index}`}>
            {renderBlock(block, message, props)}
          </div>
        ))}
      </article>
    ))}
  </div>
);

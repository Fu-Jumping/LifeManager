import { Button, Card, Space, Tag, Typography } from 'antd';
import type { AIActionExecution, AIActionProposal } from '../../types/ai';

export interface ActionProposalCardsProps {
  proposals: AIActionProposal[];
  executions: AIActionExecution[];
  selectedProposalId?: string;
  onConfirm: (proposalId: string) => void;
  onReject: (proposalId: string) => void;
  onUndo: (executionId: string) => void;
  onInspect: (proposalId: string) => void;
}

const getModeTag = (proposal: AIActionProposal): string => {
  if (proposal.executionMode === 'blocked' || proposal.riskLevel === 'blocked') {
    return '已阻止';
  }

  if (proposal.riskLevel === 'high') {
    return '高风险';
  }

  return proposal.executionMode === 'auto' ? '自动' : '需确认';
};

const formatChange = (
  change: NonNullable<AIActionProposal['preview']>['fieldChanges'][number],
): string => `${change.before ?? '空'} -> ${change.after ?? '空'}`;

export const ActionProposalCards = ({
  proposals,
  executions,
  selectedProposalId,
  onConfirm,
  onReject,
  onUndo,
  onInspect,
}: ActionProposalCardsProps) => (
  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
    {proposals.map((proposal) => {
      const execution = executions.find((item) => item.proposalId === proposal.id);
      const blocked = proposal.executionMode === 'blocked' || proposal.riskLevel === 'blocked';
      const executed = proposal.status === 'executed' || Boolean(execution);
      const canConfirm = !blocked && !executed && proposal.executionMode === 'confirm';
      const canReject = !blocked && !executed;

      return (
        <Card
          key={proposal.id}
          size="small"
          role="group"
          aria-label={`动作摘要 ${proposal.title}`}
          data-selected={selectedProposalId === proposal.id}
          title={(
            <button
              type="button"
              className="ai-action-card__title"
              onClick={() => onInspect(proposal.id)}
            >
              {proposal.title}
            </button>
          )}
          extra={<Tag>{getModeTag(proposal)}</Tag>}
        >
          <Typography.Paragraph>{proposal.summary}</Typography.Paragraph>
          {proposal.preview?.fieldChanges.map((change) => (
            <div key={`${proposal.id}-${change.field}`}>
              <Typography.Text>{change.label}</Typography.Text>
              <Typography.Text>{formatChange(change)}</Typography.Text>
            </div>
          ))}
          {execution?.undoAvailable ? <Tag>可撤销</Tag> : null}
          <Space>
            {canConfirm ? (
              <Button
                size="small"
                type="primary"
                aria-label="确认"
                onClick={() => onConfirm(proposal.id)}
              >
                确认
              </Button>
            ) : null}
            {canReject ? (
              <Button
                size="small"
                aria-label="拒绝"
                onClick={() => onReject(proposal.id)}
              >
                拒绝
              </Button>
            ) : null}
            {execution?.undoAvailable ? (
              <Button
                size="small"
                aria-label="撤销"
                onClick={() => onUndo(execution.id)}
              >
                撤销
              </Button>
            ) : null}
          </Space>
        </Card>
      );
    })}
  </Space>
);

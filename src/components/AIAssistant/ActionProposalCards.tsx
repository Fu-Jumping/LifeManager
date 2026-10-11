import { Button } from 'antd';
import type { AIActionExecution, AIActionProposal } from '../../types/ai';

export interface ActionProposalCardsProps {
  proposals: AIActionProposal[];
  executions: AIActionExecution[];
  selectedProposalId?: string;
  /** reflection 变体用于周复盘行动提案：确认行动 / 婉拒。 */
  variant?: 'default' | 'reflection';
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
  variant = 'default',
  onConfirm,
  onReject,
  onUndo,
  onInspect,
}: ActionProposalCardsProps) => (
  <div className="ai-card-stack">
    {proposals.map((proposal) => {
      const execution = executions.find((item) => item.proposalId === proposal.id);
      const blocked = proposal.executionMode === 'blocked' || proposal.riskLevel === 'blocked';
      const executed = proposal.status === 'executed' || Boolean(execution);
      const needsConfirm = !blocked && !executed && proposal.riskLevel !== 'low';
      const canConfirm = !blocked && !executed && proposal.executionMode === 'confirm';
      const canReject = !blocked && !executed;

      return (
        <section
          key={proposal.id}
          className={`ai-card ai-card--action${needsConfirm ? ' ai-card--needs-confirm' : ''}`}
          role="group"
          aria-label={`动作摘要 ${proposal.title}`}
          data-selected={selectedProposalId === proposal.id || undefined}
        >
          <div className="ai-card__header">
            <button
              type="button"
              className="ai-card__title ai-card__title--link"
              onClick={() => onInspect(proposal.id)}
            >
              {proposal.title}
            </button>
            <span
              className={`ai-card__state${blocked ? ' ai-card__state--blocked' : needsConfirm ? ' ai-card__state--confirm' : ''}`}
            >
              {getModeTag(proposal)}
            </span>
          </div>
          <p className="ai-card__meta">{proposal.summary}</p>
          {proposal.preview ? (
            <div className="ai-card__diff">
              <span className="ai-card__diff-target">{proposal.preview.targetLabel}</span>
              {proposal.preview.fieldChanges.map((change) => (
                <span key={`${proposal.id}-${change.field}`} className="ai-card__diff-row">
                  <span className="ai-card__diff-label">{change.label}</span>
                  <span>{formatChange(change)}</span>
                </span>
              ))}
              {proposal.preview.impactSummary ? (
                <span className="ai-card__diff-impact">{proposal.preview.impactSummary}</span>
              ) : null}
            </div>
          ) : null}
          <div className="ai-card__actions">
            {canConfirm ? (
              <Button
                size="small"
                type="primary"
                className="ai-btn-primary-pill"
                aria-label={variant === 'reflection' ? '确认行动' : '确认'}
                onClick={() => onConfirm(proposal.id)}
              >
                {variant === 'reflection' ? '确认行动' : '确认'}
              </Button>
            ) : null}
            {canReject ? (
              <Button
                size="small"
                className="ai-btn-secondary-pill"
                aria-label={variant === 'reflection' ? '婉拒' : '拒绝'}
                onClick={() => onReject(proposal.id)}
              >
                {variant === 'reflection' ? '婉拒' : '拒绝'}
              </Button>
            ) : null}
            {execution?.undoAvailable && !execution.undoneAt ? (
              <>
                <span className="ai-card__state ai-card__state--muted">可撤销</span>
                <Button size="small" aria-label="撤销" onClick={() => onUndo(execution.id)}>
                  撤销
                </Button>
              </>
            ) : null}
          </div>
        </section>
      );
    })}
  </div>
);

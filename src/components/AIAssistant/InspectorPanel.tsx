import { Empty, Tabs, Typography } from 'antd';
import { ActionProposalCards } from './ActionProposalCards';
import type { AIInspectorSelection } from './useAIChatController';
import type { AIActionExecution, AIActionProposal, AIChatMessage } from '../../types/ai';

export interface InspectorPanelProps {
  open: boolean;
  selection: AIInspectorSelection | null;
  messages: AIChatMessage[];
  proposals: AIActionProposal[];
  executions: AIActionExecution[];
  onConfirmProposal: (proposalId: string) => void;
  onRejectProposal: (proposalId: string) => void;
  onUndoExecution: (executionId: string) => void;
}

const TAB_LABELS: Record<AIInspectorSelection['tab'], string> = {
  candidates: '候选',
  actions: '动作',
  evidence: '依据',
  tools: '工具',
  history: '历史',
};

export const InspectorPanel = ({
  open,
  selection,
  messages,
  proposals,
  executions,
  onConfirmProposal,
  onRejectProposal,
  onUndoExecution,
}: InspectorPanelProps) => {
  const activeKey = selection?.tab ?? 'history';
  const selectedProposal = selection?.proposalId
    ? proposals.filter((proposal) => proposal.id === selection.proposalId)
    : proposals;

  return (
    <section className="ai-inspector-panel" data-open={open}>
      <Tabs
        activeKey={activeKey}
        items={(Object.keys(TAB_LABELS) as Array<AIInspectorSelection['tab']>).map((key) => ({
          key,
          label: TAB_LABELS[key],
          children: key === 'actions' ? (
            <ActionProposalCards
              proposals={selectedProposal}
              executions={executions}
              onConfirm={onConfirmProposal}
              onReject={onRejectProposal}
              onUndo={onUndoExecution}
              onInspect={() => undefined}
            />
          ) : key === 'history' ? (
            <Typography.Text>{`消息 ${messages.length}`}</Typography.Text>
          ) : (
            <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={TAB_LABELS[key]} />
          ),
        }))}
      />
    </section>
  );
};

import { ActionProposalCards } from './ActionProposalCards';
import { ReflectionLetterBody } from '../reflection-letter/ReflectionLetterBody';
import type { AIInspectorSelection } from './useAIChatController';
import type { ReflectionLetter } from '../../types';
import type {
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
} from '../../types/ai';
import type { ReactNode } from 'react';

export interface InspectorPanelProps {
  open: boolean;
  selection: AIInspectorSelection | null;
  messages: AIChatMessage[];
  proposals: AIActionProposal[];
  executions: AIActionExecution[];
  /** 复盘信数据源：selection.citationId 命中 letterId 时在依据页显示全文。 */
  reflectionLetters?: ReflectionLetter[];
  /** 各页签内容由页面注入（候选编辑器 / 记忆中心+回看 / 工具 / 执行记录）。 */
  candidatesContent?: ReactNode;
  evidenceContent?: ReactNode;
  toolsContent?: ReactNode;
  historyContent?: ReactNode;
  onTabSelect?: (tab: AIInspectorSelection['tab']) => void;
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

const EMPTY_HINTS: Record<AIInspectorSelection['tab'], string> = {
  candidates: '暂无待确认候选',
  actions: '暂无动作提案',
  evidence: '暂无依据内容',
  tools: '暂无工具调用记录',
  history: '暂无历史记录',
};

export const InspectorPanel = ({
  open,
  selection,
  messages,
  proposals,
  executions,
  reflectionLetters,
  candidatesContent,
  evidenceContent,
  toolsContent,
  historyContent,
  onTabSelect,
  onConfirmProposal,
  onRejectProposal,
  onUndoExecution,
}: InspectorPanelProps) => {
  const activeKey = selection?.tab ?? 'history';
  const selectedProposal = selection?.proposalId
    ? proposals.filter((proposal) => proposal.id === selection.proposalId)
    : proposals;

  const selectedLetter = selection?.citationId
    ? (reflectionLetters ?? []).find((letter) => letter.id === selection.citationId)
    : undefined;

  const tabBodies: Record<AIInspectorSelection['tab'], ReactNode> = {
    candidates: candidatesContent ?? (
      <p className="ai-inspector-empty">{EMPTY_HINTS.candidates}</p>
    ),
    actions: selectedProposal.length ? (
      <ActionProposalCards
        proposals={selectedProposal}
        executions={executions}
        onConfirm={onConfirmProposal}
        onReject={onRejectProposal}
        onUndo={onUndoExecution}
        onInspect={() => undefined}
      />
    ) : (
      <p className="ai-inspector-empty">{EMPTY_HINTS.actions}</p>
    ),
    evidence: selectedLetter ? (
      <article
        className="weekly-reflection-letter ai-inspector-letter"
        data-testid={`ai-inspector-reflection-letter-${selectedLetter.id}`}
      >
        <header className="weekly-reflection-letter-header">
          <h4>本周复盘</h4>
          <p>
            {`${selectedLetter.weekStart} 至 ${selectedLetter.weekEnd}`}
            {selectedLetter.providerModel ? ` · 由 ${selectedLetter.providerModel} 生成` : ''}
          </p>
        </header>
        <ReflectionLetterBody
          letter={selectedLetter}
          testIdPrefix={`ai-inspector-reflection-${selectedLetter.id}`}
        />
        <p className="ai-inspector-letter__privacy">
          复盘内容只保存在本机（数据分级 S1），不会进入云同步。
        </p>
      </article>
    ) : (
      evidenceContent ?? <p className="ai-inspector-empty">{EMPTY_HINTS.evidence}</p>
    ),
    tools: toolsContent ?? (
      <p className="ai-inspector-empty">{EMPTY_HINTS.tools}</p>
    ),
    history: historyContent ?? (
      <p className="ai-inspector-empty">{`${EMPTY_HINTS.history}（当前 ${messages.length} 条消息）`}</p>
    ),
  };

  return (
    <section className="ai-inspector-panel" data-open={open}>
      <div className="ai-inspector-panel__tabs" role="tablist" aria-label="详情页签">
        {(Object.keys(TAB_LABELS) as Array<AIInspectorSelection['tab']>).map((key) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={activeKey === key}
            className="ai-inspector-panel__tab"
            onClick={() => onTabSelect?.(key)}
          >
            {TAB_LABELS[key]}
          </button>
        ))}
      </div>
      <div
        className="ai-inspector-panel__body"
        role="tabpanel"
        data-testid={`ai-inspector-tab-${activeKey}`}
      >
        {tabBodies[activeKey]}
      </div>
    </section>
  );
};

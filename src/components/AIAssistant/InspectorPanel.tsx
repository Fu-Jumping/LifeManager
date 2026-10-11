import { ActionProposalCards } from './ActionProposalCards';
import { ReflectionLetterBody } from '../reflection-letter/ReflectionLetterBody';
import {
  BoltIcon,
  ClipboardIcon,
  ClockIcon,
  CloseIcon,
  FileTextIcon,
  WrenchIcon,
} from './aiWorkbenchIcons';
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
  onCloseInspector?: () => void;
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

const TAB_ICONS: Record<AIInspectorSelection['tab'], typeof ClipboardIcon> = {
  candidates: ClipboardIcon,
  actions: BoltIcon,
  evidence: FileTextIcon,
  tools: WrenchIcon,
  history: ClockIcon,
};

const EMPTY_HINTS: Record<AIInspectorSelection['tab'], string> = {
  candidates: '暂无待确认候选',
  actions: '暂无动作提案',
  evidence: '暂无依据内容',
  tools: '暂无工具调用记录',
  history: '暂无历史记录',
};

/** 规格 AREA-16/17/18/19：右栏 = 56px 图标页签轨（常驻）+ 详情面板（可关闭）。 */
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
  onCloseInspector,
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
      <p className="aiwb-empty">{EMPTY_HINTS.candidates}</p>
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
      <p className="aiwb-empty">{EMPTY_HINTS.actions}</p>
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
        <p className="aiwb-empty" style={{ textAlign: 'left' }}>
          复盘内容只保存在本机（数据分级 S1），不会进入云同步。
        </p>
      </article>
    ) : (
      evidenceContent ?? <p className="aiwb-empty">{EMPTY_HINTS.evidence}</p>
    ),
    tools: toolsContent ?? (
      <p className="aiwb-empty">{EMPTY_HINTS.tools}</p>
    ),
    history: historyContent ?? (
      <p className="aiwb-empty">{`${EMPTY_HINTS.history}（当前 ${messages.length} 条消息）`}</p>
    ),
  };

  return (
    <section className="aiwb-panel" data-open={open}>
      <div className="aiwb-rail" role="tablist" aria-label="详情页签">
        {(Object.keys(TAB_LABELS) as Array<AIInspectorSelection['tab']>).map((key) => {
          const Icon = TAB_ICONS[key];
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={activeKey === key}
              className="aiwb-rail__tab"
              data-active={activeKey === key}
              onClick={() => onTabSelect?.(key)}
            >
              <Icon size={13} strokeWidth={2.1} />
              <span>{TAB_LABELS[key]}</span>
            </button>
          );
        })}
      </div>
      <div
        className="aiwb-panel__detail"
        role="tabpanel"
        data-testid={`ai-inspector-tab-${activeKey}`}
        aria-hidden={!open}
      >
        <header className="aiwb-panel__head">
          <span className="aiwb-panel__dot" aria-hidden="true" />
          <h3 className="aiwb-panel__title">{TAB_LABELS[activeKey]}</h3>
          <button
            type="button"
            className="aiwb-panel__close"
            aria-label="收起详情"
            onClick={() => onCloseInspector?.()}
          >
            <CloseIcon size={10} strokeWidth={2.4} />
          </button>
        </header>
        <div className="aiwb-panel__body aiwb-scroll">
          {tabBodies[activeKey]}
        </div>
      </div>
    </section>
  );
};

import { memo, useEffect } from 'react';
import { ActionProposalCards } from './ActionProposalCards';
import { ReflectionLetterBody } from '../reflection-letter/ReflectionLetterBody';
import { buildCandidateSummaryRows } from './chatCardUtils';
import { aiAssistantRenderCounters } from './useAIChatController';
import {
  BoltIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  ClipboardIcon,
  ClockIcon,
  FileTextIcon,
} from './aiWorkbenchIcons';
import type { AIInspectorSelection } from './useAIChatController';
import type { ReflectionLetter } from '../../types';
import type {
  AIActionExecution,
  AIActionProposal,
  AIAssistantCitation,
  AIAssistantParsePayload,
  AIMemoryEvidenceSourceType,
} from '../../types/ai';
import type { ReactNode } from 'react';

/** 证据来源类型的中文标签（与页面侧口径一致，右栏独立渲染所需的最小映射）。 */
const CITATION_SOURCE_TYPE_LABELS: Record<AIMemoryEvidenceSourceType, string> = {
  memory: '已确认记忆',
  task: '任务',
  journal: '日记录',
  weeklyReview: '周回顾',
  sleepRecord: '睡眠记录',
  dietRecord: '饮食记录',
  waterRecord: '饮水记录',
  course: '课程',
  wellness: '健康记录',
  habit: '习惯',
  focus: '专注',
  semester: '学期',
  countdown: '倒计时',
  note: '笔记',
  systemSummary: '系统摘要',
  web: '网页来源',
};

export interface InspectorPanelProps {
  open: boolean;
  selection: AIInspectorSelection | null;
  /**
   * 候选快照索引（侧边栏#2）：页面按消息流 candidate-set 块派生（消息 id → payload），
   * 引用经块对象身份浅比较缓存。selection.blockId 命中时候选页签渲染该消息轮次
   * 的只读候选快照；未命中回退页面注入的 candidatesContent。
   */
  candidateSnapshots?: ReadonlyArray<{ blockId: string; payload: AIAssistantParsePayload }>;
  /** 最新一轮候选的消息 id：用于区分「历史只读快照」与「最新一轮可编辑候选」。 */
  latestCandidateBlockId?: string | null;
  proposals: AIActionProposal[];
  executions: AIActionExecution[];
  /** 复盘信数据源：selection.citationId 命中 letterId 时在依据页显示全文。 */
  reflectionLetters?: ReflectionLetter[];
  /**
   * 通用证据数据源（侧边栏#2）：从消息流聚合的 citations 块。
   * selection.citationId 未命中复盘信时按 evidenceId 在此定位证据详情。
   */
  citations?: AIAssistantCitation[];
  /** 各页签内容由页面注入（候选编辑器 / 记忆中心+回看 / 执行记录）。 */
  candidatesContent?: ReactNode;
  evidenceContent?: ReactNode;
  historyContent?: ReactNode;
  onTabSelect?: (tab: AIInspectorSelection['tab']) => void;
  onToggleInspector?: () => void;
  onCloseInspector?: () => void;
  onConfirmProposal: (proposalId: string) => void;
  onRejectProposal: (proposalId: string) => void;
  onUndoExecution: (executionId: string) => void;
}

const TAB_LABELS: Record<AIInspectorSelection['tab'], string> = {
  candidates: '候选',
  actions: '动作',
  evidence: '依据',
  history: '历史',
};

const TAB_ICONS: Record<AIInspectorSelection['tab'], typeof ClipboardIcon> = {
  candidates: ClipboardIcon,
  actions: BoltIcon,
  evidence: FileTextIcon,
  history: ClockIcon,
};

const EMPTY_HINTS: Record<AIInspectorSelection['tab'], string> = {
  candidates: '暂无待确认候选',
  actions: '暂无动作提案',
  evidence: '暂无依据内容',
  history: '暂无执行记录',
};

/* 渲染计数测试观察走 ./useAIChatController 导出的 aiAssistantRenderCounters.inspectorPanel
 * （流式#2 验收线；组件文件不能承载非组件导出，见该处注释）。 */

/** 历史候选只读快照（侧边栏#2）：按块定位的候选摘要，不提供任何写入动作。 */
const CandidateSnapshotBody = ({
  payload,
  isLatest,
}: {
  payload: AIAssistantParsePayload;
  isLatest: boolean;
}) => {
  const rows = buildCandidateSummaryRows(payload);

  return (
    <div className="aiwb-card-stack">
      {!isLatest ? (
        <p className="ai-inspector-empty" data-testid="ai-inspector-candidate-snapshot-note">
          历史候选，编辑请以最新一轮为准
        </p>
      ) : null}
      {rows.length > 0 ? (
        <ul className="aiwb-summary-list" data-testid="ai-inspector-candidate-snapshot-rows">
          {rows.map((row) => (
            <li key={row.key} className="aiwb-summary-row">
              <span className="aiwb-summary-row__group">{row.groupLabel}</span>
              <span className="aiwb-summary-row__text">{row.summary}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="aiwb-empty">该轮候选已全部处理完毕。</p>
      )}
    </div>
  );
};

/** 规格 AREA-16/17/18/19：右栏 = 头部水平页签轨 + 详情面板（支持折叠与展开）。 */
export const InspectorPanel = memo(function InspectorPanel ({
  open,
  selection,
  candidateSnapshots,
  latestCandidateBlockId,
  proposals,
  executions,
  reflectionLetters,
  citations,
  candidatesContent,
  evidenceContent,
  historyContent,
  onTabSelect,
  onToggleInspector,
  onCloseInspector,
  onConfirmProposal,
  onRejectProposal,
  onUndoExecution,
}: InspectorPanelProps) {
  // 渲染计数观察（流式#2 验收线）：effect 仅在面板真实提交渲染时执行，
  // memo 命中跳过渲染时不触发；副作用收敛在 effect 期满足纯渲染约束。
  useEffect(() => {
    aiAssistantRenderCounters.inspectorPanel += 1;
  });
  const activeKey = selection?.tab ?? 'candidates';
  // 定位字段指向已处理 / 不存在的提案时回退全量列表，避免「有提案却显示空态」。
  const selectedProposal = selection?.proposalId
    ? proposals.filter((proposal) => proposal.id === selection.proposalId)
    : [];
  const visibleProposals = selectedProposal.length > 0 ? selectedProposal : proposals;

  const selectedLetter = selection?.citationId
    ? (reflectionLetters ?? []).find((letter) => letter.id === selection.citationId)
    : undefined;

  // 依据页签 citationId 通用证据分支（侧边栏#2）：信件优先（现状不变），
  // 其次命中消息流 citations 的证据详情，均未命中才回退页面注入内容。
  const selectedCitation = selection?.citationId && !selectedLetter
    ? (citations ?? []).find((citation) => citation.evidenceId === selection.citationId)
    : undefined;

  // 候选页签按消息 id 定位（侧边栏#2）：候选卡「查看」携带该轮消息 id，
  // 命中候选快照时只读渲染该消息轮次的候选；未命中回退页面注入内容。
  const selectedCandidateSnapshot = selection?.blockId
    ? (candidateSnapshots ?? []).find((snapshot) => snapshot.blockId === selection.blockId)
    : undefined;

  const tabBodies: Record<AIInspectorSelection['tab'], ReactNode> = {
    candidates: selectedCandidateSnapshot ? (
      <CandidateSnapshotBody
        payload={selectedCandidateSnapshot.payload}
        isLatest={Boolean(latestCandidateBlockId && selection?.blockId === latestCandidateBlockId)}
      />
    ) : (
      candidatesContent ?? <p className="aiwb-empty">{EMPTY_HINTS.candidates}</p>
    ),
    actions: visibleProposals.length ? (
      <ActionProposalCards
        proposals={visibleProposals}
        executions={executions}
        selectedProposalId={selection?.proposalId}
        onConfirm={onConfirmProposal}
        onReject={onRejectProposal}
        onUndo={onUndoExecution}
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
    ) : selectedCitation ? (
      <article
        className="aiwb-card aiwb-fieldcard--info"
        data-testid={`ai-inspector-citation-${selectedCitation.evidenceId}`}
      >
        <div className="aiwb-card__main">
          <span className="aiwb-card__icon">
            <FileTextIcon size={16} strokeWidth={2.1} />
          </span>
          <div className="aiwb-card__spacer">
            <span className="aiwb-card__title">{selectedCitation.label}</span>
          </div>
        </div>
        <p className="aiwb-card__subtitle" style={{ whiteSpace: 'normal', paddingTop: 6 }}>
          <span>来源类型：{CITATION_SOURCE_TYPE_LABELS[selectedCitation.sourceType] ?? selectedCitation.sourceType}</span>
          {selectedCitation.date ? <span> · {selectedCitation.date}</span> : null}
        </p>
        {selectedCitation.excerpt ? (
          <p className="aiwb-card__subtitle" style={{ whiteSpace: 'pre-wrap', paddingTop: 6 }}>
            {selectedCitation.excerpt}
          </p>
        ) : null}
        {/^https?:\/\//u.test(selectedCitation.sourceId) ? (
          <p className="aiwb-card__subtitle" style={{ paddingTop: 6 }}>
            <a href={selectedCitation.sourceId} target="_blank" rel="noreferrer noopener">
              {selectedCitation.sourceId}
            </a>
          </p>
        ) : null}
      </article>
    ) : (
      evidenceContent ?? <p className="aiwb-empty">{EMPTY_HINTS.evidence}</p>
    ),
    history: historyContent ?? (
      <p className="aiwb-empty">{EMPTY_HINTS.history}</p>
    ),
  };

  const handleCollapse = () => {
    if (onToggleInspector) {
      onToggleInspector();
      return;
    }
    onCloseInspector?.();
  };

  const handleExpand = () => {
    if (onToggleInspector) {
      onToggleInspector();
      return;
    }
    onTabSelect?.(activeKey);
  };

  return (
    <>
      {!open ? (
        <button
          type="button"
          className="aiwb-panel__expand"
          data-testid="ai-inspector-expand-toggle"
          aria-label="展开右侧边栏"
          aria-expanded={false}
          title="展开右侧边栏"
          onClick={handleExpand}
        >
          <ChevronsLeftIcon size={14} strokeWidth={2.2} />
          <span>展开</span>
        </button>
      ) : null}
      <section className="aiwb-panel" data-open={open}>
        <div className="aiwb-panel__inner">
          <header className="aiwb-panel__head">
            <div className="aiwb-rail" role="tablist" aria-label="详情页签">
              {(Object.keys(TAB_LABELS) as Array<AIInspectorSelection['tab']>).map((key) => {
                const Icon = TAB_ICONS[key];
                return (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={activeKey === key}
                    tabIndex={open ? 0 : -1}
                    className="aiwb-rail__tab"
                    data-active={activeKey === key}
                    onClick={() => onTabSelect?.(key)}
                  >
                    <Icon size={14} strokeWidth={2.1} />
                    <span>{TAB_LABELS[key]}</span>
                  </button>
                );
              })}
            </div>
            <button
              type="button"
              className="aiwb-panel__toggle"
              data-testid="ai-inspector-collapse-toggle"
              aria-label="折叠右侧边栏"
              aria-expanded={open}
              tabIndex={open ? 0 : -1}
              title="折叠右侧边栏"
              onClick={handleCollapse}
            >
              <ChevronsRightIcon size={14} strokeWidth={2.2} />
            </button>
          </header>
          <div
            className="aiwb-panel__detail"
            role="tabpanel"
            data-testid={`ai-inspector-tab-${activeKey}`}
            aria-hidden={!open}
          >
            <div className="aiwb-panel__body aiwb-scroll">
              {tabBodies[activeKey]}
            </div>
          </div>
        </div>
      </section>
    </>
  );
});

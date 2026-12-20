import { memo, useEffect, useId, useState } from 'react';
import { ActionProposalCards } from './ActionProposalCards';
import {
  AgentPendingApprovalCard,
  type AgentPendingApprovalApproveInput,
} from './AgentPendingApprovalCard';
import { ProfileAndMemoryPanel } from './ProfileAndMemoryPanel';
import { ReflectionLetterBody } from '../reflection-letter/ReflectionLetterBody';
import { buildCandidateSummaryRows } from './chatCardUtils';
import { aiAssistantRenderCounters } from './useAIChatController';
import { applyUserWorkbenchEdit, type WorkbenchUserEditAction } from './workbenchSync';
import { DSButton, DSCheckbox, DSInput, DSTextarea } from '../design-system';
import { CHART_XKEY_LABELS } from '../../shared/ai/userFacingCopy';
import {
  BoltIcon,
  ChevronsLeftIcon,
  ChevronsRightIcon,
  ClipboardIcon,
  ClockIcon,
  FileTextIcon,
  MemoryStackIcon,
} from './aiWorkbenchIcons';
import type { AIInspectorSelection } from './useAIChatController';
import type { ReflectionLetter } from '../../types';
import type { AgentPendingRunSummary } from '../../types/aiAgent';
import type {
  AgentMemoryCenterSnapshot,
  MemoryItemForgetRequest,
  MemoryItemUpdateRequest,
  ProfileFieldUpsertRequest,
  ProfileResolveProposalRequest,
  ProfileSetLockRequest,
} from '../../types/aiMemory';
import type {
  AgentWorkbenchArtifact,
  AgentWorkbenchStateDelta,
  AgentWorkbenchStateSnapshot,
  AgentWorkbenchTriageDomain,
} from '../../types/aiWorkbench';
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
  pendingAgentRuns?: AgentPendingRunSummary[];
  busyAgentRunIds?: ReadonlySet<string>;
  busyProposalIds?: ReadonlySet<string>;
  busyExecutionIds?: ReadonlySet<string>;
  onApproveAgentRun?: (input: AgentPendingApprovalApproveInput) => void;
  onRejectAgentRun?: (runId: string) => void;
  agentConflictByRunId?: Record<string, string>;
  onRefreshAgentConflict?: (runId: string) => void;
  workbenchState?: AgentWorkbenchStateSnapshot | null;
  onWorkbenchEdit?: (
    delta: AgentWorkbenchStateDelta,
    nextState: AgentWorkbenchStateSnapshot,
  ) => void;
  memorySnapshot?: AgentMemoryCenterSnapshot | null;
  memoryLoading?: boolean;
  incognito?: boolean;
  onRefreshMemory?: () => void | Promise<void>;
  onConsolidateMemory?: () => void | Promise<void>;
  consolidatingMemory?: boolean;
  onResolveProfileProposal?: (req: ProfileResolveProposalRequest) => boolean | void | Promise<boolean | void>;
  onUpsertProfileField?: (req: ProfileFieldUpsertRequest) => boolean | void | Promise<boolean | void>;
  onSetProfileLock?: (req: ProfileSetLockRequest) => boolean | void | Promise<boolean | void>;
  onUpdateMemoryItem?: (req: MemoryItemUpdateRequest) => boolean | void | Promise<boolean | void>;
  onForgetMemoryItem?: (req: MemoryItemForgetRequest) => boolean | void | Promise<boolean | void>;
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

const TRIAGE_DOMAIN_LABELS: Record<AgentWorkbenchTriageDomain, string> = {
  task: '任务',
  diet: '饮食',
  water: '饮水',
  sleep: '睡眠',
  habit: '习惯',
  journal: '日记',
  memory: '记忆',
};

const NOOP_APPROVE_AGENT_RUN = (): void => {};
const NOOP_REJECT_AGENT_RUN = (): void => {};

const isCandidateWorkbenchKind = (kind: AgentWorkbenchArtifact['kind']): boolean =>
  kind === 'note-draft' || kind === 'brain-dump-triage' || kind === 'energy-schedule';

const isEvidenceWorkbenchKind = (kind: AgentWorkbenchArtifact['kind']): boolean =>
  kind === 'pattern-chart' || kind === 'source-comparison';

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

/** 候选页签交互式工作台产物编辑区（笔记草稿 / 碎片整理 / 精力排程）。 */
const WorkbenchCandidateArtifactEditor = ({
  workbenchState,
  onWorkbenchEdit,
}: {
  workbenchState: AgentWorkbenchStateSnapshot;
  onWorkbenchEdit?: (
    delta: AgentWorkbenchStateDelta,
    nextState: AgentWorkbenchStateSnapshot,
  ) => void;
}) => {
  const instanceId = useId();
  const artifact = workbenchState.artifact;
  if (!artifact) {
    return null;
  }

  const dispatchEdit = (action: WorkbenchUserEditAction) => {
    const { state: nextState, delta } = applyUserWorkbenchEdit(workbenchState, action);
    if (delta) {
      onWorkbenchEdit?.(delta, nextState);
    }
  };

  if (artifact.kind === 'note-draft') {
    const titleId = `${instanceId}-note-title`;
    const pathId = `${instanceId}-note-path`;
    const contentId = `${instanceId}-note-content`;

    return (
      <section
        className="aiwb-candidate-section"
        data-testid="ai-inspector-workbench-note-draft"
      >
        <header className="aiwb-candidate-section__head">
          <span>笔记草稿</span>
        </header>
        <div
          className="aiwb-candidate-section__body"
          style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor={titleId} style={{ fontSize: 12, fontWeight: 500 }}>
              笔记标题
            </label>
            <DSInput
              id={titleId}
              size="sm"
              value={artifact.title}
              onChange={(event) =>
                dispatchEdit({ type: 'update-note-draft', title: event.target.value })
              }
            />
          </div>
          {artifact.relativePath !== undefined ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <label htmlFor={pathId} style={{ fontSize: 12, fontWeight: 500 }}>
                保存路径
              </label>
              <DSInput
                id={pathId}
                size="sm"
                value={artifact.relativePath}
                onChange={(event) =>
                  dispatchEdit({ type: 'update-note-draft', relativePath: event.target.value })
                }
              />
            </div>
          ) : null}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor={contentId} style={{ fontSize: 12, fontWeight: 500 }}>
              笔记正文
            </label>
            <DSTextarea
              id={contentId}
              size="sm"
              rows={6}
              value={artifact.content}
              onChange={(event) =>
                dispatchEdit({ type: 'update-note-draft', content: event.target.value })
              }
            />
          </div>
        </div>
      </section>
    );
  }

  if (artifact.kind === 'brain-dump-triage') {
    return (
      <section
        className="aiwb-candidate-section"
        data-testid="ai-inspector-workbench-triage"
      >
        <header className="aiwb-candidate-section__head">
          <span>{artifact.title || '整理清单'}</span>
        </header>
        <div
          className="aiwb-candidate-section__body"
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          {artifact.summary ? <p className="aiwb-ds-paragraph">{artifact.summary}</p> : null}
          {artifact.items.map((item) => (
            <div
              key={item.id}
              className="aiwb-fieldcard"
              role="group"
              aria-label={item.title}
              style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <DSCheckbox
                  checked={item.selected}
                  aria-label={`选择 ${item.title}`}
                  onChange={(checked) =>
                    dispatchEdit({
                      type: 'toggle-triage-item',
                      itemId: item.id,
                      selected: checked,
                    })
                  }
                >
                  <span>{item.selected ? '已选' : '未选'}</span>
                </DSCheckbox>
                <span className="aiwb-summary-row__group">
                  {TRIAGE_DOMAIN_LABELS[item.domain] ?? item.domain}
                </span>
              </div>
              <DSInput
                size="sm"
                aria-label={`整理项标题 ${item.title || '未命名'}`}
                value={item.title}
                onChange={(event) =>
                  dispatchEdit({
                    type: 'update-triage-item',
                    itemId: item.id,
                    title: event.target.value,
                  })
                }
              />
              <DSInput
                size="sm"
                aria-label={`整理项日期 ${item.title || '未命名'}`}
                placeholder="日期，如 2026-05-10"
                value={item.date ?? ''}
                onChange={(event) =>
                  dispatchEdit({
                    type: 'update-triage-item',
                    itemId: item.id,
                    date: event.target.value,
                  })
                }
              />
            </div>
          ))}
        </div>
      </section>
    );
  }

  if (artifact.kind === 'energy-schedule') {
    return (
      <section
        className="aiwb-candidate-section"
        data-testid="ai-inspector-workbench-schedule"
      >
        <header className="aiwb-candidate-section__head">
          <span>{artifact.title || '精力日程'}</span>
          {artifact.dateRangeLabel ? (
            <span className="aiwb-candidate-section__extra">{artifact.dateRangeLabel}</span>
          ) : null}
        </header>
        <div
          className="aiwb-candidate-section__body"
          style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          {artifact.slots.map((slot) => (
            <div
              key={slot.id}
              className="aiwb-fieldcard"
              role="group"
              aria-label={slot.title}
              style={{ display: 'flex', flexDirection: 'column', gap: 6, minWidth: 0 }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontWeight: 600 }}>{slot.title}</span>
                {typeof slot.estimatedMinutes === 'number' ? (
                  <span className="aiwb-summary-row__group">{`${slot.estimatedMinutes} 分钟`}</span>
                ) : null}
              </div>
              <DSInput
                size="sm"
                aria-label={`${slot.title} 计划日期`}
                placeholder="日期，如 2026-05-10"
                value={slot.planDate}
                onChange={(event) =>
                  dispatchEdit({
                    type: 'update-schedule-slot',
                    slotId: slot.id,
                    planDate: event.target.value,
                  })
                }
              />
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
                  gap: 6,
                }}
              >
                <DSInput
                  size="sm"
                  aria-label={`${slot.title} 开始时间`}
                  placeholder="开始时间，如 09:00"
                  value={slot.startTime ?? ''}
                  onChange={(event) =>
                    dispatchEdit({
                      type: 'update-schedule-slot',
                      slotId: slot.id,
                      startTime: event.target.value,
                    })
                  }
                />
                <DSInput
                  size="sm"
                  aria-label={`${slot.title} 结束时间`}
                  placeholder="结束时间，如 10:30"
                  value={slot.endTime ?? ''}
                  onChange={(event) =>
                    dispatchEdit({
                      type: 'update-schedule-slot',
                      slotId: slot.id,
                      endTime: event.target.value,
                    })
                  }
                />
              </div>
            </div>
          ))}
        </div>
      </section>
    );
  }

  return null;
};

/** 依据页签工作台产物视图（相关性图表数据卡 / 双栏来源对照卡）。 */
const WorkbenchEvidenceArtifactView = ({
  artifact,
}: {
  artifact: AgentWorkbenchArtifact;
}) => {
  if (artifact.kind === 'pattern-chart') {
    const { chart } = artifact;
    const cardTitle = chart.title || artifact.title;
    return (
      <section
        className="aiwb-card"
        role="region"
        aria-label={cardTitle}
        data-testid="ai-inspector-workbench-pattern-chart"
      >
        <div className="aiwb-card__main">
          <div className="aiwb-card__spacer">
            <p className="aiwb-card__title">
              <span>{cardTitle}</span>
              {typeof chart.sampleDays === 'number' ? (
                <span className="aiwb-card__badge">{`样本 ${chart.sampleDays} 天`}</span>
              ) : null}
            </p>
          </div>
        </div>
        {chart.subtitle ? (
          <p className="aiwb-card__subtitle" style={{ whiteSpace: 'normal', paddingTop: 4 }}>
            {chart.subtitle}
          </p>
        ) : null}
        {artifact.conclusion ? (
          <p className="aiwb-ds-paragraph" style={{ marginTop: 8, marginBottom: 0 }}>
            {artifact.conclusion}
          </p>
        ) : null}
        {chart.data.length > 0 && chart.series.length > 0 ? (
          <div style={{ overflowX: 'auto', marginTop: 10 }}>
            <table
              style={{
                width: '100%',
                borderCollapse: 'collapse',
                fontSize: 12,
                lineHeight: '18px',
                fontVariantNumeric: 'tabular-nums',
              }}
            >
              <thead>
                <tr style={{ borderBottom: '1px solid var(--awb-divider)', textAlign: 'left' }}>
                  <th style={{ padding: '4px 6px', fontWeight: 600 }}>
                    {CHART_XKEY_LABELS[chart.xKey] ?? '时间'}
                  </th>
                  {chart.series.map((series) => (
                    <th key={series.key} style={{ padding: '4px 6px', fontWeight: 600 }}>
                      {series.unit ? `${series.label} (${series.unit})` : series.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {chart.data.map((row, rowIndex) => (
                  <tr
                    key={`${String(row[chart.xKey] ?? rowIndex)}-${rowIndex}`}
                    style={{ borderBottom: '1px solid var(--awb-divider)' }}
                  >
                    <td style={{ padding: '4px 6px' }}>{String(row[chart.xKey] ?? '—')}</td>
                    {chart.series.map((series) => {
                      const cell = row[series.key];
                      return (
                        <td key={series.key} style={{ padding: '4px 6px' }}>
                          {cell === null || cell === undefined ? '—' : String(cell)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
      </section>
    );
  }

  if (artifact.kind === 'source-comparison') {
    return (
      <section
        className="aiwb-card"
        role="region"
        aria-label={artifact.title}
        data-testid="ai-inspector-workbench-comparison"
      >
        <div className="aiwb-card__main">
          <div className="aiwb-card__spacer">
            <p className="aiwb-card__title">{artifact.title}</p>
          </div>
        </div>
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
            gap: 10,
            marginTop: 10,
          }}
        >
          <div className="aiwb-fieldcard" style={{ minWidth: 0 }}>
            <p className="aiwb-fieldcard__title">{artifact.leftLabel}</p>
            <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {artifact.leftContent}
            </div>
          </div>
          <div className="aiwb-fieldcard" style={{ minWidth: 0 }}>
            <p className="aiwb-fieldcard__title">{artifact.rightLabel}</p>
            <div style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
              {artifact.rightContent}
            </div>
          </div>
        </div>
      </section>
    );
  }

  return null;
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
  pendingAgentRuns,
  busyAgentRunIds,
  busyProposalIds,
  busyExecutionIds,
  onApproveAgentRun,
  onRejectAgentRun,
  agentConflictByRunId,
  onRefreshAgentConflict,
  workbenchState,
  onWorkbenchEdit,
  memorySnapshot,
  memoryLoading,
  incognito,
  onRefreshMemory,
  onConsolidateMemory,
  consolidatingMemory,
  onResolveProfileProposal,
  onUpsertProfileField,
  onSetProfileLock,
  onUpdateMemoryItem,
  onForgetMemoryItem,
}: InspectorPanelProps) {
  // 渲染计数观察（流式#2 验收线）：effect 仅在面板真实提交渲染时执行，
  // memo 命中跳过渲染时不触发；副作用收敛在 effect 期满足纯渲染约束。
  useEffect(() => {
    aiAssistantRenderCounters.inspectorPanel += 1;
  });
  const [evidenceViewOverride, setEvidenceViewOverride] = useState<{
    citationId: string | undefined;
    view: 'evidence' | 'memory';
  } | null>(null);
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

  const awaitingPendingRuns = (pendingAgentRuns ?? []).filter(
    (run) => run.status === 'awaiting_approval',
  );
  const workbenchArtifact = workbenchState?.artifact ?? null;
  const hasCandidateWorkbenchArtifact = Boolean(
    workbenchArtifact && isCandidateWorkbenchKind(workbenchArtifact.kind),
  );
  const hasEvidenceWorkbenchArtifact = Boolean(
    workbenchArtifact && isEvidenceWorkbenchKind(workbenchArtifact.kind),
  );

  const roundEvidenceContent: ReactNode = selectedLetter ? (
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
        复盘内容仅保存在你的本机设备中，不会上传到云端。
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
        <span>来源类型：{CITATION_SOURCE_TYPE_LABELS[selectedCitation.sourceType] ?? '本地记录'}</span>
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
  ) : hasEvidenceWorkbenchArtifact && workbenchArtifact ? (
    <div className="aiwb-card-stack">
      <WorkbenchEvidenceArtifactView artifact={workbenchArtifact} />
      {evidenceContent ?? null}
    </div>
  ) : (
    evidenceContent ?? <p className="aiwb-empty">{EMPTY_HINTS.evidence}</p>
  );

  const hasMemoryPanel = memorySnapshot !== undefined || Boolean(memoryLoading);
  const pendingProposalCount = (memorySnapshot?.pendingProposals ?? []).filter(
    (item) => item.status === 'pending',
  ).length;
  const defaultEvidenceView: 'evidence' | 'memory' =
    selectedLetter
    || selectedCitation
    || hasEvidenceWorkbenchArtifact
    || (citations?.length ?? 0) > 0
      ? 'evidence'
      : 'memory';
  const activeEvidenceView: 'evidence' | 'memory' =
    evidenceViewOverride && evidenceViewOverride.citationId === selection?.citationId
      ? evidenceViewOverride.view
      : defaultEvidenceView;

  const evidenceTabContent: ReactNode = hasMemoryPanel ? (
    <div className="aiwb-card-stack">
      <div
        role="group"
        aria-label="依据视图切换"
        data-testid="ai-inspector-evidence-switcher"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          gap: 6,
        }}
      >
        <DSButton
          size="sm"
          intent={activeEvidenceView === 'evidence' ? 'themed' : 'solid'}
          mode={activeEvidenceView === 'evidence' ? 'secondary' : 'outlined'}
          icon={<FileTextIcon size={13} />}
          aria-pressed={activeEvidenceView === 'evidence'}
          data-testid="ai-inspector-evidence-view-evidence"
          onClick={() =>
            setEvidenceViewOverride({
              citationId: selection?.citationId,
              view: 'evidence',
            })
          }
        >
          本轮依据
        </DSButton>
        <DSButton
          size="sm"
          intent={activeEvidenceView === 'memory' ? 'themed' : 'solid'}
          mode={activeEvidenceView === 'memory' ? 'secondary' : 'outlined'}
          icon={<MemoryStackIcon size={13} />}
          aria-pressed={activeEvidenceView === 'memory'}
          data-testid="ai-inspector-evidence-view-memory"
          onClick={() =>
            setEvidenceViewOverride({
              citationId: selection?.citationId,
              view: 'memory',
            })
          }
        >
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <span>画像与记忆</span>
            {pendingProposalCount > 0 ? (
              <span
                data-testid="ai-inspector-memory-proposal-badge"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  minWidth: 16,
                  height: 16,
                  padding: '0 5px',
                  borderRadius: 9999,
                  border: '1px solid color-mix(in srgb, var(--awb-warn) 35%, var(--awb-border))',
                  background: 'var(--awb-warn-soft)',
                  color: 'var(--awb-warn-strong)',
                  fontSize: 12,
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  lineHeight: '14px',
                }}
              >
                {pendingProposalCount}
              </span>
            ) : null}
          </span>
        </DSButton>
      </div>
      {activeEvidenceView === 'memory' ? (
        <ProfileAndMemoryPanel
          snapshot={memorySnapshot ?? null}
          loading={memoryLoading}
          incognito={incognito}
          onRefresh={onRefreshMemory}
          onConsolidate={onConsolidateMemory}
          consolidating={consolidatingMemory}
          onResolveProposal={onResolveProfileProposal}
          onUpsertProfile={onUpsertProfileField}
          onSetProfileLock={onSetProfileLock}
          onUpdateMemory={onUpdateMemoryItem}
          onForgetMemory={onForgetMemoryItem}
        />
      ) : (
        roundEvidenceContent
      )}
    </div>
  ) : (
    roundEvidenceContent
  );

  const tabBodies: Record<AIInspectorSelection['tab'], ReactNode> = {
    candidates: selectedCandidateSnapshot ? (
      <CandidateSnapshotBody
        payload={selectedCandidateSnapshot.payload}
        isLatest={Boolean(latestCandidateBlockId && selection?.blockId === latestCandidateBlockId)}
      />
    ) : hasCandidateWorkbenchArtifact && workbenchState ? (
      <div className="aiwb-card-stack">
        <WorkbenchCandidateArtifactEditor
          workbenchState={workbenchState}
          onWorkbenchEdit={onWorkbenchEdit}
        />
        {candidatesContent ?? null}
      </div>
    ) : (
      candidatesContent ?? <p className="aiwb-empty">{EMPTY_HINTS.candidates}</p>
    ),
    actions: awaitingPendingRuns.length > 0 ? (
      <div className="aiwb-card-stack">
        {awaitingPendingRuns.map((run) => (
          <AgentPendingApprovalCard
            key={run.runId}
            pendingRun={run}
            busy={busyAgentRunIds?.has(run.runId)}
            conflictMessage={agentConflictByRunId?.[run.runId]}
            onApprove={onApproveAgentRun ?? NOOP_APPROVE_AGENT_RUN}
            onReject={onRejectAgentRun ?? NOOP_REJECT_AGENT_RUN}
            onRefreshOnConflict={onRefreshAgentConflict}
          />
        ))}
        {visibleProposals.length > 0 ? (
          <ActionProposalCards
            proposals={visibleProposals}
            executions={executions}
            selectedProposalId={selection?.proposalId}
            busyProposalIds={busyProposalIds}
            busyExecutionIds={busyExecutionIds}
            onConfirm={onConfirmProposal}
            onReject={onRejectProposal}
            onUndo={onUndoExecution}
          />
        ) : null}
      </div>
    ) : visibleProposals.length ? (
      <ActionProposalCards
        proposals={visibleProposals}
        executions={executions}
        selectedProposalId={selection?.proposalId}
        busyProposalIds={busyProposalIds}
        busyExecutionIds={busyExecutionIds}
        onConfirm={onConfirmProposal}
        onReject={onRejectProposal}
        onUndo={onUndoExecution}
      />
    ) : (
      <p className="aiwb-empty">{EMPTY_HINTS.actions}</p>
    ),
    evidence: evidenceTabContent,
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
      <section className="aiwb-panel" data-open={open} inert={!open || undefined}>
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

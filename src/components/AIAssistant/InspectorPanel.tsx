import { memo, useEffect, useRef } from 'react';
import {
  AgentPendingApprovalCard,
  type AgentPendingApprovalApproveInput,
  type AgentPendingApprovalDraftState,
  type AgentPendingApprovalEditedValues,
  type AgentPendingApprovalFocusTarget,
} from './AgentPendingApprovalCard';
import { ReflectionLetterBody } from '../reflection-letter/ReflectionLetterBody';
import { DSButton, DSTag, type DSTagColor } from '../design-system';
import { stripMarkdownToPlainText } from '../../utils/markdownPlainText';
import { aiAssistantRenderCounters } from './useAIChatController';
import { EVIDENCE_SOURCE_TYPE_LABELS } from './chatCardUtils';
import {
  BoltIcon,
  ClockIcon,
  FileTextIcon,
} from './aiWorkbenchIcons';
import type { AIInspectorSelection } from './useAIChatController';
import type { ReflectionLetter } from '../../types';
import type { AgentPendingRunSummary } from '../../types/aiAgent';
import type { AIAssistantCitation } from '../../types/ai';
import type { ReactNode } from 'react';

export interface InspectorPanelProps {
  open: boolean;
  selection: AIInspectorSelection | null;
  surfaceMode?: 'workbench' | 'drawer';
  /** 复盘信数据源：selection.citationId 命中 letterId 时在依据页显示全文。 */
  reflectionLetters?: ReflectionLetter[];
  /**
   * 通用证据数据源（侧边栏#2）：从消息流聚合的 citations 块。
   * selection.citationId 未命中复盘信时按 evidenceId 在此定位证据详情。
   */
  citations?: AIAssistantCitation[];
  /** 各页签内容由页面注入（草稿说明 / 本地回看 / 执行记录）。 */
  candidatesContent?: ReactNode;
  evidenceContent?: ReactNode;
  historyContent?: ReactNode;
  onTabSelect?: (tab: AIInspectorSelection['tab']) => void;
  onToggleInspector?: () => void;
  onCloseInspector?: () => void;
  /** 覆盖态或抽屉态展开工作台时，在顶栏左侧渲染「← 返回对话」按钮（AI-UX-008）。 */
  onBackToChat?: () => void;
  /** 标记当前是否处于全宽/窄窗覆盖模式，控制返回按钮显隐。 */
  isOverlayMode?: boolean;
  /** 依据子视图返回本地检索列表回调（未传时回退调 onTabSelect('evidence')）。 */
  onBackToEvidenceList?: () => void;
  /** 跨午夜/换日线旧审批卡 ID 集合（STR-28）。 */
  crossMidnightRunIds?: ReadonlySet<string>;
  logicalToday?: string;
  dayStartHour?: number;
  focusedApprovalField?: AgentPendingApprovalFocusTarget | null;
  pendingAgentRuns?: AgentPendingRunSummary[];
  pendingApprovalDraftByRunId?: Readonly<Record<string, AgentPendingApprovalDraftState>>;
  onPendingApprovalSelectionChange?: (runId: string, nextIds: string[]) => void;
  onPendingApprovalEditsChange?: (
    runId: string,
    nextEditedValues: AgentPendingApprovalEditedValues,
  ) => void;
  busyAgentRunIds?: ReadonlySet<string>;
  chatBusy?: boolean;
  onApproveAgentRun?: (input: AgentPendingApprovalApproveInput) => void;
  onRejectAgentRun?: (runId: string) => void;
  agentConflictByRunId?: Record<string, string>;
  onRefreshAgentConflict?: (runId: string) => void;
}

type VisibleInspectorTab = Exclude<AIInspectorSelection['tab'], 'candidates'>;

const VISIBLE_TABS: readonly VisibleInspectorTab[] = ['actions', 'evidence', 'history'];

const TAB_LABELS: Record<VisibleInspectorTab, string> = {
  actions: '待确认',
  evidence: '依据',
  history: '历史',
};

const TAB_ICONS: Record<VisibleInspectorTab, typeof BoltIcon> = {
  actions: BoltIcon,
  evidence: FileTextIcon,
  history: ClockIcon,
};

const EMPTY_HINTS: Record<VisibleInspectorTab, string> = {
  actions: '暂无待确认操作',
  evidence: '暂无依据内容',
  history: '暂无执行记录',
};

const REFLECTION_ACTION_STATUS_META: Record<string, { label: string; color: DSTagColor }> = {
  suggested: { label: '待确认', color: 'yellow' },
  confirmed: { label: '已写入任务', color: 'green' },
  rewritten: { label: '已改写写入', color: 'blue' },
  rejected: { label: '本周先不做', color: 'grey' },
};

const NOOP_APPROVE_AGENT_RUN = (): void => {};
const NOOP_REJECT_AGENT_RUN = (): void => {};

const normalizeVisibleInspectorTab = (tab?: string | null): VisibleInspectorTab => {
  if (tab === 'candidates' || tab === 'actions') {
    return 'actions';
  }
  if (tab === 'evidence') {
    return 'evidence';
  }
  return 'history';
};

/** 规格 AREA-16/17/18/19：右栏 = 头部水平页签轨 + 详情面板（支持折叠与展开）。 */
export const InspectorPanel = memo(function InspectorPanel({
  open,
  selection,
  surfaceMode = 'workbench',
  reflectionLetters,
  citations,
  evidenceContent,
  historyContent,
  onTabSelect,
  onBackToChat,
  isOverlayMode = false,
  onBackToEvidenceList,
  crossMidnightRunIds,
  logicalToday,
  dayStartHour,
  focusedApprovalField,
  pendingAgentRuns,
  pendingApprovalDraftByRunId,
  onPendingApprovalSelectionChange,
  onPendingApprovalEditsChange,
  busyAgentRunIds,
  chatBusy = false,
  onApproveAgentRun,
  onRejectAgentRun,
  agentConflictByRunId,
  onRefreshAgentConflict,
}: InspectorPanelProps) {
  useEffect(() => {
    aiAssistantRenderCounters.inspectorPanel += 1;
  });
  const tabRefs = useRef<Partial<Record<VisibleInspectorTab, HTMLButtonElement | null>>>({});
  const activeKey: VisibleInspectorTab = normalizeVisibleInspectorTab(selection?.tab);
  const showBackToChat = Boolean(onBackToChat && (surfaceMode === 'drawer' || isOverlayMode));

  const selectedLetter = selection?.citationId
    ? (reflectionLetters ?? []).find((letter) => letter.id === selection.citationId)
    : undefined;

  const selectedCitation = selection?.citationId && !selectedLetter
    ? (citations ?? []).find((citation) => citation.evidenceId === selection.citationId)
    : undefined;

  const awaitingPendingRuns = (pendingAgentRuns ?? []).filter(
    (run) => run.status === 'awaiting_approval',
  );

  const selectedLetterAction = selectedLetter?.suggestedAction;
  const selectedLetterActionStatusMeta = selectedLetterAction?.status
    ? (REFLECTION_ACTION_STATUS_META[selectedLetterAction.status] ?? {
        label: selectedLetterAction.status,
        color: 'grey' as DSTagColor,
      })
    : null;
  const selectedLetterActionTitle =
    selectedLetterAction?.status === 'rewritten' && selectedLetterAction.rewrittenTitle
      ? selectedLetterAction.rewrittenTitle
      : selectedLetterAction?.title;

  const handleBackToEvidence = () => {
    if (onBackToEvidenceList) {
      onBackToEvidenceList();
      return;
    }
    onTabSelect?.('evidence');
  };

  const handleTabKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const currentIndex = VISIBLE_TABS.indexOf(activeKey);
    if (currentIndex < 0) {
      return;
    }
    let nextIndex = -1;
    if (event.key === 'ArrowRight') {
      nextIndex = (currentIndex + 1) % VISIBLE_TABS.length;
    } else if (event.key === 'ArrowLeft') {
      nextIndex = (currentIndex - 1 + VISIBLE_TABS.length) % VISIBLE_TABS.length;
    } else if (event.key === 'Home') {
      nextIndex = 0;
    } else if (event.key === 'End') {
      nextIndex = VISIBLE_TABS.length - 1;
    }
    if (nextIndex < 0) {
      return;
    }
    event.preventDefault();
    const nextTab = VISIBLE_TABS[nextIndex];
    onTabSelect?.(nextTab);
    tabRefs.current[nextTab]?.focus();
  };

  const evidenceBackBar = (
    <div style={{ marginBottom: 10 }}>
      <DSButton
        size="sm"
        intent="solid"
        mode="secondary"
        icon="arrow-left"
        data-testid="ai-inspector-evidence-back"
        aria-label="返回本地检索"
        onClick={handleBackToEvidence}
      >
        返回本地检索
      </DSButton>
    </div>
  );

  const evidenceTabContent: ReactNode = selectedLetter ? (
    <div>
      {evidenceBackBar}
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
        showFooter={false}
        testIdPrefix={`ai-inspector-reflection-${selectedLetter.id}`}
      />
      {selectedLetterAction ? (
        <section
          className="weekly-reflection-letter-section weekly-reflection-action"
          data-testid={`ai-inspector-reflection-action-${selectedLetter.id}`}
        >
          <strong className="weekly-reflection-section-title">本周的一个小行动</strong>
          <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <span
              className="weekly-reflection-observation-text"
              style={{ minWidth: 0, overflowWrap: 'anywhere' }}
            >
              {selectedLetterActionTitle}
            </span>
            {selectedLetterActionStatusMeta ? (
              <DSTag
                color={selectedLetterActionStatusMeta.color}
                size="sm"
                data-testid={`ai-inspector-reflection-action-status-${selectedLetter.id}`}
              >
                {selectedLetterActionStatusMeta.label}
              </DSTag>
            ) : null}
          </div>
          {selectedLetterAction.note ? (
            <p className="weekly-reflection-observation-note">{selectedLetterAction.note}</p>
          ) : null}
        </section>
      ) : null}
      <footer className="weekly-reflection-letter-footer">
        <p
          className="weekly-reflection-encouragement"
          data-testid={`ai-inspector-reflection-${selectedLetter.id}-encouragement`}
        >
          {selectedLetter.encouragement}
        </p>
      </footer>
      <p className="aiwb-empty" style={{ textAlign: 'left' }}>
        复盘内容仅保存在你的本机设备中，不会上传到云端。
      </p>
      </article>
    </div>
  ) : selectedCitation ? (
    <div>
      {evidenceBackBar}
      <article
        className="aiwb-card aiwb-fieldcard--info"
        data-testid={`ai-inspector-citation-${selectedCitation.evidenceId}`}
        style={{ minWidth: 0 }}
      >
      <div className="aiwb-card__main" style={{ minWidth: 0 }}>
        <span className="aiwb-card__icon">
          <FileTextIcon size={16} strokeWidth={2.1} />
        </span>
        <div className="aiwb-card__spacer" style={{ minWidth: 0 }}>
          <span
            className="aiwb-card__title"
            style={{ minWidth: 0, overflowWrap: 'anywhere', whiteSpace: 'normal' }}
          >
            {selectedCitation.label}
          </span>
        </div>
      </div>
      <p
        className="aiwb-card__subtitle"
        style={{ whiteSpace: 'normal', paddingTop: 6, minWidth: 0, overflowWrap: 'anywhere' }}
      >
        <span>来源类型：{EVIDENCE_SOURCE_TYPE_LABELS[selectedCitation.sourceType] ?? '本地记录'}</span>
        {selectedCitation.date ? <span> · {selectedCitation.date}</span> : null}
      </p>
      {selectedCitation.excerpt ? (
        <p
          className="aiwb-card__subtitle"
          style={{ whiteSpace: 'pre-wrap', paddingTop: 6, minWidth: 0, overflowWrap: 'anywhere' }}
        >
          {stripMarkdownToPlainText(selectedCitation.excerpt, { preserveLineBreaks: true }) || selectedCitation.excerpt}
        </p>
      ) : null}
      {/^https?:\/\//u.test(selectedCitation.sourceId) ? (
        <p
          className="aiwb-card__subtitle"
          style={{ whiteSpace: 'normal', paddingTop: 6, minWidth: 0, overflowWrap: 'anywhere' }}
        >
          <a
            href={selectedCitation.sourceId}
            target="_blank"
            rel="noreferrer noopener"
            style={{ overflowWrap: 'anywhere', wordBreak: 'break-word' }}
          >
            {selectedCitation.sourceId}
          </a>
        </p>
      ) : null}
      </article>
    </div>
  ) : (
    evidenceContent ?? <p className="aiwb-empty">{EMPTY_HINTS.evidence}</p>
  );

  const tabBodies: Record<VisibleInspectorTab, ReactNode> = {
    actions: open && awaitingPendingRuns.length > 0 ? (
      <div className="aiwb-card-stack">
        {awaitingPendingRuns.map((run) => (
          <AgentPendingApprovalCard
            key={run.runId}
            pendingRun={run}
            selectedToolCallIds={pendingApprovalDraftByRunId?.[run.runId]?.selectedToolCallIds}
            editedValuesByToolCallId={pendingApprovalDraftByRunId?.[run.runId]?.editedValuesByToolCallId}
            isCrossMidnight={crossMidnightRunIds ? crossMidnightRunIds.has(run.runId) : undefined}
            logicalToday={logicalToday}
            dayStartHour={dayStartHour}
            focusedField={focusedApprovalField}
            onSelectedToolCallIdsChange={onPendingApprovalSelectionChange}
            onEditedValuesChange={onPendingApprovalEditsChange}
            busy={Boolean(chatBusy || busyAgentRunIds?.has(run.runId))}
            conflictMessage={agentConflictByRunId?.[run.runId]}
            onApprove={onApproveAgentRun ?? NOOP_APPROVE_AGENT_RUN}
            onReject={onRejectAgentRun ?? NOOP_REJECT_AGENT_RUN}
            onRefreshOnConflict={onRefreshAgentConflict}
          />
        ))}
      </div>
    ) : (
      <p className="aiwb-empty">{EMPTY_HINTS.actions}</p>
    ),
    evidence: evidenceTabContent,
    history: historyContent ?? (
      <p className="aiwb-empty">{EMPTY_HINTS.history}</p>
    ),
  };

  return (
    <section className="aiwb-panel" data-open={open} inert={!open || undefined}>
      <div className="aiwb-panel__inner">
        <header
          className="aiwb-panel__head"
          style={showBackToChat ? { display: 'flex', alignItems: 'center', gap: 8 } : undefined}
        >
          {showBackToChat ? (
            <DSButton
              size="sm"
              intent="solid"
              mode="secondary"
              icon="arrow-left"
              data-testid="ai-inspector-back-to-chat"
              aria-label="返回对话"
              onClick={onBackToChat}
              style={{ flex: '0 0 auto' }}
            >
              返回对话
            </DSButton>
          ) : null}
          <div
            className="aiwb-rail"
            role="tablist"
            aria-label="详情页签"
            onKeyDown={handleTabKeyDown}
          >
            {VISIBLE_TABS.map((key) => {
              const Icon = TAB_ICONS[key];
              return (
                <button
                  key={key}
                  ref={(el) => {
                    tabRefs.current[key] = el;
                  }}
                  type="button"
                  role="tab"
                  aria-selected={activeKey === key}
                  tabIndex={open ? (activeKey === key ? 0 : -1) : -1}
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
  );
});

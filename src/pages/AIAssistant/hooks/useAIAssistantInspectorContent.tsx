import { useCallback, useMemo, useRef, useState } from 'react';
import {
  AICardBody,
  AICardFrame,
  AICardHeader,
  AICardNotice,
} from '../../../components/AIAssistant/cards/AICardFrame';
import {
  DSButton,
  DSGhostButton,
  DSInput,
  DSTag,
} from '../../../components/design-system';
import type { SessionContextReadSummary } from '../../../components/AIAssistant/aiConversationContext';
import type {
  AIInspectorSelection,
  AIInspectorTab,
} from '../../../components/AIAssistant/types';
import { getDB } from '../../../services/db';
import { toUserFriendlyErrorMessage } from '../../../shared/ai/userFacingCopy';
import { isImeComposingEvent } from '../../../utils/interactionGuards';
import type {
  AIActionExecution,
  AIChatMessage,
} from '../../../types/ai';
import {
  buildMergedExecutionHistoryItems,
  formatDateTimeLabel,
  RECALL_INPUT_PLACEHOLDER,
} from '../utils/aiAssistantPageHelpers';
import {
  INSPECTOR_EVIDENCE_SOURCE_LABELS,
  searchLocalEvidence,
  type InspectorEvidenceSearchResult,
} from '../utils/inspectorEvidenceSearch';

export interface UseAIAssistantInspectorContentOptions {
  busyExecutionIds: ReadonlySet<string>;
  chatBusy?: boolean;
  incognito?: boolean;
  persistedChatExecutions: AIActionExecution[];
  chatMessages: AIChatMessage[];
  chatExecutions: AIActionExecution[];
  contextReads?: readonly SessionContextReadSummary[];
  pendingAgentRunCount: number;
  chatInspectorOpen: boolean;
  chatInspectorSelection: AIInspectorSelection | null;
  chatCloseInspector: () => void;
  handleInspectorTabSelect: (tab: AIInspectorTab) => void;
  onBeforeOpenInspector?: () => void;
  onUndoExecution: (executionId: string) => Promise<void>;
}

const formatReadTime = (iso: string): string => {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
};

const EMPTY_CONTEXT_READS: readonly SessionContextReadSummary[] = [];

export function useAIAssistantInspectorContent({
  busyExecutionIds,
  chatBusy = false,
  incognito = false,
  persistedChatExecutions,
  chatMessages,
  chatExecutions,
  contextReads = EMPTY_CONTEXT_READS,
  pendingAgentRunCount,
  chatInspectorOpen,
  chatInspectorSelection,
  chatCloseInspector,
  handleInspectorTabSelect,
  onBeforeOpenInspector,
  onUndoExecution,
}: UseAIAssistantInspectorContentOptions) {
  const [evidenceSearch, setEvidenceSearch] = useState<{
    query: string;
    result: InspectorEvidenceSearchResult | null;
    searching: boolean;
    error: string | null;
  }>({
    query: '',
    result: null,
    searching: false,
    error: null,
  });

  const searchSeqRef = useRef(0);

  const handleEvidenceSearch = useCallback(async () => {
    const trimmed = evidenceSearch.query.trim();
    const seq = ++searchSeqRef.current;
    if (!trimmed) {
      setEvidenceSearch((current) => ({ ...current, result: null, error: null, searching: false }));
      return;
    }
    setEvidenceSearch((current) => ({ ...current, searching: true, error: null }));
    try {
      const snapshot = await getDB();
      if (seq !== searchSeqRef.current) {
        return;
      }
      setEvidenceSearch((current) => ({
        ...current,
        searching: false,
        result: searchLocalEvidence(snapshot, trimmed),
      }));
    } catch (error) {
      if (seq !== searchSeqRef.current) {
        return;
      }
      setEvidenceSearch((current) => ({
        ...current,
        searching: false,
        error: toUserFriendlyErrorMessage(error, '检索本地记录失败，请稍后重试'),
      }));
    }
  }, [evidenceSearch.query]);

  const resetEvidenceSearch = useCallback(() => {
    searchSeqRef.current += 1;
    setEvidenceSearch({ query: '', result: null, searching: false, error: null });
  }, []);

  const candidateInspectorContent = (
    <p className="ai-inspector-empty">暂无待确认草稿，先在对话里描述要整理的内容。</p>
  );

  const mergedExecutionHistoryItems = useMemo(
    () => buildMergedExecutionHistoryItems(chatExecutions, incognito ? [] : persistedChatExecutions),
    [chatExecutions, incognito, persistedChatExecutions],
  );

  const historyInspectorContent = useMemo(() => (mergedExecutionHistoryItems.length > 0 ? (
    <AICardFrame state="succeeded" variant="embedded" testId="ai-inspector-history-card">
      <AICardHeader title="执行记录" hideBadge />
      <AICardBody dense>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%', minWidth: 0 }}>
          {mergedExecutionHistoryItems.map((item) => (
            <div
              key={item.id}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
                width: '100%',
                minWidth: 0,
              }}
            >
              <span
                className="aiwb-ds-text"
                style={{ minWidth: 0, overflowWrap: 'anywhere' }}
              >
                {item.label}
              </span>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                {item.undoneAt ? (
                  <DSTag color="grey" size="sm" data-testid={`ai-inspector-history-undone-${item.id}`}>
                    已撤销
                  </DSTag>
                ) : item.undoAvailable ? (
                  <DSButton
                    intent="solid"
                    mode="secondary"
                    size="sm"
                    data-testid={`ai-inspector-history-undo-${item.id}`}
                    disabled={chatBusy || busyExecutionIds.has(item.id)}
                    onClick={() => {
                      void onUndoExecution(item.id);
                    }}
                  >
                    撤销
                  </DSButton>
                ) : null}
                <span className="aiwb-ds-text--secondary" style={{ fontSize: 12 }}>
                  {formatDateTimeLabel(item.executedAt)}
                </span>
              </div>
            </div>
          ))}
        </div>
      </AICardBody>
    </AICardFrame>
  ) : (
    <p className="ai-inspector-empty">暂无执行记录</p>
  )), [busyExecutionIds, chatBusy, mergedExecutionHistoryItems, onUndoExecution]);

  // 纯粹从消息流聚合 citations 块，避免渲染期写 Ref（AI-164）。
  const inspectorCitations = useMemo(
    () => chatMessages.flatMap((message) =>
      message.blocks.flatMap((block) => (block.kind === 'citations' ? block.citations : []))),
    [chatMessages],
  );

  // 拆分检索结果列表与输入框依赖，避免每输入一字重绘全部结果卡片（AI-164）。
  const evidenceResultContent = useMemo(() => {
    if (!evidenceSearch.result) {
      return null;
    }
    if (evidenceSearch.result.items.length === 0) {
      return (
        <p
          className="ai-inspector-empty"
          data-testid="ai-inspector-evidence-empty"
          style={{ minWidth: 0, overflowWrap: 'anywhere' }}
        >
          未找到与「{evidenceSearch.result.query}」相关的本地记录
        </p>
      );
    }
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, width: '100%', minWidth: 0 }}>
        {evidenceSearch.result.items.map((item) => (
          <div
            key={item.id}
            data-testid={`ai-inspector-evidence-item-${item.id}`}
            style={{ minWidth: 0 }}
          >
            <AICardFrame state="pending" variant="embedded">
              <AICardBody dense>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, width: '100%', minWidth: 0 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, width: '100%', minWidth: 0 }}>
                    <span style={{ fontWeight: 600, minWidth: 0, overflowWrap: 'anywhere' }}>
                      {item.title}
                    </span>
                    <DSTag color="grey" size="sm">
                      {INSPECTOR_EVIDENCE_SOURCE_LABELS[item.sourceType]}
                    </DSTag>
                    {item.date ? (
                      <DSTag color="grey" size="sm">
                        {item.date}
                      </DSTag>
                    ) : null}
                  </div>
                  <p
                    className="aiwb-ds-paragraph"
                    style={{
                      whiteSpace: 'pre-wrap',
                      marginBottom: 0,
                      minWidth: 0,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {item.summary}
                  </p>
                  {item.excerpt ? (
                    <p
                      className="aiwb-ds-paragraph aiwb-ds-text--secondary"
                      style={{
                        whiteSpace: 'pre-wrap',
                        marginBottom: 0,
                        minWidth: 0,
                        overflowWrap: 'anywhere',
                      }}
                    >
                      {item.excerpt}
                    </p>
                  ) : null}
                </div>
              </AICardBody>
            </AICardFrame>
          </div>
        ))}
      </div>
    );
  }, [evidenceSearch.result]);

  const evidenceInspectorContent = useMemo(() => (
    <div className="aiwb-card-stack">
      {contextReads.length > 0 ? (
        <AICardFrame state="succeeded" variant="embedded" testId="ai-inspector-context-reads-card">
          <AICardHeader title={`已查阅 ${contextReads.length} 项本机记录`} hideBadge />
          <AICardBody dense>
            <ul
              className="aiwb-inspector-ctx-list"
              role="list"
              data-testid="ai-inspector-context-reads-list"
            >
              {contextReads.map((item) => {
                const timeText = formatReadTime(item.timestamp);
                return (
                  <li key={item.id} className="aiwb-inspector-ctx-item">
                    <div className="aiwb-inspector-ctx-item__top">
                      <span className="aiwb-inspector-ctx-item__label">{item.label}</span>
                      {timeText ? (
                        <span className="aiwb-inspector-ctx-item__time">{timeText}</span>
                      ) : null}
                    </div>
                    {item.detail ? (
                      <p className="aiwb-inspector-ctx-item__detail">{item.detail}</p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </AICardBody>
        </AICardFrame>
      ) : null}
      <AICardFrame state="pending" variant="embedded" testId="ai-inspector-evidence-search-card">
        <AICardHeader title="本地检索" hideBadge />
        <AICardBody>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, width: '100%', minWidth: 0 }}>
            <div className="aiwb-inspector-recall-row">
              <DSInput
                size="sm"
                aria-label="本地回看输入"
                value={evidenceSearch.query}
                onChange={(event) => {
                  const nextQuery = event.target.value;
                  if (!nextQuery.trim()) {
                    searchSeqRef.current += 1;
                    setEvidenceSearch({ query: nextQuery, result: null, searching: false, error: null });
                    return;
                  }
                  setEvidenceSearch((current) => ({ ...current, query: nextQuery }));
                }}
                onKeyDown={(event) => {
                  if (isImeComposingEvent(event)) {
                    return;
                  }
                  if (event.key !== 'Enter') {
                    return;
                  }
                  if (!evidenceSearch.query.trim() || evidenceSearch.searching) {
                    return;
                  }
                  event.preventDefault();
                  void handleEvidenceSearch();
                }}
                placeholder={RECALL_INPUT_PLACEHOLDER}
                disabled={evidenceSearch.searching}
              />
              {evidenceSearch.query ? (
                <DSGhostButton
                  size="sm"
                  data-testid="ai-inspector-evidence-clear"
                  aria-label="清空检索"
                  disabled={evidenceSearch.searching}
                  onClick={resetEvidenceSearch}
                >
                  清空
                </DSGhostButton>
              ) : null}
              <DSButton
                intent="themed"
                mode="primary"
                size="sm"
                onClick={() => {
                  void handleEvidenceSearch();
                }}
                disabled={!evidenceSearch.query.trim() || evidenceSearch.searching}
                loading={evidenceSearch.searching}
              >
                检索
              </DSButton>
            </div>

            {evidenceSearch.error ? (
              <AICardNotice tone="danger" role="alert">
                <div style={{ fontWeight: 600 }}>本地检索失败</div>
                <div>{evidenceSearch.error}</div>
              </AICardNotice>
            ) : null}

            {evidenceResultContent}
          </div>
        </AICardBody>
      </AICardFrame>
    </div>
  ), [
    contextReads,
    evidenceResultContent,
    evidenceSearch.error,
    evidenceSearch.query,
    evidenceSearch.searching,
    handleEvidenceSearch,
    resetEvidenceSearch,
  ]);

  const handleToggleWorkbench = useCallback(() => {
    if (chatInspectorOpen) {
      chatCloseInspector();
      return;
    }
    const normalizedTab = chatInspectorSelection?.tab === 'candidates'
      ? 'actions'
      : chatInspectorSelection?.tab;
    const targetTab = normalizedTab
      ?? (pendingAgentRunCount > 0 ? 'actions' : 'history');
    onBeforeOpenInspector?.();
    handleInspectorTabSelect(targetTab);
  }, [
    chatCloseInspector,
    chatInspectorOpen,
    chatInspectorSelection?.tab,
    handleInspectorTabSelect,
    onBeforeOpenInspector,
    pendingAgentRunCount,
  ]);

  return {
    candidateInspectorContent,
    mergedExecutionHistoryItems,
    historyInspectorContent,
    inspectorCitations,
    evidenceInspectorContent,
    resetEvidenceSearch,
    handleToggleWorkbench,
  };
}

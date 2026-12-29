import { useCallback, useMemo, useRef, useState } from 'react';
import {
  DSAlertCompat as Alert,
  DSButtonCompat as Button,
  DSCard as Card,
  DSInputCompat as Input,
  DSParagraph as Paragraph,
  DSSpace as Space,
  DSTagCompat as Tag,
  DSText as Text,
} from '../../../components/AIAssistant/dsPrimitives';
import type {
  AIInspectorSelection,
  AIInspectorTab,
} from '../../../components/AIAssistant/types';
import { getDB } from '../../../services/db';
import { toUserFriendlyErrorMessage } from '../../../shared/ai/userFacingCopy';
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
  pendingAgentRunCount: number;
  chatInspectorOpen: boolean;
  chatInspectorSelection: AIInspectorSelection | null;
  chatCloseInspector: () => void;
  handleInspectorTabSelect: (tab: AIInspectorTab) => void;
  onBeforeOpenInspector?: () => void;
  onUndoExecution: (executionId: string) => Promise<void>;
}

export function useAIAssistantInspectorContent({
  busyExecutionIds,
  chatBusy = false,
  incognito = false,
  persistedChatExecutions,
  chatMessages,
  chatExecutions,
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
    <Card title="执行记录" size="small">
      <Space orientation="vertical" size={10} style={{ width: '100%', minWidth: 0 }}>
        {mergedExecutionHistoryItems.map((item) => (
          <Space key={item.id} wrap style={{ justifyContent: 'space-between', width: '100%', minWidth: 0 }}>
            <Text style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{item.label}</Text>
            <Space size={6} style={{ flexShrink: 0 }}>
              {item.undoneAt ? (
                <Tag data-testid={`ai-inspector-history-undone-${item.id}`}>已撤销</Tag>
              ) : item.undoAvailable ? (
                <button
                  type="button"
                  className="aiwb-btn aiwb-btn--undo"
                  data-testid={`ai-inspector-history-undo-${item.id}`}
                  disabled={chatBusy || busyExecutionIds.has(item.id)}
                  onClick={() => {
                    void onUndoExecution(item.id);
                  }}
                >
                  撤销
                </button>
              ) : null}
              <Text type="secondary">{formatDateTimeLabel(item.executedAt)}</Text>
            </Space>
          </Space>
        ))}
      </Space>
    </Card>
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
      <Space orientation="vertical" size={10} style={{ width: '100%', minWidth: 0 }}>
        {evidenceSearch.result.items.map((item) => (
          <div
            key={item.id}
            data-testid={`ai-inspector-evidence-item-${item.id}`}
            style={{ minWidth: 0 }}
          >
            <Card size="small">
              <Space orientation="vertical" size={6} style={{ width: '100%', minWidth: 0 }}>
                <Space wrap style={{ width: '100%', minWidth: 0 }}>
                  <Text strong style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                    {item.title}
                  </Text>
                  <Tag>{INSPECTOR_EVIDENCE_SOURCE_LABELS[item.sourceType]}</Tag>
                  {item.date ? <Tag>{item.date}</Tag> : null}
                </Space>
                <Paragraph
                  style={{
                    whiteSpace: 'pre-wrap',
                    marginBottom: 0,
                    minWidth: 0,
                    overflowWrap: 'anywhere',
                  }}
                >
                  {item.summary}
                </Paragraph>
                {item.excerpt ? (
                  <Paragraph
                    type="secondary"
                    style={{
                      whiteSpace: 'pre-wrap',
                      marginBottom: 0,
                      minWidth: 0,
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {item.excerpt}
                  </Paragraph>
                ) : null}
              </Space>
            </Card>
          </div>
        ))}
      </Space>
    );
  }, [evidenceSearch.result]);

  const evidenceInspectorContent = useMemo(() => (
    <Card title="本地检索">
      <Space orientation="vertical" size={12} style={{ width: '100%' }}>
        <div className="aiwb-inspector-recall-row">
          <Input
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
              if (
                event.nativeEvent.isComposing
                || event.keyCode === 229
                || event.key === 'Process'
              ) {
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
            <button
              type="button"
              className="aiwb-btn aiwb-btn--undo"
              data-testid="ai-inspector-evidence-clear"
              aria-label="清空检索"
              disabled={evidenceSearch.searching}
              onClick={resetEvidenceSearch}
            >
              清空
            </button>
          ) : null}
          <Button
            type="primary"
            onClick={() => {
              void handleEvidenceSearch();
            }}
            disabled={!evidenceSearch.query.trim() || evidenceSearch.searching}
            loading={evidenceSearch.searching}
          >
            检索
          </Button>
        </div>

        {evidenceSearch.error ? (
          <Alert
            type="error"
            showIcon
            title="本地检索失败"
            description={evidenceSearch.error}
          />
        ) : null}

        {evidenceResultContent}
      </Space>
    </Card>
  ), [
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

import { useCallback, useMemo } from 'react';
import {
  DSAlertCompat as Alert,
  DSButtonCompat as Button,
  DSCard as Card,
  DSInputCompat as Input,
  DSParagraph as Paragraph,
  DSSpace as Space,
  DSTagCompat as Tag,
  DSText as Text,
  DSTextAreaCompat as TextArea,
} from '../../../components/AIAssistant/dsPrimitives';
import CandidateCards from '../../../components/AIAssistant/CandidateCards';
import type {
  AIInspectorSelection,
  AIInspectorTab,
} from '../../../components/AIAssistant/useAIChatController';
import type { AIAssistantAutoActionExecutionHistoryItem } from '../../../services/aiAssistantAutoActions';
import type { Habit, Task } from '../../../types';
import type {
  AIAssistantEntryContext,
  AIAssistantParsePayload,
  AIAssistantParseResult,
  AIActionExecution,
  AIActionProposal,
  AIChatMessage,
  AIChatPendingCandidateRef,
} from '../../../types/ai';
import {
  buildMergedExecutionHistoryItems,
  EVIDENCE_SOURCE_TYPE_LABELS,
  formatDateTimeLabel,
  getObjectIdentityId,
  MEMORY_KIND_LABELS,
  MEMORY_RISK_META,
  MEMORY_STATUS_META,
  PENDING_MEMORY_HINT,
  RECALL_CONFIDENCE_META,
  RECALL_DOMINANT_SOURCE_ALERT_META,
  RECALL_INPUT_PLACEHOLDER,
  type CandidateUiMeta,
} from '../utils/aiAssistantPageHelpers';
import type { useAIAssistantCandidateActions } from './useAIAssistantCandidateActions';
import type { useAIAssistantMemoryAndCoach } from './useAIAssistantMemoryAndCoach';

export interface UseAIAssistantInspectorContentOptions {
  parseResult: AIAssistantParseResult | null;
  entrySource?: AIAssistantEntryContext['source'];
  availableTasks: Task[];
  availableHabits: Habit[];
  effectiveActiveDate: string;
  candidateUiMeta: CandidateUiMeta;
  interactionBusy: boolean;
  isParsing: boolean;
  allowWellnessWrites: boolean;
  pendingActionKey: string | null;
  autoActionHistory: AIAssistantAutoActionExecutionHistoryItem[];
  persistedChatExecutions: AIActionExecution[];
  chatMessages: AIChatMessage[];
  chatProposals: AIActionProposal[];
  chatExecutions: AIActionExecution[];
  chatPendingCandidates: AIChatPendingCandidateRef[];
  chatInspectorOpen: boolean;
  chatInspectorSelection: AIInspectorSelection | null;
  chatCloseInspector: () => void;
  handleInspectorTabSelect: (tab: AIInspectorTab) => void;
  onUndoExecution: (executionId: string) => Promise<void>;
  candidateActions: ReturnType<typeof useAIAssistantCandidateActions>;
  memoryAndCoach: ReturnType<typeof useAIAssistantMemoryAndCoach>;
}

export function useAIAssistantInspectorContent({
  parseResult,
  entrySource,
  availableTasks,
  availableHabits,
  effectiveActiveDate,
  candidateUiMeta,
  interactionBusy,
  isParsing,
  allowWellnessWrites,
  pendingActionKey,
  autoActionHistory,
  persistedChatExecutions,
  chatMessages,
  chatProposals,
  chatExecutions,
  chatPendingCandidates,
  chatInspectorOpen,
  chatInspectorSelection,
  chatCloseInspector,
  handleInspectorTabSelect,
  onUndoExecution,
  candidateActions,
  memoryAndCoach,
}: UseAIAssistantInspectorContentOptions) {
  const {
    handleRetryParse,
    handleConfirmTask,
    handleTaskChange,
    handleDismissTask,
    handleConfirmTaskUpdate,
    handleTaskUpdateChange,
    handleDismissTaskUpdate,
    handleConfirmProjectProgress,
    handleProjectProgressChange,
    handleDismissProjectProgress,
    handleConfirmDailySummary,
    handleDailySummaryChange,
    handleDismissDailySummary,
    handleConfirmWeeklyReview,
    handleWeeklyReviewChange,
    handleDismissWeeklyReview,
    handleConfirmFocus,
    handleFocusChange,
    handleDismissFocus,
    handleConfirmSleep,
    handleSleepChange,
    handleDismissSleep,
    handleConfirmDiet,
    handleDietChange,
    handleDismissDiet,
    handleConfirmHabitRecord,
    handleHabitRecordChange,
    handleDismissHabitRecord,
    handleConfirmHabit,
    handleHabitChange,
    handleHabitInitialRecordChange,
    handleDismissHabit,
    handleConfirmWater,
    handleWaterChange,
    handleWaterIntakeChange,
    handleAddWaterIntake,
    handleRemoveWaterIntake,
    handleDismissWater,
  } = candidateActions;

  const {
    visibleMemoryCards,
    activeMemoryCards,
    pendingMemoryCards,
    archivedMemoryCards,
    visibleMemorySections,
    hasVisibleMemoryCards,
    memoryEdits,
    memoryFilter,
    setMemoryFilter,
    recallQuery,
    setRecallQuery,
    recallResult,
    recallError,
    isRecalling,
    recallMemoryEvidence,
    recallHistoryEvidence,
    recallSummary,
    removeMemoryEdit,
    handleSaveMemoryDraftAsPending,
    handleConfirmMemoryDraft,
    handleDismissMemoryDraft,
    handleMemoryEditChange,
    handleUpdateMemoryCard,
    handleStartMemoryEdit,
    handleActivateMemoryCard,
    handleArchiveMemoryCard,
    handleDeleteMemoryCard,
    handleRecallSearch,
  } = memoryAndCoach;

  const candidateInspectorContent = parseResult ? (
  <CandidateCards
    result={parseResult}
    entrySource={entrySource}
    availableTasks={availableTasks}
    availableHabits={availableHabits}
    activeDate={effectiveActiveDate}
    taskIds={candidateUiMeta.taskIds}
    taskUpdateIds={candidateUiMeta.taskUpdateIds}
    projectProgressIds={candidateUiMeta.projectProgressIds}
    focusIds={candidateUiMeta.focusIds}
    dietIds={candidateUiMeta.dietIds}
    habitRecordIds={candidateUiMeta.habitRecordIds}
    habitIds={candidateUiMeta.habitIds}
    waterIntakeIds={candidateUiMeta.waterIntakeIds}
    busy={interactionBusy}
    parsing={isParsing}
    wellnessWriteEnabled={allowWellnessWrites}
    pendingActionKey={pendingActionKey}
    onRetryParse={handleRetryParse}
    onConfirmTask={handleConfirmTask}
    onTaskChange={handleTaskChange}
    onDismissTask={handleDismissTask}
    onConfirmTaskUpdate={handleConfirmTaskUpdate}
    onTaskUpdateChange={handleTaskUpdateChange}
    onDismissTaskUpdate={handleDismissTaskUpdate}
    onConfirmProjectProgress={handleConfirmProjectProgress}
    onProjectProgressChange={handleProjectProgressChange}
    onDismissProjectProgress={handleDismissProjectProgress}
    onConfirmDailySummary={handleConfirmDailySummary}
    onDailySummaryChange={handleDailySummaryChange}
    onDismissDailySummary={handleDismissDailySummary}
    onConfirmWeeklyReview={handleConfirmWeeklyReview}
    onWeeklyReviewChange={handleWeeklyReviewChange}
    onDismissWeeklyReview={handleDismissWeeklyReview}
    onSaveMemoryDraftAsPending={handleSaveMemoryDraftAsPending}
    onConfirmMemoryDraft={handleConfirmMemoryDraft}
    onDismissMemoryDraft={handleDismissMemoryDraft}
    onConfirmFocus={handleConfirmFocus}
    onFocusChange={handleFocusChange}
    onDismissFocus={handleDismissFocus}
    onConfirmSleep={handleConfirmSleep}
    onSleepChange={handleSleepChange}
    onDismissSleep={handleDismissSleep}
    onConfirmDiet={handleConfirmDiet}
    onDietChange={handleDietChange}
    onDismissDiet={handleDismissDiet}
    onConfirmHabitRecord={handleConfirmHabitRecord}
    onHabitRecordChange={handleHabitRecordChange}
    onDismissHabitRecord={handleDismissHabitRecord}
    onConfirmHabit={handleConfirmHabit}
    onHabitChange={handleHabitChange}
    onHabitInitialRecordChange={handleHabitInitialRecordChange}
    onDismissHabit={handleDismissHabit}
    onConfirmWater={handleConfirmWater}
    onWaterChange={handleWaterChange}
    onWaterIntakeChange={handleWaterIntakeChange}
    onAddWaterIntake={handleAddWaterIntake}
    onRemoveWaterIntake={handleRemoveWaterIntake}
    onDismissWater={handleDismissWater}
  />
  ) : (
    <p className="ai-inspector-empty">暂无待确认候选，先在对话里描述要整理的内容。</p>
  );

  // 侧边栏#3：历史页签三来源合并（会话内存 + 本轮执行 + 持久化记录），按时间倒序去重。
  // 侧边栏#1：fromExecution 透传 undoneAt/undoAvailable（撤销徽章数据半边），
  // kind 按 execution.commandName 映射（集中规则表，缺省 task-status-update）。
  const mergedExecutionHistoryItems = useMemo(
    () => buildMergedExecutionHistoryItems(
      autoActionHistory,
      chatExecutions,
      persistedChatExecutions,
    ),
    [autoActionHistory, chatExecutions, persistedChatExecutions],
  );
  const historyInspectorContent = useMemo(() => (mergedExecutionHistoryItems.length > 0 ? (
          <Card title="执行记录" size="small">
  <Space orientation="vertical" size={10} style={{ width: '100%' }}>
    {mergedExecutionHistoryItems.map((item) => (
      <Space key={item.id} wrap style={{ justifyContent: 'space-between', width: '100%' }}>
        <Text>
          {item.source === 'chat' ? '【对话】' : '【解析】'}
          {item.label}
        </Text>
        <Space size={6}>
          {item.undoneAt ? (
            <Tag data-testid={`ai-inspector-history-undone-${item.id}`}>已撤销</Tag>
          ) : item.undoAvailable ? (
            <button
              type="button"
              className="aiwb-btn aiwb-btn--undo"
              data-testid={`ai-inspector-history-undo-${item.id}`}
              disabled={interactionBusy}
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
  )), [interactionBusy, mergedExecutionHistoryItems, onUndoExecution]);

  // 侧边栏#2 数据侧：从消息流聚合 citations 块（查看内容 chip / 联网搜索来源），
  // 传给 InspectorPanel 的依据页签做 citationId 通用证据定位。
  // 流式#2 引用稳定：按元素身份 WeakMap 键缓存，流式 flush 只改流式行 blocks 时
  // 键串不变 → 返回同一引用，确保 InspectorPanel memo 命中。
  const nextInspectorCitations = chatMessages.flatMap((message) =>
    message.blocks.flatMap((block) => (block.kind === 'citations' ? block.citations : [])));
  const inspectorCitationsKey = nextInspectorCitations
    .map((citation) => getObjectIdentityId(citation))
    .join(',');
  const inspectorCitations = useMemo(() => nextInspectorCitations, [inspectorCitationsKey]);

  // 候选快照索引（侧边栏#2 / 流式#2）：仅收集 candidate-set 块（blockId → payload），
  // selection.blockId 命中时候选页签渲染该消息轮次的只读候选快照。
  const nextCandidateSnapshots: Array<{ blockId: string; payload: AIAssistantParsePayload }> = [];
  chatMessages.forEach((message) => {
    message.blocks.forEach((block) => {
      if (block.kind === 'candidate-set') {
        nextCandidateSnapshots.push({ blockId: message.id, payload: block.payload });
      }
    });
  });
  const candidateSnapshotsKey = nextCandidateSnapshots
    .map((snapshot) => `${encodeURIComponent(snapshot.blockId)}:${getObjectIdentityId(snapshot.payload)}`)
    .join(',');
  const candidateSnapshots = useMemo(() => nextCandidateSnapshots, [candidateSnapshotsKey]);

  // 最新一轮候选消息 id：右栏据此区分「历史只读快照」与「最新一轮可编辑候选」。
  const latestCandidateBlockId = candidateSnapshots.length > 0
    ? candidateSnapshots[candidateSnapshots.length - 1].blockId
    : null;

  const evidenceInspectorContent = (
    <>
  <Card
    title="记忆中心"
    extra={(
      <Space size={8}>
        <Tag color={MEMORY_STATUS_META.active.color}>
          已确认 {activeMemoryCards.length}
        </Tag>
        <Tag color={MEMORY_STATUS_META.pending.color}>
          待确认 {pendingMemoryCards.length}
        </Tag>
        <Tag color={MEMORY_STATUS_META.archived.color}>
          已归档 {archivedMemoryCards.length}
        </Tag>
      </Space>
    )}
  >
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      {visibleMemoryCards.length === 0 ? (
        <Paragraph type="secondary" style={{ marginBottom: 0 }}>
          这里会显示已确认和待确认的长期记忆。
        </Paragraph>
      ) : null}
  
      {pendingMemoryCards.length > 0 ? (
        <Alert
          type="warning"
          showIcon
          title={PENDING_MEMORY_HINT}
          description="待确认内容只参与提醒，确认后才进入正式回看。"
        />
      ) : null}
  
      {visibleMemoryCards.length > 0 ? (
        <Space wrap>
          <Button
            type={memoryFilter === 'all' ? 'primary' : 'default'}
            onClick={() => setMemoryFilter('all')}
            disabled={interactionBusy}
          >
            查看全部
          </Button>
          <Button
            type={memoryFilter === 'pending' ? 'primary' : 'default'}
            onClick={() => setMemoryFilter('pending')}
            disabled={interactionBusy}
          >
            只看待确认
          </Button>
          <Button
            type={memoryFilter === 'active' ? 'primary' : 'default'}
            onClick={() => setMemoryFilter('active')}
            disabled={interactionBusy}
          >
            只看已确认
          </Button>
          <Button
            type={memoryFilter === 'archived' ? 'primary' : 'default'}
            onClick={() => setMemoryFilter('archived')}
            disabled={interactionBusy}
          >
            只看已归档
          </Button>
        </Space>
      ) : null}
  
      {!hasVisibleMemoryCards && visibleMemoryCards.length > 0 ? (
        <Paragraph type="secondary" style={{ marginBottom: 0 }}>
          当前筛选下没有可显示的记忆卡片。
        </Paragraph>
      ) : null}
  
      {visibleMemorySections.map((section) => (
        section.cards.length > 0 ? (
          <div key={section.title}>
            <Text strong>{section.title}</Text>
            <Space
              orientation="vertical"
              size={12}
              style={{ width: '100%', marginTop: 8 }}
            >
              {section.cards.map((card) => (
                <Card key={card.id} size="small">
                  <Space orientation="vertical" size={10} style={{ width: '100%' }}>
                    <Space wrap>
                      <Text strong>{card.title}</Text>
                      <Tag color={MEMORY_STATUS_META[card.status].color}>
                        {MEMORY_STATUS_META[card.status].label}
                      </Tag>
                      <Tag color="blue">{MEMORY_KIND_LABELS[card.kind]}</Tag>
                      <Tag color={MEMORY_RISK_META[card.riskLevel].color}>
                        {MEMORY_RISK_META[card.riskLevel].label}
                      </Tag>
                      <Tag>{Math.round(card.confidence * 100)}%</Tag>
                      <Tag>{`来源 ${card.sourceRefs.length} 条`}</Tag>
                      {card.lastConfirmedAt ? (
                        <Tag>{`确认于 ${formatDateTimeLabel(card.lastConfirmedAt)}`}</Tag>
                      ) : null}
                      {card.lastUsedAt ? (
                        <Tag>{`最近用于回看 ${formatDateTimeLabel(card.lastUsedAt)}`}</Tag>
                      ) : null}
                    </Space>
                    {memoryEdits[card.id] ? (
                      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        <Input
                          data-testid={`ai-memory-title-${card.id}`}
                          value={memoryEdits[card.id].title}
                          onChange={(event) => handleMemoryEditChange(card.id, { title: event.target.value })}
                          disabled={interactionBusy}
                          placeholder="记忆标题"
                        />
                        <TextArea
                          data-testid={`ai-memory-summary-${card.id}`}
                          value={memoryEdits[card.id].summary}
                          onChange={(event) => handleMemoryEditChange(card.id, { summary: event.target.value })}
                          disabled={interactionBusy}
                          rows={4}
                          placeholder="记忆说明"
                        />
                      </Space>
                    ) : (
                      <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                        {card.summary}
                      </Paragraph>
                    )}
                    {card.sourceRefs.length > 0 ? (
                      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        {card.sourceRefs.map((item, index) => (
                          <div key={`${card.id}:${item.sourceType}:${item.sourceId}:${index}`}>
                            <Space wrap>
                              <Text type="secondary">{item.label}</Text>
                              <Tag>{EVIDENCE_SOURCE_TYPE_LABELS[item.sourceType]}</Tag>
                              {item.date ? <Tag>{item.date}</Tag> : null}
                            </Space>
                            {item.excerpt ? (
                              <Paragraph type="secondary" style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                                片段：{item.excerpt}
                              </Paragraph>
                            ) : null}
                          </div>
                        ))}
                      </Space>
                    ) : null}
                    <Space wrap>
                      {memoryEdits[card.id] ? (
                        <>
                          <Button
                            type="primary"
                            onClick={() => handleUpdateMemoryCard(card.id)}
                            disabled={
                              interactionBusy
                              || !memoryEdits[card.id].title.trim()
                              || !memoryEdits[card.id].summary.trim()
                            }
                            loading={pendingActionKey === `memory-card:update:${card.id}`}
                          >
                            保存记忆
                          </Button>
                          <Button
                            onClick={() => removeMemoryEdit(card.id)}
                            disabled={interactionBusy}
                          >
                            取消编辑
                          </Button>
                        </>
                      ) : (
                        <>
                          <Button
                            aria-label="编辑记忆"
                            onClick={() => handleStartMemoryEdit(card)}
                            disabled={interactionBusy}
                          >
                            编辑记忆
                          </Button>
                          {card.status !== 'active' ? (
                            <Button
                              type="primary"
                              aria-label="确认为已记住"
                              onClick={() => handleActivateMemoryCard(card.id)}
                              disabled={interactionBusy}
                              loading={pendingActionKey === `memory-card:activate:${card.id}`}
                            >
                              确认为已记住
                            </Button>
                          ) : null}
                          {card.status !== 'archived' ? (
                            <Button
                              aria-label="归档"
                              onClick={() => handleArchiveMemoryCard(card.id)}
                              disabled={interactionBusy}
                              loading={pendingActionKey === `memory-card:archive:${card.id}`}
                            >
                              归档
                            </Button>
                          ) : null}
                          <Button
                            danger
                            aria-label="删除"
                            onClick={() => handleDeleteMemoryCard(card.id)}
                            disabled={interactionBusy}
                            loading={pendingActionKey === `memory-card:delete:${card.id}`}
                          >
                            删除
                          </Button>
                        </>
                      )}
                    </Space>
                  </Space>
                </Card>
              ))}
            </Space>
          </div>
        ) : null
      ))}
    </Space>
  </Card>

  <Card title="回看">
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      <Paragraph type="secondary" style={{ marginBottom: 0 }}>
        基于已确认记忆和近期记录做本地回看。
      </Paragraph>
      <div className="aiwb-inspector-recall-row">
        <Input
          aria-label="本地回看输入"
          value={recallQuery}
          onChange={(event) => setRecallQuery(event.target.value)}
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
            if (!recallQuery.trim() || interactionBusy || isRecalling) {
              return;
            }
            event.preventDefault();
            void handleRecallSearch();
          }}
          placeholder={RECALL_INPUT_PLACEHOLDER}
          disabled={interactionBusy || isRecalling}
        />
        <Button
          type="primary"
          onClick={handleRecallSearch}
          disabled={!recallQuery.trim() || interactionBusy || isRecalling}
          loading={isRecalling}
        >
          开始回看
        </Button>
      </div>
  
      {recallError ? (
        <Alert
          type="error"
          showIcon
          title="本地回看失败"
          description={recallError}
        />
      ) : null}
  
      {recallResult ? (
        <Space orientation="vertical" size={12} style={{ width: '100%' }}>
          {recallSummary ? (
            <Card size="small" title="回看可信度">
              <Space orientation="vertical" size={10} style={{ width: '100%' }}>
                <Space wrap>
                  <Tag color={RECALL_CONFIDENCE_META[recallSummary.confidence].color}>
                    {RECALL_CONFIDENCE_META[recallSummary.confidence].label}
                  </Tag>
                  <Tag>{recallSummary.dominantSourceLabel}</Tag>
                  <Tag>{`已确认记忆 ${recallSummary.confirmedMemoryCount} 条`}</Tag>
                  <Tag>{`历史记录 ${recallSummary.historyEvidenceCount} 条`}</Tag>
                  <Tag>{`来源引用 ${recallSummary.citationCount} 条`}</Tag>
                </Space>
                <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                  {recallSummary.rationale}
                </Paragraph>
                <Alert
                  type={RECALL_DOMINANT_SOURCE_ALERT_META[recallSummary.dominantSource].type}
                  showIcon
                  title={RECALL_DOMINANT_SOURCE_ALERT_META[recallSummary.dominantSource].message}
                  description={recallSummary.boundaryHint}
                />
              </Space>
            </Card>
          ) : null}
          <Card size="small">
            <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
              {recallResult.answer}
            </Paragraph>
          </Card>
  
          {recallResult.matchedEvidence.length > 0 ? (
            <Space orientation="vertical" size={10} style={{ width: '100%' }}>
              {recallMemoryEvidence.length > 0 ? (
                <div>
                  <Text strong>回看中的已确认记忆</Text>
                  <Space orientation="vertical" size={10} style={{ width: '100%', marginTop: 8 }}>
                    {recallMemoryEvidence.map((item) => (
                      <Card key={item.id} size="small">
                        <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                          <Space wrap>
                            <Text strong>{item.title}</Text>
                            <Tag color="green">{EVIDENCE_SOURCE_TYPE_LABELS[item.sourceType]}</Tag>
                            {item.date ? <Tag>{item.date}</Tag> : null}
                          </Space>
                          <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                            {item.summary}
                          </Paragraph>
                          {item.excerpt ? (
                            <Paragraph type="secondary" style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                              依据片段：{item.excerpt}
                            </Paragraph>
                          ) : null}
                        </Space>
                      </Card>
                    ))}
                  </Space>
                </div>
              ) : null}
  
              {recallHistoryEvidence.length > 0 ? (
                <div>
                  <Text strong>历史记录摘要</Text>
                  <Space orientation="vertical" size={10} style={{ width: '100%', marginTop: 8 }}>
                    {recallHistoryEvidence.map((item) => (
                      <Card key={item.id} size="small">
                        <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                          <Space wrap>
                            <Text strong>{`来源条目：${item.title}`}</Text>
                            <Tag>{EVIDENCE_SOURCE_TYPE_LABELS[item.sourceType]}</Tag>
                            {item.date ? <Tag>{item.date}</Tag> : null}
                          </Space>
                          <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                            {item.summary}
                          </Paragraph>
                          {item.excerpt ? (
                            <Paragraph type="secondary" style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                              依据片段：{item.excerpt}
                            </Paragraph>
                          ) : null}
                        </Space>
                      </Card>
                    ))}
                  </Space>
                </div>
              ) : null}
  
              {recallResult.citations.length > 0 ? (
                <Card size="small" title="来源引用">
                  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                    {recallResult.citations.map((citation, index) => (
                      <div key={citation.evidenceId}>
                        <Space wrap>
                          <Text strong>{`${index + 1}. ${citation.label}`}</Text>
                          <Tag>{EVIDENCE_SOURCE_TYPE_LABELS[citation.sourceType]}</Tag>
                          {citation.date ? <Tag>{citation.date}</Tag> : null}
                        </Space>
                        {citation.excerpt ? (
                          <Paragraph type="secondary" style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                            {citation.excerpt}
                          </Paragraph>
                        ) : null}
                      </div>
                    ))}
                  </Space>
                </Card>
              ) : null}
            </Space>
          ) : null}
        </Space>
      ) : null}
    </Space>
  </Card>
    </>
  );

  const linkageStatusLabel = (() => {
    const selection = chatInspectorSelection;
    if (!selection?.proposalId || selection.tab !== 'actions') {
      return null;
    }
    const proposal = chatProposals.find((item) => item.id === selection.proposalId);
    return proposal ? `已展开联动详情 · ${proposal.title}` : null;
  })();

  const pendingProposalCount = chatProposals.filter(
    (proposal) => proposal.status === 'pending',
  ).length;
  const pendingWorkbenchCount = pendingProposalCount + chatPendingCandidates.length;
  const isMemoryInspectorActive = chatInspectorOpen
    && chatInspectorSelection?.tab === 'evidence';

  const handleToggleMemoryCenter = () => {
    if (isMemoryInspectorActive) {
      chatCloseInspector();
      return;
    }
    handleInspectorTabSelect('evidence');
  };

  const handleToggleWorkbench = useCallback(() => {
    if (chatInspectorOpen) {
      chatCloseInspector();
      return;
    }
    const targetTab = chatInspectorSelection?.tab
      ?? (pendingProposalCount > 0 ? 'actions' : 'candidates');
    handleInspectorTabSelect(targetTab);
  }, [
    chatCloseInspector,
    chatInspectorOpen,
    chatInspectorSelection?.tab,
    handleInspectorTabSelect,
    pendingProposalCount,
  ]);

  return {
    candidateInspectorContent,
    mergedExecutionHistoryItems,
    historyInspectorContent,
    inspectorCitations,
    candidateSnapshots,
    latestCandidateBlockId,
    evidenceInspectorContent,
    linkageStatusLabel,
    pendingWorkbenchCount,
    isMemoryInspectorActive,
    handleToggleMemoryCenter,
    handleToggleWorkbench,
  };
}

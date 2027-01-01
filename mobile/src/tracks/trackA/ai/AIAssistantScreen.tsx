import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  PaperBadge,
  PaperButton,
  PaperCard,
  PaperIcon,
  PaperSurface,
  type PaperIconName,
} from '@/components/paper';
import {
  usePlatformAdapter,
  usePlatformSnapshot,
  type MobileCorrelationReport,
  type MobileEnergyBudget,
} from '@/contracts/MobilePlatformAdapter';
import type { AgentReasoningStep } from '@desktop-core/types/aiAgent';
import type {
  AgentPendingRunSummary,
  AgentRunResult,
  AgentToolTraceItem,
  AIChatMessage,
  AIChatSession,
  AISecretStatus,
} from '@/shared/desktopCore';
import { usePaperTheme } from '@/theme';
import { ApprovalFieldEditor } from './ApprovalFieldEditor';

type QuickModeId = 'record_breakdown' | 'energy_budget' | 'correlate' | 'reflection';

interface QuickModeOption {
  id: QuickModeId;
  label: string;
  icon: PaperIconName;
  promptHint?: string;
}

const QUICK_MODES: readonly QuickModeOption[] = [
  { id: 'record_breakdown', label: '记录拆解', icon: 'checklist', promptHint: '把今天要做的事拆成清晰任务' },
  { id: 'energy_budget', label: '精力预算', icon: 'bolt' },
  { id: 'correlate', label: '关联洞察', icon: 'line-chart' },
  { id: 'reflection', label: '复盘陪伴', icon: 'leaf', promptHint: '陪我回顾今天的推进节奏' },
];

interface RunMetaRecord {
  emotionLevel: AgentRunResult['emotionLevel'];
  replyText: string;
  reasoningSteps: AgentReasoningStep[];
  toolTrace: AgentToolTraceItem[];
}

interface UndoStateRecord {
  done?: boolean;
  conflictMessage?: string;
}

/**
 * 移动端 AI 智能体工作台。
 * 严格遵循纸面暖白 / 深色暖炭视觉语言，保留 M0 契约 testID：
 * `track-a-ai-screen` 与 `ai-demo-turn-btn`。
 */
export const AIAssistantScreen: React.FC = () => {
  const { tokens } = usePaperTheme();
  const adapter = usePlatformAdapter();
  const { data, refresh } = usePlatformSnapshot();
  const router = useRouter();

  const [activeSessionId, setActiveSessionId] = useState('demo-session-1');
  const [selectedMode, setSelectedMode] = useState<QuickModeId>('record_breakdown');
  const [composerText, setComposerText] = useState('');
  const [running, setRunning] = useState(false);
  const [submittingRunId, setSubmittingRunId] = useState<string | null>(null);
  const [streamText, setStreamText] = useState('');
  const [statusNotice, setStatusNotice] = useState<{ tone: 'info' | 'warn'; text: string } | null>(null);

  const [secretStatus, setSecretStatus] = useState<AISecretStatus | null>(null);
  const [pendingRuns, setPendingRuns] = useState<AgentPendingRunSummary[]>([]);
  const [runMetaByMsgId, setRunMetaByMsgId] = useState<Record<string, RunMetaRecord>>({});
  const [expandedTraceIds, setExpandedTraceIds] = useState<Record<string, boolean>>({});
  const [undoStates, setUndoStates] = useState<Record<string, UndoStateRecord>>({});
  const [localFallbackMessages, setLocalFallbackMessages] = useState<AIChatMessage[]>([]);
  const [crisisReply, setCrisisReply] = useState<string | null>(null);

  const [energyBudget, setEnergyBudget] = useState<MobileEnergyBudget | null>(null);
  const [correlationReport, setCorrelationReport] = useState<MobileCorrelationReport | null>(null);
  const [sessionModalVisible, setSessionModalVisible] = useState(false);

  const sessions = useMemo(
    () => (data?.aiChatSessions ?? []).filter((session) => !session.archivedAt),
    [data?.aiChatSessions],
  );

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      setActiveSessionId(sessions[0].id);
    }
  }, [activeSessionId, sessions]);

  const loadAuxState = useCallback(
    async (sessionId: string) => {
      const [pending, sec] = await Promise.all([
        adapter.ai.listPendingRuns(sessionId),
        adapter.secrets.getApiKeyStatus(),
      ]);
      setPendingRuns(pending);
      setSecretStatus(sec);
    },
    [adapter],
  );

  useEffect(() => {
    if (!data) {
      return;
    }
    void loadAuxState(activeSessionId);
    const unsubscribe = adapter.db.subscribe(() => {
      void loadAuxState(activeSessionId);
    });
    return unsubscribe;
  }, [activeSessionId, adapter, data, loadAuxState]);

  const activeMessages = useMemo(() => {
    const persisted = (data?.aiChatMessages ?? []).filter(
      (msg) => msg.sessionId === activeSessionId && !msg.clearedAt,
    );
    const seenIds = new Set(persisted.map((msg) => msg.id));
    const extras = localFallbackMessages.filter(
      (msg) => msg.sessionId === activeSessionId && !seenIds.has(msg.id),
    );
    return [...persisted, ...extras];
  }, [activeSessionId, data?.aiChatMessages, localFallbackMessages]);

  const showDemoBanner = adapter.isDemoSandbox || !secretStatus?.hasKey;

  const recordRunResult = useCallback(
    (result: AgentRunResult) => {
      if (result.emotionLevel === 'crisis') {
        setCrisisReply(result.replyText);
      } else {
        setCrisisReply(null);
      }

      const fallbackMsg: AIChatMessage = {
        id: result.assistantMessageId,
        sessionId: result.sessionId,
        role: 'assistant',
        text: result.replyText,
        blocks: [{ kind: 'text', text: result.replyText }],
        status: result.ok ? 'complete' : 'failed',
        createdAt: `${adapter.anchorDate}T12:00:00.000+08:00`,
        clearedAt: null,
      };
      setLocalFallbackMessages((prev) => [...prev, fallbackMsg]);

      setRunMetaByMsgId((prev) => ({
        ...prev,
        [result.assistantMessageId]: {
          emotionLevel: result.emotionLevel,
          replyText: result.replyText,
          reasoningSteps: result.reasoningSteps ?? (result.reasoning ? [{ step: 1, text: result.reasoning }] : []),
          toolTrace: result.toolTrace,
        },
      }));
    },
    [adapter.anchorDate],
  );

  const executeTurn = async (prompt: string, forceDemo: boolean) => {
    const trimmed = prompt.trim();
    if (!trimmed || running) {
      return;
    }

    setRunning(true);
    setStreamText('');
    setStatusNotice(null);

    try {
      const result = await adapter.ai.runTurn(
        {
          sessionId: activeSessionId,
          input: trimmed,
          activeDate: adapter.anchorDate,
          explicitSkill: selectedMode,
          demoMode: forceDemo || showDemoBanner,
        },
        (event) => {
          if (event.kind === 'text-delta') {
            setStreamText((prev) => prev + event.payload);
          } else if (event.kind === 'reset') {
            setStreamText('');
          } else if (event.kind === 'replace-final-reply') {
            setStreamText(event.payload);
          }
        },
      );
      recordRunResult(result);
      setComposerText('');
      await Promise.all([refresh(), loadAuxState(activeSessionId)]);
    } finally {
      setRunning(false);
      setStreamText('');
    }
  };

  const handleQuickModePress = async (mode: QuickModeOption) => {
    setSelectedMode(mode.id);
    setStatusNotice(null);
    if (mode.id === 'energy_budget') {
      const budget = await adapter.ai.getEnergyBudget(adapter.anchorDate);
      setEnergyBudget(budget);
      return;
    }
    if (mode.id === 'correlate') {
      const report = await adapter.ai.correlatePatterns(14);
      setCorrelationReport(report);
      return;
    }
    if (mode.promptHint && !composerText.trim()) {
      setComposerText(mode.promptHint);
    }
  };

  const handleApprovePending = async (input: {
    runId: string;
    approvedToolCallIds: string[];
    modifiedArgsByToolCallId: Record<string, Record<string, unknown>>;
  }) => {
    setSubmittingRunId(input.runId);
    setStatusNotice(null);
    try {
      const result = await adapter.ai.resumePending(input);
      recordRunResult(result);
      setStatusNotice({
        tone: result.ok ? 'info' : 'warn',
        text: result.replyText,
      });
      await Promise.all([refresh(), loadAuxState(activeSessionId)]);
    } finally {
      setSubmittingRunId(null);
    }
  };

  const handleRejectPending = async (runId: string, reason?: string) => {
    setSubmittingRunId(runId);
    try {
      const res = await adapter.ai.rejectPending(runId, reason);
      setStatusNotice({ tone: res.ok ? 'info' : 'warn', text: res.message });
      await Promise.all([refresh(), loadAuxState(activeSessionId)]);
    } finally {
      setSubmittingRunId(null);
    }
  };

  const handleUndo = async (undoToken: string, force = false) => {
    const res = await adapter.ai.undoAction(undoToken, force);
    if (res.conflict) {
      setUndoStates((prev) => ({
        ...prev,
        [undoToken]: {
          done: false,
          conflictMessage: res.conflictMessage ?? '检测到记录已被手动修改，确认后将强制撤回。',
        },
      }));
      return;
    }
    setUndoStates((prev) => ({
      ...prev,
      [undoToken]: { done: res.ok },
    }));
    setStatusNotice({
      tone: res.ok ? 'info' : 'warn',
      text: res.message,
    });
    await refresh();
  };

  const handleCreateSession = async () => {
    const nextIndex = sessions.length + 1;
    const nowIso = `${adapter.anchorDate}T12:00:00.000+08:00`;
    const newSession: AIChatSession = {
      id: `session-${adapter.anchorDate}-${nextIndex}`,
      title: `对话 ${nextIndex}`,
      source: 'ai-assistant',
      activeDate: adapter.anchorDate,
      createdAt: nowIso,
      updatedAt: nowIso,
      archivedAt: null,
    };
    await adapter.db.upsertEntity('aiChatSessions', newSession);
    setActiveSessionId(newSession.id);
    setSessionModalVisible(false);
    await refresh();
  };

  const toggleTrace = (messageId: string) => {
    setExpandedTraceIds((prev) => ({
      ...prev,
      [messageId]: !prev[messageId],
    }));
  };

  const activeSessionTitle =
    sessions.find((session) => session.id === activeSessionId)?.title ?? '今日对话';

  return (
    <PaperSurface testID="track-a-ai-screen">
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <View style={styles.topHeader}>
          <View style={styles.headerTitleCol}>
            <Text style={[styles.title, { color: tokens.text }]}>AI 助手</Text>
            <Text style={[styles.sessionName, { color: tokens.textTertiary }]}>
              {activeSessionTitle}
            </Text>
          </View>
          <View style={styles.headerActions}>
            <PaperButton
              label="会话"
              icon="history"
              variant="outline"
              onPress={() => setSessionModalVisible(true)}
              testID="ai-session-switcher-btn"
            />
            <PaperButton
              label="记忆"
              icon="memory-stack"
              variant="outline"
              onPress={() => router.push('/track-a/memory-center')}
              testID="ai-open-memory-btn"
            />
          </View>
        </View>

        <ScrollView contentContainerStyle={styles.scrollContent}>
          {showDemoBanner ? (
            <PaperCard subtle testID="ai-demo-banner" style={styles.bannerCard}>
              <View style={styles.bannerRow}>
                <View style={styles.bannerLeft}>
                  <PaperBadge label="演示模式" tone="accent" />
                </View>
                <PaperButton
                  label="运行演示拆解"
                  icon="sparkle"
                  variant="secondary"
                  disabled={running}
                  onPress={() => void executeTurn('今晚八点复习分布式系统一小时', true)}
                  testID="ai-demo-turn-btn"
                />
              </View>
            </PaperCard>
          ) : null}

          <View style={styles.modeStrip}>
            {QUICK_MODES.map((mode) => {
              const isActive = selectedMode === mode.id;
              return (
                <Pressable
                  key={mode.id}
                  testID={`ai-mode-${mode.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={mode.label}
                  onPress={() => void handleQuickModePress(mode)}
                  style={({ pressed }) => [
                    styles.modeChip,
                    {
                      backgroundColor: isActive ? tokens.surfaceSubtle : tokens.surface,
                      borderColor: isActive ? tokens.text : tokens.lineStrong,
                      borderRadius: tokens.radiusMd,
                      opacity: pressed ? 0.82 : 1,
                    },
                  ]}
                >
                  <PaperIcon
                    name={mode.icon}
                    size={16}
                    color={isActive ? tokens.text : tokens.textSecondary}
                  />
                  <Text
                    style={[
                      styles.modeChipLabel,
                      { color: isActive ? tokens.text : tokens.textSecondary },
                    ]}
                  >
                    {mode.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {crisisReply ? (
            <PaperCard
              testID="ai-crisis-card"
              style={{
                backgroundColor: tokens.dangerSoft,
                borderColor: tokens.danger,
              }}
            >
              <View style={styles.inlineHeader}>
                <PaperIcon name="warning" size={18} color={tokens.dangerStrong} />
                <Text style={[styles.cardTitle, { color: tokens.dangerStrong }]}>支持热线</Text>
              </View>
              <Text style={[styles.bodyText, { color: tokens.text }]}>{crisisReply}</Text>
              <Text style={[styles.helplineText, { color: tokens.dangerStrong }]}>
                心理援助热线：12356 · 24 小时希望热线：400-161-9995
              </Text>
            </PaperCard>
          ) : null}

          {energyBudget ? (
            <PaperCard testID="ai-energy-budget-card" style={styles.insightCard}>
              <View style={styles.inlineHeaderBetween}>
                <View style={styles.inlineHeader}>
                  <PaperIcon name="bolt" size={18} color={tokens.accentStrong} />
                  <Text style={[styles.cardTitle, { color: tokens.text }]}>精力预算</Text>
                </View>
                <PaperButton
                  label="收起"
                  icon="close"
                  variant="outline"
                  onPress={() => setEnergyBudget(null)}
                />
              </View>
              <Text style={[styles.metricHighlight, { color: tokens.text }]}>
                黄金时段 {energyBudget.peakWindowLabel} · 可深专注 {energyBudget.availableFocusMinutes} 分钟
              </Text>
              <Text style={[styles.metaLine, { color: tokens.textTertiary }]}>
                昨晚睡眠 {energyBudget.sleepHours !== null ? `${energyBudget.sleepHours} 小时` : '未记录'} · 课程 {energyBudget.courseMinutes} 分钟 · 建议 {energyBudget.recommendedDeepBlocks} 段专注
              </Text>
              <Text style={[styles.bodyText, { color: tokens.textSecondary }]}>
                {energyBudget.rationale}
              </Text>
            </PaperCard>
          ) : null}

          {correlationReport ? (
            <PaperCard testID="ai-correlation-card" style={styles.insightCard}>
              <View style={styles.inlineHeaderBetween}>
                <View style={styles.inlineHeader}>
                  <PaperIcon name="line-chart" size={18} color={tokens.accentStrong} />
                  <Text style={[styles.cardTitle, { color: tokens.text }]}>关联洞察</Text>
                </View>
                <PaperButton
                  label="收起"
                  icon="close"
                  variant="outline"
                  onPress={() => setCorrelationReport(null)}
                />
              </View>
              {correlationReport.eligible ? (
                correlationReport.metrics.map((metric, idx) => (
                  <View
                    key={metric.id}
                    style={[
                      styles.metricBlock,
                      idx > 0
                        ? { borderTopWidth: 1, borderTopColor: tokens.line, paddingTop: 10 }
                        : null,
                    ]}
                  >
                    <Text style={[styles.metricTitle, { color: tokens.text }]}>{metric.title}</Text>
                    <Text style={[styles.bodyText, { color: tokens.textSecondary }]}>
                      {metric.summary}
                    </Text>
                    <Text style={[styles.metaLine, { color: tokens.textTertiary }]}>
                      样本 {metric.sampleDays} 天 · 依据日期 {metric.evidenceDates.join('、')}
                    </Text>
                  </View>
                ))
              ) : (
                <Text style={[styles.bodyText, { color: tokens.textSecondary }]}>
                  {correlationReport.notice ??
                    `有效同日样本 ${correlationReport.validSampleDays} 天，满 ${correlationReport.minRequiredDays} 天后展示关联结论。`}
                </Text>
              )}
            </PaperCard>
          ) : null}

          {statusNotice ? (
            <View
              testID="ai-status-notice"
              style={[
                styles.noticeRow,
                {
                  backgroundColor:
                    statusNotice.tone === 'warn' ? tokens.warnSoft : tokens.surfaceSubtle,
                  borderColor: statusNotice.tone === 'warn' ? tokens.warn : tokens.line,
                  borderRadius: tokens.radiusMd,
                },
              ]}
            >
              <PaperIcon
                name={statusNotice.tone === 'warn' ? 'warning' : 'info'}
                size={16}
                color={statusNotice.tone === 'warn' ? tokens.warnStrong : tokens.textSecondary}
              />
              <Text
                style={[
                  styles.noticeText,
                  { color: statusNotice.tone === 'warn' ? tokens.warnStrong : tokens.text },
                ]}
              >
                {statusNotice.text}
              </Text>
            </View>
          ) : null}

          <View style={styles.messageList}>
            {activeMessages.map((msg) => {
              const isUser = msg.role === 'user';
              const meta = runMetaByMsgId[msg.id];
              const traceOpen = Boolean(expandedTraceIds[msg.id]);
              const hasTrace =
                Boolean(meta) &&
                ((meta?.toolTrace.length ?? 0) > 0 || (meta?.reasoningSteps.length ?? 0) > 0);
              const undoableTraces = (meta?.toolTrace ?? []).filter((t) => Boolean(t.undoToken));

              return (
                <View
                  key={msg.id}
                  testID={`ai-msg-${msg.id}`}
                  style={[
                    styles.messageBubble,
                    {
                      backgroundColor: isUser ? tokens.surfaceSubtle : tokens.surface,
                      borderColor: tokens.line,
                      borderRadius: tokens.radiusMd,
                    },
                  ]}
                >
                  <Text style={[styles.messageRole, { color: tokens.textTertiary }]}>
                    {isUser ? '我' : '青竹助手'}
                  </Text>
                  <Text style={[styles.bodyText, { color: tokens.text }]}>{msg.text}</Text>

                  {hasTrace ? (
                    <View style={styles.traceSection}>
                      <Pressable
                        testID={`ai-trace-toggle-${msg.id}`}
                        accessibilityRole="button"
                        accessibilityLabel="查看推理与工具过程"
                        onPress={() => toggleTrace(msg.id)}
                        style={({ pressed }) => [
                          styles.traceToggleBtn,
                          {
                            borderColor: tokens.lineStrong,
                            backgroundColor: tokens.surfaceSubtle,
                            borderRadius: tokens.radiusMd,
                            opacity: pressed ? 0.82 : 1,
                          },
                        ]}
                      >
                        <PaperIcon
                          name={traceOpen ? 'chevron-up' : 'chevron-down'}
                          size={16}
                          color={tokens.textSecondary}
                        />
                        <Text style={[styles.metaLine, { color: tokens.textSecondary }]}>
                          过程记录（{meta?.toolTrace.length ?? 0} 步）
                        </Text>
                      </Pressable>

                      {traceOpen ? (
                        <View
                          testID={`ai-trace-panel-${msg.id}`}
                          style={[
                            styles.tracePanel,
                            { borderTopWidth: 1, borderTopColor: tokens.line },
                          ]}
                        >
                          {(meta?.reasoningSteps ?? []).map((step) => (
                            <Text
                              key={`rs-${step.step}`}
                              style={[styles.metaLine, { color: tokens.textSecondary }]}
                            >
                              思考 {step.step}：{step.text}
                            </Text>
                          ))}
                          {(meta?.toolTrace ?? []).map((trace) => (
                            <Text
                              key={trace.toolCallId}
                              style={[styles.metaLine, { color: tokens.textSecondary }]}
                            >
                              {trace.toolName} · {trace.resultSummary ?? trace.argumentSummary}（
                              {trace.durationMs}ms）
                            </Text>
                          ))}
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {undoableTraces.map((trace) => {
                    const token = trace.undoToken ?? '';
                    const undoState = undoStates[token];
                    return (
                      <View
                        key={`undo-${token}`}
                        style={[
                          styles.undoRow,
                          { borderTopWidth: 1, borderTopColor: tokens.line },
                        ]}
                      >
                        <Text style={[styles.metaLine, { color: tokens.textSecondary, flex: 1 }]}>
                          {undoState?.conflictMessage ??
                            (undoState?.done
                              ? `已撤回：${trace.resultSummary ?? trace.toolName}`
                              : trace.resultSummary ?? `已执行：${trace.toolName}`)}
                        </Text>
                        {undoState?.conflictMessage ? (
                          <PaperButton
                            label="强制撤回"
                            icon="warning"
                            variant="danger"
                            onPress={() => void handleUndo(token, true)}
                            testID={`ai-undo-force-${token}`}
                          />
                        ) : undoState?.done ? null : (
                          <PaperButton
                            label="撤回"
                            icon="undo"
                            variant="outline"
                            onPress={() => void handleUndo(token, false)}
                            testID={`ai-undo-btn-${token}`}
                          />
                        )}
                      </View>
                    );
                  })}
                </View>
              );
            })}
          </View>

          {pendingRuns.map((pendingRun) => (
            <ApprovalFieldEditor
              key={pendingRun.runId}
              pendingRun={pendingRun}
              submitting={submittingRunId === pendingRun.runId}
              onApprove={handleApprovePending}
              onReject={handleRejectPending}
            />
          ))}

          {running ? (
            <PaperCard subtle testID="ai-streaming-card" style={styles.streamCard}>
              <View style={styles.inlineHeader}>
                <ActivityIndicator size="small" color={tokens.accent} />
                <Text style={[styles.metaLine, { color: tokens.textSecondary }]}>正在生成回复</Text>
              </View>
              {streamText ? (
                <Text style={[styles.bodyText, { color: tokens.text }]}>{streamText}</Text>
              ) : null}
            </PaperCard>
          ) : null}
        </ScrollView>

        <View
          style={[
            styles.composerBar,
            {
              backgroundColor: tokens.surface,
              borderTopColor: tokens.line,
            },
          ]}
        >
          <TextInput
            testID="ai-composer-input"
            accessibilityLabel="输入消息"
            value={composerText}
            onChangeText={setComposerText}
            placeholder="输入想法、任务或复盘问题"
            placeholderTextColor={tokens.textTertiary}
            multiline
            style={[
              styles.composerInput,
              {
                backgroundColor: tokens.bg,
                borderColor: tokens.lineStrong,
                borderRadius: tokens.radiusMd,
                color: tokens.text,
              },
            ]}
          />
          <PaperButton
            label="发送"
            icon="send"
            variant="primary"
            disabled={running || !composerText.trim()}
            onPress={() => void executeTurn(composerText, false)}
            testID="ai-send-btn"
          />
        </View>
      </KeyboardAvoidingView>

      <Modal
        visible={sessionModalVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setSessionModalVisible(false)}
      >
        <View style={styles.modalBackdrop} testID="ai-session-modal">
          <PaperCard style={styles.modalCard}>
            <View style={styles.inlineHeaderBetween}>
              <Text style={[styles.cardTitle, { color: tokens.text }]}>切换会话</Text>
              <PaperButton
                label="关闭"
                icon="close"
                variant="outline"
                onPress={() => setSessionModalVisible(false)}
                testID="ai-session-close-btn"
              />
            </View>
            <View style={styles.sessionList}>
              {sessions.map((session) => {
                const isCurrent = session.id === activeSessionId;
                return (
                  <Pressable
                    key={session.id}
                    testID={`ai-session-item-${session.id}`}
                    accessibilityRole="button"
                    accessibilityLabel={session.title}
                    onPress={() => {
                      setActiveSessionId(session.id);
                      setSessionModalVisible(false);
                    }}
                    style={({ pressed }) => [
                      styles.sessionRow,
                      {
                        backgroundColor: isCurrent ? tokens.surfaceSubtle : tokens.surface,
                        borderColor: isCurrent ? tokens.text : tokens.line,
                        borderRadius: tokens.radiusMd,
                        opacity: pressed ? 0.82 : 1,
                      },
                    ]}
                  >
                    <PaperIcon
                      name={isCurrent ? 'check-circle' : 'assistant'}
                      size={16}
                      color={isCurrent ? tokens.accentStrong : tokens.textSecondary}
                    />
                    <Text style={[styles.sessionRowTitle, { color: tokens.text }]}>
                      {session.title}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
            <PaperButton
              label="新建会话"
              icon="plus"
              variant="secondary"
              onPress={() => void handleCreateSession()}
              testID="ai-new-session-btn"
            />
          </PaperCard>
        </View>
      </Modal>
    </PaperSurface>
  );
};

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  topHeader: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerTitleCol: {
    flex: 1,
    gap: 2,
  },
  title: {
    fontSize: 22,
    fontWeight: '700',
  },
  sessionName: {
    fontSize: 12,
    fontWeight: '400',
  },
  headerActions: {
    flexDirection: 'row',
    gap: 8,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
    gap: 14,
  },
  bannerCard: {
    paddingVertical: 12,
  },
  bannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 10,
  },
  bannerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  modeStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  modeChip: {
    minHeight: 44,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  modeChipLabel: {
    fontSize: 13,
    fontWeight: '500',
  },
  inlineHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  inlineHeaderBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  insightCard: {
    gap: 8,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '600',
  },
  metricHighlight: {
    fontSize: 14,
    fontWeight: '600',
    lineHeight: 20,
  },
  metricBlock: {
    gap: 4,
  },
  metricTitle: {
    fontSize: 14,
    fontWeight: '600',
  },
  bodyText: {
    fontSize: 14,
    lineHeight: 21,
  },
  helplineText: {
    fontSize: 13,
    fontWeight: '600',
    lineHeight: 20,
    marginTop: 6,
  },
  metaLine: {
    fontSize: 12,
    lineHeight: 18,
  },
  noticeRow: {
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  noticeText: {
    fontSize: 13,
    lineHeight: 18,
    flex: 1,
  },
  messageList: {
    gap: 10,
  },
  messageBubble: {
    borderWidth: 1,
    padding: 14,
    gap: 8,
  },
  messageRole: {
    fontSize: 12,
    fontWeight: '500',
  },
  traceSection: {
    gap: 8,
    paddingTop: 4,
  },
  traceToggleBtn: {
    minHeight: 44,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
  },
  tracePanel: {
    paddingTop: 8,
    gap: 4,
  },
  undoRow: {
    paddingTop: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: 8,
  },
  streamCard: {
    gap: 8,
  },
  composerBar: {
    borderTopWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 8,
  },
  composerInput: {
    flex: 1,
    minHeight: 44,
    maxHeight: 112,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    lineHeight: 20,
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
    backgroundColor: 'rgba(22, 21, 19, 0.48)',
  },
  modalCard: {
    gap: 14,
  },
  sessionList: {
    gap: 8,
  },
  sessionRow: {
    minHeight: 44,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sessionRowTitle: {
    fontSize: 14,
    fontWeight: '500',
  },
});

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import {
  getDemoModeOverride,
  subscribeDemoModeOverride,
  subscribeSecretChange,
} from '../secretStatusBus';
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

const TOOL_LABELS: Readonly<Record<string, string>> = {
  'context.get_daily_snapshot': '读取今日概览',
  'records.query': '查询历史记录',
  'records.search_fulltext': '检索本地记录',
  'chat.search_history': '检索历史对话',
  'journal.read_range': '读取日记片段',
  'journal.appendDailySummary': '补充今日总结',
  'journal.replaceDay': '更新当日日记',
  'journal.update_meta': '更新日记标记',
  'task.create': '创建任务',
  'task.markStatus': '更新任务状态',
  'task.updateFields': '修改任务详情',
  'task.softDelete': '删除任务',
  'task.restore': '恢复任务',
  'taskOccurrence.upsert': '更新重复任务',
  'taskProgress.set_status': '更新阶段状态',
  'taskProgress.soft_delete': '撤销进度记录',
  'tasks.batch_reschedule': '批量改期任务',
  'tasks.batch_update': '批量更新任务',
  'progress.log': '记录项目进度',
  'habit.create': '创建习惯',
  'habit.update': '更新习惯',
  'habit.checkIn': '习惯打卡',
  'habit.archive': '归档习惯',
  'habitRecord.soft_delete': '删除打卡记录',
  'focusLog.create': '记录专注时长',
  'focusLog.replace': '修改专注记录',
  'focusLog.delete': '删除专注记录',
  'focusLog.restore': '恢复专注记录',
  'focus.get_live_snapshot': '读取当前专注',
  'focus.start': '开始专注',
  'focus.pause': '暂停专注',
  'focus.resume': '继续专注',
  'focus.stop': '结束专注',
  'focus.set_idle_preview': '调整专注预览',
  'focus.floating_control': '切换悬浮计时',
  'sleep.upsert': '记录睡眠',
  'sleep.batch_upsert': '批量记录睡眠',
  'sleep.softDelete': '删除睡眠记录',
  'diet.create': '记录饮食',
  'diet.update': '修改饮食记录',
  'diet.softDelete': '删除饮食记录',
  'dietFavorite.upsert': '保存常用餐食',
  'dietFavorite.soft_delete': '删除常用餐食',
  'dietFavorites.list': '读取常用餐食',
  'water.setAmount': '记录饮水',
  'water.set_goal': '调整饮水目标',
  'water.softDeleteIntake': '删除饮水记录',
  'water.restore_intake': '恢复饮水记录',
  'countdown.upsert': '保存倒数日',
  'countdown.softDelete': '删除倒数日',
  'course.upsert': '保存课程',
  'course.softDelete': '删除课程',
  'course.setException': '调整单节课程',
  'courseException.soft_delete': '恢复原定课程',
  'semester.upsert': '保存学期',
  'semester.soft_delete': '删除学期',
  'weeklyReview.append': '补充周复盘',
  'weeklyReview.replace': '更新周复盘',
  'weeklyReview.softDelete': '删除周复盘',
  'reflectionLetter.list': '读取周信',
  'reflectionLetters.list': '读取周信',
  'reflectionLetter.generate_or_save': '保存周信',
  'reflectionLetter.act': '处理周信建议',
  'reflectionLetter.soft_delete': '删除周信',
  'notes.list_tree': '浏览笔记目录',
  'notes.search': '检索笔记',
  'notes.read': '读取笔记',
  'notes.create_note': '新建笔记',
  'notes.update_note': '更新笔记',
  'notes.append_to_note': '追加笔记内容',
  'notes.create_dir': '新建笔记文件夹',
  'notes.rename': '重命名笔记',
  'notes.move': '移动笔记',
  'notes.soft_delete': '删除笔记',
  'notes.restore': '恢复笔记',
  'notes.meta_get': '读取笔记标签',
  'notes.meta_set': '更新笔记标签',
  'memory.search': '检索长期记忆',
  'memory.list_commitments': '读取跟进约定',
  'memory.save_fact': '记住事实',
  'memory.save_commitment': '记录跟进约定',
  'memory.update': '更新记忆',
  'memory.forget': '遗忘记忆',
  'memory.consolidate': '整理记忆',
  'memory.audit_list': '查看记忆变更',
  'profile.get': '读取个人画像',
  'profile.propose_update': '建议更新画像',
  'patterns.correlate': '分析关联规律',
  'planning.get_energy_budget': '测算精力预算',
  'summary.get_export_payload': '准备总结数据',
  'summary.export_image': '导出总结长图',
  'settings.get_public': '读取偏好设置',
  'settings.update_public': '更新偏好设置',
  'web.search': '联网检索',
};

function formatToolLabel(toolName: string): string {
  return TOOL_LABELS[toolName] ?? '助手操作';
}

function buildNewSession(nextIndex: number, activeDate: string): AIChatSession {
  const nowIso = new Date().toISOString();
  const suffix = Math.random().toString(36).slice(2, 8);
  return {
    id: `session-${Date.now()}-${suffix}`,
    title: `对话 ${nextIndex}`,
    source: 'ai-assistant',
    activeDate,
    createdAt: nowIso,
    updatedAt: nowIso,
    archivedAt: null,
  };
}

function mergeUniqueMessages(
  existing: readonly AIChatMessage[],
  incoming: readonly AIChatMessage[],
): AIChatMessage[] {
  const result: AIChatMessage[] = [];
  const indexById = new Map<string, number>();

  for (const msg of [...existing, ...incoming]) {
    const prevIdx = indexById.get(msg.id);
    if (prevIdx !== undefined) {
      result[prevIdx] = msg;
    } else {
      indexById.set(msg.id, result.length);
      result.push(msg);
    }
  }
  return result;
}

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

  const isMountedRef = useRef(true);
  const requestSeqRef = useRef(0);
  const dbEpochRef = useRef(0);
  const energyReqSeqRef = useRef(0);
  const correlateReqSeqRef = useRef(0);
  const activeSessionIdRef = useRef('demo-session-1');
  const undoingTokensRef = useRef<Set<string>>(new Set());
  const runningRef = useRef(false);
  const submittingRunRef = useRef(false);
  const creatingSessionRef = useRef(false);

  const [activeSessionId, setActiveSessionId] = useState('demo-session-1');
  const [selectedMode, setSelectedMode] = useState<QuickModeId>('record_breakdown');
  const [composerText, setComposerText] = useState('');
  const [running, setRunning] = useState(false);
  const [runningSessionId, setRunningSessionId] = useState<string | null>(null);
  const [submittingRunId, setSubmittingRunId] = useState<string | null>(null);
  const [creatingSession, setCreatingSession] = useState(false);
  const [streamText, setStreamText] = useState('');
  const [statusNotice, setStatusNotice] = useState<{ tone: 'info' | 'warn'; text: string } | null>(null);

  const [secretStatus, setSecretStatus] = useState<AISecretStatus | null>(null);
  const [demoOverride, setDemoOverride] = useState<boolean>(() => getDemoModeOverride());
  const [pendingRuns, setPendingRuns] = useState<AgentPendingRunSummary[]>([]);
  const [runMetaByMsgId, setRunMetaByMsgId] = useState<Record<string, RunMetaRecord>>({});
  const [expandedTraceIds, setExpandedTraceIds] = useState<Record<string, boolean>>({});
  const [undoStates, setUndoStates] = useState<Record<string, UndoStateRecord>>({});
  const [undoingTokens, setUndoingTokens] = useState<Record<string, boolean>>({});
  const [localFallbackMessages, setLocalFallbackMessages] = useState<AIChatMessage[]>([]);
  const [crisisReply, setCrisisReply] = useState<{ sessionId: string; text: string } | null>(null);

  const [energyBudget, setEnergyBudget] = useState<MobileEnergyBudget | null>(null);
  const [correlationReport, setCorrelationReport] = useState<MobileCorrelationReport | null>(null);
  const [sessionModalVisible, setSessionModalVisible] = useState(false);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    activeSessionIdRef.current = activeSessionId;
  }, [activeSessionId]);

  const sessions = useMemo(
    () => (data?.aiChatSessions ?? []).filter((session) => !session.archivedAt),
    [data?.aiChatSessions],
  );

  useEffect(() => {
    if (sessions.length > 0 && !sessions.some((s) => s.id === activeSessionId)) {
      activeSessionIdRef.current = sessions[0].id;
      setActiveSessionId(sessions[0].id);
    }
  }, [activeSessionId, sessions]);

  const loadAuxState = useCallback(
    async (sessionId: string) => {
      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      try {
        const [pending, sec] = await Promise.all([
          adapter.ai.listPendingRuns(sessionId),
          adapter.secrets.getApiKeyStatus(),
        ]);
        if (!isMountedRef.current || requestSeqRef.current !== seq) {
          return;
        }
        setPendingRuns(pending);
        setSecretStatus(sec);
      } catch {
        if (isMountedRef.current && requestSeqRef.current === seq) {
          setStatusNotice({ tone: 'warn', text: '读取助手状态失败，请稍后重试' });
        }
      }
    },
    [adapter],
  );

  useEffect(() => {
    void loadAuxState(activeSessionId);
    const unsubDb = adapter.db.subscribe((event) => {
      if (event.collection === 'all') {
        dbEpochRef.current += 1;
        energyReqSeqRef.current += 1;
        correlateReqSeqRef.current += 1;
        creatingSessionRef.current = false;
        setCreatingSession(false);
        runningRef.current = false;
        setRunning(false);
        setRunningSessionId(null);
        setStreamText('');
        submittingRunRef.current = false;
        setSubmittingRunId(null);
        setLocalFallbackMessages([]);
        setCrisisReply(null);
        setUndoStates({});
        setPendingRuns([]);
        setRunMetaByMsgId({});
        setExpandedTraceIds({});
        undoingTokensRef.current.clear();
        setUndoingTokens({});
        setEnergyBudget(null);
        setCorrelationReport(null);
        setStatusNotice(null);
      }
      void loadAuxState(activeSessionIdRef.current);
    });
    const unsubSecret = subscribeSecretChange(() => {
      void loadAuxState(activeSessionIdRef.current);
    });
    const unsubDemo = subscribeDemoModeOverride(() => {
      setDemoOverride(getDemoModeOverride());
    });
    return () => {
      unsubDb();
      unsubSecret();
      unsubDemo();
    };
  }, [activeSessionId, adapter, loadAuxState]);

  const activeMessages = useMemo(() => {
    const persisted = (data?.aiChatMessages ?? []).filter(
      (msg) => msg.sessionId === activeSessionId && !msg.clearedAt,
    );
    const extras = localFallbackMessages.filter(
      (msg) => msg.sessionId === activeSessionId && !msg.clearedAt,
    );
    return mergeUniqueMessages(persisted, extras);
  }, [activeSessionId, data?.aiChatMessages, localFallbackMessages]);

  const visiblePendingRuns = useMemo(
    () => pendingRuns.filter((run) => run.sessionId === activeSessionId),
    [pendingRuns, activeSessionId],
  );

  const showDemoBanner = !secretStatus?.hasKey || demoOverride;

  const recordRunResult = useCallback(
    async (
      result: AgentRunResult,
      options?: { isResumed?: boolean; incognito?: boolean; expectedEpoch?: number },
    ) => {
      const isStale = () =>
        options?.expectedEpoch !== undefined && options.expectedEpoch !== dbEpochRef.current;

      if (isStale()) {
        return;
      }

      if (isMountedRef.current) {
        if (result.emotionLevel === 'crisis') {
          setCrisisReply({ sessionId: result.sessionId, text: result.replyText });
        } else {
          setCrisisReply((prev) => (prev?.sessionId === result.sessionId ? null : prev));
        }
      }

      const assistantMsgId = options?.isResumed
        ? `msg-${result.runId}-resumed`
        : result.assistantMessageId;

      const assistantMsg: AIChatMessage = {
        id: assistantMsgId,
        sessionId: result.sessionId,
        role: 'assistant',
        text: result.replyText,
        blocks: [{ kind: 'text', text: result.replyText }],
        status: result.ok ? 'complete' : 'failed',
        createdAt: new Date().toISOString(),
        clearedAt: null,
      };

      if (!options?.incognito) {
        await adapter.db.upsertEntity('aiChatMessages', assistantMsg);
      }

      if (!isMountedRef.current || isStale()) {
        return;
      }

      setLocalFallbackMessages((prev) => mergeUniqueMessages(prev, [assistantMsg]));
      setRunMetaByMsgId((prev) => ({
        ...prev,
        [assistantMsgId]: {
          emotionLevel: result.emotionLevel,
          replyText: result.replyText,
          reasoningSteps:
            result.reasoningSteps ?? (result.reasoning ? [{ step: 1, text: result.reasoning }] : []),
          toolTrace: result.toolTrace,
        },
      }));
    },
    [adapter],
  );

  const executeTurn = async (prompt: string, forceDemo: boolean, fromComposer: boolean) => {
    const trimmed = prompt.trim();
    if (!trimmed || runningRef.current) {
      return;
    }

    const incognito = false;
    const epoch = dbEpochRef.current;
    let targetSessionId = activeSessionId;
    runningRef.current = true;
    setRunning(true);
    setRunningSessionId(targetSessionId);
    setStreamText('');
    setStatusNotice(null);

    try {
      const latestSecret = await adapter.secrets.getApiKeyStatus();
      if (epoch !== dbEpochRef.current) {
        return;
      }
      if (isMountedRef.current) {
        setSecretStatus(latestSecret);
      }
      const useDemoMode = forceDemo || !latestSecret.hasKey || getDemoModeOverride();

      if (adapter.mode !== 'mock') {
        if (!incognito) {
          const snap = await adapter.db.getSnapshot();
          if (epoch !== dbEpochRef.current) {
            return;
          }
          const persistedActiveSessions = (snap.aiChatSessions ?? []).filter(
            (s) => !s.archivedAt,
          );
          if (!persistedActiveSessions.some((s) => s.id === targetSessionId)) {
            if (persistedActiveSessions.length > 0) {
              targetSessionId = persistedActiveSessions[0].id;
              activeSessionIdRef.current = targetSessionId;
              if (isMountedRef.current) {
                setActiveSessionId(targetSessionId);
                setRunningSessionId(targetSessionId);
              }
            } else {
              const nowIso = new Date().toISOString();
              await adapter.db.upsertEntity('aiChatSessions', {
                id: targetSessionId,
                title: '今日对话',
                source: 'ai-assistant',
                activeDate: adapter.anchorDate,
                createdAt: nowIso,
                updatedAt: nowIso,
                archivedAt: null,
              });
              if (epoch !== dbEpochRef.current) {
                return;
              }
            }
          }
        }
        const userMsg: AIChatMessage = {
          id: `msg-user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          sessionId: targetSessionId,
          role: 'user',
          text: trimmed,
          blocks: [{ kind: 'text', text: trimmed }],
          status: 'complete',
          createdAt: new Date().toISOString(),
          clearedAt: null,
        };
        if (!incognito) {
          await adapter.db.upsertEntity('aiChatMessages', userMsg);
          if (epoch !== dbEpochRef.current) {
            return;
          }
        }
        if (isMountedRef.current && epoch === dbEpochRef.current) {
          setLocalFallbackMessages((prev) => mergeUniqueMessages(prev, [userMsg]));
        }
      }

      const result = await adapter.ai.runTurn(
        {
          sessionId: targetSessionId,
          input: trimmed,
          activeDate: adapter.anchorDate,
          explicitSkill: selectedMode,
          demoMode: useDemoMode,
          incognito,
        },
        (event) => {
          if (
            !isMountedRef.current ||
            epoch !== dbEpochRef.current ||
            activeSessionIdRef.current !== targetSessionId
          ) {
            return;
          }
          if (event.kind === 'text-delta') {
            setStreamText((prev) => prev + event.payload);
          } else if (event.kind === 'reset') {
            setStreamText('');
          } else if (event.kind === 'replace-final-reply') {
            setStreamText(event.payload);
          }
        },
      );
      if (epoch !== dbEpochRef.current) {
        return;
      }
      await recordRunResult(result, { incognito, expectedEpoch: epoch });
      if (epoch !== dbEpochRef.current) {
        return;
      }
      if (isMountedRef.current && result.ok && fromComposer) {
        setComposerText((prev) => (prev === prompt ? '' : prev));
      }
      await Promise.all([refresh(), loadAuxState(activeSessionIdRef.current)]);
    } catch {
      if (isMountedRef.current && epoch === dbEpochRef.current) {
        setStatusNotice({ tone: 'warn', text: '助手回复失败，请检查网络或密钥设置后重试' });
      }
    } finally {
      if (epoch === dbEpochRef.current) {
        runningRef.current = false;
        if (isMountedRef.current) {
          setRunning(false);
          setRunningSessionId(null);
          setStreamText('');
        }
      }
    }
  };

  const handleQuickModePress = async (mode: QuickModeOption) => {
    setSelectedMode(mode.id);
    setStatusNotice(null);
    const epoch = dbEpochRef.current;
    if (mode.id === 'energy_budget') {
      const reqSeq = energyReqSeqRef.current + 1;
      energyReqSeqRef.current = reqSeq;
      try {
        const budget = await adapter.ai.getEnergyBudget(adapter.anchorDate);
        if (
          isMountedRef.current &&
          epoch === dbEpochRef.current &&
          reqSeq === energyReqSeqRef.current
        ) {
          setEnergyBudget(budget);
        }
      } catch {
        if (
          isMountedRef.current &&
          epoch === dbEpochRef.current &&
          reqSeq === energyReqSeqRef.current
        ) {
          setStatusNotice({ tone: 'warn', text: '读取分析卡片失败，请稍后重试' });
        }
      }
      return;
    }
    if (mode.id === 'correlate') {
      const reqSeq = correlateReqSeqRef.current + 1;
      correlateReqSeqRef.current = reqSeq;
      try {
        const report = await adapter.ai.correlatePatterns(14);
        if (
          isMountedRef.current &&
          epoch === dbEpochRef.current &&
          reqSeq === correlateReqSeqRef.current
        ) {
          setCorrelationReport(report);
        }
      } catch {
        if (
          isMountedRef.current &&
          epoch === dbEpochRef.current &&
          reqSeq === correlateReqSeqRef.current
        ) {
          setStatusNotice({ tone: 'warn', text: '读取分析卡片失败，请稍后重试' });
        }
      }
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
    if (submittingRunRef.current) {
      return;
    }
    const epoch = dbEpochRef.current;
    submittingRunRef.current = true;
    setSubmittingRunId(input.runId);
    setStatusNotice(null);
    try {
      const result = await adapter.ai.resumePending(input);
      if (epoch !== dbEpochRef.current) {
        return;
      }
      if (result.ok && Boolean(result.sessionId)) {
        await recordRunResult(result, { isResumed: true, expectedEpoch: epoch });
      }
      if (epoch !== dbEpochRef.current) {
        return;
      }
      if (isMountedRef.current && !result.ok) {
        setStatusNotice({ tone: 'warn', text: result.replyText });
      } else if (isMountedRef.current && result.committedMutations) {
        setStatusNotice({ tone: 'info', text: '已执行确认写入' });
      }
      await Promise.all([refresh(), loadAuxState(activeSessionIdRef.current)]);
    } catch {
      if (isMountedRef.current && epoch === dbEpochRef.current) {
        setStatusNotice({ tone: 'warn', text: '执行确认操作失败，请稍后重试' });
      }
    } finally {
      if (epoch === dbEpochRef.current) {
        submittingRunRef.current = false;
        if (isMountedRef.current) {
          setSubmittingRunId(null);
        }
      }
    }
  };

  const handleRejectPending = async (runId: string, reason?: string) => {
    if (submittingRunRef.current) {
      return;
    }
    const epoch = dbEpochRef.current;
    submittingRunRef.current = true;
    setSubmittingRunId(runId);
    try {
      const res = await adapter.ai.rejectPending(runId, reason);
      if (epoch !== dbEpochRef.current) {
        return;
      }
      if (isMountedRef.current) {
        setStatusNotice({ tone: res.ok ? 'info' : 'warn', text: res.message });
      }
      await Promise.all([refresh(), loadAuxState(activeSessionIdRef.current)]);
    } catch {
      if (isMountedRef.current && epoch === dbEpochRef.current) {
        setStatusNotice({ tone: 'warn', text: '取消待确认操作失败，请稍后重试' });
      }
    } finally {
      if (epoch === dbEpochRef.current) {
        submittingRunRef.current = false;
        if (isMountedRef.current) {
          setSubmittingRunId(null);
        }
      }
    }
  };

  const handleUndo = async (undoToken: string, force = false) => {
    if (!undoToken || undoingTokensRef.current.has(undoToken) || undoStates[undoToken]?.done) {
      return;
    }
    const epoch = dbEpochRef.current;
    undoingTokensRef.current.add(undoToken);
    setUndoingTokens((prev) => ({ ...prev, [undoToken]: true }));
    try {
      const res = await adapter.ai.undoAction(undoToken, force);
      if (!isMountedRef.current || epoch !== dbEpochRef.current) {
        return;
      }
      if (res.conflict) {
        setUndoStates((prev) => {
          if (prev[undoToken]?.done) {
            return prev;
          }
          return {
            ...prev,
            [undoToken]: {
              done: false,
              conflictMessage: res.conflictMessage ?? '检测到记录已被手动修改，确认后将强制撤回',
            },
          };
        });
        return;
      }
      setUndoStates((prev) => ({
        ...prev,
        [undoToken]: {
          done: prev[undoToken]?.done ? true : res.ok,
        },
      }));
      setStatusNotice({
        tone: res.ok ? 'info' : 'warn',
        text: res.message,
      });
      await refresh();
    } catch {
      if (isMountedRef.current && epoch === dbEpochRef.current) {
        setStatusNotice({ tone: 'warn', text: '撤回操作失败，请稍后重试' });
      }
    } finally {
      if (epoch === dbEpochRef.current) {
        undoingTokensRef.current.delete(undoToken);
        if (isMountedRef.current) {
          setUndoingTokens((prev) => {
            if (!prev[undoToken]) {
              return prev;
            }
            const next = { ...prev };
            delete next[undoToken];
            return next;
          });
        }
      }
    }
  };

  const switchSession = (nextSessionId: string) => {
    activeSessionIdRef.current = nextSessionId;
    setActiveSessionId(nextSessionId);
    setPendingRuns([]);
    setCrisisReply(null);
    setStatusNotice(null);
    setSessionModalVisible(false);
  };

  const handleCreateSession = async () => {
    if (creatingSessionRef.current) {
      return;
    }
    const epoch = dbEpochRef.current;
    creatingSessionRef.current = true;
    setCreatingSession(true);
    try {
      const newSession = buildNewSession(sessions.length + 1, adapter.anchorDate);
      await adapter.db.upsertEntity('aiChatSessions', newSession);
      if (epoch !== dbEpochRef.current) {
        return;
      }
      await refresh();
      if (!isMountedRef.current || epoch !== dbEpochRef.current) {
        return;
      }
      switchSession(newSession.id);
    } catch {
      if (isMountedRef.current && epoch === dbEpochRef.current) {
        setStatusNotice({ tone: 'warn', text: '新建会话失败，请稍后重试' });
      }
    } finally {
      if (epoch === dbEpochRef.current) {
        creatingSessionRef.current = false;
        if (isMountedRef.current) {
          setCreatingSession(false);
        }
      }
    }
  };

  const toggleTrace = (messageId: string) => {
    setExpandedTraceIds((prev) => ({
      ...prev,
      [messageId]: !prev[messageId],
    }));
  };

  const activeSessionTitle =
    sessions.find((session) => session.id === activeSessionId)?.title ?? '今日对话';

  const composerIsPrimary = visiblePendingRuns.length === 0 && composerText.trim().length > 0;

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
              disabled={running || submittingRunId !== null}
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

        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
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
                  onPress={() => void executeTurn('今晚八点复习分布式系统一小时', true, false)}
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

          {crisisReply && crisisReply.sessionId === activeSessionId ? (
            <PaperCard
              testID="ai-crisis-card"
              style={{
                backgroundColor: tokens.dangerSoft,
                borderColor: tokens.danger,
                gap: 8,
              }}
            >
              <View style={styles.inlineHeader}>
                <PaperIcon name="warning" size={18} color={tokens.dangerStrong} />
                <Text style={[styles.cardTitle, { color: tokens.dangerStrong }]}>支持热线</Text>
              </View>
              <Text style={[styles.bodyText, { color: tokens.text }]}>{crisisReply.text}</Text>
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
                  onPress={() => {
                    energyReqSeqRef.current += 1;
                    setEnergyBudget(null);
                  }}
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
                  onPress={() => {
                    correlateReqSeqRef.current += 1;
                    setCorrelationReport(null);
                  }}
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
                    `有效同日样本 ${correlationReport.validSampleDays} 天，满 ${correlationReport.minRequiredDays} 天后展示关联结论`}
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
                          {(meta?.toolTrace.length ?? 0) > 0
                            ? `过程记录（${meta?.toolTrace.length} 步）`
                            : '思考过程'}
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
                          {(meta?.reasoningSteps ?? []).map((step, idx) => (
                            <Text
                              key={`rs-${step.step}-${idx}`}
                              style={[styles.metaLine, { color: tokens.textSecondary }]}
                            >
                              思考 {idx + 1}：{step.text}
                            </Text>
                          ))}
                          {(meta?.toolTrace ?? []).map((trace) => (
                            <Text
                              key={trace.toolCallId}
                              style={[styles.metaLine, { color: tokens.textSecondary }]}
                            >
                              {formatToolLabel(trace.toolName)} · {trace.resultSummary ?? trace.errorMessage ?? '已完成'}
                            </Text>
                          ))}
                        </View>
                      ) : null}
                    </View>
                  ) : null}

                  {undoableTraces.map((trace) => {
                    const token = trace.undoToken ?? '';
                    const undoState = undoStates[token];
                    const actionLabel = formatToolLabel(trace.toolName);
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
                              ? `已撤回：${trace.resultSummary ?? actionLabel}`
                              : trace.resultSummary ?? `已执行：${actionLabel}`)}
                        </Text>
                        {undoState?.conflictMessage ? (
                          <PaperButton
                            label={undoingTokens[token] ? '撤回中' : '强制撤回'}
                            icon="warning"
                            variant="danger"
                            disabled={Boolean(undoingTokens[token])}
                            onPress={() => void handleUndo(token, true)}
                            testID={`ai-undo-force-${token}`}
                          />
                        ) : undoState?.done ? null : (
                          <PaperButton
                            label={undoingTokens[token] ? '撤回中' : '撤回'}
                            icon="undo"
                            variant="outline"
                            disabled={Boolean(undoingTokens[token])}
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

          {visiblePendingRuns.map((pendingRun, index) => (
            <ApprovalFieldEditor
              key={pendingRun.runId}
              pendingRun={pendingRun}
              submitting={submittingRunId !== null}
              isPrimaryFocus={index === 0}
              onApprove={handleApprovePending}
              onReject={handleRejectPending}
            />
          ))}

          {running && runningSessionId === activeSessionId ? (
            <PaperCard subtle testID="ai-streaming-card" style={styles.streamCard}>
              <View style={styles.inlineHeader}>
                <ActivityIndicator size="small" color={tokens.accentStrong} />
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
            variant={composerIsPrimary ? 'primary' : 'secondary'}
            disabled={running || !composerText.trim()}
            onPress={() => void executeTurn(composerText, false, true)}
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
            <ScrollView
              style={styles.sessionScroll}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.sessionList}>
                {sessions.map((session) => {
                  const isCurrent = session.id === activeSessionId;
                  return (
                    <Pressable
                      key={session.id}
                      testID={`ai-session-item-${session.id}`}
                      accessibilityRole="button"
                      accessibilityLabel={session.title}
                      onPress={() => switchSession(session.id)}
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
            </ScrollView>
            <PaperButton
              label="新建会话"
              icon="plus"
              variant="secondary"
              disabled={creatingSession}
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
    fontVariant: ['tabular-nums'],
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
  },
  metaLine: {
    fontSize: 12,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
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
  sessionScroll: {
    maxHeight: 320,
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

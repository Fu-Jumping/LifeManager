import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EXTERNAL_CLIENT_IDS,
  EXTERNAL_CLIENT_META,
  type BatchUndoRecord,
  type BridgeClientPolicy,
  type BridgeScope,
  type ExternalAgentDiagnosticCheckItem,
  type ExternalAgentDiagnosticsResult,
  type ExternalAgentLeaseMode,
  type ExternalBridgeStatusSnapshot,
  type ExternalClientConfigTargetId,
  type ExternalClientDetectedTarget,
  type ExternalClientId,
  type ExternalClientInstallPlan,
  type ExternalClientInstallStatus,
  type GeneratedClientConfigSnippet,
} from '../../shared/externalAgentTypes';
import { toAppUserFriendlyError } from '../../shared/userFacingErrors';
import {
  resolveDirtySourceLabel,
  runWithForceExternalUndoTransaction,
  syncDirtyRendererStateNow,
} from '../../services/externalAgentLeaseState';
import {
  DSButton,
  DSGhostButton,
  DSSegmented,
  DSSwitch,
  DSTag,
  DSTextarea,
} from '../design-system';
import { PaperModal } from '../paper';
import { EXTERNAL_AGENT_BATCH_UNDONE_EVENT } from '../SpectatorModeBanner';
import { copyTextSafely } from './clipboardUtils';
import './ExternalAgentHubModal.css';

export type ExternalAgentHubTab = 'clients' | 'spectator' | 'audit';

export interface ExternalAgentHubModalProps {
  open: boolean;
  onClose: () => void;
  initialTab?: ExternalAgentHubTab;
  initialInstallTargetId?: ExternalClientConfigTargetId | null;
  initialStatus?: ExternalBridgeStatusSnapshot | null;
  initialBatches?: BatchUndoRecord[];
  stackLevel?: 1 | 2;
}

const HUB_TABS: Array<{
  value: ExternalAgentHubTab;
  label: string;
  tabId: string;
  panelId: string;
  icon: 'assistant' | 'eye' | 'history';
}> = [
  {
    value: 'clients',
    label: '客户端权限',
    tabId: 'external-agent-hub-tab-clients',
    panelId: 'external-agent-hub-panel-clients',
    icon: 'assistant',
  },
  {
    value: 'spectator',
    label: '实时观战',
    tabId: 'external-agent-hub-tab-spectator',
    panelId: 'external-agent-hub-panel-spectator',
    icon: 'eye',
  },
  {
    value: 'audit',
    label: '审计与撤销',
    tabId: 'external-agent-hub-tab-audit',
    panelId: 'external-agent-hub-panel-audit',
    icon: 'history',
  },
];

const SCOPE_LABELS: Record<BridgeScope, string> = {
  read: '只读',
  write_r1: '安全写',
  write_r2_trusted_snapshot: '可信快照写',
};

const SCOPE_OPTIONS: Array<{ value: BridgeScope; label: string }> = [
  { value: 'read', label: SCOPE_LABELS.read },
  { value: 'write_r1', label: SCOPE_LABELS.write_r1 },
  { value: 'write_r2_trusted_snapshot', label: SCOPE_LABELS.write_r2_trusted_snapshot },
];

const COLLECTION_LABELS: Record<string, string> = {
  tasks: '任务',
  taskOccurrences: '重复任务记录',
  progressRecords: '进度记录',
  journals: '日记',
  habits: '习惯',
  habitRecords: '习惯打卡',
  focusLogs: '专注记录',
  dailyStats: '专注统计',
  sleepRecords: '睡眠',
  dietRecords: '饮食',
  dietFavorites: '常用饮食',
  waterRecords: '饮水',
  waterIntakes: '饮水',
  courses: '课程',
  courseExceptions: '调停课',
  semesters: '学期',
  countdowns: '倒数日',
  weeklyReviews: '周复盘',
  reflectionLetters: '回顾信',
  settings: '偏好设置',
  notes: '笔记',
  memory: '记忆',
  memory_items: '记忆',
  memoryItems: '记忆',
  userProfileFields: '个人画像',
  profileRevisionProposals: '画像建议',
  focusSession: '实时专注',
};

const LEASE_MODE_META: Record<
  ExternalAgentLeaseMode,
  { color: 'green' | 'yellow' | 'purple' | 'red'; label: string }
> = {
  idle: { color: 'green', label: '空闲就绪' },
  active_write_lease: { color: 'yellow', label: '只读观战中' },
  deferred_focus_active: { color: 'purple', label: '等待放行延后写入' },
  rolling_back: { color: 'red', label: '正在回退还原' },
};

const BATCH_STATUS_META: Record<
  BatchUndoRecord['status'],
  { color: 'blue' | 'green' | 'grey' | 'yellow'; label: string }
> = {
  open: { color: 'blue', label: '进行中' },
  committed: { color: 'green', label: '已提交' },
  undone: { color: 'grey', label: '已撤销' },
  rolled_back: { color: 'yellow', label: '已回滚' },
};

const formatDateTime = (iso?: string | null): string => {
  if (!iso) return '未知时间';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const min = String(date.getMinutes()).padStart(2, '0');
  const sec = String(date.getSeconds()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min}:${sec}`;
};

const formatDomains = (collections: string[], affectedPaths: string[]): string => {
  const labels = collections.map((col) => COLLECTION_LABELS[col] ?? col);
  if (affectedPaths.length > 0) {
    labels.push(`笔记文件 (${affectedPaths.length})`);
  }
  return labels.length > 0 ? labels.join(' · ') : '暂无影响范围';
};

type ExternalAgentPolicyPatch = Partial<
  Pick<BridgeClientPolicy, 'enabled' | 'scope' | 'allowExport' | 'allowedGroups'>
>;

type ExternalAgentUpdatePolicyFn = (
  clientId: ExternalClientId,
  patch: ExternalAgentPolicyPatch,
) => Promise<BridgeClientPolicy>;

const resolveConflictModalMessage = (errorMessage?: string | null): string | null => {
  const trimmed = errorMessage?.trim();
  if (!trimmed) {
    return null;
  }
  if (trimmed.includes('尚未保存') && !/force\s*:/i.test(trimmed)) {
    return toAppUserFriendlyError(trimmed, '') || null;
  }
  return null;
};

const isPostBatchConflict = (
  result: { ok?: boolean; conflict?: boolean; errorCode?: string } | null | undefined,
): boolean => Boolean(result && !result.ok && (result.conflict || result.errorCode === 'POST_BATCH_CONFLICT'));

const INSTALL_STATUS_COLOR: Record<ExternalClientInstallStatus, 'green' | 'yellow' | 'blue' | 'grey' | 'red'> = {
  configured: 'green',
  stale_path: 'yellow',
  not_configured: 'blue',
  not_installed: 'grey',
  parse_error: 'red',
};

const DIAGNOSTIC_STATUS_META: Record<
  ExternalAgentDiagnosticCheckItem['status'],
  { color: 'green' | 'yellow' | 'red'; label: string }
> = {
  pass: { color: 'green', label: '通过' },
  warn: { color: 'yellow', label: '提醒' },
  fail: { color: 'red', label: '未通过' },
};

const getInstallActionButtonLabel = (status: ExternalClientInstallStatus): string => {
  if (status === 'configured') return '更新配置';
  if (status === 'stale_path') return '一键修复';
  if (status === 'parse_error') return '检查配置';
  return '一键配置';
};

export const ExternalAgentHubModal: React.FC<ExternalAgentHubModalProps> = ({
  open,
  onClose,
  initialTab = 'clients',
  initialInstallTargetId = null,
  initialStatus,
  initialBatches,
  stackLevel = 2,
}) => {
  const [activeTab, setActiveTab] = useState<ExternalAgentHubTab>(initialTab);
  const [status, setStatus] = useState<ExternalBridgeStatusSnapshot | null>(initialStatus ?? null);
  const [batches, setBatches] = useState<BatchUndoRecord[]>(
    initialBatches ?? initialStatus?.recentBatches ?? [],
  );
  const [detectedTargets, setDetectedTargets] = useState<ExternalClientDetectedTarget[]>([]);
  const [diagnosticsResult, setDiagnosticsResult] = useState<ExternalAgentDiagnosticsResult | null>(null);
  const [installPlan, setInstallPlan] = useState<ExternalClientInstallPlan | null>(null);
  const [generatedSnippet, setGeneratedSnippet] = useState<GeneratedClientConfigSnippet | null>(null);
  const [loadingHub, setLoadingHub] = useState(false);
  const [busyActions, setBusyActions] = useState<ReadonlySet<string>>(() => new Set());
  const [feedback, setFeedback] = useState<{ type: 'info' | 'error'; text: string } | null>(null);
  const [pendingForceUndoBatch, setPendingForceUndoBatch] = useState<BatchUndoRecord | null>(null);
  const [pendingForceUndoMessage, setPendingForceUndoMessage] = useState<string | null>(null);
  const [pendingForceAbortOpen, setPendingForceAbortOpen] = useState(false);
  const [statusLoadFailed, setStatusLoadFailed] = useState(false);
  const busyActionsRef = useRef<Set<string>>(new Set());
  const leasePushSeqRef = useRef(0);
  const latestPushedLeaseRef = useRef<ExternalBridgeStatusSnapshot['leaseState'] | null>(null);
  const generateSeqRef = useRef(0);
  const configSeqByClientRef = useRef<Map<ExternalClientId, number>>(new Map());
  const autoOpenedTargetRef = useRef<ExternalClientConfigTargetId | null>(null);
  const loadingHubRef = useRef(false);
  const pendingReloadRef = useRef(false);
  const mountedRef = useRef(true);
  const openRef = useRef(open);
  const previewBoxRef = useRef<HTMLDivElement | null>(null);

  const setBusyFlag = useCallback((key: string, active: boolean) => {
    if (active) {
      busyActionsRef.current.add(key);
    } else {
      busyActionsRef.current.delete(key);
    }
    if (mountedRef.current) {
      setBusyActions(new Set(busyActionsRef.current));
    }
  }, []);
  const hasAnyBusy = busyActions.size > 0;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    openRef.current = open;
    if (!open) {
      pendingReloadRef.current = false;
    }
  }, [open]);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (initialStatus !== undefined) {
      setStatus(initialStatus);
      if (initialBatches === undefined && initialStatus?.recentBatches) {
        setBatches(initialStatus.recentBatches);
      }
    }
  }, [initialStatus, initialBatches]);

  useEffect(() => {
    if (initialBatches !== undefined) {
      setBatches(initialBatches);
    }
  }, [initialBatches]);

  const loadHubData = useCallback(async (options: {
    clearErrorFeedback?: boolean;
    trackRefreshBusy?: boolean;
  } = {}) => {
    const api = window.electronAPI;
    if (!api) return;
    if (loadingHubRef.current) {
      pendingReloadRef.current = true;
      return;
    }
    const { clearErrorFeedback = true, trackRefreshBusy = true } = options;
    loadingHubRef.current = true;
    setLoadingHub(true);
    if (trackRefreshBusy) {
      setBusyFlag('refresh', true);
    }
    try {
      const leaseSeqAtStart = leasePushSeqRef.current;
      const [nextStatus, nextBatches, nextTargets] = await Promise.all([
        api.externalAgentGetStatus ? api.externalAgentGetStatus() : Promise.resolve(null),
        api.externalAgentListAuditBatches
          ? api.externalAgentListAuditBatches(30)
          : Promise.resolve(null),
        api.externalAgentDetectClients
          ? api.externalAgentDetectClients().catch(() => null)
          : Promise.resolve(null),
      ]);
      if (!mountedRef.current || !openRef.current) return;
      if (nextStatus) {
        const hasNewerLeasePush =
          leasePushSeqRef.current !== leaseSeqAtStart && latestPushedLeaseRef.current !== null;
        setStatusLoadFailed(false);
        setStatus(
          hasNewerLeasePush
            ? { ...nextStatus, leaseState: latestPushedLeaseRef.current! }
            : nextStatus,
        );
      } else {
        setStatusLoadFailed(true);
      }
      if (nextBatches) {
        setBatches(nextBatches);
      } else if (nextStatus?.recentBatches) {
        setBatches(nextStatus.recentBatches);
      }
      if (Array.isArray(nextTargets)) {
        setDetectedTargets(nextTargets);
      }
      if (clearErrorFeedback) {
        setFeedback((prev) => (prev?.type === 'error' ? null : prev));
      }
    } catch (error) {
      if (!mountedRef.current || !openRef.current) return;
      setStatusLoadFailed(true);
      setFeedback({
        type: 'error',
        text: toAppUserFriendlyError(error, '读取协同状态失败'),
      });
    } finally {
      loadingHubRef.current = false;
      if (mountedRef.current) {
        setLoadingHub(false);
      }
      if (trackRefreshBusy) {
        setBusyFlag('refresh', false);
      }
      if (pendingReloadRef.current && mountedRef.current && openRef.current) {
        pendingReloadRef.current = false;
        void loadHubData({ clearErrorFeedback: false, trackRefreshBusy: false });
      }
    }
  }, [setBusyFlag]);

  useEffect(() => {
    if (!open) {
      generateSeqRef.current += 1;
      configSeqByClientRef.current.clear();
      setFeedback(null);
      setGeneratedSnippet(null);
      setInstallPlan(null);
      setDiagnosticsResult(null);
      setPendingForceUndoBatch(null);
      setPendingForceUndoMessage(null);
      setPendingForceAbortOpen(false);
      autoOpenedTargetRef.current = null;
      latestPushedLeaseRef.current = null;
      let cleared = false;
      for (const key of Array.from(busyActionsRef.current)) {
        if (key.startsWith('config:')) {
          busyActionsRef.current.delete(key);
          cleared = true;
        }
      }
      if (cleared && mountedRef.current) {
        setBusyActions(new Set(busyActionsRef.current));
      }
      return;
    }
    const api = window.electronAPI;
    if (initialStatus === undefined) {
      void loadHubData({ clearErrorFeedback: true, trackRefreshBusy: true });
    }

    const unsubscribeLease = api?.externalAgentSubscribeLeaseState?.((leaseState) => {
      leasePushSeqRef.current += 1;
      latestPushedLeaseRef.current = leaseState;
      setStatus((prev) => (prev ? { ...prev, leaseState } : prev));
    });
    const unsubscribeHub = api?.externalAgentSubscribeHubUpdated?.(() => {
      void loadHubData({ clearErrorFeedback: false, trackRefreshBusy: false });
    });

    return () => {
      unsubscribeLease?.();
      unsubscribeHub?.();
    };
  }, [open, initialStatus, loadHubData]);

  useEffect(() => {
    if (!generatedSnippet || !previewBoxRef.current) return;
    const reducedMotion = Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
    previewBoxRef.current.scrollIntoView?.({
      block: 'nearest',
      behavior: reducedMotion ? 'auto' : 'smooth',
    });
  }, [generatedSnippet]);

  const handleToggleClient = async (clientId: ExternalClientId, enabled: boolean) => {
    const policyKey = `policy:${clientId}`;
    const scopeKey = `scope:${clientId}`;
    const exportKey = `export:${clientId}`;
    if (
      busyActionsRef.current.has(policyKey)
      || busyActionsRef.current.has(scopeKey)
      || busyActionsRef.current.has(exportKey)
    ) {
      return;
    }
    const api = window.electronAPI;
    const previousPolicy = status?.clientPolicies?.[clientId];
    if (!api?.externalAgentUpdateClientPolicy) {
      setFeedback({
        type: 'error',
        text: '外部协同配置接口暂不可用，未保存修改',
      });
      return;
    }
    if (!previousPolicy) {
      setFeedback({
        type: 'error',
        text: '尚未获取到该客户端权限状态，请先刷新状态',
      });
      return;
    }
    setStatus((prev) => {
      if (!prev) return prev;
      const existing = prev.clientPolicies[clientId];
      if (!existing) return prev;
      return {
        ...prev,
        clientPolicies: {
          ...prev.clientPolicies,
          [clientId]: { ...existing, enabled },
        },
      };
    });

    setBusyFlag(policyKey, true);
    try {
      const updated = await api.externalAgentUpdateClientPolicy(clientId, { enabled });
      if (!mountedRef.current || !openRef.current) return;
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              clientPolicies: {
                ...prev.clientPolicies,
                [clientId]: updated,
              },
            }
          : prev,
      );
      setFeedback({
        type: 'info',
        text: `${EXTERNAL_CLIENT_META[clientId].shortName} 已${enabled ? '启用' : '停用'}`,
      });
    } catch (error) {
      if (!mountedRef.current) return;
      setStatus((prev) => {
        if (!prev) return prev;
        const nextPolicies = { ...prev.clientPolicies };
        if (previousPolicy) {
          nextPolicies[clientId] = previousPolicy;
        } else {
          delete nextPolicies[clientId];
        }
        return { ...prev, clientPolicies: nextPolicies };
      });
      if (!openRef.current) return;
      setFeedback({
        type: 'error',
        text: toAppUserFriendlyError(error, '更新客户端开关失败'),
      });
    } finally {
      setBusyFlag(policyKey, false);
    }
  };

  const handleScopeChange = async (clientId: ExternalClientId, scope: BridgeScope) => {
    const policyKey = `policy:${clientId}`;
    const scopeKey = `scope:${clientId}`;
    const exportKey = `export:${clientId}`;
    if (
      busyActionsRef.current.has(policyKey)
      || busyActionsRef.current.has(scopeKey)
      || busyActionsRef.current.has(exportKey)
    ) {
      return;
    }
    const api = window.electronAPI;
    const previousPolicy = status?.clientPolicies?.[clientId];
    if (!api?.externalAgentUpdateClientPolicy) {
      setFeedback({
        type: 'error',
        text: '外部协同配置接口暂不可用，未保存修改',
      });
      return;
    }
    if (!previousPolicy) {
      setFeedback({
        type: 'error',
        text: '尚未获取到该客户端权限状态，请先刷新状态',
      });
      return;
    }
    setStatus((prev) => {
      if (!prev) return prev;
      const existing = prev.clientPolicies[clientId];
      if (!existing) return prev;
      return {
        ...prev,
        clientPolicies: {
          ...prev.clientPolicies,
          [clientId]: { ...existing, scope },
        },
      };
    });

    setBusyFlag(scopeKey, true);
    try {
      const updated = await api.externalAgentUpdateClientPolicy(clientId, { scope });
      if (!mountedRef.current || !openRef.current) return;
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              clientPolicies: {
                ...prev.clientPolicies,
                [clientId]: updated,
              },
            }
          : prev,
      );
      setFeedback({
        type: 'info',
        text: `${EXTERNAL_CLIENT_META[clientId].shortName} 权限已切换`,
      });
    } catch (error) {
      if (!mountedRef.current) return;
      setStatus((prev) => {
        if (!prev) return prev;
        const nextPolicies = { ...prev.clientPolicies };
        if (previousPolicy) {
          nextPolicies[clientId] = previousPolicy;
        } else {
          delete nextPolicies[clientId];
        }
        return { ...prev, clientPolicies: nextPolicies };
      });
      if (!openRef.current) return;
      setFeedback({
        type: 'error',
        text: toAppUserFriendlyError(error, '更新写入权限失败'),
      });
    } finally {
      setBusyFlag(scopeKey, false);
    }
  };

  const handleToggleAllowExport = async (clientId: ExternalClientId, allowExport: boolean) => {
    const policyKey = `policy:${clientId}`;
    const scopeKey = `scope:${clientId}`;
    const exportKey = `export:${clientId}`;
    if (
      busyActionsRef.current.has(policyKey)
      || busyActionsRef.current.has(scopeKey)
      || busyActionsRef.current.has(exportKey)
    ) {
      return;
    }
    const api = window.electronAPI;
    const updatePolicy = api?.externalAgentUpdateClientPolicy as
      | ExternalAgentUpdatePolicyFn
      | undefined;
    const previousPolicy = status?.clientPolicies?.[clientId];
    if (!updatePolicy) {
      setFeedback({
        type: 'error',
        text: '外部协同配置接口暂不可用，未保存修改',
      });
      return;
    }
    if (!previousPolicy) {
      setFeedback({
        type: 'error',
        text: '尚未获取到该客户端权限状态，请先刷新状态',
      });
      return;
    }
    setStatus((prev) => {
      if (!prev) return prev;
      const existing = prev.clientPolicies[clientId];
      if (!existing) return prev;
      return {
        ...prev,
        clientPolicies: {
          ...prev.clientPolicies,
          [clientId]: { ...existing, allowExport },
        },
      };
    });

    setBusyFlag(exportKey, true);
    try {
      const updated = await updatePolicy(clientId, { allowExport });
      if (!mountedRef.current || !openRef.current) return;
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              clientPolicies: {
                ...prev.clientPolicies,
                [clientId]: updated,
              },
            }
          : prev,
      );
      setFeedback({
        type: 'info',
        text: `${EXTERNAL_CLIENT_META[clientId].shortName} 已${allowExport ? '开启' : '关闭'}导出总结图权限`,
      });
    } catch (error) {
      if (!mountedRef.current) return;
      setStatus((prev) => {
        if (!prev) return prev;
        const nextPolicies = { ...prev.clientPolicies };
        if (previousPolicy) {
          nextPolicies[clientId] = previousPolicy;
        } else {
          delete nextPolicies[clientId];
        }
        return { ...prev, clientPolicies: nextPolicies };
      });
      if (!openRef.current) return;
      setFeedback({
        type: 'error',
        text: toAppUserFriendlyError(error, '更新导出总结图权限失败'),
      });
    } finally {
      setBusyFlag(exportKey, false);
    }
  };

  const handleOpenInstallPreview = useCallback(async (
    targetId: ExternalClientConfigTargetId,
    scopePreset?: BridgeScope,
  ) => {
    const previewKey = `preview:${targetId}`;
    if (busyActionsRef.current.has(previewKey)) return;
    const api = window.electronAPI;
    if (!api?.externalAgentPreviewClientInstall) {
      setFeedback({
        type: 'error',
        text: '当前环境暂不支持一键写入配置，请改用「生成并复制」手动粘贴。',
      });
      return;
    }
    setBusyFlag(previewKey, true);
    try {
      const plan = await api.externalAgentPreviewClientInstall(
        targetId,
        scopePreset ? { scopePreset } : undefined,
      );
      if (!mountedRef.current || !openRef.current) return;
      setInstallPlan(plan);
    } catch (error) {
      if (!mountedRef.current || !openRef.current) return;
      setFeedback({
        type: 'error',
        text: toAppUserFriendlyError(error, '生成配置写入预览失败'),
      });
    } finally {
      setBusyFlag(previewKey, false);
    }
  }, [setBusyFlag]);

  useEffect(() => {
    if (!open || !initialInstallTargetId) return;
    if (autoOpenedTargetRef.current === initialInstallTargetId) return;
    autoOpenedTargetRef.current = initialInstallTargetId;
    setActiveTab('clients');
    void handleOpenInstallPreview(initialInstallTargetId);
  }, [open, initialInstallTargetId, handleOpenInstallPreview]);

  const handleConfirmInstallConfig = async () => {
    if (!installPlan || !installPlan.canApply) return;
    const installKey = `install:${installPlan.targetId}`;
    if (busyActionsRef.current.has(installKey)) return;
    const api = window.electronAPI;
    if (!api?.externalAgentInstallClientConfig) {
      setInstallPlan(null);
      setFeedback({
        type: 'error',
        text: '当前环境暂不支持一键写入配置，请改用「仅复制配置」。',
      });
      return;
    }
    setBusyFlag(installKey, true);
    try {
      const result = await api.externalAgentInstallClientConfig(installPlan.targetId, {
        scopePreset: installPlan.scope,
      });
      if (!mountedRef.current || !openRef.current) return;
      if (result.ok) {
        setInstallPlan(null);
        setFeedback({
          type: 'info',
          text: result.message,
        });
        await loadHubData({ clearErrorFeedback: false, trackRefreshBusy: false });
      } else {
        setInstallPlan(null);
        setFeedback({
          type: 'error',
          text: toAppUserFriendlyError(result.errorMessage ?? result.message, '写入配置文件失败'),
        });
      }
    } catch (error) {
      if (!mountedRef.current || !openRef.current) return;
      setInstallPlan(null);
      setFeedback({
        type: 'error',
        text: toAppUserFriendlyError(error, '写入配置文件失败'),
      });
    } finally {
      setBusyFlag(installKey, false);
    }
  };

  const handleOpenConfigDir = async (targetId: ExternalClientConfigTargetId) => {
    const api = window.electronAPI;
    if (!api?.externalAgentOpenClientConfigDir) {
      setFeedback({
        type: 'error',
        text: '当前环境暂不支持直接打开目录，请按路径提示手动打开。',
      });
      return;
    }
    try {
      const res = await api.externalAgentOpenClientConfigDir(targetId);
      if (!mountedRef.current || !openRef.current) return;
      if (!res.ok) {
        setFeedback({
          type: 'error',
          text: toAppUserFriendlyError(res.errorMessage, '打开配置目录失败'),
        });
      }
    } catch (error) {
      if (!mountedRef.current || !openRef.current) return;
      setFeedback({
        type: 'error',
        text: toAppUserFriendlyError(error, '打开配置目录失败'),
      });
    }
  };

  const handleRunDiagnostics = async () => {
    if (busyActionsRef.current.has('diagnostics')) return;
    const api = window.electronAPI;
    if (!api?.externalAgentRunDiagnostics) {
      setFeedback({
        type: 'error',
        text: '当前环境暂不支持一键自检，请先刷新状态确认本地服务在线。',
      });
      return;
    }
    setBusyFlag('diagnostics', true);
    try {
      const result = await api.externalAgentRunDiagnostics();
      if (!mountedRef.current || !openRef.current) return;
      setDiagnosticsResult(result);
      if (Array.isArray(result.targets)) {
        setDetectedTargets(result.targets);
      }
      setFeedback({
        type: result.overallStatus === 'fail' ? 'error' : 'info',
        text:
          result.overallStatus === 'pass'
            ? '连通自检全部通过，可直接开始使用外部 AI 协作。'
            : result.overallStatus === 'warn'
              ? '本地服务已就绪，部分客户端配置或提醒项可按下方提示处理。'
              : '自检发现异常项，请查看下方诊断明细处理。',
      });
    } catch (error) {
      if (!mountedRef.current || !openRef.current) return;
      setFeedback({
        type: 'error',
        text: toAppUserFriendlyError(error, '执行连通自检失败'),
      });
    } finally {
      setBusyFlag('diagnostics', false);
    }
  };

  const handleCopyPlainText = async (content: string, successLabel: string) => {
    try {
      await copyTextSafely(content);
      if (!mountedRef.current || !openRef.current) return;
      setFeedback({ type: 'info', text: successLabel });
    } catch {
      if (!mountedRef.current || !openRef.current) return;
      setFeedback({ type: 'error', text: '自动复制失败，请手动选中复制。' });
    }
  };

  const handleGenerateAndCopy = async (clientId: ExternalClientId, scope: BridgeScope) => {
    const configKey = `config:${clientId}`;
    if (busyActionsRef.current.has(configKey)) return;
    const api = window.electronAPI;
    if (!api?.externalAgentGenerateClientConfig) return;
    const seq = ++generateSeqRef.current;
    configSeqByClientRef.current.set(clientId, seq);
    setBusyFlag(configKey, true);
    try {
      const currentPolicy = status?.clientPolicies?.[clientId];
      let snippet: GeneratedClientConfigSnippet;
      try {
        // stdio 配置默认不传入 allowExport=false，保证协同中心导图开关可实时切换而无需重新生成。
        snippet = await api.externalAgentGenerateClientConfig({
          clientId,
          transport: 'stdio',
          scopePreset: scope,
          group: 'all',
        });
        if (!mountedRef.current || !openRef.current || seq !== generateSeqRef.current) return;
        setGeneratedSnippet(snippet);
      } catch (error) {
        if (!mountedRef.current || !openRef.current || seq !== generateSeqRef.current) return;
        setFeedback({
          type: 'error',
          text: toAppUserFriendlyError(error, '生成配置失败'),
        });
        return;
      }

      const isClientDisabled = currentPolicy?.enabled === false;
      const disabledHint = isClientDisabled
        ? '（提示：该客户端当前已停用，请先打开右侧开关再接入）'
        : '';
      const hasExplicitExport = snippet.allowExport !== undefined;
      const isRestrictedScope = snippet.scope !== 'write_r2_trusted_snapshot';
      const ceilingHint = hasExplicitExport
        ? (isRestrictedScope || snippet.allowExport === false
            ? `（当前配置上限为「${SCOPE_LABELS[snippet.scope]} · ${snippet.allowExport ? '允许导图' : '禁止导图'}」，后续调高需重新生成）`
            : '')
        : (isRestrictedScope
            ? `（当前写入上限为「${SCOPE_LABELS[snippet.scope]}」，导图权限由上方开关实时控制）`
            : '');

      try {
        await copyTextSafely(snippet.content);
        if (!mountedRef.current || !openRef.current || seq !== generateSeqRef.current) return;
        setFeedback({
          type: 'info',
          text: `已生成并复制 ${EXTERNAL_CLIENT_META[clientId].shortName} 配置${disabledHint}${ceilingHint}`,
        });
      } catch {
        if (!mountedRef.current || !openRef.current || seq !== generateSeqRef.current) return;
        setFeedback({
          type: 'error',
          text: `已生成 ${EXTERNAL_CLIENT_META[clientId].shortName} 配置，但自动复制失败，请从下方手动复制${disabledHint}${ceilingHint}`,
        });
      }
    } finally {
      if (configSeqByClientRef.current.get(clientId) === seq) {
        configSeqByClientRef.current.delete(clientId);
        setBusyFlag(configKey, false);
      }
    }
  };

  const handleApproveDeferredWrite = async (approve: boolean) => {
    if (
      busyActionsRef.current.has('approve-deferred')
      || busyActionsRef.current.has('defer-deferred')
    ) {
      return;
    }
    const api = window.electronAPI;
    if (!api?.externalAgentApproveDeferredWrite) return;
    const actionKey = approve ? 'approve-deferred' : 'defer-deferred';
    setBusyFlag(actionKey, true);
    try {
      const result = await api.externalAgentApproveDeferredWrite(approve);
      if (!mountedRef.current || !openRef.current) return;
      if (result.leaseState) {
        setStatus((prev) => (prev ? { ...prev, leaseState: result.leaseState! } : prev));
      }
      setFeedback({
        type: result.ok ? 'info' : 'error',
        text: result.ok
          ? (approve ? '已放行延后写入' : '已暂缓外部写入')
          : toAppUserFriendlyError(result.errorMessage, approve ? '放行失败' : '暂缓写入失败'),
      });
      if (result.ok) {
        await loadHubData({ clearErrorFeedback: false, trackRefreshBusy: false });
      }
    } catch (error) {
      if (!mountedRef.current || !openRef.current) return;
      setFeedback({
        type: 'error',
        text: toAppUserFriendlyError(error, approve ? '放行写入失败' : '暂缓写入失败'),
      });
    } finally {
      setBusyFlag(actionKey, false);
    }
  };

  const handleFlushFocusTray = async () => {
    if (busyActionsRef.current.has('flush-tray') || busyActionsRef.current.has('force-abort')) return;
    const api = window.electronAPI;
    if (!api?.externalAgentFlushFocusTray) return;
    setBusyFlag('flush-tray', true);
    try {
      const result = await api.externalAgentFlushFocusTray();
      if (!mountedRef.current || !openRef.current) return;
      setStatus((prev) =>
        prev
          ? {
              ...prev,
              leaseState: {
                ...prev.leaseState,
                deferredFocusCount: result.remainingItems.length,
                deferredFocusItems: result.remainingItems,
              },
            }
          : prev,
      );
      const hasFailure = result.failedCount > 0 || result.errors.length > 0;
      setFeedback({
        type: hasFailure ? 'error' : 'info',
        text: hasFailure
          ? toAppUserFriendlyError(result.errors[0]?.error, '部分专注记录入库失败')
          : `已入库 ${result.flushedCount} 条待处理专注`,
      });
    } catch (error) {
      if (!mountedRef.current || !openRef.current) return;
      setFeedback({
        type: 'error',
        text: toAppUserFriendlyError(error, '立即入库失败'),
      });
    } finally {
      setBusyFlag('flush-tray', false);
    }
  };

  const handleForceAbortLease = async () => {
    if (busyActionsRef.current.has('force-abort') || busyActionsRef.current.has('flush-tray')) return;
    const api = window.electronAPI;
    if (!api?.externalAgentForceAbortLease) return;
    setBusyFlag('force-abort', true);
    try {
      const result = await api.externalAgentForceAbortLease();
      if (!mountedRef.current || !openRef.current) return;
      setPendingForceAbortOpen(false);
      if (
        result.ok
        && typeof window !== 'undefined'
        && typeof window.dispatchEvent === 'function'
        && typeof CustomEvent === 'function'
      ) {
        const rawBatchId = (result as { batchId?: unknown }).batchId;
        const abortedBatchId = typeof rawBatchId === 'string' && rawBatchId.trim().length > 0
          ? rawBatchId.trim()
          : '';
        if (abortedBatchId) {
          window.dispatchEvent(
            new CustomEvent(EXTERNAL_AGENT_BATCH_UNDONE_EVENT, {
              detail: { batchId: abortedBatchId },
            }),
          );
        }
      }
      setFeedback({
        type: result.ok ? 'info' : 'error',
        text: result.ok
          ? (result.restored ? '已强制收回锁定并还原快照' : '已强制收回写入锁定')
          : toAppUserFriendlyError(result.errorMessage, '强制收回失败'),
      });
      await loadHubData({ clearErrorFeedback: false, trackRefreshBusy: false });
    } catch (error) {
      if (!mountedRef.current) return;
      setPendingForceAbortOpen(false);
      if (!openRef.current) return;
      setFeedback({
        type: 'error',
        text: toAppUserFriendlyError(error, '强制收回失败'),
      });
    } finally {
      setBusyFlag('force-abort', false);
    }
  };

  const executeUndoBatch = async (batchId: string, force = false) => {
    const undoKey = `undo:${batchId}`;
    if (busyActionsRef.current.size > 0 || busyActionsRef.current.has(undoKey)) return;
    const api = window.electronAPI;
    if (!api?.externalAgentUndoBatch) return;
    setBusyFlag(undoKey, true);
    try {
      let result;
      if (force) {
        result = await runWithForceExternalUndoTransaction(() =>
          api.externalAgentUndoBatch!(batchId, { force: true }),
        );
      } else {
        await syncDirtyRendererStateNow();
        result = await api.externalAgentUndoBatch(batchId);
      }
      if (!mountedRef.current || !openRef.current) return;
      if (!force && isPostBatchConflict(result)) {
        const matchedBatch = batches.find((item) => item.batchId === batchId) ?? null;
        setPendingForceUndoMessage(resolveConflictModalMessage(result.errorMessage));
        setPendingForceUndoBatch(
          matchedBatch ?? {
            batchId,
            clientId: 'external',
            scope: 'write_r2_trusted_snapshot',
            status: 'committed',
            startedAt: '',
            summary: '',
            hasFullSnapshot: true,
            entries: [],
            affectedCollections: [],
            affectedPaths: [],
            undoAvailable: true,
          },
        );
        return;
      }
      if (force) {
        setPendingForceUndoBatch(null);
        setPendingForceUndoMessage(null);
      }
      if (result.ok && result.record) {
        setBatches((prev) =>
          prev.map((item) => (item.batchId === batchId ? result.record! : item)),
        );
      }
      if (
        result.ok
        && typeof window !== 'undefined'
        && typeof window.dispatchEvent === 'function'
        && typeof CustomEvent === 'function'
      ) {
        window.dispatchEvent(
          new CustomEvent(EXTERNAL_AGENT_BATCH_UNDONE_EVENT, {
            detail: { batchId },
          }),
        );
      }
      setFeedback({
        type: result.ok ? 'info' : 'error',
        text: result.ok
          ? (force ? '已完成强制整批撤销还原' : '已完成整批撤销还原')
          : isPostBatchConflict(result)
            ? '检测到后续仍有新改动，暂无法完成强制撤销，请稍后重试'
            : toAppUserFriendlyError(result.errorMessage, '整批撤销失败'),
      });
    } catch (error) {
      if (!mountedRef.current || !openRef.current) return;
      if (force) {
        setPendingForceUndoBatch(null);
        setPendingForceUndoMessage(null);
      }
      setFeedback({
        type: 'error',
        text: toAppUserFriendlyError(error, '整批撤销失败'),
      });
    } finally {
      setBusyFlag(undoKey, false);
    }
  };

  const handleUndoBatch = async (batchId: string) => {
    await executeUndoBatch(batchId, false);
  };

  const handleConfirmForceUndo = async () => {
    if (!pendingForceUndoBatch) return;
    await executeUndoBatch(pendingForceUndoBatch.batchId, true);
  };

  const leaseState = status?.leaseState;
  const leaseMode: ExternalAgentLeaseMode = leaseState?.mode ?? 'idle';
  const leaseMeta = LEASE_MODE_META[leaseMode];
  const deferredItems = Array.isArray(leaseState?.deferredFocusItems)
    ? leaseState.deferredFocusItems
    : [];
  const numericDeferredFocusCount =
    typeof leaseState?.deferredFocusCount === 'number' && Number.isFinite(leaseState.deferredFocusCount)
      ? Math.max(0, Math.floor(leaseState.deferredFocusCount))
      : 0;
  const deferredCount = Math.max(numericDeferredFocusCount, deferredItems.length);
  const isWaitingClientsLoad = status === null && initialStatus === undefined && loadingHub;
  const isDeferredActionBusy =
    busyActions.has('approve-deferred') || busyActions.has('defer-deferred');
  const isTrayOrAbortBusy =
    busyActions.has('flush-tray') || busyActions.has('force-abort');

  const bridgeBadge = useMemo(() => {
    if (!status) {
      return {
        color: 'grey' as const,
        label: statusLoadFailed ? '状态未知（读取失败）' : '状态未知',
      };
    }
    if (!status.running) {
      return { color: 'grey' as const, label: '未启动' };
    }
    if (status.mode === 'headless') {
      return { color: 'blue' as const, label: `后台服务 · ${status.host}:${status.port ?? '-'}` };
    }
    return { color: 'green' as const, label: `在线 · ${status.host}:${status.port ?? '-'}` };
  }, [status, statusLoadFailed]);

  const tabOptions = useMemo(
    () =>
      HUB_TABS.map((tab) => ({
        value: tab.value,
        icon: tab.icon,
        ariaLabel: tab.label,
        ariaControls: tab.panelId,
        label: <span id={tab.tabId}>{tab.label}</span>,
      })),
    [],
  );

  const isForceUndoing = Boolean(
    pendingForceUndoBatch && busyActions.has(`undo:${pendingForceUndoBatch.batchId}`),
  );
  const isInstallingConfig = Boolean(
    installPlan && busyActions.has(`install:${installPlan.targetId}`),
  );
  const targetsByClientId = useMemo(() => {
    const map = new Map<ExternalClientId, ExternalClientDetectedTarget[]>();
    for (const target of detectedTargets) {
      const existing = map.get(target.clientId) ?? [];
      existing.push(target);
      map.set(target.clientId, existing);
    }
    return map;
  }, [detectedTargets]);

  return (
    <>
    <PaperModal
      open={open}
      onClose={onClose}
      kind="detail"
      size="wide"
      stackLevel={stackLevel}
      fixedFooter
      bodyClassName="external-agent-hub-body"
      title="外部桌面 AI 协同中心"
      subtitle="客户端权限 · 实时观战 · 整批撤销"
      dataTestId="external-agent-hub-modal"
      footer={(
        <div className="external-agent-hub__footer">
          <div className="external-agent-hub__status-strip">
            <DSTag color={bridgeBadge.color} size="sm">
              {bridgeBadge.label}
            </DSTag>
            <DSTag color={leaseMeta.color} size="sm">
              {leaseMeta.label}
            </DSTag>
          </div>
          <div className="external-agent-hub__footer-right">
            <DSButton
              intent="themed"
              mode="secondary"
              icon="refresh"
              loading={loadingHub || busyActions.has('refresh')}
              disabled={loadingHub || busyActions.has('refresh')}
              onClick={() => void loadHubData({ clearErrorFeedback: true, trackRefreshBusy: true })}
            >
              刷新状态
            </DSButton>
            <DSButton
              intent="solid"
              mode="outlined"
              onClick={onClose}
            >
              关闭
            </DSButton>
          </div>
        </div>
      )}
    >
      <div className="external-agent-hub">
        <div className="external-agent-hub__toolbar">
          <DSSegmented
            size="md"
            aria-label="协同中心分页"
            value={activeTab}
            onChange={setActiveTab}
            options={tabOptions}
          />
          <div className="external-agent-hub__toolbar-right">
            {deferredCount > 0 ? (
              <DSTag color="purple" size="sm" icon="clock-circle">
                {`待入库专注 ${deferredCount} 条`}
              </DSTag>
            ) : null}
            <DSButton
              intent="solid"
              mode="outlined"
              size="sm"
              icon="check-circle"
              loading={busyActions.has('diagnostics')}
              disabled={busyActions.has('diagnostics')}
              onClick={() => void handleRunDiagnostics()}
              data-testid="external-agent-run-diagnostics-btn"
            >
              一键自检
            </DSButton>
          </div>
        </div>

        {feedback ? (
          <div
            role={feedback.type === 'error' ? 'alert' : 'status'}
            className={[
              'external-agent-hub__feedback',
              feedback.type === 'error' ? 'external-agent-hub__feedback--error' : '',
            ]
              .filter(Boolean)
              .join(' ')}
          >
            {feedback.text}
          </div>
        ) : null}

        {activeTab === 'clients' ? (
          <div
            id="external-agent-hub-panel-clients"
            className="external-agent-hub__list"
            role="tabpanel"
            aria-labelledby="external-agent-hub-tab-clients"
          >
            <div className="external-agent-hub__onboarding-tip" role="note">
              <span>日常推荐「可信快照写」（每次修改前自动备份，可整批撤销）；导图权限独立开关，随时可调。</span>
            </div>

            {diagnosticsResult ? (
              <div
                className="external-agent-hub__diagnostics"
                data-testid="external-agent-diagnostics-panel"
              >
                <div className="external-agent-hub__preview-header">
                  <div className="external-agent-hub__preview-header-meta">
                    <span className="external-agent-hub__client-name">连通自检结果</span>
                    <DSTag
                      color={DIAGNOSTIC_STATUS_META[diagnosticsResult.overallStatus].color}
                      size="sm"
                    >
                      {DIAGNOSTIC_STATUS_META[diagnosticsResult.overallStatus].label}
                    </DSTag>
                  </div>
                  <DSGhostButton
                    iconOnly
                    size="sm"
                    icon="close"
                    aria-label="收起自检结果"
                    onClick={() => setDiagnosticsResult(null)}
                  />
                </div>
                <div className="external-agent-hub__diagnostic-list">
                  {diagnosticsResult.checks.map((item) => {
                    const meta = DIAGNOSTIC_STATUS_META[item.status];
                    return (
                      <div key={item.id} className="external-agent-hub__diagnostic-item">
                        <div className="external-agent-hub__diagnostic-main">
                          <DSTag color={meta.color} size="sm">
                            {meta.label}
                          </DSTag>
                          <span className="external-agent-hub__diagnostic-label">{item.label}</span>
                          <span className="external-agent-hub__diagnostic-summary">{item.summary}</span>
                        </div>
                        {item.detail ? (
                          <span className="external-agent-hub__client-path">{item.detail}</span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {isWaitingClientsLoad ? (
              <div className="external-agent-hub__empty" role="status">
                正在读取客户端权限配置…
              </div>
            ) : (
              EXTERNAL_CLIENT_IDS.map((clientId) => {
                const meta = EXTERNAL_CLIENT_META[clientId];
                const policy = status?.clientPolicies?.[clientId];
                const policyKnown = Boolean(policy);
                const clientTargets = targetsByClientId.get(clientId) ?? [];
                const isPolicyBusy =
                  busyActions.has(`policy:${clientId}`)
                  || busyActions.has(`scope:${clientId}`)
                  || busyActions.has(`export:${clientId}`);
                return (
                  <div key={clientId} className="external-agent-hub__card">
                    <div className="external-agent-hub__client-row">
                      <div className="external-agent-hub__client-info">
                        <span className="external-agent-hub__client-name">{meta.displayName}</span>
                        <span className="external-agent-hub__client-path">
                          {policyKnown ? meta.targetPathHint : '状态未知，暂不可用'}
                        </span>
                      </div>
                      <div className="external-agent-hub__client-actions">
                        <DSSegmented
                          size="sm"
                          aria-label={`${meta.shortName} 写入权限`}
                          value={policy?.scope ?? 'read'}
                          disabled={!policyKnown || !policy?.enabled || isPolicyBusy}
                          onChange={(nextScope) => void handleScopeChange(clientId, nextScope)}
                          options={SCOPE_OPTIONS}
                        />
                        <DSButton
                          intent="solid"
                          mode="outlined"
                          size="sm"
                          icon="copy"
                          aria-label={`${meta.shortName} 生成并复制配置`}
                          loading={busyActions.has(`config:${clientId}`)}
                          disabled={!policyKnown || busyActions.has(`config:${clientId}`)}
                          onClick={() => policy && void handleGenerateAndCopy(clientId, policy.scope)}
                        >
                          生成并复制
                        </DSButton>
                        <DSSwitch
                          checked={policy?.enabled ?? false}
                          disabled={!policyKnown || isPolicyBusy}
                          aria-label={`${meta.shortName} 启用开关`}
                          onChange={(checked) => void handleToggleClient(clientId, checked)}
                        />
                      </div>
                    </div>
                    {clientTargets.length > 0 ? (
                      <div className="external-agent-hub__target-list">
                        {clientTargets.map((target) => {
                          const previewBusy = busyActions.has(`preview:${target.targetId}`);
                          return (
                            <div
                              key={target.targetId}
                              className="external-agent-hub__target-row"
                              data-testid={`external-agent-target-${target.targetId}`}
                            >
                              <div className="external-agent-hub__target-info">
                                <div className="external-agent-hub__batch-meta">
                                  <span className="external-agent-hub__target-name">
                                    {target.shortName}
                                  </span>
                                  <DSTag color={INSTALL_STATUS_COLOR[target.status]} size="sm">
                                    {target.statusLabel}
                                  </DSTag>
                                  <span>{target.statusDetail}</span>
                                </div>
                                <code className="external-agent-hub__target-path">
                                  {target.configPath}
                                </code>
                              </div>
                              <div className="external-agent-hub__target-actions">
                                <DSButton
                                  intent={target.status === 'stale_path' ? 'warning' : 'themed'}
                                  mode={target.status === 'configured' ? 'outlined' : 'primary'}
                                  size="sm"
                                  icon={target.status === 'stale_path' ? 'refresh' : 'settings'}
                                  loading={previewBusy}
                                  disabled={!policyKnown || previewBusy}
                                  onClick={() =>
                                    void handleOpenInstallPreview(
                                      target.targetId,
                                      policy?.scope ?? 'write_r2_trusted_snapshot',
                                    )
                                  }
                                  data-testid={`external-agent-install-btn-${target.targetId}`}
                                >
                                  {getInstallActionButtonLabel(target.status)}
                                </DSButton>
                                <DSButton
                                  intent="solid"
                                  mode="outlined"
                                  size="sm"
                                  icon="folder"
                                  onClick={() => void handleOpenConfigDir(target.targetId)}
                                >
                                  打开目录
                                </DSButton>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    ) : null}
                    <div className="external-agent-hub__client-row">
                      <div className="external-agent-hub__batch-meta">
                        <DSTag
                          color={policy?.allowExport ? 'green' : 'grey'}
                          size="sm"
                          icon="image"
                        >
                          允许导出总结图
                        </DSTag>
                        <span>仅写入受管导出目录，不锁定桌面端</span>
                      </div>
                      <DSSwitch
                        checked={policy?.allowExport === true}
                        disabled={!policyKnown || !policy?.enabled || isPolicyBusy}
                        aria-label={`${meta.shortName} 允许导出总结图开关`}
                        onChange={(checked) => void handleToggleAllowExport(clientId, checked)}
                      />
                    </div>
                  </div>
                );
              })
            )}

            {generatedSnippet ? (() => {
              const hasExplicitExport = generatedSnippet.allowExport !== undefined;
              const snippetAllowExport =
                generatedSnippet.allowExport
                ?? status?.clientPolicies?.[generatedSnippet.clientId]?.allowExport === true;
              const snippetScopeLabel = SCOPE_LABELS[generatedSnippet.scope];
              const snippetExportLabel = hasExplicitExport
                ? (snippetAllowExport ? '允许导图' : '禁止导图')
                : '导图开关实时生效';
              const isRestrictedScope = generatedSnippet.scope !== 'write_r2_trusted_snapshot';
              const isRestrictedCeiling =
                isRestrictedScope || (hasExplicitExport && generatedSnippet.allowExport === false);
              return (
              <div ref={previewBoxRef} className="external-agent-hub__preview-box">
                <div className="external-agent-hub__preview-header">
                  <div className="external-agent-hub__preview-header-meta">
                    <span className="external-agent-hub__client-name">
                      {`${EXTERNAL_CLIENT_META[generatedSnippet.clientId]?.shortName ?? generatedSnippet.clientId} 配置片段`}
                    </span>
                    <DSTag color="grey" size="sm">
                      {generatedSnippet.fileName}
                    </DSTag>
                    <DSTag color={generatedSnippet.scope === 'read' ? 'yellow' : 'blue'} size="sm">
                      {snippetScopeLabel}
                    </DSTag>
                    <DSTag
                      color={hasExplicitExport ? (snippetAllowExport ? 'green' : 'grey') : 'blue'}
                      size="sm"
                    >
                      {snippetExportLabel}
                    </DSTag>
                  </div>
                  <DSGhostButton
                    iconOnly
                    size="sm"
                    icon="close"
                    aria-label="收起配置片段"
                    onClick={() => setGeneratedSnippet(null)}
                  />
                </div>
                <DSTextarea
                  readOnly
                  size="sm"
                  rows={4}
                  resizable={false}
                  aria-label="已生成客户端配置"
                  wrapperClassName="external-agent-panel__code-wrap"
                  className="external-agent-panel__preview-input"
                  value={generatedSnippet.content}
                />
                {generatedSnippet.terminalCommand ? (
                  <div className="external-agent-hub__terminal-row">
                    <code className="external-agent-hub__target-path">
                      {generatedSnippet.terminalCommand}
                    </code>
                    <DSButton
                      intent="solid"
                      mode="outlined"
                      size="sm"
                      icon="copy"
                      onClick={() =>
                        void handleCopyPlainText(
                          generatedSnippet.terminalCommand!,
                          '已复制终端安装命令',
                        )
                      }
                    >
                      复制命令
                    </DSButton>
                  </div>
                ) : null}
                <div className="external-agent-hub__preview-hint" role="note">
                  {isRestrictedCeiling
                    ? (hasExplicitExport
                        ? `权限上限提示：此配置已将客户端上限固定为「${snippetScopeLabel} · ${snippetExportLabel}」。后续在此页面调高权限不会突破此上限，如需放开写入或导图，请先调好上方权限再重新生成并替换客户端配置；调低或关闭权限会实时生效。`
                        : `权限上限提示：此配置已将写入上限固定为「${snippetScopeLabel}」，导图权限未在配置中写死，可在上方实时开关；调高写入权限需重新生成并替换配置。`)
                    : (hasExplicitExport
                        ? '权限上限提示：此配置已包含完整客户端权限上限（可信快照写 · 允许导图），后续可直接在上方实时收紧或放开权限，无需重新生成配置。'
                        : '权限上限提示：写入范围已放开为可信快照写，导图权限未在配置中写死，后续可直接在上方实时开关权限，无需重新生成配置。')}
                </div>
              </div>
              );
            })() : null}
          </div>
        ) : null}

        {activeTab === 'spectator' ? (
          <div
            id="external-agent-hub-panel-spectator"
            className="external-agent-hub__list"
            role="tabpanel"
            aria-labelledby="external-agent-hub-tab-spectator"
          >
            <div className="external-agent-hub__card">
              <div className="external-agent-hub__kv-grid">
                <div className="external-agent-hub__kv-item">
                  <span className="external-agent-hub__kv-label">协同锁定状态</span>
                  <div className="external-agent-hub__kv-value">
                    <DSTag color={leaseMeta.color} size="sm">
                      {leaseMeta.label}
                    </DSTag>
                  </div>
                </div>
                <div className="external-agent-hub__kv-item">
                  <span className="external-agent-hub__kv-label">活跃客户端</span>
                  <span className="external-agent-hub__kv-value">
                    {leaseState?.clientDisplayName ?? leaseState?.clientId ?? '无'}
                  </span>
                </div>
                <div className="external-agent-hub__kv-item">
                  <span className="external-agent-hub__kv-label">当前操作摘要</span>
                  <span className="external-agent-hub__kv-value">
                    {leaseState?.currentActionSummary ?? '无进行中操作'}
                  </span>
                </div>
                <div className="external-agent-hub__kv-item">
                  <span className="external-agent-hub__kv-label">待入库专注暂存</span>
                  <span className="external-agent-hub__kv-value">{`${deferredCount} 条`}</span>
                </div>
                <div className="external-agent-hub__kv-item">
                  <span className="external-agent-hub__kv-label">阻塞写入的未保存草稿</span>
                  <span className="external-agent-hub__kv-value">
                    {leaseState?.dirtySourceIds?.length
                      ? leaseState.dirtySourceIds.map(resolveDirtySourceLabel).join('、')
                      : '无'}
                  </span>
                </div>
              </div>

              {deferredItems.length > 0 ? (
                <div className="external-agent-hub__tray-list">
                  {deferredItems.map((item) => (
                    <div key={item.id} className="external-agent-hub__tray-item">
                      <span>{item.summary ?? '专注完成记录'}</span>
                      <span>{formatDateTime(item.enqueuedAt)}</span>
                    </div>
                  ))}
                </div>
              ) : null}

              <div className="external-agent-hub__action-bar">
                <DSButton
                  intent="themed"
                  mode="primary"
                  size="sm"
                  icon="check-circle"
                  disabled={leaseMode !== 'deferred_focus_active' || isDeferredActionBusy}
                  loading={busyActions.has('approve-deferred')}
                  onClick={() => void handleApproveDeferredWrite(true)}
                >
                  放行延后写入
                </DSButton>
                <DSButton
                  intent="solid"
                  mode="outlined"
                  size="sm"
                  icon="clock-circle"
                  disabled={leaseMode !== 'deferred_focus_active' || isDeferredActionBusy}
                  loading={busyActions.has('defer-deferred')}
                  onClick={() => void handleApproveDeferredWrite(false)}
                >
                  暂缓写入
                </DSButton>
                <DSButton
                  intent="solid"
                  mode="outlined"
                  size="sm"
                  icon="clock-circle"
                  disabled={
                    deferredCount === 0
                    || leaseMode === 'active_write_lease'
                    || leaseMode === 'rolling_back'
                    || isTrayOrAbortBusy
                  }
                  loading={busyActions.has('flush-tray')}
                  onClick={() => void handleFlushFocusTray()}
                >
                  立即入库待处理专注
                </DSButton>
                <DSButton
                  intent="danger"
                  mode="outlined"
                  size="sm"
                  icon="undo"
                  disabled={leaseMode === 'idle' || leaseMode === 'rolling_back' || isTrayOrAbortBusy}
                  loading={busyActions.has('force-abort')}
                  onClick={() => setPendingForceAbortOpen(true)}
                >
                  强制收回并还原
                </DSButton>
              </div>
            </div>
          </div>
        ) : null}

        {activeTab === 'audit' ? (
          <div
            id="external-agent-hub-panel-audit"
            className="external-agent-hub__list"
            role="tabpanel"
            aria-labelledby="external-agent-hub-tab-audit"
          >
            {batches.length === 0 ? (
              <div className="external-agent-hub__empty">暂无外部操作批次</div>
            ) : (
              batches.map((batch) => {
                const statusMeta = BATCH_STATUS_META[batch.status];
                const clientLabel =
                  EXTERNAL_CLIENT_META[batch.clientId as ExternalClientId]?.shortName
                  ?? batch.clientId;
                const canUndo =
                  batch.undoAvailable
                  && batch.status !== 'undone'
                  && batch.status !== 'rolled_back';
                const undoDisabled =
                  !canUndo
                  || leaseMode === 'rolling_back'
                  || leaseMode === 'deferred_focus_active'
                  || hasAnyBusy
                  || (leaseMode === 'active_write_lease' && batch.batchId !== leaseState?.batchId);
                return (
                  <div key={batch.batchId} className="external-agent-hub__card">
                    <div className="external-agent-hub__batch-header">
                      <div className="external-agent-hub__batch-meta">
                        <span>{formatDateTime(batch.committedAt ?? batch.startedAt)}</span>
                        <DSTag color="blue" size="sm">
                          {clientLabel}
                        </DSTag>
                        <DSTag color={statusMeta.color} size="sm">
                          {statusMeta.label}
                        </DSTag>
                        <span>{`${batch.entries.length} 项变更`}</span>
                      </div>
                      <DSButton
                        intent="warning"
                        mode="outlined"
                        size="sm"
                        icon="undo"
                        disabled={undoDisabled}
                        loading={busyActions.has(`undo:${batch.batchId}`)}
                        onClick={() => void handleUndoBatch(batch.batchId)}
                      >
                        一键整批撤销
                      </DSButton>
                    </div>
                    <div className="external-agent-hub__batch-summary">{batch.summary}</div>
                    <div className="external-agent-hub__batch-meta">
                      <span>{`影响范围：${formatDomains(batch.affectedCollections, batch.affectedPaths)}`}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        ) : null}
      </div>
    </PaperModal>

    <PaperModal
      open={Boolean(installPlan)}
      onClose={() => {
        if (!isInstallingConfig) {
          setInstallPlan(null);
        }
      }}
      closeDisabled={isInstallingConfig}
      kind="detail"
      size="compact"
      width={560}
      stackLevel={2}
      zIndex={1320}
      fixedFooter
      title={installPlan ? `确认写入 ${installPlan.displayName} 配置` : '确认写入配置'}
      dataTestId="external-agent-install-confirm-modal"
      footer={(
        <div className="external-agent-hub__footer">
          <div className="external-agent-hub__footer-left">
            {installPlan ? (
              <DSButton
                intent="solid"
                mode="outlined"
                size="sm"
                icon="folder"
                disabled={isInstallingConfig}
                onClick={() => void handleOpenConfigDir(installPlan.targetId)}
              >
                打开目录
              </DSButton>
            ) : null}
          </div>
          <div className="external-agent-hub__footer-right">
            <DSButton
              intent="solid"
              mode="outlined"
              size="sm"
              icon="copy"
              disabled={!installPlan || isInstallingConfig}
              onClick={() =>
                installPlan
                && void handleCopyPlainText(
                  installPlan.snippetContent,
                  `已复制 ${installPlan.shortName} 配置片段，可手动粘贴合并`,
                )
              }
            >
              仅复制配置
            </DSButton>
            <DSButton
              intent="solid"
              mode="outlined"
              size="sm"
              disabled={isInstallingConfig}
              onClick={() => setInstallPlan(null)}
            >
              取消
            </DSButton>
            <DSButton
              intent="themed"
              mode="primary"
              size="sm"
              icon="check-circle"
              loading={isInstallingConfig}
              disabled={!installPlan?.canApply || isInstallingConfig}
              onClick={() => void handleConfirmInstallConfig()}
              data-testid="external-agent-install-confirm-btn"
            >
              确认备份并写入
            </DSButton>
          </div>
        </div>
      )}
    >
      {installPlan ? (
        <div className="external-agent-hub__list">
          <div className="external-agent-hub__kv-grid">
            <div className="external-agent-hub__kv-item">
              <span className="external-agent-hub__kv-label">目标配置文件</span>
              <code className="external-agent-hub__target-path">{installPlan.configPath}</code>
            </div>
            <div className="external-agent-hub__kv-item">
              <span className="external-agent-hub__kv-label">本次操作</span>
              <span className="external-agent-hub__kv-value">{installPlan.actionSummary}</span>
            </div>
            <div className="external-agent-hub__kv-item">
              <span className="external-agent-hub__kv-label">运行环境</span>
              <span className="external-agent-hub__kv-value">{installPlan.runtimeDetail}</span>
            </div>
            <div className="external-agent-hub__kv-item">
              <span className="external-agent-hub__kv-label">写入权限预设</span>
              <span className="external-agent-hub__kv-value">
                {`${SCOPE_LABELS[installPlan.scope]}（导图开关实时控制）`}
              </span>
            </div>
          </div>

          {installPlan.backupHint ? (
            <div className="external-agent-hub__onboarding-tip" role="note">
              {installPlan.backupHint}
            </div>
          ) : null}

          {installPlan.willAutoEnableClient ? (
            <div className="external-agent-hub__onboarding-tip" role="note">
              写入完成后将自动启用该客户端的访问开关（不会自动调高写入范围或开启导图）。
            </div>
          ) : null}

          {!installPlan.canApply && installPlan.blockedReason ? (
            <div className="external-agent-hub__feedback external-agent-hub__feedback--error" role="alert">
              {installPlan.blockedReason}
            </div>
          ) : null}

          <div className="external-agent-hub__preview-box">
            <div className="external-agent-hub__preview-header">
              <span className="external-agent-hub__client-name">
                {installPlan.canApply ? '合并后内容预览' : '待写入配置片段'}
              </span>
              <DSTag color="grey" size="sm">
                {installPlan.format.toUpperCase()}
              </DSTag>
            </div>
            <DSTextarea
              readOnly
              size="sm"
              rows={8}
              resizable={false}
              aria-label="写入配置预览"
              wrapperClassName="external-agent-panel__code-wrap"
              className="external-agent-panel__preview-input"
              value={installPlan.canApply ? installPlan.mergedPreview : installPlan.snippetContent}
            />
          </div>

          {installPlan.terminalCommand ? (
            <div className="external-agent-hub__terminal-row">
              <code className="external-agent-hub__target-path">
                {installPlan.terminalCommand}
              </code>
              <DSButton
                intent="solid"
                mode="outlined"
                size="sm"
                icon="copy"
                onClick={() =>
                  void handleCopyPlainText(
                    installPlan.terminalCommand!,
                    '已复制终端安装命令',
                  )
                }
              >
                复制命令
              </DSButton>
            </div>
          ) : null}
        </div>
      ) : null}
    </PaperModal>

    <PaperModal
      open={pendingForceAbortOpen}
      onClose={() => {
        if (!busyActions.has('force-abort')) {
          setPendingForceAbortOpen(false);
        }
      }}
      closeDisabled={busyActions.has('force-abort')}
      kind="detail"
      size="compact"
      width={440}
      stackLevel={2}
      zIndex={1320}
      fixedFooter
      title="确认强制收回写入锁定？"
      dataTestId="external-agent-force-abort-modal"
      footer={(
        <div className="external-agent-hub__footer">
          <div />
          <div className="external-agent-hub__footer-right">
            <DSButton
              intent="solid"
              mode="outlined"
              disabled={busyActions.has('force-abort')}
              onClick={() => setPendingForceAbortOpen(false)}
            >
              取消
            </DSButton>
            <DSButton
              intent="danger"
              mode="primary"
              icon="undo"
              loading={busyActions.has('force-abort')}
              disabled={busyActions.has('force-abort')}
              onClick={() => void handleForceAbortLease()}
              data-testid="external-agent-force-abort-confirm"
            >
              确认收回并还原
            </DSButton>
          </div>
        </div>
      )}
    >
      <div className="external-agent-hub__list">
        <div className="external-agent-hub__batch-summary">
          收回写入锁定后会立即中断当前外部协同会话，并尝试将尚未提交的改动还原到操作前快照。
        </div>
      </div>
    </PaperModal>

    <PaperModal
      open={Boolean(pendingForceUndoBatch)}
      onClose={() => {
        if (!isForceUndoing) {
          setPendingForceUndoBatch(null);
          setPendingForceUndoMessage(null);
        }
      }}
      closeDisabled={isForceUndoing}
      kind="detail"
      size="compact"
      width={460}
      stackLevel={2}
      zIndex={1320}
      fixedFooter
      title="检测到后续新修改"
      dataTestId="external-agent-force-undo-modal"
      footer={(
        <div className="external-agent-hub__footer">
          <div />
          <div className="external-agent-hub__footer-right">
            <DSButton
              intent="solid"
              mode="outlined"
              disabled={isForceUndoing}
              onClick={() => {
                setPendingForceUndoBatch(null);
                setPendingForceUndoMessage(null);
              }}
            >
              取消
            </DSButton>
            <DSButton
              intent="danger"
              mode="primary"
              icon="undo"
              loading={isForceUndoing}
              disabled={isForceUndoing}
              onClick={() => void handleConfirmForceUndo()}
              data-testid="external-agent-force-undo-confirm"
            >
              覆盖并强制撤销
            </DSButton>
          </div>
        </div>
      )}
    >
      <div className="external-agent-hub__list">
        <div className="external-agent-hub__batch-summary">
          {pendingForceUndoMessage
            ?? '该批次提交之后，本机数据、笔记或尚未保存的草稿已有新的修改。继续撤销将会覆盖这些后续改动，并恢复到该批次执行前的状态。'}
        </div>
      </div>
    </PaperModal>
    </>
  );
};

export default ExternalAgentHubModal;

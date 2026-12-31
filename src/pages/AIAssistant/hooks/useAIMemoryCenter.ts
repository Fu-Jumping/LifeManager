import { useCallback, useEffect, useRef, useState } from 'react';
import {
  consolidateMemoriesViaBridge,
  forgetMemoryItemViaBridge,
  getMemoryCenterSnapshot,
  isMemoryCenterAvailable,
  resolveProfileProposalViaBridge,
  restoreMemoryItemViaBridge,
  setProfileLockViaBridge,
  updateMemoryItemViaBridge,
  upsertProfileFieldViaBridge,
} from '../../../services/aiAgentBridge';
import { toUserFriendlyErrorMessage } from '../../../shared/ai/userFacingCopy';
import type {
  AgentMemoryCenterSnapshot,
  MemoryConsolidateRequest,
  MemoryForgetResult,
  MemoryItemForgetRequest,
  MemoryItemRestoreRequest,
  MemoryItemUpdateRequest,
  MemorySnapshotQueryInput,
  ProfileFieldUpsertRequest,
  ProfileResolveProposalRequest,
  ProfileSetLockRequest,
} from '../../../types/aiMemory';

export interface UseAIMemoryCenterOptions {
  enabled?: boolean;
  /** 当前承载面是否可见/活跃；非活跃态下暂停轮询与外部中心更新监听，恢复活跃时自动拉齐。 */
  active?: boolean;
  onError?: (msg: string) => void;
}

export interface UseAIMemoryCenterResult {
  available: boolean;
  memorySnapshot: AgentMemoryCenterSnapshot | undefined;
  memoryLoading: boolean;
  consolidatingMemory: boolean;
  pendingProposalCount: number;
  refreshMemory: (query?: MemorySnapshotQueryInput) => Promise<void>;
  consolidateMemory: (req?: MemoryConsolidateRequest) => Promise<void>;
  resolveProfileProposal: (req: ProfileResolveProposalRequest) => Promise<boolean>;
  upsertProfileField: (req: ProfileFieldUpsertRequest) => Promise<boolean>;
  setProfileLock: (req: ProfileSetLockRequest) => Promise<boolean>;
  updateMemoryItem: (req: MemoryItemUpdateRequest) => Promise<boolean>;
  forgetMemoryItem: (req: MemoryItemForgetRequest) => Promise<boolean>;
  softForgetMemoryItem: (req: MemoryItemForgetRequest) => Promise<MemoryForgetResult>;
  restoreMemoryItem: (req: MemoryItemRestoreRequest) => Promise<boolean>;
}

const formatErrorMessage = (error: unknown, fallback: string): string =>
  toUserFriendlyErrorMessage(error, fallback);

/**
 * 个人画像与离散记忆中心 Hook：封装 IPC 快照拉取、待确认建议计数与安全变更后刷新；
 * 桥接不可用或被禁用时返回 `memorySnapshot: undefined` 与稳定空操作回调，保持旧页签零干扰。
 */
export function useAIMemoryCenter(
  options?: UseAIMemoryCenterOptions,
): UseAIMemoryCenterResult {
  const available = options?.enabled !== false && isMemoryCenterAvailable();
  const active = options?.active !== false;
  const [memorySnapshot, setMemorySnapshot] = useState<AgentMemoryCenterSnapshot | undefined>(
    undefined,
  );
  const [memoryLoading, setMemoryLoading] = useState<boolean>(available && active);
  const [consolidatingMemory, setConsolidatingMemory] = useState<boolean>(false);

  const mountedRef = useRef(true);
  const snapshotSeqRef = useRef(0);
  const consolidatingRef = useRef(false);
  const mutationInFlightRef = useRef(false);
  const optionsRef = useRef(options);
  const availableRef = useRef(available);
  const activeRef = useRef(active);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    optionsRef.current = options;
    availableRef.current = available;
    activeRef.current = active;
  });

  const refreshMemory = useCallback(async (query?: MemorySnapshotQueryInput): Promise<void> => {
    if (!availableRef.current || !activeRef.current || !isMemoryCenterAvailable()) {
      return;
    }

    const seq = ++snapshotSeqRef.current;
    if (mountedRef.current) {
      setMemoryLoading(true);
    }

    try {
      const snapshot = await getMemoryCenterSnapshot(query);
      if (!mountedRef.current || !availableRef.current || !activeRef.current || seq !== snapshotSeqRef.current) {
        return;
      }
      setMemorySnapshot(snapshot ?? undefined);
    } catch (error) {
      if (
        !mountedRef.current
        || !availableRef.current
        || !activeRef.current
        || seq !== snapshotSeqRef.current
      ) {
        return;
      }
      optionsRef.current?.onError?.(formatErrorMessage(error, '读取个人画像与记忆失败'));
    } finally {
      if (mountedRef.current && seq === snapshotSeqRef.current) {
        setMemoryLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!available) {
      snapshotSeqRef.current += 1;
      setMemorySnapshot(undefined);
      setMemoryLoading(false);
      setConsolidatingMemory(false);
      return;
    }
    if (!active) {
      snapshotSeqRef.current += 1;
      setMemoryLoading(false);
      return;
    }
    activeRef.current = true;
    void refreshMemory();
    const unsubscribeHub = window.electronAPI?.externalAgentSubscribeHubUpdated?.(() => {
      void refreshMemory();
    });
    return () => {
      unsubscribeHub?.();
    };
  }, [active, available, refreshMemory]);

  const executeMemoryMutation = useCallback(async (
    task: () => Promise<{ ok: boolean; error?: string; reason?: string }>,
    fallbackErrorMessage: string,
  ): Promise<boolean> => {
    if (!availableRef.current || !isMemoryCenterAvailable()) {
      return false;
    }
    if (mutationInFlightRef.current || consolidatingRef.current) {
      optionsRef.current?.onError?.(
        consolidatingRef.current
          ? '正在整理记忆，请稍后再试'
          : '上一项记忆修改尚未完成，请稍后再试',
      );
      return false;
    }

    mutationInFlightRef.current = true;
    try {
      const result = await task();
      if (!mountedRef.current || !availableRef.current) {
        return false;
      }
      if (!result.ok) {
        optionsRef.current?.onError?.(
          toUserFriendlyErrorMessage(
            result.error?.trim() || result.reason?.trim(),
            fallbackErrorMessage,
          ),
        );
        return false;
      }
      await refreshMemory();
      return true;
    } catch (error) {
      if (!mountedRef.current) {
        return false;
      }
      optionsRef.current?.onError?.(formatErrorMessage(error, fallbackErrorMessage));
      return false;
    } finally {
      mutationInFlightRef.current = false;
    }
  }, [refreshMemory]);

  const consolidateMemory = useCallback(async (req?: MemoryConsolidateRequest): Promise<void> => {
    if (!availableRef.current || !isMemoryCenterAvailable()) {
      return;
    }
    if (consolidatingRef.current || mutationInFlightRef.current) {
      optionsRef.current?.onError?.(
        consolidatingRef.current
          ? '正在整理记忆，请稍候'
          : '上一项记忆修改尚未完成，请稍后再整理',
      );
      return;
    }

    consolidatingRef.current = true;
    if (mountedRef.current) {
      setConsolidatingMemory(true);
    }

    try {
      const result = await consolidateMemoriesViaBridge(req);
      if (!mountedRef.current || !availableRef.current) {
        return;
      }
      if (!result) {
        optionsRef.current?.onError?.('记忆整理服务不可用');
        return;
      }
      if (result.skipped) {
        const skippedMessage = result.reason === 'busy'
          ? '记忆整理正在进行中，请稍候'
          : result.reason === 'unavailable'
            ? '记忆整理服务暂不可用'
            : '整理沉淀记忆失败，请稍后重试';
        optionsRef.current?.onError?.(skippedMessage);
        return;
      }
      await refreshMemory();
    } catch (error) {
      if (!mountedRef.current) {
        return;
      }
      optionsRef.current?.onError?.(formatErrorMessage(error, '整理沉淀记忆失败'));
    } finally {
      consolidatingRef.current = false;
      if (mountedRef.current) {
        setConsolidatingMemory(false);
      }
    }
  }, [refreshMemory]);

  const resolveProfileProposal = useCallback(
    (req: ProfileResolveProposalRequest): Promise<boolean> =>
      executeMemoryMutation(
        () => resolveProfileProposalViaBridge(req),
        '处理画像更新建议失败',
      ),
    [executeMemoryMutation],
  );

  const upsertProfileField = useCallback(
    (req: ProfileFieldUpsertRequest): Promise<boolean> =>
      executeMemoryMutation(
        () => upsertProfileFieldViaBridge(req),
        '保存个人偏好失败',
      ),
    [executeMemoryMutation],
  );

  const setProfileLock = useCallback(
    (req: ProfileSetLockRequest): Promise<boolean> =>
      executeMemoryMutation(
        () => setProfileLockViaBridge(req),
        '更新画像锁定状态失败',
      ),
    [executeMemoryMutation],
  );

  const updateMemoryItem = useCallback(
    (req: MemoryItemUpdateRequest): Promise<boolean> =>
      executeMemoryMutation(
        () => updateMemoryItemViaBridge(req),
        '更新长期记忆失败',
      ),
    [executeMemoryMutation],
  );

  const forgetMemoryItem = useCallback(
    (req: MemoryItemForgetRequest): Promise<boolean> =>
      executeMemoryMutation(
        () => forgetMemoryItemViaBridge(req),
        '删除长期记忆失败',
      ),
    [executeMemoryMutation],
  );

  const softForgetMemoryItem = useCallback(async (
    req: MemoryItemForgetRequest,
  ): Promise<MemoryForgetResult> => {
    if (!availableRef.current || !isMemoryCenterAvailable()) {
      return { ok: false, forgotten: false, error: '当前暂无法执行遗忘操作' };
    }
    if (mutationInFlightRef.current || consolidatingRef.current) {
      const busyMessage = consolidatingRef.current
        ? '正在整理记忆，请稍后再遗忘'
        : '上一项记忆修改尚未完成，请稍后再试';
      optionsRef.current?.onError?.(busyMessage);
      return { ok: false, forgotten: false, error: busyMessage };
    }
    mutationInFlightRef.current = true;
    try {
      const result = await forgetMemoryItemViaBridge({ ...req, soft: true });
      if (!mountedRef.current || !availableRef.current) {
        return result;
      }
      if (!result.ok) {
        optionsRef.current?.onError?.(
          toUserFriendlyErrorMessage(result.error?.trim(), '遗忘长期记忆失败'),
        );
        return result;
      }
      await refreshMemory();
      return result;
    } catch (error) {
      const message = formatErrorMessage(error, '遗忘长期记忆失败');
      if (mountedRef.current) {
        optionsRef.current?.onError?.(message);
      }
      return { ok: false, forgotten: false, error: message };
    } finally {
      mutationInFlightRef.current = false;
    }
  }, [refreshMemory]);

  const restoreMemoryItem = useCallback(
    (req: MemoryItemRestoreRequest): Promise<boolean> =>
      executeMemoryMutation(
        () => restoreMemoryItemViaBridge(req),
        '恢复长期记忆失败',
      ),
    [executeMemoryMutation],
  );

  const effectiveSnapshot = available ? memorySnapshot : undefined;
  const effectiveLoading = available ? memoryLoading : false;
  const effectiveConsolidating = available ? consolidatingMemory : false;
  const pendingProposalCount = effectiveSnapshot
    ? (effectiveSnapshot.pendingProposals ?? []).filter((item) => item.status === 'pending').length
    : 0;

  return {
    available,
    memorySnapshot: effectiveSnapshot,
    memoryLoading: effectiveLoading,
    consolidatingMemory: effectiveConsolidating,
    pendingProposalCount,
    refreshMemory,
    consolidateMemory,
    resolveProfileProposal,
    upsertProfileField,
    setProfileLock,
    updateMemoryItem,
    forgetMemoryItem,
    softForgetMemoryItem,
    restoreMemoryItem,
  };
}

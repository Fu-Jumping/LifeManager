import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  EXTERNAL_CLIENT_META,
  type ExternalAgentLeaseState,
  type ExternalClientId,
  type ExternalWriteReceipt,
} from '../shared/externalAgentTypes';
import {
  getExternalAgentLeaseState,
  runWithForceExternalUndoTransaction,
  setExternalAgentLeaseState,
  subscribeExternalAgentLeaseState,
  syncDirtyRendererStateNow,
} from '../services/externalAgentLeaseState';
import { showGlobalToast } from '../services/globalToast';
import { toAppUserFriendlyError } from '../shared/userFacingErrors';
import type { ExternalAgentBatchOperationResult } from '../types/electronApi';
import { DSButton, DSTag, FigmaIcon } from './design-system';
import { PaperModal } from './paper';
import './SpectatorModeBanner.css';

export const EXTERNAL_AGENT_BATCH_UNDONE_EVENT = 'lifemanager:external-agent-batch-undone';
const RECEIPT_AUTO_COLLAPSE_MS = 5_000;

export interface SpectatorModeBannerProps {
  leaseState?: ExternalAgentLeaseState;
  mutatedCount?: number;
  recentReceipt?: ExternalWriteReceipt | null;
  aborting?: boolean;
  approving?: boolean;
  onForceAbort?: () => void | Promise<void>;
  onApproveDeferred?: (approve: boolean) => void | Promise<void>;
  onUndoRecentReceipt?: (
    batchId: string,
    options?: { force?: boolean },
  ) => void | Promise<void | ExternalAgentBatchOperationResult>;
  onDismissRecentReceipt?: () => void;
  onCancelForceUndo?: () => void;
  onFlushDeferredFocus?: () => void | Promise<void>;
  className?: string;
}

const resolveConflictModalMessage = (errorMessage?: string | null): string | null => {
  const trimmed = errorMessage?.trim();
  if (!trimmed) {
    return null;
  }
  // 仅向用户透传针对“尚未保存草稿”的友好冲突说明，避免服务端历史文案泄露 force: true 等内部参数。
  if (trimmed.includes('尚未保存') && !/force\s*:/i.test(trimmed)) {
    return toAppUserFriendlyError(trimmed, '') || null;
  }
  return null;
};

const isPostBatchConflict = (result: unknown): boolean =>
  Boolean(
    result
    && typeof result === 'object'
    && 'ok' in result
    && (result as ExternalAgentBatchOperationResult).ok === false
    && (
      (result as ExternalAgentBatchOperationResult).conflict === true
      || (result as ExternalAgentBatchOperationResult).errorCode === 'POST_BATCH_CONFLICT'
    ),
  );

const resolveClientLabelFromIdentity = (
  clientId: ExternalClientId | string | null | undefined,
  clientDisplayName?: string | null,
): string => {
  const directName = clientDisplayName?.trim();
  if (directName) {
    return directName;
  }
  if (clientId && Object.prototype.hasOwnProperty.call(EXTERNAL_CLIENT_META, clientId)) {
    return EXTERNAL_CLIENT_META[clientId as ExternalClientId].displayName;
  }
  return clientId?.trim() || '外部桌面端';
};

const resolveClientLabel = (state: ExternalAgentLeaseState): string =>
  resolveClientLabelFromIdentity(state.clientId, state.clientDisplayName);

const resolveActionSummary = (state: ExternalAgentLeaseState): string => {
  const trimmed = state.currentActionSummary?.trim();
  if (trimmed) {
    return trimmed;
  }
  if (state.mode === 'rolling_back') {
    return '还原操作前快照';
  }
  if (state.mode === 'deferred_focus_active') {
    return '请求写入数据';
  }
  return '协同整理记录';
};

export const SpectatorModeBanner: React.FC<SpectatorModeBannerProps> = ({
  leaseState: controlledLeaseState,
  mutatedCount = 0,
  recentReceipt = null,
  aborting = false,
  approving = false,
  onForceAbort,
  onApproveDeferred,
  onUndoRecentReceipt,
  onDismissRecentReceipt,
  onCancelForceUndo,
  onFlushDeferredFocus,
  className,
}) => {
  const [mirrorState, setMirrorState] = useState<ExternalAgentLeaseState>(() =>
    getExternalAgentLeaseState(),
  );
  const [busyAction, setBusyAction] = useState<
    'abort' | 'approve' | 'defer' | 'undo-receipt' | 'flush-focus' | null
  >(null);
  const [pendingForceUndoBatchId, setPendingForceUndoBatchId] = useState<string | null>(null);
  const [pendingForceUndoMessage, setPendingForceUndoMessage] = useState<string | null>(null);
  const [dismissedReceiptBatchId, setDismissedReceiptBatchId] = useState<string | null>(null);
  const busyActionRef = useRef<
    'abort' | 'approve' | 'defer' | 'undo-receipt' | 'flush-focus' | null
  >(null);
  const cancelConflictTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const onDismissRecentReceiptRef = useRef(onDismissRecentReceipt);
  onDismissRecentReceiptRef.current = onDismissRecentReceipt;
  const recentReceiptBatchIdRef = useRef<string | null>(recentReceipt?.batchId ?? null);
  recentReceiptBatchIdRef.current = recentReceipt?.batchId ?? null;
  const pendingForceUndoBatchIdRef = useRef<string | null>(null);
  pendingForceUndoBatchIdRef.current = pendingForceUndoBatchId;
  const activeStateRef = useRef<ExternalAgentLeaseState>(controlledLeaseState ?? mirrorState);

  const clearCancelConflictTimer = useCallback(() => {
    if (cancelConflictTimerRef.current !== null) {
      clearTimeout(cancelConflictTimerRef.current);
      cancelConflictTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    clearCancelConflictTimer();
    setDismissedReceiptBatchId(null);
    const currentActive = activeStateRef.current;
    const isSameBatchRollback =
      currentActive.mode === 'rolling_back'
      && pendingForceUndoBatchIdRef.current !== null
      && currentActive.batchId === pendingForceUndoBatchIdRef.current;
    const batchChanged =
      pendingForceUndoBatchIdRef.current !== null
      && recentReceipt?.batchId !== pendingForceUndoBatchIdRef.current;
    if ((!recentReceipt?.batchId || batchChanged) && !isSameBatchRollback && busyActionRef.current !== 'undo-receipt') {
      setPendingForceUndoBatchId(null);
      setPendingForceUndoMessage(null);
    }
  }, [clearCancelConflictTimer, recentReceipt?.batchId]);

  useEffect(() => () => {
    clearCancelConflictTimer();
  }, [clearCancelConflictTimer]);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return undefined;
    }
    const handleBatchUndone = (event: Event) => {
      const batchId = (event as CustomEvent<{ batchId?: string } | undefined>).detail?.batchId;
      const currentReceiptBatchId = recentReceiptBatchIdRef.current;
      if (!currentReceiptBatchId) {
        return;
      }
      if (batchId && batchId !== currentReceiptBatchId) {
        return;
      }
      clearCancelConflictTimer();
      setPendingForceUndoBatchId(null);
      setPendingForceUndoMessage(null);
      setDismissedReceiptBatchId(currentReceiptBatchId);
      onDismissRecentReceiptRef.current?.();
    };
    window.addEventListener(EXTERNAL_AGENT_BATCH_UNDONE_EVENT, handleBatchUndone as EventListener);
    return () => {
      window.removeEventListener(EXTERNAL_AGENT_BATCH_UNDONE_EVENT, handleBatchUndone as EventListener);
    };
  }, [clearCancelConflictTimer]);

  useEffect(() => {
    if (controlledLeaseState !== undefined) {
      return undefined;
    }
    setMirrorState(getExternalAgentLeaseState());
    return subscribeExternalAgentLeaseState((next) => {
      setMirrorState(next);
    });
  }, [controlledLeaseState]);

  const effectiveRecentReceipt =
    recentReceipt && dismissedReceiptBatchId !== recentReceipt.batchId
      ? recentReceipt
      : null;

  const activeState = controlledLeaseState ?? mirrorState;
  activeStateRef.current = activeState;
  const numericDeferredFocusCount =
    typeof activeState.deferredFocusCount === 'number' && Number.isFinite(activeState.deferredFocusCount)
      ? Math.max(0, Math.floor(activeState.deferredFocusCount))
      : 0;
  const itemDeferredFocusCount = Array.isArray(activeState.deferredFocusItems)
    ? activeState.deferredFocusItems.length
    : 0;
  const deferredFocusCount = Math.max(numericDeferredFocusCount, itemDeferredFocusCount);
  const isFlushingFocus = busyAction === 'flush-focus';
  const isUndoingReceipt = busyAction === 'undo-receipt';
  const isAnyBusy = busyAction !== null;

  useEffect(() => {
    if (
      activeState.mode === 'active_write_lease'
      || activeState.mode === 'deferred_focus_active'
      || (
        activeState.mode === 'rolling_back'
        && pendingForceUndoBatchId !== null
        && activeState.batchId !== pendingForceUndoBatchId
      )
    ) {
      clearCancelConflictTimer();
      setPendingForceUndoBatchId(null);
      setPendingForceUndoMessage(null);
    }
  }, [activeState.batchId, activeState.mode, clearCancelConflictTimer, pendingForceUndoBatchId]);

  const handleFlushDeferredFocus = async () => {
    if (busyActionRef.current !== null) {
      return;
    }
    clearCancelConflictTimer();
    busyActionRef.current = 'flush-focus';
    setBusyAction('flush-focus');
    try {
      if (onFlushDeferredFocus) {
        await onFlushDeferredFocus();
      } else {
        const result = await window.electronAPI?.externalAgentFlushFocusTray?.();
        if (!result) {
          return;
        }
        if (result.failedCount > 0 || result.errors.length > 0) {
          const detail = result.errors[0]?.error;
          showGlobalToast({
            type: 'error',
            content: toAppUserFriendlyError(
              detail,
              result.flushedCount > 0
                ? `已入库 ${result.flushedCount} 条专注记录，仍有 ${result.remainingItems.length} 条未入库，请稍后重试。`
                : '专注暂存记录入库失败，请稍后重试。',
            ),
          });
        } else if (result.flushedCount > 0) {
          showGlobalToast({
            type: 'success',
            content: `已补录 ${result.flushedCount} 条暂存专注记录。`,
          });
        }
        const latestLease = await window.electronAPI?.externalAgentGetLeaseState?.();
        if (latestLease) {
          setExternalAgentLeaseState(latestLease);
        }
      }
    } catch (error) {
      if (!onFlushDeferredFocus) {
        showGlobalToast({
          type: 'error',
          content: toAppUserFriendlyError(error, '专注暂存记录入库失败，请稍后重试。'),
        });
      }
    } finally {
      busyActionRef.current = null;
      setBusyAction(null);
    }
  };

  const handleCancelForceUndoModal = () => {
    if (isUndoingReceipt) {
      return;
    }
    const targetBatchId = effectiveRecentReceipt?.batchId ?? pendingForceUndoBatchId;
    setPendingForceUndoBatchId(null);
    setPendingForceUndoMessage(null);
    onCancelForceUndo?.();
    clearCancelConflictTimer();
    if (!targetBatchId) {
      return;
    }
    cancelConflictTimerRef.current = setTimeout(() => {
      cancelConflictTimerRef.current = null;
      if (onDismissRecentReceiptRef.current) {
        onDismissRecentReceiptRef.current();
      } else {
        setDismissedReceiptBatchId(targetBatchId);
      }
    }, RECEIPT_AUTO_COLLAPSE_MS);
  };

  const executeUndoReceipt = async (batchId: string, force = false) => {
    if (busyActionRef.current !== null || !batchId) {
      return;
    }
    clearCancelConflictTimer();
    busyActionRef.current = 'undo-receipt';
    setBusyAction('undo-receipt');
    try {
      if (onUndoRecentReceipt) {
        const result = force
          ? await onUndoRecentReceipt(batchId, { force: true })
          : await onUndoRecentReceipt(batchId);
        if (!force && isPostBatchConflict(result)) {
          setPendingForceUndoBatchId(batchId);
          setPendingForceUndoMessage(
            resolveConflictModalMessage(
              (result as ExternalAgentBatchOperationResult | undefined)?.errorMessage,
            ),
          );
          return;
        }
        if (force) {
          setPendingForceUndoBatchId(null);
          setPendingForceUndoMessage(null);
        }
      } else {
        let result;
        if (force) {
          result = await runWithForceExternalUndoTransaction(() =>
            window.electronAPI?.externalAgentUndoBatch?.(batchId, { force: true }) ?? Promise.resolve(undefined),
          );
        } else {
          await syncDirtyRendererStateNow();
          result = await window.electronAPI?.externalAgentUndoBatch?.(batchId);
        }
        if (!force && isPostBatchConflict(result)) {
          setPendingForceUndoBatchId(batchId);
          setPendingForceUndoMessage(resolveConflictModalMessage(result?.errorMessage));
          return;
        }
        if (force) {
          setPendingForceUndoBatchId(null);
          setPendingForceUndoMessage(null);
        }
        if (result && !result.ok) {
          showGlobalToast({
            type: 'error',
            content: isPostBatchConflict(result)
              ? '检测到后续仍有新改动，暂无法完成强制撤销，请稍后重试。'
              : toAppUserFriendlyError(result.errorMessage, '整批撤销失败，请稍后重试。'),
          });
        } else if (result?.ok) {
          setDismissedReceiptBatchId(batchId);
          onDismissRecentReceipt?.();
        }
      }
    } catch (error) {
      if (force) {
        setPendingForceUndoBatchId(null);
        setPendingForceUndoMessage(null);
      }
      if (!onUndoRecentReceipt) {
        showGlobalToast({
          type: 'error',
          content: toAppUserFriendlyError(error, '整批撤销失败，请稍后重试。'),
        });
      }
    } finally {
      busyActionRef.current = null;
      setBusyAction(null);
    }
  };

  const forceUndoModal = (
    <PaperModal
      open={Boolean(pendingForceUndoBatchId)}
      onClose={handleCancelForceUndoModal}
      closeDisabled={isUndoingReceipt}
      kind="detail"
      size="compact"
      width={460}
      stackLevel={2}
      zIndex={1350}
      fixedFooter
      title="检测到后续新修改"
      dataTestId="spectator-banner-force-undo-modal"
      footer={(
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <DSButton
            intent="solid"
            mode="outlined"
            disabled={isUndoingReceipt}
            onClick={handleCancelForceUndoModal}
          >
            取消
          </DSButton>
          <DSButton
            intent="danger"
            mode="primary"
            icon="undo"
            loading={isUndoingReceipt}
            disabled={isUndoingReceipt}
            onClick={() => {
              if (pendingForceUndoBatchId) {
                void executeUndoReceipt(pendingForceUndoBatchId, true);
              }
            }}
            data-testid="spectator-banner-force-undo-confirm"
          >
            覆盖并强制撤销
          </DSButton>
        </div>
      )}
    >
      <div style={{ lineHeight: 1.6 }}>
        {pendingForceUndoMessage
          ?? '该批次完成后，本机数据、笔记或尚未保存的草稿已有新的修改。继续撤销将会覆盖这些后续改动，并恢复到该批次执行前的状态。'}
      </div>
    </PaperModal>
  );

  if (activeState.mode === 'idle') {
    if (!effectiveRecentReceipt && deferredFocusCount === 0) {
      return forceUndoModal;
    }

    if (!effectiveRecentReceipt) {
      const pendingSummary = `有 ${deferredFocusCount} 条专注完成记录暂存在本地，尚未入库`;
      return (
        <>
          <div className="spectator-mode-banner-anchor">
            <div
              role="status"
              aria-live="polite"
              data-testid="spectator-mode-banner"
              data-lease-mode="deferred_focus_pending"
              className={[
                'spectator-mode-banner',
                'spectator-mode-banner--deferred_focus_active',
                className,
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <div className="spectator-mode-banner__main">
                <DSTag color="yellow" size="md" icon="clock-circle">
                  待入库专注
                </DSTag>
                <span
                  className="spectator-mode-banner__summary"
                  data-testid="spectator-banner-summary"
                  title={pendingSummary}
                >
                  {pendingSummary}
                </span>
              </div>
              <div className="spectator-mode-banner__meta">
                <DSTag
                  color="yellow"
                  size="md"
                  icon="clock-circle"
                  data-testid="spectator-banner-deferred-focus"
                >
                  专注暂存 {deferredFocusCount} 条
                </DSTag>
              </div>
              <div className="spectator-mode-banner__actions">
                <DSButton
                  size="sm"
                  intent="themed"
                  mode="primary"
                  icon="check-circle"
                  loading={isFlushingFocus}
                  disabled={isAnyBusy}
                  onClick={() => void handleFlushDeferredFocus()}
                  data-testid="spectator-banner-flush-focus"
                >
                  立即入库
                </DSButton>
              </div>
            </div>
          </div>
          {forceUndoModal}
        </>
      );
    }

    const receiptClientLabel = resolveClientLabelFromIdentity(
      effectiveRecentReceipt.clientId,
      effectiveRecentReceipt.clientDisplayName,
    );
    const receiptSummary = effectiveRecentReceipt.actionSummary?.trim() || '已完成协同写入';
    const receiptCount =
      typeof effectiveRecentReceipt.mutatedCount === 'number' && Number.isFinite(effectiveRecentReceipt.mutatedCount)
        ? Math.max(0, Math.floor(effectiveRecentReceipt.mutatedCount))
        : 0;

    const handleUndoReceipt = async () => {
      await executeUndoReceipt(effectiveRecentReceipt.batchId, false);
    };

    return (
      <>
        <div className="spectator-mode-banner-anchor">
          <div
            role="status"
            aria-live="polite"
            data-testid="spectator-mode-banner"
            data-lease-mode="recent_receipt"
            className={[
              'spectator-mode-banner',
              'spectator-mode-banner--recent_receipt',
              className,
            ]
              .filter(Boolean)
              .join(' ')}
          >
            <div className="spectator-mode-banner__main">
              <DSTag color="green" size="md" icon="check-circle-filled">
                协同完成
              </DSTag>
              <span className="spectator-mode-banner__client" data-testid="spectator-banner-client">
                {receiptClientLabel}
              </span>
              <span
                className="spectator-mode-banner__summary"
                data-testid="spectator-banner-summary"
                title={receiptSummary}
              >
                {receiptSummary}
              </span>
            </div>
            <div className="spectator-mode-banner__meta">
              <DSTag color="grey" size="md" data-testid="spectator-banner-mutated-count">
                已改 {receiptCount} 条
              </DSTag>
              {deferredFocusCount > 0 ? (
                <DSTag
                  color="yellow"
                  size="md"
                  icon="clock-circle"
                  data-testid="spectator-banner-deferred-focus"
                >
                  专注暂存 {deferredFocusCount} 条
                </DSTag>
              ) : null}
            </div>
            <div className="spectator-mode-banner__actions">
              {deferredFocusCount > 0 ? (
                <DSButton
                  size="sm"
                  intent="themed"
                  mode="primary"
                  icon="check-circle"
                  loading={isFlushingFocus}
                  disabled={isAnyBusy}
                  onClick={() => void handleFlushDeferredFocus()}
                  data-testid="spectator-banner-flush-focus"
                >
                  立即入库
                </DSButton>
              ) : null}
              <DSButton
                size="sm"
                intent="danger"
                mode="outlined"
                icon="undo"
                loading={isUndoingReceipt}
                disabled={isAnyBusy}
                onClick={() => void handleUndoReceipt()}
                data-testid="spectator-banner-undo-receipt"
              >
                一键撤销
              </DSButton>
              <DSButton
                size="sm"
                intent="solid"
                mode="outlined"
                icon="close-circle"
                disabled={isAnyBusy}
                onClick={() => {
                  clearCancelConflictTimer();
                  if (onDismissRecentReceipt) {
                    onDismissRecentReceipt();
                  } else {
                    setDismissedReceiptBatchId(effectiveRecentReceipt.batchId);
                  }
                }}
                data-testid="spectator-banner-dismiss-receipt"
              >
                关闭
              </DSButton>
            </div>
          </div>
        </div>
        {forceUndoModal}
      </>
    );
  }

  const clientLabel = resolveClientLabel(activeState);
  const actionSummary = resolveActionSummary(activeState);
  const normalizedMutatedCount =
    typeof mutatedCount === 'number' && Number.isFinite(mutatedCount)
      ? Math.max(0, Math.floor(mutatedCount))
      : 0;

  const isRollingBack = activeState.mode === 'rolling_back';
  const isDeferredPrompt = activeState.mode === 'deferred_focus_active';
  const isAbortLoading = aborting || busyAction === 'abort';
  const isAbortDisabled = isRollingBack || isAbortLoading || isAnyBusy;
  const isApproveLoading = approving || busyAction === 'approve';
  const isDeferLoading = busyAction === 'defer';
  const isDeferredActionBusy = approving || isAnyBusy;

  const handleForceAbort = async () => {
    if (isRollingBack || aborting || busyActionRef.current !== null) {
      return;
    }
    busyActionRef.current = 'abort';
    setBusyAction('abort');
    try {
      if (onForceAbort) {
        await onForceAbort();
      } else {
        const result = await window.electronAPI?.externalAgentForceAbortLease?.();
        if (result && !result.ok) {
          showGlobalToast({
            type: 'error',
            content: toAppUserFriendlyError(result.errorMessage, '收回外部协同修改权失败，请稍后重试。'),
          });
        }
      }
    } catch (error) {
      if (!onForceAbort) {
        showGlobalToast({
          type: 'error',
          content: toAppUserFriendlyError(error, '收回外部协同修改权失败，请稍后重试。'),
        });
      }
    } finally {
      busyActionRef.current = null;
      setBusyAction(null);
    }
  };

  const handleApproveDeferred = async (approve: boolean) => {
    if (approving || busyActionRef.current !== null) {
      return;
    }
    const nextAction = approve ? 'approve' : 'defer';
    busyActionRef.current = nextAction;
    setBusyAction(nextAction);
    try {
      if (onApproveDeferred) {
        await onApproveDeferred(approve);
      } else {
        const result = await window.electronAPI?.externalAgentApproveDeferredWrite?.(approve);
        if (result && !result.ok) {
          showGlobalToast({
            type: 'error',
            content: toAppUserFriendlyError(result.errorMessage, '处理外部写入请求失败，请稍后重试。'),
          });
        }
      }
    } catch (error) {
      if (!onApproveDeferred) {
        showGlobalToast({
          type: 'error',
          content: toAppUserFriendlyError(error, '处理外部写入请求失败，请稍后重试。'),
        });
      }
    } finally {
      busyActionRef.current = null;
      setBusyAction(null);
    }
  };

  const summaryText = isDeferredPrompt
    ? `${actionSummary} · 写入期间专注完成将延后保存`
    : actionSummary;

  return (
    <>
      <div className="spectator-mode-banner-anchor">
        <div
          role="status"
          aria-live="polite"
          data-testid="spectator-mode-banner"
          data-lease-mode={activeState.mode}
          className={[
            'spectator-mode-banner',
            `spectator-mode-banner--${activeState.mode}`,
            className,
          ]
            .filter(Boolean)
            .join(' ')}
        >
          <div className="spectator-mode-banner__main">
            {isDeferredPrompt ? (
              <DSTag color="yellow" size="md" icon="clock-circle">
                专注进行中
              </DSTag>
            ) : isRollingBack ? (
              <DSTag color="yellow" size="md" icon="warning">
                正在回退还原
              </DSTag>
            ) : (
              <DSTag color="blue" size="md" icon="eye">
                只读观战
              </DSTag>
            )}

            {!isDeferredPrompt ? (
              <span className="spectator-mode-banner__lock-badge" aria-label="已锁定本地写入">
                <FigmaIcon name="lock" size={13} />
                <span>锁定编辑</span>
              </span>
            ) : null}

            <span className="spectator-mode-banner__client" data-testid="spectator-banner-client">
              {clientLabel}
            </span>

            <span
              className="spectator-mode-banner__summary"
              data-testid="spectator-banner-summary"
              title={summaryText}
            >
              {summaryText}
            </span>
          </div>

          {!isDeferredPrompt ? (
            <div className="spectator-mode-banner__meta">
              <DSTag color="grey" size="md" data-testid="spectator-banner-mutated-count">
                已改 {normalizedMutatedCount} 条
              </DSTag>
              <DSTag
                color={deferredFocusCount > 0 ? 'yellow' : 'grey'}
                size="md"
                icon="clock-circle"
                data-testid="spectator-banner-deferred-focus"
              >
                专注暂存 {deferredFocusCount} 条
              </DSTag>
            </div>
          ) : null}

          <div className="spectator-mode-banner__actions">
            {isDeferredPrompt ? (
              <>
                <DSButton
                  size="sm"
                  intent="themed"
                  mode="primary"
                  icon="check-circle"
                  loading={isApproveLoading}
                  disabled={isDeferredActionBusy}
                  onClick={() => void handleApproveDeferred(true)}
                  data-testid="spectator-banner-approve"
                >
                  放行写入
                </DSButton>
                <DSButton
                  size="sm"
                  intent="solid"
                  mode="outlined"
                  icon="close-circle"
                  loading={isDeferLoading}
                  disabled={isDeferredActionBusy}
                  onClick={() => void handleApproveDeferred(false)}
                  data-testid="spectator-banner-defer"
                >
                  暂缓
                </DSButton>
              </>
            ) : (
              <DSButton
                size="sm"
                intent="danger"
                mode="outlined"
                icon="undo"
                loading={isAbortLoading}
                disabled={isAbortDisabled}
                onClick={() => void handleForceAbort()}
                data-testid="spectator-banner-force-abort"
              >
                一键强制收回并还原
              </DSButton>
            )}
          </div>
        </div>
      </div>
      {forceUndoModal}
    </>
  );
};

import React, { useEffect, useRef, useState } from 'react';
import {
  EXTERNAL_CLIENT_META,
  type ExternalAgentLeaseState,
  type ExternalClientId,
  type ExternalWriteReceipt,
} from '../shared/externalAgentTypes';
import {
  getExternalAgentLeaseState,
  subscribeExternalAgentLeaseState,
} from '../services/externalAgentLeaseState';
import { showGlobalToast } from '../services/globalToast';
import { toAppUserFriendlyError } from '../shared/userFacingErrors';
import { DSButton, DSTag, FigmaIcon } from './design-system';
import './SpectatorModeBanner.css';

export interface SpectatorModeBannerProps {
  leaseState?: ExternalAgentLeaseState;
  mutatedCount?: number;
  recentReceipt?: ExternalWriteReceipt | null;
  aborting?: boolean;
  approving?: boolean;
  onForceAbort?: () => void | Promise<void>;
  onApproveDeferred?: (approve: boolean) => void | Promise<void>;
  onUndoRecentReceipt?: (batchId: string) => void | Promise<void>;
  onDismissRecentReceipt?: () => void;
  className?: string;
}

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
  className,
}) => {
  const [mirrorState, setMirrorState] = useState<ExternalAgentLeaseState>(() =>
    getExternalAgentLeaseState(),
  );
  const [busyAction, setBusyAction] = useState<'abort' | 'approve' | 'defer' | 'undo-receipt' | null>(null);
  const busyActionRef = useRef<'abort' | 'approve' | 'defer' | 'undo-receipt' | null>(null);

  useEffect(() => {
    if (controlledLeaseState !== undefined) {
      return undefined;
    }
    setMirrorState(getExternalAgentLeaseState());
    return subscribeExternalAgentLeaseState((next) => {
      setMirrorState(next);
    });
  }, [controlledLeaseState]);

  const activeState = controlledLeaseState ?? mirrorState;
  if (activeState.mode === 'idle') {
    if (!recentReceipt) {
      return null;
    }
    const receiptClientLabel = resolveClientLabelFromIdentity(
      recentReceipt.clientId,
      recentReceipt.clientDisplayName,
    );
    const receiptSummary = recentReceipt.actionSummary?.trim() || '已完成协同写入';
    const receiptCount =
      typeof recentReceipt.mutatedCount === 'number' && Number.isFinite(recentReceipt.mutatedCount)
        ? Math.max(0, Math.floor(recentReceipt.mutatedCount))
        : 0;
    const isUndoingReceipt = busyAction === 'undo-receipt';

    const handleUndoReceipt = async () => {
      if (busyActionRef.current === 'undo-receipt' || !recentReceipt.batchId) {
        return;
      }
      busyActionRef.current = 'undo-receipt';
      setBusyAction('undo-receipt');
      try {
        if (onUndoRecentReceipt) {
          await onUndoRecentReceipt(recentReceipt.batchId);
        } else {
          const result = await window.electronAPI?.externalAgentUndoBatch?.(recentReceipt.batchId);
          if (result && !result.ok) {
            showGlobalToast({
              type: 'error',
              content: toAppUserFriendlyError(result.errorMessage, '整批撤销失败，请稍后重试。'),
            });
          } else if (result?.ok) {
            onDismissRecentReceipt?.();
          }
        }
      } catch (error) {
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

    return (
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
          </div>
          <div className="spectator-mode-banner__actions">
            <DSButton
              size="sm"
              intent="danger"
              mode="outlined"
              icon="undo"
              loading={isUndoingReceipt}
              disabled={isUndoingReceipt}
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
              disabled={isUndoingReceipt}
              onClick={() => onDismissRecentReceipt?.()}
              data-testid="spectator-banner-dismiss-receipt"
            >
              关闭
            </DSButton>
          </div>
        </div>
      </div>
    );
  }

  const clientLabel = resolveClientLabel(activeState);
  const actionSummary = resolveActionSummary(activeState);
  const normalizedMutatedCount =
    typeof mutatedCount === 'number' && Number.isFinite(mutatedCount)
      ? Math.max(0, Math.floor(mutatedCount))
      : 0;
  const deferredFocusCount =
    typeof activeState.deferredFocusCount === 'number' && Number.isFinite(activeState.deferredFocusCount)
      ? Math.max(0, Math.floor(activeState.deferredFocusCount))
      : 0;

  const isRollingBack = activeState.mode === 'rolling_back';
  const isDeferredPrompt = activeState.mode === 'deferred_focus_active';
  const isAbortBusy = aborting || busyAction === 'abort';
  const isApproveLoading = approving || busyAction === 'approve';
  const isDeferLoading = busyAction === 'defer';
  const isDeferredActionBusy = approving || busyAction === 'approve' || busyAction === 'defer';

  const handleForceAbort = async () => {
    if (isRollingBack || aborting || busyActionRef.current === 'abort') {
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
    if (
      approving
      || busyActionRef.current === 'approve'
      || busyActionRef.current === 'defer'
    ) {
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
              loading={isAbortBusy}
              disabled={isRollingBack || isAbortBusy}
              onClick={() => void handleForceAbort()}
              data-testid="spectator-banner-force-abort"
            >
              一键强制收回并还原
            </DSButton>
          )}
        </div>
      </div>
    </div>
  );
};

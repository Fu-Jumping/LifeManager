import React from 'react';
import { DSButton, DSTextarea, FigmaIcon } from '../../components/design-system';
import { PaperModal } from '../../components/paper';
import type {
  FocusLockSnapshot,
  FocusLockUnlockRequest,
  FocusLockUnlockResult,
} from '../../shared/focusLockTypes';
import './FocusLockUnlockModal.css';

export interface FocusLockUnlockModalProps {
  open: boolean;
  lockSnapshot: FocusLockSnapshot;
  onClose: () => void;
  onConfirmUnlock: (request: FocusLockUnlockRequest) => Promise<FocusLockUnlockResult>;
}

const HOLD_TICK_MS = 50;

export const FocusLockUnlockModal: React.FC<FocusLockUnlockModalProps> = ({
  open,
  lockSnapshot,
  onClose,
  onConfirmUnlock,
}) => {
  const isGracePhase = lockSnapshot.phase === 'grace' && lockSnapshot.graceRemainingSeconds > 0;
  const unlockMode = lockSnapshot.emergencyUnlockMode;
  const cooldownSeconds = Math.max(15, lockSnapshot.cooldownSeconds || 60);
  const minReasonLength = Math.max(6, lockSnapshot.minReasonLength || 12);
  const holdSeconds = Math.max(3, lockSnapshot.holdSeconds || 5);
  const holdTargetMs = holdSeconds * 1000;

  const [waitedSeconds, setWaitedSeconds] = React.useState(0);
  const [reason, setReason] = React.useState('');
  const [stopAfterUnlock, setStopAfterUnlock] = React.useState(true);
  const [heldMs, setHeldMs] = React.useState(0);
  const [holding, setHolding] = React.useState(false);
  const [submitting, setSubmitting] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const holdStartRef = React.useRef<number | null>(null);
  const holdTimerRef = React.useRef<number | null>(null);
  const holdTriggeredRef = React.useRef(false);

  const clearHoldTimer = React.useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartRef.current = null;
    setHolding(false);
  }, []);

  React.useEffect(() => {
    if (!open) {
      clearHoldTimer();
      setWaitedSeconds(0);
      setReason('');
      setHeldMs(0);
      setErrorMessage(null);
      setSubmitting(false);
      holdTriggeredRef.current = false;
      return;
    }
    setWaitedSeconds(0);
    setHeldMs(0);
    setErrorMessage(null);
    holdTriggeredRef.current = false;
  }, [clearHoldTimer, open]);

  React.useEffect(() => {
    if (!open || isGracePhase || unlockMode !== 'cooldown_reason') {
      return undefined;
    }
    const timer = window.setInterval(() => {
      setWaitedSeconds((prev) => (prev < cooldownSeconds ? prev + 1 : prev));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownSeconds, isGracePhase, open, unlockMode]);

  React.useEffect(() => () => {
    clearHoldTimer();
  }, [clearHoldTimer]);

  const executeUnlock = React.useCallback(async (request: FocusLockUnlockRequest) => {
    if (submitting) return;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await onConfirmUnlock(request);
      if (result.ok) {
        onClose();
      } else {
        setErrorMessage(result.error ?? '解锁失败，请重试');
        holdTriggeredRef.current = false;
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '解锁失败，请重试');
      holdTriggeredRef.current = false;
    } finally {
      setSubmitting(false);
    }
  }, [onClose, onConfirmUnlock, submitting]);

  const handleGraceUnlock = (stopFocus: boolean) => {
    void executeUnlock({
      method: 'grace',
      reason: '首分钟无责取消',
      stopFocusAfterUnlock: stopFocus,
      saveFocus: false,
    });
  };

  const trimmedReason = reason.trim();
  const remainingCooldown = Math.max(0, cooldownSeconds - waitedSeconds);
  const canSubmitCooldown = remainingCooldown === 0 && trimmedReason.length >= minReasonLength && !submitting;

  const handleCooldownUnlock = (stopFocus: boolean) => {
    if (!canSubmitCooldown) return;
    void executeUnlock({
      method: 'cooldown_reason',
      reason: trimmedReason,
      waitedMs: waitedSeconds * 1000,
      stopFocusAfterUnlock: stopFocus,
      saveFocus: true,
    });
  };

  const startHold = () => {
    if (submitting || holdTriggeredRef.current) return;
    clearHoldTimer();
    holdStartRef.current = Date.now();
    setHolding(true);
    setErrorMessage(null);
    holdTimerRef.current = window.setInterval(() => {
      if (holdStartRef.current === null) return;
      const elapsed = Date.now() - holdStartRef.current;
      const clamped = Math.min(holdTargetMs, elapsed);
      setHeldMs(clamped);
      if (elapsed >= holdTargetMs && !holdTriggeredRef.current) {
        holdTriggeredRef.current = true;
        clearHoldTimer();
        void executeUnlock({
          method: 'hold_5s',
          heldMs: elapsed,
          stopFocusAfterUnlock: stopAfterUnlock,
          saveFocus: true,
        });
      }
    }, HOLD_TICK_MS);
  };

  const cancelHold = () => {
    if (holdTriggeredRef.current) return;
    clearHoldTimer();
    setHeldMs(0);
  };

  const holdProgressPercent = Math.min(100, Math.round((heldMs / holdTargetMs) * 100));
  const cooldownProgressPercent = Math.min(100, Math.round((waitedSeconds / cooldownSeconds) * 100));

  return (
    <PaperModal
      open={open}
      onClose={onClose}
      title={isGracePhase ? '取消专注锁定' : '紧急解锁'}
      size="compact"
      width={460}
      bodyClassName="focus-unlock-modal"
      dataTestId="focus-lock-unlock-modal"
    >
      <div className="focus-unlock-modal__content">
        {isGracePhase ? (
          <>
            <div className="focus-unlock-modal__banner focus-unlock-modal__banner--grace">
              <FigmaIcon name="timer" size={16} aria-hidden={true} />
              <span>首分钟无责反悔期（剩余 {lockSnapshot.graceRemainingSeconds} 秒），可直接取消锁定。</span>
            </div>
            <div className="focus-unlock-modal__actions">
              <DSButton
                intent="solid"
                mode="outlined"
                icon="unlock"
                disabled={submitting}
                data-testid="focus-unlock-grace-only"
                onClick={() => handleGraceUnlock(false)}
              >
                仅解除锁定，继续计时
              </DSButton>
              <DSButton
                intent="themed"
                mode="primary"
                icon="stop"
                loading={submitting}
                data-testid="focus-unlock-grace-stop"
                onClick={() => handleGraceUnlock(true)}
              >
                取消锁定并结束专注
              </DSButton>
            </div>
          </>
        ) : unlockMode === 'cooldown_reason' ? (
          <>
            <div className="focus-unlock-modal__banner">
              <FigmaIcon name="warning" size={16} aria-hidden={true} />
              <span>
                {remainingCooldown > 0
                  ? `冷静倒计时进行中，还需等待 ${remainingCooldown} 秒（关闭弹窗会重新计时）`
                  : '冷静等待已完成，填写放弃原因后即可解锁。'}
              </span>
            </div>

            <div className="focus-unlock-modal__progress" aria-label="冷静倒计时进度">
              <div
                className="focus-unlock-modal__progress-fill"
                style={{ width: `${cooldownProgressPercent}%` }}
              />
            </div>

            <div className="focus-unlock-modal__field">
              <label htmlFor="focus-unlock-reason-input" className="focus-unlock-modal__label">
                <span>本次提前解锁的原因</span>
                <span className="focus-unlock-modal__counter" data-testid="focus-unlock-reason-count">
                  {trimmedReason.length} / {minReasonLength} 字
                </span>
              </label>
              <DSTextarea
                id="focus-unlock-reason-input"
                data-testid="focus-unlock-reason-input"
                rows={3}
                maxLength={300}
                placeholder={`请至少写满 ${minReasonLength} 个字（例如：临时接到重要电话需要切换查看资料），该记录会保留在本地便于回顾。`}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>

            <div className="focus-unlock-modal__actions">
              <DSButton
                intent="solid"
                mode="outlined"
                icon="unlock"
                disabled={!canSubmitCooldown}
                data-testid="focus-unlock-cooldown-only"
                onClick={() => handleCooldownUnlock(false)}
              >
                仅解除锁定
              </DSButton>
              <DSButton
                intent="danger"
                mode="primary"
                icon="unlock"
                loading={submitting}
                disabled={!canSubmitCooldown}
                data-testid="focus-unlock-cooldown-stop"
                onClick={() => handleCooldownUnlock(true)}
              >
                {remainingCooldown > 0 ? `等待 ${remainingCooldown}s 后解锁` : '确认解锁并结束专注'}
              </DSButton>
            </div>
          </>
        ) : (
          <>
            <div className="focus-unlock-modal__banner">
              <FigmaIcon name="lock" size={16} aria-hidden={true} />
              <span>请持续按住下方按钮满 {holdSeconds} 秒完成紧急解锁，中途松手将清零。</span>
            </div>

            <label className="focus-unlock-modal__checkbox">
              <input
                type="checkbox"
                checked={stopAfterUnlock}
                onChange={(event) => setStopAfterUnlock(event.target.checked)}
              />
              <span>解锁同时结束并保存当前专注计时</span>
            </label>

            <button
              type="button"
              className={`focus-unlock-hold-btn${holding ? ' is-holding' : ''}`}
              data-testid="focus-unlock-hold-btn"
              disabled={submitting}
              onPointerDown={startHold}
              onPointerUp={cancelHold}
              onPointerLeave={cancelHold}
              onPointerCancel={cancelHold}
              onKeyDown={(event) => {
                if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
                  event.preventDefault();
                  startHold();
                }
              }}
              onKeyUp={(event) => {
                if (event.key === ' ' || event.key === 'Enter') {
                  event.preventDefault();
                  cancelHold();
                }
              }}
            >
              <span
                className="focus-unlock-hold-btn__fill"
                style={{ width: `${holdProgressPercent}%` }}
                aria-hidden="true"
              />
              <span className="focus-unlock-hold-btn__text">
                <FigmaIcon name="unlock" size={15} aria-hidden={true} />
                <span>
                  {holding
                    ? `持续按住中… ${Math.max(0, ((holdTargetMs - heldMs) / 1000)).toFixed(1)}s`
                    : `长按 ${holdSeconds} 秒紧急解锁`}
                </span>
              </span>
            </button>
          </>
        )}

        {errorMessage ? (
          <div className="focus-unlock-modal__error" role="alert" data-testid="focus-unlock-error">
            {errorMessage}
          </div>
        ) : null}

        <div className="focus-unlock-modal__footer">
          <DSButton intent="solid" mode="outlined" size="sm" onClick={onClose}>
            继续保持专注
          </DSButton>
        </div>
      </div>
    </PaperModal>
  );
};

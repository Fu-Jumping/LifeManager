import React from 'react';
import { DSButton, DSCheckbox, DSTextarea, FigmaIcon } from '../../components/design-system';
import { PaperModal } from '../../components/paper';
import type {
  FocusLockEmergencyUnlockMode,
  FocusLockSnapshot,
  FocusLockUnlockChallenge,
  FocusLockUnlockRequest,
  FocusLockUnlockResult,
} from '../../shared/focusLockTypes';
import './FocusLockUnlockModal.css';

export interface FocusLockUnlockModalProps {
  open: boolean;
  lockSnapshot: FocusLockSnapshot;
  onClose: () => void;
  onConfirmUnlock: (request: FocusLockUnlockRequest) => Promise<FocusLockUnlockResult>;
  onBeginUnlockChallenge?: (
    method: 'grace' | FocusLockEmergencyUnlockMode,
  ) => Promise<FocusLockUnlockChallenge | null>;
  onCancelUnlockChallenge?: (challengeId?: string) => Promise<boolean>;
  zIndex?: number;
}

const HOLD_TICK_MS = 50;
const COOLDOWN_TICK_MS = 100;

const getMonotonicMs = () => (
  typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now()
);

export const FocusLockUnlockModal: React.FC<FocusLockUnlockModalProps> = ({
  open,
  lockSnapshot,
  onClose,
  onConfirmUnlock,
  onBeginUnlockChallenge,
  onCancelUnlockChallenge,
  zIndex,
}) => {
  const isGracePhase =
    (lockSnapshot.phase === 'grace' || lockSnapshot.phase === 'break-paused')
    && lockSnapshot.graceRemainingSeconds > 0;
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
  const [noticeMessage, setNoticeMessage] = React.useState<string | null>(null);
  const [cooldownChallengeFailed, setCooldownChallengeFailed] = React.useState(false);

  const prevOpenRef = React.useRef(false);
  const cooldownChallengeFailedRef = React.useRef(false);
  cooldownChallengeFailedRef.current = cooldownChallengeFailed;
  const retryCooldownRef = React.useRef<(() => void) | null>(null);
  const submittingRef = React.useRef(false);
  submittingRef.current = submitting;
  const holdStartRef = React.useRef<number | null>(null);
  const holdTimerRef = React.useRef<number | null>(null);
  const holdTriggeredRef = React.useRef(false);
  const holdAttemptSeqRef = React.useRef(0);
  const holdButtonRef = React.useRef<HTMLButtonElement | null>(null);
  const activePointerIdRef = React.useRef<number | null>(null);
  const holdTriggerSourceRef = React.useRef<'pointer' | 'keyboard' | null>(null);
  const holdTriggerKeyRef = React.useRef<string | null>(null);

  const cooldownStartMonoRef = React.useRef<number | null>(null);
  const cooldownTimerRef = React.useRef<number | null>(null);
  const cooldownCycleSeqRef = React.useRef(0);

  const challengeSeqRef = React.useRef(0);
  const activeChallengeIdRef = React.useRef<string | null>(null);
  const pendingChallengePromiseRef = React.useRef<Promise<FocusLockUnlockChallenge | null> | null>(null);

  const resolveBeginChallenge = React.useCallback(() => (
    onBeginUnlockChallenge
    ?? (typeof window !== 'undefined' ? window.electronAPI?.focusLockBeginUnlockChallenge : undefined)
  ), [onBeginUnlockChallenge]);

  const resolveCancelChallenge = React.useCallback(() => (
    onCancelUnlockChallenge
    ?? (typeof window !== 'undefined' ? window.electronAPI?.focusLockCancelUnlockChallenge : undefined)
  ), [onCancelUnlockChallenge]);

  const cancelActiveChallenge = React.useCallback(() => {
    challengeSeqRef.current += 1;
    const challengeId = activeChallengeIdRef.current;
    activeChallengeIdRef.current = null;
    pendingChallengePromiseRef.current = null;
    const cancelFn = resolveCancelChallenge();
    if (challengeId && cancelFn) {
      void Promise.resolve(cancelFn(challengeId)).catch(() => undefined);
    }
  }, [resolveCancelChallenge]);

  const startChallenge = React.useCallback((
    method: 'grace' | FocusLockEmergencyUnlockMode,
    onSettled?: (challenge: FocusLockUnlockChallenge | null) => void,
  ) => {
    cancelActiveChallenge();
    const beginFn = resolveBeginChallenge();
    if (!beginFn) {
      return null;
    }
    const seq = ++challengeSeqRef.current;
    const promise = Promise.resolve(beginFn(method))
      .then((challenge) => {
        if (seq !== challengeSeqRef.current) {
          if (challenge?.challengeId) {
            const cancelFn = resolveCancelChallenge();
            if (cancelFn) {
              void Promise.resolve(cancelFn(challenge.challengeId)).catch(() => undefined);
            }
          }
          return null;
        }
        const resolved = challenge ?? null;
        activeChallengeIdRef.current = resolved?.challengeId ?? null;
        onSettled?.(resolved);
        return resolved;
      })
      .catch(() => {
        if (seq === challengeSeqRef.current) {
          onSettled?.(null);
        }
        return null;
      });
    pendingChallengePromiseRef.current = promise;
    return promise;
  }, [cancelActiveChallenge, resolveBeginChallenge, resolveCancelChallenge]);

  const releaseHoldPointerCapture = React.useCallback(() => {
    const pointerId = activePointerIdRef.current;
    const btn = holdButtonRef.current;
    activePointerIdRef.current = null;
    if (pointerId !== null && btn) {
      try {
        if (btn.hasPointerCapture?.(pointerId)) {
          btn.releasePointerCapture(pointerId);
        }
      } catch {
        // jsdom 或指针已释放时忽略
      }
    }
  }, []);

  const clearHoldTimer = React.useCallback(() => {
    holdAttemptSeqRef.current += 1;
    if (holdTimerRef.current !== null) {
      window.clearInterval(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdStartRef.current = null;
    holdTriggerSourceRef.current = null;
    holdTriggerKeyRef.current = null;
    releaseHoldPointerCapture();
    setHolding(false);
  }, [releaseHoldPointerCapture]);

  const clearCooldownTimer = React.useCallback(() => {
    cooldownCycleSeqRef.current += 1;
    if (cooldownTimerRef.current !== null) {
      window.clearInterval(cooldownTimerRef.current);
      cooldownTimerRef.current = null;
    }
    cooldownStartMonoRef.current = null;
  }, []);

  // 仅在弹窗打开（false -> true）时重置全部表单状态，避免关闭淡出动画期间内容闪跳（P2-4）
  React.useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (open && !wasOpen) {
      clearHoldTimer();
      setWaitedSeconds(0);
      setReason('');
      setStopAfterUnlock(true);
      setHeldMs(0);
      setErrorMessage(null);
      setNoticeMessage(null);
      setCooldownChallengeFailed(false);
      setSubmitting(false);
      holdTriggeredRef.current = false;
      return;
    }
    if (!open && wasOpen) {
      clearHoldTimer();
      clearCooldownTimer();
      cancelActiveChallenge();
      holdTriggeredRef.current = false;
    }
  }, [cancelActiveChallenge, clearCooldownTimer, clearHoldTimer, open]);

  // TM-08: 严格冷静模式以 beginUnlockChallenge IPC 返回时刻作为本地单调时钟基准，失焦重置时彻底销毁旧定时并刷新基准
  React.useEffect(() => {
    if (!open || isGracePhase || unlockMode !== 'cooldown_reason') {
      return undefined;
    }

    const launchCooldownCycle = () => {
      clearCooldownTimer();
      const cycleSeq = cooldownCycleSeqRef.current;
      setWaitedSeconds(0);
      setCooldownChallengeFailed(false);
      setErrorMessage(null);

      const startTickingFromAnchor = () => {
        if (cycleSeq !== cooldownCycleSeqRef.current) return;
        cooldownStartMonoRef.current = getMonotonicMs();
        if (cooldownTimerRef.current !== null) {
          window.clearInterval(cooldownTimerRef.current);
        }
        cooldownTimerRef.current = window.setInterval(() => {
          if (cooldownStartMonoRef.current === null) return;
          const elapsedSec = Math.floor((getMonotonicMs() - cooldownStartMonoRef.current) / 1000);
          const next = Math.max(0, Math.min(cooldownSeconds, elapsedSec));
          setWaitedSeconds((prev) => (prev === next ? prev : next));
          if (next >= cooldownSeconds && cooldownTimerRef.current !== null) {
            window.clearInterval(cooldownTimerRef.current);
            cooldownTimerRef.current = null;
          }
        }, COOLDOWN_TICK_MS);
      };

      const challengePromise = startChallenge('cooldown_reason', (challenge) => {
        if (cycleSeq !== cooldownCycleSeqRef.current) return;
        if (!challenge) {
          setCooldownChallengeFailed(true);
          setErrorMessage('未能发起解锁校验，请重试');
          return;
        }
        setCooldownChallengeFailed(false);
        startTickingFromAnchor();
      });
      if (!challengePromise) {
        startTickingFromAnchor();
      }
    };

    retryCooldownRef.current = launchCooldownCycle;
    launchCooldownCycle();

    const resetCooldownOnFocusLoss = () => {
      if (submittingRef.current || cooldownChallengeFailedRef.current) return;
      setNoticeMessage('检测到切换窗口，冷静倒计时已重置');
      launchCooldownCycle();
    };

    const handleWindowBlur = () => {
      resetCooldownOnFocusLoss();
    };

    const handleVisibilityChange = () => {
      if (document.hidden || document.visibilityState !== 'visible') {
        resetCooldownOnFocusLoss();
      }
    };

    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      retryCooldownRef.current = null;
      clearCooldownTimer();
      window.removeEventListener('blur', handleWindowBlur);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      cancelActiveChallenge();
    };
  }, [cancelActiveChallenge, clearCooldownTimer, cooldownSeconds, isGracePhase, open, startChallenge, unlockMode]);

  React.useEffect(() => () => {
    clearHoldTimer();
    clearCooldownTimer();
    cancelActiveChallenge();
  }, [cancelActiveChallenge, clearCooldownTimer, clearHoldTimer]);

  const executeUnlock = React.useCallback(async (request: FocusLockUnlockRequest) => {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await onConfirmUnlock(request);
      if (result.ok) {
        activeChallengeIdRef.current = null;
        pendingChallengePromiseRef.current = null;
        onClose();
      } else {
        setErrorMessage(result.error ?? '解锁失败，请重试');
        if (request.method === 'hold_5s') {
          setHeldMs(0);
        }
        holdTriggeredRef.current = false;
      }
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : '解锁失败，请重试');
      if (request.method === 'hold_5s') {
        setHeldMs(0);
      }
      holdTriggeredRef.current = false;
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }, [onClose, onConfirmUnlock]);

  const handleGraceUnlock = (stopFocus: boolean) => {
    void executeUnlock({
      method: 'grace',
      reason: '首分钟无责取消',
      stopFocusAfterUnlock: stopFocus,
      saveFocus: false,
    });
  };

  const trimmedReason = reason.trim();
  const reasonCodePointLength = Array.from(trimmedReason).length;
  const remainingCooldown = Math.max(0, cooldownSeconds - waitedSeconds);
  const canSubmitCooldown = remainingCooldown === 0 && reasonCodePointLength >= minReasonLength && !submitting;

  const handleCooldownUnlock = async (stopFocus: boolean) => {
    if (!canSubmitCooldown) return;
    let challengeId = activeChallengeIdRef.current;
    if (!challengeId && pendingChallengePromiseRef.current) {
      const resolved = await pendingChallengePromiseRef.current;
      challengeId = resolved?.challengeId ?? activeChallengeIdRef.current;
    }
    await executeUnlock({
      method: 'cooldown_reason',
      ...(challengeId ? { challengeId } : {}),
      reason: trimmedReason,
      stopFocusAfterUnlock: stopFocus,
      saveFocus: true,
    });
  };

  const cancelHold = React.useCallback(() => {
    if (holdTriggeredRef.current) return;
    clearHoldTimer();
    setHeldMs(0);
    cancelActiveChallenge();
  }, [cancelActiveChallenge, clearHoldTimer]);

  const handleHoldPointerEventCancel = React.useCallback((event?: { pointerId?: number }) => {
    if (holdTriggerSourceRef.current === 'keyboard') return;
    const capturedId = activePointerIdRef.current;
    if (
      capturedId !== null
      && typeof event?.pointerId === 'number'
      && event.pointerId !== capturedId
    ) {
      return;
    }
    cancelHold();
  }, [cancelHold]);

  // 长按期间挂载 window 级 blur/pointerup/pointercancel 与 visibilitychange 兜底，彻底杜绝失焦自动解锁
  React.useEffect(() => {
    if (!holding) return undefined;
    const handleGlobalBlur = () => {
      cancelHold();
    };
    const handleGlobalPointerCancel = (event: PointerEvent) => {
      handleHoldPointerEventCancel(event);
    };
    const handleVisibilityChange = () => {
      if (document.hidden || document.visibilityState !== 'visible') {
        cancelHold();
      }
    };
    window.addEventListener('blur', handleGlobalBlur);
    window.addEventListener('pointerup', handleGlobalPointerCancel);
    window.addEventListener('pointercancel', handleGlobalPointerCancel);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('blur', handleGlobalBlur);
      window.removeEventListener('pointerup', handleGlobalPointerCancel);
      window.removeEventListener('pointercancel', handleGlobalPointerCancel);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [cancelHold, handleHoldPointerEventCancel, holding]);

  const beginHoldSequence = React.useCallback((
    pointerCapture?: { target: HTMLButtonElement; pointerId: number },
    keyboardKey?: string,
  ) => {
    if (submittingRef.current || holdTriggeredRef.current || holdTriggerSourceRef.current !== null) return;
    clearHoldTimer();
    holdTriggerSourceRef.current = pointerCapture ? 'pointer' : 'keyboard';
    holdTriggerKeyRef.current = pointerCapture ? null : (keyboardKey ?? null);
    if (pointerCapture && typeof pointerCapture.pointerId === 'number') {
      try {
        pointerCapture.target.setPointerCapture?.(pointerCapture.pointerId);
        activePointerIdRef.current = pointerCapture.pointerId;
      } catch {
        activePointerIdRef.current = null;
      }
    }
    const attemptSeq = holdAttemptSeqRef.current;
    holdStartRef.current = null;
    setHeldMs(0);
    setHolding(true);
    setErrorMessage(null);
    setNoticeMessage(null);

    // TM-08: 长按模式以 beginUnlockChallenge IPC 返回时刻作为单调时钟基准，避免异步延迟引发提前提交被拒
    const challengePromise = startChallenge('hold_5s', (challenge) => {
      if (attemptSeq !== holdAttemptSeqRef.current || holdTriggeredRef.current) return;
      if (!challenge) {
        clearHoldTimer();
        setHeldMs(0);
        setErrorMessage('未能发起长按解锁校验，请重试');
        return;
      }
      holdStartRef.current = getMonotonicMs();
    });
    if (!challengePromise) {
      holdStartRef.current = getMonotonicMs();
    }

    holdTimerRef.current = window.setInterval(() => {
      if (holdStartRef.current === null) return;
      const elapsed = getMonotonicMs() - holdStartRef.current;
      const clamped = Math.max(0, Math.min(holdTargetMs, elapsed));
      setHeldMs(clamped);
      if (elapsed >= holdTargetMs && !holdTriggeredRef.current) {
        holdTriggeredRef.current = true;
        clearHoldTimer();
        void (async () => {
          let challengeId = activeChallengeIdRef.current;
          if (!challengeId && challengePromise) {
            const resolved = await challengePromise;
            challengeId = resolved?.challengeId ?? activeChallengeIdRef.current;
          }
          await executeUnlock({
            method: 'hold_5s',
            ...(challengeId ? { challengeId } : {}),
            stopFocusAfterUnlock: stopAfterUnlock,
            saveFocus: true,
          });
        })();
      }
    }, HOLD_TICK_MS);
  }, [clearHoldTimer, executeUnlock, holdTargetMs, startChallenge, stopAfterUnlock]);

  const handleHoldPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (typeof event.button === 'number' && event.button !== 0) {
      return;
    }
    if (holdTriggerSourceRef.current !== null) {
      return;
    }
    beginHoldSequence({
      target: event.currentTarget,
      pointerId: event.pointerId,
    });
  };

  const holdProgressPercent = Math.min(100, Math.round((heldMs / holdTargetMs) * 100));
  const cooldownProgressPercent = Math.min(100, Math.round((waitedSeconds / cooldownSeconds) * 100));

  return (
    <PaperModal
      open={open}
      onClose={onClose}
      closeDisabled={submitting}
      title={isGracePhase ? '取消专注锁定' : '紧急解锁'}
      size="compact"
      width={460}
      zIndex={zIndex}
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
                  ? `冷静倒计时进行中，还需等待 ${remainingCooldown} 秒（关闭弹窗或切换窗口会重新计时）`
                  : '冷静等待已完成，填写放弃原因后即可解锁。'}
              </span>
            </div>

            {noticeMessage ? (
              <div className="focus-unlock-modal__notice" role="status" data-testid="focus-unlock-notice">
                <FigmaIcon name="info" size={14} aria-hidden={true} />
                <span>{noticeMessage}</span>
              </div>
            ) : null}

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
                  {reasonCodePointLength} / {minReasonLength} 字
                </span>
              </label>
              <DSTextarea
                id="focus-unlock-reason-input"
                data-testid="focus-unlock-reason-input"
                rows={3}
                maxLength={300}
                disabled={submitting}
                placeholder={`请至少写满 ${minReasonLength} 个字（例如：临时接到重要电话需要切换查看资料），该记录会保留在本地便于回顾。`}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>

            {cooldownChallengeFailed ? (
              <div className="focus-unlock-modal__actions">
                <DSButton
                  intent="themed"
                  mode="outlined"
                  size="sm"
                  icon="refresh"
                  data-testid="focus-unlock-cooldown-retry"
                  onClick={() => retryCooldownRef.current?.()}
                >
                  重试发起校验
                </DSButton>
              </div>
            ) : null}

            <div className="focus-unlock-modal__actions">
              <DSButton
                intent="solid"
                mode="outlined"
                icon="unlock"
                disabled={!canSubmitCooldown}
                data-testid="focus-unlock-cooldown-only"
                onClick={() => void handleCooldownUnlock(false)}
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
                onClick={() => void handleCooldownUnlock(true)}
              >
                {remainingCooldown > 0 ? `等待 ${remainingCooldown}s 后解锁` : '确认解锁并结束专注'}
              </DSButton>
            </div>
          </>
        ) : (
          <>
            <div className="focus-unlock-modal__banner">
              <FigmaIcon name="lock" size={16} aria-hidden={true} />
              <span>请持续按住下方按钮满 {holdSeconds} 秒完成紧急解锁，中途松手或切窗将清零。</span>
            </div>

            <DSCheckbox
              className="focus-unlock-modal__checkbox"
              data-testid="focus-unlock-stop-checkbox"
              checked={stopAfterUnlock}
              disabled={submitting}
              onChange={(checked) => setStopAfterUnlock(checked)}
            >
              解锁同时结束并保存当前专注计时
            </DSCheckbox>

            <button
              ref={holdButtonRef}
              type="button"
              className={`focus-unlock-hold-btn${holding ? ' is-holding' : ''}`}
              data-testid="focus-unlock-hold-btn"
              disabled={submitting}
              onPointerDown={handleHoldPointerDown}
              onPointerUp={handleHoldPointerEventCancel}
              onPointerLeave={handleHoldPointerEventCancel}
              onPointerCancel={handleHoldPointerEventCancel}
              onBlur={cancelHold}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if ((event.key === ' ' || event.key === 'Enter') && !event.repeat) {
                  event.preventDefault();
                  beginHoldSequence(undefined, event.key);
                }
              }}
              onKeyUp={(event) => {
                if (event.key === ' ' || event.key === 'Enter') {
                  if (holdTriggerSourceRef.current !== 'keyboard') return;
                  if (holdTriggerKeyRef.current !== null && event.key !== holdTriggerKeyRef.current) return;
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
          <DSButton intent="solid" mode="outlined" size="sm" disabled={submitting} onClick={onClose}>
            继续保持专注
          </DSButton>
        </div>
      </div>
    </PaperModal>
  );
};

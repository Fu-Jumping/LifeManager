import React from 'react';
import { DSButton, FigmaIcon } from '../components/design-system';
import type { FocusLockSnapshot } from '../shared/focusLockTypes';
import type { FocusSessionSnapshot } from '../shared/focusSessionTypes';
import type { FocusLockOverlayElectronAPI } from '../types/electronApi';
import './FocusLockOverlayApp.css';

const getOverlayKind = (): 'secondary' | 'nudge' => {
  if (typeof window === 'undefined') return 'secondary';
  const kind = new URLSearchParams(window.location.search).get('overlayKind');
  return kind === 'nudge' ? 'nudge' : 'secondary';
};

const FocusLockOverlayApp: React.FC = () => {
  const overlayKind = React.useMemo(() => getOverlayKind(), []);
  const [focusSnap, setFocusSnap] = React.useState<FocusSessionSnapshot | null>(null);
  const [lockSnap, setLockSnap] = React.useState<FocusLockSnapshot | null>(null);

  React.useEffect(() => {
    const api = window.electronAPI as unknown as Partial<FocusLockOverlayElectronAPI> | undefined;
    let cancelled = false;
    let receivedLiveFocus = false;
    let receivedLiveLock = false;
    let lastFocusSeq = -1;
    let lastLockSeq = -1;

    const applyThemeSnapshot = (theme: {
      colorMode?: 'light' | 'dark';
      colorScheme?: 'light' | 'dark';
      theme?: string;
    } | null | undefined) => {
      const resolvedColorMode = theme?.colorMode ?? theme?.colorScheme;
      if (resolvedColorMode) {
        document.documentElement.setAttribute('data-color-mode', resolvedColorMode);
        document.documentElement.style.colorScheme = resolvedColorMode;
        if (document.body) {
          document.body.setAttribute('data-color-mode', resolvedColorMode);
          document.body.style.colorScheme = resolvedColorMode;
        }
      }
      if (theme?.theme) {
        document.documentElement.setAttribute('data-theme', theme.theme);
        if (document.body) {
          document.body.setAttribute('data-theme', theme.theme);
        }
      }
    };

    try {
      applyThemeSnapshot(api?.getStartupThemeSnapshot?.());
    } catch {
      // 启动主题快照不可用时沿用默认深色遮罩样式
    }

    const unsubTheme = api?.subscribeStartupThemeSnapshot?.((next) => {
      if (!cancelled) {
        applyThemeSnapshot(next);
      }
    });

    const commitFocus = (next: FocusSessionSnapshot | null | undefined) => {
      if (cancelled || !next) return;
      if (typeof next.seq === 'number') {
        if (next.seq < lastFocusSeq) return;
        lastFocusSeq = next.seq;
      }
      setFocusSnap(next);
    };

    const commitLock = (next: FocusLockSnapshot | null | undefined) => {
      if (cancelled || !next) return;
      if (typeof next.seq === 'number') {
        if (next.seq < lastLockSeq) return;
        lastLockSeq = next.seq;
      }
      setLockSnap(next);
    };

    const unsubFocus = api?.focusSessionSubscribe?.((next) => {
      receivedLiveFocus = true;
      commitFocus(next);
    });
    const unsubLock = api?.focusLockSubscribe?.((next) => {
      receivedLiveLock = true;
      commitLock(next);
    });

    if (api?.focusSessionGetSnapshot) {
      void Promise.resolve(api.focusSessionGetSnapshot())
        .then((next) => {
          if (!cancelled && !receivedLiveFocus) {
            commitFocus(next);
          }
        })
        .catch(() => undefined);
    }

    if (api?.focusLockGetSnapshot) {
      void Promise.resolve(api.focusLockGetSnapshot())
        .then((next) => {
          if (!cancelled && !receivedLiveLock) {
            commitLock(next);
          }
        })
        .catch(() => undefined);
    }

    return () => {
      cancelled = true;
      unsubTheme?.();
      unsubFocus?.();
      unsubLock?.();
    };
  }, []);

  const blockedEvent = lockSnap?.blockedAppPrompt ?? null;
  const isNudge = overlayKind === 'nudge' || Boolean(blockedEvent);
  const focusLabel = focusSnap?.selection?.label?.trim() || '当前专注进行中';
  const displayTime = focusSnap?.displayTime || '00:00';

  const handleReturnToFocus = () => {
    void Promise.resolve(window.electronAPI?.focusLockDismissBlockedPrompt?.()).catch(() => undefined);
  };

  const handleRevealMainForUnlock = async () => {
    try {
      await window.electronAPI?.focusLockRevealMain?.({ openUnlockModal: true });
    } catch {
      // 忽略主窗唤起异常，继续关闭遮罩
    }
    try {
      await window.electronAPI?.focusLockDismissBlockedPrompt?.();
    } catch {
      // 忽略遮罩关闭异常
    }
  };

  return (
    <div className="focus-lock-overlay" data-testid="focus-lock-overlay-root" data-kind={isNudge ? 'nudge' : 'secondary'}>
      <div className="focus-lock-overlay__card">
        <div className="focus-lock-overlay__icon">
          <FigmaIcon name="lock" size={28} aria-hidden={true} />
        </div>

        <div className="focus-lock-overlay__time" data-testid="focus-lock-overlay-time">
          {displayTime}
        </div>

        <div className="focus-lock-overlay__target">{focusLabel}</div>

        {isNudge ? (
          <>
            <p className="focus-lock-overlay__desc">
              {blockedEvent
                ? `已为你暂时挡住受限软件「${blockedEvent.appName || blockedEvent.processName}」${blockedEvent.minimized ? '，并已最小化退回任务栏' : ''}。`
                : '当前处于工作防分心锁定中，该软件已在受限名单内。'}
            </p>
            <div className="focus-lock-overlay__actions">
              <DSButton
                intent="themed"
                mode="primary"
                icon="play"
                data-testid="focus-lock-overlay-return"
                onClick={handleReturnToFocus}
              >
                回到专注
              </DSButton>
              <DSButton
                intent="solid"
                mode="outlined"
                icon="unlock"
                data-testid="focus-lock-overlay-unlock"
                onClick={() => void handleRevealMainForUnlock()}
              >
                前往主界面紧急解锁
              </DSButton>
            </div>
          </>
        ) : (
          <p className="focus-lock-overlay__desc">
            离屏锁屏专注进行中，请在主屏幕查看或操作。
          </p>
        )}
      </div>
    </div>
  );
};

export default FocusLockOverlayApp;

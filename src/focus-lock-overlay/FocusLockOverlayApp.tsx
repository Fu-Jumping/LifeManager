import React from 'react';
import { DSButton, FigmaIcon } from '../components/design-system';
import type { FocusLockSnapshot } from '../shared/focusLockTypes';
import type { FocusSessionSnapshot } from '../shared/focusSessionTypes';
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
    const api = window.electronAPI;
    const theme = api?.getStartupThemeSnapshot?.();
    if (theme?.colorMode) {
      document.documentElement.setAttribute('data-color-mode', theme.colorMode);
    }

    const unsubFocus = api?.focusSessionSubscribe?.((next) => setFocusSnap(next));
    const unsubLock = api?.focusLockSubscribe?.((next) => setLockSnap(next));
    void api?.focusSessionGetSnapshot?.().then((next) => {
      if (next) setFocusSnap(next);
    });
    void api?.focusLockGetSnapshot?.().then((next) => {
      if (next) setLockSnap(next);
    });

    return () => {
      unsubFocus?.();
      unsubLock?.();
    };
  }, []);

  const blockedEvent = lockSnap?.blockedAppPrompt ?? null;
  const isNudge = overlayKind === 'nudge' || Boolean(blockedEvent);
  const focusLabel = focusSnap?.selection?.label?.trim() || '当前专注进行中';
  const displayTime = focusSnap?.displayTime || '00:00';

  const handleReturnToFocus = () => {
    void window.electronAPI?.focusLockDismissBlockedPrompt?.();
  };

  const handleRevealMainForUnlock = () => {
    void window.electronAPI?.focusLockDismissBlockedPrompt?.();
    void window.electronAPI?.focusLockRevealMain?.();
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
                onClick={handleRevealMainForUnlock}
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

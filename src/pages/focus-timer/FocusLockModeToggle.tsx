import React from 'react';
import { DSButton, DSSegmented, FigmaIcon } from '../../components/design-system';
import type { FocusLockMode, FocusLockSnapshot } from '../../shared/focusLockTypes';
import './FocusLockUnlockModal.css';

export interface FocusLockModeToggleProps {
  selectedMode: FocusLockMode;
  lockSnapshot: FocusLockSnapshot;
  hasStarted: boolean;
  onSelectMode: (mode: FocusLockMode) => void;
  onOpenEmergencyUnlock: () => void;
}

const MODE_LABELS: Record<FocusLockMode, string> = {
  off: '不锁定',
  offscreen: '离屏锁屏',
  'work-focus': '工作防分心',
};

export const FocusLockModeToggle: React.FC<FocusLockModeToggleProps> = ({
  selectedMode,
  lockSnapshot,
  hasStarted,
  onSelectMode,
  onOpenEmergencyUnlock,
}) => {
  if (hasStarted && lockSnapshot.active) {
    const isGraceWindow =
      (lockSnapshot.phase === 'grace' || lockSnapshot.phase === 'break-paused')
      && lockSnapshot.graceRemainingSeconds > 0;
    const statusText = lockSnapshot.phase === 'break-paused'
      ? (isGraceWindow
        ? `${MODE_LABELS[lockSnapshot.mode]} · 休息暂解 · 反悔期 ${lockSnapshot.graceRemainingSeconds}s`
        : `${MODE_LABELS[lockSnapshot.mode]} · 休息暂解`)
      : lockSnapshot.phase === 'grace'
        ? `${MODE_LABELS[lockSnapshot.mode]} · 反悔期 ${lockSnapshot.graceRemainingSeconds}s`
        : `${MODE_LABELS[lockSnapshot.mode]}已开启`;

    return (
      <div className="focus-lock-active-bar" data-testid="focus-lock-active-bar">
        <span className="focus-lock-active-bar__status">
          <FigmaIcon name="lock" size={13} aria-hidden={true} />
          <span>{statusText}</span>
        </span>
        {lockSnapshot.enforcing || isGraceWindow ? (
          <DSButton
            intent="solid"
            mode="outlined"
            size="sm"
            icon="unlock"
            data-testid="focus-lock-emergency-trigger"
            onClick={onOpenEmergencyUnlock}
          >
            {isGraceWindow ? '取消锁定' : '紧急解锁'}
          </DSButton>
        ) : null}
      </div>
    );
  }

  if (hasStarted) {
    return null;
  }

  return (
    <div className="focus-lock-mode-picker" data-testid="focus-lock-mode-picker">
      <DSSegmented<FocusLockMode>
        size="sm"
        value={selectedMode}
        aria-label="专注锁定模式"
        options={[
          { value: 'off', label: '不锁定', icon: 'unlock' },
          { value: 'offscreen', label: '离屏锁屏', icon: 'lock' },
          { value: 'work-focus', label: '工作防分心', icon: 'lock' },
        ]}
        onChange={(next) => onSelectMode(next)}
      />
    </div>
  );
};

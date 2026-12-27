import React from 'react';
import { FigmaIcon } from '../../components/design-system';
import './FocusControlButtons.css';

export interface FocusControlButtonsProps {
  hasStarted: boolean;
  isActive: boolean;
  canStart: boolean;
  /** 休息相位时主钮文案为「暂停休息」（原型 30445-30453）；普通与全屏共用（决策 F-5） */
  isBreakPhase?: boolean;
  /** 沉浸态 + 已开始时显示重置 ghost（原型 30454-30455） */
  showReset?: boolean;
  /** 专注锁定生效中：隐藏无确认重置按钮，暂停/结束改为触发紧急解锁 */
  lockEnforcing?: boolean;
  onEmergencyUnlock?: () => void;
  onPrimary: () => void;
  onPrimaryUnavailable?: () => void;
  onStop: () => void;
  onSkipBreak?: () => void;
  onReset?: () => void;
  className?: string;
}

const getFocusPrimaryControlTitle = (
  hasStarted: boolean,
  isActive: boolean,
  isBreakPhase: boolean,
  lockEnforcing: boolean,
): string => {
  if (!hasStarted) return '开始专注';
  if (isActive && lockEnforcing) return isBreakPhase ? '锁定休息中' : '锁定专注中';
  if (isActive) return isBreakPhase ? '暂停休息' : '暂停';
  return '继续';
};

/**
 * 原型主控形态（原型 10257-10328）：横排 pill 主钮（132px 文字 + 图标）+ ghost 方钮。
 * 普通 / 全屏共用（决策 F-5）；props 在既有接口上增量（isBreakPhase / showReset / onReset）。
 */
export const FocusControlButtons: React.FC<FocusControlButtonsProps> = ({
  hasStarted,
  isActive,
  canStart,
  isBreakPhase = false,
  showReset = false,
  lockEnforcing = false,
  onEmergencyUnlock,
  onPrimary,
  onPrimaryUnavailable,
  onStop,
  onSkipBreak,
  onReset,
  className,
}) => {
  const primaryTitle = getFocusPrimaryControlTitle(hasStarted, isActive, isBreakPhase, lockEnforcing);
  const rootClassName = ['focus-controls-row', className].filter(Boolean).join(' ');
  const isPrimaryUnavailable = !hasStarted && !canStart;
  const shouldShowReset = showReset && !lockEnforcing;

  return (
    <div className={rootClassName} aria-label="专注控制">
      <button
        type="button"
        className="focus-primary-btn"
        data-testid="focus-primary-btn"
        data-focus-control="primary"
        data-running={hasStarted && isActive ? 'true' : 'false'}
        title={
          hasStarted && isActive && lockEnforcing
            ? (isBreakPhase ? '休息锁定中，点击打开紧急解锁' : '专注锁定中，点击打开紧急解锁')
            : primaryTitle
        }
        aria-label={primaryTitle}
        data-unavailable={isPrimaryUnavailable ? 'true' : undefined}
        onClick={() => {
          if (isPrimaryUnavailable) {
            onPrimaryUnavailable?.();
            return;
          }
          if (hasStarted && isActive && lockEnforcing && onEmergencyUnlock) {
            onEmergencyUnlock();
            return;
          }
          onPrimary();
        }}
      >
        {hasStarted && isActive
          ? (
              lockEnforcing
                ? <FigmaIcon name="lock" size={16} className="i" aria-hidden={true} />
                : <FigmaIcon name="pause" size={16} className="i" aria-hidden={true} />
            )
          : <FigmaIcon name="play" size={16} className="i" aria-hidden={true} />}
        <span data-testid="focus-primary-label">{primaryTitle}</span>
      </button>
      {shouldShowReset ? (
        <button
          type="button"
          className="focus-ghost-btn"
          data-focus-control="reset"
          title="重置计时"
          aria-label="重置计时"
          onClick={onReset}
        >
          <FigmaIcon name="refresh" size={15} className="i" aria-hidden={true} />
        </button>
      ) : null}
      {isBreakPhase && hasStarted && onSkipBreak ? (
        <button
          type="button"
          className="focus-ghost-btn"
          id="focus-skip-btn"
          data-testid="focus-skip-btn"
          data-focus-control="skip"
          title="跳过休息"
          aria-label="跳过休息"
          onClick={onSkipBreak}
        >
          <FigmaIcon name="skip-forward" size={15} className="i" aria-hidden={true} />
        </button>
      ) : null}
      <button
        type="button"
        className="focus-ghost-btn"
        data-focus-control="stop"
        title={lockEnforcing ? '紧急解锁并结束' : '结束并记录'}
        aria-label={lockEnforcing ? '紧急解锁并结束' : '结束并记录'}
        hidden={!hasStarted}
        disabled={!hasStarted}
        onClick={() => {
          if (lockEnforcing && onEmergencyUnlock) {
            onEmergencyUnlock();
            return;
          }
          onStop();
        }}
      >
        <FigmaIcon name={lockEnforcing ? 'unlock' : 'stop'} size={15} className="i" aria-hidden={true} />
      </button>
    </div>
  );
};

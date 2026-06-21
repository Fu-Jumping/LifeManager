import React from 'react';
import { Pause, Play, SkipForward, Square } from 'lucide-react';
import './FocusControlButtons.css';

export interface FocusControlButtonsProps {
  hasStarted: boolean;
  isActive: boolean;
  canStart: boolean;
  onNextTrack: () => void;
  onPrimary: () => void;
  onPrimaryUnavailable?: () => void;
  onStop: () => void;
  className?: string;
}

const getFocusPrimaryControlTitle = (hasStarted: boolean, isActive: boolean): string => {
  if (!hasStarted) return '开始专注';
  return isActive ? '暂停计时' : '继续专注';
};

export const FocusControlButtons: React.FC<FocusControlButtonsProps> = ({
  hasStarted,
  isActive,
  canStart,
  onNextTrack,
  onPrimary,
  onPrimaryUnavailable,
  onStop,
  className,
}) => {
  const primaryTitle = getFocusPrimaryControlTitle(hasStarted, isActive);
  const rootClassName = ['focus-control-buttons', className].filter(Boolean).join(' ');
  const isPrimaryUnavailable = !hasStarted && !canStart;

  return (
    <div className={rootClassName} aria-label="专注控制">
      <button
        type="button"
        className="focus-control-buttons__button focus-control-buttons__button--secondary focus-control-buttons__button--next"
        title="切换下一首背景音"
        aria-label="切换下一首背景音"
        data-focus-control="next"
        onClick={onNextTrack}
      >
        <SkipForward aria-hidden="true" size={23} />
      </button>
      <button
        type="button"
        className="focus-control-buttons__button focus-control-buttons__button--primary"
        title={primaryTitle}
        aria-label={primaryTitle}
        data-unavailable={isPrimaryUnavailable ? 'true' : undefined}
        data-focus-control="primary"
        onClick={() => {
          if (isPrimaryUnavailable) {
            onPrimaryUnavailable?.();
            return;
          }
          onPrimary();
        }}
      >
        {hasStarted && isActive ? <Pause aria-hidden="true" size={28} /> : <Play aria-hidden="true" size={28} />}
      </button>
      <button
        type="button"
        className="focus-control-buttons__button focus-control-buttons__button--secondary focus-control-buttons__button--stop"
        title="结束专注"
        aria-label="结束专注"
        data-focus-control="stop"
        disabled={!hasStarted}
        onClick={onStop}
      >
        <Square aria-hidden="true" size={22} />
      </button>
    </div>
  );
};

import React from 'react';
import { FigmaIcon } from '../../components/design-system';
import type { FocusTimerMode } from './types';

export interface FocusModePillProps {
  mode: FocusTimerMode;
  disabled: boolean;
  onChange: (mode: FocusTimerMode) => void;
}

const MODE_MENU_CLOSE_MS = 160;

const modeOptions: Array<{ value: FocusTimerMode; label: string }> = [
  { value: 'stopwatch', label: '正计时' },
  { value: 'pomodoro', label: '番茄钟' },
  { value: 'custom', label: '自定义倒计时' },
];

const getModeLabel = (mode: FocusTimerMode): string => (
  modeOptions.find((option) => option.value === mode)?.label ?? '正计时'
);

export const FocusModePill: React.FC<FocusModePillProps> = ({
  mode,
  disabled,
  onChange,
}) => {
  const [open, setOpen] = React.useState(false);
  const [menuRendered, setMenuRendered] = React.useState(false);
  const [menuState, setMenuState] = React.useState<'open' | 'closing'>('closing');
  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const closeTimerRef = React.useRef<number | null>(null);

  const clearCloseTimer = React.useCallback(() => {
    if (closeTimerRef.current === null) return;
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }, []);

  const openMenu = React.useCallback(() => {
    clearCloseTimer();
    setMenuRendered(true);
    setMenuState('open');
    setOpen(true);
  }, [clearCloseTimer]);

  const closeMenu = React.useCallback(() => {
    setOpen(false);
    setMenuState('closing');
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setMenuRendered(false);
      closeTimerRef.current = null;
    }, MODE_MENU_CLOSE_MS);
  }, [clearCloseTimer]);

  React.useEffect(() => () => {
    clearCloseTimer();
  }, [clearCloseTimer]);

  React.useEffect(() => {
    if (!open) return undefined;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && rootRef.current?.contains(target)) return;
      closeMenu();
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeMenu();
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeMenu, open]);

  React.useEffect(() => {
    if (disabled && (open || menuRendered)) closeMenu();
  }, [closeMenu, disabled, menuRendered, open]);

  return (
    <div ref={rootRef} className="focus-mode-pill">
      <button
        type="button"
        className="focus-main-card__mode-pill"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`计时模式：${getModeLabel(mode)}`}
        onClick={() => {
          if (disabled) return;
          if (open) {
            closeMenu();
            return;
          }
          openMenu();
        }}
      >
        <span>{getModeLabel(mode)}</span>
        <FigmaIcon name="chevron-down" className="focus-mode-pill__arrow" aria-hidden={true} size={16} />
      </button>

      {menuRendered ? (
        <div
          className="focus-mode-pill__menu"
          role="menu"
          aria-label="选择计时模式"
          data-state={menuState}
        >
          {modeOptions.map((option) => (
            <button
              key={option.value}
              type="button"
              role="menuitem"
              className={`focus-mode-pill__option${option.value === mode ? ' is-active' : ''}`}
              onClick={() => {
                onChange(option.value);
                closeMenu();
              }}
            >
              {option.label}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
};

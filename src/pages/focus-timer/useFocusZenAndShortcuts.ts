import React from 'react';
import dayjs from 'dayjs';
import type { FocusTimerMode } from './types';

export interface UseFocusZenAndShortcutsOptions {
  enabled?: boolean;
  /** 由调用方创建并挂到 shell / rail 元素（hook 只消费，不持有） */
  shellEl?: React.RefObject<HTMLElement | null>;
  railEl?: React.RefObject<HTMLElement | null>;
  hasStarted: boolean;
  isActive: boolean;
  mode: FocusTimerMode;
  customMinutes: number;
  immersive: boolean;
  /** 有浮层打开时，Esc 让位给浮层关闭逻辑（原型 Esc 层级：浮层 → 沉浸 → 收栏） */
  isPopoverOpen?: boolean;
  onToggleImmersive: () => void;
  onToggleRun: () => void;
  onToggleMute: () => void;
  onCustomMinutesChange: (minutes: number) => void;
  onToast: (message: string) => void;
}

export interface UseFocusZenAndShortcutsResult {
  leftOpen: boolean;
  railWake: boolean;
  zenAuto: boolean;
  toggleLeftRail: () => void;
  collapseLeftRail: () => void;
  expandRail: () => void;
  handleShellPointerMove: (event: React.PointerEvent) => void;
  handleShellPointerLeave: () => void;
  handleRailClick: () => void;
}

const CUSTOM_MINUTES_MIN = 5;
const CUSTOM_MINUTES_MAX = 180;
const RAIL_WAKE_EDGE_PX = 16;
const NARROW_COLLAPSE_VIEWPORT = 900;

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('input, textarea, select, [contenteditable="true"]')
      || target.isContentEditable,
  );
};

const FOCUS_BLOCKING_LAYER_SELECTOR = [
  'dialog[open]',
  '.ant-modal-wrap',
  '.ant-modal',
  '[role="dialog"]',
  '.ant-popover',
  '.focus-pop[data-open="true"]',
  '.focus-timer-panel',
].join(', ');

const isElementHidden = (element: Element): boolean => {
  if (element.hasAttribute('hidden') || element.getAttribute('aria-hidden') === 'true') {
    return true;
  }
  if (element.classList.contains('ant-popover-hidden')) {
    return true;
  }
  if (element instanceof HTMLElement) {
    if (element.style.display === 'none' || element.style.visibility === 'hidden') {
      return true;
    }
  }
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const computed = window.getComputedStyle(element);
    if (computed.display === 'none' || computed.visibility === 'hidden') {
      return true;
    }
  }
  return false;
};

export const hasVisibleAntdOverlay = (): boolean => {
  if (typeof document === 'undefined') return false;
  const candidates = document.querySelectorAll(
    '.ant-modal-wrap, .ant-modal, .ant-popover, .ant-select-dropdown, .ant-picker-dropdown, .ant-dropdown',
  );
  for (const element of candidates) {
    if (element.closest('[hidden], [aria-hidden="true"], .ant-popover-hidden, .ant-select-dropdown-hidden, .ant-picker-dropdown-hidden')) {
      continue;
    }
    const hiddenModalWrap = element.closest('.ant-modal-wrap');
    if (hiddenModalWrap && isElementHidden(hiddenModalWrap)) {
      continue;
    }
    if (!isElementHidden(element)) {
      return true;
    }
  }
  return false;
};

export const hasVisibleFocusOverlay = (): boolean => {
  if (typeof document === 'undefined') return false;
  const candidates = document.querySelectorAll(FOCUS_BLOCKING_LAYER_SELECTOR);
  for (const element of candidates) {
    if (element.classList.contains('focus-pop') && element.getAttribute('data-open') !== 'true') {
      continue;
    }
    if (element.closest('.focus-pop:not([data-open="true"])')) {
      continue;
    }
    if (element.classList.contains('focus-timer-panel') && element.getAttribute('data-state') === 'closing') {
      continue;
    }
    if (element.closest('[hidden], [aria-hidden="true"], .ant-popover-hidden')) {
      continue;
    }
    const hiddenModalWrap = element.closest('.ant-modal-wrap');
    if (hiddenModalWrap && isElementHidden(hiddenModalWrap)) {
      continue;
    }
    if (!isElementHidden(element)) {
      return true;
    }
  }
  return false;
};

/**
 * Zen 收栏 / 边缘唤醒 / 页面级快捷键（原型 30178-30217、31065-31182、31540-31569）。
 * 快捷键范围按决策 F-9：Space 开始暂停、M 静音、F 沉浸、Esc 层级退出、↑↓ 仅自定义倒计时 ±5 分钟。
 */
export const useFocusZenAndShortcuts = (
  options: UseFocusZenAndShortcutsOptions,
): UseFocusZenAndShortcutsResult => {
  const {
    enabled = true,
    hasStarted,
    isActive,
    mode,
    customMinutes,
    immersive,
    isPopoverOpen = false,
    onToggleImmersive,
    onToggleRun,
    onToggleMute,
    onCustomMinutesChange,
    onToast,
  } = options;

  const [leftOpen, setLeftOpen] = React.useState(true);
  const [railWake, setRailWake] = React.useState(false);
  const [zenAuto, setZenAuto] = React.useState(false);
  const shellEl = options.shellEl ?? null;
  const railEl = options.railEl ?? null;
  const previousRef = React.useRef({ hasStarted: false, isActive: false });
  const stateRef = React.useRef({ leftOpen, railWake, zenAuto, immersive });

  React.useEffect(() => {
    stateRef.current = { leftOpen, railWake, zenAuto, immersive };
  }, [leftOpen, railWake, zenAuto, immersive]);

  const syncCollapse = React.useCallback((nextLeftOpen: boolean, nextWake: boolean) => {
    setLeftOpen(nextLeftOpen);
    setRailWake(nextWake);
  }, []);

  /* 开始专注自动收栏；暂停 / 结束还原（原型 30204-30217） */
  React.useEffect(() => {
    const previous = previousRef.current;
    const becameRunning = hasStarted && isActive && !previous.hasStarted;
    const becamePaused = previous.isActive && !isActive;
    const becameEnded = previous.hasStarted && !hasStarted;

    if (becameRunning && stateRef.current.leftOpen) {
      setLeftOpen(false);
      setRailWake(false);
      setZenAuto(true);
    } else if (becameRunning) {
      setZenAuto(true);
    }
    if ((becamePaused || becameEnded) && stateRef.current.zenAuto) {
      setZenAuto(false);
      setLeftOpen(true);
      setRailWake(false);
    }

    previousRef.current = { hasStarted, isActive };
  }, [hasStarted, isActive]);

  const toggleLeftRail = React.useCallback(() => {
    syncCollapse(!stateRef.current.leftOpen, false);
  }, [syncCollapse]);

  const collapseLeftRail = React.useCallback(() => {
    syncCollapse(false, false);
  }, [syncCollapse]);

  const expandRail = React.useCallback(() => {
    syncCollapse(true, false);
  }, [syncCollapse]);

  /* 边缘唤醒：左栏收起时鼠标距左缘 ≤16px 唤醒，离开栏区收回（原型 31540-31569）。
     唤醒保持依赖 rail 矩形（原型 31544-31548）；生产未注入 railEl 时按左栏 id 现场查找。 */
  const handleShellPointerMove = React.useCallback((event: React.PointerEvent) => {
    const current = stateRef.current;
    if (current.leftOpen || current.immersive) return;
    const shell = shellEl?.current;
    if (!shell) return;
    const rect = shell.getBoundingClientRect();
    const nearEdge = event.clientX - rect.left <= RAIL_WAKE_EDGE_PX;
    let insideRail = false;
    if (nearEdge || current.railWake) {
      const rail = railEl?.current ?? shell.querySelector<HTMLElement>('#focus-left-rail');
      if (rail) {
        const railRect = rail.getBoundingClientRect();
        insideRail = event.clientX >= railRect.left - 2
          && event.clientX <= railRect.left + railRect.width + 6
          && event.clientY >= railRect.top
          && event.clientY <= railRect.bottom;
      }
    }
    const next = nearEdge || (current.railWake && insideRail);
    if (next !== current.railWake) {
      setRailWake(next);
    }
  }, []);

  const handleShellPointerLeave = React.useCallback(() => {
    if (!stateRef.current.railWake) return;
    setRailWake(false);
  }, []);

  const handleRailClick = React.useCallback(() => {
    if (!stateRef.current.railWake) return;
    syncCollapse(true, false);
  }, [syncCollapse]);

  /* 页面级快捷键（原型 31115-31182；范围按决策 F-9 收窄） */
  React.useEffect(() => {
    if (!enabled) return undefined;

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target;
      if (isEditableTarget(target)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (target instanceof HTMLElement && target.closest('dialog[open]')) return;
      if (hasVisibleFocusOverlay()) return;

      if (event.key === 'Escape') {
        if (event.repeat) return;
        if (isPopoverOpen) return;
        if (stateRef.current.immersive) {
          onToggleImmersive();
          return;
        }
        if (stateRef.current.leftOpen && (shellEl?.current?.clientWidth || window.innerWidth) < NARROW_COLLAPSE_VIEWPORT) {
          syncCollapse(false, false);
        }
        return;
      }

      if (event.code === 'Space') {
        if (event.repeat) return;
        if (target instanceof HTMLElement && target.closest('button, [role="button"]')) return;
        event.preventDefault();
        onToggleRun();
        return;
      }

      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        // 决策 F-9：↑↓ 仅作用于自定义倒计时；番茄钟时长仍只读设置页。
        if (mode !== 'custom') return;
        event.preventDefault();
        if (hasStarted) {
          onToast('计时进行中不可调整时长');
          return;
        }
        const delta = event.key === 'ArrowUp' ? 5 : -5;
        const nextMinutes = Math.max(
          CUSTOM_MINUTES_MIN,
          Math.min(CUSTOM_MINUTES_MAX, customMinutes + delta),
        );
        if (nextMinutes === customMinutes) return;
        onCustomMinutesChange(nextMinutes);
        onToast(`倒计时已设为 ${nextMinutes} 分钟`);
        return;
      }

      if (event.key === 'm' || event.key === 'M') {
        if (event.repeat) return;
        event.preventDefault();
        onToggleMute();
        return;
      }

      if (event.key === 'f' || event.key === 'F') {
        if (event.repeat) return;
        event.preventDefault();
        onToggleImmersive();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [
    customMinutes,
    enabled,
    hasStarted,
    immersive,
    isPopoverOpen,
    mode,
    onCustomMinutesChange,
    onToast,
    onToggleImmersive,
    onToggleMute,
    onToggleRun,
    syncCollapse,
  ]);

  return {
    leftOpen,
    railWake,
    zenAuto,
    toggleLeftRail,
    collapseLeftRail,
    expandRail,
    handleShellPointerMove,
    handleShellPointerLeave,
    handleRailClick,
  };
};

export const formatFocusClockClockText = (now: Date): string => {
  const pad = (value: number): string => value.toString().padStart(2, '0');
  return `${pad(now.getHours())}:${pad(now.getMinutes())}`;
};

export const formatFocusClockFinishText = (secondsFromNow: number): string => {
  const finish = dayjs().add(Math.max(0, secondsFromNow), 'second');
  const pad = (value: number): string => value.toString().padStart(2, '0');
  return `${pad(finish.hour())}:${pad(finish.minute())}`;
};

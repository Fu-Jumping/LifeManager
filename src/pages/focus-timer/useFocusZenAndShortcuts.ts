import React from 'react';
import dayjs from 'dayjs';
import { isImeComposingEvent } from '../../utils/interactionGuards';
import { hasVisibleAntdOverlay, isOverlayElementVisible } from '../../utils/overlayVisibility';
import type { FocusTimerMode } from './types';

export { hasVisibleAntdOverlay };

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
  /** 专注锁定生效中：拦截 Esc / F / Space 防止通过快捷键绕过锁定 */
  lockEnforcing?: boolean;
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
  isNarrow: boolean;
  railReady: boolean;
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

const readShellWidth = (shell: HTMLElement | null): number => {
  const rectWidth = shell?.getBoundingClientRect?.().width ?? 0;
  if (rectWidth > 0) return rectWidth;
  const clientWidth = shell?.clientWidth ?? 0;
  if (clientWidth > 0) return clientWidth;
  if (typeof window !== 'undefined' && window.innerWidth > 0) {
    return window.innerWidth;
  }
  return 1200;
};

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  return Boolean(
    target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')
      || target.isContentEditable,
  );
};

const SPACE_EXEMPT_CONTROL_SELECTOR = [
  'button',
  'a[href]',
  'summary',
  '[role="button"]',
  '[role="checkbox"]',
  '[role="switch"]',
  '[role="radio"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="option"]',
  '[role="combobox"]',
  '[role="slider"]',
].join(', ');

const ARROW_EXEMPT_CONTROL_SELECTOR = [
  '[role="slider"]',
  '[role="spinbutton"]',
  '[role="listbox"]',
  '[role="menu"]',
  '[role="radiogroup"]',
  '[role="tablist"]',
].join(', ');

const FOCUS_BLOCKING_LAYER_SELECTOR = [
  'dialog[open]',
  '.ant-modal-wrap',
  '.ant-modal',
  '.ant-drawer.ant-drawer-open',
  '[role="dialog"]',
  '.ant-popover',
  '.ant-select-dropdown',
  '.ant-picker-dropdown',
  '.ant-dropdown',
  '.focus-pop[data-open="true"]',
  '.focus-timer-panel',
].join(', ');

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
    if (isOverlayElementVisible(element)) {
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
    lockEnforcing = false,
    onToggleImmersive,
    onToggleRun,
    onToggleMute,
    onCustomMinutesChange,
    onToast,
  } = options;

  const initialNarrow =
    typeof window !== 'undefined'
    && window.innerWidth > 0
    && window.innerWidth < NARROW_COLLAPSE_VIEWPORT;
  const [leftOpen, setLeftOpen] = React.useState(!initialNarrow);
  const [railWake, setRailWake] = React.useState(false);
  const [zenAuto, setZenAuto] = React.useState(false);
  const [isNarrow, setIsNarrow] = React.useState(initialNarrow);
  const [railReady, setRailReady] = React.useState(false);
  const shellEl = options.shellEl ?? null;
  const railEl = options.railEl ?? null;
  const previousRef = React.useRef({ hasStarted: false, isActive: false });
  const manualExpandDuringRunRef = React.useRef(false);
  const preferredWideOpenRef = React.useRef(true);
  const isNarrowRef = React.useRef(initialNarrow);
  const hasMeasuredShellRef = React.useRef(false);
  const runStateRef = React.useRef({ hasStarted, isActive });
  const stateRef = React.useRef({ leftOpen: !initialNarrow, railWake: false, zenAuto: false, immersive });

  React.useEffect(() => {
    runStateRef.current = { hasStarted, isActive };
  }, [hasStarted, isActive]);

  React.useEffect(() => {
    stateRef.current = { leftOpen, railWake, zenAuto, immersive };
  }, [leftOpen, railWake, zenAuto, immersive]);

  React.useEffect(() => {
    isNarrowRef.current = isNarrow;
  }, [isNarrow]);

  const syncCollapse = React.useCallback((nextLeftOpen: boolean, nextWake: boolean) => {
    if (!isNarrowRef.current) {
      preferredWideOpenRef.current = nextLeftOpen;
    }
    if (runStateRef.current.hasStarted && runStateRef.current.isActive) {
      manualExpandDuringRunRef.current = nextLeftOpen;
    } else if (!nextLeftOpen) {
      manualExpandDuringRunRef.current = false;
    }
    stateRef.current = {
      ...stateRef.current,
      leftOpen: nextLeftOpen,
      railWake: nextWake,
      zenAuto: false,
    };
    setLeftOpen(nextLeftOpen);
    setRailWake(nextWake);
    setZenAuto(false);
  }, []);

  /* 舞台宽度 < 900px 时自动收起左栏且改为带遮罩抽屉，保留宽屏偏好；缩放回宽屏时按偏好还原。 */
  React.useLayoutEffect(() => {
    const applyResponsiveRail = (observedWidth?: number) => {
      const resolvedWidth = typeof observedWidth === 'number' && observedWidth > 0
        ? observedWidth
        : readShellWidth(shellEl?.current ?? null);
      const nextNarrow = resolvedWidth < NARROW_COLLAPSE_VIEWPORT;
      const wasNarrow = isNarrowRef.current;
      const isFirstMeasurement = !hasMeasuredShellRef.current;
      hasMeasuredShellRef.current = true;
      isNarrowRef.current = nextNarrow;
      setIsNarrow((prev) => (prev === nextNarrow ? prev : nextNarrow));

      if (nextNarrow && (!wasNarrow || isFirstMeasurement)) {
        if (!wasNarrow && !isFirstMeasurement && !stateRef.current.zenAuto) {
          preferredWideOpenRef.current = stateRef.current.leftOpen;
        }
        stateRef.current = {
          ...stateRef.current,
          leftOpen: false,
          railWake: false,
          zenAuto: false,
        };
        setLeftOpen(false);
        setRailWake(false);
        setZenAuto(false);
      } else if (!nextNarrow && wasNarrow) {
        const running = runStateRef.current.hasStarted && runStateRef.current.isActive;
        const shouldRestore = preferredWideOpenRef.current
          && (!running || manualExpandDuringRunRef.current);
        stateRef.current = {
          ...stateRef.current,
          leftOpen: shouldRestore,
          railWake: false,
          zenAuto: running && preferredWideOpenRef.current && !manualExpandDuringRunRef.current,
        };
        setLeftOpen(shouldRestore);
        setRailWake(false);
        setZenAuto(running && preferredWideOpenRef.current && !manualExpandDuringRunRef.current);
      }
    };

    applyResponsiveRail();

    const shell = shellEl?.current;
    const onResize = () => applyResponsiveRail();
    const observer = shell && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver((entries) => {
          const entry = entries[0];
          const entryWidth = entry?.borderBoxSize?.[0]?.inlineSize ?? entry?.contentRect?.width;
          applyResponsiveRail(entryWidth);
        })
      : null;
    if (observer && shell) {
      observer.observe(shell);
    }
    window.addEventListener('resize', onResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', onResize);
    };
  }, [shellEl]);

  React.useEffect(() => {
    if (railReady) return undefined;
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
      setRailReady(true);
      return undefined;
    }
    let innerRafId: number | null = null;
    const outerRafId = window.requestAnimationFrame(() => {
      innerRafId = window.requestAnimationFrame(() => {
        setRailReady(true);
      });
    });
    return () => {
      window.cancelAnimationFrame(outerRafId);
      if (innerRafId !== null) {
        window.cancelAnimationFrame(innerRafId);
      }
    };
  }, [railReady]);

  /* 开始专注或从暂停恢复时自动收栏；暂停 / 结束还原（原型 30204-30217；若用户已在当前运行段手动展开则尊重选择） */
  React.useEffect(() => {
    const previous = previousRef.current;
    const becameRunning = hasStarted && isActive && !previous.isActive;
    const becamePaused = hasStarted && previous.isActive && !isActive;
    const becameEnded = previous.hasStarted && !hasStarted;

    if (becameRunning && stateRef.current.leftOpen && !manualExpandDuringRunRef.current) {
      setLeftOpen(false);
      setRailWake(false);
      setZenAuto(!isNarrowRef.current);
    }
    if (becamePaused || becameEnded) {
      manualExpandDuringRunRef.current = false;
      if (stateRef.current.zenAuto) {
        setZenAuto(false);
        if (!isNarrowRef.current) {
          setLeftOpen(true);
        }
        setRailWake(false);
      }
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
    if (isNarrowRef.current || current.leftOpen || current.immersive) return;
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
  }, [railEl, shellEl]);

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
      if (event.defaultPrevented || isImeComposingEvent(event)) return;
      const target = event.target;
      if (isEditableTarget(target)) return;
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (target instanceof HTMLElement && target.closest('dialog[open]')) return;
      if (hasVisibleFocusOverlay()) return;

      if (event.key === 'Escape') {
        if (event.repeat) return;
        if (isPopoverOpen) return;
        if (stateRef.current.immersive) {
          if (lockEnforcing) {
            event.preventDefault();
            onToast('专注锁定中，请点击「紧急解锁」');
            return;
          }
          onToggleImmersive();
          return;
        }
        if (stateRef.current.leftOpen && readShellWidth(shellEl?.current ?? null) < NARROW_COLLAPSE_VIEWPORT) {
          syncCollapse(false, false);
        }
        return;
      }

      if (event.code === 'Space') {
        if (event.repeat) return;
        if (target instanceof HTMLElement && target.closest(SPACE_EXEMPT_CONTROL_SELECTOR)) return;
        event.preventDefault();
        if (lockEnforcing) {
          onToast(isActive ? '专注锁定中，无法通过快捷键暂停' : '专注锁定中，请通过界面按钮继续或解锁');
          return;
        }
        onToggleRun();
        return;
      }

      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        // 决策 F-9：↑↓ 仅作用于自定义倒计时；番茄钟时长仍只读设置页。
        if (mode !== 'custom') return;
        if (target instanceof HTMLElement && target.closest(ARROW_EXEMPT_CONTROL_SELECTOR)) return;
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
        if (lockEnforcing) {
          onToast('专注锁定中，无法通过快捷键切换沉浸模式');
          return;
        }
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
    isActive,
    isPopoverOpen,
    lockEnforcing,
    mode,
    onCustomMinutesChange,
    onToast,
    onToggleImmersive,
    onToggleMute,
    onToggleRun,
    shellEl,
    syncCollapse,
  ]);

  return {
    leftOpen,
    railWake,
    zenAuto,
    isNarrow,
    railReady,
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

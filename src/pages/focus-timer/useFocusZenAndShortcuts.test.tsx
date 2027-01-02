import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFocusZenAndShortcuts } from './useFocusZenAndShortcuts';

type HarnessProps = {
  hasStarted?: boolean;
  isActive?: boolean;
  mode?: 'stopwatch' | 'pomodoro' | 'custom';
  customMinutes?: number;
  immersive?: boolean;
  isPopoverOpen?: boolean;
  narrowViewport?: boolean;
  onToggleRun?: () => void;
};

const Harness: React.FC<HarnessProps> = ({
  hasStarted = false,
  isActive = false,
  mode = 'custom',
  customMinutes = 45,
  immersive = false,
  isPopoverOpen = false,
  narrowViewport = false,
  onToggleRun = vi.fn<() => void>(),
}) => {
  const shellEl = React.useRef<HTMLDivElement | null>(null);
  const railEl = React.useRef<HTMLDivElement | null>(null);
  const zen = useFocusZenAndShortcuts({
    shellEl,
    railEl,
    hasStarted,
    isActive,
    mode,
    customMinutes,
    immersive,
    isPopoverOpen,
    onToggleImmersive: vi.fn(),
    onToggleRun,
    onToggleMute: vi.fn(),
    onCustomMinutesChange: vi.fn(),
    onToast: vi.fn(),
  });

  return (
    <div
      ref={shellEl}
      onPointerMove={zen.handleShellPointerMove}
      onPointerLeave={zen.handleShellPointerLeave}
      data-shell-width={narrowViewport ? 800 : 1200}
    >
      <div id="focus-left-rail" ref={railEl} data-rail-state={zen.leftOpen ? 'open' : 'hidden'} />
      <span data-testid="wake">{String(zen.railWake)}</span>
      <button type="button" onClick={zen.toggleLeftRail}>toggle</button>
      <button type="button" onClick={onToggleRun}>primary</button>
    </div>
  );
};

describe('useFocusZenAndShortcuts', () => {
  beforeEach(() => {
    window.innerWidth = 1200;
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('开始专注自动收栏，暂停后还原（Zen 状态机）', () => {
    const { rerender } = render(<Harness />);

    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'open');

    rerender(<Harness hasStarted isActive />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

    rerender(<Harness hasStarted isActive={false} />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'open');
  });

  it('Space 触发运行入口，按钮聚焦时豁免；输入框聚焦时全部快捷键豁免', () => {
    const onToggleRun = vi.fn();
    const { container } = render(<Harness onToggleRun={onToggleRun} />);

    fireEvent.keyDown(document, { code: 'Space', key: ' ' });
    expect(onToggleRun).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(container.querySelector('button')!, { code: 'Space', key: ' ' });
    expect(onToggleRun).toHaveBeenCalledTimes(1);

    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: 'ArrowUp' });
    expect(onToggleRun).toHaveBeenCalledTimes(1);
    input.remove();
  });

  it('↑↓ 仅作用于自定义倒计时并 ±5 分钟；运行中拦截并提示', () => {
    const onToast = vi.fn();
    const minutesChange = vi.fn();

    const ChangeHarness: React.FC<{ hasStarted?: boolean }> = ({ hasStarted = false }) => {
      useFocusZenAndShortcuts({
        hasStarted,
        isActive: false,
        mode: 'custom',
        customMinutes: 45,
        immersive: false,
        onToggleImmersive: vi.fn(),
        onToggleRun: vi.fn(),
        onToggleMute: vi.fn(),
        onCustomMinutesChange: minutesChange,
        onToast,
      });
      return null;
    };

    const { rerender } = render(<ChangeHarness />);
    fireEvent.keyDown(document, { key: 'ArrowUp' });
    expect(minutesChange).toHaveBeenCalledWith(50);

    fireEvent.keyDown(document, { key: 'ArrowDown' });
    expect(minutesChange).toHaveBeenCalledWith(40);

    rerender(<ChangeHarness hasStarted />);
    fireEvent.keyDown(document, { key: 'ArrowUp' });
    expect(onToast).toHaveBeenCalledWith('计时进行中不可调整时长');
    expect(minutesChange).toHaveBeenCalledTimes(2);
  });

  it('↑↓ 在正计时与番茄钟模式下不生效（决策 F-9）', () => {
    const minutesChange = vi.fn();
    const ModelessHarness: React.FC<{ mode: 'stopwatch' | 'pomodoro' }> = ({ mode }) => {
      useFocusZenAndShortcuts({
        hasStarted: false,
        isActive: false,
        mode,
        customMinutes: 45,
        immersive: false,
        onToggleImmersive: vi.fn(),
        onToggleRun: vi.fn(),
        onToggleMute: vi.fn(),
        onCustomMinutesChange: minutesChange,
        onToast: vi.fn(),
      });
      return null;
    };

    const { rerender } = render(<ModelessHarness mode="stopwatch" />);
    fireEvent.keyDown(document, { key: 'ArrowUp' });
    rerender(<ModelessHarness mode="pomodoro" />);
    fireEvent.keyDown(document, { key: 'ArrowUp' });
    expect(minutesChange).not.toHaveBeenCalled();
  });

  it('Esc 层级：浮层让位 → 沉浸退出 → 窄视口收栏', () => {
    const onToggleImmersive = vi.fn();
    const ImmersiveHarness: React.FC<{ immersive?: boolean; isPopoverOpen?: boolean }> = ({
      immersive = false,
      isPopoverOpen = false,
    }) => {
      useFocusZenAndShortcuts({
        hasStarted: false,
        isActive: false,
        mode: 'custom',
        customMinutes: 45,
        immersive,
        isPopoverOpen,
        onToggleImmersive,
        onToggleRun: vi.fn(),
        onToggleMute: vi.fn(),
        onCustomMinutesChange: vi.fn(),
        onToast: vi.fn(),
      });
      return null;
    };

    const { rerender } = render(<ImmersiveHarness isPopoverOpen />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onToggleImmersive).not.toHaveBeenCalled();

    rerender(<ImmersiveHarness immersive />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onToggleImmersive).toHaveBeenCalledTimes(1);

    window.innerWidth = 800;
    rerender(<ImmersiveHarness />);
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onToggleImmersive).toHaveBeenCalledTimes(1);
    window.innerWidth = 1200;
  });

  it('未注入 railEl 时按左栏 id 查找矩形，进入栏区保持唤醒、离开收回（原型 31544-31558）', () => {
    const railRect = { left: 0, top: 0, width: 268, height: 800, right: 268, bottom: 800, x: 0, y: 0, toJSON: () => ({}) };
    const shellRect = { left: 0, top: 0, width: 1200, height: 800, right: 1200, bottom: 800, x: 0, y: 0, toJSON: () => ({}) };
    const rectSpy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.id === 'focus-left-rail' ? railRect : shellRect;
    });

    const { container, rerender } = render(<Harness />);
    rerender(<Harness hasStarted isActive />);

    const shellNode = container.firstElementChild as HTMLElement;
    const movePointer = (clientX: number, clientY: number) => {
      // handler 挂在 shell 的 onPointerMove；用带坐标的事件直派（jsdom 回退可能丢坐标）
      act(() => {
        shellNode.dispatchEvent(new MouseEvent('pointermove', { clientX, clientY, bubbles: true }));
      });
    };

    // 收起后贴左缘唤醒
    movePointer(8, 300);
    expect(screen.getByTestId('wake')).toHaveTextContent('true');

    // 指针移入栏区（>16px 但仍在栏宽内）：保持唤醒不收回
    movePointer(120, 300);
    expect(screen.getByTestId('wake')).toHaveTextContent('true');

    // 指针移出栏区：收回
    movePointer(500, 300);
    expect(screen.getByTestId('wake')).toHaveTextContent('false');

    rectSpy.mockRestore();
  });

  it('F 切沉浸；M 不再吞掉输入焦点（可编辑豁免已在上一条覆盖）', () => {
    const onToggleImmersive = vi.fn();
    const KeyHarness: React.FC = () => {
      useFocusZenAndShortcuts({
        hasStarted: false,
        isActive: false,
        mode: 'custom',
        customMinutes: 45,
        immersive: false,
        onToggleImmersive,
        onToggleRun: vi.fn(),
        onToggleMute: vi.fn(),
        onCustomMinutesChange: vi.fn(),
        onToast: vi.fn(),
      });
      return null;
    };

    render(<KeyHarness />);
    fireEvent.keyDown(document, { key: 'f' });
    expect(onToggleImmersive).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(document, { key: 'F' });
    expect(onToggleImmersive).toHaveBeenCalledTimes(2);
  });

  it('blocks Space/F/M/Esc when visible AntD modal, popover, or open focus-pop exists, while ignoring hidden ones', () => {
    const onToggleRun = vi.fn();
    const onToggleImmersive = vi.fn();
    const onToggleMute = vi.fn();

    const BlockHarness: React.FC = () => {
      useFocusZenAndShortcuts({
        hasStarted: false,
        isActive: false,
        mode: 'custom',
        customMinutes: 45,
        immersive: true,
        onToggleImmersive,
        onToggleRun,
        onToggleMute,
        onCustomMinutesChange: vi.fn(),
        onToast: vi.fn(),
      });
      return null;
    };

    render(<BlockHarness />);

    // Closed focus-pop and hidden ant-modal-wrap should NOT block shortcuts
    const closedFocusPop = document.createElement('div');
    closedFocusPop.className = 'focus-pop';
    closedFocusPop.setAttribute('role', 'dialog');
    document.body.appendChild(closedFocusPop);

    const hiddenModalWrap = document.createElement('div');
    hiddenModalWrap.className = 'ant-modal-wrap';
    hiddenModalWrap.style.display = 'none';
    const hiddenModal = document.createElement('div');
    hiddenModal.className = 'ant-modal';
    hiddenModal.setAttribute('role', 'dialog');
    hiddenModalWrap.appendChild(hiddenModal);
    document.body.appendChild(hiddenModalWrap);

    fireEvent.keyDown(document, { code: 'Space', key: ' ' });
    expect(onToggleRun).toHaveBeenCalledTimes(1);

    // Visible AntD modal blocks Space, F, M, and Esc
    const visibleModalWrap = document.createElement('div');
    visibleModalWrap.className = 'ant-modal-wrap';
    const visibleModal = document.createElement('div');
    visibleModal.className = 'ant-modal';
    visibleModal.setAttribute('role', 'dialog');
    visibleModalWrap.appendChild(visibleModal);
    document.body.appendChild(visibleModalWrap);

    fireEvent.keyDown(document, { code: 'Space', key: ' ' });
    fireEvent.keyDown(document, { key: 'f' });
    fireEvent.keyDown(document, { key: 'm' });
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onToggleRun).toHaveBeenCalledTimes(1);
    expect(onToggleImmersive).not.toHaveBeenCalled();
    expect(onToggleMute).not.toHaveBeenCalled();

    visibleModalWrap.remove();

    // Open focus-pop[data-open="true"] blocks shortcuts too
    closedFocusPop.setAttribute('data-open', 'true');
    fireEvent.keyDown(document, { code: 'Space', key: ' ' });
    fireEvent.keyDown(document, { key: 'f' });
    expect(onToggleRun).toHaveBeenCalledTimes(1);
    expect(onToggleImmersive).not.toHaveBeenCalled();

    // Visible ant-popover blocks shortcuts
    closedFocusPop.remove();
    const popover = document.createElement('div');
    popover.className = 'ant-popover';
    document.body.appendChild(popover);
    fireEvent.keyDown(document, { key: 'm' });
    expect(onToggleMute).not.toHaveBeenCalled();

    popover.remove();
    hiddenModalWrap.remove();
  });

  it('FOC-12: respects manual left-rail collapse across focus start/pause/end and clears zenAuto on manual toggles', () => {
    const { rerender } = render(<Harness />);

    // 1) User manually collapses left rail BEFORE starting focus -> pausing/ending must NOT force-expand
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

    rerender(<Harness hasStarted isActive />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

    rerender(<Harness hasStarted isActive={false} />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

    rerender(<Harness hasStarted={false} isActive={false} />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

    // 2) Open rail -> start focus (auto-collapses) -> manually expand & manually collapse -> pause must keep hidden
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'open');

    rerender(<Harness hasStarted isActive />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'open');
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

    rerender(<Harness hasStarted isActive={false} />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');
  });

  it('B-28: re-collapses on resume from pause unless user manually expanded during the running segment', () => {
    const { rerender } = render(<Harness />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'open');

    // Start -> auto collapse
    rerender(<Harness hasStarted isActive />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

    // Pause -> auto expand
    rerender(<Harness hasStarted isActive={false} />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'open');

    // Resume -> auto collapse again
    rerender(<Harness hasStarted isActive />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

    // Manually expand during current running segment -> stays open while running
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'open');
    rerender(<Harness hasStarted isActive />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'open');
  });

  it('FHS-01: auto-collapses rail under 900px, disables edge wake while narrow, and restores wide preference', () => {
    window.innerWidth = 768;
    const { container } = render(<Harness />);
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

    // Edge wake does not auto-open overlay in narrow mode
    const shellNode = container.firstElementChild as HTMLElement;
    act(() => {
      shellNode.dispatchEvent(new MouseEvent('pointermove', { clientX: 4, clientY: 200, bubbles: true }));
    });
    expect(screen.getByTestId('wake')).toHaveTextContent('false');

    // Widen back to desktop: restores preferred open state
    window.innerWidth = 1200;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'open');

    // User collapses on wide screen, resizes narrow, then wide again: respects collapsed preference
    fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

    window.innerWidth = 800;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

    window.innerWidth = 1200;
    act(() => {
      window.dispatchEvent(new Event('resize'));
    });
    expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');
  });

  it('keeps manually opened narrow rail open when resizing within < 900px', () => {
    const observers: Array<{ callback: ResizeObserverCallback }> = [];
    const OriginalRO = globalThis.ResizeObserver;
    globalThis.ResizeObserver = class {
      private callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
        observers.push({ callback });
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;

    try {
      window.innerWidth = 800;
      const { container } = render(<Harness narrowViewport />);
      const shellNode = container.firstElementChild as HTMLElement;
      expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');

      fireEvent.click(screen.getByRole('button', { name: 'toggle' }));
      expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'open');

      // 在窄屏区间内微调宽度（800 -> 760，仍在 < 900px）：不得误关手动展开的左栏
      shellNode.setAttribute('data-shell-width', '760');
      window.innerWidth = 760;
      act(() => {
        observers.forEach(({ callback }) => callback([], {} as ResizeObserver));
        window.dispatchEvent(new Event('resize'));
      });
      expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'open');

      // 拉回宽屏：按原本宽屏偏好（true）恢复展开
      shellNode.setAttribute('data-shell-width', '1200');
      window.innerWidth = 1200;
      act(() => {
        observers.forEach(({ callback }) => callback([], {} as ResizeObserver));
        window.dispatchEvent(new Event('resize'));
      });
      expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'open');
    } finally {
      globalThis.ResizeObserver = OriginalRO;
    }
  });

  it('uses floating-point getBoundingClientRect width before rounded clientWidth at the 900px boundary', () => {
    const origRect = HTMLElement.prototype.getBoundingClientRect;
    const origClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        if (this.hasAttribute?.('data-shell-width')) {
          return 900;
        }
        return 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function mockFractionalRect() {
      if (this.hasAttribute?.('data-shell-width')) {
        return {
          x: 0, y: 0, top: 0, bottom: 700, left: 0, right: 899.6, width: 899.6, height: 700, toJSON: () => ({}),
        } as DOMRect;
      }
      return origRect.call(this);
    };

    try {
      window.innerWidth = 984;
      render(<Harness />);
      expect(document.querySelector('[data-rail-state]')).toHaveAttribute('data-rail-state', 'hidden');
    } finally {
      HTMLElement.prototype.getBoundingClientRect = origRect;
      if (origClientWidth) {
        Object.defineProperty(HTMLElement.prototype, 'clientWidth', origClientWidth);
      }
    }
  });

  it('exempts Space on ARIA interactive controls, ArrowUp/Down on sliders, and all shortcuts inside plaintext-only contenteditable', () => {
    const onToggleRun = vi.fn();
    const onCustomMinutesChange = vi.fn();
    const onToggleMute = vi.fn();

    const ControlHarness: React.FC = () => {
      useFocusZenAndShortcuts({
        hasStarted: false,
        isActive: false,
        mode: 'custom',
        customMinutes: 45,
        immersive: false,
        onToggleImmersive: vi.fn(),
        onToggleRun,
        onToggleMute,
        onCustomMinutesChange,
        onToast: vi.fn(),
      });
      return (
        <div>
          <div role="switch" aria-checked="false" tabIndex={0} data-testid="aria-switch" />
          <div role="checkbox" aria-checked="false" tabIndex={0} data-testid="aria-checkbox" />
          <div role="slider" aria-valuenow={50} tabIndex={0} data-testid="aria-slider" />
          <div contentEditable="plaintext-only" data-testid="plain-editable" />
        </div>
      );
    };

    render(<ControlHarness />);

    fireEvent.keyDown(screen.getByTestId('aria-switch'), { code: 'Space', key: ' ' });
    fireEvent.keyDown(screen.getByTestId('aria-checkbox'), { code: 'Space', key: ' ' });
    fireEvent.keyDown(screen.getByTestId('aria-slider'), { code: 'Space', key: ' ' });
    expect(onToggleRun).not.toHaveBeenCalled();

    fireEvent.keyDown(screen.getByTestId('aria-slider'), { key: 'ArrowUp' });
    fireEvent.keyDown(screen.getByTestId('aria-slider'), { key: 'ArrowDown' });
    expect(onCustomMinutesChange).not.toHaveBeenCalled();

    const editable = screen.getByTestId('plain-editable');
    fireEvent.keyDown(editable, { code: 'Space', key: ' ' });
    fireEvent.keyDown(editable, { key: 'm' });
    fireEvent.keyDown(editable, { key: 'ArrowUp' });
    expect(onToggleRun).not.toHaveBeenCalled();
    expect(onToggleMute).not.toHaveBeenCalled();
    expect(onCustomMinutesChange).not.toHaveBeenCalled();
  });

  it('keeps railReady false until two animation frames pass and disables initial rail/canvas transitions in CSS', () => {
    const queue: Array<{ id: number; cb: FrameRequestCallback }> = [];
    let nextId = 1;
    const origRaf = window.requestAnimationFrame;
    const origCancelRaf = window.cancelAnimationFrame;
    window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      const id = nextId++;
      queue.push({ id, cb });
      return id;
    });
    window.cancelAnimationFrame = vi.fn((id: number) => {
      const idx = queue.findIndex((item) => item.id === id);
      if (idx >= 0) queue.splice(idx, 1);
    });

    const ReadyHarness: React.FC = () => {
      const shellEl = React.useRef<HTMLDivElement | null>(null);
      const zen = useFocusZenAndShortcuts({
        shellEl,
        hasStarted: false,
        isActive: false,
        mode: 'custom',
        customMinutes: 45,
        immersive: false,
        onToggleImmersive: vi.fn(),
        onToggleRun: vi.fn(),
        onToggleMute: vi.fn(),
        onCustomMinutesChange: vi.fn(),
        onToast: vi.fn(),
      });
      return <div ref={shellEl} data-testid="ready-flag" data-rail-ready={String(zen.railReady)} />;
    };

    try {
      render(<ReadyHarness />);
      const flag = screen.getByTestId('ready-flag');
      expect(flag).toHaveAttribute('data-rail-ready', 'false');

      act(() => {
        const first = queue.shift();
        first?.cb(16);
      });
      expect(flag).toHaveAttribute('data-rail-ready', 'false');

      act(() => {
        const second = queue.shift();
        second?.cb(32);
      });
      expect(flag).toHaveAttribute('data-rail-ready', 'true');

      const nodeFs = (
        process as unknown as {
          getBuiltinModule: (moduleName: 'fs') => {
            readFileSync: (path: string, encoding: 'utf8') => string;
          };
        }
      ).getBuiltinModule('fs');
      const css = nodeFs.readFileSync('src/pages/focus-timer/focus-prototype.css', 'utf8');
      expect(css).toContain('.focus-shell[data-rail-ready="false"] .focus-left-rail');
      expect(css).toContain('.focus-shell[data-rail-ready="false"] .focus-canvas');
      expect(css).toMatch(/\.focus-shell\[data-rail-ready="false"\]\s+\.focus-left-rail,\s*\.focus-shell\[data-rail-ready="false"\]\s+\.focus-canvas\s*\{[\s\S]*?transition:\s*none;/);
    } finally {
      window.requestAnimationFrame = origRaf;
      window.cancelAnimationFrame = origCancelRaf;
    }
  });
});

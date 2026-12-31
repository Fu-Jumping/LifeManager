import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createInactiveFocusLockSnapshot,
  type FocusLockSnapshot,
  type FocusLockUnlockChallenge,
  type FocusLockUnlockRequest,
  type FocusLockUnlockResult,
} from '../../shared/focusLockTypes';
import { FocusLockUnlockModal } from './FocusLockUnlockModal';

const buildSnapshot = (overrides: Partial<FocusLockSnapshot> = {}): FocusLockSnapshot => ({
  ...createInactiveFocusLockSnapshot(),
  active: true,
  enforcing: true,
  mode: 'offscreen',
  phase: 'locked',
  graceRemainingSeconds: 0,
  emergencyUnlockMode: 'cooldown_reason',
  cooldownSeconds: 60,
  minReasonLength: 12,
  holdSeconds: 5,
  ...overrides,
});

describe('FocusLockUnlockModal', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-27T10:00:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('首分钟无责反悔期允许一键取消锁定', async () => {
    const onClose = vi.fn();
    const onConfirmUnlock = vi.fn(async (): Promise<FocusLockUnlockResult> => ({
      ok: true,
      snapshot: createInactiveFocusLockSnapshot(),
    }));

    render(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({ phase: 'grace', graceRemainingSeconds: 42 })}
        onClose={onClose}
        onConfirmUnlock={onConfirmUnlock}
      />,
    );

    expect(screen.getByText(/首分钟无责反悔期/)).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByTestId('focus-unlock-grace-stop'));
    });

    expect(onConfirmUnlock).toHaveBeenCalledWith({
      method: 'grace',
      reason: '首分钟无责取消',
      stopFocusAfterUnlock: true,
      saveFocus: false,
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('严格冷静模式对接主进程挑战会话，失焦或隐藏页面立即重置倒计时并重新签发挑战，且提交不带 waitedMs', async () => {
    let challengeCounter = 0;
    const onBeginUnlockChallenge = vi.fn(async (method: 'grace' | 'cooldown_reason' | 'hold_5s'): Promise<FocusLockUnlockChallenge> => ({
      challengeId: `ch-${++challengeCounter}`,
      method,
      issuedAtMs: Date.now(),
      requiredDurationMs: 60_000,
      minReasonLength: 12,
    }));
    const onCancelUnlockChallenge = vi.fn(async () => true);
    const onClose = vi.fn();
    const onConfirmUnlock = vi.fn(async (_payload: FocusLockUnlockRequest): Promise<FocusLockUnlockResult> => ({
      ok: true,
      snapshot: createInactiveFocusLockSnapshot(),
    }));

    render(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'cooldown_reason', cooldownSeconds: 60, minReasonLength: 12 })}
        onClose={onClose}
        onConfirmUnlock={onConfirmUnlock}
        onBeginUnlockChallenge={onBeginUnlockChallenge}
        onCancelUnlockChallenge={onCancelUnlockChallenge}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(onBeginUnlockChallenge).toHaveBeenCalledWith('cooldown_reason');

    const stopBtn = screen.getByTestId('focus-unlock-cooldown-stop') as HTMLButtonElement;
    const onlyBtn = screen.getByTestId('focus-unlock-cooldown-only') as HTMLButtonElement;
    const textarea = screen.getByTestId('focus-unlock-reason-input');

    expect(stopBtn.disabled).toBe(true);
    expect(onlyBtn.disabled).toBe(true);

    // 写够字数并等待 40 秒
    fireEvent.change(textarea, { target: { value: '临时需要紧急处理家里快递签收电话' } });
    act(() => {
      vi.advanceTimersByTime(40_000);
    });
    expect(stopBtn.disabled).toBe(true);

    // 窗口失焦 -> 立即重置倒计时、撤销旧挑战并申请新挑战
    await act(async () => {
      window.dispatchEvent(new Event('blur'));
      await Promise.resolve();
    });
    expect(screen.getByTestId('focus-unlock-notice').textContent).toContain('冷静倒计时已重置');
    expect(onCancelUnlockChallenge).toHaveBeenCalledWith('ch-1');
    expect(onBeginUnlockChallenge).toHaveBeenCalledTimes(2);

    // 再推进 59 秒 -> 仍禁用（证明刚才 40 秒被清零）
    act(() => {
      vi.advanceTimersByTime(59_000);
    });
    expect(stopBtn.disabled).toBe(true);

    // 再推进 1 秒满 60 秒 -> 可提交
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(stopBtn.disabled).toBe(false);

    await act(async () => {
      fireEvent.click(stopBtn);
    });

    const submitted = onConfirmUnlock.mock.calls[0][0];
    expect(submitted).toEqual({
      method: 'cooldown_reason',
      challengeId: 'ch-2',
      reason: '临时需要紧急处理家里快递签收电话',
      stopFocusAfterUnlock: true,
      saveFocus: true,
    });
    expect(submitted).not.toHaveProperty('waitedMs');
    expect(submitted).not.toHaveProperty('heldMs');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('长按 5 秒模式使用 DSCheckbox、防失焦/切窗/右键绕过、失败清零进度并对接挑战会话', async () => {
    let challengeCounter = 0;
    const onBeginUnlockChallenge = vi.fn(async (method: 'grace' | 'cooldown_reason' | 'hold_5s'): Promise<FocusLockUnlockChallenge> => ({
      challengeId: `hold-${++challengeCounter}`,
      method,
      issuedAtMs: Date.now(),
      requiredDurationMs: 5_000,
      minReasonLength: 0,
    }));
    const onCancelUnlockChallenge = vi.fn(async () => true);
    const onClose = vi.fn();
    const onConfirmUnlock = vi.fn()
      .mockResolvedValueOnce({
        ok: false,
        error: '长按校验未通过，请重试',
        snapshot: buildSnapshot({ emergencyUnlockMode: 'hold_5s', holdSeconds: 5 }),
      })
      .mockResolvedValueOnce({
        ok: true,
        snapshot: createInactiveFocusLockSnapshot(),
      });

    render(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'hold_5s', holdSeconds: 5 })}
        onClose={onClose}
        onConfirmUnlock={onConfirmUnlock}
        onBeginUnlockChallenge={onBeginUnlockChallenge}
        onCancelUnlockChallenge={onCancelUnlockChallenge}
      />,
    );

    // 规范合规：使用设计系统 DSCheckbox
    const stopCheckbox = screen.getByTestId('focus-unlock-stop-checkbox') as HTMLInputElement;
    expect(stopCheckbox.closest('.lm-ds-checkbox')).not.toBeNull();
    expect(stopCheckbox.checked).toBe(true);

    const holdBtn = screen.getByTestId('focus-unlock-hold-btn');

    // 右键按下不应触发长按
    act(() => {
      fireEvent.pointerDown(holdBtn, { button: 2 });
      vi.advanceTimersByTime(5_500);
    });
    expect(onBeginUnlockChallenge).not.toHaveBeenCalled();
    expect(onConfirmUnlock).not.toHaveBeenCalled();

    // 键盘按住 Space 后按 Tab 失焦（blur）-> 必须中断并清零，不可自动解锁
    await act(async () => {
      fireEvent.keyDown(holdBtn, { key: ' ' });
      await Promise.resolve();
      vi.advanceTimersByTime(2_000);
      fireEvent.blur(holdBtn);
      vi.advanceTimersByTime(4_000);
    });
    expect(onCancelUnlockChallenge).toHaveBeenCalledWith('hold-1');
    expect(onConfirmUnlock).not.toHaveBeenCalled();

    // 鼠标主键按下后窗口 blur -> 也必须中断清零
    await act(async () => {
      fireEvent.pointerDown(holdBtn, { button: 0 });
      await Promise.resolve();
      vi.advanceTimersByTime(2_500);
      window.dispatchEvent(new Event('blur'));
      vi.advanceTimersByTime(4_000);
    });
    expect(onCancelUnlockChallenge).toHaveBeenCalledWith('hold-2');
    expect(onConfirmUnlock).not.toHaveBeenCalled();

    // 持续按住 5.1 秒但服务端返回失败 -> 展示错误且进度条清零回 0%
    await act(async () => {
      fireEvent.pointerDown(holdBtn, { button: 0 });
      await Promise.resolve();
      vi.advanceTimersByTime(5_100);
      await Promise.resolve();
    });
    expect(onConfirmUnlock).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('focus-unlock-error').textContent).toContain('长按校验未通过');
    const fillBar = holdBtn.querySelector('.focus-unlock-hold-btn__fill') as HTMLElement;
    expect(fillBar.style.width).toBe('0%');

    // 取消勾选“解锁同时结束”后再次按住满 5 秒 -> 成功解锁且不带 heldMs
    fireEvent.click(stopCheckbox);
    expect(stopCheckbox.checked).toBe(false);

    await act(async () => {
      fireEvent.pointerDown(holdBtn, { button: 0 });
      await Promise.resolve();
      vi.advanceTimersByTime(5_100);
      await Promise.resolve();
    });
    expect(onConfirmUnlock).toHaveBeenCalledTimes(2);
    const secondCall = onConfirmUnlock.mock.calls[1][0];
    expect(secondCall).toEqual({
      method: 'hold_5s',
      challengeId: 'hold-4',
      stopFocusAfterUnlock: false,
      saveFocus: true,
    });
    expect(secondCall).not.toHaveProperty('heldMs');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('提交中禁用关闭弹窗（closeDisabled），且重开弹窗时完整重置表单（含复选框）', async () => {
    let resolveUnlock: ((value: FocusLockUnlockResult) => void) | null = null;
    const onClose = vi.fn();
    const onConfirmUnlock = vi.fn(
      () => new Promise<FocusLockUnlockResult>((resolve) => {
        resolveUnlock = resolve;
      }),
    );

    const { rerender } = render(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'hold_5s', holdSeconds: 3 })}
        onClose={onClose}
        onConfirmUnlock={onConfirmUnlock}
      />,
    );

    const stopCheckbox = screen.getByTestId('focus-unlock-stop-checkbox') as HTMLInputElement;
    fireEvent.click(stopCheckbox);
    expect(stopCheckbox.checked).toBe(false);

    await act(async () => {
      fireEvent.pointerDown(screen.getByTestId('focus-unlock-hold-btn'), { button: 0 });
      vi.advanceTimersByTime(3_100);
      await Promise.resolve();
    });

    // 提交进行中按 Esc 不应触发 onClose
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onClose).not.toHaveBeenCalled();

    // 完成后关闭
    await act(async () => {
      resolveUnlock?.({ ok: true, snapshot: createInactiveFocusLockSnapshot() });
      await Promise.resolve();
    });
    expect(onClose).toHaveBeenCalledTimes(1);

    // 关闭再重新打开 -> stopAfterUnlock 应重置为 true
    rerender(
      <FocusLockUnlockModal
        open={false}
        lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'hold_5s', holdSeconds: 3 })}
        onClose={onClose}
        onConfirmUnlock={onConfirmUnlock}
      />,
    );
    rerender(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'hold_5s', holdSeconds: 3 })}
        onClose={onClose}
        onConfirmUnlock={onConfirmUnlock}
      />,
    );

    expect((screen.getByTestId('focus-unlock-stop-checkbox') as HTMLInputElement).checked).toBe(true);
  });

  it('LM-061: uses monotonic clock and clamps hold progress when wall clock jumps backwards', async () => {
    let monoMs = 1_000;
    const perfSpy = vi.spyOn(performance, 'now').mockImplementation(() => monoMs);
    const dateNowSpy = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    const onConfirmUnlock = vi.fn().mockResolvedValue({
      ok: true,
      snapshot: createInactiveFocusLockSnapshot(),
    });

    try {
      render(
        <FocusLockUnlockModal
          open
          lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'hold_5s', holdSeconds: 5 })}
          onClose={vi.fn()}
          onConfirmUnlock={onConfirmUnlock}
        />,
      );

      await act(async () => {
        fireEvent.pointerDown(screen.getByTestId('focus-unlock-hold-btn'), { button: 0 });
        dateNowSpy.mockReturnValue(1_000_000 - 3_600_000); // wall clock jumps back 1h
        monoMs += 1_000;
        vi.advanceTimersByTime(1_000);
        await Promise.resolve();
      });

      expect(screen.getByTestId('focus-unlock-hold-btn').textContent).toContain('4.0s');
      expect(screen.getByTestId('focus-unlock-hold-btn').textContent).not.toContain('360');
    } finally {
      perfSpy.mockRestore();
      dateNowSpy.mockRestore();
    }
  });

  it('TM-08: anchors hold mode to beginUnlockChallenge IPC resolution instead of pointerdown time', async () => {
    let resolveChallenge!: (value: FocusLockUnlockChallenge) => void;
    const onBeginUnlockChallenge = vi.fn(
      () => new Promise<FocusLockUnlockChallenge>((resolve) => {
        resolveChallenge = resolve;
      }),
    );
    const onConfirmUnlock = vi.fn(async (): Promise<FocusLockUnlockResult> => ({
      ok: true,
      snapshot: createInactiveFocusLockSnapshot(),
    }));

    render(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'hold_5s', holdSeconds: 5 })}
        onClose={vi.fn()}
        onConfirmUnlock={onConfirmUnlock}
        onBeginUnlockChallenge={onBeginUnlockChallenge}
      />,
    );

    const holdBtn = screen.getByTestId('focus-unlock-hold-btn');
    await act(async () => {
      fireEvent.pointerDown(holdBtn, { button: 0 });
      // IPC 延迟 1 秒才返回
      vi.advanceTimersByTime(1_000);
      resolveChallenge({
        challengeId: 'ch-delayed',
        method: 'hold_5s',
        issuedAtMs: Date.now(),
        requiredDurationMs: 5_000,
        minReasonLength: 0,
      });
      await Promise.resolve();
    });

    // 再过 4.5 秒（距 pointerDown 已 5.5s，但距 IPC 返回仅 4.5s）-> 不得提前提交
    await act(async () => {
      vi.advanceTimersByTime(4_500);
      await Promise.resolve();
    });
    expect(onConfirmUnlock).not.toHaveBeenCalled();

    // 再过 0.6 秒（距 IPC 返回 5.1s）-> 正常提交
    await act(async () => {
      vi.advanceTimersByTime(600);
      await Promise.resolve();
    });
    expect(onConfirmUnlock).toHaveBeenCalledWith(expect.objectContaining({
      method: 'hold_5s',
      challengeId: 'ch-delayed',
    }));
  });

  it('retains pointer capture on hold button after pointerDown and releases it on pointerUp', async () => {
    const onConfirmUnlock = vi.fn(async (): Promise<FocusLockUnlockResult> => ({
      ok: true,
      snapshot: createInactiveFocusLockSnapshot(),
    }));

    render(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'hold_5s', holdSeconds: 5 })}
        onClose={vi.fn()}
        onConfirmUnlock={onConfirmUnlock}
      />,
    );

    const holdBtn = screen.getByTestId('focus-unlock-hold-btn') as HTMLButtonElement;
    const capturedIds = new Set<number>();
    const setPointerCapture = vi.fn((id: number) => {
      capturedIds.add(id);
    });
    const hasPointerCapture = vi.fn((id: number) => capturedIds.has(id));
    const releasePointerCapture = vi.fn((id: number) => {
      capturedIds.delete(id);
    });
    Object.defineProperty(holdBtn, 'setPointerCapture', { configurable: true, value: setPointerCapture });
    Object.defineProperty(holdBtn, 'hasPointerCapture', { configurable: true, value: hasPointerCapture });
    Object.defineProperty(holdBtn, 'releasePointerCapture', { configurable: true, value: releasePointerCapture });

    await act(async () => {
      fireEvent.pointerDown(holdBtn, { button: 0, pointerId: 7 });
      await Promise.resolve();
    });

    // pointerDown 后指针捕获必须保持生效，不得被 beginHoldSequence 内的 clearHoldTimer 立即释放
    expect(setPointerCapture).toHaveBeenCalledWith(7);
    expect(releasePointerCapture).not.toHaveBeenCalled();
    expect(capturedIds.has(7)).toBe(true);

    await act(async () => {
      fireEvent.pointerUp(holdBtn, { pointerId: 7 });
      await Promise.resolve();
    });

    expect(releasePointerCapture).toHaveBeenCalledWith(7);
    expect(capturedIds.has(7)).toBe(false);
  });

  it('does not let unrelated pointer events cancel an active keyboard hold or a captured primary pointer hold', async () => {
    const onConfirmUnlock = vi.fn(async (): Promise<FocusLockUnlockResult> => ({
      ok: true,
      snapshot: createInactiveFocusLockSnapshot(),
    }));

    const { unmount } = render(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'hold_5s', holdSeconds: 3 })}
        onClose={vi.fn()}
        onConfirmUnlock={onConfirmUnlock}
      />,
    );

    const holdBtn = screen.getByTestId('focus-unlock-hold-btn') as HTMLButtonElement;
    const capturedIds = new Set<number>();
    Object.defineProperty(holdBtn, 'setPointerCapture', {
      configurable: true,
      value: vi.fn((id: number) => capturedIds.add(id)),
    });
    Object.defineProperty(holdBtn, 'hasPointerCapture', {
      configurable: true,
      value: vi.fn((id: number) => capturedIds.has(id)),
    });
    Object.defineProperty(holdBtn, 'releasePointerCapture', {
      configurable: true,
      value: vi.fn((id: number) => capturedIds.delete(id)),
    });

    // 1. 键盘长按期间鼠标移出按钮（pointerLeave）不得中断长按
    await act(async () => {
      fireEvent.keyDown(holdBtn, { key: ' ' });
      vi.advanceTimersByTime(1_000);
      fireEvent.pointerLeave(holdBtn);
      vi.advanceTimersByTime(2_100);
      await Promise.resolve();
    });
    expect(onConfirmUnlock).toHaveBeenCalledTimes(1);
    unmount();

    // 2. 指针 7 按住期间另一触点（pointerId: 9）松开不得中断指针 7 的长按
    onConfirmUnlock.mockClear();
    render(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'hold_5s', holdSeconds: 3 })}
        onClose={vi.fn()}
        onConfirmUnlock={onConfirmUnlock}
      />,
    );
    const secondHoldBtn = screen.getByTestId('focus-unlock-hold-btn') as HTMLButtonElement;
    Object.defineProperty(secondHoldBtn, 'setPointerCapture', {
      configurable: true,
      value: vi.fn((id: number) => capturedIds.add(id)),
    });
    Object.defineProperty(secondHoldBtn, 'hasPointerCapture', {
      configurable: true,
      value: vi.fn((id: number) => capturedIds.has(id)),
    });
    Object.defineProperty(secondHoldBtn, 'releasePointerCapture', {
      configurable: true,
      value: vi.fn((id: number) => capturedIds.delete(id)),
    });

    await act(async () => {
      fireEvent.pointerDown(secondHoldBtn, { button: 0, pointerId: 7 });
      vi.advanceTimersByTime(1_000);
      // 另一触点按下与抬起均不得重置或中断指针 7 的长按
      fireEvent.pointerDown(secondHoldBtn, { button: 0, pointerId: 9 });
      fireEvent.pointerUp(window, { pointerId: 9 });
      vi.advanceTimersByTime(2_100);
      await Promise.resolve();
    });
    expect(onConfirmUnlock).toHaveBeenCalledTimes(1);

    // 3. Space 长按期间按下并松开 Enter 不得重置或取消 Space 长按
    onConfirmUnlock.mockClear();
    const { unmount: unmountThird } = render(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'hold_5s', holdSeconds: 3 })}
        onClose={vi.fn()}
        onConfirmUnlock={onConfirmUnlock}
      />,
    );
    const holdBtns = screen.getAllByTestId('focus-unlock-hold-btn');
    const thirdHoldBtn = holdBtns[holdBtns.length - 1]!;
    await act(async () => {
      fireEvent.keyDown(thirdHoldBtn, { key: ' ' });
      vi.advanceTimersByTime(1_500);
      fireEvent.keyDown(thirdHoldBtn, { key: 'Enter' });
      fireEvent.keyUp(thirdHoldBtn, { key: 'Enter' });
      vi.advanceTimersByTime(1_600);
      await Promise.resolve();
    });
    expect(onConfirmUnlock).toHaveBeenCalledTimes(1);
    unmountThird();
  });

  it('shows 1-minute grace cancel UI during break-paused when graceRemainingSeconds > 0', async () => {
    const onConfirmUnlock = vi.fn(async () => ({
      ok: true,
      snapshot: createInactiveFocusLockSnapshot(),
    }));
    const onClose = vi.fn();

    render(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({
          phase: 'break-paused',
          enforcing: false,
          graceRemainingSeconds: 25,
          emergencyUnlockMode: 'cooldown_reason',
        })}
        onClose={onClose}
        onConfirmUnlock={onConfirmUnlock}
      />,
    );

    expect(screen.getByText(/首分钟无责反悔期（剩余 25 秒）/)).toBeInTheDocument();
    expect(screen.getByTestId('focus-unlock-grace-only')).toBeInTheDocument();
    expect(screen.queryByTestId('focus-unlock-reason-input')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('focus-unlock-grace-only'));
      await Promise.resolve();
    });
    expect(onConfirmUnlock).toHaveBeenCalledWith(expect.objectContaining({
      method: 'grace',
      stopFocusAfterUnlock: false,
    }));
  });
});

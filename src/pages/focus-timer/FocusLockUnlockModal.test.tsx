import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createInactiveFocusLockSnapshot,
  type FocusLockSnapshot,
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

  it('严格冷静模式必须同时满足 60 秒等待与至少 12 字原因后才可解锁', async () => {
    const onClose = vi.fn();
    const onConfirmUnlock = vi.fn(async (): Promise<FocusLockUnlockResult> => ({
      ok: true,
      snapshot: createInactiveFocusLockSnapshot(),
    }));

    render(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'cooldown_reason', cooldownSeconds: 60, minReasonLength: 12 })}
        onClose={onClose}
        onConfirmUnlock={onConfirmUnlock}
      />,
    );

    const stopBtn = screen.getByTestId('focus-unlock-cooldown-stop') as HTMLButtonElement;
    const onlyBtn = screen.getByTestId('focus-unlock-cooldown-only') as HTMLButtonElement;
    const textarea = screen.getByTestId('focus-unlock-reason-input');

    expect(stopBtn.disabled).toBe(true);
    expect(onlyBtn.disabled).toBe(true);

    // 只写够字数但未满 60 秒 -> 仍禁用
    fireEvent.change(textarea, { target: { value: '临时需要紧急处理家里快递签收电话' } });
    expect(stopBtn.disabled).toBe(true);

    // 推进 59 秒 -> 仍禁用
    act(() => {
      vi.advanceTimersByTime(59_000);
    });
    expect(stopBtn.disabled).toBe(true);

    // 再推进 1 秒满 60 秒 -> 可提交
    act(() => {
      vi.advanceTimersByTime(1_000);
    });
    expect(stopBtn.disabled).toBe(false);

    // 把字数删短于 12 字 -> 重新禁用
    fireEvent.change(textarea, { target: { value: '临时有事' } });
    expect(stopBtn.disabled).toBe(true);

    // 补满 12 字后点击提交
    fireEvent.change(textarea, { target: { value: '临时需要紧急处理家里快递签收电话' } });
    expect(stopBtn.disabled).toBe(false);

    await act(async () => {
      fireEvent.click(stopBtn);
    });

    expect(onConfirmUnlock).toHaveBeenCalledWith({
      method: 'cooldown_reason',
      reason: '临时需要紧急处理家里快递签收电话',
      waitedMs: 60_000,
      stopFocusAfterUnlock: true,
      saveFocus: true,
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('长按 5 秒模式中途松手会清零，连续按住满 5 秒自动触发解锁', async () => {
    const onClose = vi.fn();
    const onConfirmUnlock = vi.fn(async (): Promise<FocusLockUnlockResult> => ({
      ok: true,
      snapshot: createInactiveFocusLockSnapshot(),
    }));

    render(
      <FocusLockUnlockModal
        open
        lockSnapshot={buildSnapshot({ emergencyUnlockMode: 'hold_5s', holdSeconds: 5 })}
        onClose={onClose}
        onConfirmUnlock={onConfirmUnlock}
      />,
    );

    const holdBtn = screen.getByTestId('focus-unlock-hold-btn');

    // 按住 2.5 秒后松手 -> 不触发
    act(() => {
      fireEvent.pointerDown(holdBtn);
      vi.advanceTimersByTime(2500);
      fireEvent.pointerUp(holdBtn);
    });
    expect(onConfirmUnlock).not.toHaveBeenCalled();

    // 重新持续按住 5.1 秒 -> 触发解锁
    await act(async () => {
      fireEvent.pointerDown(holdBtn);
      vi.advanceTimersByTime(5100);
    });

    expect(onConfirmUnlock).toHaveBeenCalledWith(expect.objectContaining({
      method: 'hold_5s',
      stopFocusAfterUnlock: true,
      saveFocus: true,
    }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

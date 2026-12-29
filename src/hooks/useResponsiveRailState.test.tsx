import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useResponsiveRailState } from './useResponsiveRailState';

describe('useResponsiveRailState', () => {
  it('supports uncontrolled default open/closed and evaluates function initializer only once', () => {
    const init = vi.fn(() => false);
    const { result, rerender } = renderHook(
      ({ isNarrow }) => useResponsiveRailState({ isNarrow, defaultWideOpen: init }),
      { initialProps: { isNarrow: false } },
    );

    expect(init).toHaveBeenCalledTimes(1);
    expect(result.current.open).toBe(false);
    expect(result.current.wideOpen).toBe(false);
    expect(result.current.narrowOpen).toBe(false);

    act(() => {
      result.current.toggle();
    });
    expect(result.current.open).toBe(true);
    expect(result.current.wideOpen).toBe(true);

    rerender({ isNarrow: false });
    expect(init).toHaveBeenCalledTimes(1);
  });

  it('auto-collapses on wide->narrow, preserves wide open preference, and never fires onWideOpenChange while narrow', () => {
    const onWideOpenChange = vi.fn();
    const { result, rerender } = renderHook(
      ({ isNarrow }) => useResponsiveRailState({
        isNarrow,
        defaultWideOpen: true,
        onWideOpenChange,
      }),
      { initialProps: { isNarrow: false } },
    );

    expect(result.current.open).toBe(true);

    // 宽 -> 窄：自动折叠，不触发宽屏偏好变更回调
    rerender({ isNarrow: true });
    expect(result.current.open).toBe(false);
    expect(result.current.wideOpen).toBe(true);
    expect(result.current.narrowOpen).toBe(false);
    expect(onWideOpenChange).not.toHaveBeenCalled();

    // 窄屏手动展开 -> 仍在窄屏内重渲染 -> 不被误关，且不触发 onWideOpenChange
    act(() => {
      result.current.setOpen(true);
    });
    expect(result.current.open).toBe(true);
    expect(result.current.narrowOpen).toBe(true);
    rerender({ isNarrow: true });
    expect(result.current.open).toBe(true);
    expect(onWideOpenChange).not.toHaveBeenCalled();

    // closeNarrow 只关窄屏临时抽屉，不动宽屏偏好
    act(() => {
      result.current.closeNarrow();
    });
    expect(result.current.open).toBe(false);
    expect(result.current.wideOpen).toBe(true);
    expect(onWideOpenChange).not.toHaveBeenCalled();

    // 窄屏手动展开后再拉回宽屏：按宽屏原本开着的状态恢复，且 narrowOpen 重置为 false
    act(() => {
      result.current.setOpen(true);
    });
    rerender({ isNarrow: false });
    expect(result.current.open).toBe(true);
    expect(result.current.narrowOpen).toBe(false);
    expect(onWideOpenChange).not.toHaveBeenCalled();
  });

  it('keeps wide collapsed preference across narrow round-trip and respects narrow manual expand', () => {
    const onWideOpenChange = vi.fn();
    const { result, rerender } = renderHook(
      ({ isNarrow }) => useResponsiveRailState({
        isNarrow,
        defaultWideOpen: true,
        onWideOpenChange,
      }),
      { initialProps: { isNarrow: false } },
    );

    // 用户在宽屏主动收起
    act(() => {
      result.current.setOpen(false);
    });
    expect(result.current.open).toBe(false);
    expect(onWideOpenChange).toHaveBeenCalledTimes(1);
    expect(onWideOpenChange).toHaveBeenLastCalledWith(false);

    // 缩窄后在窄屏手动打开抽屉，再拉回宽屏 -> 必须保持宽屏原本收起态
    rerender({ isNarrow: true });
    act(() => {
      result.current.toggle();
    });
    expect(result.current.open).toBe(true);
    expect(onWideOpenChange).toHaveBeenCalledTimes(1);

    rerender({ isNarrow: false });
    expect(result.current.open).toBe(false);
    expect(result.current.narrowOpen).toBe(false);
    expect(onWideOpenChange).toHaveBeenCalledTimes(1);
  });

  it('supports controlled wideOpen without double-firing onWideOpenChange when unchanged', () => {
    const onWideOpenChange = vi.fn();
    const { result, rerender } = renderHook(
      ({ isNarrow, wideOpen }) => useResponsiveRailState({
        isNarrow,
        wideOpen,
        onWideOpenChange,
      }),
      { initialProps: { isNarrow: false, wideOpen: true } },
    );

    act(() => {
      result.current.setOpen(true);
    });
    expect(onWideOpenChange).not.toHaveBeenCalled();

    act(() => {
      result.current.setOpen(false);
    });
    expect(onWideOpenChange).toHaveBeenCalledTimes(1);
    expect(onWideOpenChange).toHaveBeenLastCalledWith(false);

    rerender({ isNarrow: false, wideOpen: false });
    expect(result.current.open).toBe(false);

    rerender({ isNarrow: true, wideOpen: false });
    act(() => {
      result.current.setOpen(true);
    });
    expect(result.current.open).toBe(true);
    expect(result.current.wideOpen).toBe(false);
    expect(onWideOpenChange).toHaveBeenCalledTimes(1);

    rerender({ isNarrow: false, wideOpen: false });
    expect(result.current.open).toBe(false);
  });
});

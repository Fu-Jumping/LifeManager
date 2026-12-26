import { afterEach, describe, expect, it, vi } from 'vitest';
import { message } from 'antd';
import {
  registerGlobalToastHandler,
  showGlobalToast,
} from './globalToast';

describe('globalToast', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('queues pre-mount toasts without calling static antd message.open and flushes in FIFO order upon registration', () => {
    const messageOpenSpy = vi.spyOn(message, 'open').mockImplementation((() => {
      return {
        then: (onfulfilled?: (() => void) | null) => Promise.resolve(onfulfilled?.()),
      };
    }) as unknown as typeof message.open);

    showGlobalToast({
      type: 'success',
      content: '第一条预挂载提示',
      duration: 1.5,
    });
    showGlobalToast({
      type: 'info',
      content: '第二条预挂载提示',
      duration: 2,
    });

    expect(messageOpenSpy).not.toHaveBeenCalled();

    const handler = vi.fn();
    const dispose = registerGlobalToastHandler(handler);

    expect(handler).toHaveBeenNthCalledWith(1, {
      type: 'success',
      content: '第一条预挂载提示',
      duration: 1.5,
    });
    expect(handler).toHaveBeenNthCalledWith(2, {
      type: 'info',
      content: '第二条预挂载提示',
      duration: 2,
    });
    expect(messageOpenSpy).not.toHaveBeenCalled();

    dispose();
  });

  it('prefers the registered app-level handler over the static fallback', () => {
    const messageOpenSpy = vi.spyOn(message, 'open').mockImplementation((() => {
      return {
        then: (onfulfilled?: (() => void) | null) => Promise.resolve(onfulfilled?.()),
      };
    }) as unknown as typeof message.open);
    const handler = vi.fn();
    const dispose = registerGlobalToastHandler(handler);

    showGlobalToast({
      type: 'success',
      content: '任务候选已写入任务管理',
      duration: 1.5,
    });

    expect(handler).toHaveBeenCalledWith({
      type: 'success',
      content: '任务候选已写入任务管理',
      duration: 1.5,
    });
    expect(messageOpenSpy).not.toHaveBeenCalled();

    dispose();
  });
});

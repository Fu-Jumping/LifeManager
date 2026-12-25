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

  it('falls back to the static antd message API when no app handler is registered', () => {
    const messageOpenSpy = vi.spyOn(message, 'open').mockImplementation((() => {
      return {
        then: (onfulfilled?: (() => void) | null) => Promise.resolve(onfulfilled?.()),
      };
    }) as unknown as typeof message.open);

    showGlobalToast({
      type: 'success',
      content: '任务候选已写入任务管理',
      duration: 1.5,
    });

    expect(messageOpenSpy).toHaveBeenCalledWith({
      type: 'success',
      content: '任务候选已写入任务管理',
      duration: 1.5,
    });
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

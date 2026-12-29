// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AI_STREAM_DELTA_CHANNEL,
  createAIStreamBridge,
  resetAIStreamBridgeForTests,
  sendAIStreamDelta,
  setupAIStreamBridge,
  type AIStreamDeltaKind,
} from './streamBridge';

const createWindowMock = () => {
  const send = vi.fn();
  return {
    isDestroyed: vi.fn(() => false),
    webContents: {
      isDestroyed: vi.fn(() => false),
      send,
    },
    send,
  };
};

describe('AI stream bridge', () => {
  beforeEach(() => {
    resetAIStreamBridgeForTests();
  });

  it('sends runId-correlated delta payloads on the shared channel', () => {
    const windowMock = createWindowMock();
    const bridge = createAIStreamBridge({
      getWindow: () => windowMock,
      now: () => '2026-10-17T00:00:00.000Z',
    });

    bridge.send('run-1', { kind: 'text-delta', payload: '你好' });

    expect(windowMock.send).toHaveBeenCalledWith(AI_STREAM_DELTA_CHANNEL, {
      runId: 'run-1',
      kind: 'text-delta',
      payload: '你好',
      at: '2026-10-17T00:00:00.000Z',
    });
  });

  it('drops events silently when the window is missing or destroyed', () => {
    const bridge = createAIStreamBridge({ getWindow: () => null });
    expect(() => bridge.send('run-1', { kind: 'status', payload: 'x' })).not.toThrow();

    const destroyedWindow = { ...createWindowMock(), isDestroyed: vi.fn(() => true) };
    const bridge2 = createAIStreamBridge({ getWindow: () => destroyedWindow });
    expect(() => bridge2.send('run-1', { kind: 'status', payload: 'x' })).not.toThrow();
    expect(destroyedWindow.webContents.send).not.toHaveBeenCalled();

    const destroyedContents = createWindowMock();
    destroyedContents.webContents.isDestroyed = vi.fn(() => true);
    const bridge3 = createAIStreamBridge({ getWindow: () => destroyedContents });
    expect(() => bridge3.send('run-1', { kind: 'status', payload: 'x' })).not.toThrow();
    expect(destroyedContents.webContents.send).not.toHaveBeenCalled();
  });

  it('skips empty runIds and survives send failures', () => {
    const windowMock = createWindowMock();
    const throwingSend = vi.fn(() => {
      throw new Error('send failed');
    });
    windowMock.webContents.send = throwingSend;
    const bridge = createAIStreamBridge({ getWindow: () => windowMock });

    expect(() => bridge.send('  ', { kind: 'done', payload: '' })).not.toThrow();
    expect(() => bridge.send('run-1', { kind: 'error', payload: 'boom' })).not.toThrow();
    // 空-runId 未达发送层；失败只发生在推送尝试内（不向上传播）。
    expect(throwingSend).toHaveBeenCalledTimes(1);
  });

  it('is a safe no-op before setup and forwards after setup', () => {
    expect(() => sendAIStreamDelta('run-1', { kind: 'status', payload: 'x' })).not.toThrow();

    const windowMock = createWindowMock();
    setupAIStreamBridge({ getWindow: () => windowMock });
    sendAIStreamDelta('run-2', { kind: 'reasoning-delta', payload: '思考' });

    expect(windowMock.send).toHaveBeenCalledTimes(1);
    expect(windowMock.send.mock.calls[0][1]).toMatchObject({
      runId: 'run-2',
      kind: 'reasoning-delta',
      payload: '思考',
    });
  });

  it('forwards agent runtime stream event kinds alongside existing legacy kinds', () => {
    const windowMock = createWindowMock();
    const bridge = createAIStreamBridge({
      getWindow: () => windowMock,
      now: () => '2026-12-10T00:00:00.000Z',
    });

    const kinds: AIStreamDeltaKind[] = [
      'text-delta',
      'reasoning-delta',
      'status',
      'reset',
      'replace-final-reply',
      'tool-call-start',
      'tool-call-result',
      'skill-loaded',
      'proposal-created',
      'ui-artifact-open',
      'ui-state-snapshot',
      'ui-state-delta',
      'done',
      'error',
    ];

    kinds.forEach((kind, index) => {
      bridge.send('run-agent', { kind, payload: `payload-${index}` });
    });

    expect(windowMock.send).toHaveBeenCalledTimes(kinds.length);
    kinds.forEach((kind, index) => {
      expect(windowMock.send.mock.calls[index]).toEqual([
        AI_STREAM_DELTA_CHANNEL,
        {
          runId: 'run-agent',
          kind,
          payload: `payload-${index}`,
          at: '2026-12-10T00:00:00.000Z',
        },
      ]);
    });
  });

  it('passes optional stepIndex and blocks late replace-final-reply after done/error until reset (RC-3)', () => {
    const windowMock = createWindowMock();
    const bridge = createAIStreamBridge({
      getWindow: () => windowMock,
      now: () => '2026-12-22T00:00:00.000Z',
    });

    bridge.send('run-replace', {
      kind: 'replace-final-reply',
      payload: '纠偏后的最终正文',
      stepIndex: 2,
    });
    expect(windowMock.send).toHaveBeenLastCalledWith(AI_STREAM_DELTA_CHANNEL, {
      runId: 'run-replace',
      kind: 'replace-final-reply',
      payload: '纠偏后的最终正文',
      at: '2026-12-22T00:00:00.000Z',
      stepIndex: 2,
    });

    bridge.send('run-replace', { kind: 'done', payload: '' });
    const countAfterDone = windowMock.send.mock.calls.length;
    bridge.send('run-replace', { kind: 'replace-final-reply', payload: '迟到覆盖' });
    bridge.send('run-replace', { kind: 'tool-call-start', payload: '{}' });
    bridge.send('run-replace', { kind: 'tool-call-result', payload: '{}' });
    bridge.send('run-replace', { kind: 'status', payload: '迟到状态' });
    expect(windowMock.send).toHaveBeenCalledTimes(countAfterDone);

    bridge.send('run-replace', { kind: 'reset', payload: '' });
    bridge.send('run-replace', { kind: 'replace-final-reply', payload: '重置后覆盖', stepIndex: 3 });
    expect(windowMock.send).toHaveBeenLastCalledWith(AI_STREAM_DELTA_CHANNEL, {
      runId: 'run-replace',
      kind: 'replace-final-reply',
      payload: '重置后覆盖',
      at: '2026-12-22T00:00:00.000Z',
      stepIndex: 3,
    });

    bridge.send('run-replace', { kind: 'error', payload: '失败' });
    const countAfterError = windowMock.send.mock.calls.length;
    bridge.send('run-replace', { kind: 'replace-final-reply', payload: '错误后迟到覆盖' });
    expect(windowMock.send).toHaveBeenCalledTimes(countAfterError);
  });
});

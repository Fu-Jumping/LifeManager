// electron/ai/streamBridge.ts
// 主进程 → 渲染进程的 runId 关联 delta 通道（真流式上屏的推送半边）。
//
// 设计要点（计划 §8.3 步骤 4）：
// - 「尽力推送」语义：窗口未就绪 / 已销毁 / 无订阅者时静默丢弃，
//   不影响整段返回兜底（事件丢失只损失实时性，不损失正确性）。
// - 通道名与事件形状与渲染进程合同 src/types/aiStream.ts 对齐。

/** 与 preload aiStreamSubscribe / 渲染进程 AIChatStreamEvent 共享的通道名。 */
export const AI_STREAM_DELTA_CHANNEL = 'ai:stream-delta';

export type AIStreamDeltaKind =
  | 'text-delta'
  | 'reasoning-delta'
  | 'status'
  | 'reset'
  | 'replace-final-reply'
  | 'done'
  | 'error'
  | 'tool-call-start'
  | 'tool-call-result'
  | 'skill-loaded'
  | 'proposal-created'
  | 'ui-artifact-open'
  | 'ui-state-snapshot'
  | 'ui-state-delta';

export interface AIStreamDeltaPayload {
  runId: string;
  kind: AIStreamDeltaKind;
  /** 增量片段或状态文案；done/error/reset 时为空串或错误信息。 */
  payload: string;
  at: string;
  /** 可选：产生该流事件的多步循环步序（便于前后端对账与排障）。 */
  stepIndex?: number;
}

export interface AIStreamBridgeSendInput {
  kind: AIStreamDeltaKind;
  payload: string;
  stepIndex?: number;
}

/** 渲染窗口的最小形状（避免测试里引入完整 BrowserWindow 依赖）。 */
export interface AIStreamTargetWindow {
  isDestroyed: () => boolean;
  webContents: {
    isDestroyed: () => boolean;
    send: (channel: string, payload: AIStreamDeltaPayload) => void;
  };
}

export interface AIStreamBridge {
  send: (runId: string, input: AIStreamBridgeSendInput) => void;
  clearSettledRun: (runId: string) => void;
}

export interface AIStreamBridgeDeps {
  /** 主窗口读取器（每次发送时取，避免缓存已销毁实例）。 */
  getWindow?: () => AIStreamTargetWindow | null;
  now?: () => string;
}

const MAX_SETTLED_RUN_IDS = 512;

export const createAIStreamBridge = (deps: AIStreamBridgeDeps = {}): AIStreamBridge => {
  const now = deps.now ?? (() => new Date().toISOString());
  const settledRunIds = new Set<string>();

  const markSettled = (runId: string) => {
    settledRunIds.add(runId);
    if (settledRunIds.size > MAX_SETTLED_RUN_IDS) {
      const oldest = settledRunIds.values().next().value;
      if (oldest !== undefined) {
        settledRunIds.delete(oldest);
      }
    }
  };

  return {
    clearSettledRun: (runId: string) => {
      const normalizedRunId = typeof runId === 'string' ? runId.trim() : '';
      if (normalizedRunId) {
        settledRunIds.delete(normalizedRunId);
      }
    },
    send: (runId, input) => {
      const normalizedRunId = typeof runId === 'string' ? runId.trim() : '';
      if (!normalizedRunId) {
        return;
      }

      if (input.kind === 'reset') {
        settledRunIds.delete(normalizedRunId);
      } else if (
        settledRunIds.has(normalizedRunId)
        && (
          input.kind === 'text-delta'
          || input.kind === 'reasoning-delta'
          || input.kind === 'replace-final-reply'
          || input.kind === 'tool-call-start'
          || input.kind === 'tool-call-result'
          || input.kind === 'status'
        )
      ) {
        return;
      }

      if (input.kind === 'done' || input.kind === 'error') {
        markSettled(normalizedRunId);
      }

      let targetWindow: AIStreamTargetWindow | null = null;
      try {
        targetWindow = deps.getWindow?.() ?? null;
      } catch {
        // 窗口读取失败按无订阅者处理（整段返回兜底）。
        return;
      }

      if (!targetWindow || targetWindow.isDestroyed()) {
        return;
      }

      const contents = targetWindow.webContents;
      if (!contents || contents.isDestroyed()) {
        return;
      }

      try {
        contents.send(AI_STREAM_DELTA_CHANNEL, {
          runId: normalizedRunId,
          kind: input.kind,
          payload: input.payload,
          at: now(),
          ...(typeof input.stepIndex === 'number' && Number.isFinite(input.stepIndex)
            ? { stepIndex: input.stepIndex }
            : {}),
        });
      } catch {
        // 推送失败静默丢弃：整段返回兜底保证正确性。
      }
    },
  };
};

let defaultBridge: AIStreamBridge | null = null;

/** main.ts 启动时装配默认桥（绑定主窗口读取器）。 */
export const setupAIStreamBridge = (deps: AIStreamBridgeDeps): void => {
  defaultBridge = createAIStreamBridge(deps);
};

export const getAIStreamBridge = (): AIStreamBridge | null => defaultBridge;

/** 模块级便捷入口：未装配时为安全 no-op（尽力推送语义）。 */
export const sendAIStreamDelta = (runId: string, input: AIStreamBridgeSendInput): void => {
  defaultBridge?.send(runId, input);
};

/** 在同 runId 重启/审批恢复（如版本冲突刷新后重试）前清理已结算标记，避免后续正文被永久吞掉。 */
export const clearAIStreamSettledRun = (runId: string): void => {
  defaultBridge?.clearSettledRun(runId);
};

export const resetAIStreamBridgeForTests = (): void => {
  defaultBridge = null;
};

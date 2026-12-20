export interface ActiveTaskDragPayload {
  taskId: string;
  duration: number;
  title: string;
}

let activeTaskDragPayload: ActiveTaskDragPayload | null = null;

/**
 * 在应用内拖拽任务时共享当前载荷：
 * Chromium/Electron 在 dragover 阶段会屏蔽 dataTransfer.getData()，导致幽灵预览永远回退成“任务 / 45m”。
 */
export const setActiveTaskDragPayload = (payload: ActiveTaskDragPayload | null): void => {
  activeTaskDragPayload = payload;
};

export const getActiveTaskDragPayload = (): ActiveTaskDragPayload | null => activeTaskDragPayload;

export const clearActiveTaskDragPayload = (): void => {
  activeTaskDragPayload = null;
};

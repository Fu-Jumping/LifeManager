import { createCalendarWriteTools } from './domains/calendar';
import { createFocusWriteTools } from './domains/focus';
import { createHabitWriteTools } from './domains/habits';
import { createJournalWriteTools } from './domains/journals';
import { createProgressWriteTools } from './domains/progress';
import { createSettingsWriteTools } from './domains/settings';
import { createSleepWriteTools } from './domains/sleep';
import { createTaskBatchWriteTools } from './domains/taskBatch';
import { createTaskWriteTools } from './domains/tasks';
import { createWellnessWriteTools } from './domains/wellness';
import type { AgentRegisteredTool } from './toolContract';
import { createDbWriteToolFactory, type WriteToolsDeps } from './toolMiddleware';

export type { WriteToolsDeps };

/**
 * 统一装配全部 DB 写入工具（按领域拆分于 `domains/*`，共享 `toolMiddleware` 治理管道与强类型撤销契约）。
 */
export const createWriteTools = (deps: WriteToolsDeps): AgentRegisteredTool[] => {
  const factory = createDbWriteToolFactory(deps);
  return [
    ...createTaskWriteTools(factory),
    ...createTaskBatchWriteTools(factory),
    ...createSleepWriteTools(factory),
    ...createWellnessWriteTools(factory),
    ...createHabitWriteTools(factory),
    ...createFocusWriteTools(factory),
    ...createJournalWriteTools(factory),
    ...createCalendarWriteTools(factory),
    ...createProgressWriteTools(factory),
    ...createSettingsWriteTools(factory),
  ];
};

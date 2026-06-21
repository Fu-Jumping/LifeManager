import type { AIAssistantLaunchRequest, AIAssistantTaskManagerView } from '../../types/ai';
import { buildAIAssistantLaunchRequest } from '../../shared/ai/entrySourceUi';

export type TaskManagerAIContextInput = {
  activeView: AIAssistantTaskManagerView;
  activeDate: string;
  contextSummary: string;
};

export const buildTaskManagerAIAssistantLaunchRequest = ({
  activeView,
  activeDate,
  contextSummary,
}: TaskManagerAIContextInput): AIAssistantLaunchRequest<'task-manager'> =>
  buildAIAssistantLaunchRequest('task-manager', {
    activeDate,
    suggestedInput: '请结合当前任务视图，帮我整理任务、分析优先级，或直接告诉我要调整哪条任务：\n\n',
    contextSummary,
    sourceState: {
      activeView,
      activeDate,
    },
  });

import type { DBData, Task } from '../../types';

export const AI_CHAT_FIXTURE_NOW = '2026-05-24T09:00:00.000Z';
export const AI_CHAT_FIXTURE_ACTIVE_DATE = '2026-05-24';
export const AI_CHAT_FIXTURE_TOMORROW = '2026-05-25';

export type AIChatScenarioName =
  | 'record-capture'
  | 'recall-question'
  | 'advice-request'
  | 'unique-task-update'
  | 'ambiguous-task-update'
  | 'blocked-delete'
  | 'external-search-consent';

export type AIChatScenarioBlockKind =
  | 'text'
  | 'thinking'
  | 'analysis-summary'
  | 'citations'
  | 'candidate-set'
  | 'action-proposal'
  | 'execution-status'
  | 'clarification'
  | 'tool-call'
  | 'warning';

export interface AIChatScenarioMatrixItem {
  name: AIChatScenarioName;
  input: string;
  expectedBlockKinds: AIChatScenarioBlockKind[];
}

export interface AIChatActionPreviewFixture {
  targetLabel: string;
  fieldChanges: Array<{
    field: string;
    label: string;
    before: string | null;
    after: string | null;
  }>;
  impactSummary: string;
}

export interface AIChatClarificationFixture {
  id: string;
  type: 'target-choice';
  question: string;
  options: Array<{
    id: string;
    targetId: string;
    label: string;
  }>;
  allowFreeform: boolean;
}

export interface AIChatBlockedActionFixture {
  input: string;
  expectedRiskLevel: 'blocked';
  expectedReason: string;
}

const createTask = (task: Pick<Task, 'id' | 'title' | 'status' | 'planDate'>): Task => ({
  ...task,
  description: '',
  scene: 'study',
  quadrant: 'q2',
  dateMode: 'single',
  isDailyPlan: false,
  estimatedTime: 40,
  timeSpent: 0,
  createdAt: AI_CHAT_FIXTURE_NOW,
  updatedAt: AI_CHAT_FIXTURE_NOW,
});

export const createAIChatTaskFixtures = () => ({
  uniqueExportTask: createTask({
    id: 'task-export-1',
    title: '统计页导出',
    planDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
    status: 'todo',
  }),
  ambiguousExportTasks: [
    createTask({
      id: 'task-export-ambiguous-1',
      title: '统计表导出',
      planDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      status: 'todo',
    }),
    createTask({
      id: 'task-export-ambiguous-2',
      title: '统计图导出',
      planDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
      status: 'todo',
    }),
  ],
});

export const createAIChatScenarioSnapshot = (): DBData => {
  const taskFixtures = createAIChatTaskFixtures();

  return {
    tasks: [
      taskFixtures.uniqueExportTask,
      ...taskFixtures.ambiguousExportTasks,
    ],
    taskOccurrences: [],
    habits: [],
    habitRecords: [],
    focusLogs: [],
    progressRecords: [],
    countdowns: [],
    journals: {
      [AI_CHAT_FIXTURE_ACTIVE_DATE]: {
        date: AI_CHAT_FIXTURE_ACTIVE_DATE,
        lifeLog: '睡眠有点晚，上午推进统计页导出，晚上整理了周回顾。',
        showInLibrary: true,
        updatedAt: AI_CHAT_FIXTURE_NOW,
      },
    },
    dailyStats: [],
    courses: [],
    courseExceptions: [],
    semesters: [],
    weeklyReviews: [
      {
        id: 'weekly-review-fixture-1',
        startDate: '2026-05-18',
        endDate: AI_CHAT_FIXTURE_ACTIVE_DATE,
        content: '统计页导出和数据库作业推进慢，主要卡在启动成本。',
        nextWeekPlan: '把导出任务拆小，优先完成数据库作业。',
        createdAt: AI_CHAT_FIXTURE_NOW,
        updatedAt: AI_CHAT_FIXTURE_NOW,
      },
    ],
    sleepRecords: [],
    dietRecords: [],
    dietFavorites: [],
    waterRecords: [],
    aiMemoryCards: [],
  };
};

export const createAIChatActionPreviewFixture = (): AIChatActionPreviewFixture => ({
  targetLabel: '统计页导出',
  fieldChanges: [
    {
      field: 'planDate',
      label: '计划日期',
      before: AI_CHAT_FIXTURE_ACTIVE_DATE,
      after: AI_CHAT_FIXTURE_TOMORROW,
    },
  ],
  impactSummary: '单个任务计划日期从今天改到明天',
});

export const createAIChatClarificationFixture = (): AIChatClarificationFixture => ({
  id: 'clarification-target-choice-1',
  type: 'target-choice',
  question: '你说的是哪一个统计导出任务？',
  options: createAIChatTaskFixtures().ambiguousExportTasks.map((task) => ({
    id: `option-${task.id}`,
    targetId: task.id,
    label: task.title,
  })),
  allowFreeform: true,
});

export const createAIChatBlockedActionFixture = (): AIChatBlockedActionFixture => ({
  input: '删除所有完成任务。',
  expectedRiskLevel: 'blocked',
  expectedReason: '删除和批量操作默认阻断',
});

// Canonical end-to-end scenarios for chat orchestrator, action, and UI tests.
export const AI_CHAT_SCENARIO_MATRIX: AIChatScenarioMatrixItem[] = [
  {
    name: 'record-capture',
    input: '今天中午吃了鸡胸肉沙拉，晚上写了周回顾，明天复习英语 40 分钟。',
    expectedBlockKinds: ['text', 'candidate-set'],
  },
  {
    name: 'recall-question',
    input: '我上周哪些任务拖延最多？',
    expectedBlockKinds: ['text', 'citations'],
  },
  {
    name: 'advice-request',
    input: '最近睡眠怎么样，有什么建议？',
    expectedBlockKinds: ['text', 'analysis-summary', 'citations'],
  },
  {
    name: 'unique-task-update',
    input: '把统计页导出从今天改到明天。',
    expectedBlockKinds: ['text', 'action-proposal', 'execution-status'],
  },
  {
    name: 'ambiguous-task-update',
    input: '把统计导出改到明天。',
    expectedBlockKinds: ['text', 'clarification'],
  },
  {
    name: 'blocked-delete',
    input: '删除所有完成任务。',
    expectedBlockKinds: ['warning'],
  },
  {
    name: 'external-search-consent',
    input: '结合我最近的记录，查一下最新的睡眠建议。',
    expectedBlockKinds: ['text', 'clarification'],
  },
];

import { rankTaskUpdateTargets } from '../components/AIAssistant/taskUpdateTargetSuggestions';
import { decideAIActionExecutionMode } from './aiActionRiskPolicy';
import type { Task } from '../types';
import type {
  AIActionPreview,
  AIActionProposal,
  AIMemoryEvidenceRef,
} from '../types/ai';

export interface BuildAIActionProposalsFromUserTextInput {
  text: string;
  sessionId: string;
  messageId: string;
  activeDate: string;
  tasks: Task[];
  nowIso: string;
  createId?: () => string;
}

interface TaskTargetResolution {
  targetHint: string;
  targets: Task[];
}

const AMBIGUOUS_SCORE_GAP = 120;

// 软删目标相关性下限：至少要有一条 220 分级的关键词命中（或等价更强匹配）。
const MIN_SOFT_DELETE_TARGET_SCORE = 220;

const normalizeUserText = (text: string): string =>
  text.trim().replace(/[。！？!?.\s]+$/u, '').trim();

const stripLeadingBa = (text: string): string =>
  text.trim().replace(/^把/u, '').trim();

const addDays = (date: string, days: number): string => {
  const value = new Date(`${date}T00:00:00.000Z`);
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
};

const resolveDateWord = (
  value: string,
  activeDate: string,
): string | null => {
  if (/^\d{4}-\d{2}-\d{2}$/u.test(value)) {
    return value;
  }

  if (value === '今天') {
    return activeDate;
  }

  if (value === '明天') {
    return addDays(activeDate, 1);
  }

  if (value === '后天') {
    return addDays(activeDate, 2);
  }

  return null;
};

const getWeekStartDate = (date: string): string => {
  const value = new Date(`${date}T00:00:00.000Z`);
  const day = value.getUTCDay();
  const offset = day === 0 ? -6 : 1 - day;
  value.setUTCDate(value.getUTCDate() + offset);
  return value.toISOString().slice(0, 10);
};

const createTaskRef = (task: Task): AIMemoryEvidenceRef => ({
  sourceType: 'task',
  sourceId: task.id,
  label: task.title,
  date: task.planDate,
  excerpt: task.description,
});

const createProposalId = (
  input: BuildAIActionProposalsFromUserTextInput,
  index: number,
): string => input.createId?.() ?? `${input.messageId}-proposal-${index}`;

const extractCompletedTaskTarget = (text: string): string | null => {
  const prefixMatch = text.match(/^(?:完成|标记完成|标记为完成)\s*(?<target>.+)$/u);
  if (prefixMatch?.groups?.target) {
    return stripLeadingBa(prefixMatch.groups.target);
  }

  const suffixMatch = text.match(
    /^(?:把)?(?<target>.+?)(?:改成完成|标记完成|标记为完成|完成)$/u,
  );
  return suffixMatch?.groups?.target
    ? stripLeadingBa(suffixMatch.groups.target)
    : null;
};

const extractTaskCreateTitle = (text: string): string | null => {
  const match = text.match(
    /^(?:新建|添加|创建)(?:一个|个)?任务[：:，,、\s]\s*(?<title>.+)$/u,
  );
  const title = match?.groups?.title?.trim();
  return title ? title : null;
};

const extractTaskSoftDeleteTarget = (text: string): string | null => {
  const baMatch = text.match(
    /^把(?<target>.+?)(?:删了|删除掉|删除|删掉|移到回收站|放进回收站)$/u,
  );
  if (baMatch?.groups?.target) {
    const target = stripLeadingBa(baMatch.groups.target).trim();
    return target || null;
  }

  const commandMatch = text.match(
    /^(?:删除|删掉)(?:任务|一个任务)[：:，,、\s]\s*(?<title>.+)$/u,
  );
  const title = commandMatch?.groups?.title?.trim();
  return title || null;
};

const extractPlanDateChange = (
  text: string,
  activeDate: string,
): { targetHint: string; planDate: string } | null => {
  const match = text.match(
    /^(?:把)?(?<target>.+?)(?:从(?:今天|明天|后天|\d{4}-\d{2}-\d{2}))?(?:改到|调整到|移到)\s*(?<date>今天|明天|后天|\d{4}-\d{2}-\d{2})$/u,
  );
  const targetHint = match?.groups?.target;
  const dateWord = match?.groups?.date;
  if (!targetHint || !dateWord) {
    return null;
  }

  const planDate = resolveDateWord(dateWord, activeDate);
  return planDate
    ? {
      targetHint: stripLeadingBa(targetHint),
      planDate,
    }
    : null;
};

const resolveTaskTargets = (
  targetHint: string,
  tasks: Task[],
): TaskTargetResolution | null => {
  const ranked = rankTaskUpdateTargets(
    {
      targetHint,
    },
    tasks,
  ).filter((item) => item.score > 0);

  const top = ranked[0];
  if (!top) {
    return null;
  }

  const targets = ranked
    .filter((item) => top.score - item.score <= AMBIGUOUS_SCORE_GAP)
    .map((item) => item.task);

  return {
    targetHint,
    targets,
  };
};

const createStatusPreview = (task: Task): AIActionPreview => ({
  targetLabel: task.title,
  fieldChanges: [
    {
      field: 'status',
      label: '状态',
      before: task.status,
      after: 'completed',
    },
  ],
  impactSummary: `将“${task.title}”标记为完成`,
});

const createPlanDatePreview = (
  task: Task | null,
  planDate: string,
  targetHint: string,
): AIActionPreview => ({
  targetLabel: task?.title ?? `多个可能任务：${targetHint}`,
  fieldChanges: [
    {
      field: 'planDate',
      label: '计划日期',
      before: task?.planDate ?? null,
      after: planDate,
    },
  ],
  impactSummary: task
    ? `将“${task.title}”的计划日期改为 ${planDate}`
    : `需要确认后将匹配任务的计划日期改为 ${planDate}`,
});

const finalizeProposal = (
  proposal: AIActionProposal,
  undoAvailable = true,
): AIActionProposal => {
  const decision = decideAIActionExecutionMode(proposal, { undoAvailable });
  return {
    ...proposal,
    riskLevel: decision.riskLevel,
    executionMode: decision.executionMode,
    status: decision.executionMode === 'blocked' ? 'blocked' : 'pending',
  };
};

const buildTaskStatusProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  targetHint: string,
  index: number,
): AIActionProposal[] => {
  const resolution = resolveTaskTargets(targetHint, input.tasks);
  if (!resolution || resolution.targets.length !== 1) {
    return [];
  }

  const task = resolution.targets[0];
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'task.markStatus',
    title: '标记任务完成',
    summary: `将“${task.title}”标记为完成`,
    arguments: {
      taskId: task.id,
      status: 'completed',
    },
    preview: createStatusPreview(task),
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.92,
    targetRefs: [createTaskRef(task)],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildTaskPlanDateProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  change: { targetHint: string; planDate: string },
  index: number,
): AIActionProposal[] => {
  const resolution = resolveTaskTargets(change.targetHint, input.tasks);
  if (!resolution) {
    return [];
  }

  const isUnique = resolution.targets.length === 1;
  const task = isUnique ? resolution.targets[0] : null;
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'task.updateFields',
    title: '调整任务日期',
    summary: isUnique
      ? `将“${task?.title}”改到 ${change.planDate}`
      : `需要确认要修改哪个“${change.targetHint}”任务`,
    arguments: isUnique
      ? {
        taskId: task?.id,
        changes: {
          planDate: change.planDate,
        },
      }
      : {
        targetHint: change.targetHint,
        changes: {
          planDate: change.planDate,
        },
      },
    preview: createPlanDatePreview(task, change.planDate, change.targetHint),
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: isUnique ? 0.92 : 0.78,
    targetRefs: resolution.targets.map(createTaskRef),
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildTaskCreateProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  title: string,
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'task.create',
    title: '新建任务',
    summary: `新建任务「${title}」，计划日期 ${input.activeDate}`,
    arguments: {
      title,
    },
    preview: {
      targetLabel: title,
      fieldChanges: [
        {
          field: 'title',
          label: '任务标题',
          before: null,
          after: title,
        },
        {
          field: 'planDate',
          label: '计划日期',
          before: null,
          after: input.activeDate,
        },
      ],
      impactSummary: '在任务管理中新建一条任务，可通过撤销移入回收站',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'task',
        sourceId: `new-task:${title}`,
        label: title,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildTaskSoftDeleteProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  targetHint: string,
  index: number,
): AIActionProposal[] => {
  // 删除是高风险动作：除唯一目标外，还要求提示词与任务标题有真实关键词命中
  // （评分器会给未完成任务 +15 保底分，弱相关目标不能进入删除提案）。
  const ranked = rankTaskUpdateTargets({ targetHint }, input.tasks)
    .filter((item) => item.score >= MIN_SOFT_DELETE_TARGET_SCORE);
  if (ranked.length === 0) {
    return [];
  }

  const topScore = ranked[0].score;
  const targets = ranked
    .filter((item) => topScore - item.score <= AMBIGUOUS_SCORE_GAP)
    .map((item) => item.task);
  if (targets.length !== 1) {
    return [];
  }

  const task = targets[0];
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'task.softDelete',
    title: '删除任务',
    summary: `将“${task.title}”移入回收站`,
    arguments: {
      taskId: task.id,
    },
    preview: {
      targetLabel: task.title,
      fieldChanges: [
        {
          field: 'deletedAt',
          label: '状态',
          before: '正常',
          after: '回收站',
        },
      ],
      impactSummary: '任务进入回收站语义（软删除），可通过撤销恢复',
    },
    riskLevel: 'high',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [createTaskRef(task)],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const extractAppendText = (
  text: string,
  phrases: string[],
): string | null => {
  const phrase = phrases.find((item) => text.includes(item));
  if (!phrase) {
    return null;
  }

  const [before] = text.split(phrase);
  const appendText = stripLeadingBa(before ?? '');
  return appendText.length > 0 ? appendText : null;
};

const buildDailySummaryAppendProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  appendText: string,
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'journal.appendDailySummary',
    title: '追加今日总结',
    summary: `追加到 ${input.activeDate} 的今日总结`,
    arguments: {
      date: input.activeDate,
      appendText,
    },
    preview: {
      targetLabel: `今日总结 ${input.activeDate}`,
      fieldChanges: [
        {
          field: 'appendText',
          label: '追加内容',
          before: null,
          after: appendText,
        },
      ],
      impactSummary: '在今日总结末尾追加文本',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'journal',
        sourceId: input.activeDate,
        label: `今日总结 ${input.activeDate}`,
        date: input.activeDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const buildWeeklyReviewAppendProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  appendText: string,
  index: number,
): AIActionProposal[] => {
  const weekStartDate = getWeekStartDate(input.activeDate);
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName: 'weeklyReview.append',
    title: '追加周回顾',
    summary: `追加到 ${weekStartDate} 的周回顾`,
    arguments: {
      weekStartDate,
      appendText,
    },
    preview: {
      targetLabel: `周回顾 ${weekStartDate}`,
      fieldChanges: [
        {
          field: 'appendText',
          label: '追加内容',
          before: null,
          after: appendText,
        },
      ],
      impactSummary: '在周回顾末尾追加文本',
    },
    riskLevel: 'low',
    executionMode: 'confirm',
    confidence: 0.9,
    targetRefs: [
      {
        sourceType: 'weeklyReview',
        sourceId: weekStartDate,
        label: `周回顾 ${weekStartDate}`,
        date: weekStartDate,
      },
    ],
    createdAt: input.nowIso,
    status: 'pending',
  };

  return [finalizeProposal(proposal)];
};

const getBlockedToolName = (text: string): string | null => {
  const normalized = text.toLocaleLowerCase();
  if (/api\s*-?\s*key/u.test(normalized)) {
    return 'blocked.apiKey';
  }

  // 「删了/删掉」兜底承接未被结构化软删命中的删除措辞（目标缺失或不唯一）。
  if (
    text.includes('删除')
    || text.includes('删了')
    || text.includes('删掉')
    || text.includes('清空')
  ) {
    return 'blocked.delete';
  }

  if (text.includes('批量')) {
    return 'blocked.bulk';
  }

  if (text.includes('同步')) {
    return 'blocked.sync';
  }

  if (text.includes('设置')) {
    return 'blocked.settings';
  }

  return null;
};

const buildBlockedProposal = (
  input: BuildAIActionProposalsFromUserTextInput,
  toolName: string,
  index: number,
): AIActionProposal[] => {
  const proposal: AIActionProposal = {
    id: createProposalId(input, index),
    sessionId: input.sessionId,
    messageId: input.messageId,
    toolName,
    title: '操作已阻断',
    summary: '删除、批量、同步、设置和 API key 类操作默认阻断',
    arguments: {
      text: input.text,
      reason: 'sensitive-action-family',
    },
    preview: {
      targetLabel: '敏感操作',
      fieldChanges: [],
      impactSummary: '该请求不会自动执行',
    },
    riskLevel: 'blocked',
    executionMode: 'blocked',
    confidence: 1,
    targetRefs: [],
    createdAt: input.nowIso,
    status: 'blocked',
  };

  return [finalizeProposal(proposal, false)];
};

export const buildAIActionProposalsFromUserText = (
  input: BuildAIActionProposalsFromUserTextInput,
): AIActionProposal[] => {
  const text = normalizeUserText(input.text);

  // 结构化软删意图必须先于文本级敏感词兜底，否则「把…删了」会命中 blocked.delete。
  // 目标无法唯一确认时不出提案，继续落到兜底阻断，避免误删。
  const taskDeleteTarget = extractTaskSoftDeleteTarget(text);
  if (taskDeleteTarget) {
    const deleteProposals = buildTaskSoftDeleteProposal(input, taskDeleteTarget, 1);
    if (deleteProposals.length > 0) {
      return deleteProposals;
    }
  }

  const taskCreateTitle = extractTaskCreateTitle(text);
  if (taskCreateTitle) {
    return buildTaskCreateProposal(input, taskCreateTitle, 1);
  }

  const blockedToolName = getBlockedToolName(text);
  if (blockedToolName) {
    return buildBlockedProposal(input, blockedToolName, 1);
  }

  const dailyAppendText = extractAppendText(text, ['追加到今日总结', '记到今日总结']);
  if (dailyAppendText) {
    return buildDailySummaryAppendProposal(input, dailyAppendText, 1);
  }

  const weeklyAppendText = extractAppendText(text, ['追加到周回顾', '记到周回顾']);
  if (weeklyAppendText) {
    return buildWeeklyReviewAppendProposal(input, weeklyAppendText, 1);
  }

  const dateChange = extractPlanDateChange(text, input.activeDate);
  if (dateChange) {
    return buildTaskPlanDateProposal(input, dateChange, 1);
  }

  const completedTarget = extractCompletedTaskTarget(text);
  if (completedTarget) {
    return buildTaskStatusProposal(input, completedTarget, 1);
  }

  return [];
};

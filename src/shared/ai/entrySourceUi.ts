import type {
  AIAssistantEntrySource,
  AIAssistantLaunchRequest,
} from '../../types/ai';

type LaunchableAIAssistantEntrySource = Exclude<AIAssistantEntrySource, 'ai-assistant'>;

type LaunchRequestOverrides<T extends LaunchableAIAssistantEntrySource> = Pick<
  AIAssistantLaunchRequest<T>,
  'suggestedInput' | 'contextSummary' | 'initialIntent' | 'activeDate' | 'sourceState'
>;

export interface AIAssistantEntrySourceUi {
  currentPage: string;
  sourceLabel: string;
  description: string;
  entryButtonLabel: string;
  defaultSuggestedInput: string;
  inputTitle: string;
  intro: string;
  placeholder: string;
  submitLabel: string;
  examplesLabel: string;
  examples: string[];
  returnLabel?: string;
}

const ENTRY_SOURCE_UI: Record<AIAssistantEntrySource, AIAssistantEntrySourceUi> = {
  'ai-assistant': {
    currentPage: 'ai-assistant',
    sourceLabel: 'AI 助手',
    description: '整理任务、总结、回顾和健康记录。',
    entryButtonLabel: '打开 AI 助手',
    defaultSuggestedInput: '',
    inputTitle: '输入区',
    intro: '直接输入要整理的内容，AI 会生成候选。',
    placeholder: '例如：今天把统计页导出问题处理掉，顺便写进今日总结，再给明天加一个找导师的任务。',
    submitLabel: '开始解析',
    examplesLabel: '示例输入',
    examples: [
      '今天把统计页导出问题处理掉，晚上写周回顾，顺便提醒我明天找导师。',
      '我昨晚一点睡，今天中午吃了面和鸡蛋，下午喝了两次水。',
      '这周专注状态一般，课程没怎么落下，但任务推进有点拖。',
    ],
  },
  'daily-summary': {
    currentPage: 'daily-summary',
    sourceLabel: '每日总结',
    description: '整理今日记录、今日总结和任务安排',
    entryButtonLabel: 'AI 整理今日内容',
    defaultSuggestedInput: '请帮我把今天想到的内容整理成任务和今日总结补充；如果有明天的事，也请直接整理成明天任务：\n\n',
    inputTitle: '整理今日内容',
    intro: '直接输入今天的记录和计划想法，AI 会生成候选。',
    placeholder: '例如：今天把统计页导出问题处理掉，再补几句今日总结，并把明天找导师写进计划。',
    submitLabel: '整理今日内容',
    examplesLabel: '示例输入',
    examples: [
      '把今天的完成情况补进今日总结，再把明天要找导师这件事转成任务。',
      '今天专注一般，但统计页导出问题处理完了，帮我补几句总结并整理明天任务。',
      '把 life log 里的内容整理成任务和今日总结补充。',
    ],
    returnLabel: '返回每日总结',
  },
  'task-manager': {
    currentPage: 'task-manager',
    sourceLabel: '任务管理',
    description: '把零散想法整理成任务',
    entryButtonLabel: 'AI 整理任务想法',
    defaultSuggestedInput: '请帮我把下面这些想法整理成可执行任务：\n\n',
    inputTitle: '整理任务想法',
    intro: '输入待办、期限或卡点，AI 会生成任务候选。',
    placeholder: '例如：这周要交数据库作业、准备周会汇报，还要把统计页导出问题收尾，帮我排优先级。',
    submitLabel: '整理任务想法',
    examplesLabel: '示例输入',
    examples: [
      '这周要交数据库作业，还要准备周会汇报，帮我拆成几个可执行任务。',
      '把我现在拖着没推进的任务整理一下，顺便给出下一步建议。',
      '我脑子里有几件零散事情，帮我变成任务并排一下优先级。',
    ],
    returnLabel: '返回任务管理',
  },
  calendar: {
    currentPage: 'calendar',
    sourceLabel: '周历面板',
    description: '围绕本周安排整理内容',
    entryButtonLabel: 'AI 整理本周内容',
    defaultSuggestedInput: '请围绕这周的安排、课程和回顾想法，帮我整理成周回顾、任务或补充说明：\n\n',
    inputTitle: '整理本周内容',
    intro: '输入本周安排、复盘或下周计划，AI 会生成候选。',
    placeholder: '例如：这周课程安排有点乱，周末想补复习并整理下周计划，帮我先梳理成周回顾和任务。',
    submitLabel: '整理本周内容',
    examplesLabel: '示例输入',
    examples: [
      '帮我围绕这周课程、任务推进和下周安排整理一版周回顾草稿。',
      '这周课程有调整，顺便把下周要提前准备的事情整理成任务。',
      '把这周安排里的重点、遗漏和下周计划一起梳理出来。',
    ],
    returnLabel: '返回周历',
  },
  'weekly-review': {
    currentPage: 'weekly-review',
    sourceLabel: '周回顾',
    description: '整理周回顾、下周计划和记忆草稿',
    entryButtonLabel: 'AI 整理周回顾',
    defaultSuggestedInput: '请围绕这周复盘、下周计划和可能需要记住的内容帮我整理草稿：\n\n',
    inputTitle: '整理周回顾',
    intro: '输入复盘和下周计划，AI 会生成候选。',
    placeholder: '例如：这周整体推进一般，但课程没掉队，帮我整理复盘、下周计划和可长期保留的经验。',
    submitLabel: '整理周回顾',
    examplesLabel: '示例输入',
    examples: [
      '把这周做成的事、没做成的事和下周要补的计划整理成周回顾。',
      '帮我从这周任务推进和课程安排里提炼几条下周行动重点。',
      '这周反复卡在拖延上，帮我写进周回顾并提炼成可确认的记忆草稿。',
    ],
    returnLabel: '返回周历',
  },
  'diet-record': {
    currentPage: 'diet-record',
    sourceLabel: '饮食记录',
    description: '补记饮食、饮水和健康记录',
    entryButtonLabel: 'AI 补记饮食 / 饮水',
    defaultSuggestedInput: '请帮我补记今天的饮食、饮水和相关健康记录：\n\n',
    inputTitle: '补记饮食 / 饮水',
    intro: '输入饮食、饮水或健康线索，AI 会生成候选。',
    placeholder: '例如：请帮我补记今天的午餐、下午加餐和饮水情况。',
    submitLabel: '整理健康记录',
    examplesLabel: '示例输入',
    examples: [
      '今天午饭吃了鸡胸肉和米饭，下午喝了两次水，顺便补记一下午睡前后的状态。',
      '请帮我把今天早餐、晚饭和晚上的饮水情况整理成候选。',
      '我想补记昨天晚上的夜宵和今天上午忘记记下来的饮水。',
    ],
    returnLabel: '返回饮食记录',
  },
};

export const getAIAssistantEntrySourceUi = (
  source: AIAssistantEntrySource | null | undefined,
): AIAssistantEntrySourceUi =>
  ENTRY_SOURCE_UI[source ?? 'ai-assistant'] ?? ENTRY_SOURCE_UI['ai-assistant'];

export const buildAIAssistantLaunchRequest = <T extends LaunchableAIAssistantEntrySource>(
  source: T,
  overrides: LaunchRequestOverrides<T>,
): AIAssistantLaunchRequest<T> => {
  const sourceUi = getAIAssistantEntrySourceUi(source);
  const requestBase = {
    source,
    currentPage: sourceUi.currentPage,
    sourceLabel: sourceUi.sourceLabel,
    description: sourceUi.description,
    initialIntent: overrides.initialIntent ?? 'parse',
    suggestedInput: overrides.suggestedInput ?? sourceUi.defaultSuggestedInput,
    contextSummary: overrides.contextSummary,
  };

  const requestWithSourceState = overrides.sourceState === undefined
    ? requestBase
    : {
      ...requestBase,
      sourceState: overrides.sourceState,
    };

  return (
    overrides.activeDate === undefined
      ? requestWithSourceState
      : {
        ...requestWithSourceState,
        activeDate: overrides.activeDate,
      }
  ) as AIAssistantLaunchRequest<T>;
};

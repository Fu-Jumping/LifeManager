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
  },
  'daily-summary': {
    currentPage: 'daily-summary',
    sourceLabel: '每日总结',
    description: '整理今日记录、今日总结和任务安排',
    entryButtonLabel: 'AI 整理今日内容',
    defaultSuggestedInput: '请结合当前每日总结上下文，帮我记录、回看或调整今天和明天的安排：\n\n',
    inputTitle: '整理今日内容',
    intro: '直接输入今天的记录和计划想法，AI 会生成候选。',
    placeholder: '例如：今天把统计页导出问题处理掉，再补几句今日总结，并把明天找导师写进计划。',
    submitLabel: '整理今日内容',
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
    returnLabel: '返回任务管理',
  },
  calendar: {
    currentPage: 'calendar',
    sourceLabel: '周历面板',
    description: '围绕本周安排整理内容',
    entryButtonLabel: 'AI 整理本周内容',
    defaultSuggestedInput: '请结合本周课程、任务和周回顾，帮我分析安排、找风险并给后续建议：\n\n',
    inputTitle: '整理本周内容',
    intro: '输入本周安排、复盘或下周计划，AI 会生成候选。',
    placeholder: '例如：这周课程安排有点乱，周末想补复习并整理下周计划，帮我先梳理成周回顾和任务。',
    submitLabel: '整理本周内容',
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
    returnLabel: '返回周历',
  },
  'health-record': {
    currentPage: 'health-record',
    sourceLabel: '健康记录',
    description: '补记睡眠、饮食、饮水与健康线索',
    entryButtonLabel: 'AI 整理健康记录',
    defaultSuggestedInput: '请帮我补记或分析今天的睡眠、饮食、饮水和相关健康线索：\n\n',
    inputTitle: '补记健康记录',
    intro: '输入睡眠、饮食、饮水或健康线索，AI 会生成候选。',
    placeholder: '例如：昨晚 23:40 睡、7:10 起，午休 25 分钟；午餐鸡胸肉沙拉，今天喝了 1800ml 水。',
    submitLabel: '整理健康记录',
    returnLabel: '返回健康记录',
  },
  'diet-record': {
    currentPage: 'diet-record',
    sourceLabel: '饮食记录（兼容）',
    description: '补记饮食、饮水和健康记录（兼容入口）',
    entryButtonLabel: 'AI 补记饮食 / 饮水（兼容）',
    defaultSuggestedInput: '请帮我补记今天的饮食、饮水和相关健康记录：\n\n',
    inputTitle: '补记饮食 / 饮水',
    intro: '输入饮食、饮水或健康线索，AI 会生成候选。',
    placeholder: '例如：请帮我补记今天的午餐、下午加餐和饮水情况。',
    submitLabel: '整理健康记录',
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

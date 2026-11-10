import React, { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Empty,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd';
import { describeRecurring } from '../../shared/ai/recurringPhraseLexicon';
import type {
  AIAssistantClarificationQuestion,
  AIAssistantDietCandidate,
  AIAssistantEntrySource,
  AIAssistantFocusCandidate,
  AIAssistantHabitCandidate,
  AIAssistantHabitRecordCandidate,
  AIAssistantParsePayload,
  AIMemoryDraft,
  AIMemoryKind,
  AIMemoryRiskLevel,
  AIAssistantParseResult,
  AIAssistantProjectProgressCandidate,
  AIAssistantSleepCandidate,
  AIAssistantTaskCandidate,
  AIAssistantTaskUpdateCandidate,
  AIAssistantWaterCandidate,
  AIAssistantWaterIntakeCandidate,
  AIAssistantWeeklyReviewDraft,
} from '../../types/ai';
import type { Habit, Task } from '../../types';
import { TASK_QUADRANTS, TASK_SCENES, TASK_STATUSES } from '../../utils/constants';
import {
  FEELING_ICON_NAMES,
  FEELING_LABELS,
  MEAL_ICON_NAMES,
  MEAL_LABELS,
  TAG_LABELS,
} from '../../constants/diet';
import { DIET_ICON_CATEGORIES } from '../../data/dietIcons';
import { QUALITY_OPTIONS, SLEEP_TAGS, WAKE_ENERGY_OPTIONS } from '../Sleep/constants';
import { validateAIAssistantCandidateForConfirm } from '../../shared/ai/candidateValidation';
import { rankTaskUpdateTargets } from './taskUpdateTargetSuggestions';
import { formatAIAssistantTaskPlanDateLabel } from '../../shared/ai/taskDateResolution';
import {
  rankFocusHabitTargets,
  rankFocusTaskTargets,
  rankHabitRecordTargets,
} from './candidateTargetSuggestions';
import { ICON_MAP } from '../../utils/icons';
import { greenhouseModalFloatingPanelClassNames } from '../greenhouse-modal';
import { IconLabel } from '../generated-icons/IconLabel';
import type { GeneratedIconName } from '../../assets/generated-icons/generatedIconManifest';

const { Paragraph, Text } = Typography;
const { TextArea } = Input;
const aiCandidateSelectClassNames = { popup: { root: greenhouseModalFloatingPanelClassNames.select } };

interface CandidateCardsProps {
  result: AIAssistantParseResult | null;
  entrySource?: AIAssistantEntrySource;
  availableTasks?: Task[];
  availableHabits?: Habit[];
  taskIds?: string[];
  taskUpdateIds?: string[];
  projectProgressIds?: string[];
  focusIds?: string[];
  dietIds?: string[];
  habitRecordIds?: string[];
  habitIds?: string[];
  waterIntakeIds?: string[];
  activeDate?: string;
  busy?: boolean;
  parsing?: boolean;
  wellnessWriteEnabled?: boolean;
  pendingActionKey?: string | null;
  clarificationSelections?: Record<string, string[]>;
  followUpValue?: string;
  followUpSubmitDisabled?: boolean;
  onFollowUpChange?: (value: string) => void;
  onFollowUpSubmit?: () => void;
  onRetryParse?: () => void;
  onClarificationSelectionChange?: (questionId: string, selectedOptionIds: string[]) => void;
  onConfirmTask?: (index: number) => void;
  onTaskChange?: (index: number, patch: Partial<AIAssistantTaskCandidate>) => void;
  onDismissTask?: (index: number) => void;
  onConfirmTaskUpdate?: (index: number) => void;
  onTaskUpdateChange?: (index: number, patch: Partial<AIAssistantTaskUpdateCandidate>) => void;
  onDismissTaskUpdate?: (index: number) => void;
  onConfirmProjectProgress?: (index: number) => void;
  onProjectProgressChange?: (
    index: number,
    patch: Partial<AIAssistantProjectProgressCandidate>,
  ) => void;
  onDismissProjectProgress?: (index: number) => void;
  onConfirmDailySummary?: () => void;
  onDailySummaryChange?: (patch: Partial<NonNullable<AIAssistantParsePayload['dailySummaryDraft']>>) => void;
  onDismissDailySummary?: () => void;
  onConfirmWeeklyReview?: () => void;
  onWeeklyReviewChange?: (patch: Partial<AIAssistantWeeklyReviewDraft>) => void;
  onDismissWeeklyReview?: () => void;
  onSaveMemoryDraftAsPending?: (index: number) => void;
  onConfirmMemoryDraft?: (index: number) => void;
  onDismissMemoryDraft?: (index: number) => void;
  onConfirmFocus?: (index: number) => void;
  onFocusChange?: (index: number, patch: Partial<AIAssistantFocusCandidate>) => void;
  onDismissFocus?: (index: number) => void;
  onConfirmSleep?: () => void;
  onSleepChange?: (patch: Partial<AIAssistantSleepCandidate>) => void;
  onDismissSleep?: () => void;
  onConfirmDiet?: (index: number) => void;
  onDietChange?: (index: number, patch: Partial<AIAssistantDietCandidate>) => void;
  onDismissDiet?: (index: number) => void;
  onConfirmHabitRecord?: (index: number) => void;
  onHabitRecordChange?: (
    index: number,
    patch: Partial<AIAssistantHabitRecordCandidate>,
  ) => void;
  onDismissHabitRecord?: (index: number) => void;
  onConfirmHabit?: (index: number) => void;
  onHabitChange?: (index: number, patch: Partial<AIAssistantHabitCandidate>) => void;
  onHabitInitialRecordChange?: (
    index: number,
    patch: Partial<NonNullable<AIAssistantHabitCandidate['initialRecord']>>,
  ) => void;
  onDismissHabit?: (index: number) => void;
  onConfirmWater?: () => void;
  onWaterChange?: (patch: Partial<AIAssistantWaterCandidate>) => void;
  onWaterIntakeChange?: (
    index: number,
    patch: Partial<AIAssistantWaterIntakeCandidate>,
  ) => void;
  onAddWaterIntake?: () => void;
  onRemoveWaterIntake?: (index: number) => void;
  onDismissWater?: () => void;
}

const TASK_SCENE_OPTIONS: Array<{
  label: React.ReactNode;
  plainLabel: string;
  value: NonNullable<AIAssistantTaskCandidate['scene']>;
}> = [
  {
    label: <IconLabel name={TASK_SCENES.study.iconName} label="学习" size={14} />,
    plainLabel: '学习',
    value: 'study',
  },
  {
    label: <IconLabel name={TASK_SCENES.life.iconName} label="生活" size={14} />,
    plainLabel: '生活',
    value: 'life',
  },
  {
    label: <IconLabel name={TASK_SCENES.internship.iconName} label="实习" size={14} />,
    plainLabel: '实习',
    value: 'internship',
  },
  {
    label: <IconLabel name={TASK_SCENES.club.iconName} label="社团" size={14} />,
    plainLabel: '社团',
    value: 'club',
  },
  {
    label: <IconLabel name={TASK_SCENES.self_growth.iconName} label="自我成长" size={14} />,
    plainLabel: '自我成长',
    value: 'self_growth',
  },
  {
    label: <IconLabel name={TASK_SCENES.finance.iconName} label="财务" size={14} />,
    plainLabel: '财务',
    value: 'finance',
  },
  { label: '习惯', plainLabel: '习惯', value: 'habit' },
];

const TASK_QUADRANT_OPTIONS = Object.entries(TASK_QUADRANTS).map(([value, meta]) => ({
  value: value as NonNullable<AIAssistantTaskCandidate['quadrant']>,
  label: <IconLabel name={meta.iconName} label={meta.label} size={14} />,
}));

const TASK_STATUS_OPTIONS = Object.entries(TASK_STATUSES).map(([value, meta]) => ({
  value: value as NonNullable<AIAssistantTaskCandidate['status']>,
  label: <IconLabel name={meta.iconName} label={meta.label} size={14} />,
}));

const MEAL_TYPE_OPTIONS: Array<{
  label: React.ReactNode;
  value: NonNullable<AIAssistantDietCandidate['mealType']>;
}> = [
  { label: <IconLabel name={MEAL_ICON_NAMES.breakfast} label="早餐" size={14} />, value: 'breakfast' },
  { label: <IconLabel name={MEAL_ICON_NAMES.lunch} label="午餐" size={14} />, value: 'lunch' },
  { label: <IconLabel name={MEAL_ICON_NAMES.dinner} label="晚餐" size={14} />, value: 'dinner' },
  { label: <IconLabel name={MEAL_ICON_NAMES.snack} label="加餐" size={14} />, value: 'snack' },
];

const requireDietFeelingIconName = (
  value: NonNullable<AIAssistantDietCandidate['feeling']>,
): GeneratedIconName => {
  const iconName = FEELING_ICON_NAMES[value];
  if (!iconName) {
    throw new Error(`Missing generated diet feeling icon: ${value}`);
  }
  return iconName;
};

const DIET_FEELING_OPTIONS: Array<{
  value: NonNullable<AIAssistantDietCandidate['feeling']>;
  label: React.ReactNode;
}> = [
  { value: 'hungry', label: <IconLabel name={requireDietFeelingIconName('hungry')} label={FEELING_LABELS.hungry} size={14} /> },
  { value: 'perfect', label: <IconLabel name={requireDietFeelingIconName('perfect')} label={FEELING_LABELS.perfect} size={14} /> },
  { value: 'full', label: <IconLabel name={requireDietFeelingIconName('full')} label={FEELING_LABELS.full} size={14} /> },
  { value: 'stuffed', label: <IconLabel name={requireDietFeelingIconName('stuffed')} label={FEELING_LABELS.stuffed} size={14} /> },
  { value: 'greasy', label: <IconLabel name={requireDietFeelingIconName('greasy')} label={FEELING_LABELS.greasy} size={14} /> },
  { value: 'light', label: <IconLabel name={requireDietFeelingIconName('light')} label={FEELING_LABELS.light} size={14} /> },
];

const DIET_TAG_OPTIONS = Object.entries(TAG_LABELS).map(([value, label]) => ({
  value,
  label,
}));

const SLEEP_QUALITY_OPTIONS = QUALITY_OPTIONS.map((item) => ({
  value: item.value,
  label: <IconLabel name={item.iconName} label={item.label} size={14} />,
}));

const SLEEP_WAKE_ENERGY_OPTIONS = WAKE_ENERGY_OPTIONS.map((item) => ({
  value: item.value,
  label: <IconLabel name={item.iconName} label={item.label} size={14} />,
}));

const PROJECT_PROGRESS_MODE_OPTIONS: Array<{
  label: string;
  value: AIAssistantProjectProgressCandidate['mode'];
}> = [
  { label: '追加进度', value: 'delta' },
  { label: '直接改当前值', value: 'absolute' },
  { label: '暂停项目', value: 'pause' },
  { label: '标记完成', value: 'complete' },
  { label: '重开项目', value: 'resume' },
];

const HABIT_TYPE_OPTIONS: Array<{
  label: string;
  value: NonNullable<AIAssistantHabitCandidate['type']>;
}> = [
  { label: '打钩', value: 'boolean' },
  { label: '计数', value: 'count' },
  { label: '计时', value: 'time' },
];

const HABIT_FREQUENCY_OPTIONS: Array<{
  label: string;
  value: NonNullable<AIAssistantHabitCandidate['frequency']>['type'];
}> = [
  { label: '每天', value: 'daily' },
  { label: '每周', value: 'weekly' },
  { label: '每月', value: 'monthly' },
  { label: '自定义', value: 'custom' },
];

const HABIT_TIME_OF_DAY_OPTIONS: Array<{
  label: string;
  value: NonNullable<AIAssistantHabitCandidate['timeOfDay']>;
}> = [
  { label: '任意', value: 'any' },
  { label: '早上', value: 'morning' },
  { label: '下午', value: 'afternoon' },
  { label: '晚上', value: 'evening' },
];

const MEMORY_KIND_LABELS: Record<AIMemoryKind, string> = {
  preference: '偏好习惯',
  routine: '作息规律',
  long_term_goal: '长期目标',
  academic_context: '学业背景',
  recurring_blocker: '反复卡点',
  effective_method: '有效方法',
  stable_constraint: '稳定限制',
};

const MEMORY_RISK_LABELS: Record<AIMemoryRiskLevel, string> = {
  low: '低风险',
  medium: '中风险',
  high: '高风险',
};

const MEMORY_RISK_COLORS: Record<AIMemoryRiskLevel, string> = {
  low: 'green',
  medium: 'orange',
  high: 'red',
};

const SimpleBulletList: React.FC<{ items: string[] }> = ({ items }) => (
  <ul style={{ margin: 0, paddingLeft: 20 }}>
    {items.map((item) => (
      <li key={item}>{item}</li>
    ))}
  </ul>
);

const EXPLICIT_TIME_PATTERN = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;

const hasExplicitTime = (value: string | undefined): boolean => {
  const trimmed = value?.trim();
  if (!trimmed) {
    return false;
  }

  const match = EXPLICIT_TIME_PATTERN.exec(trimmed);
  if (!match) {
    return false;
  }

  const hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  const second = match[3] ? Number.parseInt(match[3], 10) : undefined;

  return (
    hour >= 0
    && hour <= 23
    && minute >= 0
    && minute <= 59
    && (second === undefined || (second >= 0 && second <= 59))
  );
};

const parseMinuteOfDay = (value: string | undefined): number | null => {
  if (!hasExplicitTime(value)) {
    return null;
  }

  const normalizedValue = value?.trim();
  if (!normalizedValue) {
    return null;
  }

  const match = EXPLICIT_TIME_PATTERN.exec(normalizedValue);
  if (!match) {
    return null;
  }

  const hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  return hour * 60 + minute;
};

const renderValidationReason = (reason?: string): React.ReactNode =>
  reason ? <Text type="secondary">{reason}</Text> : null;

const hasWeeklyReviewContent = (
  draft: AIAssistantWeeklyReviewDraft | null,
): boolean => Boolean(draft && ((draft.contentAppend?.trim() ?? '') || (draft.nextWeekPlanAppend?.trim() ?? '')));

const resolveTimeRangeDuration = (
  startTime: string | undefined,
  endTime: string | undefined,
): number | undefined => {
  const startMinute = parseMinuteOfDay(startTime);
  const endMinute = parseMinuteOfDay(endTime);
  if (startMinute === null || endMinute === null) {
    return undefined;
  }

  const diff = endMinute - startMinute;
  return diff >= 0 ? diff : diff + 24 * 60;
};

const normalizeSleepNapDuration = (value: number | undefined): number | undefined => (
  typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
);

const parseNumericList = (
  value: string,
  options: {
    min: number;
    max: number;
  },
): number[] | undefined => {
  const numbers = value
    .split(/[\s,，]+/u)
    .map((item) => Number.parseInt(item, 10))
    .filter((item) => Number.isInteger(item) && item >= options.min && item <= options.max);

  return numbers.length > 0
    ? Array.from(new Set(numbers))
    : undefined;
};

const formatHabitFrequency = (candidate: AIAssistantHabitCandidate): string => {
  const { frequency } = candidate;
  switch (frequency.type) {
    case 'daily':
      return '每天';
    case 'weekly':
      return frequency.days && frequency.days.length > 0
        ? `每周 ${frequency.days.join('、')}`
        : '每周';
    case 'monthly':
      return frequency.days && frequency.days.length > 0
        ? `每月 ${frequency.days.join('、')} 日`
        : '每月';
    case 'custom':
      return frequency.interval ? `每隔 ${frequency.interval} 天` : '自定义频率';
    default:
      return frequency.type;
  }
};

const formatTimeOfDayLabel = (value: AIAssistantHabitCandidate['timeOfDay']): string | null => {
  if (!value) {
    return null;
  }

  const matched = HABIT_TIME_OF_DAY_OPTIONS.find((item) => item.value === value);
  return matched?.label ?? value;
};

const formatTaskSceneLabel = (value: AIAssistantTaskCandidate['scene']): string | null => {
  if (!value) {
    return null;
  }

  return TASK_SCENE_OPTIONS.find((item) => item.value === value)?.plainLabel ?? value;
};

const renderTaskSceneLabel = (value: AIAssistantTaskCandidate['scene']): React.ReactNode => {
  if (!value) {
    return null;
  }

  const meta = value in TASK_SCENES
    ? TASK_SCENES[value as keyof typeof TASK_SCENES]
    : null;
  return meta ? <IconLabel name={meta.iconName} label={formatTaskSceneLabel(value)} size={14} /> : formatTaskSceneLabel(value);
};

const renderTaskQuadrantLabel = (value: AIAssistantTaskCandidate['quadrant']): React.ReactNode => {
  if (!value) {
    return null;
  }

  const meta = TASK_QUADRANTS[value];
  return meta ? <IconLabel name={meta.iconName} label={meta.label} size={14} /> : value;
};

const renderTaskStatusLabel = (value: AIAssistantTaskCandidate['status']): React.ReactNode => {
  if (!value) {
    return null;
  }

  const meta = TASK_STATUSES[value];
  return meta ? <IconLabel name={meta.iconName} label={meta.label} size={14} /> : value;
};

const formatMemorySourceRefs = (draft: AIMemoryDraft): string =>
  draft.sourceRefs
    .map((item) => item.label)
    .filter(Boolean)
    .join('；');

const parseStringList = (value: string): string[] | undefined => {
  const items = value
    .split(/[\s,，]+/u)
    .map((item) => item.trim())
    .filter(Boolean);

  return items.length > 0 ? Array.from(new Set(items)) : undefined;
};

const renderSleepQualityLabel = (value: AIAssistantSleepCandidate['quality']): React.ReactNode => {
  if (!value) {
    return null;
  }

  const matched = QUALITY_OPTIONS.find((item) => item.value === value);
  return matched ? <IconLabel name={matched.iconName} label={matched.label} size={14} /> : String(value);
};

const renderSleepTagLabel = (value: string): React.ReactNode => {
  const matched = SLEEP_TAGS.find((item) => item.value === value);
  return matched ? <IconLabel name={matched.iconName} label={matched.label} size={14} /> : value;
};

const formatSleepNapLabel = (
  nap: NonNullable<AIAssistantSleepCandidate['naps']>[number],
): string | null => {
  if (!nap.startTime || !nap.endTime) {
    return null;
  }

  const duration = normalizeSleepNapDuration(nap.duration)
    ?? resolveTimeRangeDuration(nap.startTime, nap.endTime);
  if (!duration) {
    return null;
  }

  return `午睡 ${nap.startTime}-${nap.endTime} (${duration} 分钟)`;
};

const formatDietFeelingLabel = (value: AIAssistantDietCandidate['feeling']): string | null =>
  value ? (FEELING_LABELS[value] ?? value) : null;

const formatMealTypeLabel = (value: AIAssistantDietCandidate['mealType']): string | null =>
  value ? (MEAL_LABELS[value] ?? value) : null;

const renderDietFeelingLabel = (value: AIAssistantDietCandidate['feeling']): React.ReactNode => {
  const label = formatDietFeelingLabel(value);
  const iconName = value ? FEELING_ICON_NAMES[value] : undefined;
  return label && iconName ? <IconLabel name={iconName} label={label} size={14} /> : label;
};

const renderMealTypeLabel = (value: AIAssistantDietCandidate['mealType']): React.ReactNode => {
  const label = formatMealTypeLabel(value);
  const iconName = value ? MEAL_ICON_NAMES[value] : undefined;
  return label && iconName ? <IconLabel name={iconName} label={label} size={14} /> : label;
};

const formatDietTagLabel = (value: string): string => TAG_LABELS[value] ?? value;

const DIET_ICON_OPTIONS = DIET_ICON_CATEGORIES.flatMap((category) =>
  category.icons.map((icon) => ({
    value: icon.id,
    label: icon.label,
  })),
);

const projectProgressModeRequiresValue = (
  mode: AIAssistantProjectProgressCandidate['mode'],
): boolean => mode === 'delta' || mode === 'absolute';

const getProjectProgressModeLabel = (
  mode: AIAssistantProjectProgressCandidate['mode'],
): string => (
  PROJECT_PROGRESS_MODE_OPTIONS.find((item) => item.value === mode)?.label ?? mode
);

const DraftBlock: React.FC<{
  title: string;
  text?: string | null;
  editor?: React.ReactNode;
  editing?: boolean;
  actionLabel?: string;
  actionDisabled?: boolean;
  actionLoading?: boolean;
  onConfirm?: () => void;
  secondaryActionLabel?: string;
  onSecondaryAction?: () => void;
  editActionLabel?: string;
  onEditAction?: () => void;
  confirmDisabled?: boolean;
}> = ({
  title,
  text,
  editor,
  editing,
  actionLabel,
  actionDisabled,
  actionLoading,
  onConfirm,
  secondaryActionLabel,
  onSecondaryAction,
  editActionLabel,
  onEditAction,
  confirmDisabled,
}) => {
  if (text === null || text === undefined) {
    return null;
  }

  return (
    <Card size="small" title={title}>
      <Space orientation="vertical" size={12} style={{ width: '100%' }}>
        {editing ? editor : (
          <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>{text}</Paragraph>
        )}
        {actionLabel && onConfirm ? (
          <div>
            <Space wrap>
              <Button
                type="primary"
                onClick={onConfirm}
                disabled={actionDisabled || confirmDisabled}
                loading={actionLoading}
              >
                {actionLabel}
              </Button>
              {secondaryActionLabel && onSecondaryAction ? (
                <Button onClick={onSecondaryAction} disabled={actionDisabled}>
                  {secondaryActionLabel}
                </Button>
              ) : null}
              {editActionLabel && onEditAction ? (
                <Button onClick={onEditAction} disabled={actionDisabled}>
                  {editActionLabel}
                </Button>
              ) : null}
            </Space>
          </div>
        ) : null}
      </Space>
    </Card>
  );
};

type CandidateSectionKey =
  | 'tasks'
  | 'taskUpdates'
  | 'projectProgress'
  | 'focus'
  | 'habitRecord'
  | 'habit'
  | 'dailySummary'
  | 'weeklyReview'
  | 'memoryDrafts'
  | 'sleep'
  | 'diet'
  | 'water'
  | 'unclassified';

const DEFAULT_SECTION_ORDER: CandidateSectionKey[] = [
  'tasks',
  'taskUpdates',
  'projectProgress',
  'focus',
  'habitRecord',
  'habit',
  'dailySummary',
  'weeklyReview',
  'memoryDrafts',
  'sleep',
  'diet',
  'water',
  'unclassified',
];

const ENTRY_SECTION_ORDER: Record<AIAssistantEntrySource, CandidateSectionKey[]> = {
  'ai-assistant': DEFAULT_SECTION_ORDER,
  'daily-summary': [
    'dailySummary',
    'tasks',
    'taskUpdates',
    'projectProgress',
    'focus',
    'habitRecord',
    'habit',
    'weeklyReview',
    'memoryDrafts',
    'sleep',
    'diet',
    'water',
    'unclassified',
  ],
  'task-manager': [
    'tasks',
    'taskUpdates',
    'projectProgress',
    'focus',
    'habitRecord',
    'habit',
    'dailySummary',
    'weeklyReview',
    'memoryDrafts',
    'sleep',
    'diet',
    'water',
    'unclassified',
  ],
  calendar: [
    'weeklyReview',
    'tasks',
    'taskUpdates',
    'projectProgress',
    'focus',
    'habitRecord',
    'habit',
    'dailySummary',
    'memoryDrafts',
    'sleep',
    'diet',
    'water',
    'unclassified',
  ],
  'weekly-review': [
    'weeklyReview',
    'memoryDrafts',
    'tasks',
    'taskUpdates',
    'projectProgress',
    'focus',
    'habitRecord',
    'habit',
    'dailySummary',
    'sleep',
    'diet',
    'water',
    'unclassified',
  ],
  'health-record': [
    'sleep',
    'diet',
    'water',
    'focus',
    'habitRecord',
    'habit',
    'memoryDrafts',
    'tasks',
    'taskUpdates',
    'projectProgress',
    'dailySummary',
    'weeklyReview',
    'unclassified',
  ],
  'diet-record': [
    'diet',
    'water',
    'sleep',
    'focus',
    'habitRecord',
    'habit',
    'memoryDrafts',
    'tasks',
    'taskUpdates',
    'projectProgress',
    'dailySummary',
    'weeklyReview',
    'unclassified',
  ],
};

const getSectionOrder = (
  entrySource: AIAssistantEntrySource,
  section: CandidateSectionKey,
): number => ENTRY_SECTION_ORDER[entrySource].indexOf(section);

const CandidateCards: React.FC<CandidateCardsProps> = ({
  result,
  entrySource = 'ai-assistant',
  availableTasks = [],
  availableHabits = [],
  taskIds = [],
  taskUpdateIds = [],
  projectProgressIds = [],
  focusIds = [],
  dietIds = [],
  habitRecordIds = [],
  habitIds = [],
  waterIntakeIds = [],
  activeDate,
  busy = false,
  parsing = false,
  wellnessWriteEnabled = true,
  pendingActionKey,
  clarificationSelections = {},
  followUpValue = '',
  followUpSubmitDisabled,
  onFollowUpChange,
  onFollowUpSubmit,
  onRetryParse,
  onClarificationSelectionChange,
  onConfirmTask,
  onTaskChange,
  onDismissTask,
  onConfirmTaskUpdate,
  onTaskUpdateChange,
  onDismissTaskUpdate,
  onConfirmProjectProgress,
  onProjectProgressChange,
  onDismissProjectProgress,
  onConfirmDailySummary,
  onDailySummaryChange,
  onDismissDailySummary,
  onConfirmWeeklyReview,
  onWeeklyReviewChange,
  onDismissWeeklyReview,
  onSaveMemoryDraftAsPending,
  onConfirmMemoryDraft,
  onDismissMemoryDraft,
  onConfirmFocus,
  onFocusChange,
  onDismissFocus,
  onConfirmSleep,
  onSleepChange,
  onDismissSleep,
  onConfirmDiet,
  onDietChange,
  onDismissDiet,
  onConfirmHabitRecord,
  onHabitRecordChange,
  onDismissHabitRecord,
  onConfirmHabit,
  onHabitChange,
  onHabitInitialRecordChange,
  onDismissHabit,
  onConfirmWater,
  onWaterChange,
  onWaterIntakeChange,
  onAddWaterIntake,
  onRemoveWaterIntake,
  onDismissWater,
}) => {
  const [editingKeys, setEditingKeys] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setEditingKeys({});
  }, [result?.parsedAt]);

  const emptyState = !result ? (
    <Card
      title="候选结果"
      variant="borderless"
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="这里会按任务、总结、周回顾和健康候选展示 AI 的拆分结果。"
        />
      </div>
    </Card>
  ) : null;

  if (emptyState) {
    return emptyState;
  }

  if (!result) {
    return (
      <Card title="候选结果" variant="borderless">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="这里会按任务、总结、周回顾和健康候选展示 AI 的拆分结果。"
        />
      </Card>
    );
  }

  const toggleEditing = (key: string) => {
    setEditingKeys((current) => ({
      ...current,
      [key]: !current[key],
    }));
  };

  const isEditing = (key: string): boolean => Boolean(editingKeys[key]);

  const { parsed, warnings } = result;
  const isDietRecordSource = entrySource === 'diet-record' || entrySource === 'health-record';
  const clarificationQuestions = parsed.clarificationQuestions ?? [];
  const hasStructuredClarificationQuestions = clarificationQuestions.length > 0;
  const isFollowUpSubmitDisabled = followUpSubmitDisabled ?? !followUpValue.trim();
  const focusCandidates = parsed.focusCandidates ?? [];
  const projectProgressCandidates = parsed.projectProgressCandidates ?? [];
  const habitRecordCandidates = parsed.habitRecordCandidates ?? [];
  const habitCandidates = parsed.habitCandidates ?? [];
  const projectTasks = availableTasks.filter((task) => (
    !task.deletedAt && task.dateMode === 'progress' && !!task.progressConfig
  ));
  const taskValidationResults = parsed.tasks.map((candidate) =>
    validateAIAssistantCandidateForConfirm('task', candidate));
  const taskUpdateValidationResults = (parsed.taskUpdates ?? []).map((candidate) =>
    validateAIAssistantCandidateForConfirm('taskUpdate', candidate));
  const projectProgressValidationResults = projectProgressCandidates.map((candidate) =>
    validateAIAssistantCandidateForConfirm('projectProgress', candidate));
  const focusValidationResults = focusCandidates.map((candidate) =>
    validateAIAssistantCandidateForConfirm('focus', candidate));
  const habitRecordValidationResults = habitRecordCandidates.map((candidate) =>
    validateAIAssistantCandidateForConfirm('habitRecord', candidate));
  const habitValidationResults = habitCandidates.map((candidate) =>
    validateAIAssistantCandidateForConfirm('habit', candidate));
  const sleepValidationResult = parsed.sleepCandidate
    ? validateAIAssistantCandidateForConfirm('sleep', parsed.sleepCandidate)
    : null;
  const dietValidationResults = parsed.dietCandidates.map((candidate) =>
    validateAIAssistantCandidateForConfirm('diet', candidate));
  const waterValidationResult = parsed.waterCandidate
    ? validateAIAssistantCandidateForConfirm('water', parsed.waterCandidate)
    : null;

  const hasContent = Boolean(
    parsed.clarifications.length
    || hasStructuredClarificationQuestions
    || parsed.tasks.length
    || (parsed.taskUpdates?.length ?? 0)
    || projectProgressCandidates.length
    || focusCandidates.length
    || habitRecordCandidates.length
    || habitCandidates.length
    || parsed.dailySummaryDraft
    || parsed.weeklyReviewDraft
    || (parsed.memoryDrafts?.length ?? 0)
    || parsed.sleepCandidate
    || parsed.dietCandidates.length
    || parsed.waterCandidate
    || parsed.unclassifiedText,
  );
  const hasWellnessCandidates = Boolean(
    parsed.sleepCandidate
    || parsed.dietCandidates.length
    || parsed.waterCandidate,
  );
  const patchSleepNaps = (
    updater: (
      current: NonNullable<AIAssistantSleepCandidate['naps']>,
    ) => NonNullable<AIAssistantSleepCandidate['naps']>,
  ) => {
    if (!onSleepChange) {
      return;
    }

    const currentNaps = parsed.sleepCandidate?.naps ?? [];
    onSleepChange({
      naps: updater(currentNaps),
    });
  };
  const onSleepNapChange = (
    index: number,
    patch: Partial<NonNullable<AIAssistantSleepCandidate['naps']>[number]>,
  ) => {
    patchSleepNaps((currentNaps) => currentNaps.map((item, itemIndex) => (
      itemIndex === index ? { ...item, ...patch } : item
    )));
  };
  const onAddSleepNap = () => {
    patchSleepNaps((currentNaps) => [...currentNaps, {}]);
  };
  const onRemoveSleepNap = (index: number) => {
    patchSleepNaps((currentNaps) => currentNaps.filter((_, itemIndex) => itemIndex !== index));
  };
  const orderedSections = [...ENTRY_SECTION_ORDER[entrySource]].sort(
    (left, right) => getSectionOrder(entrySource, left) - getSectionOrder(entrySource, right),
  );
  const stagedSections: Array<{
    section: CandidateSectionKey;
    content: React.ReactNode;
  }> = [];
  const renderSection = (
    section: CandidateSectionKey,
    content: React.ReactNode,
  ): null => {
    stagedSections.push({ section, content });
    return null;
  };

  const taskButtonDisabled = (index: number): boolean =>
    busy || !taskValidationResults[index]?.ok;
  const taskUpdateButtonDisabled = (index: number): boolean =>
    busy || !taskUpdateValidationResults[index]?.ok;
  const projectProgressButtonDisabled = (index: number): boolean =>
    busy || !projectProgressValidationResults[index]?.ok;
  const focusButtonDisabled = (index: number): boolean =>
    busy || !focusValidationResults[index]?.ok;
  const habitRecordButtonDisabled = (index: number): boolean =>
    busy || !habitRecordValidationResults[index]?.ok;
  const habitButtonDisabled = (index: number): boolean =>
    busy || !habitValidationResults[index]?.ok;
  const sleepButtonDisabled = Boolean(
    busy || !wellnessWriteEnabled || !sleepValidationResult?.ok,
  );
  const dietButtonDisabled = (index: number): boolean =>
    busy || !wellnessWriteEnabled || !dietValidationResults[index]?.ok;
  const waterButtonDisabled = Boolean(
    busy || !wellnessWriteEnabled || !waterValidationResult?.ok,
  );

  const renderClarificationQuestions = (
    questions: AIAssistantClarificationQuestion[],
  ): React.ReactNode => (
    <Card size="small" title="AI 需要你先补几个判断">
      <Space orientation="vertical" size={16} style={{ width: '100%' }}>
        {questions.map((question) => {
          const selectedOptionIds = clarificationSelections[question.id] ?? [];

          return (
            <div key={question.id}>
              <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                <Text strong>{question.question}</Text>
                {question.selectionMode === 'single' ? (
                  <Radio.Group
                    value={selectedOptionIds[0]}
                    onChange={(event) => onClarificationSelectionChange?.(question.id, [event.target.value])}
                    disabled={busy}
                  >
                    <Space orientation="vertical">
                      {question.options.map((option) => (
                        <Radio
                          key={option.id}
                          value={option.id}
                          data-testid={`ai-clarification-option-${question.id}-${option.id}`}
                        >
                          {option.label}
                        </Radio>
                      ))}
                    </Space>
                  </Radio.Group>
                ) : (
                  <Space orientation="vertical">
                    {question.options.map((option) => {
                      const checked = selectedOptionIds.includes(option.id);

                      return (
                        <Checkbox
                          key={option.id}
                          checked={checked}
                          disabled={busy}
                          data-testid={`ai-clarification-option-${question.id}-${option.id}`}
                          onChange={(event) => {
                            const nextSelectedOptionIds = event.target.checked
                              ? [...selectedOptionIds, option.id]
                              : selectedOptionIds.filter((optionId) => optionId !== option.id);
                            onClarificationSelectionChange?.(
                              question.id,
                              nextSelectedOptionIds.filter(
                                (optionId, index, array) => array.indexOf(optionId) === index,
                              ),
                            );
                          }}
                        >
                          {option.label}
                        </Checkbox>
                      );
                    })}
                  </Space>
                )}
              </Space>
            </div>
          );
        })}
      </Space>
    </Card>
  );

  const content = (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      {!result.ok ? (
        <Alert
          type="error"
          showIcon
          title={result.message}
          description={result.error.message}
          action={onRetryParse ? (
            <Button aria-label="重试" onClick={onRetryParse} disabled={busy} loading={parsing}>
              重试
            </Button>
          ) : null}
        />
      ) : null}

      {warnings.map((warning) => (
        <Alert key={warning} type="warning" showIcon title={warning} />
      ))}

      {parsed.clarifications.length > 0 ? (
        <Alert
          type="info"
          showIcon
          title="AI 还需要你补充的信息"
          description={<SimpleBulletList items={parsed.clarifications} />}
        />
      ) : null}

      {hasStructuredClarificationQuestions ? renderClarificationQuestions(clarificationQuestions) : null}

      {(parsed.clarifications.length > 0 || hasStructuredClarificationQuestions)
      && onFollowUpChange
      && onFollowUpSubmit ? (
        <Card size="small" title={isDietRecordSource ? '补充信息后继续补记' : '补充信息后继续解析'}>
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            <Paragraph type="secondary" style={{ marginBottom: 0 }}>
              {hasStructuredClarificationQuestions
                ? isDietRecordSource
                  ? '先选更接近的情况，再按需补一句说明；系统会把这些回答连同上一轮输入继续整理成补记候选，不会直接写入正式数据。'
                  : '先选更接近的情况，再按需补一句说明；系统会把这些回答连同上一轮输入一起重新整理，不会直接写入正式数据。'
                : isDietRecordSource
                  ? '把漏掉的时间、餐次或饮水信息补在这里，系统会连同上一轮输入继续整理补记候选，不会直接写入正式数据。'
                  : '把回答补在这里，系统会连同上一轮输入一起重新整理，不会直接写入正式数据。'}
            </Paragraph>
            <TextArea
              data-testid="ai-follow-up-input"
              value={followUpValue}
              onChange={(event) => onFollowUpChange(event.target.value)}
              disabled={busy}
              rows={4}
              placeholder={hasStructuredClarificationQuestions
                ? '补充说明（可选），例如：时间是下午 15:00；这里说的是已有任务调整。'
                : isDietRecordSource
                ? '例如：午饭大约 12:30；下午 15:00 和 17:30 各喝了 300ml；昨晚 01:00 睡、08:30 起。'
                : '例如：明天下午联系导师；午饭大约 12:30；昨晚 01:00 睡、08:30 起。'}
            />
            <div>
              <Button
                data-testid="ai-follow-up-submit"
                type="primary"
                onClick={onFollowUpSubmit}
                disabled={busy || isFollowUpSubmitDisabled}
                loading={parsing}
              >
                {hasStructuredClarificationQuestions
                  ? isDietRecordSource
                    ? '带着这些回答继续补记'
                    : '带着这些回答继续解析'
                  : isDietRecordSource
                    ? '带着补充继续补记'
                    : '带着补充重新解析'}
              </Button>
            </div>
          </Space>
        </Card>
      ) : null}

      {!wellnessWriteEnabled && hasWellnessCandidates ? (
        <Alert
          type="info"
          showIcon
          title="当前只开放健康候选预览"
          description="AI 已经帮你拆出了睡眠、饮食、饮水候选，但这台设备暂未开放直接写入健康记录。你可以先校正内容，或到 AI 设置里开启。"
        />
      ) : null}

      {!hasContent ? (
        <Card title="候选结果" variant="borderless">
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={isDietRecordSource
              ? '这次没有产出可展示的健康补记候选。'
              : '这次解析没有产出可展示的候选内容。'}
          />
        </Card>
      ) : null}

      {parsed.tasks.length > 0 ? renderSection('tasks', (
        <Card title="任务候选" variant="borderless">
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {parsed.tasks.map((task, index) => {
              const taskId = taskIds[index] ?? `task:${index}`;
              const editingKey = `task:${taskId}`;
              const editing = isEditing(editingKey);

              return (
                <div key={taskId}>
                  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                    {task.recurring ? (
                      <Space wrap size={4}>
                        <Tag data-testid={`ai-task-recurring-${index}`} color="green">
                          {`周期：${describeRecurring(task.recurring)}${task.recurringPhrase ? `（${task.recurringPhrase}）` : ''}`}
                        </Tag>
                      </Space>
                    ) : null}
                    {editing ? (
                      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        <Input
                          data-testid={`ai-task-title-${index}`}
                          value={task.title}
                          onChange={(event) => onTaskChange?.(index, { title: event.target.value })}
                          placeholder="任务标题"
                          disabled={busy}
                        />
                        <TextArea
                          data-testid={`ai-task-description-${index}`}
                          value={task.description ?? ''}
                          onChange={(event) => onTaskChange?.(
                            index,
                            { description: event.target.value.trim() ? event.target.value : undefined },
                          )}
                          placeholder="任务说明（可选）"
                          disabled={busy}
                          rows={3}
                        />
                        <Space wrap>
                          <Input
                            data-testid={`ai-task-plan-date-${index}`}
                            value={task.planDate ?? ''}
                            onChange={(event) => onTaskChange?.(
                              index,
                              { planDate: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="计划日期 YYYY-MM-DD"
                            disabled={busy}
                            style={{ width: 180 }}
                          />
                          <InputNumber
                            data-testid={`ai-task-estimated-minutes-${index}`}
                            value={task.estimatedMinutes}
                            onChange={(value) => onTaskChange?.(
                              index,
                              {
                                estimatedMinutes: typeof value === 'number' && value > 0
                                  ? value
                                  : undefined,
                              },
                            )}
                            placeholder="预计分钟"
                            disabled={busy}
                            min={0}
                            style={{ width: 140 }}
                          />
                          <Input
                            data-testid={`ai-task-start-time-${index}`}
                            value={task.startTime ?? ''}
                            onChange={(event) => onTaskChange?.(
                              index,
                              { startTime: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="开始时间 HH:mm"
                            disabled={busy}
                            style={{ width: 140 }}
                          />
                          <Input
                            data-testid={`ai-task-end-time-${index}`}
                            value={task.endTime ?? ''}
                            onChange={(event) => onTaskChange?.(
                              index,
                              { endTime: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="结束时间 HH:mm"
                            disabled={busy}
                            style={{ width: 140 }}
                          />
                          <Input
                            data-testid={`ai-task-color-${index}`}
                            value={task.color ?? ''}
                            onChange={(event) => onTaskChange?.(
                              index,
                              { color: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="颜色 #1677ff"
                            disabled={busy}
                            style={{ width: 140 }}
                          />
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            data-testid={`ai-task-scene-${index}`}
                            value={task.scene}
                            onChange={(value) => onTaskChange?.(index, { scene: value })}
                            allowClear
                            placeholder="任务场景"
                            disabled={busy}
                            style={{ width: 160 }}
                            options={TASK_SCENE_OPTIONS}
                          />
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            data-testid={`ai-task-quadrant-${index}`}
                            value={task.quadrant}
                            onChange={(value) => onTaskChange?.(index, { quadrant: value })}
                            allowClear
                            placeholder="四象限"
                            disabled={busy}
                            style={{ width: 160 }}
                            options={TASK_QUADRANT_OPTIONS}
                          />
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            data-testid={`ai-task-status-${index}`}
                            value={task.status}
                            onChange={(value) => onTaskChange?.(index, { status: value })}
                            allowClear
                            placeholder="任务状态"
                            disabled={busy}
                            style={{ width: 160 }}
                            options={TASK_STATUS_OPTIONS}
                          />
                        </Space>
                        <Checkbox
                          checked={task.isDailyPlan}
                          disabled={busy}
                          onChange={(event) => onTaskChange?.(index, { isDailyPlan: event.target.checked })}
                        >
                          安排到明天
                        </Checkbox>
                      </Space>
                    ) : (
                      <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                        <Space wrap>
                          <Text strong>{task.title}</Text>
                          {task.scene ? <Tag>{renderTaskSceneLabel(task.scene)}</Tag> : null}
                          {task.quadrant ? <Tag>{renderTaskQuadrantLabel(task.quadrant)}</Tag> : null}
                          {task.status ? <Tag>{renderTaskStatusLabel(task.status)}</Tag> : null}
                          {task.isDailyPlan ? <Tag color="gold">明日计划</Tag> : null}
                          {task.estimatedMinutes ? <Tag>{task.estimatedMinutes} 分钟</Tag> : null}
                          {formatAIAssistantTaskPlanDateLabel(task, activeDate) ? (
                            <Tag>{formatAIAssistantTaskPlanDateLabel(task, activeDate)}</Tag>
                          ) : null}
                          {task.startTime ? <Tag>开始 {task.startTime}</Tag> : null}
                          {task.endTime ? <Tag>结束 {task.endTime}</Tag> : null}
                        </Space>
                        {task.description ? (
                          <Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                            {task.description}
                          </Paragraph>
                        ) : null}
                      </Space>
                    )}
                    {onConfirmTask ? (
                      <div>
                        <Space wrap>
                          <Button
                            type="primary"
                            onClick={() => onConfirmTask(index)}
                            disabled={taskButtonDisabled(index)}
                            loading={pendingActionKey === `task:${index}`}
                          >
                            创建任务
                          </Button>
                          {onDismissTask ? (
                            <Button onClick={() => onDismissTask(index)} disabled={busy}>
                              忽略任务
                            </Button>
                          ) : null}
                          {onTaskChange ? (
                            <Button
                              data-testid={`ai-task-toggle-edit-${index}`}
                              onClick={() => toggleEditing(editingKey)}
                              disabled={busy}
                            >
                              {editing ? '收起编辑' : '调整后再创建'}
                            </Button>
                          ) : null}
                        </Space>
                        {renderValidationReason(taskValidationResults[index]?.reason)}
                      </div>
                    ) : null}
                  </Space>
                </div>
              );
            })}
          </Space>
        </Card>
      )) : null}

      {(parsed.taskUpdates?.length ?? 0) > 0 ? renderSection('taskUpdates', (
        <Card title="已有任务调整候选" variant="borderless">
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {(parsed.taskUpdates ?? []).map((candidate, index) => {
              const candidateId = taskUpdateIds[index] ?? `task-update:${index}`;
              const editingKey = `task-update:${candidateId}`;
              const editing = isEditing(editingKey);
              const selectedTask = availableTasks.find((task) => task.id === candidate.selectedTaskId);
              const rankedTargets = rankTaskUpdateTargets(candidate, availableTasks);
              const recommendedTargets = rankedTargets
                .filter((item) => item.score > 0)
                .slice(0, 3);

              return (
                <div key={candidateId}>
                  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                    {editing ? (
                      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        <Input
                          data-testid={`ai-task-update-hint-${index}`}
                          value={candidate.targetHint}
                          onChange={(event) => onTaskUpdateChange?.(index, { targetHint: event.target.value })}
                          placeholder="AI 识别到的目标任务线索"
                          disabled={busy}
                        />
                        <div data-testid={`ai-task-update-target-select-${index}`}>
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            value={candidate.selectedTaskId}
                            onChange={(value) => onTaskUpdateChange?.(index, { selectedTaskId: value })}
                            placeholder="选择要应用更新的已有任务"
                            disabled={busy}
                            showSearch
                            style={{ width: '100%' }}
                            filterOption={(inputValue, option) => (
                              typeof option?.label === 'string'
                                ? option.label.toLocaleLowerCase().includes(inputValue.toLocaleLowerCase())
                                : false
                            )}
                            options={rankedTargets.map(({ task }) => ({
                              value: task.id,
                              label: task.title,
                            }))}
                          />
                        </div>
                        {recommendedTargets.length > 0 ? (
                          <div>
                            <Text strong>推荐目标</Text>
                            <Space wrap style={{ width: '100%', marginTop: 8 }}>
                              {recommendedTargets.map(({ task }) => (
                                <Button
                                  key={task.id}
                                  size="small"
                                  type={candidate.selectedTaskId === task.id ? 'primary' : 'default'}
                                  onClick={() => onTaskUpdateChange?.(index, { selectedTaskId: task.id })}
                                  disabled={busy}
                                >
                                  直接选这个任务：{task.title}
                                </Button>
                              ))}
                            </Space>
                            <Paragraph type="secondary" style={{ marginTop: 8, marginBottom: 0 }}>
                              这里只是帮你缩小范围，最终仍需你手动确认目标任务。
                            </Paragraph>
                          </div>
                        ) : null}
                        {selectedTask ? (
                          <Paragraph
                            data-testid={`ai-task-update-selected-hint-${index}`}
                            type="secondary"
                            style={{ marginBottom: 0 }}
                          >
                            当前已选目标：{selectedTask.title}
                          </Paragraph>
                        ) : null}
                        <Input
                          data-testid={`ai-task-update-title-${index}`}
                          value={candidate.title ?? ''}
                          onChange={(event) => onTaskUpdateChange?.(
                            index,
                            { title: event.target.value.trim() ? event.target.value : undefined },
                          )}
                          placeholder="新任务标题（可选）"
                          disabled={busy}
                        />
                        <TextArea
                          data-testid={`ai-task-update-description-${index}`}
                          value={candidate.description ?? ''}
                          onChange={(event) => onTaskUpdateChange?.(
                            index,
                            { description: event.target.value.trim() ? event.target.value : undefined },
                          )}
                          placeholder="新任务说明（可选）"
                          disabled={busy}
                          rows={3}
                        />
                        <Space wrap>
                          <Input
                            data-testid={`ai-task-update-plan-date-${index}`}
                            value={candidate.planDate ?? ''}
                            onChange={(event) => onTaskUpdateChange?.(
                              index,
                              { planDate: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="新计划日期 YYYY-MM-DD"
                            disabled={busy}
                            style={{ width: 180 }}
                          />
                          <InputNumber
                            data-testid={`ai-task-update-estimated-minutes-${index}`}
                            value={candidate.estimatedMinutes}
                            onChange={(value) => onTaskUpdateChange?.(
                              index,
                              {
                                estimatedMinutes: typeof value === 'number' && value > 0
                                  ? value
                                  : undefined,
                              },
                            )}
                            placeholder="新预估分钟"
                            disabled={busy}
                            min={0}
                            style={{ width: 140 }}
                          />
                          <Input
                            data-testid={`ai-task-update-start-time-${index}`}
                            value={candidate.startTime ?? ''}
                            onChange={(event) => onTaskUpdateChange?.(
                              index,
                              { startTime: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="新开始时间 HH:mm"
                            disabled={busy}
                            style={{ width: 140 }}
                          />
                          <Input
                            data-testid={`ai-task-update-end-time-${index}`}
                            value={candidate.endTime ?? ''}
                            onChange={(event) => onTaskUpdateChange?.(
                              index,
                              { endTime: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="新结束时间 HH:mm"
                            disabled={busy}
                            style={{ width: 140 }}
                          />
                          <Input
                            data-testid={`ai-task-update-color-${index}`}
                            value={candidate.color ?? ''}
                            onChange={(event) => onTaskUpdateChange?.(
                              index,
                              { color: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="新颜色 #1677ff"
                            disabled={busy}
                            style={{ width: 140 }}
                          />
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            data-testid={`ai-task-update-scene-${index}`}
                            value={candidate.scene}
                            onChange={(value) => onTaskUpdateChange?.(index, { scene: value })}
                            allowClear
                            placeholder="新任务场景"
                            disabled={busy}
                            style={{ width: 160 }}
                            options={TASK_SCENE_OPTIONS}
                          />
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            data-testid={`ai-task-update-quadrant-${index}`}
                            value={candidate.quadrant}
                            onChange={(value) => onTaskUpdateChange?.(index, { quadrant: value })}
                            allowClear
                            placeholder="新四象限"
                            disabled={busy}
                            style={{ width: 160 }}
                            options={TASK_QUADRANT_OPTIONS}
                          />
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            data-testid={`ai-task-update-status-${index}`}
                            value={candidate.status}
                            onChange={(value) => onTaskUpdateChange?.(index, { status: value })}
                            allowClear
                            placeholder="新任务状态"
                            disabled={busy}
                            style={{ width: 160 }}
                            options={TASK_STATUS_OPTIONS}
                          />
                        </Space>
                      </Space>
                    ) : (
                      <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                        <Space wrap>
                          <Tag color="blue">线索: {candidate.targetHint}</Tag>
                          {selectedTask ? <Tag color="gold">目标: {selectedTask.title}</Tag> : null}
                          {candidate.planDate
                            ? <Tag>{formatAIAssistantTaskPlanDateLabel({ ...candidate, isDailyPlan: false }, activeDate)}</Tag>
                            : null}
                          {candidate.estimatedMinutes ? <Tag>{candidate.estimatedMinutes} 分钟</Tag> : null}
                          {candidate.startTime ? <Tag>开始 {candidate.startTime}</Tag> : null}
                          {candidate.endTime ? <Tag>结束 {candidate.endTime}</Tag> : null}
                          {candidate.color ? <Tag color={candidate.color}>颜色 {candidate.color}</Tag> : null}
                          {candidate.scene ? <Tag>{renderTaskSceneLabel(candidate.scene)}</Tag> : null}
                          {candidate.quadrant ? <Tag>{renderTaskQuadrantLabel(candidate.quadrant)}</Tag> : null}
                          {candidate.status ? <Tag>{renderTaskStatusLabel(candidate.status)}</Tag> : null}
                        </Space>
                        {candidate.title ? <Text strong>新标题: {candidate.title}</Text> : null}
                        {candidate.description ? (
                          <Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                            {candidate.description}
                          </Paragraph>
                        ) : null}
                      </Space>
                    )}
                    {onConfirmTaskUpdate ? (
                      <div>
                        <Space wrap>
                          <Button
                            type="primary"
                            onClick={() => onConfirmTaskUpdate(index)}
                            disabled={taskUpdateButtonDisabled(index)}
                            loading={pendingActionKey === `task-update:${index}`}
                          >
                            应用到已有任务
                          </Button>
                          {onDismissTaskUpdate ? (
                            <Button onClick={() => onDismissTaskUpdate(index)} disabled={busy}>
                              忽略这条调整
                            </Button>
                          ) : null}
                          {onTaskUpdateChange ? (
                            <Button
                              data-testid={`ai-task-update-toggle-edit-${index}`}
                              onClick={() => toggleEditing(editingKey)}
                              disabled={busy}
                            >
                              {editing ? '收起编辑' : '调整后再应用'}
                            </Button>
                          ) : null}
                        </Space>
                        {renderValidationReason(taskUpdateValidationResults[index]?.reason)}
                      </div>
                    ) : null}
                  </Space>
                </div>
              );
            })}
          </Space>
        </Card>
      )) : null}

      {projectProgressCandidates.length > 0 ? renderSection('projectProgress', (
        <Card title="项目进度候选" variant="borderless">
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {projectProgressCandidates.map((candidate, index) => {
              const candidateId = projectProgressIds[index] ?? `project-progress:${index}`;
              const editingKey = `project-progress:${candidateId}`;
              const editing = isEditing(editingKey);
              const selectedTask = projectTasks.find((task) => task.id === candidate.selectedTaskId);
              const rankedTargets = rankTaskUpdateTargets(
                { targetHint: candidate.targetHint },
                projectTasks,
              );
              const recommendedTargets = rankedTargets
                .filter((item) => item.score > 0)
                .slice(0, 3);
              const requiresValue = projectProgressModeRequiresValue(candidate.mode);

              return (
                <div key={candidateId}>
                  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                    {editing ? (
                      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        <Input
                          data-testid={`ai-project-progress-hint-${index}`}
                          value={candidate.targetHint}
                          onChange={(event) => onProjectProgressChange?.(index, { targetHint: event.target.value })}
                          placeholder="AI 识别到的项目线索"
                          disabled={busy}
                        />
                        <div data-testid={`ai-project-progress-target-select-${index}`}>
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            value={candidate.selectedTaskId}
                            onChange={(value) => onProjectProgressChange?.(index, { selectedTaskId: value })}
                            placeholder="选择要写入的项目任务"
                            disabled={busy}
                            showSearch
                            style={{ width: '100%' }}
                            filterOption={(inputValue, option) => (
                              typeof option?.label === 'string'
                                ? option.label.toLocaleLowerCase().includes(inputValue.toLocaleLowerCase())
                                : false
                            )}
                            options={rankedTargets.map(({ task }) => ({
                              value: task.id,
                              label: task.title,
                            }))}
                          />
                        </div>
                        {recommendedTargets.length > 0 ? (
                          <div>
                            <Text strong>推荐项目</Text>
                            <Space wrap style={{ width: '100%', marginTop: 8 }}>
                              {recommendedTargets.map(({ task }) => (
                                <Button
                                  key={task.id}
                                  size="small"
                                  type={candidate.selectedTaskId === task.id ? 'primary' : 'default'}
                                  onClick={() => onProjectProgressChange?.(index, { selectedTaskId: task.id })}
                                  disabled={busy}
                                >
                                  直接选这个项目：{task.title}
                                </Button>
                              ))}
                            </Space>
                          </div>
                        ) : null}
                        {selectedTask ? (
                          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
                            当前已选项目：{selectedTask.title}
                          </Paragraph>
                        ) : null}
                        <Space wrap>
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            data-testid={`ai-project-progress-mode-${index}`}
                            value={candidate.mode}
                            onChange={(value) => onProjectProgressChange?.(
                              index,
                              {
                                mode: value,
                                ...(projectProgressModeRequiresValue(value) ? {} : { value: undefined }),
                              },
                            )}
                            disabled={busy}
                            style={{ width: 180 }}
                            options={PROJECT_PROGRESS_MODE_OPTIONS}
                          />
                          {requiresValue ? (
                            <InputNumber
                              data-testid={`ai-project-progress-value-${index}`}
                              value={candidate.value}
                              onChange={(value) => onProjectProgressChange?.(
                                index,
                                {
                                  value: typeof value === 'number' && Number.isFinite(value)
                                    ? value
                                    : undefined,
                                },
                              )}
                              placeholder={candidate.mode === 'delta' ? '进度增量' : '当前进度值'}
                              disabled={busy}
                              style={{ width: 180 }}
                            />
                          ) : null}
                        </Space>
                        <TextArea
                          data-testid={`ai-project-progress-note-${index}`}
                          value={candidate.note ?? ''}
                          onChange={(event) => onProjectProgressChange?.(
                            index,
                            { note: event.target.value.trim() ? event.target.value : undefined },
                          )}
                          placeholder="备注（可选）"
                          disabled={busy}
                          rows={2}
                        />
                      </Space>
                    ) : (
                      <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                        <Space wrap>
                          <Tag color="blue">线索: {candidate.targetHint}</Tag>
                          <Tag color="purple">{getProjectProgressModeLabel(candidate.mode)}</Tag>
                          {selectedTask ? <Tag color="gold">项目: {selectedTask.title}</Tag> : null}
                          {requiresValue && candidate.value !== undefined ? <Tag>数值 {candidate.value}</Tag> : null}
                        </Space>
                        {candidate.note ? (
                          <Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                            {candidate.note}
                          </Paragraph>
                        ) : null}
                      </Space>
                    )}
                    {onConfirmProjectProgress ? (
                      <div>
                        <Space wrap>
                          <Button
                            type="primary"
                            onClick={() => onConfirmProjectProgress(index)}
                            disabled={projectProgressButtonDisabled(index)}
                            loading={pendingActionKey === `project-progress:${index}`}
                          >
                            确认项目进度
                          </Button>
                          {onDismissProjectProgress ? (
                            <Button onClick={() => onDismissProjectProgress(index)} disabled={busy}>
                              忽略项目进度
                            </Button>
                          ) : null}
                          {onProjectProgressChange ? (
                            <Button
                              data-testid={`ai-project-progress-toggle-edit-${index}`}
                              onClick={() => toggleEditing(editingKey)}
                              disabled={busy}
                            >
                              {editing ? '收起编辑' : '调整后再确认'}
                            </Button>
                          ) : null}
                        </Space>
                        {renderValidationReason(projectProgressValidationResults[index]?.reason)}
                      </div>
                    ) : null}
                  </Space>
                </div>
              );
            })}
          </Space>
        </Card>
      )) : null}

      {focusCandidates.length > 0 ? renderSection('focus', (
        <Card title="专注补记候选" variant="borderless">
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {focusCandidates.map((candidate, index) => {
              const candidateId = focusIds[index] ?? `focus:${index}`;
              const editingKey = `focus:${candidateId}`;
              const editing = isEditing(editingKey);
              const selectedTask = availableTasks.find((task) => task.id === candidate.selectedTaskId);
              const selectedHabit = availableHabits.find((habit) => habit.id === candidate.selectedHabitId);
              const recommendedTasks = rankFocusTaskTargets(candidate, availableTasks)
                .filter((item) => item.score > 0)
                .slice(0, 3);
              const recommendedHabits = rankFocusHabitTargets(candidate, availableHabits)
                .filter((item) => item.score > 0)
                .slice(0, 3);

              return (
                <div key={candidateId}>
                  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                    {editing ? (
                      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        <Space wrap>
                          <Input
                            value={candidate.date ?? ''}
                            onChange={(event) => onFocusChange?.(
                              index,
                              { date: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="日期 YYYY-MM-DD"
                            disabled={busy}
                            style={{ width: 180 }}
                          />
                          <Input
                            value={candidate.startTime ?? ''}
                            onChange={(event) => onFocusChange?.(
                              index,
                              { startTime: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="开始 HH:mm"
                            disabled={busy}
                            style={{ width: 140 }}
                          />
                          <Input
                            value={candidate.endTime ?? ''}
                            onChange={(event) => onFocusChange?.(
                              index,
                              { endTime: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="结束 HH:mm"
                            disabled={busy}
                            style={{ width: 140 }}
                          />
                          <InputNumber
                            value={candidate.duration}
                            onChange={(value) => onFocusChange?.(
                              index,
                              {
                                duration: typeof value === 'number' && value > 0 ? value : undefined,
                              },
                            )}
                            placeholder="分钟"
                            disabled={busy}
                            min={1}
                            style={{ width: 120 }}
                          />
                        </Space>
                        <Input
                          value={candidate.tag ?? ''}
                          onChange={(event) => onFocusChange?.(
                            index,
                            { tag: event.target.value.trim() ? event.target.value : undefined },
                          )}
                          placeholder="专注标签"
                          disabled={busy}
                        />
                        <TextArea
                          value={candidate.content ?? ''}
                          onChange={(event) => onFocusChange?.(
                            index,
                            { content: event.target.value.trim() ? event.target.value : undefined },
                          )}
                          placeholder="内容说明（可选）"
                          disabled={busy}
                          rows={3}
                        />
                        <Input
                          value={candidate.taskTargetHint ?? ''}
                          onChange={(event) => onFocusChange?.(
                            index,
                            { taskTargetHint: event.target.value.trim() ? event.target.value : undefined },
                          )}
                          placeholder="任务线索（可选）"
                          disabled={busy}
                        />
                        <Select
                          classNames={aiCandidateSelectClassNames}
                          value={candidate.selectedTaskId}
                          onChange={(value) => onFocusChange?.(index, { selectedTaskId: value })}
                          allowClear
                          placeholder="关联已有任务（可选）"
                          disabled={busy}
                          options={availableTasks.map((task) => ({
                            label: task.title,
                            value: task.id,
                          }))}
                        />
                        <Input
                          value={candidate.habitTargetHint ?? ''}
                          onChange={(event) => onFocusChange?.(
                            index,
                            { habitTargetHint: event.target.value.trim() ? event.target.value : undefined },
                          )}
                          placeholder="习惯线索（可选）"
                          disabled={busy}
                        />
                        <Select
                          classNames={aiCandidateSelectClassNames}
                          value={candidate.selectedHabitId}
                          onChange={(value) => onFocusChange?.(index, { selectedHabitId: value })}
                          allowClear
                          placeholder="关联已有习惯（可选）"
                          disabled={busy}
                          options={availableHabits.map((habit) => ({
                            label: habit.title,
                            value: habit.id,
                          }))}
                        />
                        <Checkbox
                          checked={candidate.isConcurrent ?? false}
                          disabled={busy}
                          onChange={(event) => onFocusChange?.(index, { isConcurrent: event.target.checked })}
                        >
                          允许与已有专注记录重叠
                        </Checkbox>
                      </Space>
                    ) : (
                      <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                        <Space wrap>
                          {candidate.date ? <Tag>{candidate.date}</Tag> : null}
                          {candidate.startTime ? <Tag>{candidate.startTime}</Tag> : null}
                          {candidate.endTime ? <Tag>{candidate.endTime}</Tag> : null}
                          {candidate.duration ? <Tag>{candidate.duration} 分钟</Tag> : null}
                          {candidate.tag ? <Tag color="blue">{candidate.tag}</Tag> : null}
                          {candidate.isConcurrent ? <Tag color="orange">允许重叠</Tag> : null}
                          {selectedTask ? <Tag color="gold">任务: {selectedTask.title}</Tag> : null}
                          {selectedHabit ? <Tag color="green">习惯: {selectedHabit.title}</Tag> : null}
                        </Space>
                        {candidate.content ? (
                          <Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                            {candidate.content}
                          </Paragraph>
                        ) : null}
                        {candidate.taskTargetHint ? (
                          <Text type="secondary">任务线索: {candidate.taskTargetHint}</Text>
                        ) : null}
                        {candidate.habitTargetHint ? (
                          <Text type="secondary">习惯线索: {candidate.habitTargetHint}</Text>
                        ) : null}
                      </Space>
                    )}
                    {recommendedTasks.length > 0 ? (
                      <div>
                        <Space wrap>
                          <Text type="secondary">推荐任务:</Text>
                          {recommendedTasks.map(({ task }) => (
                            <Button
                              key={task.id}
                              size="small"
                              onClick={() => onFocusChange?.(index, { selectedTaskId: task.id })}
                              disabled={busy}
                            >
                              {task.title}
                            </Button>
                          ))}
                        </Space>
                      </div>
                    ) : null}
                    {recommendedHabits.length > 0 ? (
                      <div>
                        <Space wrap>
                          <Text type="secondary">推荐习惯:</Text>
                          {recommendedHabits.map(({ habit }) => (
                            <Button
                              key={habit.id}
                              size="small"
                              onClick={() => onFocusChange?.(index, { selectedHabitId: habit.id })}
                              disabled={busy}
                            >
                              {habit.title}
                            </Button>
                          ))}
                        </Space>
                      </div>
                    ) : null}
                    {onConfirmFocus ? (
                      <div>
                        <Space wrap>
                          <Button
                            type="primary"
                            onClick={() => onConfirmFocus(index)}
                            disabled={focusButtonDisabled(index)}
                            loading={pendingActionKey === `focus:${index}`}
                          >
                            补记专注
                          </Button>
                          {onDismissFocus ? (
                            <Button onClick={() => onDismissFocus(index)} disabled={busy}>
                              忽略专注补记
                            </Button>
                          ) : null}
                          {onFocusChange ? (
                            <Button onClick={() => toggleEditing(editingKey)} disabled={busy}>
                              {editing ? '收起编辑' : '调整后再补记'}
                            </Button>
                          ) : null}
                        </Space>
                        {renderValidationReason(focusValidationResults[index]?.reason)}
                      </div>
                    ) : null}
                  </Space>
                </div>
              );
            })}
          </Space>
        </Card>
      )) : null}

      {habitRecordCandidates.length > 0 ? renderSection('habitRecord', (
        <Card title="习惯打卡候选" variant="borderless">
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {habitRecordCandidates.map((candidate, index) => {
              const candidateId = habitRecordIds[index] ?? `habit-record:${index}`;
              const editingKey = `habit-record:${candidateId}`;
              const editing = isEditing(editingKey);
              const selectedHabit = availableHabits.find((habit) => habit.id === candidate.selectedHabitId);
              const recommendedHabits = rankHabitRecordTargets(candidate, availableHabits)
                .filter((item) => item.score > 0)
                .slice(0, 3);

              return (
                <div key={candidateId}>
                  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                    {editing ? (
                      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        <Input
                          value={candidate.habitTargetHint}
                          onChange={(event) => onHabitRecordChange?.(
                            index,
                            { habitTargetHint: event.target.value },
                          )}
                          placeholder="习惯线索"
                          disabled={busy}
                        />
                        <Select
                          classNames={aiCandidateSelectClassNames}
                          value={candidate.selectedHabitId}
                          onChange={(value) => onHabitRecordChange?.(index, { selectedHabitId: value })}
                          allowClear
                          placeholder="选择已有习惯"
                          disabled={busy}
                          options={availableHabits.map((habit) => ({
                            label: habit.title,
                            value: habit.id,
                          }))}
                        />
                        <Space wrap>
                          <Input
                            value={candidate.date ?? ''}
                            onChange={(event) => onHabitRecordChange?.(
                              index,
                              { date: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="日期 YYYY-MM-DD"
                            disabled={busy}
                            style={{ width: 180 }}
                          />
                          <InputNumber
                            value={candidate.value}
                            onChange={(value) => onHabitRecordChange?.(
                              index,
                              {
                                value: typeof value === 'number' && value >= 0 ? value : undefined,
                              },
                            )}
                            placeholder="打卡值"
                            disabled={busy}
                            min={0}
                            style={{ width: 140 }}
                          />
                        </Space>
                        <TextArea
                          value={candidate.note ?? ''}
                          onChange={(event) => onHabitRecordChange?.(
                            index,
                            { note: event.target.value.trim() ? event.target.value : undefined },
                          )}
                          placeholder="备注（可选）"
                          disabled={busy}
                          rows={3}
                        />
                      </Space>
                    ) : (
                      <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                        <Space wrap>
                          <Tag color="blue">线索: {candidate.habitTargetHint}</Tag>
                          {selectedHabit ? <Tag color="green">习惯: {selectedHabit.title}</Tag> : null}
                          {candidate.date ? <Tag>{candidate.date}</Tag> : null}
                          {candidate.value !== undefined ? <Tag>{candidate.value}</Tag> : null}
                        </Space>
                        {candidate.note ? (
                          <Paragraph style={{ marginBottom: 0, whiteSpace: 'pre-wrap' }}>
                            {candidate.note}
                          </Paragraph>
                        ) : null}
                      </Space>
                    )}
                    {recommendedHabits.length > 0 ? (
                      <div>
                        <Space wrap>
                          <Text type="secondary">推荐习惯:</Text>
                          {recommendedHabits.map(({ habit }) => (
                            <Button
                              key={habit.id}
                              size="small"
                              onClick={() => onHabitRecordChange?.(index, { selectedHabitId: habit.id })}
                              disabled={busy}
                            >
                              {habit.title}
                            </Button>
                          ))}
                        </Space>
                      </div>
                    ) : null}
                    {onConfirmHabitRecord ? (
                      <div>
                        <Space wrap>
                          <Button
                            type="primary"
                            onClick={() => onConfirmHabitRecord(index)}
                            disabled={habitRecordButtonDisabled(index)}
                            loading={pendingActionKey === `habit-record:${index}`}
                          >
                            记录习惯打卡
                          </Button>
                          {onDismissHabitRecord ? (
                            <Button onClick={() => onDismissHabitRecord(index)} disabled={busy}>
                              忽略习惯打卡
                            </Button>
                          ) : null}
                          {onHabitRecordChange ? (
                            <Button onClick={() => toggleEditing(editingKey)} disabled={busy}>
                              {editing ? '收起编辑' : '调整后再记录'}
                            </Button>
                          ) : null}
                        </Space>
                        {renderValidationReason(habitRecordValidationResults[index]?.reason)}
                      </div>
                    ) : null}
                  </Space>
                </div>
              );
            })}
          </Space>
        </Card>
      )) : null}

      {habitCandidates.length > 0 ? renderSection('habit', (
        <Card title="新习惯候选" variant="borderless">
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {habitCandidates.map((candidate, index) => {
              const candidateId = habitIds[index] ?? `habit:${index}`;
              const editingKey = `habit:${candidateId}`;
              const editing = isEditing(editingKey);
              const frequencyDaysText = candidate.frequency.days?.join(', ') ?? '';

              return (
                <div key={candidateId}>
                  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                    {editing ? (
                      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        <Input
                          value={candidate.title}
                          onChange={(event) => onHabitChange?.(index, { title: event.target.value })}
                          placeholder="习惯标题"
                          disabled={busy}
                        />
                        <Space wrap>
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            value={candidate.type}
                            onChange={(value) => onHabitChange?.(index, { type: value })}
                            disabled={busy}
                            style={{ width: 140 }}
                            options={HABIT_TYPE_OPTIONS}
                          />
                          <InputNumber
                            value={candidate.goal}
                            onChange={(value) => onHabitChange?.(
                              index,
                              {
                                goal: typeof value === 'number' && value > 0 ? value : candidate.goal,
                              },
                            )}
                            min={1}
                            disabled={busy}
                            style={{ width: 140 }}
                          />
                          <Input
                            value={candidate.unit}
                            onChange={(event) => onHabitChange?.(index, { unit: event.target.value })}
                            placeholder="单位"
                            disabled={busy}
                            style={{ width: 140 }}
                          />
                        </Space>
                        <Space wrap>
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            value={candidate.frequency.type}
                            onChange={(value) => onHabitChange?.(
                              index,
                              {
                                frequency: {
                                  type: value,
                                  ...(value === 'weekly' || value === 'monthly'
                                    ? { days: candidate.frequency.days }
                                    : {}),
                                  ...(value === 'custom'
                                    ? { interval: candidate.frequency.interval }
                                    : {}),
                                },
                              },
                            )}
                            disabled={busy}
                            style={{ width: 160 }}
                            options={HABIT_FREQUENCY_OPTIONS}
                          />
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            value={candidate.timeOfDay}
                            onChange={(value) => onHabitChange?.(index, { timeOfDay: value })}
                            allowClear
                            disabled={busy}
                            placeholder="建议时段"
                            style={{ width: 160 }}
                            options={HABIT_TIME_OF_DAY_OPTIONS}
                          />
                        </Space>
                        {(candidate.frequency.type === 'weekly' || candidate.frequency.type === 'monthly') ? (
                          <Input
                            value={frequencyDaysText}
                            onChange={(event) => onHabitChange?.(
                              index,
                              {
                                frequency: {
                                  ...candidate.frequency,
                                  days: parseNumericList(event.target.value, {
                                    min: candidate.frequency.type === 'weekly' ? 0 : 1,
                                    max: candidate.frequency.type === 'weekly' ? 6 : 31,
                                  }),
                                },
                              },
                            )}
                            placeholder={candidate.frequency.type === 'weekly' ? '周几，如 1,3,5' : '每月几号，如 1,15,30'}
                            disabled={busy}
                          />
                        ) : null}
                        {candidate.frequency.type === 'custom' ? (
                          <InputNumber
                            value={candidate.frequency.interval}
                            onChange={(value) => onHabitChange?.(
                              index,
                              {
                                frequency: {
                                  ...candidate.frequency,
                                  interval: typeof value === 'number' && value > 0 ? value : undefined,
                                },
                              },
                            )}
                            placeholder="每隔几天"
                            disabled={busy}
                            min={1}
                            style={{ width: 180 }}
                          />
                        ) : null}
                        <Checkbox
                          checked={candidate.initialRecord !== null && candidate.initialRecord !== undefined}
                          disabled={busy}
                          onChange={(event) => onHabitChange?.(
                            index,
                            {
                              initialRecord: event.target.checked
                                ? (candidate.initialRecord ?? {})
                                : null,
                            },
                          )}
                        >
                          创建后顺带补一条首条打卡
                        </Checkbox>
                        {candidate.initialRecord ? (
                          <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                            <Space wrap>
                              <Input
                                value={candidate.initialRecord.date ?? ''}
                                onChange={(event) => onHabitInitialRecordChange?.(
                                  index,
                                  { date: event.target.value.trim() ? event.target.value : undefined },
                                )}
                                placeholder="首条打卡日期 YYYY-MM-DD"
                                disabled={busy}
                                style={{ width: 220 }}
                              />
                              <InputNumber
                                value={candidate.initialRecord.value}
                                onChange={(value) => onHabitInitialRecordChange?.(
                                  index,
                                  {
                                    value: typeof value === 'number' && value >= 0 ? value : undefined,
                                  },
                                )}
                                placeholder="首条打卡值"
                                disabled={busy}
                                min={0}
                                style={{ width: 160 }}
                              />
                            </Space>
                            <TextArea
                              value={candidate.initialRecord.note ?? ''}
                              onChange={(event) => onHabitInitialRecordChange?.(
                                index,
                                { note: event.target.value.trim() ? event.target.value : undefined },
                              )}
                              placeholder="首条打卡备注（可选）"
                              disabled={busy}
                              rows={3}
                            />
                          </Space>
                        ) : null}
                      </Space>
                    ) : (
                      <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                        <Space wrap>
                          <Text strong>{candidate.title}</Text>
                          <Tag>{candidate.type}</Tag>
                          <Tag>{candidate.goal} {candidate.unit}</Tag>
                          <Tag>{formatHabitFrequency(candidate)}</Tag>
                          {candidate.timeOfDay ? <Tag>{formatTimeOfDayLabel(candidate.timeOfDay)}</Tag> : null}
                          {candidate.initialRecord ? <Tag color="gold">含首条打卡</Tag> : null}
                        </Space>
                        {candidate.initialRecord ? (
                          <Paragraph type="secondary" style={{ marginBottom: 0 }}>
                            首条打卡: {candidate.initialRecord.date ?? '使用当前日期'}
                            {candidate.initialRecord.value !== undefined ? `，值 ${candidate.initialRecord.value}` : ''}
                            {candidate.initialRecord.note ? `，备注 ${candidate.initialRecord.note}` : ''}
                          </Paragraph>
                        ) : null}
                      </Space>
                    )}
                    {onConfirmHabit ? (
                      <div>
                        <Space wrap>
                          <Button
                            type="primary"
                            onClick={() => onConfirmHabit(index)}
                            disabled={habitButtonDisabled(index)}
                            loading={pendingActionKey === `habit:${index}`}
                          >
                            {candidate.initialRecord ? '创建并打卡' : '创建习惯'}
                          </Button>
                          {onDismissHabit ? (
                            <Button onClick={() => onDismissHabit(index)} disabled={busy}>
                              忽略新习惯
                            </Button>
                          ) : null}
                          {onHabitChange ? (
                            <Button onClick={() => toggleEditing(editingKey)} disabled={busy}>
                              {editing ? '收起编辑' : '调整后再创建'}
                            </Button>
                          ) : null}
                        </Space>
                        {renderValidationReason(habitValidationResults[index]?.reason)}
                      </div>
                    ) : null}
                  </Space>
                </div>
              );
            })}
          </Space>
        </Card>
      )) : null}

      {parsed.dailySummaryDraft ? renderSection('dailySummary', (
        <DraftBlock
          title={parsed.dailySummaryDraft.showInLibrary === false ? '今日总结草稿（不展示到日记库）' : '今日总结草稿'}
          text={parsed.dailySummaryDraft.appendText}
          editor={(
            <Space orientation="vertical" size={8} style={{ width: '100%' }}>
              <TextArea
                data-testid="ai-daily-summary-edit"
                value={parsed.dailySummaryDraft.appendText}
                onChange={(event) => onDailySummaryChange?.({ appendText: event.target.value })}
                disabled={busy}
                rows={5}
                placeholder="先调整草稿，再写入今日总结"
              />
              <Checkbox
                data-testid="ai-daily-summary-show-in-library"
                checked={parsed.dailySummaryDraft.showInLibrary !== false}
                onChange={(event) => onDailySummaryChange?.({ showInLibrary: event.target.checked })}
                disabled={busy}
              >
                展示到日记库
              </Checkbox>
              <Text type="secondary">
                {parsed.dailySummaryDraft.showInLibrary === false
                  ? '当前建议：不展示到日记库。'
                  : '当前建议：展示到日记库，或沿用现有可见性。'}
              </Text>
            </Space>
          )}
          editing={isEditing('daily-summary')}
          actionLabel="写入今日总结"
          actionDisabled={busy}
          actionLoading={pendingActionKey === 'daily-summary'}
          onConfirm={onConfirmDailySummary}
          secondaryActionLabel="忽略今日总结"
          onSecondaryAction={onDismissDailySummary}
          editActionLabel={onDailySummaryChange ? (isEditing('daily-summary') ? '收起编辑' : '调整后再写入') : undefined}
          onEditAction={onDailySummaryChange ? () => toggleEditing('daily-summary') : undefined}
          confirmDisabled={
            !parsed.dailySummaryDraft.appendText.trim()
            && parsed.dailySummaryDraft.showInLibrary === undefined
          }
        />
      )) : null}

      {parsed.weeklyReviewDraft ? renderSection('weeklyReview', (
        <Card
          size="small"
          title={`周回顾草稿${parsed.weeklyReviewDraft.weekTarget === 'previous' ? '（追加到上周）' : ''}`}
        >
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {isEditing('weekly-review') ? (
              <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                <div>
                  <Text strong>回顾补充</Text>
                  <TextArea
                    data-testid="ai-weekly-review-content-edit"
                    value={parsed.weeklyReviewDraft.contentAppend ?? ''}
                    onChange={(event) => onWeeklyReviewChange?.({ contentAppend: event.target.value })}
                    disabled={busy}
                    rows={4}
                    placeholder="补充本周的文字回顾"
                  />
                </div>
                <div>
                  <Text strong>下周计划补充</Text>
                  <TextArea
                    data-testid="ai-weekly-review-next-plan-edit"
                    value={parsed.weeklyReviewDraft.nextWeekPlanAppend ?? ''}
                    onChange={(event) => onWeeklyReviewChange?.({ nextWeekPlanAppend: event.target.value })}
                    disabled={busy}
                    rows={4}
                    placeholder="补充下周的文字安排"
                  />
                </div>
              </Space>
            ) : (
              <>
                {parsed.weeklyReviewDraft.contentAppend ? (
                  <div>
                    <Text strong>回顾补充</Text>
                    <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                      {parsed.weeklyReviewDraft.contentAppend}
                    </Paragraph>
                  </div>
                ) : null}
                {parsed.weeklyReviewDraft.nextWeekPlanAppend ? (
                  <div>
                    <Text strong>下周计划补充</Text>
                    <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                      {parsed.weeklyReviewDraft.nextWeekPlanAppend}
                    </Paragraph>
                  </div>
                ) : null}
              </>
            )}
            {onConfirmWeeklyReview ? (
              <div>
                <Space wrap>
                  <Button
                    type="primary"
                    onClick={onConfirmWeeklyReview}
                    disabled={busy || !hasWeeklyReviewContent(parsed.weeklyReviewDraft)}
                    loading={pendingActionKey === 'weekly-review'}
                  >
                    写入本周周回顾
                  </Button>
                  {onDismissWeeklyReview ? (
                    <Button onClick={onDismissWeeklyReview} disabled={busy}>
                      忽略周回顾
                    </Button>
                  ) : null}
                  {onWeeklyReviewChange ? (
                    <Button
                      data-testid="ai-weekly-review-toggle-edit"
                      onClick={() => toggleEditing('weekly-review')}
                      disabled={busy}
                    >
                      {isEditing('weekly-review') ? '收起编辑' : '调整后再写入'}
                    </Button>
                  ) : null}
                </Space>
              </div>
            ) : null}
          </Space>
        </Card>
      )) : null}

      {(parsed.memoryDrafts?.length ?? 0) > 0 ? renderSection('memoryDrafts', (
        <Card size="small" title="记忆草稿">
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {(parsed.memoryDrafts ?? []).map((draft, index) => (
              <Card key={`memory-draft:${index}`} size="small">
                <Space orientation="vertical" size={10} style={{ width: '100%' }}>
                  <Space wrap>
                    <Text strong>{draft.title}</Text>
                    <Tag color="blue">{MEMORY_KIND_LABELS[draft.kind]}</Tag>
                    <Tag color={MEMORY_RISK_COLORS[draft.riskLevel]}>
                      {MEMORY_RISK_LABELS[draft.riskLevel]}
                    </Tag>
                    <Tag>{Math.round(draft.confidence * 100)}%</Tag>
                  </Space>
                  <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
                    {draft.summary}
                  </Paragraph>
                  {draft.sourceRefs.length > 0 ? (
                    <Paragraph type="secondary" style={{ marginBottom: 0 }}>
                      来源：{formatMemorySourceRefs(draft)}
                    </Paragraph>
                  ) : null}
                  <Space wrap>
                    {onSaveMemoryDraftAsPending ? (
                      <Button
                        type="primary"
                        onClick={() => onSaveMemoryDraftAsPending(index)}
                        disabled={busy}
                        loading={pendingActionKey === `memory-pending:${index}`}
                      >
                        加入记忆中心
                      </Button>
                    ) : null}
                    {onConfirmMemoryDraft ? (
                      <Button
                        onClick={() => onConfirmMemoryDraft(index)}
                        disabled={busy}
                        loading={pendingActionKey === `memory-active:${index}`}
                      >
                        直接记住
                      </Button>
                    ) : null}
                    {onDismissMemoryDraft ? (
                      <Button onClick={() => onDismissMemoryDraft(index)} disabled={busy}>
                        忽略记忆
                      </Button>
                    ) : null}
                  </Space>
                </Space>
              </Card>
            ))}
          </Space>
        </Card>
      )) : null}

      {parsed.sleepCandidate ? renderSection('sleep', (
        <Card size="small" title={isDietRecordSource ? '睡眠补记候选' : '睡眠候选'}>
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {isEditing('sleep') ? (
              <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                <Input
                  data-testid="ai-sleep-date-edit"
                  value={parsed.sleepCandidate.date ?? ''}
                  onChange={(event) => onSleepChange?.(
                    { date: event.target.value.trim() ? event.target.value : undefined },
                  )}
                  placeholder="日期 YYYY-MM-DD"
                  disabled={busy}
                />
                <Space wrap>
                  <Input
                    data-testid="ai-sleep-bedtime-edit"
                    value={parsed.sleepCandidate.bedtime ?? ''}
                    onChange={(event) => onSleepChange?.(
                      { bedtime: event.target.value.trim() ? event.target.value : undefined },
                    )}
                    placeholder="入睡时间 HH:mm"
                    disabled={busy}
                    style={{ width: 180 }}
                  />
                  <Input
                    data-testid="ai-sleep-waketime-edit"
                    value={parsed.sleepCandidate.wakeTime ?? ''}
                    onChange={(event) => onSleepChange?.(
                      { wakeTime: event.target.value.trim() ? event.target.value : undefined },
                    )}
                    placeholder="起床时间 HH:mm"
                    disabled={busy}
                    style={{ width: 180 }}
                  />
                </Space>
                <TextArea
                  data-testid="ai-sleep-note-edit"
                  value={parsed.sleepCandidate.note ?? ''}
                  onChange={(event) => onSleepChange?.(
                    { note: event.target.value.trim() ? event.target.value : undefined },
                  )}
                  placeholder="备注（可选）"
                  disabled={busy}
                  rows={3}
                />
                <InputNumber
                  data-testid="ai-sleep-quality-edit"
                  value={parsed.sleepCandidate.quality}
                  onChange={(value) => onSleepChange?.(
                    {
                      quality: typeof value === 'number' && value >= 1 && value <= 5
                        ? value as NonNullable<AIAssistantSleepCandidate['quality']>
                        : undefined,
                    },
                  )}
                  placeholder="睡眠质量 1-5"
                  disabled={busy}
                  min={1}
                  max={5}
                  style={{ width: 180 }}
                />
                <Space wrap>
                  <InputNumber
                    data-testid="ai-sleep-latency-edit"
                    value={parsed.sleepCandidate.sleepLatencyMinutes}
                    onChange={(value) => onSleepChange?.(
                      {
                        sleepLatencyMinutes: typeof value === 'number' && value >= 0
                          ? Math.floor(value)
                          : undefined,
                      },
                    )}
                    placeholder="入睡耗时(分钟)"
                    disabled={busy}
                    min={0}
                    style={{ width: 180 }}
                  />
                  <InputNumber
                    data-testid="ai-sleep-awakenings-edit"
                    value={parsed.sleepCandidate.nightAwakenings}
                    onChange={(value) => onSleepChange?.(
                      {
                        nightAwakenings: typeof value === 'number' && value >= 0
                          ? Math.floor(value)
                          : undefined,
                      },
                    )}
                    placeholder="夜醒次数"
                    disabled={busy}
                    min={0}
                    style={{ width: 160 }}
                  />
                  <Select
                    classNames={aiCandidateSelectClassNames}
                    data-testid="ai-sleep-wake-energy-edit"
                    value={parsed.sleepCandidate.wakeEnergy}
                    onChange={(value) => onSleepChange?.(
                      {
                        wakeEnergy: typeof value === 'number' && value >= 1 && value <= 5
                          ? value as NonNullable<AIAssistantSleepCandidate['wakeEnergy']>
                          : undefined,
                      },
                    )}
                    options={SLEEP_WAKE_ENERGY_OPTIONS}
                    placeholder="起床精力"
                    disabled={busy}
                    allowClear
                    style={{ width: 200 }}
                  />
                </Space>
                <Input
                  data-testid="ai-sleep-tags-edit"
                  value={(parsed.sleepCandidate.tags ?? []).join(', ')}
                  onChange={(event) => onSleepChange?.(
                    { tags: parseStringList(event.target.value) },
                  )}
                  placeholder="影响标签，用逗号分隔"
                  disabled={busy}
                />
                <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                  <Text strong>午睡（可选）</Text>
                  {(parsed.sleepCandidate.naps ?? []).map((nap, index) => (
                    <Space
                      key={`sleep-nap:${index}`}
                      wrap
                      style={{ width: '100%' }}
                    >
                      <Input
                        data-testid={`ai-sleep-nap-start-${index}`}
                        value={nap.startTime ?? ''}
                        onChange={(event) => onSleepNapChange(
                          index,
                          {
                            startTime: event.target.value.trim() ? event.target.value : undefined,
                          },
                        )}
                        placeholder="开始 HH:mm"
                        disabled={busy}
                        style={{ width: 140 }}
                      />
                      <Input
                        data-testid={`ai-sleep-nap-end-${index}`}
                        value={nap.endTime ?? ''}
                        onChange={(event) => onSleepNapChange(
                          index,
                          {
                            endTime: event.target.value.trim() ? event.target.value : undefined,
                          },
                        )}
                        placeholder="结束 HH:mm"
                        disabled={busy}
                        style={{ width: 140 }}
                      />
                      <InputNumber
                        data-testid={`ai-sleep-nap-duration-${index}`}
                        value={nap.duration}
                        onChange={(value) => onSleepNapChange(
                          index,
                          {
                            duration: typeof value === 'number' && Number.isInteger(value) && value > 0
                              ? value
                              : undefined,
                          },
                        )}
                        placeholder="时长(分钟)"
                        disabled={busy}
                        min={1}
                        style={{ width: 140 }}
                      />
                      <Input
                        data-testid={`ai-sleep-nap-note-${index}`}
                        value={nap.note ?? ''}
                        onChange={(event) => onSleepNapChange(
                          index,
                          {
                            note: event.target.value.trim() ? event.target.value : undefined,
                          },
                        )}
                        placeholder="午睡备注"
                        disabled={busy}
                        style={{ width: 220 }}
                      />
                      <Button
                        data-testid={`ai-sleep-remove-nap-${index}`}
                        onClick={() => onRemoveSleepNap(index)}
                        disabled={busy}
                      >
                        删除午睡
                      </Button>
                    </Space>
                  ))}
                  <div>
                    <Button data-testid="ai-sleep-add-nap" onClick={onAddSleepNap} disabled={busy}>
                      新增一段午睡
                    </Button>
                  </div>
                </Space>
              </Space>
            ) : (
              <>
                <Space wrap>
                  {parsed.sleepCandidate.date ? <Tag>{parsed.sleepCandidate.date}</Tag> : null}
                  {parsed.sleepCandidate.bedtime ? <Tag>入睡 {parsed.sleepCandidate.bedtime}</Tag> : null}
                  {parsed.sleepCandidate.wakeTime ? <Tag>起床 {parsed.sleepCandidate.wakeTime}</Tag> : null}
                  {parsed.sleepCandidate.quality ? <Tag>{renderSleepQualityLabel(parsed.sleepCandidate.quality)}</Tag> : null}
                  {parsed.sleepCandidate.sleepLatencyMinutes !== undefined
                    ? <Tag>{`入睡耗时 ${parsed.sleepCandidate.sleepLatencyMinutes} 分钟`}</Tag>
                    : null}
                  {parsed.sleepCandidate.nightAwakenings !== undefined
                    ? <Tag>{`夜醒 ${parsed.sleepCandidate.nightAwakenings} 次`}</Tag>
                    : null}
                  {parsed.sleepCandidate.wakeEnergy
                    ? <Tag>{`起床精力 ${parsed.sleepCandidate.wakeEnergy}/5`}</Tag>
                    : null}
                </Space>
                {parsed.sleepCandidate.tags && parsed.sleepCandidate.tags.length > 0 ? (
                  <Space wrap>
                    {parsed.sleepCandidate.tags.map((tag) => (
                      <Tag key={tag}>{renderSleepTagLabel(tag)}</Tag>
                    ))}
                  </Space>
                ) : null}
                {parsed.sleepCandidate.naps && parsed.sleepCandidate.naps.length > 0 ? (
                  <Space wrap>
                    {parsed.sleepCandidate.naps.map((nap, index) => {
                      const label = formatSleepNapLabel(nap);
                      return label ? <Tag key={`sleep-nap-label:${index}`}>{label}</Tag> : null;
                    })}
                  </Space>
                ) : null}
                {parsed.sleepCandidate.note ? (
                  <Paragraph style={{ marginBottom: 0 }}>
                    {parsed.sleepCandidate.note}
                  </Paragraph>
                ) : null}
              </>
            )}
    {onConfirmSleep ? (
              <div>
                <Space wrap>
                  <Button
                    type="primary"
                    onClick={onConfirmSleep}
                    disabled={sleepButtonDisabled}
                    loading={pendingActionKey === 'sleep'}
                  >
                    {isDietRecordSource ? '补记睡眠' : '记录睡眠'}
                  </Button>
                  {onDismissSleep ? (
                    <Button onClick={onDismissSleep} disabled={busy}>
                      {isDietRecordSource ? '忽略这条睡眠补记' : '忽略睡眠'}
                    </Button>
                  ) : null}
                  {onSleepChange ? (
                    <Button
                      data-testid="ai-sleep-toggle-edit"
                      onClick={() => toggleEditing('sleep')}
                      disabled={busy}
                    >
                      {isEditing('sleep') ? '收起编辑' : '调整后再记录'}
                    </Button>
                  ) : null}
                </Space>
                {renderValidationReason(sleepValidationResult?.reason)}
              </div>
            ) : null}
          </Space>
        </Card>
      )) : null}

      {parsed.dietCandidates.length > 0 ? renderSection('diet', (
        <Card size="small" title={isDietRecordSource ? '饮食补记候选' : '饮食候选'}>
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {parsed.dietCandidates.map((item, index) => {
              const dietId = dietIds[index] ?? `diet:${index}`;
              const editingKey = `diet:${dietId}:edit`;
              const editing = isEditing(editingKey);

              return (
                <div key={dietId}>
                  <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                    {item.quantityText ? (
                      <Space wrap size={4}>
                        <Tag data-testid={`ai-diet-quantity-${index}`}>
                          {`数量：${item.quantityText}`}
                        </Tag>
                      </Space>
                    ) : null}
                    {editing ? (
                      <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                        <Input
                          data-testid={`ai-diet-date-${index}`}
                          value={item.date ?? ''}
                          onChange={(event) => onDietChange?.(
                            index,
                            { date: event.target.value.trim() ? event.target.value : undefined },
                          )}
                          placeholder="日期 YYYY-MM-DD"
                          disabled={busy}
                        />
                        <Space wrap>
                          <Input
                            data-testid={`ai-diet-time-${index}`}
                            value={item.time ?? ''}
                            onChange={(event) => onDietChange?.(
                              index,
                              { time: event.target.value.trim() ? event.target.value : undefined },
                            )}
                            placeholder="时间 HH:mm"
                            disabled={busy}
                            style={{ width: 180 }}
                          />
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            data-testid={`ai-diet-meal-type-${index}`}
                            value={item.mealType}
                            onChange={(value) => onDietChange?.(index, { mealType: value })}
                            allowClear
                            placeholder="餐次"
                            disabled={busy}
                            style={{ width: 160 }}
                            options={MEAL_TYPE_OPTIONS}
                          />
                        </Space>
                        <TextArea
                          data-testid={`ai-diet-name-${index}`}
                          value={item.name}
                          onChange={(event) => onDietChange?.(index, { name: event.target.value })}
                          placeholder="名称"
                          disabled={busy}
                          rows={2}
                        />
                        <Select
                          classNames={aiCandidateSelectClassNames}
                          data-testid={`ai-diet-icons-${index}`}
                          mode="multiple"
                          value={item.icons ?? []}
                          onChange={(value) => onDietChange?.(index, { icons: value })}
                          placeholder="餐盘图标"
                          disabled={busy}
                          maxTagCount="responsive"
                          style={{ width: '100%' }}
                          options={DIET_ICON_OPTIONS}
                          optionRender={(option) => {
                            const iconId = String(option.value);
                            const IconComponent = ICON_MAP[iconId];
                            return (
                              <Space size={8}>
                                {IconComponent ? <IconComponent size={16} /> : null}
                                <span>{option.label}</span>
                              </Space>
                            );
                          }}
                        />
                        <Select
                          classNames={aiCandidateSelectClassNames}
                          data-testid={`ai-diet-tags-${index}`}
                          mode="multiple"
                          value={item.tags ?? []}
                          onChange={(value) => onDietChange?.(
                            index,
                            { tags: value as AIAssistantDietCandidate['tags'] },
                          )}
                          allowClear
                          placeholder="标签"
                          disabled={busy}
                          maxTagCount="responsive"
                          style={{ width: '100%' }}
                          options={DIET_TAG_OPTIONS}
                        />
                        <Space wrap>
                          <Select
                            classNames={aiCandidateSelectClassNames}
                            data-testid={`ai-diet-feeling-${index}`}
                            value={item.feeling}
                            onChange={(value) => onDietChange?.(index, { feeling: value })}
                            allowClear
                            placeholder="吃完感觉"
                            disabled={busy}
                            style={{ width: 180 }}
                            options={DIET_FEELING_OPTIONS}
                          />
                          <InputNumber
                            data-testid={`ai-diet-cost-${index}`}
                            value={item.cost}
                            onChange={(value) => onDietChange?.(
                              index,
                              {
                                cost: typeof value === 'number' && value >= 0 ? value : undefined,
                              },
                            )}
                            placeholder="花费"
                            disabled={busy}
                            min={0}
                            precision={2}
                            style={{ width: 140 }}
                          />
                        </Space>
                      </Space>
                    ) : (
                      <>
                        <Space wrap>
                          {item.date ? <Tag>{item.date}</Tag> : null}
                          {item.time ? <Tag>{item.time}</Tag> : null}
                          {item.mealType ? <Tag>{renderMealTypeLabel(item.mealType)}</Tag> : null}
                          {item.feeling ? <Tag>{renderDietFeelingLabel(item.feeling)}</Tag> : null}
                          {item.cost !== undefined ? <Tag>{`￥${item.cost}`}</Tag> : null}
                        </Space>
                        {item.icons && item.icons.length > 0 ? (
                          <Space wrap>
                            {item.icons.map((iconId) => {
                              const IconComponent = ICON_MAP[iconId];
                              return (
                                <Tag key={iconId}>
                                  <Space size={4}>
                                    {IconComponent ? <IconComponent size={12} /> : null}
                                    <span>{DIET_ICON_OPTIONS.find((option) => option.value === iconId)?.label ?? iconId}</span>
                                  </Space>
                                </Tag>
                              );
                            })}
                          </Space>
                        ) : null}
                        {item.tags && item.tags.length > 0 ? (
                          <Space wrap>
                            {item.tags.map((tag) => (
                              <Tag key={tag}>{formatDietTagLabel(tag)}</Tag>
                            ))}
                          </Space>
                        ) : null}
                        <Text>{item.name}</Text>
                      </>
                    )}
                    {onConfirmDiet ? (
                      <div>
                        <Space wrap>
                          <Button
                            type="primary"
                            onClick={() => onConfirmDiet(index)}
                            disabled={dietButtonDisabled(index)}
                            loading={pendingActionKey === `diet:${index}`}
                          >
                            {isDietRecordSource ? '补记饮食' : '记录饮食'}
                          </Button>
                          {onDismissDiet ? (
                            <Button onClick={() => onDismissDiet(index)} disabled={busy}>
                              {isDietRecordSource ? '忽略这条饮食补记' : '忽略饮食'}
                            </Button>
                          ) : null}
                          {onDietChange ? (
                            <Button
                              data-testid={`ai-diet-toggle-edit-${index}`}
                              onClick={() => toggleEditing(editingKey)}
                              disabled={busy}
                            >
                              {editing ? '收起编辑' : '调整后再记录'}
                            </Button>
                          ) : null}
                        </Space>
                        {renderValidationReason(dietValidationResults[index]?.reason)}
                      </div>
                    ) : null}
                  </Space>
                </div>
              );
            })}
          </Space>
        </Card>
      )) : null}

      {parsed.waterCandidate ? renderSection('water', (
        <Card size="small" title={isDietRecordSource ? '饮水补记候选' : '饮水候选'}>
          <Space orientation="vertical" size={12} style={{ width: '100%' }}>
            {isEditing('water') ? (
              <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                <Input
                  data-testid="ai-water-date-edit"
                  value={parsed.waterCandidate.date ?? ''}
                  onChange={(event) => onWaterChange?.(
                    { date: event.target.value.trim() ? event.target.value : undefined },
                  )}
                  placeholder="日期 YYYY-MM-DD"
                  disabled={busy}
                />
                <InputNumber
                  data-testid="ai-water-goal-edit"
                  value={parsed.waterCandidate.goal}
                  onChange={(value) => onWaterChange?.(
                    {
                      goal: typeof value === 'number' && value > 0
                        ? value
                        : undefined,
                    },
                  )}
                  placeholder="目标饮水量 ml"
                  disabled={busy}
                  min={0}
                  style={{ width: 220 }}
                />
                <Space orientation="vertical" size={8} style={{ width: '100%' }}>
                  {parsed.waterCandidate.intakes.map((intake, index) => (
                    <Space
                      key={waterIntakeIds[index] ?? `water-intake:${index}`}
                      wrap
                      style={{ width: '100%' }}
                    >
                      <InputNumber
                        data-testid={`ai-water-intake-amount-${index}`}
                        value={intake.amount}
                        onChange={(value) => onWaterIntakeChange?.(
                          index,
                          {
                            amount: typeof value === 'number' && value > 0 ? value : 0,
                          },
                        )}
                        placeholder="饮水量 ml"
                        disabled={busy}
                        min={0}
                        style={{ width: 160 }}
                      />
                      <Input
                        data-testid={`ai-water-intake-time-${index}`}
                        value={intake.time ?? ''}
                        onChange={(event) => onWaterIntakeChange?.(
                          index,
                          { time: event.target.value.trim() ? event.target.value : undefined },
                        )}
                        placeholder="时间 HH:mm"
                        disabled={busy}
                        style={{ width: 160 }}
                      />
                      {onRemoveWaterIntake ? (
                        <Button
                          data-testid={`ai-water-remove-intake-${index}`}
                          onClick={() => onRemoveWaterIntake(index)}
                          disabled={busy}
                        >
                          删除这条
                        </Button>
                      ) : null}
                    </Space>
                  ))}
                  {onAddWaterIntake ? (
                    <div>
                      <Button data-testid="ai-water-add-intake" onClick={onAddWaterIntake} disabled={busy}>
                        新增一条饮水
                      </Button>
                    </div>
                  ) : null}
                </Space>
              </Space>
            ) : (
              <>
                <Space wrap>
                  {parsed.waterCandidate.date ? <Tag>{parsed.waterCandidate.date}</Tag> : null}
                  {parsed.waterCandidate.goal ? <Tag>{parsed.waterCandidate.goal} ml</Tag> : null}
                </Space>
                {parsed.waterCandidate.intakes.length > 0 ? (
                  <Space orientation="vertical" size={8}>
                    {parsed.waterCandidate.intakes.map((intake, index) => (
                      <div key={waterIntakeIds[index] ?? `water-intake:${index}`}>
                        <Space wrap>
                          <Tag>{intake.amount} ml</Tag>
                          {intake.time ? <Tag>{intake.time}</Tag> : null}
                        </Space>
                      </div>
                    ))}
                  </Space>
                ) : null}
              </>
            )}
            {onConfirmWater ? (
              <div>
                <Space wrap>
                  <Button
                    type="primary"
                    onClick={onConfirmWater}
                    disabled={waterButtonDisabled}
                    loading={pendingActionKey === 'water'}
                  >
                    {isDietRecordSource ? '补记饮水' : '记录饮水'}
                  </Button>
                  {onDismissWater ? (
                    <Button onClick={onDismissWater} disabled={busy}>
                      {isDietRecordSource ? '忽略这条饮水补记' : '忽略饮水'}
                    </Button>
                  ) : null}
                  {onWaterChange ? (
                    <Button
                      data-testid="ai-water-toggle-edit"
                      onClick={() => toggleEditing('water')}
                      disabled={busy}
                    >
                      {isEditing('water') ? '收起编辑' : '调整后再记录'}
                    </Button>
                  ) : null}
                </Space>
                {renderValidationReason(waterValidationResult?.reason)}
              </div>
            ) : null}
          </Space>
        </Card>
      )) : null}

      {parsed.unclassifiedText ? renderSection('unclassified', (
        <Card size="small" title="未归类残余内容">
          <Paragraph style={{ whiteSpace: 'pre-wrap', marginBottom: 0 }}>
            {parsed.unclassifiedText}
          </Paragraph>
        </Card>
      )) : null}

      {orderedSections.map((section) => {
        const staged = stagedSections.find((item) => item.section === section);
        return staged ? (
          <React.Fragment key={section}>
            {staged.content}
          </React.Fragment>
        ) : null;
      })}
    </Space>
  );

  return (
    <Card
      title="候选结果"
      variant="borderless"
    >
      {content}
    </Card>
  );
};

export default CandidateCards;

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
import type {
  AIAssistantClarificationQuestion,
  AIAssistantDietCandidate,
  AIAssistantEntrySource,
  AIMemoryDraft,
  AIMemoryKind,
  AIMemoryRiskLevel,
  AIAssistantParseResult,
  AIAssistantSleepCandidate,
  AIAssistantTaskCandidate,
  AIAssistantTaskUpdateCandidate,
  AIAssistantWaterCandidate,
  AIAssistantWaterIntakeCandidate,
  AIAssistantWeeklyReviewDraft,
} from '../../types/ai';
import type { Task } from '../../types';
import { rankTaskUpdateTargets } from './taskUpdateTargetSuggestions';

const { Paragraph, Text } = Typography;
const { TextArea } = Input;

interface CandidateCardsProps {
  result: AIAssistantParseResult | null;
  entrySource?: AIAssistantEntrySource;
  availableTasks?: Task[];
  taskIds?: string[];
  taskUpdateIds?: string[];
  dietIds?: string[];
  waterIntakeIds?: string[];
  busy?: boolean;
  parsing?: boolean;
  wellnessWriteEnabled?: boolean;
  pendingActionKey?: string | null;
  clarificationSelections?: Record<string, string[]>;
  followUpValue?: string;
  followUpSubmitDisabled?: boolean;
  onFollowUpChange?: (value: string) => void;
  onFollowUpSubmit?: () => void;
  onClarificationSelectionChange?: (questionId: string, selectedOptionIds: string[]) => void;
  onConfirmTask?: (index: number) => void;
  onTaskChange?: (index: number, patch: Partial<AIAssistantTaskCandidate>) => void;
  onDismissTask?: (index: number) => void;
  onConfirmTaskUpdate?: (index: number) => void;
  onTaskUpdateChange?: (index: number, patch: Partial<AIAssistantTaskUpdateCandidate>) => void;
  onDismissTaskUpdate?: (index: number) => void;
  onConfirmDailySummary?: () => void;
  onDailySummaryChange?: (value: string) => void;
  onDismissDailySummary?: () => void;
  onConfirmTomorrowPlan?: () => void;
  onTomorrowPlanChange?: (value: string) => void;
  onDismissTomorrowPlan?: () => void;
  onConfirmWeeklyReview?: () => void;
  onWeeklyReviewChange?: (patch: Partial<AIAssistantWeeklyReviewDraft>) => void;
  onDismissWeeklyReview?: () => void;
  onSaveMemoryDraftAsPending?: (index: number) => void;
  onConfirmMemoryDraft?: (index: number) => void;
  onDismissMemoryDraft?: (index: number) => void;
  onConfirmSleep?: () => void;
  onSleepChange?: (patch: Partial<AIAssistantSleepCandidate>) => void;
  onDismissSleep?: () => void;
  onConfirmDiet?: (index: number) => void;
  onDietChange?: (index: number, patch: Partial<AIAssistantDietCandidate>) => void;
  onDismissDiet?: (index: number) => void;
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
  label: string;
  value: NonNullable<AIAssistantTaskCandidate['scene']>;
}> = [
  { label: '学习', value: 'study' },
  { label: '生活', value: 'life' },
  { label: '实习', value: 'internship' },
  { label: '社团', value: 'club' },
  { label: '自我成长', value: 'self_growth' },
  { label: '财务', value: 'finance' },
  { label: '习惯', value: 'habit' },
];

const MEAL_TYPE_OPTIONS: Array<{
  label: string;
  value: NonNullable<AIAssistantDietCandidate['mealType']>;
}> = [
  { label: '早餐', value: 'breakfast' },
  { label: '午餐', value: 'lunch' },
  { label: '晚餐', value: 'dinner' },
  { label: '加餐', value: 'snack' },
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

const hasWeeklyReviewContent = (
  draft: AIAssistantWeeklyReviewDraft | null,
): boolean => Boolean(draft && ((draft.contentAppend?.trim() ?? '') || (draft.nextWeekPlanAppend?.trim() ?? '')));

const hasWaterCandidateContent = (candidate: AIAssistantWaterCandidate | null | undefined): boolean =>
  Boolean(
    candidate
    && (
      (typeof candidate.goal === 'number' && candidate.goal > 0)
      || candidate.intakes.some((intake) => intake.amount > 0)
    ),
  );

const hasTaskUpdateContent = (candidate: AIAssistantTaskUpdateCandidate): boolean => Boolean(
  candidate.title?.trim()
  || candidate.description?.trim()
  || candidate.planDate?.trim()
  || candidate.estimatedMinutes !== undefined
  || candidate.scene,
);

const formatMemorySourceRefs = (draft: AIMemoryDraft): string =>
  draft.sourceRefs
    .map((item) => item.label)
    .filter(Boolean)
    .join('；');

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
  | 'dailySummary'
  | 'tomorrowPlan'
  | 'weeklyReview'
  | 'memoryDrafts'
  | 'sleep'
  | 'diet'
  | 'water'
  | 'unclassified';

const DEFAULT_SECTION_ORDER: CandidateSectionKey[] = [
  'tasks',
  'taskUpdates',
  'dailySummary',
  'tomorrowPlan',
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
    'tomorrowPlan',
    'tasks',
    'taskUpdates',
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
    'dailySummary',
    'tomorrowPlan',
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
    'tomorrowPlan',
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
    'tomorrowPlan',
    'dailySummary',
    'sleep',
    'diet',
    'water',
    'unclassified',
  ],
  'diet-record': [
    'diet',
    'water',
    'sleep',
    'memoryDrafts',
    'tasks',
    'taskUpdates',
    'dailySummary',
    'tomorrowPlan',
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
  taskIds = [],
  taskUpdateIds = [],
  dietIds = [],
  waterIntakeIds = [],
  busy = false,
  parsing = false,
  wellnessWriteEnabled = true,
  pendingActionKey,
  clarificationSelections = {},
  followUpValue = '',
  followUpSubmitDisabled,
  onFollowUpChange,
  onFollowUpSubmit,
  onClarificationSelectionChange,
  onConfirmTask,
  onTaskChange,
  onDismissTask,
  onConfirmTaskUpdate,
  onTaskUpdateChange,
  onDismissTaskUpdate,
  onConfirmDailySummary,
  onDailySummaryChange,
  onDismissDailySummary,
  onConfirmTomorrowPlan,
  onTomorrowPlanChange,
  onDismissTomorrowPlan,
  onConfirmWeeklyReview,
  onWeeklyReviewChange,
  onDismissWeeklyReview,
  onSaveMemoryDraftAsPending,
  onConfirmMemoryDraft,
  onDismissMemoryDraft,
  onConfirmSleep,
  onSleepChange,
  onDismissSleep,
  onConfirmDiet,
  onDietChange,
  onDismissDiet,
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

  if (!result) {
    return (
      <Card title="候选结果" variant="borderless">
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="这里会按任务、总结、明日计划、周回顾和健康候选展示 AI 的拆分结果。"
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
  const isDietRecordSource = entrySource === 'diet-record';
  const clarificationQuestions = parsed.clarificationQuestions ?? [];
  const hasStructuredClarificationQuestions = clarificationQuestions.length > 0;
  const isFollowUpSubmitDisabled = followUpSubmitDisabled ?? !followUpValue.trim();

  const hasContent = Boolean(
    parsed.clarifications.length
    || hasStructuredClarificationQuestions
    || parsed.tasks.length
    || (parsed.taskUpdates?.length ?? 0)
    || parsed.dailySummaryDraft
    || parsed.tomorrowPlanDraft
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

  return (
    <Space orientation="vertical" size={16} style={{ width: '100%' }}>
      {!result.ok ? (
        <Alert
          type="error"
          showIcon
          title={result.message}
          description={result.error.message}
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
                          <Select
                            data-testid={`ai-task-scene-${index}`}
                            value={task.scene}
                            onChange={(value) => onTaskChange?.(index, { scene: value })}
                            allowClear
                            placeholder="任务场景"
                            disabled={busy}
                            style={{ width: 160 }}
                            options={TASK_SCENE_OPTIONS}
                          />
                        </Space>
                        <Checkbox
                          checked={task.isDailyPlan}
                          disabled={busy}
                          onChange={(event) => onTaskChange?.(index, { isDailyPlan: event.target.checked })}
                        >
                          作为明日计划
                        </Checkbox>
                      </Space>
                    ) : (
                      <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                        <Space wrap>
                          <Text strong>{task.title}</Text>
                          {task.scene ? <Tag>{task.scene}</Tag> : null}
                          {task.isDailyPlan ? <Tag color="gold">明日计划</Tag> : null}
                          {task.estimatedMinutes ? <Tag>{task.estimatedMinutes} 分钟</Tag> : null}
                          {task.planDate ? <Tag>{task.planDate}</Tag> : null}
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
                            disabled={busy || !task.title.trim()}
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
                          <Select
                            data-testid={`ai-task-update-scene-${index}`}
                            value={candidate.scene}
                            onChange={(value) => onTaskUpdateChange?.(index, { scene: value })}
                            allowClear
                            placeholder="新任务场景"
                            disabled={busy}
                            style={{ width: 160 }}
                            options={TASK_SCENE_OPTIONS}
                          />
                        </Space>
                      </Space>
                    ) : (
                      <Space orientation="vertical" size={4} style={{ width: '100%' }}>
                        <Space wrap>
                          <Tag color="blue">线索: {candidate.targetHint}</Tag>
                          {selectedTask ? <Tag color="gold">目标: {selectedTask.title}</Tag> : null}
                          {candidate.planDate ? <Tag>{candidate.planDate}</Tag> : null}
                          {candidate.estimatedMinutes ? <Tag>{candidate.estimatedMinutes} 分钟</Tag> : null}
                          {candidate.scene ? <Tag>{candidate.scene}</Tag> : null}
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
                            disabled={busy || !candidate.selectedTaskId || !hasTaskUpdateContent(candidate)}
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
                      </div>
                    ) : null}
                  </Space>
                </div>
              );
            })}
          </Space>
        </Card>
      )) : null}

      {parsed.dailySummaryDraft?.appendText ? renderSection('dailySummary', (
        <DraftBlock
          title="今日总结草稿"
          text={parsed.dailySummaryDraft.appendText}
          editor={(
            <TextArea
              data-testid="ai-daily-summary-edit"
              value={parsed.dailySummaryDraft.appendText}
              onChange={(event) => onDailySummaryChange?.(event.target.value)}
              disabled={busy}
              rows={5}
              placeholder="先调整草稿，再写入今日总结"
            />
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
          confirmDisabled={!parsed.dailySummaryDraft.appendText.trim()}
        />
      )) : null}

      {parsed.tomorrowPlanDraft?.appendText ? renderSection('tomorrowPlan', (
        <DraftBlock
          title="明日计划草稿"
          text={parsed.tomorrowPlanDraft.appendText}
          editor={(
            <TextArea
              data-testid="ai-tomorrow-plan-edit"
              value={parsed.tomorrowPlanDraft.appendText}
              onChange={(event) => onTomorrowPlanChange?.(event.target.value)}
              disabled={busy}
              rows={5}
              placeholder="先调整草稿，再写入明日计划"
            />
          )}
          editing={isEditing('tomorrow-plan')}
          actionLabel="写入明日计划"
          actionDisabled={busy}
          actionLoading={pendingActionKey === 'tomorrow-plan'}
          onConfirm={onConfirmTomorrowPlan}
          secondaryActionLabel="忽略明日计划"
          onSecondaryAction={onDismissTomorrowPlan}
          editActionLabel={onTomorrowPlanChange ? (isEditing('tomorrow-plan') ? '收起编辑' : '调整后再写入') : undefined}
          onEditAction={onTomorrowPlanChange ? () => toggleEditing('tomorrow-plan') : undefined}
          confirmDisabled={!parsed.tomorrowPlanDraft.appendText.trim()}
        />
      )) : null}

      {parsed.weeklyReviewDraft ? renderSection('weeklyReview', (
        <Card size="small" title="周回顾草稿">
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
              </Space>
            ) : (
              <>
                <Space wrap>
                  {parsed.sleepCandidate.date ? <Tag>{parsed.sleepCandidate.date}</Tag> : null}
                  {parsed.sleepCandidate.bedtime ? <Tag>入睡 {parsed.sleepCandidate.bedtime}</Tag> : null}
                  {parsed.sleepCandidate.wakeTime ? <Tag>起床 {parsed.sleepCandidate.wakeTime}</Tag> : null}
                </Space>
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
                    disabled={
                      busy
                      || !wellnessWriteEnabled
                      || !hasExplicitTime(parsed.sleepCandidate.bedtime)
                      || !hasExplicitTime(parsed.sleepCandidate.wakeTime)
                    }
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
                          data-testid={`ai-diet-items-${index}`}
                          value={item.itemsText}
                          onChange={(event) => onDietChange?.(index, { itemsText: event.target.value })}
                          placeholder="饮食内容"
                          disabled={busy}
                          rows={3}
                        />
                      </Space>
                    ) : (
                      <>
                        <Space wrap>
                          {item.date ? <Tag>{item.date}</Tag> : null}
                          {item.time ? <Tag>{item.time}</Tag> : null}
                          {item.mealType ? <Tag>{item.mealType}</Tag> : null}
                        </Space>
                        <Text>{item.itemsText}</Text>
                      </>
                    )}
                    {onConfirmDiet ? (
                      <div>
                        <Space wrap>
                          <Button
                            type="primary"
                            onClick={() => onConfirmDiet(index)}
                            disabled={busy || !wellnessWriteEnabled || !item.itemsText.trim()}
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
                    disabled={busy || !wellnessWriteEnabled || !hasWaterCandidateContent(parsed.waterCandidate)}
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
};

export default CandidateCards;

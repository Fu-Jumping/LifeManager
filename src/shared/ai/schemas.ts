import type {
  AIAssistantClarificationOption,
  AIAssistantClarificationQuestion,
  AIAssistantClarificationSelectionMode,
  AIAssistantCoachResult,
  AIMemoryCardUpdatePatch,
  AIMemoryDraft,
  AIMemoryEvidenceRef,
  AIAssistantDietCandidate,
  AIAssistantFocusCandidate,
  AIAssistantHabitCandidate,
  AIAssistantHabitRecordCandidate,
  AIAssistantParsePayload,
  AIAssistantProjectProgressCandidate,
  AIAssistantTaskScene,
  AIAssistantSleepCandidate,
  AIAssistantTaskCandidate,
  AIAssistantTaskUpdateCandidate,
  AIAssistantTextAppendDraft,
  AIAssistantWaterCandidate,
  AIAssistantWaterIntakeCandidate,
  AIAssistantWeeklyReviewDraft,
} from '../../types/ai';
import type {
  TaskQuadrant,
  TaskStatus,
  DietFeeling,
  FoodSource,
  SleepQuality,
} from '../../types';

export const AI_ASSISTANT_PARSE_SCHEMA_NAME = 'life_manager_ai_assistant_parse';
export const AI_ASSISTANT_COACH_SCHEMA_NAME = 'life_manager_ai_assistant_coach';

export const AI_ASSISTANT_PARSE_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'clarifications',
    'clarificationQuestions',
    'tasks',
    'taskUpdates',
    'projectProgressCandidates',
    'dailySummaryDraft',
    'weeklyReviewDraft',
    'sleepCandidate',
    'focusCandidates',
    'dietCandidates',
    'habitRecordCandidates',
    'habitCandidates',
    'waterCandidate',
    'memoryDrafts',
    'unclassifiedText',
  ],
  properties: {
    clarifications: {
      type: 'array',
      items: { type: 'string' },
    },
    clarificationQuestions: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'question', 'selectionMode', 'options'],
        properties: {
          id: { type: 'string' },
          question: { type: 'string' },
          selectionMode: {
            type: 'string',
            enum: ['single', 'multiple'],
          },
          options: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['id', 'label', 'contextAppend'],
              properties: {
                id: { type: 'string' },
                label: { type: 'string' },
                contextAppend: { type: 'string' },
              },
            },
          },
        },
      },
    },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'isDailyPlan'],
        properties: {
          title: { type: 'string' },
          description: { type: 'string' },
          planDate: { type: 'string' },
          estimatedMinutes: { type: 'number' },
          startTime: { type: 'string' },
          endTime: { type: 'string' },
          color: { type: 'string' },
          scene: {
            type: 'string',
            enum: ['life', 'study', 'internship', 'club', 'self_growth', 'finance', 'habit'],
          },
          quadrant: {
            type: 'string',
            enum: ['q1', 'q2', 'q3', 'q4', 'someday'],
          },
          status: {
            type: 'string',
            enum: ['todo', 'blocked', 'in_review', 'completed'],
          },
          isDailyPlan: { type: 'boolean' },
        },
      },
    },
    taskUpdates: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['targetHint'],
        properties: {
          targetHint: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          planDate: { type: 'string' },
          estimatedMinutes: { type: 'number' },
          startTime: { type: 'string' },
          endTime: { type: 'string' },
          color: { type: 'string' },
          scene: {
            type: 'string',
            enum: ['life', 'study', 'internship', 'club', 'self_growth', 'finance', 'habit'],
          },
          quadrant: {
            type: 'string',
            enum: ['q1', 'q2', 'q3', 'q4', 'someday'],
          },
          status: {
            type: 'string',
            enum: ['todo', 'blocked', 'in_review', 'completed'],
          },
        },
      },
    },
    projectProgressCandidates: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['targetHint', 'mode'],
        properties: {
          targetHint: { type: 'string' },
          selectedTaskId: { type: 'string' },
          mode: {
            type: 'string',
            enum: ['delta', 'absolute', 'pause', 'complete', 'resume'],
          },
          value: { type: 'number' },
          note: { type: 'string' },
        },
      },
    },
    dailySummaryDraft: {
      anyOf: [
        {
          type: 'object',
          additionalProperties: false,
          required: ['appendText'],
          properties: {
            appendText: { type: 'string' },
            showInLibrary: { type: 'boolean' },
          },
        },
        { type: 'null' },
      ],
    },
    weeklyReviewDraft: {
      anyOf: [
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            contentAppend: { type: 'string' },
            nextWeekPlanAppend: { type: 'string' },
          },
        },
        { type: 'null' },
      ],
    },
    sleepCandidate: {
      anyOf: [
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            date: { type: 'string' },
            bedtime: { type: 'string' },
            wakeTime: { type: 'string' },
            note: { type: 'string' },
            quality: { type: 'number', enum: [1, 2, 3, 4, 5] },
            tags: {
              type: 'array',
              items: { type: 'string' },
            },
          },
        },
        { type: 'null' },
      ],
    },
    focusCandidates: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          date: { type: 'string' },
          startTime: { type: 'string' },
          endTime: { type: 'string' },
          duration: { type: 'number' },
          tag: { type: 'string' },
          content: { type: 'string' },
          taskTargetHint: { type: 'string' },
          selectedTaskId: { type: 'string' },
          habitTargetHint: { type: 'string' },
          selectedHabitId: { type: 'string' },
          isConcurrent: { type: 'boolean' },
        },
      },
    },
    dietCandidates: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['itemsText'],
        properties: {
          date: { type: 'string' },
          time: { type: 'string' },
          mealType: {
            type: 'string',
            enum: ['breakfast', 'lunch', 'dinner', 'snack'],
          },
          itemsText: { type: 'string' },
          tags: {
            type: 'array',
            items: { type: 'string' },
          },
          feeling: {
            type: 'string',
            enum: ['hungry', 'perfect', 'full', 'stuffed', 'greasy', 'light'],
          },
          cost: { type: 'number' },
          healthScore: { type: 'number', enum: [1, 2, 3, 4, 5] },
        },
      },
    },
    habitRecordCandidates: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['habitTargetHint', 'value'],
        properties: {
          habitTargetHint: { type: 'string' },
          selectedHabitId: { type: 'string' },
          date: { type: 'string' },
          value: { type: 'number' },
          note: { type: 'string' },
        },
      },
    },
    habitCandidates: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'type', 'goal', 'unit', 'frequency'],
        properties: {
          title: { type: 'string' },
          type: {
            type: 'string',
            enum: ['boolean', 'count', 'time'],
          },
          goal: { type: 'number' },
          unit: { type: 'string' },
          frequency: {
            oneOf: [
              {
                type: 'object',
                additionalProperties: false,
                required: ['type'],
                properties: {
                  type: {
                    const: 'daily',
                  },
                },
              },
              {
                type: 'object',
                additionalProperties: false,
                required: ['type', 'days'],
                properties: {
                  type: {
                    const: 'weekly',
                  },
                  days: {
                    type: 'array',
                    items: { type: 'integer' },
                  },
                },
              },
              {
                type: 'object',
                additionalProperties: false,
                required: ['type', 'days'],
                properties: {
                  type: {
                    const: 'monthly',
                  },
                  days: {
                    type: 'array',
                    items: { type: 'integer' },
                  },
                },
              },
              {
                type: 'object',
                additionalProperties: false,
                required: ['type', 'interval'],
                properties: {
                  type: {
                    const: 'custom',
                  },
                  interval: {
                    type: 'integer',
                    minimum: 1,
                  },
                },
              },
            ],
          },
          timeOfDay: {
            type: 'string',
            enum: ['morning', 'afternoon', 'evening', 'any'],
          },
          initialRecord: {
            anyOf: [
              {
                type: 'object',
                additionalProperties: false,
                required: ['value'],
                properties: {
                  date: { type: 'string' },
                  value: { type: 'number' },
                  note: { type: 'string' },
                },
              },
              { type: 'null' },
            ],
          },
        },
      },
    },
    waterCandidate: {
      anyOf: [
        {
          type: 'object',
          additionalProperties: false,
          required: ['intakes'],
          properties: {
            date: { type: 'string' },
            goal: { type: 'number' },
            intakes: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['amount'],
                properties: {
                  amount: { type: 'number' },
                  time: { type: 'string' },
                },
              },
            },
          },
        },
        { type: 'null' },
      ],
    },
    memoryDrafts: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'title', 'summary', 'confidence', 'riskLevel', 'sourceRefs'],
        properties: {
          kind: {
            type: 'string',
            enum: [
              'preference',
              'routine',
              'long_term_goal',
              'academic_context',
              'recurring_blocker',
              'effective_method',
              'stable_constraint',
            ],
          },
          title: { type: 'string' },
          summary: { type: 'string' },
          confidence: { type: 'number' },
          riskLevel: {
            type: 'string',
            enum: ['low', 'medium', 'high'],
          },
          sourceRefs: {
            type: 'array',
            items: {
              type: 'object',
              additionalProperties: false,
              required: ['sourceType', 'sourceId', 'label'],
              properties: {
                sourceType: {
                  type: 'string',
                  enum: [
                    'memory',
                    'task',
                    'journal',
                    'weeklyReview',
                    'sleepRecord',
                    'dietRecord',
                    'waterRecord',
                    'course',
                    'systemSummary',
                  ],
                },
                sourceId: { type: 'string' },
                label: { type: 'string' },
                date: { type: 'string' },
                excerpt: { type: 'string' },
              },
            },
          },
        },
      },
    },
    unclassifiedText: { type: 'string' },
  },
} as const;

export const AI_ASSISTANT_COACH_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'summary',
    'suggestions',
    'clarifications',
    'taskCandidates',
    'taskUpdates',
    'memoryDrafts',
  ],
  properties: {
    summary: { type: 'string' },
    suggestions: {
      type: 'array',
      items: { type: 'string' },
    },
    clarifications: {
      type: 'array',
      items: { type: 'string' },
    },
    taskCandidates: AI_ASSISTANT_PARSE_JSON_SCHEMA.properties.tasks,
    taskUpdates: AI_ASSISTANT_PARSE_JSON_SCHEMA.properties.taskUpdates,
    memoryDrafts: AI_ASSISTANT_PARSE_JSON_SCHEMA.properties.memoryDrafts,
  },
} as const;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const normalizeOptionalString = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }

  const normalized = value.trim();
  return normalized || undefined;
};

const normalizeString = (value: unknown): string => normalizeOptionalString(value) ?? '';

const normalizeNumber = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return undefined;
  }

  return value;
};

const normalizePositiveNumber = (value: unknown): number | undefined => {
  const normalized = normalizeNumber(value);
  if (normalized === undefined || normalized <= 0) {
    return undefined;
  }

  return normalized;
};

const normalizePositiveInteger = (value: unknown): number | undefined => {
  const normalized = normalizePositiveNumber(value);
  if (normalized === undefined || !Number.isInteger(normalized)) {
    return undefined;
  }

  return normalized;
};

const normalizeNonNegativeNumber = (value: unknown): number | undefined => {
  const normalized = normalizeNumber(value);
  if (normalized === undefined || normalized < 0) {
    return undefined;
  }

  return normalized;
};

const normalizeBoolean = (value: unknown): boolean => value === true;

const normalizeStringArray = (value: unknown): string[] => {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .map((item) => normalizeOptionalString(item))
    .filter((item): item is string => Boolean(item));
};

const normalizeClarificationSelectionMode = (
  value: unknown,
): AIAssistantClarificationSelectionMode | null =>
  value === 'single' || value === 'multiple' ? value : null;

const normalizeClarificationOption = (
  value: unknown,
): AIAssistantClarificationOption | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const id = normalizeOptionalString(value.id);
  const label = normalizeOptionalString(value.label);
  const contextAppend = normalizeOptionalString(value.contextAppend);
  if (!id || !label || !contextAppend) {
    return null;
  }

  return {
    id,
    label,
    contextAppend,
  };
};

const normalizeClarificationQuestion = (
  value: unknown,
): AIAssistantClarificationQuestion | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const id = normalizeOptionalString(value.id);
  const question = normalizeOptionalString(value.question);
  const selectionMode = normalizeClarificationSelectionMode(value.selectionMode);
  if (!id || !question || !selectionMode) {
    return null;
  }

  const seenOptionIds = new Set<string>();
  const options = Array.isArray(value.options)
    ? value.options
      .map((item) => normalizeClarificationOption(item))
      .filter((item): item is AIAssistantClarificationOption => {
        if (!item || seenOptionIds.has(item.id)) {
          return false;
        }

        seenOptionIds.add(item.id);
        return true;
      })
      .slice(0, 4)
    : [];

  if (options.length < 2) {
    return null;
  }

  return {
    id,
    question,
    selectionMode,
    options,
  };
};

const normalizeTaskScene = (
  value: unknown,
): AIAssistantTaskScene | undefined => {
  if (
    value === 'life'
    || value === 'study'
    || value === 'internship'
    || value === 'club'
    || value === 'self_growth'
    || value === 'finance'
    || value === 'habit'
  ) {
    return value;
  }

  return undefined;
};

const normalizeTaskQuadrant = (
  value: unknown,
): TaskQuadrant | undefined => {
  if (
    value === 'q1'
    || value === 'q2'
    || value === 'q3'
    || value === 'q4'
    || value === 'someday'
  ) {
    return value;
  }

  return undefined;
};

const normalizeTaskStatus = (
  value: unknown,
): TaskStatus | undefined => {
  if (
    value === 'todo'
    || value === 'blocked'
    || value === 'in_review'
    || value === 'completed'
  ) {
    return value;
  }

  return undefined;
};

const normalizeSleepQuality = (value: unknown): SleepQuality | undefined => {
  if (value === 1 || value === 2 || value === 3 || value === 4 || value === 5) {
    return value;
  }

  return undefined;
};

const normalizeFoodSource = (value: unknown): FoodSource | undefined => {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return undefined;
  }

  if (
    normalized === 'canteen'
    || normalized === 'takeout'
    || normalized === 'homemade'
    || normalized === 'restaurant'
    || normalized === 'fruit'
    || normalized === 'snack'
    || normalized === 'drink'
    || normalized === 'other'
    || normalized === 'healthy'
    || normalized === 'unhealthy'
    || normalized === 'high-protein'
    || normalized === 'low-carb'
    || normalized === 'vegan'
    || normalized === 'spicy'
    || normalized === 'sweet'
    || normalized === 'salty'
    || normalized === 'greasy'
    || normalized === 'light'
  ) {
    return normalized;
  }

  return undefined;
};

const normalizeFoodSourceArray = (value: unknown): FoodSource[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const seen = new Set<FoodSource>();
  const normalized = value
    .map((item) => normalizeFoodSource(item))
    .filter((item): item is FoodSource => Boolean(item))
    .filter((item) => {
      if (seen.has(item)) {
        return false;
      }
      seen.add(item);
      return true;
    });

  return normalized.length > 0 ? normalized : undefined;
};

const normalizeDietFeeling = (value: unknown): DietFeeling | undefined => {
  if (
    value === 'hungry'
    || value === 'perfect'
    || value === 'full'
    || value === 'stuffed'
    || value === 'greasy'
    || value === 'light'
  ) {
    return value;
  }

  return undefined;
};

const normalizeMealType = (value: unknown): AIAssistantDietCandidate['mealType'] => {
  if (value === 'breakfast' || value === 'lunch' || value === 'dinner' || value === 'snack') {
    return value;
  }

  return undefined;
};

const normalizeHabitType = (value: unknown): AIAssistantHabitCandidate['type'] | undefined => {
  if (value === 'boolean' || value === 'count' || value === 'time') {
    return value;
  }

  return undefined;
};

const normalizeHabitFrequencyType = (
  value: unknown,
): AIAssistantHabitCandidate['frequency']['type'] | undefined => {
  if (value === 'daily' || value === 'weekly' || value === 'monthly' || value === 'custom') {
    return value;
  }

  return undefined;
};

const normalizeHabitTimeOfDay = (
  value: unknown,
): AIAssistantHabitCandidate['timeOfDay'] | undefined => {
  if (value === 'morning' || value === 'afternoon' || value === 'evening' || value === 'any') {
    return value;
  }

  return undefined;
};

const normalizeWeekdayArray = (value: unknown): number[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const seen = new Set<number>();
  const normalized = value
    .map((item) => normalizeNumber(item))
    .filter((item): item is number => (
      item !== undefined
      && Number.isInteger(item)
      && item >= 0
      && item <= 6
      && !seen.has(item)
      && Boolean(seen.add(item))
    ));

  return normalized.length > 0 ? normalized : undefined;
};

const normalizeMonthdayArray = (value: unknown): number[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const seen = new Set<number>();
  const normalized = value
    .map((item) => normalizeNumber(item))
    .filter((item): item is number => (
      item !== undefined
      && Number.isInteger(item)
      && item >= 1
      && item <= 31
      && !seen.has(item)
      && Boolean(seen.add(item))
    ));

  return normalized.length > 0 ? normalized : undefined;
};

const normalizeTask = (value: unknown): AIAssistantTaskCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const title = normalizeOptionalString(value.title);
  if (!title) {
    return null;
  }

  const description = normalizeOptionalString(value.description);
  const planDate = normalizeOptionalString(value.planDate);
  const estimatedMinutes = normalizePositiveNumber(value.estimatedMinutes);
  const startTime = normalizeOptionalString(value.startTime);
  const endTime = normalizeOptionalString(value.endTime);
  const color = normalizeOptionalString(value.color);
  const scene = normalizeTaskScene(value.scene);
  const quadrant = normalizeTaskQuadrant(value.quadrant);
  const status = normalizeTaskStatus(value.status);

  return {
    title,
    ...(description ? { description } : {}),
    ...(planDate ? { planDate } : {}),
    ...(estimatedMinutes !== undefined ? { estimatedMinutes } : {}),
    ...(startTime ? { startTime } : {}),
    ...(endTime ? { endTime } : {}),
    ...(color ? { color } : {}),
    ...(scene ? { scene } : {}),
    ...(quadrant ? { quadrant } : {}),
    ...(status ? { status } : {}),
    isDailyPlan: normalizeBoolean(value.isDailyPlan),
  };
};

const normalizeTaskUpdate = (value: unknown): AIAssistantTaskUpdateCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const targetHint = normalizeOptionalString(value.targetHint);
  if (!targetHint) {
    return null;
  }

  const title = normalizeOptionalString(value.title);
  const description = normalizeOptionalString(value.description);
  const planDate = normalizeOptionalString(value.planDate);
  const estimatedMinutes = normalizePositiveNumber(value.estimatedMinutes);
  const startTime = normalizeOptionalString(value.startTime);
  const endTime = normalizeOptionalString(value.endTime);
  const color = normalizeOptionalString(value.color);
  const scene = normalizeTaskScene(value.scene);
  const quadrant = normalizeTaskQuadrant(value.quadrant);
  const status = normalizeTaskStatus(value.status);
  const selectedTaskId = normalizeOptionalString(value.selectedTaskId);

  if (
    !title
    && !description
    && !planDate
    && estimatedMinutes === undefined
    && !startTime
    && !endTime
    && !color
    && !scene
    && !quadrant
    && !status
    && !selectedTaskId
  ) {
    return null;
  }

  return {
    targetHint,
    ...(selectedTaskId ? { selectedTaskId } : {}),
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(planDate ? { planDate } : {}),
    ...(estimatedMinutes !== undefined ? { estimatedMinutes } : {}),
    ...(startTime ? { startTime } : {}),
    ...(endTime ? { endTime } : {}),
    ...(color ? { color } : {}),
    ...(scene ? { scene } : {}),
    ...(quadrant ? { quadrant } : {}),
    ...(status ? { status } : {}),
  };
};

const normalizeTextAppendDraft = (value: unknown): AIAssistantTextAppendDraft | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const appendText = normalizeOptionalString(value.appendText);
  const showInLibrary =
    value.showInLibrary === true || value.showInLibrary === false
      ? value.showInLibrary
      : undefined;
  if (!appendText && showInLibrary === undefined) {
    return null;
  }

  return {
    appendText: appendText ?? '',
    ...(showInLibrary !== undefined ? { showInLibrary } : {}),
  };
};

const normalizeProjectProgressCandidate = (
  value: unknown,
): AIAssistantProjectProgressCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const targetHint = normalizeOptionalString(value.targetHint);
  const selectedTaskId = normalizeOptionalString(value.selectedTaskId);
  const note = normalizeOptionalString(value.note);
  const mode = (
    value.mode === 'delta'
    || value.mode === 'absolute'
    || value.mode === 'pause'
    || value.mode === 'complete'
    || value.mode === 'resume'
  )
    ? value.mode
    : undefined;
  const rawValue = typeof value.value === 'number' && Number.isFinite(value.value)
    ? value.value
    : undefined;

  if (!targetHint || !mode) {
    return null;
  }

  if ((mode === 'delta' || mode === 'absolute') && rawValue === undefined) {
    return null;
  }

  return {
    targetHint,
    mode,
    ...(selectedTaskId ? { selectedTaskId } : {}),
    ...(rawValue !== undefined ? { value: rawValue } : {}),
    ...(note ? { note } : {}),
  };
};

const normalizeWeeklyReviewDraft = (value: unknown): AIAssistantWeeklyReviewDraft | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const contentAppend = normalizeOptionalString(value.contentAppend);
  const nextWeekPlanAppend = normalizeOptionalString(value.nextWeekPlanAppend);
  if (!contentAppend && !nextWeekPlanAppend) {
    return null;
  }

  return {
    ...(contentAppend ? { contentAppend } : {}),
    ...(nextWeekPlanAppend ? { nextWeekPlanAppend } : {}),
  };
};

const normalizeSleepCandidate = (value: unknown): AIAssistantSleepCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const date = normalizeOptionalString(value.date);
  const bedtime = normalizeOptionalString(value.bedtime);
  const wakeTime = normalizeOptionalString(value.wakeTime);
  const note = normalizeOptionalString(value.note);
  const quality = normalizeSleepQuality(value.quality);
  const tags = normalizeStringArray(value.tags);
  if (!date && !bedtime && !wakeTime && !note && quality === undefined && tags.length === 0) {
    return null;
  }

  return {
    ...(date ? { date } : {}),
    ...(bedtime ? { bedtime } : {}),
    ...(wakeTime ? { wakeTime } : {}),
    ...(note ? { note } : {}),
    ...(quality !== undefined ? { quality } : {}),
    ...(tags.length > 0 ? { tags } : {}),
  };
};

const normalizeFocusCandidate = (value: unknown): AIAssistantFocusCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const date = normalizeOptionalString(value.date);
  const startTime = normalizeOptionalString(value.startTime);
  const endTime = normalizeOptionalString(value.endTime);
  const duration = normalizePositiveNumber(value.duration);
  const tag = normalizeOptionalString(value.tag);
  const content = normalizeOptionalString(value.content);
  const taskTargetHint = normalizeOptionalString(value.taskTargetHint);
  const selectedTaskId = normalizeOptionalString(value.selectedTaskId);
  const habitTargetHint = normalizeOptionalString(value.habitTargetHint);
  const selectedHabitId = normalizeOptionalString(value.selectedHabitId);
  const isConcurrent = value.isConcurrent === true ? true : undefined;

  if (
    !date
    && !startTime
    && !endTime
    && duration === undefined
    && !tag
    && !content
    && !taskTargetHint
    && !selectedTaskId
    && !habitTargetHint
    && !selectedHabitId
    && isConcurrent === undefined
  ) {
    return null;
  }

  return {
    ...(date ? { date } : {}),
    ...(startTime ? { startTime } : {}),
    ...(endTime ? { endTime } : {}),
    ...(duration !== undefined ? { duration } : {}),
    ...(tag ? { tag } : {}),
    ...(content ? { content } : {}),
    ...(taskTargetHint ? { taskTargetHint } : {}),
    ...(selectedTaskId ? { selectedTaskId } : {}),
    ...(habitTargetHint ? { habitTargetHint } : {}),
    ...(selectedHabitId ? { selectedHabitId } : {}),
    ...(isConcurrent !== undefined ? { isConcurrent } : {}),
  };
};

const normalizeDietCandidate = (value: unknown): AIAssistantDietCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const itemsText = normalizeOptionalString(value.itemsText);
  if (!itemsText) {
    return null;
  }

  const date = normalizeOptionalString(value.date);
  const time = normalizeOptionalString(value.time);
  const mealType = normalizeMealType(value.mealType);
  const tags = normalizeFoodSourceArray(value.tags);
  const feeling = normalizeDietFeeling(value.feeling);
  const cost = normalizePositiveNumber(value.cost);
  const healthScore = normalizeSleepQuality(value.healthScore);

  return {
    ...(date ? { date } : {}),
    ...(time ? { time } : {}),
    ...(mealType ? { mealType } : {}),
    itemsText,
    ...(tags ? { tags } : {}),
    ...(feeling ? { feeling } : {}),
    ...(cost !== undefined ? { cost } : {}),
    ...(healthScore !== undefined ? { healthScore } : {}),
  };
};

const normalizeHabitRecordCandidate = (value: unknown): AIAssistantHabitRecordCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const habitTargetHint = normalizeOptionalString(value.habitTargetHint);
  const numericValue = normalizeNonNegativeNumber(value.value);
  if (!habitTargetHint) {
    return null;
  }
  const selectedHabitId = normalizeOptionalString(value.selectedHabitId);
  const date = normalizeOptionalString(value.date);
  const note = normalizeOptionalString(value.note);
  if (numericValue === undefined) {
    return null;
  }

  return {
    habitTargetHint,
    ...(selectedHabitId ? { selectedHabitId } : {}),
    ...(date ? { date } : {}),
    value: numericValue,
    ...(note ? { note } : {}),
  };
};

const normalizeHabitInitialRecord = (
  value: unknown,
): NonNullable<AIAssistantHabitCandidate['initialRecord']> | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const date = normalizeOptionalString(value.date);
  const numericValue = normalizeNonNegativeNumber(value.value);
  const note = normalizeOptionalString(value.note);
  if (numericValue === undefined) {
    return null;
  }

  return {
    ...(date ? { date } : {}),
    value: numericValue,
    ...(note ? { note } : {}),
  };
};

const normalizeHabitCandidate = (value: unknown): AIAssistantHabitCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const title = normalizeOptionalString(value.title);
  const type = normalizeHabitType(value.type);
  const goal = normalizePositiveNumber(value.goal);
  const unit = normalizeOptionalString(value.unit);
  if (!title || !type || goal === undefined || !unit) {
    return null;
  }

  const frequencyValue = isPlainObject(value.frequency) ? value.frequency : null;
  const frequencyType = normalizeHabitFrequencyType(frequencyValue?.type);
  if (!frequencyType) {
    return null;
  }

  const days = frequencyType === 'weekly'
    ? normalizeWeekdayArray(frequencyValue?.days)
    : frequencyType === 'monthly'
      ? normalizeMonthdayArray(frequencyValue?.days)
      : undefined;
  const interval = normalizePositiveInteger(frequencyValue?.interval);
  if (
    (frequencyType === 'weekly' && !days)
    || (frequencyType === 'monthly' && !days)
    || (frequencyType === 'custom' && interval === undefined)
  ) {
    return null;
  }
  const timeOfDay = normalizeHabitTimeOfDay(value.timeOfDay);
  const initialRecord = value.initialRecord === null
    ? null
    : normalizeHabitInitialRecord(value.initialRecord);
  if (value.initialRecord !== undefined && value.initialRecord !== null && !initialRecord) {
    return null;
  }

  return {
    title,
    type,
    goal,
    unit,
    frequency: {
      type: frequencyType,
      ...(days ? { days } : {}),
      ...(interval !== undefined ? { interval } : {}),
    },
    ...(timeOfDay ? { timeOfDay } : {}),
    ...(value.initialRecord !== undefined ? { initialRecord } : {}),
  };
};

const normalizeWaterIntake = (value: unknown): AIAssistantWaterIntakeCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const amount = normalizePositiveNumber(value.amount);
  if (amount === undefined) {
    return null;
  }

  return {
    amount,
    time: normalizeOptionalString(value.time),
  };
};

const normalizeWaterCandidate = (value: unknown): AIAssistantWaterCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const date = normalizeOptionalString(value.date);
  const goal = normalizePositiveNumber(value.goal);
  const intakes = Array.isArray(value.intakes)
    ? value.intakes
      .map((item) => normalizeWaterIntake(item))
      .filter((item): item is AIAssistantWaterIntakeCandidate => Boolean(item))
    : [];

  if (!date && goal === undefined && intakes.length === 0) {
    return null;
  }

  return {
    ...(date ? { date } : {}),
    ...(goal !== undefined ? { goal } : {}),
    intakes,
  };
};

const MEMORY_KIND_VALUES = new Set<AIMemoryDraft['kind']>([
  'preference',
  'routine',
  'long_term_goal',
  'academic_context',
  'recurring_blocker',
  'effective_method',
  'stable_constraint',
]);

const MEMORY_RISK_LEVEL_VALUES = new Set<AIMemoryDraft['riskLevel']>([
  'low',
  'medium',
  'high',
]);

const MEMORY_EVIDENCE_SOURCE_TYPE_VALUES = new Set<AIMemoryEvidenceRef['sourceType']>([
  'memory',
  'task',
  'journal',
  'weeklyReview',
  'sleepRecord',
  'dietRecord',
  'waterRecord',
  'course',
  'systemSummary',
]);

const normalizeMemoryKind = (value: unknown): AIMemoryDraft['kind'] | undefined =>
  typeof value === 'string' && MEMORY_KIND_VALUES.has(value as AIMemoryDraft['kind'])
    ? value as AIMemoryDraft['kind']
    : undefined;

const normalizeMemoryRiskLevel = (
  value: unknown,
): AIMemoryDraft['riskLevel'] | undefined =>
  typeof value === 'string' && MEMORY_RISK_LEVEL_VALUES.has(value as AIMemoryDraft['riskLevel'])
    ? value as AIMemoryDraft['riskLevel']
    : undefined;

const normalizeMemoryEvidenceSourceType = (
  value: unknown,
): AIMemoryEvidenceRef['sourceType'] | undefined =>
  typeof value === 'string'
  && MEMORY_EVIDENCE_SOURCE_TYPE_VALUES.has(value as AIMemoryEvidenceRef['sourceType'])
    ? value as AIMemoryEvidenceRef['sourceType']
    : undefined;

const normalizeMemoryEvidenceRef = (value: unknown): AIMemoryEvidenceRef | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const sourceType = normalizeMemoryEvidenceSourceType(value.sourceType);
  const sourceId = normalizeOptionalString(value.sourceId);
  const label = normalizeOptionalString(value.label);

  if (!sourceType || !sourceId || !label) {
    return null;
  }

  return {
    sourceType,
    sourceId,
    label,
    ...(normalizeOptionalString(value.date) ? { date: normalizeOptionalString(value.date) } : {}),
    ...(normalizeOptionalString(value.excerpt)
      ? { excerpt: normalizeOptionalString(value.excerpt) }
      : {}),
  };
};

const normalizeMemoryConfidence = (value: unknown): number | undefined => {
  const confidence = normalizeNumber(value);
  if (confidence === undefined || confidence < 0 || confidence > 1) {
    return undefined;
  }

  return confidence;
};

const deduplicateMemoryEvidenceRefs = (
  refs: AIMemoryEvidenceRef[],
): AIMemoryEvidenceRef[] => {
  const seen = new Set<string>();
  const deduped: AIMemoryEvidenceRef[] = [];

  refs.forEach((item) => {
    const key = `${item.sourceType}::${item.sourceId}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    deduped.push(item);
  });

  return deduped;
};

export const normalizeAIMemoryDraft = (value: unknown): AIMemoryDraft | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const kind = normalizeMemoryKind(value.kind);
  const title = normalizeOptionalString(value.title);
  const summary = normalizeOptionalString(value.summary);
  const confidence = normalizeMemoryConfidence(value.confidence);
  const riskLevel = normalizeMemoryRiskLevel(value.riskLevel);
  const sourceRefs = deduplicateMemoryEvidenceRefs(Array.isArray(value.sourceRefs)
    ? value.sourceRefs
      .map((item) => normalizeMemoryEvidenceRef(item))
      .filter((item): item is AIMemoryEvidenceRef => Boolean(item))
    : []);

  if (
    !kind
    || !title
    || !summary
    || confidence === undefined
    || !riskLevel
    || sourceRefs.length === 0
  ) {
    return null;
  }

  return {
    kind,
    title,
    summary,
    confidence,
    riskLevel,
    sourceRefs,
  };
};

export const normalizeAIMemoryCardUpdatePatch = (
  value: unknown,
): AIMemoryCardUpdatePatch | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const allowedKeys = new Set(['title', 'summary']);
  const rawKeys = Object.keys(value);
  if (rawKeys.some((key) => !allowedKeys.has(key))) {
    return null;
  }

  const hasTitle = Object.prototype.hasOwnProperty.call(value, 'title');
  const hasSummary = Object.prototype.hasOwnProperty.call(value, 'summary');
  const title = hasTitle ? normalizeOptionalString(value.title) : undefined;
  const summary = hasSummary ? normalizeOptionalString(value.summary) : undefined;

  if ((hasTitle && !title) || (hasSummary && !summary)) {
    return null;
  }

  const patch: AIMemoryCardUpdatePatch = {};
  if (title !== undefined) {
    patch.title = title;
  }
  if (summary !== undefined) {
    patch.summary = summary;
  }

  return Object.keys(patch).length > 0 ? patch : null;
};

export const createEmptyAIAssistantParsePayload = (): AIAssistantParsePayload => ({
  clarifications: [],
  clarificationQuestions: [],
  tasks: [],
  taskUpdates: [],
  projectProgressCandidates: [],
  dailySummaryDraft: null,
  weeklyReviewDraft: null,
  sleepCandidate: null,
  focusCandidates: [],
  dietCandidates: [],
  habitRecordCandidates: [],
  habitCandidates: [],
  waterCandidate: null,
  memoryDrafts: [],
  unclassifiedText: '',
});

export const createEmptyAIAssistantCoachResult = (): AIAssistantCoachResult => ({
  summary: '',
  suggestions: [],
  clarifications: [],
  taskCandidates: [],
  taskUpdates: [],
  memoryDrafts: [],
});

export const normalizeAIAssistantParsePayload = (
  value: unknown,
): AIAssistantParsePayload => {
  if (!isPlainObject(value)) {
    return createEmptyAIAssistantParsePayload();
  }

  const seenClarificationQuestionIds = new Set<string>();

  return {
    clarifications: normalizeStringArray(value.clarifications),
    clarificationQuestions: Array.isArray(value.clarificationQuestions)
      ? value.clarificationQuestions
        .map((item) => normalizeClarificationQuestion(item))
        .filter((item): item is AIAssistantClarificationQuestion => {
          if (!item || seenClarificationQuestionIds.has(item.id)) {
            return false;
          }

          seenClarificationQuestionIds.add(item.id);
          return true;
        })
        .slice(0, 2)
      : [],
    tasks: Array.isArray(value.tasks)
      ? value.tasks
        .map((item) => normalizeTask(item))
        .filter((item): item is AIAssistantTaskCandidate => Boolean(item))
      : [],
    taskUpdates: Array.isArray(value.taskUpdates)
      ? value.taskUpdates
        .map((item) => normalizeTaskUpdate(item))
        .filter((item): item is AIAssistantTaskUpdateCandidate => Boolean(item))
      : [],
    projectProgressCandidates: Array.isArray(value.projectProgressCandidates)
      ? value.projectProgressCandidates
        .map((item) => normalizeProjectProgressCandidate(item))
        .filter((item): item is AIAssistantProjectProgressCandidate => Boolean(item))
      : [],
    dailySummaryDraft: normalizeTextAppendDraft(value.dailySummaryDraft),
    weeklyReviewDraft: normalizeWeeklyReviewDraft(value.weeklyReviewDraft),
    sleepCandidate: normalizeSleepCandidate(value.sleepCandidate),
    focusCandidates: Array.isArray(value.focusCandidates)
      ? value.focusCandidates
        .map((item) => normalizeFocusCandidate(item))
        .filter((item): item is AIAssistantFocusCandidate => Boolean(item))
      : [],
    dietCandidates: Array.isArray(value.dietCandidates)
      ? value.dietCandidates
        .map((item) => normalizeDietCandidate(item))
        .filter((item): item is AIAssistantDietCandidate => Boolean(item))
      : [],
    habitRecordCandidates: Array.isArray(value.habitRecordCandidates)
      ? value.habitRecordCandidates
        .map((item) => normalizeHabitRecordCandidate(item))
        .filter((item): item is AIAssistantHabitRecordCandidate => Boolean(item))
      : [],
    habitCandidates: Array.isArray(value.habitCandidates)
      ? value.habitCandidates
        .map((item) => normalizeHabitCandidate(item))
        .filter((item): item is AIAssistantHabitCandidate => Boolean(item))
      : [],
    waterCandidate: normalizeWaterCandidate(value.waterCandidate),
    memoryDrafts: Array.isArray(value.memoryDrafts)
      ? value.memoryDrafts
        .map((item) => normalizeAIMemoryDraft(item))
        .filter((item): item is AIMemoryDraft => Boolean(item))
      : [],
    unclassifiedText: normalizeString(value.unclassifiedText),
  };
};

export const normalizeAIAssistantCoachResult = (
  value: unknown,
): AIAssistantCoachResult => {
  if (!isPlainObject(value)) {
    return createEmptyAIAssistantCoachResult();
  }

  return {
    summary: normalizeString(value.summary),
    suggestions: normalizeStringArray(value.suggestions),
    clarifications: normalizeStringArray(value.clarifications),
    taskCandidates: Array.isArray(value.taskCandidates)
      ? value.taskCandidates
        .map((item) => normalizeTask(item))
        .filter((item): item is AIAssistantTaskCandidate => Boolean(item))
      : [],
    taskUpdates: Array.isArray(value.taskUpdates)
      ? value.taskUpdates
        .map((item) => normalizeTaskUpdate(item))
        .filter((item): item is AIAssistantTaskUpdateCandidate => Boolean(item))
      : [],
    memoryDrafts: Array.isArray(value.memoryDrafts)
      ? value.memoryDrafts
        .map((item) => normalizeAIMemoryDraft(item))
        .filter((item): item is AIMemoryDraft => Boolean(item))
      : [],
  };
};

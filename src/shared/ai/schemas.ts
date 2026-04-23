import type {
  AIAssistantClarificationOption,
  AIAssistantClarificationQuestion,
  AIAssistantClarificationSelectionMode,
  AIAssistantCoachResult,
  AIMemoryCardUpdatePatch,
  AIMemoryDraft,
  AIMemoryEvidenceRef,
  AIAssistantDietCandidate,
  AIAssistantParsePayload,
  AIAssistantTaskScene,
  AIAssistantSleepCandidate,
  AIAssistantTaskCandidate,
  AIAssistantTaskUpdateCandidate,
  AIAssistantTextAppendDraft,
  AIAssistantWaterCandidate,
  AIAssistantWaterIntakeCandidate,
  AIAssistantWeeklyReviewDraft,
} from '../../types/ai';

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
    'dailySummaryDraft',
    'tomorrowPlanDraft',
    'weeklyReviewDraft',
    'sleepCandidate',
    'dietCandidates',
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
          scene: {
            type: 'string',
            enum: ['life', 'study', 'internship', 'club', 'self_growth', 'finance'],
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
          scene: {
            type: 'string',
            enum: ['life', 'study', 'internship', 'club', 'self_growth', 'finance'],
          },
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
          },
        },
        { type: 'null' },
      ],
    },
    tomorrowPlanDraft: {
      anyOf: [
        {
          type: 'object',
          additionalProperties: false,
          required: ['appendText'],
          properties: {
            appendText: { type: 'string' },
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
          },
        },
        { type: 'null' },
      ],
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

const normalizeMealType = (value: unknown): AIAssistantDietCandidate['mealType'] => {
  if (value === 'breakfast' || value === 'lunch' || value === 'dinner' || value === 'snack') {
    return value;
  }

  return undefined;
};

const normalizeTask = (value: unknown): AIAssistantTaskCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const title = normalizeOptionalString(value.title);
  if (!title) {
    return null;
  }

  return {
    title,
    description: normalizeOptionalString(value.description),
    planDate: normalizeOptionalString(value.planDate),
    estimatedMinutes: normalizePositiveNumber(value.estimatedMinutes),
    scene: normalizeTaskScene(value.scene),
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
  const scene = normalizeTaskScene(value.scene);
  const selectedTaskId = normalizeOptionalString(value.selectedTaskId);

  if (
    !title
    && !description
    && !planDate
    && estimatedMinutes === undefined
    && !scene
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
    ...(scene ? { scene } : {}),
  };
};

const normalizeTextAppendDraft = (value: unknown): AIAssistantTextAppendDraft | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const appendText = normalizeOptionalString(value.appendText);
  if (!appendText) {
    return null;
  }

  return {
    appendText,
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
  if (!date && !bedtime && !wakeTime && !note) {
    return null;
  }

  return {
    ...(date ? { date } : {}),
    ...(bedtime ? { bedtime } : {}),
    ...(wakeTime ? { wakeTime } : {}),
    ...(note ? { note } : {}),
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

  return {
    itemsText,
    date: normalizeOptionalString(value.date),
    time: normalizeOptionalString(value.time),
    mealType: normalizeMealType(value.mealType),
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
  dailySummaryDraft: null,
  tomorrowPlanDraft: null,
  weeklyReviewDraft: null,
  sleepCandidate: null,
  dietCandidates: [],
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
    dailySummaryDraft: normalizeTextAppendDraft(value.dailySummaryDraft),
    tomorrowPlanDraft: normalizeTextAppendDraft(value.tomorrowPlanDraft),
    weeklyReviewDraft: normalizeWeeklyReviewDraft(value.weeklyReviewDraft),
    sleepCandidate: normalizeSleepCandidate(value.sleepCandidate),
    dietCandidates: Array.isArray(value.dietCandidates)
      ? value.dietCandidates
        .map((item) => normalizeDietCandidate(item))
        .filter((item): item is AIAssistantDietCandidate => Boolean(item))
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

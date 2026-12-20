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
  AIAssistantSleepNapCandidate,
  AIAssistantTaskScene,
  AIAssistantSleepCandidate,
  AIAssistantTaskCandidate,
  AIAssistantTaskUpdateCandidate,
  AIAssistantTextAppendDraft,
  AIAssistantWaterCandidate,
  AIAssistantWaterIntakeCandidate,
  AIAssistantWeeklyReviewDraft,
  AIReflectionCoverage,
  AIReflectionLetterResult,
  AIReflectionObservationResult,
} from '../../types/ai';
import type {
  TaskQuadrant,
  TaskStatus,
  DietFeeling,
  FoodSource,
  ReflectionDataStatus,
  ReflectionLetterDimension,
  SleepQuality,
} from '../../types';
import { DIET_ICON_CATEGORIES } from '../../data/dietIcons';
import { normalizeDateRange, parseDateRangePhrase } from './dateRangePhraseLexicon';
import { parseRecurringPhrase } from './recurringPhraseLexicon';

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
          planDate: {
            type: 'string',
            description: '相对时间表达式（下周五/这周末/下周末等）必须原样填入，禁止自行换算为具体日期；仅显式日期（YYYY-MM-DD/M月D日/D号）按原文填写',
          },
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
          recurringPhrase: {
            type: 'string',
            description: '周期说法原样填入本字段（如「每天」「隔天」「每隔一天」「每两周」「每周三」「工作日」「每个月」）；禁止自行换算频率或间隔，本地会精确换算',
          },
          dateRangePhrase: {
            type: 'string',
            description: '有限跨天区间原样填入本字段（如「11月12日到15日」「从明天起连续四天」「接下来三天」）；禁止自行换算起止日期，本地会精确换算。无限重复请填 recurringPhrase，不要填本字段',
          },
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
          selectedTaskId: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          planDate: {
            type: 'string',
            description: '相对时间表达式（下周五/这周末/下周末等）必须原样填入，禁止自行换算为具体日期；仅显式日期（YYYY-MM-DD/M月D日/D号）按原文填写',
          },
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
            weekTarget: {
              type: 'string',
              enum: ['current', 'previous'],
            },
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
            sleepLatencyMinutes: { type: 'number' },
            nightAwakenings: { type: 'number' },
            wakeEnergy: { type: 'number', enum: [1, 2, 3, 4, 5] },
            tags: {
              type: 'array',
              items: { type: 'string' },
            },
            naps: {
              type: 'array',
              items: {
                type: 'object',
                additionalProperties: false,
                properties: {
                  startTime: { type: 'string' },
                  endTime: { type: 'string' },
                  duration: { type: 'number' },
                  note: { type: 'string' },
                },
              },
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
        required: ['name'],
        properties: {
          date: { type: 'string' },
          time: { type: 'string' },
          mealType: {
            type: 'string',
            enum: ['breakfast', 'lunch', 'dinner', 'snack'],
          },
          name: { type: 'string' },
          quantityText: {
            type: 'string',
            description: '数量或分量文本原样填入（如「两碗」「一大杯」「半份」），没有数量就省略；禁止自行换算',
          },
          icons: {
            type: 'array',
            items: { type: 'string' },
          },
          tags: {
            type: 'array',
            items: { type: 'string' },
          },
          feeling: {
            type: 'string',
            enum: ['hungry', 'perfect', 'full', 'stuffed', 'greasy', 'light'],
          },
          cost: { type: 'number' },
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

const normalizeWideCharacters = (value: string): string => value
  .replace(/[０-９Ａ-Ｚａ-ｚ]/g, (char) => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
  .replace(/：/g, ':')
  .replace(/／/g, '/')
  .replace(/[．。]/g, '.');

const normalizeEnumToken = (value: unknown): string | undefined => {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return undefined;
  }

  return normalizeWideCharacters(normalized)
    .toLocaleLowerCase()
    .replace(/[\s_-]+/g, '');
};

const isLeapYear = (year: number): boolean =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

const getDaysInMonth = (year: number, month: number): number => {
  switch (month) {
    case 2:
      return isLeapYear(year) ? 29 : 28;
    case 4:
    case 6:
    case 9:
    case 11:
      return 30;
    default:
      return 31;
  }
};

const toDateKey = (year: number, month: number, day: number): string =>
  `${year}-${`${month}`.padStart(2, '0')}-${`${day}`.padStart(2, '0')}`;

/** 形状是否为「年-月-日 / 年月日」日期字面量（不含分隔符强弱）。 */
const hasDateLikeShape = (normalized: string): boolean => {
  const compact = normalizeWideCharacters(normalized).replace(/\s+/g, '');
  return /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/u.test(compact)
    || /^(\d{4})年(\d{1,2})月(\d{1,2})(?:日)?$/u.test(compact);
};

/** 形状为「年-月-日 / 年月日」的字符串是否指向真实存在的日期（2026-11-12 D9 越界收口）。 */
const isCalendarDateString = (normalized: string): boolean => {
  const compact = normalizeWideCharacters(normalized).replace(/\s+/g, '');
  const dashMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/u.exec(compact);
  if (dashMatch) {
    const year = Number.parseInt(dashMatch[1], 10);
    const month = Number.parseInt(dashMatch[2], 10);
    const day = Number.parseInt(dashMatch[3], 10);
    return month >= 1 && month <= 12 && day >= 1 && day <= getDaysInMonth(year, month);
  }

  const chineseMatch = /^(\d{4})年(\d{1,2})月(\d{1,2})(?:日)?$/u.exec(compact);
  if (chineseMatch) {
    const year = Number.parseInt(chineseMatch[1], 10);
    const month = Number.parseInt(chineseMatch[2], 10);
    const day = Number.parseInt(chineseMatch[3], 10);
    return month >= 1 && month <= 12 && day >= 1 && day <= getDaysInMonth(year, month);
  }

  // 非标准形状（短语、相对词等）不在本函数判定范围，交由日期词法层处理。
  return true;
};

const normalizeOptionalDateString = (value: unknown): string | undefined => {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return undefined;
  }

  // D9（2026-11-12 宁缺勿错，同 2026-11-10 时间字段收口哲学）：越界日期
  // （如 2026-02-30、2026-13-05）不再原样透传进候选，改回 undefined 丢弃。
  if (!isCalendarDateString(normalized)) {
    return undefined;
  }

  const compact = normalizeWideCharacters(normalized).replace(/\s+/g, '');
  const dashMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/u.exec(compact);
  if (dashMatch) {
    const year = Number.parseInt(dashMatch[1], 10);
    const month = Number.parseInt(dashMatch[2], 10);
    const day = Number.parseInt(dashMatch[3], 10);
    return toDateKey(year, month, day);
  }

  const chineseMatch = /^(\d{4})年(\d{1,2})月(\d{1,2})(?:日)?$/u.exec(compact);
  if (chineseMatch) {
    const year = Number.parseInt(chineseMatch[1], 10);
    const month = Number.parseInt(chineseMatch[2], 10);
    const day = Number.parseInt(chineseMatch[3], 10);
    return toDateKey(year, month, day);
  }

  return normalized;
};

const normalizeOptionalTimeString = (value: unknown): string | undefined => {
  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return undefined;
  }

  const compact = normalizeWideCharacters(normalized).replace(/\s+/g, '');
  const colonMatch = /^(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?$/u.exec(compact);
  if (colonMatch) {
    const hour = Number.parseInt(colonMatch[1], 10);
    const minute = Number.parseInt(colonMatch[2], 10);
    const second = colonMatch[3] ? Number.parseInt(colonMatch[3], 10) : undefined;
    if (
      hour >= 0
      && hour <= 23
      && minute >= 0
      && minute <= 59
      && (second === undefined || (second >= 0 && second <= 59))
    ) {
      return `${`${hour}`.padStart(2, '0')}:${`${minute}`.padStart(2, '0')}`;
    }
  }

  const chineseMatch = /^(\d{1,2})(?:点|时)(半|(\d{1,2})(?:分)?)?$/u.exec(compact);
  if (chineseMatch) {
    const hour = Number.parseInt(chineseMatch[1], 10);
    const minute = chineseMatch[2] === '半'
      ? 30
      : chineseMatch[3]
        ? Number.parseInt(chineseMatch[3], 10)
        : 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return `${`${hour}`.padStart(2, '0')}:${`${minute}`.padStart(2, '0')}`;
    }
  }

  // 2026-11-10 说法覆盖面 G2（E24 根因收口）：非时刻形（如「晚上」）不再原样透传——
  // 原透传会把时段词写进 startTime 提案参数成为错值；现改为丢弃（宁缺勿错），
  // 提示词条目同批要求模型换算 HH:mm 或留空+澄清。
  return undefined;
};

const normalizeNumber = (value: unknown): number | undefined => {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }

  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return undefined;
  }

  const compact = normalizeWideCharacters(normalized).replace(/,/g, '');
  const match = /^([+-]?(?:\d+|\d*\.\d+))(?:\s*(?:min|mins|minute|minutes|分钟|分|ml|毫升|次|小时|h|元|块))?$/iu.exec(compact);
  if (!match) {
    return undefined;
  }

  const parsed = Number.parseFloat(match[1]);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const normalizePositiveNumber = (value: unknown): number | undefined => {
  const normalized = normalizeNumber(value);
  if (normalized === undefined || normalized <= 0 || normalized > 1_000_000) {
    return undefined;
  }

  return normalized;
};

/** 时长字段专用归一化（AI-10）：识别小时/h/hr 乘 60 并支持「1小时30分钟」「半小时」。 */
const normalizeDurationMinutes = (value: unknown): number | undefined => {
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 && value <= 1440 ? value : undefined;
  }

  const normalized = normalizeOptionalString(value);
  if (!normalized) {
    return undefined;
  }

  const compact = normalizeWideCharacters(normalized).replace(/,/g, '').replace(/\s+/gu, '');
  if (/^半个?(?:小时|钟头)$/u.test(compact)) {
    return 30;
  }

  const hourMinuteMatch = /^(\d+(?:\.\d+)?)(?:个小时|小时|钟头|hours?|hrs?|h)(?:(半)|(\d+(?:\.\d+)?)(?:分钟|分|minutes?|mins?|min)?)?$/iu.exec(compact);
  if (hourMinuteMatch) {
    const hours = Number.parseFloat(hourMinuteMatch[1]);
    if (!Number.isFinite(hours) || hours < 0) {
      return undefined;
    }
    const minutes = hourMinuteMatch[2]
      ? 30
      : (hourMinuteMatch[3] ? Number.parseFloat(hourMinuteMatch[3]) : 0);
    if (!Number.isFinite(minutes) || minutes < 0) {
      return undefined;
    }
    const total = Math.round((hours * 60 + minutes) * 100) / 100;
    return total > 0 ? total : undefined;
  }

  const minuteMatch = /^(\d+(?:\.\d+)?)(?:minutes?|mins?|min|分钟|分)?$/iu.exec(compact);
  if (!minuteMatch) {
    return undefined;
  }

  const parsed = Number.parseFloat(minuteMatch[1]);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
};

const normalizePositiveInteger = (value: unknown): number | undefined => {
  const normalized = normalizePositiveNumber(value);
  if (normalized === undefined || !Number.isInteger(normalized)) {
    return undefined;
  }

  return normalized;
};

const normalizeNonNegativeInteger = (value: unknown): number | undefined => {
  const normalized = normalizeNonNegativeNumber(value);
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

const normalizeBoolean = (value: unknown): boolean => {
  if (value === true) {
    return true;
  }

  if (value === false) {
    return false;
  }

  const normalized = normalizeEnumToken(value);
  if (!normalized) {
    return false;
  }

  return (
    normalized === 'true'
    || normalized === '1'
    || normalized === 'yes'
    || normalized === 'y'
    || normalized === '是'
    || normalized === '对'
  );
};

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

// 模型常省略澄清问题的结构性 id（语义字段 question/label/contextAppend 齐全）：
// 以文本哈希合成确定性 id，缺省 selectionMode 为 single，缺省 contextAppend 用 label。
const hashClarificationText = (text: string): string => {
  let hash = 0;
  for (let index = 0; index < text.length; index += 1) {
    hash = ((hash * 31) + text.charCodeAt(index)) % 0x7fffffff;
  }
  return hash.toString(36);
};

const normalizeClarificationOption = (
  value: unknown,
): AIAssistantClarificationOption | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const label = normalizeOptionalString(value.label);
  if (!label) {
    return null;
  }

  const id = normalizeOptionalString(value.id) ?? `clarify-o:${hashClarificationText(label)}`;
  const contextAppend = normalizeOptionalString(value.contextAppend) ?? label;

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

  const question = normalizeOptionalString(value.question);
  if (!question) {
    return null;
  }

  const id = normalizeOptionalString(value.id) ?? `clarify-q:${hashClarificationText(question)}`;
  const selectionMode = normalizeClarificationSelectionMode(value.selectionMode) ?? 'single';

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

const TASK_SCENE_ALIASES: Record<string, AIAssistantTaskScene> = {
  life: 'life',
  生活: 'life',
  study: 'study',
  学习: 'study',
  学业: 'study',
  internship: 'internship',
  实习: 'internship',
  工作: 'internship',
  club: 'club',
  社团: 'club',
  组织: 'club',
  selfgrowth: 'self_growth',
  自我成长: 'self_growth',
  成长: 'self_growth',
  finance: 'finance',
  财务: 'finance',
  理财: 'finance',
  habit: 'habit',
  习惯: 'habit',
};

const normalizeTaskScene = (
  value: unknown,
): AIAssistantTaskScene | undefined => {
  const normalized = normalizeEnumToken(value);
  return normalized ? TASK_SCENE_ALIASES[normalized] : undefined;
};

const TASK_QUADRANT_ALIASES: Record<string, TaskQuadrant> = {
  q1: 'q1',
  第一象限: 'q1',
  重要且紧急: 'q1',
  重要紧急: 'q1',
  q2: 'q2',
  第二象限: 'q2',
  重要不紧急: 'q2',
  重要且不紧急: 'q2',
  q3: 'q3',
  第三象限: 'q3',
  不重要但紧急: 'q3',
  不重要且紧急: 'q3',
  q4: 'q4',
  第四象限: 'q4',
  不重要不紧急: 'q4',
  不重要且不紧急: 'q4',
  someday: 'someday',
  将来某天: 'someday',
  稍后: 'someday',
};

const normalizeTaskQuadrant = (
  value: unknown,
): TaskQuadrant | undefined => {
  const normalized = normalizeEnumToken(value);
  return normalized ? TASK_QUADRANT_ALIASES[normalized] : undefined;
};

const TASK_STATUS_ALIASES: Record<string, TaskStatus> = {
  todo: 'todo',
  待办: 'todo',
  待处理: 'todo',
  blocked: 'blocked',
  阻塞: 'blocked',
  受阻: 'blocked',
  inreview: 'in_review',
  审核中: 'in_review',
  复核中: 'in_review',
  完成前检查: 'in_review',
  completed: 'completed',
  done: 'completed',
  已完成: 'completed',
  完成: 'completed',
};

const normalizeTaskStatus = (
  value: unknown,
): TaskStatus | undefined => {
  const normalized = normalizeEnumToken(value);
  return normalized ? TASK_STATUS_ALIASES[normalized] : undefined;
};

const normalizeSleepQuality = (value: unknown): SleepQuality | undefined => {
  const numeric = normalizeNumber(value);
  if (numeric === 1 || numeric === 2 || numeric === 3 || numeric === 4 || numeric === 5) {
    return numeric;
  }

  const normalized = normalizeEnumToken(value);
  if (!normalized) {
    return undefined;
  }

  const textualMap: Record<string, SleepQuality> = {
    很差: 1,
    较差: 2,
    一般: 3,
    不错: 4,
    很好: 5,
    // 新档位显示名（Sleep constants：质量 较好；精力 极差/疲惫/恢复/充沛），别名保留原有词条不删。
    较好: 4,
    极差: 1,
    疲惫: 2,
    恢复: 4,
    充沛: 5,
    poor: 2,
    good: 4,
    excellent: 5,
  };
  if (textualMap[normalized] !== undefined) {
    return textualMap[normalized];
  }

  return undefined;
};

const FOOD_SOURCE_ALIASES: Record<string, FoodSource> = {
  canteen: 'canteen',
  食堂: 'canteen',
  takeout: 'takeout',
  外卖: 'takeout',
  homemade: 'homemade',
  自制: 'homemade',
  家常: 'homemade',
  restaurant: 'restaurant',
  堂食: 'restaurant',
  聚餐: 'restaurant',
  fruit: 'fruit',
  水果: 'fruit',
  snack: 'snack',
  零食: 'snack',
  drink: 'drink',
  饮料: 'drink',
  other: 'other',
  其他: 'other',
  healthy: 'healthy',
  健康: 'healthy',
  unhealthy: 'unhealthy',
  不健康: 'unhealthy',
  highprotein: 'high-protein',
  高蛋白: 'high-protein',
  lowcarb: 'low-carb',
  低碳水: 'low-carb',
  vegan: 'vegan',
  素食: 'vegan',
  spicy: 'spicy',
  辛辣: 'spicy',
  sweet: 'sweet',
  甜食: 'sweet',
  salty: 'salty',
  咸食: 'salty',
  greasy: 'greasy',
  油腻: 'greasy',
  light: 'light',
  清淡: 'light',
};

const normalizeFoodSource = (value: unknown): FoodSource | undefined => {
  const normalized = normalizeEnumToken(value);
  return normalized ? FOOD_SOURCE_ALIASES[normalized] : undefined;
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
  const normalized = normalizeEnumToken(value);
  if (!normalized) {
    return undefined;
  }

  const map: Record<string, DietFeeling> = {
    hungry: 'hungry',
    没饱: 'hungry',
    没吃饱: 'hungry',
    饿: 'hungry',
    perfect: 'perfect',
    正好: 'perfect',
    刚好: 'perfect',
    full: 'full',
    饱了: 'full',
    饱: 'full',
    stuffed: 'stuffed',
    吃撑: 'stuffed',
    太撑了: 'stuffed',
    撑: 'stuffed',
    greasy: 'greasy',
    油腻: 'greasy',
    难吃: 'greasy',
    不好吃: 'greasy',
    light: 'light',
    清淡: 'light',
    好吃: 'light',
    真好吃: 'light',
  };

  return map[normalized];
};

const DIET_ICON_ALIASES = DIET_ICON_CATEGORIES.reduce<Record<string, string>>((acc, category) => {
  category.icons.forEach((icon) => {
    acc[normalizeEnumToken(icon.id) ?? icon.id] = icon.id;
    acc[normalizeEnumToken(icon.name) ?? icon.name] = icon.id;
    acc[normalizeEnumToken(icon.label) ?? icon.label] = icon.id;
  });
  return acc;
}, {});

const normalizeDietIcon = (value: unknown): string | undefined => {
  if (typeof value !== 'string') {
    return undefined;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }

  const normalized = normalizeEnumToken(trimmed);
  if (!normalized) {
    return undefined;
  }

  return DIET_ICON_ALIASES[normalized];
};

const normalizeDietIconArray = (value: unknown): string[] | undefined => {
  if (!Array.isArray(value)) {
    return undefined;
  }

  const seen = new Set<string>();
  const normalized = value
    .map((item) => normalizeDietIcon(item))
    .filter((item): item is string => Boolean(item))
    .filter((item) => {
      if (seen.has(item)) {
        return false;
      }
      seen.add(item);
      return true;
    });

  return normalized.length > 0 ? normalized : undefined;
};

export type AIAssistantParseNormalizationIssueCode =
  | 'invalid-type'
  | 'missing-required-field'
  | 'invalid-enum'
  | 'invalid-date'
  | 'invalid-time'
  | 'invalid-number'
  | 'dropped-empty-candidate'
  | 'dropped-invalid-candidate'
  | 'normalized-field';

export interface AIAssistantParseNormalizationIssue {
  path: string;
  code: AIAssistantParseNormalizationIssueCode;
  message: string;
}

export interface AIAssistantParseNormalizationReport {
  payload: AIAssistantParsePayload;
  issues: AIAssistantParseNormalizationIssue[];
}

const createNormalizationIssue = (
  path: string,
  code: AIAssistantParseNormalizationIssueCode,
  message: string,
): AIAssistantParseNormalizationIssue => ({
  path,
  code,
  message,
});

const hasAnyPresentField = (
  value: Record<string, unknown>,
  keys: string[],
): boolean => keys.some((key) => value[key] !== undefined && value[key] !== null && value[key] !== '');

const collectDietCandidateIssues = (
  items: unknown,
): AIAssistantParseNormalizationIssue[] => {
  if (!Array.isArray(items)) {
    return [];
  }

  return items.flatMap((item, index) => {
    const path = `dietCandidates[${index}]`;
    if (!isPlainObject(item)) {
      return [createNormalizationIssue(path, 'invalid-type', '饮食候选必须是对象。')];
    }

    const name = normalizeOptionalString(item.name) ?? normalizeOptionalString(item.itemsText);
    return name
      ? []
      : [createNormalizationIssue(path, 'missing-required-field', '饮食候选缺少名称。')];
  });
};

const collectSleepNapIssues = (
  items: unknown,
): AIAssistantParseNormalizationIssue[] => {
  if (!Array.isArray(items)) {
    return [];
  }

  return items.flatMap((item, index) => {
    const path = `sleepCandidate.naps[${index}]`;
    if (!isPlainObject(item)) {
      return [createNormalizationIssue(path, 'invalid-type', '午睡候选必须是对象。')];
    }

    if (!hasAnyPresentField(item, ['startTime', 'endTime', 'duration', 'note'])) {
      return [];
    }

    return normalizeSleepNapCandidate(item)
      ? []
      : [createNormalizationIssue(path, 'dropped-invalid-candidate', '午睡候选缺少有效起止时间。')];
  });
};

const collectWaterIntakeIssues = (
  items: unknown,
): AIAssistantParseNormalizationIssue[] => {
  if (!Array.isArray(items)) {
    return [];
  }

  return items.flatMap((item, index) => {
    const path = `waterCandidate.intakes[${index}]`;
    if (!isPlainObject(item)) {
      return [createNormalizationIssue(path, 'invalid-type', '饮水候选必须是对象。')];
    }

    if (normalizePositiveNumber(item.amount) !== undefined) {
      return [];
    }

    return [createNormalizationIssue(path, 'invalid-number', '饮水候选缺少有效饮水量。')];
  });
};

const collectHabitRecordIssues = (
  items: unknown,
): AIAssistantParseNormalizationIssue[] => {
  if (!Array.isArray(items)) {
    return [];
  }

  return items.flatMap((item, index) => {
    const path = `habitRecordCandidates[${index}]`;
    if (!isPlainObject(item)) {
      return [createNormalizationIssue(path, 'invalid-type', '习惯记录候选必须是对象。')];
    }

    const issues: AIAssistantParseNormalizationIssue[] = [];
    if (!normalizeOptionalString(item.habitTargetHint)) {
      issues.push(createNormalizationIssue(path, 'missing-required-field', '习惯记录候选缺少习惯线索。'));
    }
    if (normalizeNonNegativeNumber(item.value) === undefined) {
      issues.push(createNormalizationIssue(path, 'missing-required-field', '习惯记录候选缺少有效数值。'));
    }
    return issues;
  });
};

const collectHabitCandidateIssues = (
  items: unknown,
): AIAssistantParseNormalizationIssue[] => {
  if (!Array.isArray(items)) {
    return [];
  }

  return items.flatMap((item, index) => {
    const path = `habitCandidates[${index}]`;
    if (!isPlainObject(item)) {
      return [createNormalizationIssue(path, 'invalid-type', '习惯候选必须是对象。')];
    }

    const issues: AIAssistantParseNormalizationIssue[] = [];
    if (!normalizeOptionalString(item.title)) {
      issues.push(createNormalizationIssue(path, 'missing-required-field', '习惯候选缺少标题。'));
    }
    if (!normalizeHabitType(item.type)) {
      issues.push(createNormalizationIssue(path, 'invalid-enum', '习惯候选缺少有效类型。'));
    }
    if (normalizePositiveNumber(item.goal) === undefined) {
      issues.push(createNormalizationIssue(path, 'invalid-number', '习惯候选缺少有效目标。'));
    }
    if (!normalizeOptionalString(item.unit)) {
      issues.push(createNormalizationIssue(path, 'missing-required-field', '习惯候选缺少单位。'));
    }

    const frequencyValue = isPlainObject(item.frequency) ? item.frequency : null;
    const frequencyType = normalizeHabitFrequencyType(frequencyValue?.type);
    if (!frequencyType) {
      issues.push(createNormalizationIssue(`${path}.frequency`, 'missing-required-field', '习惯候选缺少重复频率。'));
      return issues;
    }

    const days = frequencyType === 'weekly'
      ? normalizeWeekdayArray(frequencyValue?.days)
      : frequencyType === 'monthly'
        ? normalizeMonthdayArray(frequencyValue?.days)
        : undefined;
    const interval = normalizePositiveInteger(frequencyValue?.interval);

    if (frequencyType === 'weekly' && !days) {
      issues.push(createNormalizationIssue(`${path}.frequency.days`, 'missing-required-field', '每周习惯缺少有效重复日。'));
    }
    if (frequencyType === 'monthly' && !days) {
      issues.push(createNormalizationIssue(`${path}.frequency.days`, 'missing-required-field', '每月习惯缺少有效重复日。'));
    }
    if (frequencyType === 'custom' && interval === undefined) {
      issues.push(createNormalizationIssue(`${path}.frequency.interval`, 'missing-required-field', '自定义习惯缺少有效间隔。'));
    }

    return issues;
  });
};

/** 参与 invalid-date 巡检的日期字段名（D9：候选级日期字段，不含区间端点/嵌套明细）。 */
const DATE_FIELD_NAMES = new Set(['date', 'planDate']);

const collectDateStringIssues = (
  container: unknown,
  basePath: string,
  issues: AIAssistantParseNormalizationIssue[],
): void => {
  if (Array.isArray(container)) {
    container.forEach((item, index) => collectDateStringIssues(item, `${basePath}.${index}`, issues));
    return;
  }
  if (!isPlainObject(container)) {
    return;
  }
  for (const [key, raw] of Object.entries(container)) {
    // 只报「长得像日期字面量但越界」的值——相对时间词（如「下周五」）允许原样
    // 进 planDate 由确定性词法层换算，不得误报（2026-11-12 D9 收窄）。
    if (typeof raw === 'string' && DATE_FIELD_NAMES.has(key) && hasDateLikeShape(raw) && !isCalendarDateString(raw)) {
      issues.push(createNormalizationIssue(
        `${basePath}.${key}`,
        'invalid-date',
        `日期字段 ${key} 的值「${raw}」不是真实存在的日期，已丢弃。`,
      ));
    }
  }
};

const collectAIAssistantParseNormalizationIssues = (
  value: unknown,
): AIAssistantParseNormalizationIssue[] => {
  if (!isPlainObject(value)) {
    return [createNormalizationIssue('', 'invalid-type', 'AI 解析结果必须是对象。')];
  }

  const issues: AIAssistantParseNormalizationIssue[] = [
    ...collectDietCandidateIssues(value.dietCandidates),
    ...collectSleepNapIssues(isPlainObject(value.sleepCandidate) ? value.sleepCandidate.naps : undefined),
    ...collectWaterIntakeIssues(isPlainObject(value.waterCandidate) ? value.waterCandidate.intakes : undefined),
    ...collectHabitRecordIssues(value.habitRecordCandidates),
    ...collectHabitCandidateIssues(value.habitCandidates),
  ];
  // D9（2026-11-12）：候选级日期字段越界时产出 invalid-date 问题码，
  // 让 parseInput 的归一化警告把「已忽略 N 条不完整候选」如实提示给用户。
  for (const [key, container] of Object.entries(value)) {
    if (container !== null && container !== undefined) {
      collectDateStringIssues(container, key, issues);
    }
  }
  return issues;
};

const normalizeMealType = (value: unknown): AIAssistantDietCandidate['mealType'] => {
  const normalized = normalizeEnumToken(value);
  if (!normalized) {
    return undefined;
  }

  const map: Record<string, AIAssistantDietCandidate['mealType']> = {
    breakfast: 'breakfast',
    早餐: 'breakfast',
    早饭: 'breakfast',
    lunch: 'lunch',
    午餐: 'lunch',
    午饭: 'lunch',
    中午: 'lunch',
    晌午: 'lunch',
    dinner: 'dinner',
    晚餐: 'dinner',
    晚饭: 'dinner',
    snack: 'snack',
    加餐: 'snack',
    零食: 'snack',
    宵夜: 'snack',
    夜宵: 'snack',
    半夜: 'snack',
  };

  return map[normalized];
};

const normalizeHabitType = (value: unknown): AIAssistantHabitCandidate['type'] | undefined => {
  const normalized = normalizeEnumToken(value);
  if (!normalized) {
    return undefined;
  }

  const map: Record<string, AIAssistantHabitCandidate['type']> = {
    boolean: 'boolean',
    打钩: 'boolean',
    勾选: 'boolean',
    check: 'boolean',
    count: 'count',
    计数: 'count',
    次数: 'count',
    time: 'time',
    计时: 'time',
    时长: 'time',
  };

  return map[normalized];
};

const normalizeHabitFrequencyType = (
  value: unknown,
): AIAssistantHabitCandidate['frequency']['type'] | undefined => {
  const normalized = normalizeEnumToken(value);
  if (!normalized) {
    return undefined;
  }

  const map: Record<string, AIAssistantHabitCandidate['frequency']['type']> = {
    daily: 'daily',
    每天: 'daily',
    每日: 'daily',
    weekly: 'weekly',
    每周: 'weekly',
    monthly: 'monthly',
    每月: 'monthly',
    custom: 'custom',
    自定义: 'custom',
    间隔: 'custom',
  };

  return map[normalized];
};

const normalizeHabitTimeOfDay = (
  value: unknown,
): AIAssistantHabitCandidate['timeOfDay'] | undefined => {
  const normalized = normalizeEnumToken(value);
  if (!normalized) {
    return undefined;
  }

  const map: Record<string, AIAssistantHabitCandidate['timeOfDay']> = {
    morning: 'morning',
    早上: 'morning',
    上午: 'morning',
    睡前: 'evening',
    afternoon: 'afternoon',
    下午: 'afternoon',
    evening: 'evening',
    晚上: 'evening',
    夜间: 'evening',
    any: 'any',
    任意: 'any',
    全天: 'any',
  };

  return map[normalized];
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

const normalizeTask = (
  value: unknown,
  options?: { activeDate?: string },
): AIAssistantTaskCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const title = normalizeOptionalString(value.title);
  if (!title) {
    return null;
  }

  const description = normalizeOptionalString(value.description);
  const planDate = normalizeOptionalDateString(value.planDate);
  const estimatedMinutes = normalizeDurationMinutes(value.estimatedMinutes);
  const startTime = normalizeOptionalTimeString(value.startTime);
  const endTime = normalizeOptionalTimeString(value.endTime);
  const color = normalizeOptionalString(value.color);
  const scene = normalizeTaskScene(value.scene);
  const quadrant = normalizeTaskQuadrant(value.quadrant);
  const status = normalizeTaskStatus(value.status);
  // 2026-11-10 G3 立项①：周期短语原样保留 + 本地词法换算（词表外保留短语、recurring 置空）。
  const recurringPhrase = normalizeOptionalString(value.recurringPhrase);
  const recurring = recurringPhrase ? parseRecurringPhrase(recurringPhrase) : undefined;
  // 2026-11-11 R2：有限区间短语原样保留 + 本地词法换算。
  // ① 草稿恢复 / 提案透传时对象已换算过，直接校验复用（不依赖锚点）；
  // ② 语义互斥时周期优先：「11月12到15日每天」按周期处理，避免与既有 recurring 冲突。
  const dateRangePhrase = normalizeOptionalString(value.dateRangePhrase);
  const parsedFromPhrase = !recurring && dateRangePhrase && options?.activeDate
    ? parseDateRangePhrase(dateRangePhrase, options.activeDate)
    : null;
  const dateRange = recurring
    ? undefined
    : normalizeDateRange(value.dateRange) ?? parsedFromPhrase ?? undefined;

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
    ...(recurringPhrase ? { recurringPhrase } : {}),
    ...(recurring ? { recurring } : {}),
    ...(dateRangePhrase ? { dateRangePhrase } : {}),
    ...(dateRange ? { dateRange } : {}),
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
  const planDate = normalizeOptionalDateString(value.planDate);
  const estimatedMinutes = normalizeDurationMinutes(value.estimatedMinutes);
  const startTime = normalizeOptionalTimeString(value.startTime);
  const endTime = normalizeOptionalTimeString(value.endTime);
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
  const rawValue = normalizeNumber(value.value);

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

  const weekTarget = value.weekTarget === 'previous' || value.weekTarget === 'current'
    ? value.weekTarget
    : undefined;

  return {
    ...(contentAppend ? { contentAppend } : {}),
    ...(nextWeekPlanAppend ? { nextWeekPlanAppend } : {}),
    ...(weekTarget ? { weekTarget } : {}),
  };
};

const resolveTimeRangeMinutes = (startTime: string, endTime: string): number => {
  const [startHour, startMinute] = startTime.split(':').map((item) => Number.parseInt(item, 10));
  const [endHour, endMinute] = endTime.split(':').map((item) => Number.parseInt(item, 10));
  const startTotalMinutes = startHour * 60 + startMinute;
  const endTotalMinutes = endHour * 60 + endMinute;
  const diff = endTotalMinutes - startTotalMinutes;
  return diff >= 0 ? diff : diff + 24 * 60;
};

const normalizeSleepNapCandidate = (value: unknown): AIAssistantSleepNapCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const startTime = normalizeOptionalTimeString(value.startTime);
  const endTime = normalizeOptionalTimeString(value.endTime);
  const duration = normalizeNonNegativeInteger(value.duration);
  const note = normalizeOptionalString(value.note);

  if (!startTime && !endTime && duration === undefined && !note) {
    return null;
  }

  if (!startTime || !endTime) {
    return null;
  }

  const resolvedDuration = duration ?? resolveTimeRangeMinutes(startTime, endTime);
  if (
    !Number.isFinite(resolvedDuration)
    || !Number.isInteger(resolvedDuration)
    || resolvedDuration <= 0
  ) {
    return null;
  }

  return {
    startTime,
    endTime,
    duration: resolvedDuration,
    ...(note ? { note } : {}),
  };
};

const normalizeSleepCandidate = (value: unknown): AIAssistantSleepCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const date = normalizeOptionalDateString(value.date);
  const bedtime = normalizeOptionalTimeString(value.bedtime);
  const wakeTime = normalizeOptionalTimeString(value.wakeTime);
  const note = normalizeOptionalString(value.note);
  const quality = normalizeSleepQuality(value.quality);
  const sleepLatencyMinutes = normalizeNonNegativeInteger(value.sleepLatencyMinutes);
  const nightAwakenings = normalizeNonNegativeInteger(value.nightAwakenings);
  const wakeEnergy = normalizeSleepQuality(value.wakeEnergy) as AIAssistantSleepCandidate['wakeEnergy'];
  const tags = normalizeStringArray(value.tags);
  const naps = Array.isArray(value.naps)
    ? value.naps
      .map((item) => normalizeSleepNapCandidate(item))
      .filter((item): item is AIAssistantSleepNapCandidate => Boolean(item))
    : [];
  if (
    !date
    && !bedtime
    && !wakeTime
    && !note
    && quality === undefined
    && sleepLatencyMinutes === undefined
    && nightAwakenings === undefined
    && wakeEnergy === undefined
    && tags.length === 0
    && naps.length === 0
  ) {
    return null;
  }

  return {
    ...(date ? { date } : {}),
    ...(bedtime ? { bedtime } : {}),
    ...(wakeTime ? { wakeTime } : {}),
    ...(note ? { note } : {}),
    ...(quality !== undefined ? { quality } : {}),
    ...(sleepLatencyMinutes !== undefined ? { sleepLatencyMinutes } : {}),
    ...(nightAwakenings !== undefined ? { nightAwakenings } : {}),
    ...(wakeEnergy !== undefined ? { wakeEnergy } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(naps.length > 0 ? { naps } : {}),
  };
};

const normalizeFocusCandidate = (value: unknown): AIAssistantFocusCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const date = normalizeOptionalDateString(value.date);
  const startTime = normalizeOptionalTimeString(value.startTime);
  const endTime = normalizeOptionalTimeString(value.endTime);
  // 模型偶发把时长写成 durationMinutes（如「图书馆专注2小时」），别名到 duration。
  const duration = normalizeDurationMinutes(value.duration)
    ?? normalizeDurationMinutes(value.durationMinutes);
  const tag = normalizeOptionalString(value.tag);
  const content = normalizeOptionalString(value.content);
  const taskTargetHint = normalizeOptionalString(value.taskTargetHint);
  const selectedTaskId = normalizeOptionalString(value.selectedTaskId);
  const habitTargetHint = normalizeOptionalString(value.habitTargetHint);
  const selectedHabitId = normalizeOptionalString(value.selectedHabitId);
  const isConcurrent = normalizeBoolean(value.isConcurrent) ? true : undefined;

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

  const name = normalizeOptionalString(value.name) ?? normalizeOptionalString(value.itemsText);
  if (!name) {
    return null;
  }

  const date = normalizeOptionalDateString(value.date);
  const time = normalizeOptionalTimeString(value.time);
  const mealType = normalizeMealType(value.mealType);
  const icons = normalizeDietIconArray(value.icons);
  const tags = normalizeFoodSourceArray(value.tags);
  const feeling = normalizeDietFeeling(value.feeling);
  const cost = normalizePositiveNumber(value.cost);

  const quantityText = normalizeOptionalString(value.quantityText);

  return {
    ...(date ? { date } : {}),
    ...(time ? { time } : {}),
    ...(mealType ? { mealType } : {}),
    name,
    ...(quantityText ? { quantityText } : {}),
    ...(icons ? { icons } : {}),
    ...(tags ? { tags } : {}),
    ...(feeling ? { feeling } : {}),
    ...(cost !== undefined ? { cost } : {}),
  };
};

const normalizeHabitRecordCandidate = (value: unknown, activeDate?: string): AIAssistantHabitRecordCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const habitTargetHint = normalizeOptionalString(value.habitTargetHint);
  const numericValue = normalizeNonNegativeNumber(value.value);
  if (!habitTargetHint) {
    return null;
  }
  const selectedHabitId = normalizeOptionalString(value.selectedHabitId);
  // 健康记录候选日期语义默认为 activeDate（prompts 健康记录日期规则）；
  // 模型按「留空默认今天」省略 date 时在此补齐，保证候选自包含。
  const date = normalizeOptionalDateString(value.date)
    ?? normalizeOptionalDateString(activeDate);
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

  const date = normalizeOptionalDateString(value.date);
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

  const time = normalizeOptionalTimeString(value.time);

  return {
    amount,
    ...(time ? { time } : {}),
  };
};

const normalizeWaterCandidate = (value: unknown): AIAssistantWaterCandidate | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const date = normalizeOptionalDateString(value.date);
  const goal = normalizePositiveNumber(value.goal);
  const intakes = Array.isArray(value.intakes)
    ? value.intakes
      .map((item) => normalizeWaterIntake(item))
      .filter((item): item is AIAssistantWaterIntakeCandidate => Boolean(item))
    : [];
  // 模型偶发把日期写进 intakes[0] 而不是候选顶层（如「水500」），提升到顶层。
  const firstIntakeDate = Array.isArray(value.intakes) && isPlainObject(value.intakes[0])
    ? normalizeOptionalDateString(value.intakes[0].date)
    : undefined;
  const resolvedDate = date ?? firstIntakeDate;

  if (!resolvedDate && goal === undefined && intakes.length === 0) {
    return null;
  }

  return {
    ...(resolvedDate ? { date: resolvedDate } : {}),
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
  const date = normalizeOptionalDateString(value.date);
  const excerpt = normalizeOptionalString(value.excerpt);

  if (!sourceType || !sourceId || !label) {
    return null;
  }

  return {
    sourceType,
    sourceId,
    label,
    ...(date ? { date } : {}),
    ...(excerpt ? { excerpt } : {}),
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
  options?: { activeDate?: string },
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
        .map((item) => normalizeTask(item, options))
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
        .map((item) => normalizeHabitRecordCandidate(item, options?.activeDate))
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

export const normalizeAIAssistantParsePayloadWithReport = (
  value: unknown,
  options?: { activeDate?: string },
): AIAssistantParseNormalizationReport => ({
  payload: normalizeAIAssistantParsePayload(value, options),
  issues: collectAIAssistantParseNormalizationIssues(value),
});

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

export const AI_REFLECTION_SCHEMA_NAME = 'life_manager_weekly_reflection_letter';

export const AI_REFLECTION_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: [
    'observations',
    'suggestedAction',
    'lastWeekReviewComment',
    'encouragement',
  ],
  properties: {
    observations: {
      type: 'array',
      minItems: 1,
      maxItems: 4,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['dimension', 'text', 'dataStatus', 'evidence'],
        properties: {
          dimension: {
            type: 'string',
            enum: ['task', 'focus', 'sleep', 'diet', 'water', 'habit', 'journal', 'overall'],
          },
          text: { type: 'string' },
          dataStatus: { type: 'string', enum: ['sufficient', 'limited'] },
          evidence: {
            type: 'array',
            items: { type: 'string' },
          },
        },
      },
    },
    suggestedAction: {
      type: 'object',
      additionalProperties: false,
      required: ['title'],
      properties: {
        title: { type: 'string' },
        note: { type: 'string' },
      },
    },
    lastWeekReviewComment: { type: 'string' },
    encouragement: { type: 'string' },
  },
} as const;

const REFLECTION_DIMENSION_WHITELIST = [
  'task',
  'focus',
  'sleep',
  'diet',
  'water',
  'habit',
  'journal',
  'overall',
] as const;

export const REFLECTION_DATA_SUFFICIENT_COVERAGE_THRESHOLD = 0.6;

export const createEmptyAIReflectionLetterResult = (): AIReflectionLetterResult => ({
  observations: [],
  suggestedAction: { title: '' },
  lastWeekReviewComment: '',
  encouragement: '',
});

const normalizeReflectionDimension = (value: unknown): ReflectionLetterDimension => {
  const normalized = normalizeEnumToken(value);
  return REFLECTION_DIMENSION_WHITELIST.includes(
    normalized as (typeof REFLECTION_DIMENSION_WHITELIST)[number],
  )
    ? (normalized as ReflectionLetterDimension)
    : 'overall';
};

const normalizeReflectionObservation = (
  value: unknown,
  coverage?: AIReflectionCoverage,
): AIReflectionObservationResult | null => {
  if (!isPlainObject(value)) {
    return null;
  }

  const text = normalizeString(value.text);
  if (!text) {
    return null;
  }

  const dimension = normalizeReflectionDimension(value.dimension);
  let dataStatus: ReflectionDataStatus = normalizeEnumToken(value.dataStatus) === 'sufficient'
    ? 'sufficient'
    : 'limited';

  // 本地数据覆盖不足的维度强制降级为线索级，不信任模型自报的充分度。
  if (dataStatus === 'sufficient' && coverage) {
    const dimensionCoverage = dimension === 'overall' ? 1 : coverage[dimension];
    if (
      typeof dimensionCoverage === 'number'
      && dimensionCoverage < REFLECTION_DATA_SUFFICIENT_COVERAGE_THRESHOLD
    ) {
      dataStatus = 'limited';
    }
  }

  const evidence = Array.isArray(value.evidence)
    ? value.evidence.map(normalizeString).filter(Boolean)
    : [];

  return {
    dimension,
    text,
    dataStatus,
    evidence,
  };
};

const REFLECTION_EVIDENCE_DIMENSION_LABELS: Record<string, string> = {
  task: '任务',
  focus: '专注',
  sleep: '睡眠',
  diet: '饮食',
  water: '饮水',
  habit: '习惯',
  journal: '日记',
  diary: '日记',
  overall: '整体',
};

/**
 * DeepSeek-V4-Flash 等模型在 chat-completions 面会把逐条观察折叠成整信字符串
 * （R2 实证形状：顶层 letter + 按维度 evidence/dataStatus 对象 + suggestedAction.detail）。
 * 这里把折叠形状忠实重排为标准形状；已有 observations 数组或无法识别折叠时原样返回。
 */
export const reshapeFoldedAIReflectionLetterResult = (
  value: Record<string, unknown>,
): Record<string, unknown> => {
  if (Array.isArray(value.observations) && value.observations.length > 0) {
    return value;
  }

  const letterText = typeof value.letter === 'string' ? value.letter.trim() : '';
  if (!letterText) {
    return value;
  }

  const evidenceRaw = isPlainObject(value.evidence) ? value.evidence : {};
  const evidence = Object.entries(evidenceRaw)
    .filter((entry): entry is [string, string] =>
      typeof entry[1] === 'string' && Boolean(entry[1].trim()))
    .map(([key, text]) => {
      const label = REFLECTION_EVIDENCE_DIMENSION_LABELS[key];
      return label ? `${label}：${text.trim()}` : text.trim();
    });

  const dataStatusRaw = isPlainObject(value.dataStatus) ? value.dataStatus : {};
  const statuses = Object.values(dataStatusRaw)
    .map((item) => normalizeEnumToken(item))
    .filter((item): item is string => Boolean(item));
  // 折叠形状没有 overall 键，保守合并：全部 sufficient 才视为充分，否则线索级。
  const dataStatus = statuses.length > 0 && statuses.every((item) => item === 'sufficient')
    ? 'sufficient'
    : 'limited';

  return {
    observations: [
      {
        dimension: 'overall',
        text: letterText,
        dataStatus,
        evidence,
      },
    ],
    suggestedAction: value.suggestedAction,
    lastWeekReviewComment: value.lastWeekReviewComment,
    encouragement: value.encouragement,
  };
};

export const normalizeAIReflectionLetterResult = (
  value: unknown,
  coverage?: AIReflectionCoverage,
): AIReflectionLetterResult => {
  if (!isPlainObject(value)) {
    return createEmptyAIReflectionLetterResult();
  }

  const normalized = reshapeFoldedAIReflectionLetterResult(value);
  const observations = Array.isArray(normalized.observations)
    ? normalized.observations
      .map((item) => normalizeReflectionObservation(item, coverage))
      .filter((item): item is AIReflectionObservationResult => Boolean(item))
      .slice(0, 4)
    : [];

  const suggestedActionRaw = isPlainObject(normalized.suggestedAction)
    ? normalized.suggestedAction
    : {};
  const suggestedActionTitle = normalizeString(suggestedActionRaw.title);
  const suggestedActionNote = normalizeOptionalString(suggestedActionRaw.note)
    ?? normalizeOptionalString(suggestedActionRaw.detail);

  return {
    observations,
    suggestedAction: {
      title: suggestedActionTitle,
      ...(suggestedActionNote ? { note: suggestedActionNote } : {}),
    },
    lastWeekReviewComment: normalizeString(normalized.lastWeekReviewComment),
    encouragement: normalizeString(normalized.encouragement),
  };
};

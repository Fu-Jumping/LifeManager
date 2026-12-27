import dayjs from 'dayjs';

import type { DBData } from '../types';
import { safeLocalStorageSetItem } from '../utils/storage';
import { buildHomeSummaryModel } from '../pages/home/homeModel';

export const LEGACY_JOURNAL_TEMPLATE_KEY = 'dailyJournalTemplate';
export const JOURNAL_TEMPLATE_STORE_KEY = 'dailyJournalTemplatesV1';

export type JournalTemplateVarKey =
  | 'date'
  | 'doneTasks'
  | 'focusDuration'
  | 'sleepSummary'
  | 'waterSummary';

export interface JournalTemplateVarSpec {
  key: JournalTemplateVarKey;
  token: string;
  label: string;
  sample: string;
}

export const JOURNAL_TEMPLATE_VARS: readonly JournalTemplateVarSpec[] = [
  { key: 'date', token: '{{date}}', label: '日期', sample: '2026-12-27 星期日' },
  { key: 'doneTasks', token: '{{doneTasks}}', label: '已完成计划', sample: '3/5 项（整理读书笔记、完成周报…）' },
  { key: 'focusDuration', token: '{{focusDuration}}', label: '今日专注', sample: '2 小时 15 分' },
  { key: 'sleepSummary', token: '{{sleepSummary}}', label: '昨夜睡眠', sample: '7 小时 30 分（23:15 - 06:45）' },
  { key: 'waterSummary', token: '{{waterSummary}}', label: '今日饮水', sample: '1400 / 2000 mL（70%）' },
];

export interface JournalTemplateItem {
  id: string;
  name: string;
  content: string;
  isPreset: boolean;
  updatedAt: string;
}

export interface JournalTemplateStore {
  version: 1;
  customTemplates: JournalTemplateItem[];
  defaultTemplateId: string | null;
  autoApplyOnNewDay: boolean;
}

export interface JournalTemplateContext {
  date: string;
  doneTasks: string;
  focusDuration: string;
  sleepSummary: string;
  waterSummary: string;
}

export const PRESET_JOURNAL_TEMPLATES: readonly JournalTemplateItem[] = [
  {
    id: 'preset-morning-three',
    name: '晨间三件事',
    isPreset: true,
    updatedAt: '2026-12-01T00:00:00.000Z',
    content: [
      '## {{date}} 晨间启动',
      '',
      '### 今天最重要的三件事',
      '- [ ] ',
      '- [ ] ',
      '- [ ] ',
      '',
      '### 昨夜状态与今日能量',
      '- 睡眠：{{sleepSummary}}',
      '- 饮水目标：{{waterSummary}}',
      '- 今天想保持的一件事：',
    ].join('\n'),
  },
  {
    id: 'preset-evening-review',
    name: '晚间复盘',
    isPreset: true,
    updatedAt: '2026-12-01T00:00:00.000Z',
    content: [
      '## {{date}} 晚间复盘',
      '',
      '- 完成计划：{{doneTasks}}',
      '- 今日专注：{{focusDuration}}',
      '- 昨夜睡眠：{{sleepSummary}}',
      '- 今日饮水：{{waterSummary}}',
      '',
      '### 今天做得好的地方',
      '- ',
      '',
      '### 明天可以更顺手的一点',
      '- ',
    ].join('\n'),
  },
  {
    id: 'preset-reading-notes',
    name: '读书笔记',
    isPreset: true,
    updatedAt: '2026-12-01T00:00:00.000Z',
    content: [
      '## {{date}} 读书摘记',
      '',
      '- 书名 / 章节：',
      '- 今日专注：{{focusDuration}}',
      '',
      '### 印象最深的一句话',
      '> ',
      '',
      '### 我的思考与行动',
      '- ',
    ].join('\n'),
  },
  {
    id: 'preset-brief-daily',
    name: '简洁日报',
    isPreset: true,
    updatedAt: '2026-12-01T00:00:00.000Z',
    content: [
      '## {{date}}',
      '',
      '- 进度：{{doneTasks}}｜专注：{{focusDuration}}',
      '- 饮水：{{waterSummary}}',
      '',
      '### 今日随记',
      '- ',
    ].join('\n'),
  },
];

const createEmptyStore = (): JournalTemplateStore => ({
  version: 1,
  customTemplates: [],
  defaultTemplateId: null,
  autoApplyOnNewDay: true,
});

const safeReadStorage = (key: string): string | null => {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
  } catch {
    return null;
  }
};

const isValidCustomTemplate = (value: unknown): value is JournalTemplateItem => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const item = value as Partial<JournalTemplateItem>;
  return (
    typeof item.id === 'string'
    && item.id.trim().length > 0
    && typeof item.name === 'string'
    && typeof item.content === 'string'
  );
};

export const generateCustomTemplateId = (): string => (
  `custom-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
);

export const getAllJournalTemplates = (store: JournalTemplateStore): JournalTemplateItem[] => [
  ...store.customTemplates,
  ...PRESET_JOURNAL_TEMPLATES,
];

export const findJournalTemplateById = (
  store: JournalTemplateStore,
  templateId: string | null | undefined,
): JournalTemplateItem | null => {
  if (!templateId) return null;
  return getAllJournalTemplates(store).find((item) => item.id === templateId) ?? null;
};

export const loadJournalTemplateStore = (): JournalTemplateStore => {
  const rawStore = safeReadStorage(JOURNAL_TEMPLATE_STORE_KEY);
  if (rawStore) {
    try {
      const parsed = JSON.parse(rawStore) as Partial<JournalTemplateStore>;
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.customTemplates)) {
        const customTemplates = parsed.customTemplates
          .filter(isValidCustomTemplate)
          .map((item) => ({
            id: item.id,
            name: item.name.trim() || '未命名模板',
            content: item.content,
            isPreset: false,
            updatedAt: typeof item.updatedAt === 'string' ? item.updatedAt : new Date().toISOString(),
          }));
        const rawDefaultId = typeof parsed.defaultTemplateId === 'string' ? parsed.defaultTemplateId : null;
        const allIds = new Set([
          ...customTemplates.map((item) => item.id),
          ...PRESET_JOURNAL_TEMPLATES.map((item) => item.id),
        ]);
        const defaultTemplateId = rawDefaultId && allIds.has(rawDefaultId) ? rawDefaultId : null;
        return {
          version: 1,
          customTemplates,
          defaultTemplateId,
          autoApplyOnNewDay: parsed.autoApplyOnNewDay !== false,
        };
      }
    } catch {
      // 损坏的模板库数据不阻塞页面，回退到兼容旧键迁移。
    }
  }

  const legacy = safeReadStorage(LEGACY_JOURNAL_TEMPLATE_KEY) ?? '';
  if (legacy.trim().length > 0) {
    const migrated: JournalTemplateItem = {
      id: 'custom-legacy-default',
      name: '我的默认模板',
      content: legacy,
      isPreset: false,
      updatedAt: new Date().toISOString(),
    };
    return {
      version: 1,
      customTemplates: [migrated],
      defaultTemplateId: migrated.id,
      autoApplyOnNewDay: true,
    };
  }

  return createEmptyStore();
};

export const saveJournalTemplateStore = (store: JournalTemplateStore): boolean => {
  const payload: JournalTemplateStore = {
    version: 1,
    customTemplates: store.customTemplates.map((item) => ({
      ...item,
      isPreset: false,
    })),
    defaultTemplateId: store.defaultTemplateId,
    autoApplyOnNewDay: store.autoApplyOnNewDay,
  };
  const saved = safeLocalStorageSetItem(JOURNAL_TEMPLATE_STORE_KEY, JSON.stringify(payload));
  if (!saved) {
    return false;
  }
  const defaultTemplate = findJournalTemplateById(payload, payload.defaultTemplateId);
  safeLocalStorageSetItem(LEGACY_JOURNAL_TEMPLATE_KEY, defaultTemplate?.content ?? '');
  return true;
};

export const createCustomTemplate = (
  store: JournalTemplateStore,
  input: { name?: string; content?: string } = {},
): { store: JournalTemplateStore; created: JournalTemplateItem } => {
  const existingNames = new Set(store.customTemplates.map((item) => item.name));
  let baseName = input.name?.trim() || '新建模板';
  if (!input.name?.trim() && existingNames.has(baseName)) {
    let idx = 2;
    while (existingNames.has(`新建模板 ${idx}`)) idx += 1;
    baseName = `新建模板 ${idx}`;
  }
  const created: JournalTemplateItem = {
    id: generateCustomTemplateId(),
    name: baseName,
    content: input.content ?? '## {{date}}\n\n### 今日重点\n- \n',
    isPreset: false,
    updatedAt: new Date().toISOString(),
  };
  return {
    created,
    store: {
      ...store,
      customTemplates: [created, ...store.customTemplates],
    },
  };
};

export const upsertCustomTemplate = (
  store: JournalTemplateStore,
  input: { id: string; name: string; content: string },
): JournalTemplateStore => {
  const nextName = input.name.trim() || '未命名模板';
  const nowIso = new Date().toISOString();
  const exists = store.customTemplates.some((item) => item.id === input.id);
  const customTemplates = exists
    ? store.customTemplates.map((item) => (
        item.id === input.id
          ? { ...item, name: nextName, content: input.content, updatedAt: nowIso, isPreset: false }
          : item
      ))
    : [{ id: input.id, name: nextName, content: input.content, isPreset: false, updatedAt: nowIso }, ...store.customTemplates];
  return {
    ...store,
    customTemplates,
  };
};

export const duplicateJournalTemplate = (
  store: JournalTemplateStore,
  sourceId: string,
): { store: JournalTemplateStore; created: JournalTemplateItem } | null => {
  const source = findJournalTemplateById(store, sourceId);
  if (!source) return null;
  const suffix = source.isPreset ? '（我的副本）' : '（副本）';
  return createCustomTemplate(store, {
    name: `${source.name}${suffix}`,
    content: source.content,
  });
};

export const deleteCustomTemplate = (
  store: JournalTemplateStore,
  templateId: string,
): JournalTemplateStore => {
  const customTemplates = store.customTemplates.filter((item) => item.id !== templateId);
  return {
    ...store,
    customTemplates,
    defaultTemplateId: store.defaultTemplateId === templateId ? null : store.defaultTemplateId,
  };
};

export const buildJournalTemplateContextFromData = (
  data: DBData | null | undefined,
  currentDate: string,
  nowMs?: number,
): JournalTemplateContext => {
  const fallbackWeekday = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
  const parsed = dayjs(currentDate);
  const dateText = parsed.isValid()
    ? `${currentDate} ${fallbackWeekday[parsed.day()] ?? ''}`.trim()
    : currentDate;

  if (!data) {
    return {
      date: dateText,
      doneTasks: '0/0 项',
      focusDuration: '0 分钟',
      sleepSummary: '暂无记录',
      waterSummary: '0 mL',
    };
  }

  const model = buildHomeSummaryModel(data, currentDate, nowMs);
  const doneTitles = model.tasks
    .filter((item) => item.completed)
    .slice(0, 3)
    .map((item) => item.title.trim())
    .filter(Boolean);
  const doneSuffix = doneTitles.length > 0 ? `（${doneTitles.join('、')}${model.metrics.completedTasks > 3 ? '…' : ''}）` : '';
  const doneTasks = `${model.metrics.completedTasks}/${model.metrics.totalTasks} 项${doneSuffix}`;
  const focusDuration = model.focus.totalMinutes > 0 ? model.focus.totalDuration.text : '0 分钟';
  const sleepSummary = model.sleep.record
    ? `${model.sleep.duration.text}${model.sleep.bedTime && model.sleep.wakeTime ? `（${model.sleep.bedTime} - ${model.sleep.wakeTime}）` : ''}`
    : '暂无记录';
  const waterSummary = `${model.diet.waterAmount} / ${model.diet.waterGoal} mL（${model.diet.waterPercent}%）`;

  return {
    date: `${currentDate} ${model.weekdayLabel}`.trim(),
    doneTasks,
    focusDuration,
    sleepSummary,
    waterSummary,
  };
};

export const SAMPLE_TEMPLATE_CONTEXT: JournalTemplateContext = {
  date: '2026-12-27 星期日',
  doneTasks: '3/5 项（整理读书笔记、完成周报…）',
  focusDuration: '2 小时 15 分',
  sleepSummary: '7 小时 30 分（23:15 - 06:45）',
  waterSummary: '1400 / 2000 mL（70%）',
};

export const resolveJournalTemplateVariables = (
  content: string,
  context: JournalTemplateContext,
): string => (
  content
    .replaceAll('{{date}}', context.date)
    .replaceAll('{{doneTasks}}', context.doneTasks)
    .replaceAll('{{focusDuration}}', context.focusDuration)
    .replaceAll('{{sleepSummary}}', context.sleepSummary)
    .replaceAll('{{waterSummary}}', context.waterSummary)
);

export const resolveAutoApplyJournalContent = (
  data: DBData | null | undefined,
  currentDate: string,
  nowMs?: number,
): string => {
  const store = loadJournalTemplateStore();
  if (!store.autoApplyOnNewDay) {
    return '';
  }
  const defaultTemplate = findJournalTemplateById(store, store.defaultTemplateId);
  if (!defaultTemplate) {
    const legacy = safeReadStorage(LEGACY_JOURNAL_TEMPLATE_KEY) ?? '';
    return legacy;
  }
  return resolveJournalTemplateVariables(
    defaultTemplate.content,
    buildJournalTemplateContextFromData(data, currentDate, nowMs),
  );
};

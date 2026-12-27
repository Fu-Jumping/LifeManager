import dayjs from 'dayjs';

import type {
  DBData,
  PersistedJournalTemplateItem,
  PersistedJournalTemplateStore,
} from '../types';
import { safeLocalStorageGetItem, safeLocalStorageSetItem } from '../utils/storage';
import { buildHomeSummaryModel } from '../pages/home/homeModel';

export const LEGACY_JOURNAL_TEMPLATE_KEY = 'dailyJournalTemplate';
export const JOURNAL_TEMPLATE_STORE_KEY = 'dailyJournalTemplatesV1';
export const JOURNAL_TEMPLATE_CORRUPT_BACKUP_KEY = 'dailyJournalTemplatesV1:corrupt-backup';
export const SKIP_AUTO_TEMPLATE_ONCE_KEY = 'lifemanager:skip-auto-template-once';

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
  { key: 'focusDuration', token: '{{focusDuration}}', label: '今日专注', sample: '2 小时 15 分钟' },
  { key: 'sleepSummary', token: '{{sleepSummary}}', label: '昨夜睡眠', sample: '7 小时 30 分钟（23:15 - 06:45）' },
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
  version: 1 | 2;
  customTemplates: JournalTemplateItem[];
  defaultTemplateId: string | null;
  autoApplyOnNewDay: boolean;
  migratedFromLegacy?: boolean;
  updatedAt?: string;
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
      '- 睡眠记录：{{sleepSummary}}',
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

export const DEFAULT_PRESET_TEMPLATE_ID = 'preset-evening-review';

const PRESET_ID_SET = new Set(PRESET_JOURNAL_TEMPLATES.map((item) => item.id));

const createDefaultStore = (): JournalTemplateStore => ({
  version: 2,
  customTemplates: [],
  defaultTemplateId: DEFAULT_PRESET_TEMPLATE_ID,
  autoApplyOnNewDay: true,
  updatedAt: new Date().toISOString(),
});

const safeReadStorage = (key: string): string | null => safeLocalStorageGetItem(key);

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

export const normalizeTemplateStore = (
  raw: {
    version?: number;
    customTemplates?: unknown;
    defaultTemplateId?: unknown;
    autoApplyOnNewDay?: unknown;
    migratedFromLegacy?: unknown;
    updatedAt?: unknown;
  },
): JournalTemplateStore => {
  const rawList = Array.isArray(raw.customTemplates) ? raw.customTemplates : [];
  const seenIds = new Set<string>();
  const customTemplates: JournalTemplateItem[] = [];
  for (const entry of rawList) {
    if (!isValidCustomTemplate(entry)) continue;
    const id = entry.id.trim();
    if (!id || seenIds.has(id) || PRESET_ID_SET.has(id)) continue;
    seenIds.add(id);
    customTemplates.push({
      id,
      name: entry.name.trim() || '未命名模板',
      content: entry.content,
      isPreset: false,
      updatedAt: typeof entry.updatedAt === 'string' && entry.updatedAt.trim().length > 0
        ? entry.updatedAt
        : new Date().toISOString(),
    });
  }
  const allIds = new Set<string>([
    ...customTemplates.map((item) => item.id),
    ...PRESET_JOURNAL_TEMPLATES.map((item) => item.id),
  ]);
  const rawDefaultId = typeof raw.defaultTemplateId === 'string' ? raw.defaultTemplateId.trim() : '';
  const defaultTemplateId = rawDefaultId && allIds.has(rawDefaultId) ? rawDefaultId : null;
  return {
    version: 2,
    customTemplates,
    defaultTemplateId,
    autoApplyOnNewDay: raw.autoApplyOnNewDay !== false,
    ...(typeof raw.migratedFromLegacy === 'boolean' ? { migratedFromLegacy: raw.migratedFromLegacy } : {}),
    ...(typeof raw.updatedAt === 'string' && raw.updatedAt.trim().length > 0
      ? { updatedAt: raw.updatedAt }
      : {}),
  };
};

export const toPersistedJournalTemplateStore = (
  store: JournalTemplateStore,
): PersistedJournalTemplateStore => {
  const normalized = normalizeTemplateStore(store);
  return {
    version: 2,
    customTemplates: normalized.customTemplates.map((item): PersistedJournalTemplateItem => ({
      id: item.id,
      name: item.name,
      content: item.content,
      isPreset: false,
      updatedAt: item.updatedAt,
    })),
    defaultTemplateId: normalized.defaultTemplateId,
    autoApplyOnNewDay: normalized.autoApplyOnNewDay,
    ...(normalized.migratedFromLegacy !== undefined ? { migratedFromLegacy: normalized.migratedFromLegacy } : {}),
    updatedAt: new Date().toISOString(),
  };
};

export const getAllJournalTemplates = (store: JournalTemplateStore): JournalTemplateItem[] => [
  ...store.customTemplates,
  ...PRESET_JOURNAL_TEMPLATES,
];

export const getOrderedQuickTemplates = (
  store: JournalTemplateStore,
  limit = 6,
): JournalTemplateItem[] => {
  const all = getAllJournalTemplates(store);
  const defaultTpl = findJournalTemplateById(store, store.defaultTemplateId);
  const ordered: JournalTemplateItem[] = [];
  if (defaultTpl) {
    ordered.push(defaultTpl);
  }
  for (const item of all) {
    if (defaultTpl && item.id === defaultTpl.id) continue;
    ordered.push(item);
  }
  return limit > 0 ? ordered.slice(0, limit) : ordered;
};

export const findJournalTemplateById = (
  store: JournalTemplateStore,
  templateId: string | null | undefined,
): JournalTemplateItem | null => {
  if (!templateId) return null;
  return getAllJournalTemplates(store).find((item) => item.id === templateId) ?? null;
};

const readLegacyLocalStorageStore = (): { store: JournalTemplateStore; hadLegacyData: boolean; hadCorruptV1: boolean } => {
  let hadCorruptV1 = false;
  const rawStore = safeReadStorage(JOURNAL_TEMPLATE_STORE_KEY);
  if (rawStore) {
    try {
      const parsed = JSON.parse(rawStore) as Partial<JournalTemplateStore>;
      if (parsed && typeof parsed === 'object' && Array.isArray(parsed.customTemplates)) {
        return {
          store: {
            ...normalizeTemplateStore(parsed),
            migratedFromLegacy: true,
          },
          hadLegacyData: true,
          hadCorruptV1: false,
        };
      }
      hadCorruptV1 = true;
    } catch {
      hadCorruptV1 = true;
    }
    if (hadCorruptV1) {
      // 保留损坏原串副本，避免下次保存静默覆盖无法追溯
      safeLocalStorageSetItem(JOURNAL_TEMPLATE_CORRUPT_BACKUP_KEY, rawStore);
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
      store: {
        version: 2,
        customTemplates: [migrated],
        defaultTemplateId: migrated.id,
        autoApplyOnNewDay: true,
        migratedFromLegacy: true,
        updatedAt: new Date().toISOString(),
      },
      hadLegacyData: true,
      hadCorruptV1,
    };
  }

  return {
    store: createDefaultStore(),
    hadLegacyData: false,
    hadCorruptV1,
  };
};

/**
 * 统一解析当前有效模板库：优先 SQLite `settings.dailySummary.journalTemplates`，
 * 若尚未迁入则自动尝试从旧版 localStorage（V1 / 旧单模板键）读取迁移。
 */
export const resolveJournalTemplateStore = (
  persistedFromDb?: PersistedJournalTemplateStore | null,
): { store: JournalTemplateStore; needsDbMigration: boolean } => {
  if (persistedFromDb && typeof persistedFromDb === 'object') {
    const dbStore = normalizeTemplateStore(persistedFromDb);
    // 兼容场景：用户刚刚从旧版 .zip 备份恢复了 localStorage 中的旧模板，但当前 SQLite 中尚无任何自定义模板
    if (dbStore.customTemplates.length === 0 && !dbStore.migratedFromLegacy) {
      const legacy = readLegacyLocalStorageStore();
      if (legacy.hadLegacyData) {
        return { store: legacy.store, needsDbMigration: true };
      }
    }
    return { store: dbStore, needsDbMigration: false };
  }

  const legacy = readLegacyLocalStorageStore();
  return {
    store: legacy.store,
    needsDbMigration: legacy.hadLegacyData,
  };
};

export const loadJournalTemplateStore = (
  persistedFromDb?: PersistedJournalTemplateStore | null,
): JournalTemplateStore => resolveJournalTemplateStore(persistedFromDb).store;

const mirrorLegacyTemplateKeys = (store: JournalTemplateStore): boolean => {
  const payload = toPersistedJournalTemplateStore(store);
  const v1Saved = safeLocalStorageSetItem(JOURNAL_TEMPLATE_STORE_KEY, JSON.stringify(payload));
  const defaultTemplate = findJournalTemplateById(store, store.defaultTemplateId);
  const legacySaved = safeLocalStorageSetItem(LEGACY_JOURNAL_TEMPLATE_KEY, defaultTemplate?.content ?? '');
  return v1Saved && legacySaved;
};

/**
 * 兼容旧同步写入入口：写 localStorage 双键并校验两者均成功（主链路请优先走 `persistJournalTemplateStore` 写 SQLite）。
 */
export const saveJournalTemplateStore = (store: JournalTemplateStore): boolean => {
  const normalized = normalizeTemplateStore(store);
  return mirrorLegacyTemplateKeys(normalized);
};

export const JOURNAL_TEMPLATES_CHANGED_EVENT = 'lifemanager:journal-templates-changed';

export const dispatchJournalTemplatesChanged = (store: JournalTemplateStore): void => {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(JOURNAL_TEMPLATES_CHANGED_EVENT, { detail: store }));
  } catch {
    // 忽略事件派发异常
  }
};

/**
 * 将模板库持久化至 SQLite `settings.dailySummary.journalTemplates`（受主进程写租约与备份锁保护），
 * 并同步镜像至 localStorage 以兼容旧版读取/回滚快照。
 */
export const persistJournalTemplateStore = async (
  store: JournalTemplateStore,
): Promise<{ ok: boolean; store: JournalTemplateStore; error?: unknown }> => {
  const normalized = toPersistedJournalTemplateStore(store);
  try {
    const { saveSettings } = await import('../commands/settings');
    await saveSettings({
      dailySummary: {
        journalTemplates: {
          ...normalized,
          migratedFromLegacy: true,
        },
      },
    });
    // 镜像写入仅作为旧版兼容副本，不因 localStorage 满而否定已成功的 SQLite 主库写入
    const resolvedStore = normalizeTemplateStore({ ...normalized, migratedFromLegacy: true });
    mirrorLegacyTemplateKeys(resolvedStore);
    dispatchJournalTemplatesChanged(resolvedStore);
    return { ok: true, store: resolvedStore };
  } catch (error) {
    return { ok: false, store: normalizeTemplateStore(normalized), error };
  }
};

const deduplicateTemplateName = (
  existingNames: Set<string>,
  desiredName: string,
  fallbackBase = '新建模板',
): string => {
  const clean = desiredName.trim() || fallbackBase;
  if (!existingNames.has(clean)) {
    return clean;
  }
  const stripped = clean.replace(/（(?:我的)?副本(?:\s*\d+)?）$/, '').trim() || clean;
  const isCopyRequest = stripped !== clean;
  if (isCopyRequest) {
    const firstCopy = clean.includes('我的副本') ? `${stripped}（我的副本）` : `${stripped}（副本）`;
    if (!existingNames.has(firstCopy)) return firstCopy;
    let idx = 2;
    while (
      existingNames.has(
        clean.includes('我的副本') ? `${stripped}（我的副本 ${idx}）` : `${stripped}（副本 ${idx}）`,
      )
    ) {
      idx += 1;
    }
    return clean.includes('我的副本')
      ? `${stripped}（我的副本 ${idx}）`
      : `${stripped}（副本 ${idx}）`;
  }
  let idx = 2;
  while (existingNames.has(`${clean} ${idx}`)) {
    idx += 1;
  }
  return `${clean} ${idx}`;
};

export const createCustomTemplate = (
  store: JournalTemplateStore,
  input: { name?: string; content?: string } = {},
): { store: JournalTemplateStore; created: JournalTemplateItem } => {
  const existingNames = new Set(store.customTemplates.map((item) => item.name.trim()));
  const finalName = deduplicateTemplateName(existingNames, input.name ?? '', '新建模板');
  const created: JournalTemplateItem = {
    id: generateCustomTemplateId(),
    name: finalName,
    content: input.content ?? '## {{date}}\n\n### 今日重点\n- \n',
    isPreset: false,
    updatedAt: new Date().toISOString(),
  };
  return {
    created,
    store: {
      ...store,
      version: 2,
      customTemplates: [created, ...store.customTemplates],
      updatedAt: new Date().toISOString(),
    },
  };
};

export const upsertCustomTemplate = (
  store: JournalTemplateStore,
  input: { id: string; name: string; content: string },
): JournalTemplateStore => {
  const safeId = input.id.trim();
  if (!safeId || PRESET_ID_SET.has(safeId)) {
    return store;
  }
  const nextName = input.name.trim() || '未命名模板';
  const nowIso = new Date().toISOString();
  const exists = store.customTemplates.some((item) => item.id === safeId);
  const customTemplates = exists
    ? store.customTemplates.map((item) => (
        item.id === safeId
          ? { ...item, name: nextName, content: input.content, updatedAt: nowIso, isPreset: false }
          : item
      ))
    : [{ id: safeId, name: nextName, content: input.content, isPreset: false, updatedAt: nowIso }, ...store.customTemplates];
  return {
    ...store,
    version: 2,
    customTemplates,
    updatedAt: nowIso,
  };
};

export const duplicateJournalTemplate = (
  store: JournalTemplateStore,
  sourceId: string,
): { store: JournalTemplateStore; created: JournalTemplateItem } | null => {
  const source = findJournalTemplateById(store, sourceId);
  if (!source) return null;
  const suffix = source.isPreset ? '（我的副本）' : '（副本）';
  const cleanSourceName = source.name.replace(/（(?:我的)?副本(?:\s*\d+)?）$/, '').trim() || source.name;
  return createCustomTemplate(store, {
    name: `${cleanSourceName}${suffix}`,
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
    version: 2,
    customTemplates,
    defaultTemplateId: store.defaultTemplateId === templateId ? null : store.defaultTemplateId,
    updatedAt: new Date().toISOString(),
  };
};

export const formatJournalDurationCN = (totalMinutes: number): string => {
  const safe = Math.max(0, Math.round(Number.isFinite(totalMinutes) ? totalMinutes : 0));
  const hours = Math.floor(safe / 60);
  const mins = safe % 60;
  if (hours <= 0) return `${mins} 分钟`;
  if (mins <= 0) return `${hours} 小时`;
  return `${hours} 小时 ${mins} 分钟`;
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
  const completedValidTitles = model.tasks
    .filter((item) => item.completed)
    .map((item) => item.title.trim())
    .filter(Boolean);
  const shownTitles = completedValidTitles.slice(0, 3);
  const doneSuffix = shownTitles.length > 0
    ? `（${shownTitles.join('、')}${completedValidTitles.length > 3 ? '…' : ''}）`
    : '';
  const doneTasks = `${model.metrics.completedTasks}/${model.metrics.totalTasks} 项${doneSuffix}`;
  const focusDuration = model.focus.totalMinutes > 0
    ? formatJournalDurationCN(model.focus.totalMinutes)
    : '0 分钟';

  let sleepSummary = '暂无记录';
  if (model.sleep.record) {
    const durationText = formatJournalDurationCN(model.sleep.duration.minutes);
    if (model.sleep.isNapOnly) {
      const napLabel = model.sleep.qualityLabel ? `${model.sleep.qualityLabel} · ` : '午睡 ';
      sleepSummary = `${napLabel}${durationText}${model.sleep.rangeLabel && model.sleep.rangeLabel !== model.sleep.qualityLabel ? `（${model.sleep.rangeLabel}）` : ''}`;
    } else if (model.sleep.bedTime && model.sleep.wakeTime) {
      sleepSummary = `${durationText}（${model.sleep.bedTime} - ${model.sleep.wakeTime}）`;
    } else {
      sleepSummary = durationText;
    }
  }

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
  focusDuration: '2 小时 15 分钟',
  sleepSummary: '7 小时 30 分钟（23:15 - 06:45）',
  waterSummary: '1400 / 2000 mL（70%）',
};

const TEMPLATE_VAR_RE = /\{\{(date|doneTasks|focusDuration|sleepSummary|waterSummary)\}\}/g;

/**
 * 单遍正则回调替换变量，彻底避免：
 * 1. 任务标题含 `$&`/`$$`/`$'` 时触发 String.replace 特殊替换语义；
 * 2. 任务标题含 `{{focusDuration}}` 时被后续替换步骤二次注入篡改。
 */
export const resolveJournalTemplateVariables = (
  content: string,
  context: JournalTemplateContext,
): string => (
  String(content ?? '').replace(
    TEMPLATE_VAR_RE,
    (_match, key: JournalTemplateVarKey) => context[key] ?? '',
  )
);

export const resolveAutoApplyJournalContent = (
  data: DBData | null | undefined,
  currentDate: string,
  nowMs?: number,
): string => {
  const store = loadJournalTemplateStore(data?.settings?.dailySummary?.journalTemplates);
  if (!store.autoApplyOnNewDay || !store.defaultTemplateId) {
    return '';
  }
  const defaultTemplate = findJournalTemplateById(store, store.defaultTemplateId);
  if (!defaultTemplate) {
    return '';
  }
  return resolveJournalTemplateVariables(
    defaultTemplate.content,
    buildJournalTemplateContextFromData(data, currentDate, nowMs),
  );
};

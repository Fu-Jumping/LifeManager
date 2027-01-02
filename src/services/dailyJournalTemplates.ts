import dayjs from 'dayjs';

import type {
  DBData,
  PersistedJournalTemplateItem,
  PersistedJournalTemplatePresetOverride,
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
  | 'pendingTasks'
  | 'focusDuration'
  | 'sleepSummary'
  | 'waterSummary'
  | 'habitsSummary'
  | 'dietSummary';

export interface JournalTemplateVarSpec {
  key: JournalTemplateVarKey;
  token: string;
  label: string;
  sample: string;
}

export const JOURNAL_TEMPLATE_VARS: readonly JournalTemplateVarSpec[] = [
  { key: 'date', token: '{{date}}', label: '日期', sample: '2026-12-27 星期日' },
  { key: 'doneTasks', token: '{{doneTasks}}', label: '已完成计划', sample: '3/5 项（整理读书笔记、完成周报…）' },
  { key: 'pendingTasks', token: '{{pendingTasks}}', label: '待办计划', sample: '2 项（准备明早汇报、整理书桌）' },
  { key: 'focusDuration', token: '{{focusDuration}}', label: '今日专注', sample: '2 小时 15 分钟' },
  { key: 'sleepSummary', token: '{{sleepSummary}}', label: '昨夜睡眠', sample: '7 小时 30 分钟（23:15 - 06:45）' },
  { key: 'waterSummary', token: '{{waterSummary}}', label: '今日饮水', sample: '1400 / 2000 mL（70%）' },
  { key: 'habitsSummary', token: '{{habitsSummary}}', label: '习惯打卡', sample: '3/4 项（早睡、阅读、拉伸）' },
  { key: 'dietSummary', token: '{{dietSummary}}', label: '今日饮食', sample: '3 餐（早餐 燕麦拿铁、午餐 鸡胸沙拉…）' },
];

export interface JournalTemplateItem {
  id: string;
  name: string;
  content: string;
  isPreset: boolean;
  isModifiedPreset?: boolean;
  isHidden?: boolean;
  updatedAt: string;
}

export interface JournalTemplateStore {
  version: 1 | 2 | 3;
  customTemplates: JournalTemplateItem[];
  presetOverrides?: Record<string, PersistedJournalTemplatePresetOverride>;
  hiddenPresetIds?: string[];
  templateOrder?: string[];
  defaultTemplateId: string | null;
  autoApplyOnNewDay: boolean;
  migratedFromLegacy?: boolean;
  updatedAt?: string;
}

export interface JournalTemplateContext {
  date: string;
  doneTasks: string;
  pendingTasks?: string;
  focusDuration: string;
  sleepSummary: string;
  waterSummary: string;
  habitsSummary?: string;
  dietSummary?: string;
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

const PRESET_MAP = new Map<string, JournalTemplateItem>(
  PRESET_JOURNAL_TEMPLATES.map((item) => [item.id, item]),
);
const PRESET_ID_SET = new Set(PRESET_JOURNAL_TEMPLATES.map((item) => item.id));

export const isPresetTemplateId = (id: string | null | undefined): boolean => (
  Boolean(id && PRESET_ID_SET.has(id))
);

export const getFactoryPresetById = (id: string): JournalTemplateItem | null => (
  PRESET_MAP.get(id) ?? null
);

/**
 * 干净/初始模板库：默认空白开始（不自动套用模板、不强制指定默认模板）。
 */
export const createDefaultStore = (): JournalTemplateStore => ({
  version: 3,
  customTemplates: [],
  presetOverrides: {},
  hiddenPresetIds: [],
  templateOrder: [],
  defaultTemplateId: null,
  autoApplyOnNewDay: false,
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
    presetOverrides?: unknown;
    hiddenPresetIds?: unknown;
    templateOrder?: unknown;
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

  const presetOverrides: Record<string, PersistedJournalTemplatePresetOverride> = {};
  if (raw.presetOverrides && typeof raw.presetOverrides === 'object' && !Array.isArray(raw.presetOverrides)) {
    for (const [rawKey, value] of Object.entries(raw.presetOverrides as Record<string, unknown>)) {
      const id = rawKey.trim();
      if (!PRESET_ID_SET.has(id) || !value || typeof value !== 'object' || Array.isArray(value)) continue;
      const item = value as Partial<PersistedJournalTemplatePresetOverride>;
      if (typeof item.content !== 'string') continue;
      const factory = PRESET_MAP.get(id)!;
      const nextName = typeof item.name === 'string' && item.name.trim().length > 0
        ? item.name.trim()
        : factory.name;
      // 若与出厂内容完全一致则无需保留冗余覆写
      if (nextName === factory.name && item.content === factory.content) continue;
      presetOverrides[id] = {
        name: nextName,
        content: item.content,
        updatedAt: typeof item.updatedAt === 'string' && item.updatedAt.trim().length > 0
          ? item.updatedAt
          : new Date().toISOString(),
      };
    }
  }

  const hiddenPresetIds: string[] = [];
  const hiddenSet = new Set<string>();
  if (Array.isArray(raw.hiddenPresetIds)) {
    for (const entry of raw.hiddenPresetIds) {
      if (typeof entry !== 'string') continue;
      const id = entry.trim();
      if (!PRESET_ID_SET.has(id) || hiddenSet.has(id)) continue;
      hiddenSet.add(id);
      hiddenPresetIds.push(id);
    }
  }

  const allValidIds = new Set<string>([
    ...customTemplates.map((item) => item.id),
    ...PRESET_JOURNAL_TEMPLATES.map((item) => item.id),
  ]);

  const templateOrder: string[] = [];
  const seenOrder = new Set<string>();
  if (Array.isArray(raw.templateOrder)) {
    for (const entry of raw.templateOrder) {
      if (typeof entry !== 'string') continue;
      const id = entry.trim();
      if (!id || seenOrder.has(id) || !allValidIds.has(id)) continue;
      seenOrder.add(id);
      templateOrder.push(id);
    }
  }

  const rawDefaultId = typeof raw.defaultTemplateId === 'string' ? raw.defaultTemplateId.trim() : '';
  const defaultTemplateId = rawDefaultId && allValidIds.has(rawDefaultId) && !hiddenSet.has(rawDefaultId)
    ? rawDefaultId
    : null;

  return {
    version: 3,
    customTemplates,
    presetOverrides,
    hiddenPresetIds,
    templateOrder,
    defaultTemplateId,
    autoApplyOnNewDay: raw.autoApplyOnNewDay === true,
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
  const hasOverrides = normalized.presetOverrides && Object.keys(normalized.presetOverrides).length > 0;
  const hasHidden = normalized.hiddenPresetIds && normalized.hiddenPresetIds.length > 0;
  const hasOrder = normalized.templateOrder && normalized.templateOrder.length > 0;
  return {
    version: 3,
    customTemplates: normalized.customTemplates.map((item): PersistedJournalTemplateItem => ({
      id: item.id,
      name: item.name,
      content: item.content,
      isPreset: false,
      updatedAt: item.updatedAt,
    })),
    ...(hasOverrides ? { presetOverrides: normalized.presetOverrides } : {}),
    ...(hasHidden ? { hiddenPresetIds: normalized.hiddenPresetIds } : {}),
    ...(hasOrder ? { templateOrder: normalized.templateOrder } : {}),
    defaultTemplateId: normalized.defaultTemplateId,
    autoApplyOnNewDay: normalized.autoApplyOnNewDay,
    ...(normalized.migratedFromLegacy !== undefined ? { migratedFromLegacy: normalized.migratedFromLegacy } : {}),
    updatedAt: new Date().toISOString(),
  };
};

export const isPresetModified = (store: JournalTemplateStore, presetId: string): boolean => {
  if (!PRESET_ID_SET.has(presetId)) return false;
  const override = store.presetOverrides?.[presetId];
  if (!override) return false;
  const factory = PRESET_MAP.get(presetId)!;
  return override.name !== factory.name || override.content !== factory.content;
};

const resolvePresetItem = (
  store: JournalTemplateStore,
  factory: JournalTemplateItem,
): JournalTemplateItem => {
  const override = store.presetOverrides?.[factory.id];
  const hidden = Boolean(store.hiddenPresetIds?.includes(factory.id));
  if (override) {
    const modified = override.name !== factory.name || override.content !== factory.content;
    return {
      id: factory.id,
      name: override.name,
      content: override.content,
      isPreset: true,
      isModifiedPreset: modified,
      isHidden: hidden,
      updatedAt: override.updatedAt,
    };
  }
  return {
    ...factory,
    isPreset: true,
    isModifiedPreset: false,
    isHidden: hidden,
  };
};

/**
 * 返回所有模板（含已隐藏预设），已应用 presetOverrides。
 */
export const getAllJournalTemplates = (store: JournalTemplateStore): JournalTemplateItem[] => [
  ...store.customTemplates.map((item) => ({ ...item, isPreset: false, isHidden: false })),
  ...PRESET_JOURNAL_TEMPLATES.map((preset) => resolvePresetItem(store, preset)),
];

/**
 * 返回所有可见模板（自动过滤已隐藏预设），按 templateOrder 统一排序。
 * 未出现在 templateOrder 中的新自定义模板排在前面，其余按默认顺序补齐。
 */
export const getVisibleJournalTemplates = (store: JournalTemplateStore): JournalTemplateItem[] => {
  const hiddenSet = new Set(store.hiddenPresetIds ?? []);
  const customItems = store.customTemplates.map((item) => ({
    ...item,
    isPreset: false,
    isHidden: false,
  }));
  const visiblePresets = PRESET_JOURNAL_TEMPLATES
    .filter((preset) => !hiddenSet.has(preset.id))
    .map((preset) => resolvePresetItem(store, preset));

  const byId = new Map<string, JournalTemplateItem>();
  for (const item of customItems) byId.set(item.id, item);
  for (const item of visiblePresets) byId.set(item.id, item);

  const order = store.templateOrder ?? [];
  if (order.length === 0) {
    return [...customItems, ...visiblePresets];
  }

  const ordered: JournalTemplateItem[] = [];
  const used = new Set<string>();
  for (const id of order) {
    const hit = byId.get(id);
    if (hit && !used.has(id)) {
      ordered.push(hit);
      used.add(id);
    }
  }
  // 未编入顺序的新自定义模板置前，未编入顺序的新预设追加在末尾
  const unorderedCustom = customItems.filter((item) => !used.has(item.id));
  const unorderedPresets = visiblePresets.filter((item) => !used.has(item.id));
  return [...unorderedCustom, ...ordered, ...unorderedPresets];
};

export const getHiddenPresetTemplates = (store: JournalTemplateStore): JournalTemplateItem[] => {
  const hiddenSet = new Set(store.hiddenPresetIds ?? []);
  return PRESET_JOURNAL_TEMPLATES
    .filter((preset) => hiddenSet.has(preset.id))
    .map((preset) => resolvePresetItem(store, preset));
};

export const getOrderedQuickTemplates = (
  store: JournalTemplateStore,
  limit = 0,
): JournalTemplateItem[] => {
  const visible = getVisibleJournalTemplates(store);
  return limit > 0 ? visible.slice(0, limit) : visible;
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
        version: 3,
        customTemplates: [migrated],
        presetOverrides: {},
        hiddenPresetIds: [],
        templateOrder: [migrated.id, ...PRESET_JOURNAL_TEMPLATES.map((p) => p.id)],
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
  const defaultTemplate = store.autoApplyOnNewDay
    ? findJournalTemplateById(store, store.defaultTemplateId)
    : null;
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
  const existingNames = new Set(getAllJournalTemplates(store).map((item) => item.name.trim()));
  const finalName = deduplicateTemplateName(existingNames, input.name ?? '', '新建模板');
  const created: JournalTemplateItem = {
    id: generateCustomTemplateId(),
    name: finalName,
    content: input.content ?? '## {{date}}\n\n### 今日重点\n- \n',
    isPreset: false,
    updatedAt: new Date().toISOString(),
  };
  const currentVisibleIds = getVisibleJournalTemplates(store).map((item) => item.id);
  return {
    created,
    store: {
      ...store,
      version: 3,
      customTemplates: [created, ...store.customTemplates],
      templateOrder: [created.id, ...currentVisibleIds.filter((id) => id !== created.id)],
      updatedAt: new Date().toISOString(),
    },
  };
};

/**
 * 仅更新自定义模板（保持旧函数签名与预设保护兼容；支持直接改预设请使用 `upsertJournalTemplate`）。
 */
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
  const nextOrder = exists
    ? store.templateOrder
    : [safeId, ...getVisibleJournalTemplates(store).map((item) => item.id).filter((id) => id !== safeId)];
  return {
    ...store,
    version: 3,
    customTemplates,
    ...(nextOrder ? { templateOrder: nextOrder } : {}),
    updatedAt: nowIso,
  };
};

/**
 * 统一保存模板内容：自定义模板更新 `customTemplates`，内置预设写入 `presetOverrides`。
 */
export const upsertJournalTemplate = (
  store: JournalTemplateStore,
  input: { id: string; name: string; content: string },
): JournalTemplateStore => {
  const safeId = input.id.trim();
  if (!safeId) return store;
  if (PRESET_ID_SET.has(safeId)) {
    const factory = PRESET_MAP.get(safeId)!;
    const nextName = input.name.trim() || factory.name;
    const nowIso = new Date().toISOString();
    const nextOverrides: Record<string, PersistedJournalTemplatePresetOverride> = {
      ...(store.presetOverrides ?? {}),
    };
    if (nextName === factory.name && input.content === factory.content) {
      delete nextOverrides[safeId];
    } else {
      nextOverrides[safeId] = {
        name: nextName,
        content: input.content,
        updatedAt: nowIso,
      };
    }
    return {
      ...store,
      version: 3,
      presetOverrides: nextOverrides,
      updatedAt: nowIso,
    };
  }
  return upsertCustomTemplate(store, input);
};

/**
 * 将已修改的预设恢复为出厂默认名称与内容。
 */
export const resetPresetTemplate = (
  store: JournalTemplateStore,
  presetId: string,
): JournalTemplateStore => {
  if (!PRESET_ID_SET.has(presetId)) return store;
  const nextOverrides: Record<string, PersistedJournalTemplatePresetOverride> = {
    ...(store.presetOverrides ?? {}),
  };
  delete nextOverrides[presetId];
  return {
    ...store,
    version: 3,
    presetOverrides: nextOverrides,
    updatedAt: new Date().toISOString(),
  };
};

/**
 * 隐藏或恢复显示某个内置预设；隐藏当前默认模板时自动取消默认并关闭自动套用。
 */
export const setPresetHidden = (
  store: JournalTemplateStore,
  presetId: string,
  hidden: boolean,
): JournalTemplateStore => {
  if (!PRESET_ID_SET.has(presetId)) return store;
  const currentHidden = new Set(store.hiddenPresetIds ?? []);
  if (hidden) {
    currentHidden.add(presetId);
  } else {
    currentHidden.delete(presetId);
  }
  const hiddenPresetIds = Array.from(currentHidden);
  const wasDefault = hidden && store.defaultTemplateId === presetId;
  const nextVisibleIds = getVisibleJournalTemplates({
    ...store,
    hiddenPresetIds,
  }).map((item) => item.id);
  const nextOrder = !hidden && !nextVisibleIds.includes(presetId)
    ? [...nextVisibleIds, presetId]
    : nextVisibleIds;
  return {
    ...store,
    version: 3,
    hiddenPresetIds,
    templateOrder: nextOrder,
    defaultTemplateId: wasDefault ? null : store.defaultTemplateId,
    autoApplyOnNewDay: wasDefault ? false : store.autoApplyOnNewDay,
    updatedAt: new Date().toISOString(),
  };
};

/**
 * 调整可见模板的排列顺序（同步决定侧栏与各处快捷下拉菜单顺序）。
 */
export const moveJournalTemplateOrder = (
  store: JournalTemplateStore,
  templateId: string,
  direction: 'up' | 'down',
): JournalTemplateStore => {
  const visibleIds = getVisibleJournalTemplates(store).map((item) => item.id);
  const idx = visibleIds.indexOf(templateId);
  if (idx < 0) return store;
  const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
  if (targetIdx < 0 || targetIdx >= visibleIds.length) return store;
  const nextOrder = [...visibleIds];
  const [moved] = nextOrder.splice(idx, 1);
  nextOrder.splice(targetIdx, 0, moved!);
  return {
    ...store,
    version: 3,
    templateOrder: nextOrder,
    updatedAt: new Date().toISOString(),
  };
};

/**
 * 统一切换「新的一天自动套用」：
 * - 关闭时直接关闭；
 * - 开启时若尚未指定默认模板，优先选用 preferredTemplateId 或第一个可见模板，杜绝“开着却没默认”的悬挂态。
 */
export const setAutoApplyOnNewDay = (
  store: JournalTemplateStore,
  enabled: boolean,
  preferredTemplateId?: string | null,
): JournalTemplateStore => {
  const nowIso = new Date().toISOString();
  if (!enabled) {
    return {
      ...store,
      version: 3,
      autoApplyOnNewDay: false,
      updatedAt: nowIso,
    };
  }
  const visible = getVisibleJournalTemplates(store);
  const visibleIdSet = new Set(visible.map((item) => item.id));
  const nextDefaultId = (store.defaultTemplateId && visibleIdSet.has(store.defaultTemplateId))
    ? store.defaultTemplateId
    : (preferredTemplateId && visibleIdSet.has(preferredTemplateId))
      ? preferredTemplateId
      : (visible[0]?.id ?? null);
  return {
    ...store,
    version: 3,
    defaultTemplateId: nextDefaultId,
    autoApplyOnNewDay: Boolean(nextDefaultId),
    updatedAt: nowIso,
  };
};

/**
 * 统一设置或取消默认模板：
 * - 取消默认（null）时自动同步关闭「新的一天自动套用」，不再弹出反向催促警告；
 * - 指定某个可见模板为默认时，保留现有 autoApplyOnNewDay 或由调用方显式控制。
 */
export const setDefaultTemplateId = (
  store: JournalTemplateStore,
  templateId: string | null,
  options?: { enableAutoApply?: boolean },
): JournalTemplateStore => {
  const nowIso = new Date().toISOString();
  if (!templateId) {
    return {
      ...store,
      version: 3,
      defaultTemplateId: null,
      autoApplyOnNewDay: false,
      updatedAt: nowIso,
    };
  }
  const visible = getVisibleJournalTemplates(store);
  if (!visible.some((item) => item.id === templateId)) {
    return store;
  }
  return {
    ...store,
    version: 3,
    defaultTemplateId: templateId,
    autoApplyOnNewDay: options?.enableAutoApply !== undefined
      ? options.enableAutoApply
      : store.autoApplyOnNewDay,
    updatedAt: nowIso,
  };
};

export const duplicateJournalTemplate = (
  store: JournalTemplateStore,
  sourceId: string,
): { store: JournalTemplateStore; created: JournalTemplateItem } | null => {
  const source = findJournalTemplateById(store, sourceId);
  if (!source) return null;
  const suffix = source.isPreset ? '（副本）' : '（副本）';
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
  const wasDefault = store.defaultTemplateId === templateId;
  const nextOrder = (store.templateOrder ?? []).filter((id) => id !== templateId);
  return {
    ...store,
    version: 3,
    customTemplates,
    templateOrder: nextOrder,
    defaultTemplateId: wasDefault ? null : store.defaultTemplateId,
    autoApplyOnNewDay: wasDefault ? false : store.autoApplyOnNewDay,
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
      pendingTasks: '暂无待办',
      focusDuration: '0 分钟',
      sleepSummary: '暂无记录',
      waterSummary: '0 mL',
      habitsSummary: '0/0 项',
      dietSummary: '暂无记录',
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

  const pendingValidTitles = model.tasks
    .filter((item) => !item.completed)
    .map((item) => item.title.trim())
    .filter(Boolean);
  const pendingCount = model.tasks.filter((item) => !item.completed).length;
  let pendingTasks = '暂无待办';
  if (model.metrics.totalTasks > 0 && pendingCount === 0) {
    pendingTasks = '全部完成';
  } else if (pendingCount > 0) {
    const shownPending = pendingValidTitles.slice(0, 3);
    const pendingSuffix = shownPending.length > 0
      ? `（${shownPending.join('、')}${pendingValidTitles.length > 3 ? '…' : ''}）`
      : '';
    pendingTasks = `${pendingCount} 项${pendingSuffix}`;
  }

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

  const completedHabits = model.habits.filter((h) => h.completed);
  const habitTitles = completedHabits.map((h) => h.title.trim()).filter(Boolean);
  const shownHabitTitles = habitTitles.slice(0, 3);
  const habitsSuffix = shownHabitTitles.length > 0
    ? `（${shownHabitTitles.join('、')}${habitTitles.length > 3 ? '…' : ''}）`
    : '';
  const habitsSummary = `${completedHabits.length}/${model.habits.length} 项${habitsSuffix}`;

  const totalMeals = model.diet.meals.length + model.diet.hiddenMealCount;
  let dietSummary = '暂无记录';
  if (totalMeals > 0) {
    const shownMeals = model.diet.meals
      .slice(0, 3)
      .map((meal) => `${meal.typeLabel}${meal.name ? ` ${meal.name}` : ''}`.trim())
      .filter(Boolean);
    const mealsSuffix = shownMeals.length > 0
      ? `（${shownMeals.join('、')}${totalMeals > 3 ? '…' : ''}）`
      : '';
    dietSummary = `${totalMeals} 餐${mealsSuffix}`;
  }

  return {
    date: `${currentDate} ${model.weekdayLabel}`.trim(),
    doneTasks,
    pendingTasks,
    focusDuration,
    sleepSummary,
    waterSummary,
    habitsSummary,
    dietSummary,
  };
};

export const SAMPLE_TEMPLATE_CONTEXT: JournalTemplateContext = {
  date: '2026-12-27 星期日',
  doneTasks: '3/5 项（整理读书笔记、完成周报…）',
  pendingTasks: '2 项（准备明早汇报、整理书桌）',
  focusDuration: '2 小时 15 分钟',
  sleepSummary: '7 小时 30 分钟（23:15 - 06:45）',
  waterSummary: '1400 / 2000 mL（70%）',
  habitsSummary: '3/4 项（早睡、阅读、拉伸）',
  dietSummary: '3 餐（早餐 燕麦拿铁、午餐 鸡胸沙拉…）',
};

const TEMPLATE_VAR_RE = /\{\{(date|doneTasks|pendingTasks|focusDuration|sleepSummary|waterSummary|habitsSummary|dietSummary)\}\}/g;

export const getJournalTemplateVarValue = (
  context: JournalTemplateContext,
  key: JournalTemplateVarKey,
): string => {
  const value = context[key];
  if (typeof value === 'string') return value;
  if (key === 'pendingTasks') return '暂无待办';
  if (key === 'habitsSummary') return '0/0 项';
  if (key === 'dietSummary') return '暂无记录';
  return '';
};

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
    (_match, key: JournalTemplateVarKey) => getJournalTemplateVarValue(context, key),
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
  const hiddenSet = new Set(store.hiddenPresetIds ?? []);
  if (hiddenSet.has(store.defaultTemplateId)) {
    return '';
  }
  const defaultTemplate = findJournalTemplateById(store, store.defaultTemplateId);
  if (!defaultTemplate || !defaultTemplate.content.trim()) {
    return '';
  }
  return resolveJournalTemplateVariables(
    defaultTemplate.content,
    buildJournalTemplateContextFromData(data, currentDate, nowMs),
  );
};

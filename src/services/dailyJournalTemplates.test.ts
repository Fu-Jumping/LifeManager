import { beforeEach, describe, expect, it } from 'vitest';
import type { DBData } from '../types';
import { mergeSettings } from '../shared/settings';
import {
  buildJournalTemplateContextFromData,
  createCustomTemplate,
  deleteCustomTemplate,
  duplicateJournalTemplate,
  findJournalTemplateById,
  formatJournalDurationCN,
  getHiddenPresetTemplates,
  getVisibleJournalTemplates,
  isPresetModified,
  JOURNAL_TEMPLATE_CORRUPT_BACKUP_KEY,
  JOURNAL_TEMPLATE_STORE_KEY,
  LEGACY_JOURNAL_TEMPLATE_KEY,
  moveJournalTemplateOrder,
  PRESET_JOURNAL_TEMPLATES,
  resetPresetTemplate,
  resolveAutoApplyJournalContent,
  resolveJournalTemplateStore,
  resolveJournalTemplateVariables,
  saveJournalTemplateStore,
  setAutoApplyOnNewDay,
  setDefaultTemplateId,
  setPresetHidden,
  upsertCustomTemplate,
  upsertJournalTemplate,
  type JournalTemplateStore,
} from './dailyJournalTemplates';

const makeMinimalDb = (overrides: Partial<DBData> = {}): DBData => ({
  tasks: [],
  taskOccurrences: [],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [],
  journals: {},
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  dietFavorites: [],
  waterRecords: [],
  aiMemoryCards: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
  settings: mergeSettings(),
  ...overrides,
});

describe('dailyJournalTemplates (TPL-01..03, TPL-09, TPL-19, TPL-37 + Redesign)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('defaults clean store to blank start (autoApplyOnNewDay=false, defaultTemplateId=null) and migrates legacy localStorage keys cleanly', () => {
    const clean = resolveJournalTemplateStore(undefined);
    expect(clean.needsDbMigration).toBe(false);
    expect(clean.store.defaultTemplateId).toBeNull();
    expect(clean.store.autoApplyOnNewDay).toBe(false);
    expect(resolveAutoApplyJournalContent(makeMinimalDb(), '2026-12-27')).toBe('');

    localStorage.setItem(LEGACY_JOURNAL_TEMPLATE_KEY, '旧单模板 {{date}}');
    const fromLegacy = resolveJournalTemplateStore(undefined);
    expect(fromLegacy.needsDbMigration).toBe(true);
    expect(fromLegacy.store.customTemplates).toHaveLength(1);
    expect(fromLegacy.store.customTemplates[0]?.content).toBe('旧单模板 {{date}}');
    expect(fromLegacy.store.defaultTemplateId).toBe(fromLegacy.store.customTemplates[0]?.id);
    expect(fromLegacy.store.autoApplyOnNewDay).toBe(true);
  });

  it('preserves corrupt JSON backup instead of silently wiping unparseable V1 storage', () => {
    localStorage.setItem(JOURNAL_TEMPLATE_STORE_KEY, '{broken-json');
    const resolved = resolveJournalTemplateStore(undefined);
    expect(localStorage.getItem(JOURNAL_TEMPLATE_CORRUPT_BACKUP_KEY)).toBe('{broken-json');
    expect(resolved.store.defaultTemplateId).toBeNull();
    expect(resolved.store.autoApplyOnNewDay).toBe(false);
  });

  it('prefers SQLite store over localStorage once migrated', () => {
    const dbStore = {
      version: 2 as const,
      customTemplates: [
        {
          id: 'tpl-db-1',
          name: '数据库模板',
          content: '## {{date}}\n来自 SQLite',
          isPreset: false,
          updatedAt: '2026-12-27T00:00:00.000Z',
        },
      ],
      defaultTemplateId: 'tpl-db-1',
      autoApplyOnNewDay: false,
      migratedFromLegacy: true,
    };
    localStorage.setItem(LEGACY_JOURNAL_TEMPLATE_KEY, '旧缓存不应该覆盖 SQLite');
    const resolved = resolveJournalTemplateStore(dbStore);
    expect(resolved.needsDbMigration).toBe(false);
    expect(resolved.store.customTemplates[0]?.id).toBe('tpl-db-1');
    expect(resolved.store.autoApplyOnNewDay).toBe(false);
  });

  it('replaces all 8 variables in a single pass preventing $& corruption and secondary injection', () => {
    const result = resolveJournalTemplateVariables(
      '完成：{{doneTasks}}｜待办：{{pendingTasks}}｜专注：{{focusDuration}}｜习惯：{{habitsSummary}}｜饮食：{{dietSummary}}｜日期：{{date}}',
      {
        date: '2026-12-27 星期日',
        doneTasks: '1/1 项（价格 $& $$ {{focusDuration}}）',
        pendingTasks: '全部完成',
        focusDuration: '2 小时 15 分钟',
        sleepSummary: '暂无记录',
        waterSummary: '0 mL',
        habitsSummary: '2/3 项（阅读、早睡）',
        dietSummary: '2 餐（早餐 豆浆、午餐 盖饭）',
      },
    );
    expect(result).toBe(
      '完成：1/1 项（价格 $& $$ {{focusDuration}}）｜待办：全部完成｜专注：2 小时 15 分钟｜习惯：2/3 项（阅读、早睡）｜饮食：2 餐（早餐 豆浆、午餐 盖饭）｜日期：2026-12-27 星期日',
    );
  });

  it('formats Chinese duration, nap-only sleep summary, pending tasks, habits, and diet summary', () => {
    expect(formatJournalDurationCN(0)).toBe('0 分钟');
    expect(formatJournalDurationCN(45)).toBe('45 分钟');
    expect(formatJournalDurationCN(120)).toBe('2 小时');
    expect(formatJournalDurationCN(135)).toBe('2 小时 15 分钟');

    const db = makeMinimalDb({
      tasks: [
        { id: 't0', title: '   ', status: 'completed', isDailyPlan: true, planDate: '2026-12-27', timeSpent: 0, createdAt: '2026-12-27T01:00:00Z', updatedAt: '2026-12-27T01:00:00Z' },
        { id: 't1', title: '任务一', status: 'completed', isDailyPlan: true, planDate: '2026-12-27', timeSpent: 0, createdAt: '2026-12-27T01:00:00Z', updatedAt: '2026-12-27T01:00:00Z' },
        { id: 't2', title: '任务二', status: 'completed', isDailyPlan: true, planDate: '2026-12-27', timeSpent: 0, createdAt: '2026-12-27T01:00:00Z', updatedAt: '2026-12-27T01:00:00Z' },
        { id: 't3', title: '任务三', status: 'completed', isDailyPlan: true, planDate: '2026-12-27', timeSpent: 0, createdAt: '2026-12-27T01:00:00Z', updatedAt: '2026-12-27T01:00:00Z' },
        { id: 't4', title: '整理周报', status: 'todo', isDailyPlan: true, planDate: '2026-12-27', timeSpent: 0, createdAt: '2026-12-27T01:00:00Z', updatedAt: '2026-12-27T01:00:00Z' },
      ],
      focusLogs: [
        { id: 'f1', date: '2026-12-27', startTime: '09:00', endTime: '10:35', duration: 95, tag: '深度工作' },
      ],
      habits: [
        {
          id: 'h1',
          title: '早睡',
          type: 'boolean',
          goal: 1,
          unit: '次',
          frequency: { type: 'daily' },
          archived: false,
          color: '#4caf50',
          createdAt: '2026-12-01T00:00:00Z',
        },
      ],
      habitRecords: [
        { id: 'hr1', habitId: 'h1', date: '2026-12-27', value: 1, completed: true, createdAt: '2026-12-27T22:00:00Z' },
      ],
      dietRecords: [
        { id: 'd1', date: '2026-12-27', time: '08:30', type: 'breakfast', name: '燕麦拿铁', icons: [], createdAt: '2026-12-27T08:30:00Z' } as unknown as DBData['dietRecords'][number],
      ],
      sleepRecords: [
        {
          id: 's1',
          date: '2026-12-27',
          bedTime: '',
          wakeTime: '',
          duration: 30,
          quality: 3,
          naps: [{ id: 'n1', startTime: '13:00', endTime: '13:30', duration: 30 }],
          createdAt: '2026-12-27T05:30:00Z',
        } as unknown as DBData['sleepRecords'][number],
      ],
    });

    const ctx = buildJournalTemplateContextFromData(db, '2026-12-27');
    expect(ctx.doneTasks).toContain('任务一、任务二、任务三');
    expect(ctx.doneTasks).not.toContain('…');
    expect(ctx.pendingTasks).toBe('1 项（整理周报）');
    expect(ctx.focusDuration).toBe('1 小时 35 分钟');
    expect(ctx.sleepSummary).toContain('午睡');
    expect(ctx.sleepSummary).toContain('30 分钟');
    expect(ctx.habitsSummary).toContain('1/1 项');
    expect(ctx.habitsSummary).toContain('早睡');
    expect(ctx.dietSummary).toContain('1 餐');
    expect(ctx.dietSummary).toContain('燕麦拿铁');
  });

  it('supports direct preset editing, reset to factory, preset hiding/unhiding, unified ordering, and auto-apply/default coupling', () => {
    let store: JournalTemplateStore = {
      version: 3,
      customTemplates: [],
      presetOverrides: {},
      hiddenPresetIds: [],
      templateOrder: [],
      defaultTemplateId: null,
      autoApplyOnNewDay: false,
    };

    const eveningId = 'preset-evening-review';
    const readingId = 'preset-reading-notes';

    // Directly edit a preset
    store = upsertJournalTemplate(store, {
      id: eveningId,
      name: '我的晚间复盘',
      content: '## {{date}}\n- 习惯：{{habitsSummary}}',
    });
    expect(isPresetModified(store, eveningId)).toBe(true);
    expect(findJournalTemplateById(store, eveningId)?.name).toBe('我的晚间复盘');
    expect(findJournalTemplateById(store, eveningId)?.isModifiedPreset).toBe(true);

    // Reset preset back to factory
    store = resetPresetTemplate(store, eveningId);
    expect(isPresetModified(store, eveningId)).toBe(false);
    expect(findJournalTemplateById(store, eveningId)?.name).toBe('晚间复盘');

    // Enabling auto-apply with no default selects preferred or first visible template
    store = setAutoApplyOnNewDay(store, true, eveningId);
    expect(store.autoApplyOnNewDay).toBe(true);
    expect(store.defaultTemplateId).toBe(eveningId);

    // Hiding the active default preset clears default AND turns auto-apply off
    store = setPresetHidden(store, eveningId, true);
    expect(getVisibleJournalTemplates(store).some((t) => t.id === eveningId)).toBe(false);
    expect(getHiddenPresetTemplates(store).some((t) => t.id === eveningId)).toBe(true);
    expect(store.defaultTemplateId).toBeNull();
    expect(store.autoApplyOnNewDay).toBe(false);

    // Unhide restores it into visible list
    store = setPresetHidden(store, eveningId, false);
    expect(getVisibleJournalTemplates(store).some((t) => t.id === eveningId)).toBe(true);

    // Reorder templates
    const beforeIds = getVisibleJournalTemplates(store).map((t) => t.id);
    const readingIndex = beforeIds.indexOf(readingId);
    expect(readingIndex).toBeGreaterThan(0);
    store = moveJournalTemplateOrder(store, readingId, 'up');
    const afterIds = getVisibleJournalTemplates(store).map((t) => t.id);
    expect(afterIds.indexOf(readingId)).toBe(readingIndex - 1);

    // Unsetting default turns off auto-apply
    store = setAutoApplyOnNewDay(store, true, readingId);
    expect(store.autoApplyOnNewDay).toBe(true);
    store = setDefaultTemplateId(store, null);
    expect(store.defaultTemplateId).toBeNull();
    expect(store.autoApplyOnNewDay).toBe(false);
  });

  it('deduplicates names on create and consecutive duplicate, and keeps upsertCustomTemplate safe', () => {
    let store: JournalTemplateStore = {
      version: 3,
      customTemplates: [],
      defaultTemplateId: null,
      autoApplyOnNewDay: false,
    };

    const created1 = createCustomTemplate(store);
    const created2 = createCustomTemplate(created1.store);
    expect(created1.created.name).toBe('新建模板');
    expect(created2.created.name).toBe('新建模板 2');

    const dup1 = duplicateJournalTemplate(created2.store, PRESET_JOURNAL_TEMPLATES[0]!.id);
    const dup2 = duplicateJournalTemplate(dup1!.store, dup1!.created.id);
    expect(dup1?.created.name).not.toBe(dup2?.created.name);
    expect(dup2?.created.name).not.toContain('副本（副本）');

    const unchanged = upsertCustomTemplate(dup2!.store, {
      id: PRESET_JOURNAL_TEMPLATES[0]!.id,
      name: '试图覆盖预设',
      content: 'hacked',
    });
    expect(unchanged.customTemplates).toHaveLength(dup2!.store.customTemplates.length);

    store = deleteCustomTemplate(
      { ...dup2!.store, defaultTemplateId: dup1!.created.id, autoApplyOnNewDay: true },
      dup1!.created.id,
    );
    expect(store.defaultTemplateId).toBeNull();
    expect(store.autoApplyOnNewDay).toBe(false);
    expect(saveJournalTemplateStore(store)).toBe(true);
  });

  it('resolveAutoApplyJournalContent respects autoApplyOnNewDay=false, hidden presets, and missing defaultTemplateId', () => {
    const dbDisabled = makeMinimalDb({
      settings: mergeSettings({
        dailySummary: {
          journalTemplates: {
            version: 3,
            customTemplates: [],
            defaultTemplateId: 'preset-evening-review',
            autoApplyOnNewDay: false,
            migratedFromLegacy: true,
          },
        },
      }),
    });
    expect(resolveAutoApplyJournalContent(dbDisabled, '2026-12-27')).toBe('');

    const dbHiddenDefault = makeMinimalDb({
      settings: mergeSettings({
        dailySummary: {
          journalTemplates: {
            version: 3,
            customTemplates: [],
            hiddenPresetIds: ['preset-evening-review'],
            defaultTemplateId: 'preset-evening-review',
            autoApplyOnNewDay: true,
            migratedFromLegacy: true,
          },
        },
      }),
    });
    expect(resolveAutoApplyJournalContent(dbHiddenDefault, '2026-12-27')).toBe('');

    const dbNoDefault = makeMinimalDb({
      settings: mergeSettings({
        dailySummary: {
          journalTemplates: {
            version: 3,
            customTemplates: [],
            defaultTemplateId: null,
            autoApplyOnNewDay: true,
            migratedFromLegacy: true,
          },
        },
      }),
    });
    expect(resolveAutoApplyJournalContent(dbNoDefault, '2026-12-27')).toBe('');
  });
});

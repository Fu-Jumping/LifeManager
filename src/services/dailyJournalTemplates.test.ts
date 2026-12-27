import { beforeEach, describe, expect, it } from 'vitest';
import type { DBData } from '../types';
import { mergeSettings } from '../shared/settings';
import {
  buildJournalTemplateContextFromData,
  createCustomTemplate,
  deleteCustomTemplate,
  duplicateJournalTemplate,
  formatJournalDurationCN,
  JOURNAL_TEMPLATE_CORRUPT_BACKUP_KEY,
  JOURNAL_TEMPLATE_STORE_KEY,
  LEGACY_JOURNAL_TEMPLATE_KEY,
  PRESET_JOURNAL_TEMPLATES,
  resolveAutoApplyJournalContent,
  resolveJournalTemplateStore,
  resolveJournalTemplateVariables,
  saveJournalTemplateStore,
  upsertCustomTemplate,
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

describe('dailyJournalTemplates (TPL-01..03, TPL-09, TPL-19, TPL-37)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('uses out-of-box default preset on clean store and migrates legacy localStorage keys cleanly', () => {
    const clean = resolveJournalTemplateStore(undefined);
    expect(clean.needsDbMigration).toBe(false);
    expect(clean.store.defaultTemplateId).toBe('preset-evening-review');
    expect(clean.store.autoApplyOnNewDay).toBe(true);

    localStorage.setItem(LEGACY_JOURNAL_TEMPLATE_KEY, '旧单模板 {{date}}');
    const fromLegacy = resolveJournalTemplateStore(undefined);
    expect(fromLegacy.needsDbMigration).toBe(true);
    expect(fromLegacy.store.customTemplates).toHaveLength(1);
    expect(fromLegacy.store.customTemplates[0]?.content).toBe('旧单模板 {{date}}');
    expect(fromLegacy.store.defaultTemplateId).toBe(fromLegacy.store.customTemplates[0]?.id);
  });

  it('preserves corrupt JSON backup instead of silently wiping unparseable V1 storage', () => {
    localStorage.setItem(JOURNAL_TEMPLATE_STORE_KEY, '{broken-json');
    const resolved = resolveJournalTemplateStore(undefined);
    expect(localStorage.getItem(JOURNAL_TEMPLATE_CORRUPT_BACKUP_KEY)).toBe('{broken-json');
    expect(resolved.store.defaultTemplateId).toBe('preset-evening-review');
  });

  it('prefers SQLite store over localStorage once migrated and supports legacy backup absorption', () => {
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

  it('replaces variables in a single pass preventing $& corruption and secondary injection', () => {
    const result = resolveJournalTemplateVariables(
      '完成：{{doneTasks}}｜专注：{{focusDuration}}｜日期：{{date}}',
      {
        date: '2026-12-27 星期日',
        doneTasks: '1/1 项（价格 $& $$ {{focusDuration}}）',
        focusDuration: '2 小时 15 分钟',
        sleepSummary: '暂无记录',
        waterSummary: '0 mL',
      },
    );
    expect(result).toBe('完成：1/1 项（价格 $& $$ {{focusDuration}}）｜专注：2 小时 15 分钟｜日期：2026-12-27 星期日');
  });

  it('formats Chinese duration, nap-only sleep summary, and filters empty task titles before slicing', () => {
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
      ],
      focusLogs: [
        { id: 'f1', date: '2026-12-27', startTime: '09:00', endTime: '10:35', duration: 95, tag: '深度工作' },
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
    expect(ctx.focusDuration).toBe('1 小时 35 分钟');
    expect(ctx.sleepSummary).toContain('午睡');
    expect(ctx.sleepSummary).toContain('30 分钟');
  });

  it('deduplicates names on create and consecutive duplicate, and blocks overwriting presets', () => {
    let store: JournalTemplateStore = {
      version: 2,
      customTemplates: [],
      defaultTemplateId: null,
      autoApplyOnNewDay: true,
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
      { ...dup2!.store, defaultTemplateId: dup1!.created.id },
      dup1!.created.id,
    );
    expect(store.defaultTemplateId).toBeNull();
    expect(saveJournalTemplateStore(store)).toBe(true);
  });

  it('resolveAutoApplyJournalContent respects autoApplyOnNewDay=false and missing defaultTemplateId', () => {
    const dbDisabled = makeMinimalDb({
      settings: mergeSettings({
        dailySummary: {
          journalTemplates: {
            version: 2,
            customTemplates: [],
            defaultTemplateId: 'preset-evening-review',
            autoApplyOnNewDay: false,
            migratedFromLegacy: true,
          },
        },
      }),
    });
    expect(resolveAutoApplyJournalContent(dbDisabled, '2026-12-27')).toBe('');

    const dbNoDefault = makeMinimalDb({
      settings: mergeSettings({
        dailySummary: {
          journalTemplates: {
            version: 2,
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

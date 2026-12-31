// @vitest-environment node
// electron/storage/sqliteStore.test.ts —— S1 存储层单测
// （docs/plans/2026-10-18-storage-sqlite-migration-plan.md §8.1 步骤 6 / §8.1 步骤 3 的抽取器配对断言）
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import type { AppSettings, DBData } from '../../src/types';
import {
  ARRAY_COLLECTIONS,
  DB_COLLECTIONS,
  KV_COLLECTIONS,
  MAP_COLLECTIONS,
  SCHEMA_DDL,
  SCHEMA_VERSION,
  V2_ENTITY_TABLE_NAMES,
  V2_FTS_SHADOW_PREFIXES,
  V2_FTS_TABLE_NAMES,
  ensureSchema,
  readSchemaVersion,
} from './schema';
import { createAgentMemoryRepository } from './agentMemoryRepository';
import {
  decodeEntityRows,
  decodeJournals,
  decodeSettings,
  encodeEntityRow,
  encodeJournals,
  encodeSettings,
  extractColumnValue,
  readFieldPath,
} from './collectionCodec';
import { SqliteStore } from './sqliteStore';
import {
  SqliteSchemaVersionTooNewError,
  isSqliteCorruptError,
  isSqliteSchemaVersionTooNewError,
} from './sqliteErrors';

const ISO = '2026-10-18T08:00:00.000Z';

/* ------------------------------------------------------------------ */
/* 临时目录管理                                                         */
/* ------------------------------------------------------------------ */

const tempDirs: string[] = [];

const makeTempDir = (prefix = 'lm-sqlite-store-'): string => {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

const makeTempDbPath = (): string => path.join(makeTempDir(), 'lifemanager.db');

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows 下文件句柄可能延迟释放，清理失败不作为测试失败依据
    }
  }
});

/* ------------------------------------------------------------------ */
/* 夹具：26 集合全量 DBData 快照                                        */
/* ------------------------------------------------------------------ */

const fixtureSettings = {
  general: { username: '小付', theme: 'emerald' },
  companion: {
    useCustomName: false,
    tone: 'gentle',
    nameUsage: 'balanced',
    lateNightCare: true,
    focusCare: true,
  },
  schedule: {
    startHour: 8,
    endHour: 23,
    startOfWeek: 1,
    dayStartHour: 5,
    timeFormat: '24h',
    dateFormat: 'YYYY-MM-DD',
    dateSeparator: '-',
  },
  focus: {
    defaultDuration: 25,
    allowManualEntry: true,
    sounds: { volume: 0.5 },
    display: {
      clockMode: 'timer',
      clockHourCycle: '24h',
      showClockSeconds: false,
      fontFamily: 'default',
      timeSize: 'normal',
    },
  },
  notifications: {
    dailySummary: { enabled: true, time: '21:30' },
    focusReminder: { enabled: false, interval: 45 },
  },
  interface: { showSplashScreen: true, closeAction: 'ask' },
  diet: { dailyWaterGoal: 2000 },
  dailySummary: {
    sections: {
      sleep: true,
      focus: true,
      diet: true,
      journal: true,
      tasks: true,
      projectProgress: true,
      habits: true,
      tomorrowTasks: true,
    },
  },
  ai: {
    providerPreset: 'openai-compatible',
    enableStreaming: true,
    allowWellnessWrites: true,
    lastValidatedAt: null,
    lastValidation: null,
  },
} as unknown as AppSettings;

const buildFixtureData = (): DBData => ({
  tasks: [
    {
      id: 'task-1',
      title: '写周报',
      status: 'todo',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: ISO,
      updatedAt: ISO,
      planDate: '2026-10-18',
      dateMode: 'single',
      quadrant: 'q2',
      projectMeta: { kind: 'stage', status: 'in_progress' },
    },
    {
      id: 'task-2',
      title: '复习英语',
      status: 'completed',
      isDailyPlan: true,
      timeSpent: 25,
      createdAt: ISO,
      updatedAt: ISO,
      planDate: '2026-10-17',
      dateMode: 'recurring',
      recurringRule: { frequency: 'daily', interval: 1 },
    },
  ],
  taskOccurrences: [
    {
      id: 'occ-1',
      taskId: 'task-2',
      occurrenceDate: '2026-10-17',
      statusOverride: 'completed',
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  habits: [
    {
      id: '1',
      title: '早起',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      timeOfDay: 'morning',
      icon: 'Sun',
      color: '#f59e0b',
      archived: false,
      createdAt: ISO,
      updatedAt: ISO,
      deletedAt: null,
    },
  ],
  habitRecords: [
    { id: 'hr-1', habitId: '1', date: '2026-10-17', value: 1, completed: true, createdAt: ISO },
  ],
  focusLogs: [
    {
      id: 'focus-1',
      taskId: 'task-1',
      date: '2026-10-18',
      startTime: '09:00',
      endTime: '09:30',
      duration: 30,
      tag: '写作',
      content: '专注写周报',
      createdAt: ISO,
    },
  ],
  progressRecords: [
    {
      id: 'pr-1',
      taskId: 'task-2',
      date: '2026-10-17',
      unitType: 'minute',
      delta: 25,
      source: 'manual',
      createdAt: ISO,
    },
  ],
  countdowns: [
    { id: 'cd-1', title: '考研初试', targetDate: '2026-12-19', category: '考试', createdAt: ISO },
  ],
  journals: {
    '2026-10-17': {
      date: '2026-10-17',
      lifeLog: '完成了存储层迁移计划的撰写。',
      showInLibrary: true,
      updatedAt: ISO,
    },
    '2026-10-18': {
      date: '2026-10-18',
      lifeLog: '中文 "双引号" 与 \'单引号\'、换行\n以及 emoji 😀 都要保真。',
      updatedAt: ISO,
    },
  },
  dailyStats: [{ date: '2026-10-18', focusDuration: 30 }],
  courses: [
    {
      id: 'course-1',
      name: '高等数学',
      color: '#3b82f6',
      schedule: [
        {
          id: 'sched-1',
          dayOfWeek: 1,
          startTime: '08:00',
          endTime: '09:40',
          weekType: 'all',
          startWeek: 1,
          endWeek: 16,
        },
      ],
      semesterId: 'sem-1',
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  courseExceptions: [
    {
      id: 'ce-1',
      courseId: 'course-1',
      originalDate: '2026-10-19',
      type: 'cancel',
      reason: '调休',
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  semesters: [
    {
      id: 'sem-1',
      name: '2026 秋季学期',
      startDate: '2026-09-07',
      totalWeeks: 16,
      isCurrent: true,
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  weeklyReviews: [
    {
      id: 'wr-1',
      startDate: '2026-10-12',
      endDate: '2026-10-18',
      content: '本周完成了存储层第一切片。',
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  sleepRecords: [
    {
      id: 'sleep-1',
      date: '2026-10-17',
      bedTime: '23:30',
      wakeTime: '07:00',
      duration: 450,
      quality: 4,
      tags: [],
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  dietRecords: [
    {
      id: 'diet-1',
      date: '2026-10-18',
      time: '12:00',
      type: 'lunch',
      name: '番茄炒蛋',
      tags: ['homemade'],
      feeling: 'perfect',
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  dietFavorites: [
    { id: 'df-1', name: '番茄炒蛋', icons: [], tags: ['homemade'], createdAt: ISO, updatedAt: ISO },
  ],
  waterRecords: [
    {
      id: 'water-1',
      date: '2026-10-18',
      amount: 1500,
      goal: 2000,
      goalUpdatedAt: ISO,
      intakes: [
        { intakeId: 'wi-1', time: '08:00', amount: 300, createdAt: ISO, updatedAt: ISO },
      ],
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  reflectionLetters: [
    {
      id: 'rl-1',
      weekStart: '2026-10-12',
      weekEnd: '2026-10-18',
      generatedAt: ISO,
      observations: [
        { dimension: 'task', text: '任务完成度良好', dataStatus: 'sufficient', evidence: [] },
      ],
      suggestedAction: { title: '保持节奏', status: 'suggested' },
      encouragement: '继续加油',
      privacyLevel: 'S1-local',
      derivedFrom: [],
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  aiMemoryCards: [
    {
      id: 'mem-1',
      kind: 'preference',
      title: '偏好中文沟通',
      summary: '用户偏好中文大白话解释',
      confidence: 0.9,
      riskLevel: 'low',
      sourceRefs: [],
      status: 'active',
      createdAt: ISO,
      updatedAt: ISO,
      deletedAt: null,
      lastConfirmedAt: null,
      lastUsedAt: null,
    },
  ],
  aiChatSessions: [
    {
      id: 'session-1',
      title: '周报助手',
      source: 'ai-assistant',
      activeDate: '2026-10-18',
      createdAt: ISO,
      updatedAt: ISO,
      archivedAt: null,
    },
  ],
  aiChatMessages: [
    {
      id: 'msg-1',
      sessionId: 'session-1',
      role: 'user',
      createdAt: ISO,
      text: '帮我写周报',
      blocks: [{ kind: 'text', text: '好的' }],
      status: 'complete',
    },
  ],
  aiActionProposals: [
    {
      id: 'ap-1',
      sessionId: 'session-1',
      messageId: 'msg-1',
      toolName: 'task-create-command',
      title: '创建任务',
      summary: '创建「写周报」任务',
      arguments: { title: '写周报' },
      riskLevel: 'low',
      executionMode: 'confirm',
      confidence: 0.8,
      targetRefs: [],
      createdAt: ISO,
      status: 'pending',
    },
  ],
  aiActionExecutions: [
    {
      id: 'ae-1',
      proposalId: 'ap-1',
      executedAt: ISO,
      executor: 'user-confirmed',
      commandName: 'task-create-command',
      resultSummary: '已创建任务',
      undoAvailable: true,
    },
  ],
  aiAssistantProfiles: [
    {
      id: 'profile-1',
      name: '默认助手',
      systemPrompt: '你是生活助手',
      defaultRuntimeSettings: { mode: 'standard', model: 'test-model' },
      defaultToolState: { localRecords: true, webSearch: false, knowledgeBase: false, mcp: false },
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  aiExternalToolConfigs: [
    { id: 'tool-1', kind: 'webSearch', name: '网页搜索', enabled: true, privacyMode: 'local-only' },
  ],
  settings: fixtureSettings,
});

const buildEmptySnapshot = (): DBData => {
  const snapshot: Record<string, unknown> = {};
  for (const collection of DB_COLLECTIONS) {
    if (MAP_COLLECTIONS.includes(collection as (typeof MAP_COLLECTIONS)[number])) {
      snapshot[collection] = {};
    } else if (KV_COLLECTIONS.includes(collection as (typeof KV_COLLECTIONS)[number])) {
      snapshot[collection] = undefined;
    } else {
      snapshot[collection] = [];
    }
  }
  return snapshot as unknown as DBData;
};

/* ------------------------------------------------------------------ */
/* 夹具：每集合抽取器配对断言数据                                        */
/*（字段路径与 expectations 逐一对照 src/types/index.ts 与 src/types/ai.ts）*/
/* ------------------------------------------------------------------ */

interface ExtractorCase {
  collection: (typeof ARRAY_COLLECTIONS)[number];
  record: Record<string, unknown>;
  expected: { ext_id: string | null; date: string | null; status: string | null; type: string | null };
}

const EXTRACTOR_CASES: readonly ExtractorCase[] = [
  {
    collection: 'tasks',
    record: { id: 't1', planDate: '2026-10-18', status: 'todo', dateMode: 'single' },
    expected: { ext_id: 't1', date: '2026-10-18', status: 'todo', type: 'single' },
  },
  {
    collection: 'taskOccurrences',
    record: { id: 'occ1', occurrenceDate: '2026-10-18', statusOverride: 'skipped' },
    expected: { ext_id: 'occ1', date: '2026-10-18', status: 'skipped', type: null },
  },
  {
    collection: 'habits',
    record: { id: 'h1', archived: true, type: 'time' },
    expected: { ext_id: 'h1', date: null, status: 'true', type: 'time' },
  },
  {
    collection: 'habitRecords',
    record: { id: 'hr1', date: '2026-10-18', completed: true },
    expected: { ext_id: 'hr1', date: '2026-10-18', status: 'true', type: null },
  },
  {
    collection: 'focusLogs',
    record: { id: 'f1', date: '2026-10-18', tag: '阅读' },
    expected: { ext_id: 'f1', date: '2026-10-18', status: null, type: '阅读' },
  },
  {
    collection: 'progressRecords',
    record: { id: 'p1', date: '2026-10-18', unitType: 'minute' },
    expected: { ext_id: 'p1', date: '2026-10-18', status: null, type: 'minute' },
  },
  {
    collection: 'countdowns',
    record: { id: 'c1', targetDate: '2026-12-19', category: '考试' },
    expected: { ext_id: 'c1', date: '2026-12-19', status: null, type: '考试' },
  },
  {
    collection: 'dailyStats',
    record: { date: '2026-10-18', focusDuration: 120 },
    expected: { ext_id: null, date: '2026-10-18', status: null, type: null },
  },
  {
    collection: 'courses',
    record: { id: 'course1', name: '高等数学' },
    expected: { ext_id: 'course1', date: null, status: null, type: null },
  },
  {
    collection: 'courseExceptions',
    record: { id: 'ce1', originalDate: '2026-10-18', type: 'cancel' },
    expected: { ext_id: 'ce1', date: '2026-10-18', status: null, type: 'cancel' },
  },
  {
    collection: 'semesters',
    record: { id: 's1', startDate: '2026-09-07', isCurrent: true },
    expected: { ext_id: 's1', date: '2026-09-07', status: 'true', type: null },
  },
  {
    collection: 'weeklyReviews',
    record: { id: 'w1', startDate: '2026-10-12' },
    expected: { ext_id: 'w1', date: '2026-10-12', status: null, type: null },
  },
  {
    collection: 'sleepRecords',
    record: { id: 'sl1', date: '2026-10-17', source: 'import-huawei' },
    expected: { ext_id: 'sl1', date: '2026-10-17', status: null, type: 'import-huawei' },
  },
  {
    collection: 'dietRecords',
    record: { id: 'd1', date: '2026-10-18', type: 'lunch' },
    expected: { ext_id: 'd1', date: '2026-10-18', status: null, type: 'lunch' },
  },
  {
    collection: 'dietFavorites',
    record: { id: 'df1', name: '番茄炒蛋' },
    expected: { ext_id: 'df1', date: null, status: null, type: null },
  },
  {
    collection: 'waterRecords',
    record: { id: 'wa1', date: '2026-10-18' },
    expected: { ext_id: 'wa1', date: '2026-10-18', status: null, type: null },
  },
  {
    collection: 'aiMemoryCards',
    record: { id: 'am1', status: 'active', kind: 'preference' },
    expected: { ext_id: 'am1', date: null, status: 'active', type: 'preference' },
  },
  {
    collection: 'aiChatSessions',
    record: { id: 'acs1', activeDate: '2026-10-18', source: 'daily-summary' },
    expected: { ext_id: 'acs1', date: '2026-10-18', status: null, type: 'daily-summary' },
  },
  {
    collection: 'aiChatMessages',
    record: { id: 'acm1', status: 'streaming', role: 'assistant' },
    expected: { ext_id: 'acm1', date: null, status: 'streaming', type: 'assistant' },
  },
  {
    collection: 'aiActionProposals',
    record: { id: 'ap1', status: 'executed', toolName: 'habit-create-command' },
    expected: { ext_id: 'ap1', date: null, status: 'executed', type: 'habit-create-command' },
  },
  {
    collection: 'aiActionExecutions',
    record: { id: 'ae1', executedAt: '2026-10-18T08:00:00.000Z', commandName: 'task-create-command' },
    expected: { ext_id: 'ae1', date: '2026-10-18T08:00:00.000Z', status: null, type: 'task-create-command' },
  },
  {
    collection: 'aiAssistantProfiles',
    record: { id: 'aprof1', name: '默认助手' },
    expected: { ext_id: 'aprof1', date: null, status: null, type: null },
  },
  {
    collection: 'aiExternalToolConfigs',
    record: { id: 'aetc1', enabled: false, kind: 'webSearch' },
    expected: { ext_id: 'aetc1', date: null, status: 'false', type: 'webSearch' },
  },
  {
    collection: 'reflectionLetters',
    record: { id: 'rl1', weekStart: '2026-10-12' },
    expected: { ext_id: 'rl1', date: '2026-10-12', status: null, type: null },
  },
];

/* ------------------------------------------------------------------ */
/* schema 常量与建表                                                    */
/* ------------------------------------------------------------------ */

describe('schema 常量与建表', () => {
  it('DB_COLLECTIONS 为 26 键，且数组 / map / kv 三组恰好互斥穷尽', () => {
    expect(DB_COLLECTIONS).toHaveLength(26);
    expect(MAP_COLLECTIONS).toEqual(['journals']);
    expect(KV_COLLECTIONS).toEqual(['settings']);
    expect(ARRAY_COLLECTIONS).toHaveLength(24);

    const union = [...ARRAY_COLLECTIONS, ...MAP_COLLECTIONS, ...KV_COLLECTIONS];
    expect(new Set(union).size).toBe(26);
    expect([...union].sort()).toEqual([...DB_COLLECTIONS].sort());
    expect(new Set(DB_COLLECTIONS).size).toBe(26);
  });

  it('SCHEMA_DDL 含 33 张 CREATE TABLE 与 3 张 CREATE VIRTUAL TABLE（27 v1 + 6 v2 实体 + 3 v2 FTS）', () => {
    const createTables = SCHEMA_DDL.filter((ddl) => ddl.startsWith('CREATE TABLE'));
    const createVirtualTables = SCHEMA_DDL.filter((ddl) => ddl.startsWith('CREATE VIRTUAL TABLE'));
    expect(createTables).toHaveLength(33);
    expect(createVirtualTables).toHaveLength(3);
  });

  it('ensureSchema 在全新空库建齐 36 张逻辑表并写入 schema_version=2', () => {
    const db = new Database(':memory:');
    expect(readSchemaVersion(db)).toBeNull();
    expect(SCHEMA_VERSION).toBe(2);

    ensureSchema(db);

    const rawTables = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`)
      .all() as Array<{ name: string }>;
    const logicalTables = rawTables
      .map((row) => row.name)
      .filter((name) => !V2_FTS_SHADOW_PREFIXES.some((prefix) => name.startsWith(prefix)));

    expect(logicalTables).toHaveLength(36);
    expect(new Set(logicalTables)).toEqual(
      new Set([
        ...DB_COLLECTIONS.map((collection) => (collection === 'settings' ? 'settings_kv' : collection)),
        'meta',
        ...V2_ENTITY_TABLE_NAMES,
        ...V2_FTS_TABLE_NAMES,
      ]),
    );
    expect(readSchemaVersion(db)).toBe(2);
    db.close();
  });

  it('v1 含旧 aiMemoryCards 库升级 v2：幂等迁移未删除条目、保留原表不变并支持中文检索', () => {
    const dbPath = makeTempDbPath();
    const v1Db = new Database(dbPath);
    // 手工构建仅含 v1 27 表的老版本库（schema_version = 1）
    const v1Ddl = SCHEMA_DDL.filter((ddl) => {
      if (ddl.startsWith('CREATE VIRTUAL TABLE')) return false;
      return !V2_ENTITY_TABLE_NAMES.some((tableName) => ddl.includes(`"${tableName}"`));
    });
    for (const ddl of v1Ddl) {
      v1Db.exec(ddl);
    }
    v1Db.prepare(`INSERT INTO meta (key, value) VALUES ('schema_version', '1')`).run();

    const activeGoalCard = {
      id: 'legacy-mem-goal',
      kind: 'long_term_goal',
      title: '考研数学冲刺目标',
      summary: '每天上午去图书馆做两套高数真题并整理错题本',
      confidence: 0.88,
      riskLevel: 'low',
      sourceRefs: [
        {
          sourceType: 'journal',
          sourceId: 'journal:2026-10-10',
          label: '日记',
          date: '2026-10-10',
          excerpt: '确定每天上午高数强化安排',
        },
      ],
      status: 'active',
      createdAt: '2026-10-10T08:00:00.000Z',
      updatedAt: '2026-10-12T08:00:00.000Z',
      deletedAt: null,
      lastConfirmedAt: '2026-10-12T08:00:00.000Z',
      lastUsedAt: null,
    };
    const routineCard = {
      id: 'legacy-mem-routine',
      kind: 'routine',
      title: '睡前远离屏幕习惯',
      summary: '晚上十一点后不看手机改善睡眠质量',
      confidence: 0.75,
      riskLevel: 'medium',
      sourceRefs: [],
      status: 'archived',
      createdAt: '2026-10-08T08:00:00.000Z',
      updatedAt: '2026-10-09T08:00:00.000Z',
      deletedAt: null,
      lastConfirmedAt: null,
      lastUsedAt: null,
    };
    const deletedCard = {
      id: 'legacy-mem-deleted',
      kind: 'recurring_blocker',
      title: '已删除记忆卡',
      summary: '这条旧卡已被用户删除不应迁入 v2',
      confidence: 0.5,
      riskLevel: 'low',
      sourceRefs: [],
      status: 'active',
      createdAt: '2026-10-01T08:00:00.000Z',
      updatedAt: '2026-10-01T08:00:00.000Z',
      deletedAt: '2026-10-05T08:00:00.000Z',
      lastConfirmedAt: null,
      lastUsedAt: null,
    };

    const insertLegacy = v1Db.prepare(
      'INSERT INTO "aiMemoryCards" (ext_id, date, status, type, payload) VALUES (?, NULL, ?, ?, ?)',
    );
    insertLegacy.run(activeGoalCard.id, activeGoalCard.status, activeGoalCard.kind, JSON.stringify(activeGoalCard));
    insertLegacy.run(routineCard.id, routineCard.status, routineCard.kind, JSON.stringify(routineCard));
    insertLegacy.run(deletedCard.id, deletedCard.status, deletedCard.kind, JSON.stringify(deletedCard));
    v1Db.close();

    // 首次用 v2 代码打开升级
    const store1 = SqliteStore.open(dbPath);
    const db1 = store1.getDatabase();
    expect(readSchemaVersion(db1)).toBe(2);

    // 原 aiMemoryCards 表完好保留 3 条
    const legacyCount = (db1.prepare('SELECT COUNT(*) AS n FROM "aiMemoryCards"').get() as { n: number }).n;
    expect(legacyCount).toBe(3);

    // v2 memory_items 仅迁入未删除的 2 条，且类型映射与中文检索生效
    const repo = createAgentMemoryRepository(db1);
    const migratedGoal = repo.getMemoryItem('legacy-mem-goal');
    expect(migratedGoal?.memoryType).toBe('semantic');
    expect(migratedGoal?.provenance).toHaveLength(1);
    expect(repo.getMemoryItem('legacy-mem-routine')?.memoryType).toBe('procedural');
    expect(repo.getMemoryItem('legacy-mem-routine')?.status).toBe('archived');
    expect(repo.getMemoryItem('legacy-mem-deleted')).toBeNull();

    const searchRes = repo.searchMemories({ query: '图书馆高数', nowIso: '2026-10-18T08:00:00.000Z' });
    expect(searchRes.map((r) => r.id)).toEqual(['legacy-mem-goal']);

    const migrationLogs = repo.listAuditLogs({
      targetTable: 'memory_items',
      targetId: 'v1_to_v2_migration',
    });
    expect(migrationLogs).toHaveLength(1);
    store1.close();

    // 重复打开幂等：不报错、memory_items 行数不翻倍
    const store2 = SqliteStore.open(dbPath);
    const db2 = store2.getDatabase();
    expect(readSchemaVersion(db2)).toBe(2);
    const itemCount = (db2.prepare('SELECT COUNT(*) AS n FROM "memory_items"').get() as { n: number }).n;
    expect(itemCount).toBe(2);
    store2.close();
  });

  it('ensureSchema 幂等重放：重复调用不报错、不产生重复对象', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const countAfterFirst = (
      db.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'`).get() as {
        n: number;
      }
    ).n;
    expect(() => ensureSchema(db)).not.toThrow();
    const countAfterSecond = (
      db.prepare(`SELECT COUNT(*) AS n FROM sqlite_master WHERE type = 'table'`).get() as {
        n: number;
      }
    ).n;
    expect(countAfterSecond).toBe(countAfterFirst);
    expect(readSchemaVersion(db)).toBe(SCHEMA_VERSION);
    db.close();
  });

  it('已有表但缺 schema_version 标记时抛错（防篡改，不静默重建）', () => {
    const dbPath = makeTempDbPath();
    const db = new Database(dbPath);
    ensureSchema(db);
    db.prepare(`DELETE FROM meta WHERE key = 'schema_version'`).run();
    db.close();

    const probe = new Database(dbPath);
    expect(() => ensureSchema(probe)).toThrow(/schema marker missing/);
    probe.close();
  });

  it('库版本高于当前 SCHEMA_VERSION 时抛错（防降级损坏）', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    db.prepare(`UPDATE meta SET value = ? WHERE key = 'schema_version'`).run(
      JSON.stringify(SCHEMA_VERSION + 1),
    );

    let caught: unknown;
    try {
      ensureSchema(db);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(SqliteSchemaVersionTooNewError);
    expect(caught).toMatchObject({
      code: 'SQLITE_SCHEMA_VERSION_TOO_NEW',
      existingVersion: SCHEMA_VERSION + 1,
      supportedVersion: SCHEMA_VERSION,
    });
    expect((caught as Error).message).toMatch(/newer than supported/);
    expect(isSqliteSchemaVersionTooNewError(caught)).toBe(true);
    expect(isSqliteCorruptError(caught)).toBe(false);
    db.close();
  });

  it('CORE-3: meta.schema_version 不可解析或非正整数时判定为损坏而非版本过新', () => {
    for (const rawValue of ['{broken', '0', '-2']) {
      const db = new Database(':memory:');
      ensureSchema(db);
      db.prepare(`UPDATE meta SET value = ? WHERE key = 'schema_version'`).run(rawValue);

      let caught: unknown;
      try {
        ensureSchema(db);
      } catch (error) {
        caught = error;
      }

      expect(caught).toBeInstanceOf(Error);
      expect(isSqliteCorruptError(caught)).toBe(true);
      expect(isSqliteSchemaVersionTooNewError(caught)).toBe(false);
      db.close();
    }
  });

  it('老 v2 库缺少 memory_items.deleted_at 列时打开自动幂等补列且保持 schema_version=2', () => {
    const dbPath = makeTempDbPath();
    const legacyV2 = new Database(dbPath);
    for (const ddl of SCHEMA_DDL) {
      if (ddl.includes('CREATE TABLE IF NOT EXISTS "memory_items"')) {
        // 模拟旧版 2.3.0 v2 建表语句（无 deleted_at 列）
        legacyV2.exec(ddl.replace(/\s*deleted_at TEXT,\r?\n/, '\n'));
      } else {
        legacyV2.exec(ddl);
      }
    }
    legacyV2
      .prepare(`INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', '2')`)
      .run();

    const colsBefore = (
      legacyV2.prepare('PRAGMA table_info("memory_items")').all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(colsBefore).not.toContain('deleted_at');

    legacyV2
      .prepare(`
        INSERT INTO "memory_items" (
          id, memory_type, domain, title, content, segmented_text, tags_json,
          valid_from, valid_to, created_at, invalid_at, superseded_by, status,
          importance, confidence, evidence_count, last_accessed_at, last_confirmed_at,
          pinned, authority, privacy_level, embedding_blob
        ) VALUES (
          'legacy-v2-mem', 'semantic', 'study', '老库记忆', '缺 deleted_at 列的既有记忆',
          '老库 记忆', '[]', '2026-10-01T00:00:00.000Z', NULL, '2026-10-01T00:00:00.000Z',
          NULL, NULL, 'active', 6, 0.8, 1, NULL, '2026-10-01T00:00:00.000Z',
          0, 'ai_inferred', 'standard', NULL
        )
      `)
      .run();
    legacyV2.close();

    // 首次用新版 SqliteStore 打开，自动幂等补齐 deleted_at 且保持 SCHEMA_VERSION = 2
    const store1 = SqliteStore.open(dbPath);
    const db1 = store1.getDatabase();
    expect(readSchemaVersion(db1)).toBe(2);
    const colsAfter = (
      db1.prepare('PRAGMA table_info("memory_items")').all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(colsAfter).toContain('deleted_at');

    const repo = createAgentMemoryRepository(db1);
    const loaded = repo.getMemoryItem('legacy-v2-mem');
    expect(loaded).not.toBeNull();
    expect(loaded?.title).toBe('老库记忆');
    expect(loaded?.deletedAt).toBeNull();

    // 重复调用 ensureSchema 与重新打开均完全幂等
    expect(() => ensureSchema(db1)).not.toThrow();
    store1.close();

    const store2 = SqliteStore.open(dbPath);
    expect(readSchemaVersion(store2.getDatabase())).toBe(2);
    expect(createAgentMemoryRepository(store2.getDatabase()).getMemoryItem('legacy-v2-mem')?.title).toBe(
      '老库记忆',
    );
    store2.close();
  });
});

/* ------------------------------------------------------------------ */
/* COLLECTION_EXTRACTORS 抽取器（每集合配对断言）                        */
/* ------------------------------------------------------------------ */

describe('COLLECTION_EXTRACTORS 抽取器', () => {
  it.each(EXTRACTOR_CASES)('$collection：payload 含字段时列值命中', ({ collection, record, expected }) => {
    const row = encodeEntityRow(collection, record);
    expect(row.ext_id).toBe(expected.ext_id);
    expect(row.date).toBe(expected.date);
    expect(row.status).toBe(expected.status);
    expect(row.type).toBe(expected.type);
    expect(row.payload).toBe(JSON.stringify(record));
  });

  it.each(EXTRACTOR_CASES)('$collection：payload 缺字段时列值为 NULL', ({ collection }) => {
    const row = encodeEntityRow(collection, {});
    expect(row.ext_id).toBeNull();
    expect(row.date).toBeNull();
    expect(row.status).toBeNull();
    expect(row.type).toBeNull();
  });

  it('抽取器配对断言覆盖全部 24 个数组集合且无多余项', () => {
    const caseCollections = new Set(EXTRACTOR_CASES.map((testCase) => testCase.collection));
    expect(caseCollections.size).toBe(ARRAY_COLLECTIONS.length);
    for (const collection of ARRAY_COLLECTIONS) {
      expect(caseCollections.has(collection)).toBe(true);
    }
  });

  it('列值归一化：null/undefined→NULL、布尔→true/false 文本、数字→文本、复杂结构→NULL', () => {
    expect(extractColumnValue({ v: undefined }, 'v')).toBeNull();
    expect(extractColumnValue({ v: null }, 'v')).toBeNull();
    expect(extractColumnValue({ v: false }, 'v')).toBe('false');
    expect(extractColumnValue({ v: true }, 'v')).toBe('true');
    expect(extractColumnValue({ v: 42 }, 'v')).toBe('42');
    expect(extractColumnValue({ v: '文本' }, 'v')).toBe('文本');
    expect(extractColumnValue({ v: { nested: true } }, 'v')).toBeNull();
    expect(extractColumnValue({ v: Number.NaN }, 'v')).toBeNull();
    expect(extractColumnValue({}, 'v')).toBeNull();
    expect(extractColumnValue({ a: { b: 'deep' } }, 'a.b')).toBe('deep');
    expect(readFieldPath('not-an-object', 'a')).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ */
/* collectionCodec                                                      */
/* ------------------------------------------------------------------ */

describe('collectionCodec', () => {
  it('实体行 decode 按 seq 升序恢复数组顺序', () => {
    const rows = [
      { seq: 3, payload: JSON.stringify({ id: 'c' }) },
      { seq: 1, payload: JSON.stringify({ id: 'a' }) },
      { seq: 2, payload: JSON.stringify({ id: 'b' }) },
    ];
    expect(decodeEntityRows(rows)).toEqual([{ id: 'a' }, { id: 'b' }, { id: 'c' }]);
  });

  it('journals map ⇄ 行：中文与特殊字符保真、空 map ⇄ 空数组', () => {
    const map = {
      '2026-10-17': { date: '2026-10-17', lifeLog: '中文内容 "引号" 换行\n测试', updatedAt: ISO },
      '2026-10-18': { date: '2026-10-18', lifeLog: '' },
    };
    const rows = encodeJournals(map);
    expect(rows).toHaveLength(2);
    expect(decodeJournals(rows)).toEqual(map);
    expect(encodeJournals(undefined)).toEqual([]);
    expect(decodeJournals([])).toEqual({});
  });

  it('settings ⇄ settings_kv：逐键拆分、undefined ⇄ 空表', () => {
    const settings = fixtureSettings;
    const rows = encodeSettings(settings);
    expect(rows.length).toBe(Object.keys(settings).length);
    expect(decodeSettings(rows)).toEqual(settings);

    expect(encodeSettings(undefined)).toEqual([]);
    expect(decodeSettings([])).toBeUndefined();
  });
});

/* ------------------------------------------------------------------ */
/* SqliteStore（临时目录真实文件）                                       */
/* ------------------------------------------------------------------ */

describe('SqliteStore', () => {
  it('StoreHandle 形状与 lowdb 句柄鸭子类型（Pick<Low<DBData>, "data" | "write">）结构兼容', async () => {
    const store = SqliteStore.open(':memory:');
    const lowLike: { data: DBData; write(): Promise<void> } = store;
    expect(lowLike.data.journals).toEqual({});
    await expect(lowLike.write()).resolves.toBeUndefined();
    store.close();
  });

  it('26 集合 round-trip：写入后重开逐字段一致（含数组顺序）', async () => {
    const dbPath = makeTempDbPath();
    const fixture = buildFixtureData();

    const store = SqliteStore.open(dbPath);
    store.data = fixture;
    await store.write();
    store.close();

    const reopened = SqliteStore.open(dbPath);
    expect(reopened.data).toEqual(fixture);
    // 数组顺序由 seq 恢复：tasks 两条记录顺序保持写入时顺序
    expect(reopened.data.tasks.map((task) => task.id)).toEqual(['task-1', 'task-2']);
    reopened.close();
  });

  it('先改内存对象再 write，重开一致（journalLibrary 直改内存的写模式）', async () => {
    const dbPath = makeTempDbPath();
    const store = SqliteStore.open(dbPath);
    store.data = buildFixtureData();
    await store.write();

    // 模拟旁路写点：直接改内存对象（不经过任何 setter），随后整体落库
    store.data.journals['2026-10-18'] = {
      date: '2026-10-18',
      lifeLog: '更新后的日记内容',
      updatedAt: ISO,
    };
    store.data.tasks[0].title = '写周报（改）';
    store.data.habitRecords.push({
      id: 'hr-2',
      habitId: '1',
      date: '2026-10-18',
      value: 1,
      completed: true,
      createdAt: ISO,
    });
    await store.write();
    store.close();

    const reopened = SqliteStore.open(dbPath);
    expect(reopened.data.journals['2026-10-18']?.lifeLog).toBe('更新后的日记内容');
    expect(reopened.data.tasks[0]?.title).toBe('写周报（改）');
    expect(reopened.data.habitRecords).toHaveLength(2);
    reopened.close();
  });

  it('单事务全量落库：重复 write 幂等，行数不翻倍', async () => {
    const dbPath = makeTempDbPath();
    const store = SqliteStore.open(dbPath);
    store.data = buildFixtureData();
    await store.write();
    await store.write();
    store.close();

    const external = new Database(dbPath, { readonly: true });
    const taskCount = (external.prepare('SELECT COUNT(*) AS n FROM tasks').get() as { n: number }).n;
    const journalCount = (
      external.prepare('SELECT COUNT(*) AS n FROM journals').get() as { n: number }
    ).n;
    expect(taskCount).toBe(2);
    expect(journalCount).toBe(2);
    external.close();
  });

  it('事务回滚：循环引用 payload 使 write 抛错，且库内容不变', async () => {
    const dbPath = makeTempDbPath();
    const seeded = buildFixtureData();

    const store = SqliteStore.open(dbPath);
    store.data = seeded;
    await store.write();
    store.close();

    const mutator = SqliteStore.open(dbPath);
    // 先改前面的集合（habits），再在较后的集合（waterRecords）放置不可序列化记录，
    // 确保事务中已有写入发生后再抛错，验证回滚
    mutator.data.habits.push({
      id: 'habit-new',
      title: '冥想',
      type: 'count',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: ISO,
      updatedAt: ISO,
      deletedAt: null,
    });
    const circular: Record<string, unknown> = { id: 'bad-record' };
    circular.self = circular;
    mutator.data.waterRecords = [circular as unknown as DBData['waterRecords'][number]];

    await expect(mutator.write()).rejects.toThrow(/circular/i);
    mutator.close();

    const reopened = SqliteStore.open(dbPath);
    expect(reopened.data.habits).toHaveLength(seeded.habits.length);
    expect(reopened.data.habits.map((habit) => habit.id)).toEqual(['1']);
    expect(reopened.data.waterRecords).toHaveLength(seeded.waterRecords.length);
    expect(reopened.data).toEqual(seeded);
    reopened.close();
  });

  it('空集合语义：新库读回 26 键空快照；写入空快照后 settings_kv 为空表', async () => {
    const dbPath = makeTempDbPath();

    const fresh = SqliteStore.open(dbPath);
    expect(fresh.data).toEqual(buildEmptySnapshot());
    expect(fresh.data.settings).toBeUndefined();

    // 先写入含 settings 的数据，再切到「keepSettings:false 清空」语义（settings = undefined）
    fresh.data = buildFixtureData();
    await fresh.write();
    fresh.data.settings = undefined;
    for (const collection of ARRAY_COLLECTIONS) {
      (fresh.data as unknown as Record<string, unknown>)[collection] = [];
    }
    fresh.data.journals = {};
    await fresh.write();
    fresh.close();

    const reopened = SqliteStore.open(dbPath);
    expect(reopened.data).toEqual(buildEmptySnapshot());
    reopened.close();

    const external = new Database(dbPath, { readonly: true });
    const settingsRows = (
      external.prepare('SELECT COUNT(*) AS n FROM settings_kv').get() as { n: number }
    ).n;
    expect(settingsRows).toBe(0);
    external.close();
  });

  it('损坏库：缺 meta 行时 open 抛错（schema marker missing）', async () => {
    const dbPath = makeTempDbPath();
    const store = SqliteStore.open(dbPath);
    store.data = buildFixtureData();
    await store.write();
    store.close();

    const external = new Database(dbPath);
    external.prepare(`DELETE FROM meta WHERE key = 'schema_version'`).run();
    external.close();

    expect(() => SqliteStore.open(dbPath)).toThrow(/schema marker missing/);
  });

  it('损坏库：非 SQLite 内容的文件 open 抛错（不静默当新库）', () => {
    const dir = makeTempDir();
    const garbagePath = path.join(dir, 'garbage.db');
    writeFileSync(garbagePath, 'this is definitely not a sqlite database file'.repeat(64), 'utf8');
    expect(() => SqliteStore.open(garbagePath)).toThrow();
  });

  it('父目录不存在时 open 抛错（S2 统一回退分支依赖该行为）', () => {
    const dir = makeTempDir();
    const missingParent = path.join(dir, 'not-created-subdir');
    expect(() => SqliteStore.open(path.join(missingParent, 'lifemanager.db'))).toThrow();
  });

  it('close 后 write 与 getDatabase 均拒绝，且 write() 不清除 v2 扩展表数据', async () => {
    const store = SqliteStore.open(':memory:');
    const db = store.getDatabase();
    const repo = createAgentMemoryRepository(db);
    repo.addMemoryItem({
      id: 'keep-across-write',
      memoryType: 'semantic',
      domain: 'study',
      title: '保留记忆',
      content: '全量快照写入不应影响 v2 表',
    });

    await store.write();
    expect(repo.getMemoryItem('keep-across-write')).not.toBeNull();

    store.close();
    expect(() => store.close()).not.toThrow();
    expect(() => store.getDatabase()).toThrow(/SqliteStore is closed/);
    await expect(store.write()).rejects.toThrow();
  });

  it('journal 模式保持 DELETE，不启用 WAL：写后无 -wal/-shm/-journal 残留', async () => {
    const dbPath = makeTempDbPath();
    const store = SqliteStore.open(dbPath);
    store.data = buildFixtureData();
    await store.write();

    const external = new Database(dbPath, { readonly: true });
    const journalMode = external.pragma('journal_mode', { simple: true });
    external.close();
    store.close();

    expect(journalMode).toBe('delete');
    const leftovers = readdirSync(path.dirname(dbPath)).filter((file) =>
      file.endsWith('-wal') || file.endsWith('-shm') || file.endsWith('-journal'),
    );
    expect(leftovers).toEqual([]);
  });

  it('SqliteStore.open 立即配置 PRAGMA busy_timeout = 5000', () => {
    const dbPath = makeTempDbPath();
    const store = SqliteStore.open(dbPath);
    try {
      const busyTimeout = store.getDatabase().pragma('busy_timeout', { simple: true });
      expect(busyTimeout).toBe(5000);
    } finally {
      store.close();
    }
  });

  it('T03-10: SqliteStore.open 启用 PRAGMA foreign_keys = ON 并触发级联删除', () => {
    const dbPath = makeTempDbPath();
    const store = SqliteStore.open(dbPath);
    try {
      const db = store.getDatabase();
      const fkEnabled = db.pragma('foreign_keys', { simple: true });
      expect(fkEnabled).toBe(1);

      const now = '2026-12-24T10:00:00.000Z';
      db.prepare(`
        INSERT INTO memory_items (
          id, memory_type, domain, title, content, segmented_text, valid_from, created_at, last_confirmed_at
        ) VALUES ('mem-fk-1', 'semantic', 'work', 'Title', 'Content', 'Title Content', ?, ?, ?)
      `).run(now, now, now);
      db.prepare(`
        INSERT INTO memory_provenance (memory_id, source_type, source_id, source_date, source_excerpt, created_at)
        VALUES ('mem-fk-1', 'journal', '2026-12-24', '2026-12-24', 'excerpt', ?)
      `).run(now);

      db.prepare('DELETE FROM memory_items WHERE id = ?').run('mem-fk-1');
      const remaining = db
        .prepare('SELECT COUNT(*) AS cnt FROM memory_provenance WHERE memory_id = ?')
        .get('mem-fk-1') as { cnt: number };
      expect(remaining.cnt).toBe(0);
    } finally {
      store.close();
    }
  });

  it('T03-12: SqliteStore.write 仅重写脏集合，未变动集合零 DELETE/INSERT 且 seq 保持不变', async () => {
    const dbPath = makeTempDbPath();
    const store = SqliteStore.open(dbPath);
    try {
      store.data = buildFixtureData();
      await store.write();

      const rawDb = store.getDatabase();
      const getTotalChanges = () =>
        (rawDb.prepare('SELECT total_changes() AS c').get() as { c: number }).c;

      const seqBefore = (
        rawDb.prepare('SELECT seq FROM tasks ORDER BY seq').all() as Array<{ seq: number }>
      ).map((r) => r.seq);

      // 1. 无任何改动再次 write()：零 SQL 行变更
      const changesBeforeNoop = getTotalChanges();
      await store.write();
      expect(getTotalChanges()).toBe(changesBeforeNoop);

      // 2. 仅修改 journals：只重写 journals 的 2 行（DELETE 2 + INSERT 2 = 4），tasks 等其余 25 表不动
      store.data.journals['2026-10-18'] = {
        date: '2026-10-18',
        lifeLog: '只改了日记，任务和其他表都不应被删插。',
        updatedAt: ISO,
      };
      const changesBeforeJournalWrite = getTotalChanges();
      await store.write();
      const journalDelta = getTotalChanges() - changesBeforeJournalWrite;
      expect(journalDelta).toBe(4);

      const seqAfter = (
        rawDb.prepare('SELECT seq FROM tasks ORDER BY seq').all() as Array<{ seq: number }>
      ).map((r) => r.seq);
      expect(seqAfter).toEqual(seqBefore);

      // 3. 发生序列化异常时事务不落盘且不污染脏表摘要缓存
      store.data.habits.push({
        id: 'habit-rollback-dirty',
        title: '回滚习惯',
        type: 'boolean',
        goal: 1,
        unit: '次',
        frequency: { type: 'daily' },
        archived: false,
        createdAt: ISO,
        updatedAt: ISO,
        deletedAt: null,
      });
      const circular: Record<string, unknown> = { id: 'bad-rec' };
      circular.self = circular;
      store.data.waterRecords = [circular as unknown as DBData['waterRecords'][number]];
      await expect(store.write()).rejects.toThrow(/circular/i);

      // 还原 waterRecords 并验证 habits 的有效改动仍能被检测落盘
      store.data.waterRecords = buildFixtureData().waterRecords;
      await store.write();
    } finally {
      store.close();
    }

    const reopened = SqliteStore.open(dbPath);
    expect(reopened.data.journals['2026-10-18']?.lifeLog).toBe('只改了日记，任务和其他表都不应被删插。');
    expect(reopened.data.habits.map((h) => h.id)).toContain('habit-rollback-dirty');
    reopened.close();
  });

  it('AI-027, AI-029, AI-161: v1->v2 migration skips pending/empty cards, downgrades sensitive cards to local_only, and creates idx_profile_proposals_field_status', () => {
    const dbPath = makeTempDbPath();
    const v1Db = new Database(dbPath);
    v1Db.exec('CREATE TABLE "meta" (key TEXT PRIMARY KEY, value TEXT NOT NULL)');
    v1Db.prepare('INSERT INTO "meta" (key, value) VALUES (?, ?)').run('schema_version', '1');
    v1Db.exec(`
      CREATE TABLE "aiMemoryCards" (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        ext_id TEXT,
        date TEXT,
        status TEXT,
        type TEXT,
        payload TEXT NOT NULL
      )
    `);
    const ins = v1Db.prepare(
      'INSERT INTO "aiMemoryCards" (ext_id, date, status, type, payload) VALUES (?, NULL, ?, ?, ?)',
    );
    ins.run('card-pending', 'pending', 'preference', JSON.stringify({
      id: 'card-pending', kind: 'preference', title: '未确认卡片', summary: '不应升级为 active', status: 'pending', deletedAt: null,
    }));
    ins.run('card-empty', 'active', 'general', JSON.stringify({
      id: 'card-empty', kind: 'general', title: '   ', summary: '', status: 'active', deletedAt: null,
    }));
    ins.run('card-secret', 'active', 'preference', JSON.stringify({
      id: 'card-secret', kind: 'preference', title: '旧密钥备忘', summary: 'API key: sk-1234567890abcdef1234', status: 'active', deletedAt: null,
    }));
    v1Db.close();

    const store = SqliteStore.open(dbPath);
    const db = store.getDatabase();
    const repo = createAgentMemoryRepository(db);
    expect(repo.getMemoryItem('card-pending')).toBeNull();
    expect(repo.getMemoryItem('card-empty')).toBeNull();
    expect(repo.getMemoryItem('card-secret')?.privacyLevel).toBe('local_only');
    expect(repo.searchMemories({ query: '旧密钥' })).toEqual([]);
    expect(repo.searchMemories({ query: '旧密钥', includeLocalOnly: true }).map((m) => m.id)).toEqual(['card-secret']);

    const idx = db
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_profile_proposals_field_status'`)
      .get() as { name: string } | undefined;
    expect(idx?.name).toBe('idx_profile_proposals_field_status');
    store.close();
  });

  it('quarantines prototype-polluting keys (__proto__/constructor/prototype) in decodeSettings and decodeJournals', () => {
    const corruptSettings: Array<{ table: string; key: string; error: string }> = [];
    const decodedSettings = decodeSettings(
      [
        { key: '__proto__', value: '{"pollutedSetting":true}' },
        { key: 'constructor', value: '{"x":1}' },
        { key: 'prototype', value: '{"y":2}' },
        { key: 'general', value: '{"userName":"青竹"}' },
      ],
      (info) => corruptSettings.push({ table: info.table, key: info.key, error: info.error }),
    );
    expect(corruptSettings.map((item) => item.key)).toEqual(['__proto__', 'constructor', 'prototype']);
    expect(corruptSettings.every((item) => item.table === 'settings_kv')).toBe(true);
    expect(Object.getPrototypeOf(decodedSettings)).toBe(Object.prototype);
    expect(Object.keys(decodedSettings ?? {})).toEqual(['general']);
    expect(({} as Record<string, unknown>).pollutedSetting).toBeUndefined();

    const corruptJournals: Array<{ table: string; key: string; error: string }> = [];
    const decodedJournals = decodeJournals(
      [
        { date: '__proto__', payload: '{"pollutedJournal":true}' },
        { date: 'constructor', payload: '{"lifeLog":"bad"}' },
        { date: 'prototype', payload: '{"lifeLog":"bad"}' },
        { date: '2026-12-30', payload: '{"date":"2026-12-30","lifeLog":"safe"}' },
      ],
      (info) => corruptJournals.push({ table: info.table, key: info.key, error: info.error }),
    );
    expect(corruptJournals.map((item) => item.key)).toEqual(['__proto__', 'constructor', 'prototype']);
    expect(corruptJournals.every((item) => item.table === 'journals')).toBe(true);
    expect(Object.getPrototypeOf(decodedJournals)).toBe(Object.prototype);
    expect(Object.keys(decodedJournals)).toEqual(['2026-12-30']);
    expect(({} as Record<string, unknown>).pollutedJournal).toBeUndefined();

    // encodeJournals & encodeSettings must also strip dangerous keys before SQLite persistence
    const craftedJournals = JSON.parse(
      '{"__proto__":{"date":"__proto__","lifeLog":"bad"},"constructor":{"date":"constructor","lifeLog":"bad"},"prototype":{"date":"prototype","lifeLog":"bad"},"2026-12-30":{"date":"2026-12-30","lifeLog":"ok"}}',
    ) as DBData['journals'];
    expect(encodeJournals(craftedJournals).map((row) => row.date)).toEqual(['2026-12-30']);

    const craftedSettings = JSON.parse(
      '{"__proto__":{"polluted":true},"constructor":{"x":1},"prototype":{"y":2},"general":{"username":"青竹"}}',
    ) as AppSettings;
    expect(encodeSettings(craftedSettings).map((row) => row.key)).toEqual(['general']);
  });
});

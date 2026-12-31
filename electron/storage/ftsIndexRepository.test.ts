// @vitest-environment node
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../src/types';
import { ensureSchema } from './schema';
import { SqliteStore } from './sqliteStore';
import { createFtsIndexRepository } from './ftsIndexRepository';

const ISO = '2026-10-18T08:00:00.000Z';

const tempDirs: string[] = [];

const makeTempDbPath = (): string => {
  const dir = mkdtempSync(path.join(tmpdir(), 'lm-fts-repo-'));
  tempDirs.push(dir);
  return path.join(dir, 'lifemanager.db');
};

afterAll(() => {
  for (const dir of tempDirs) {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Windows 句柄延迟释放时忽略清理错误
    }
  }
});

const buildEmptyDbData = (): DBData => ({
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
});

const buildSampleSnapshot = (): DBData => ({
  ...buildEmptyDbData(),
  journals: {
    '2026-10-10': {
      date: '2026-10-10',
      lifeLog: '今天记得多喝水，下午去图书馆自习，顺便整理高数笔记。',
      mood: '充实',
      updatedAt: ISO,
    },
    '2026-10-12': {
      date: '2026-10-12',
      lifeLog: '昨晚有点失眠，焦虑感偏强，白天睡眠质量不太好。',
      mood: '疲惫',
      updatedAt: ISO,
    },
    '2026-10-15': {
      date: '2026-10-15',
      lifeLog: '今天喝了一杯水，睡眠恢复正常了，早睡早起很有帮助。',
      mood: '平静',
      updatedAt: ISO,
    },
    '2026-10-18': {
      date: '2026-10-18',
      lifeLog: '周末只做了简单拉伸和散步，看了看美术馆展览。',
      updatedAt: ISO,
    },
  },
  tasks: [
    {
      id: 'task-math-1',
      title: '完成高数 (第3章) 习题作业',
      description: '重点复习极限与导数应用，周三前交。',
      status: 'todo',
      planDate: '2026-10-14',
      dateMode: 'single',
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: ISO,
      updatedAt: ISO,
    },
    {
      id: 'task-react-1',
      title: '优化 React 列表性能',
      description: '排查 React 渲染性能瓶颈，减少无效重渲染。',
      status: 'in_review',
      planDate: '2026-10-16',
      dateMode: 'single',
      isDailyPlan: false,
      timeSpent: 40,
      createdAt: ISO,
      updatedAt: ISO,
    },
    {
      id: 'task-deleted',
      title: '已删除高数任务',
      description: '这条已软删除不应进入索引',
      status: 'todo',
      planDate: '2026-10-16',
      dateMode: 'single',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: ISO,
      updatedAt: ISO,
      deletedAt: ISO,
    },
  ],
  weeklyReviews: [
    {
      id: 'wr-1',
      startDate: '2026-10-12',
      endDate: '2026-10-18',
      content: '本周整体睡眠与专注改善明显，高数练习进度追平。',
      nextWeekPlan: '保持每天喝水习惯并推进 React 性能重构。',
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
  reflectionLetters: [
    {
      id: 'rl-1',
      weekStart: '2026-10-05',
      weekEnd: '2026-10-11',
      generatedAt: ISO,
      observations: [
        {
          dimension: 'sleep',
          text: '上周后期偶发失眠与焦虑，建议睡前远离屏幕。',
          dataStatus: 'sufficient',
          evidence: ['2026-10-10'],
        },
      ],
      suggestedAction: {
        title: '建立固定睡前放松仪式',
        status: 'suggested',
      },
      encouragement: '稳住节奏，已经比前一周好很多了。',
      privacyLevel: 'S1-local',
      derivedFrom: ['sleep'],
      createdAt: ISO,
      updatedAt: ISO,
    },
  ],
});

describe('ftsIndexRepository', () => {
  it('增量同步 records：content_hash 跳过未变更文档，识别新增/更新/删除并过滤 deletedAt', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createFtsIndexRepository(db);

    const snapshot = buildSampleSnapshot();
    const first = repo.syncRecordsFromSnapshot(snapshot);
    expect(first).toEqual({ inserted: 8, updated: 0, skipped: 0, deleted: 0 });

    const second = repo.syncRecordsFromSnapshot(snapshot);
    expect(second).toEqual({ inserted: 0, updated: 0, skipped: 8, deleted: 0 });

    // 修改一篇日记、新增一个任务、移除一篇周复盘
    snapshot.journals['2026-10-18'] = {
      date: '2026-10-18',
      lifeLog: '周末改写：去图书馆借了两本算法书。',
      updatedAt: ISO,
    };
    snapshot.tasks.push({
      id: 'task-new',
      title: '背诵英语单词',
      status: 'todo',
      planDate: '2026-10-19',
      dateMode: 'single',
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: ISO,
      updatedAt: ISO,
    });
    snapshot.weeklyReviews = [];

    const third = repo.syncRecordsFromSnapshot(snapshot);
    expect(third).toEqual({ inserted: 1, updated: 1, skipped: 6, deleted: 1 });

    db.close();
  });

  it('实测中文 1 字/2 字/长词/中英混合与特殊字符注入搜索（records & notes）', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createFtsIndexRepository(db);

    repo.syncRecordsFromSnapshot(buildSampleSnapshot());
    repo.syncNotesBatch([
      {
        notePath: 'study/math.md',
        title: '高数第3章笔记',
        content: '连续函数与洛必达法则，去图书馆做题时重点看这一章。',
        tags: ['高数', '笔记'],
      },
      {
        notePath: 'tech/react-perf.md',
        title: 'React 性能优化备忘',
        content: '使用 React.memo 与虚拟列表，避免长列表卡顿。失眠夜里别改核心代码。',
        tags: ['React', '前端'],
      },
      {
        notePath: 'life/sleep.md',
        title: '改善睡眠与焦虑记录',
        content: '晚上喝水别太多，记录失眠原因和缓解焦虑的方法。',
        tags: ['健康'],
      },
    ]);

    // 1 字：「水」（覆盖「喝了一杯水」FTS 命中以及「多喝水」LIKE 保底召回）
    const waterResults = repo.searchRecords({ query: '水' });
    expect(waterResults.map((r) => r.recordKey)).toEqual(
      expect.arrayContaining(['journal:2026-10-15', 'journal:2026-10-10']),
    );
    expect(waterResults.every((r) => r.excerpt.includes('水'))).toBe(true);

    // 2 字：「高数」「睡眠」「失眠」「焦虑」「笔记」
    expect(repo.searchRecords({ query: '高数' }).map((r) => r.recordKey)).toContain('task:task-math-1');
    expect(repo.searchRecords({ query: '睡眠' }).map((r) => r.recordKey)).toContain(
      'journal:2026-10-12',
    );
    expect(repo.searchRecords({ query: '失眠' }).map((r) => r.recordKey)).toEqual(
      expect.arrayContaining(['journal:2026-10-12', 'reflectionLetter:rl-1']),
    );
    expect(repo.searchRecords({ query: '焦虑' }).map((r) => r.recordKey)).toContain(
      'journal:2026-10-12',
    );
    expect(repo.searchNotes({ query: '笔记' }).map((n) => n.notePath)).toContain('study/math.md');

    // 长词：「图书馆」不应误命中仅有「馆」字的「美术馆」
    const libRecords = repo.searchRecords({ query: '图书馆' });
    expect(libRecords.map((r) => r.recordKey)).toEqual(['journal:2026-10-10']);
    expect(repo.searchNotes({ query: '图书馆' }).map((n) => n.notePath)).toEqual(['study/math.md']);

    // 中英混合：「React 性能」
    const reactRecords = repo.searchRecords({ query: 'React 性能' });
    expect(reactRecords.map((r) => r.recordKey)).toContain('task:task-react-1');
    const reactNotes = repo.searchNotes({ query: 'React 性能' });
    expect(reactNotes[0]?.notePath).toBe('tech/react-perf.md');

    // 特殊字符注入：默认 requireAllTerms=true 时独立大写 OR 与主 FTS 路径一致按字面词 "or" 约束；
    // requireAllTerms=false 或去掉字面 OR 后均正常命中，绝不报 FTS5 syntax error。
    expect(repo.searchRecords({ query: '高数 (第3章) -OR *' })).toEqual([]);
    const specialRecords = repo.searchRecords({ query: '高数 (第3章) -OR *', requireAllTerms: false });
    expect(specialRecords[0]?.recordKey).toBe('task:task-math-1');
    const specialNotes = repo.searchNotes({ query: '高数 (第3章) -OR *', requireAllTerms: false });
    expect(specialNotes[0]?.notePath).toBe('study/math.md');
    expect(repo.searchRecords({ query: '高数 (第3章) *' })[0]?.recordKey).toBe('task:task-math-1');
    expect(repo.searchNotes({ query: '高数 (第3章) *' })[0]?.notePath).toBe('study/math.md');

    // 纯操作符与 SQL LIKE 通配符注入返回空或安全执行
    expect(repo.searchRecords({ query: '() * : " ^ - AND OR NOT NEAR' })).toEqual([]);
    expect(repo.searchRecords({ query: '%_\\' })).toEqual([]);

    db.close();
  });

  it('日期区间筛选、来源类型筛选与 BM25 相关性排序', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createFtsIndexRepository(db);

    repo.syncRecordsFromSnapshot(buildSampleSnapshot());
    repo.syncNotesBatch([
      {
        notePath: 'low-rank.md',
        title: '日常杂记',
        content: '今天顺便提了一下睡眠两个字。',
      },
      {
        notePath: 'high-rank.md',
        title: '睡眠改善与睡眠质量跟踪',
        content: '深度分析睡眠规律、睡眠时长与睡眠环境对恢复的影响。',
        tags: ['睡眠'],
      },
    ]);

    // 标题命中 + 多次词频应排在前面
    const rankedNotes = repo.searchNotes({ query: '睡眠' });
    expect(rankedNotes.map((n) => n.notePath)).toEqual(['high-rank.md', 'low-rank.md']);
    expect(rankedNotes[0]!.score).toBeGreaterThan(rankedNotes[1]!.score);

    // 日期区间筛选：只查 2026-10-13 ~ 2026-10-18 之间的「睡眠」（TM-39：涵盖重叠的周复盘 2026-10-12 ~ 2026-10-18）
    const rangeFiltered = repo.searchRecords({
      query: '睡眠',
      startDate: '2026-10-13',
      endDate: '2026-10-18',
    });
    expect(rangeFiltered.map((r) => r.recordKey)).toEqual([
      'journal:2026-10-15',
      'weeklyReview:wr-1',
    ]);

    // 来源筛选：只查 reflectionLetter 中的「失眠」
    const sourceFiltered = repo.searchRecords({
      query: '失眠',
      sourceTypes: ['reflectionLetter'],
    });
    expect(sourceFiltered.map((r) => r.recordKey)).toEqual(['reflectionLetter:rl-1']);

    db.close();
  });

  it('笔记单条 upsert/update/remove 与跨连接反查实体表原文摘录', async () => {
    const dbPath = makeTempDbPath();
    const store = SqliteStore.open(dbPath);
    store.data = buildSampleSnapshot();
    await store.write();

    const repo1 = createFtsIndexRepository(store.getDatabase());
    repo1.syncRecordsFromSnapshot(store.data);
    expect(
      repo1.upsertNoteIndex({
        notePath: 'daily/plan.md',
        title: '计划',
        content: '早起背英语',
        tags: ['英语'],
      }),
    ).toEqual({ action: 'inserted' });
    expect(
      repo1.upsertNoteIndex({
        notePath: 'daily/plan.md',
        title: '计划',
        content: '早起背英语',
        tags: ['英语'],
      }),
    ).toEqual({ action: 'skipped' });
    expect(
      repo1.upsertNoteIndex({
        notePath: 'daily/plan.md',
        title: '计划',
        content: '早起背诵考研词汇',
        tags: ['考研'],
      }),
    ).toEqual({ action: 'updated' });
    store.close();

    // 重开后新仓库实例未持有内存缓存，仍能反查 journals/tasks 原文摘录并删除笔记索引
    const reopened = SqliteStore.open(dbPath);
    const repo2 = createFtsIndexRepository(reopened.getDatabase());
    const found = repo2.searchRecords({ query: '图书馆' });
    expect(found[0]?.excerpt).toContain('下午去图书馆自习');

    expect(repo2.searchNotes({ query: '考研' })).toHaveLength(1);
    expect(repo2.removeNoteIndex('daily/plan.md')).toBe(true);
    expect(repo2.removeNoteIndex('daily/plan.md')).toBe(false);
    expect(repo2.searchNotes({ query: '考研' })).toEqual([]);
    reopened.close();
  });

  it('uses local date instead of UTC slice(0, 10) when indexing undated tasks (FOC-16)', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createFtsIndexRepository(db);

    const localCreated = new Date(2026, 3, 11, 1, 30, 0); // 本地 2026-04-11 01:30
    const expectedDate = `${localCreated.getFullYear()}-${String(localCreated.getMonth() + 1).padStart(2, '0')}-${String(localCreated.getDate()).padStart(2, '0')}`;
    const snapshot = buildEmptyDbData();
    snapshot.tasks.push({
      id: 'task-local-date',
      title: '凌晨无日期任务',
      status: 'todo',
      dateMode: 'single',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: localCreated.toISOString(),
      updatedAt: localCreated.toISOString(),
    });

    repo.syncRecordsFromSnapshot(snapshot);
    const hits = repo.searchRecords({
      query: '凌晨无日期',
      startDate: expectedDate,
      endDate: expectedDate,
    });
    expect(hits).toHaveLength(1);
    expect(hits[0]?.recordDate).toBe(expectedDate);
    db.close();
  });

  it('sanitizes NUL/oversized queries and falls back to LIKE when FTS5 MATCH throws (K-4)', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createFtsIndexRepository(db);

    const snapshot = buildSampleSnapshot();
    repo.syncRecordsFromSnapshot(snapshot);
    repo.upsertNoteIndex({
      notePath: 'math/review.md',
      title: '高数复习',
      content: '今天复习图书馆错题与睡眠质量复盘笔记',
      tags: ['高数'],
    });

    // NUL bytes, symbol storms, and huge queries must not throw.
    expect(() => repo.searchRecords({ query: '高数\0复习' })).not.toThrow();
    expect(() => repo.searchRecords({ query: '"*():-^' })).not.toThrow();
    const oversized = `图书馆 ${'x'.repeat(10_000)}`;
    expect(() => repo.searchRecords({ query: oversized })).not.toThrow();
    expect(repo.searchRecords({ query: oversized, requireAllTerms: false }).some((r) => r.recordKey === 'journal:2026-10-10')).toBe(true);

    // Simulate FTS5 MATCH error while delegating LIKE fallback normally.
    const originalPrepare = db.prepare.bind(db);
    const prepareSpy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (/\bMATCH\b/i.test(sql)) {
        return {
          all: () => {
            throw new Error('fts5: syntax error');
          },
        } as unknown as ReturnType<Database.Database['prepare']>;
      }
      return originalPrepare(sql);
    });

    try {
      // 3+ terms query forces fallbackTerms.length > 2 so fallback only triggers via ftsFailed.
      const recordHits = repo.searchRecords({ query: '图书馆 睡眠 复盘', requireAllTerms: false });
      expect(recordHits.length).toBeGreaterThan(0);
      expect(recordHits.every((r) => r.matchSource === 'like')).toBe(true);

      // 默认（未传 requireAllTerms）与 requireAllTerms: true 均执行严格 AND-LIKE
      const strictRecordHits = repo.searchRecords({ query: '高数 睡眠 复盘', requireAllTerms: true });
      expect(strictRecordHits.length).toBeGreaterThan(0);
      expect(strictRecordHits.every((r) => r.matchSource === 'like')).toBe(true);
      expect(repo.searchRecords({ query: '图书馆 睡眠 复盘', requireAllTerms: true })).toEqual([]);
      expect(repo.searchRecords({ query: '图书馆 睡眠 复盘' })).toEqual([]);

      const noteHits = repo.searchNotes({ query: '图书馆 错题 复盘', requireAllTerms: false });
      expect(noteHits.length).toBeGreaterThan(0);
      expect(noteHits.every((r) => r.matchSource === 'like')).toBe(true);

      // 单词组降级（如 '水' / '高数' / '图书馆'）仍正常工作
      expect(repo.searchRecords({ query: '水' }).some((r) => r.matchSource === 'like')).toBe(true);
      expect(repo.searchRecords({ query: '高数' }).some((r) => r.matchSource === 'like')).toBe(true);
      expect(repo.searchNotes({ query: '图书馆' }).some((n) => n.matchSource === 'like')).toBe(true);
    } finally {
      prepareSpy.mockRestore();
      db.close();
    }
  });

  it('T03-07: 中文标题高权重命中优先于正文高频命中，并返回未分词的原始展示 title', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    try {
      const repo = createFtsIndexRepository(db);

      repo.upsertNoteIndex({
        notePath: 'notes/title-match.md',
        title: '深度工作方法论',
        content: '简短笔记。',
        tags: [],
      });
      repo.upsertNoteIndex({
        notePath: 'notes/body-match.md',
        title: '杂谈随笔',
        content: '深度工作 深度工作 深度工作 深度工作 深度工作 方法论复盘。',
        tags: [],
      });

      const noteHits = repo.searchNotes({ query: '深度工作', limit: 10 });
      expect(noteHits.length).toBe(2);
      expect(noteHits[0]?.notePath).toBe('notes/title-match.md');
      expect(noteHits[0]?.title).toBe('深度工作方法论');
      expect(noteHits[0]?.matchSource).toBe('fts');

      repo.syncRecordsFromSnapshot({
        ...buildEmptyDbData(),
        tasks: [
          {
            id: 'title-hit',
            title: '番茄钟复盘计划',
            description: '今日安排',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'body-hit',
            title: '常规日程',
            description: '番茄钟复盘 番茄钟复盘 番茄钟复盘 番茄钟复盘 番茄钟复盘。',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
      });

      const recordHits = repo.searchRecords({ query: '番茄钟复盘', limit: 10 });
      expect(recordHits.length).toBe(2);
      expect(recordHits[0]?.recordKey).toBe('task:title-hit');
      expect(recordHits[0]?.title).toBe('番茄钟复盘计划');
      expect(recordHits[0]?.matchSource).toBe('fts');
    } finally {
      db.close();
    }
  });

  it('T03-07: ensureSchema 会平滑重建缺少 segmented_title 列的旧版 FTS5 表', () => {
    const db = new Database(':memory:');
    try {
      db.exec(`
        CREATE VIRTUAL TABLE fts_records USING fts5(
          record_key UNINDEXED,
          source_type UNINDEXED,
          record_date UNINDEXED,
          content_hash UNINDEXED,
          title,
          segmented_text,
          tokenize = 'unicode61 remove_diacritics 2'
        );
        CREATE VIRTUAL TABLE fts_notes USING fts5(
          note_path UNINDEXED,
          content_hash UNINDEXED,
          title,
          segmented_text,
          tags_text,
          tokenize = 'unicode61 remove_diacritics 2'
        );
        CREATE TABLE schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        INSERT INTO schema_meta (key, value) VALUES ('schema_version', '2');
      `);

      ensureSchema(db);

      const recordCols = (db.prepare('PRAGMA table_info("fts_records")').all() as Array<{ name: string }>).map(
        (c) => c.name,
      );
      const noteCols = (db.prepare('PRAGMA table_info("fts_notes")').all() as Array<{ name: string }>).map(
        (c) => c.name,
      );
      expect(recordCols).toContain('segmented_title');
      expect(noteCols).toContain('segmented_title');
    } finally {
      db.close();
    }
  });

  it('空格分隔多词在 searchRecords 与 searchNotes 中严格执行组间 AND 交集匹配', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    try {
      const repo = createFtsIndexRepository(db);
      repo.syncRecordsFromSnapshot({
        ...buildEmptyDbData(),
        tasks: [
          {
            id: 'task-both',
            title: 'React 性能优化实战',
            description: '同时包含 React 与性能两个关键词',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'task-react-only',
            title: 'React 组件拆分',
            description: '仅涉及目录结构调整',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'task-perf-only',
            title: '数据库查询性能调优',
            description: '仅涉及索引与磁盘读取',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
      });

      const recordHits = repo.searchRecords({ query: 'React 性能' });
      expect(recordHits.map((r) => r.recordKey)).toEqual(['task:task-both']);

      repo.syncNotesBatch([
        {
          notePath: 'notes/both.md',
          title: 'React 性能清单',
          content: '记录 React 渲染性能优化要点。',
          tags: ['前端'],
        },
        {
          notePath: 'notes/react-only.md',
          title: 'React 路由手册',
          content: '介绍基础路由配置。',
          tags: ['前端'],
        },
        {
          notePath: 'notes/perf-only.md',
          title: '磁盘性能手册',
          content: '介绍 SQLite 写入性能分析。',
          tags: ['存储'],
        },
      ]);

      const noteHits = repo.searchNotes({ query: 'React 性能' });
      expect(noteHits.map((n) => n.notePath)).toEqual(['notes/both.md']);
    } finally {
      db.close();
    }
  });

  it('AUD-087: cold-cache searchNotes returns exact original tags from tags_json and ensureSchema signals pending rebuild on legacy fts_notes', async () => {
    const { hasFtsNotesRebuildPending, clearFtsNotesRebuildPending } = await import('./schema');

    // 1. Legacy fts_notes missing tags_json triggers recreation + rebuild pending flag
    const legacyDb = new Database(':memory:');
    try {
      legacyDb.exec(`
        CREATE VIRTUAL TABLE fts_notes USING fts5(
          note_path UNINDEXED,
          content_hash UNINDEXED,
          segmented_title,
          title,
          segmented_text,
          tags_text,
          tokenize = 'unicode61 remove_diacritics 2'
        );
        CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
        INSERT INTO meta (key, value) VALUES ('schema_version', '2');
      `);
      ensureSchema(legacyDb);
      expect(hasFtsNotesRebuildPending(legacyDb)).toBe(true);
      const noteCols = (legacyDb.prepare('PRAGMA table_info("fts_notes")').all() as Array<{ name: string }>).map(
        (c) => c.name,
      );
      expect(noteCols).toContain('tags_json');
      clearFtsNotesRebuildPending(legacyDb);
      expect(hasFtsNotesRebuildPending(legacyDb)).toBe(false);
    } finally {
      legacyDb.close();
    }

    // 2. Write note with multi-char Chinese tags into DB, then open a fresh cold-cache repository without noteRawFallbackReader
    const coldDb = new Database(':memory:');
    ensureSchema(coldDb);
    try {
      const writerRepo = createFtsIndexRepository(coldDb);
      writerRepo.upsertNoteIndex({
        notePath: 'notes/tags-preservation.md',
        title: '图书馆学习法',
        content: '记录复盘策略 alphaLegacySubstrBeta',
        tags: ['图书馆', '深度工作方法'],
      });

      const coldRepo = createFtsIndexRepository(coldDb);
      const ftsHits = coldRepo.searchNotes({ query: '图书馆', limit: 10 });
      expect(ftsHits).toHaveLength(1);
      expect(ftsHits[0]?.tags).toEqual(['图书馆', '深度工作方法']);

      const likeHits = coldRepo.searchNotes({ query: 'cySub', limit: 10 });
      expect(likeHits).toHaveLength(1);
      expect(likeHits[0]?.matchSource).toBe('like');
      expect(likeHits[0]?.tags).toEqual(['图书馆', '深度工作方法']);
    } finally {
      coldDb.close();
    }
  });

  it('Gate 2 回归：无文档同时命中所有空格分隔词时，searchRecords 与 searchNotes 不得退化为 OR-LIKE 漏出单边结果', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    try {
      const repo = createFtsIndexRepository(db);
      repo.syncRecordsFromSnapshot({
        ...buildEmptyDbData(),
        tasks: [
          {
            id: 'task-react-only',
            title: 'React 组件拆分',
            description: '仅涉及前端框架',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'task-perf-only',
            title: '数据库性能调优',
            description: '仅涉及存储索引',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
      });
      repo.syncNotesBatch([
        {
          notePath: 'notes/react-only.md',
          title: 'React 路由手册',
          content: '介绍基础路由配置。',
          tags: ['前端'],
        },
        {
          notePath: 'notes/perf-only.md',
          title: '磁盘性能手册',
          content: '介绍 SQLite 写入性能分析。',
          tags: ['存储'],
        },
      ]);

      expect(repo.searchRecords({ query: 'React 性能', requireAllTerms: true })).toEqual([]);
      expect(repo.searchNotes({ query: 'React 性能', requireAllTerms: true })).toEqual([]);
      expect(
        repo.searchNotes({ query: 'React 性能 不存在的词', requireAllTerms: true }),
      ).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('Gate 1 回归：requireAllTerms: true 下多词子串查询走 AND-LIKE 命中合集笔记且不漏出单边笔记', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    try {
      const repo = createFtsIndexRepository(db);
      repo.syncNotesBatch([
        {
          notePath: 'notes/substrings-both.md',
          title: '性能优化清单',
          content: '排查 ReactRouter 与 useMemoization 渲染耗时问题。',
          tags: ['前端'],
        },
        {
          notePath: 'notes/substrings-react-only.md',
          title: '路由笔记',
          content: '只提到了 ReactRouter 配置。',
          tags: ['前端'],
        },
        {
          notePath: 'notes/substrings-memo-only.md',
          title: '缓存笔记',
          content: '只提到了 useMemoization 原理。',
          tags: ['前端'],
        },
      ]);

      // 'Router Memo' 在 unicode61 FTS5 下不是完整词元（ReactRouter / useMemoization 不会整词命中 MATCH），
      // 必须通过 AND-LIKE 保底命中 substrings-both.md，且不会漏出只含单边的两篇笔记。
      const hits = repo.searchNotes({ query: 'Router Memo', requireAllTerms: true });
      expect(hits).toHaveLength(1);
      expect(hits[0]).toMatchObject({
        notePath: 'notes/substrings-both.md',
        matchSource: 'like',
      });

      // 当不存在同时包含所有词组的笔记时返回 []
      expect(
        repo.searchNotes({ query: 'Router Memo NonExistentToken', requireAllTerms: true }),
      ).toEqual([]);
    } finally {
      db.close();
    }
  });

  it('默认（未传 requireAllTerms）：FTS5 与 LIKE 降级语义统一为 AND，仅显式 requireAllTerms: false 走 OR-LIKE', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    try {
      const repo = createFtsIndexRepository(db);
      repo.syncRecordsFromSnapshot({
        ...buildEmptyDbData(),
        tasks: [
          {
            id: 'task-both',
            title: 'React 性能优化实战',
            description: '同时包含 React 与性能',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'task-react-only',
            title: 'React 组件拆分',
            description: '仅涉及前端框架',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
          {
            id: 'task-perf-only',
            title: '数据库性能调优',
            description: '仅涉及存储索引',
            status: 'todo',
            isDailyPlan: false,
            timeSpent: 0,
            createdAt: ISO,
            updatedAt: ISO,
          },
        ],
      });
      repo.syncNotesBatch([
        {
          notePath: 'notes/both.md',
          title: 'React 性能清单',
          content: '记录 React 渲染性能优化要点。',
          tags: ['前端'],
        },
        {
          notePath: 'notes/react-only.md',
          title: 'React 路由手册',
          content: '介绍基础路由配置。',
          tags: ['前端'],
        },
        {
          notePath: 'notes/perf-only.md',
          title: '磁盘性能手册',
          content: '介绍 SQLite 写入性能分析。',
          tags: ['存储'],
        },
      ]);

      // 1. 当 FTS5 AND 命中全词文档时，仅返回交集文档，不触发 OR-LIKE 污染
      const exactRecords = repo.searchRecords({ query: 'React 性能' });
      expect(exactRecords.map((r) => r.recordKey)).toEqual(['task:task-both']);
      expect(exactRecords[0]?.matchSource).toBe('fts');

      const exactNotes = repo.searchNotes({ query: 'React 性能' });
      expect(exactNotes.map((n) => n.notePath)).toEqual(['notes/both.md']);
      expect(exactNotes[0]?.matchSource).toBe('fts');

      // 2. 当多词查询在 FTS5 下未命中（如部分词缺失），默认保持严格 AND 不混入单词命中；显式 false 时 FTS5 与降级统一走 OR
      expect(repo.searchNotes({ query: 'React 不存在的词' })).toEqual([]);
      expect(repo.searchRecords({ query: 'React 词' })).toEqual([]);

      const compatNoteHits = repo.searchNotes({ query: 'React 不存在的词', requireAllTerms: false });
      expect(compatNoteHits.length).toBeGreaterThan(0);
      expect(compatNoteHits.every((n) => n.matchSource === 'fts')).toBe(true);
      expect(compatNoteHits.map((n) => n.notePath)).toEqual(
        expect.arrayContaining(['notes/both.md', 'notes/react-only.md']),
      );

      const compatRecordHits = repo.searchRecords({ query: 'React 词', requireAllTerms: false });
      expect(compatRecordHits.length).toBeGreaterThan(0);
      expect(compatRecordHits.every((r) => r.matchSource === 'fts')).toBe(true);
    } finally {
      db.close();
    }
  });

  it('AUD-009: supports requireAllTerms: false OR FTS5, deterministic searchNotes LIKE ordering, and corrupted FTS fallback to v1 source tables / note cache', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    // Create v1 source tables alongside FTS tables (when not already created by ensureSchema)
    db.exec(`
      CREATE TABLE IF NOT EXISTS "journals" (date TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS "tasks" (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS "weeklyReviews" (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS "reflectionLetters" (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
    `);
    try {
      const repo = createFtsIndexRepository(db);
      const taskReact = {
        id: 't-react',
        title: 'React 组件重构',
        description: '前端工作',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: ISO,
        updatedAt: ISO,
      };
      const taskPerf = {
        id: 't-perf',
        title: '数据库性能分析',
        description: '后端工作',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: ISO,
        updatedAt: ISO,
      };
      db.prepare('INSERT INTO "tasks" (seq, payload) VALUES (?, ?)').run(1, JSON.stringify(taskReact));
      db.prepare('INSERT INTO "tasks" (seq, payload) VALUES (?, ?)').run(2, JSON.stringify(taskPerf));

      repo.syncRecordsFromSnapshot({
        ...buildEmptyDbData(),
        tasks: [taskReact as any, taskPerf as any],
      });

      // 1. requireAllTerms: false passes OR to FTS5 MATCH so partial matches return via FTS5
      const orFtsRecords = repo.searchRecords({ query: 'React 性能', requireAllTerms: false });
      expect(orFtsRecords.map((r) => r.recordKey)).toEqual(
        expect.arrayContaining(['task:t-react', 'task:t-perf']),
      );
      expect(orFtsRecords.every((r) => r.matchSource === 'fts')).toBe(true);

      // 2. searchNotes deterministic LIKE ordering (note_path ASC) & requireAllTerms: false FTS OR
      repo.syncNotesBatch([
        { notePath: 'notes/z.md', title: 'Alpha', content: 'Beta uniquesubmatch', tags: [] },
        { notePath: 'notes/a.md', title: 'Beta', content: 'Alpha uniquesubmatch', tags: [] },
      ]);
      const likeNotes = repo.searchNotes({ query: 'ubmat', requireAllTerms: false });
      expect(likeNotes.map((n) => n.notePath)).toEqual(['notes/a.md', 'notes/z.md']);
      expect(likeNotes.every((n) => n.matchSource === 'like')).toBe(true);

      const orFtsNotes = repo.searchNotes({ query: 'Alpha Beta', requireAllTerms: false });
      expect(orFtsNotes.map((n) => n.notePath)).toEqual(
        expect.arrayContaining(['notes/a.md', 'notes/z.md']),
      );
      expect(orFtsNotes.every((n) => n.matchSource === 'fts')).toBe(true);

      // 3. Corrupted fts_records / fts_notes falls back to v1 source tables & noteRawCache without throwing
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const origPrepare = db.prepare.bind(db);
      const corruptSpy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
        if (/\bFROM\s+"?fts_(?:records|notes)"?/i.test(sql) || /\bfts_(?:records|notes)\s+MATCH\b/i.test(sql)) {
          return {
            all: () => {
              throw new Error('SQLITE_CORRUPT_VTAB: malformed inverted index');
            },
          } as unknown as ReturnType<Database.Database['prepare']>;
        }
        return origPrepare(sql);
      });

      try {
        const recoveredRecords = repo.searchRecords({ query: '组件重构 数据库性能', requireAllTerms: false });
        expect(recoveredRecords.map((r) => r.recordKey)).toEqual(
          expect.arrayContaining(['task:t-react', 'task:t-perf']),
        );
        expect(recoveredRecords.every((r) => r.matchSource === 'like')).toBe(true);

        const recoveredNotes = repo.searchNotes({ query: 'Alpha', requireAllTerms: false });
        expect(recoveredNotes.map((n) => n.notePath)).toEqual(['notes/a.md']);
      } finally {
        corruptSpy.mockRestore();
        errorSpy.mockRestore();
      }

      // 4. Stale/empty fts_records shadow table + MATCH SQLITE_CORRUPT_VTAB falls back to searchRecordsFromSourceTables (v1 tables)
      const v1OnlyTask = {
        id: 't-v1-only',
        title: 'V1源表兜底任务',
        description: '仅存在于tasks源表而未写入fts_records',
        status: 'todo',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: ISO,
        updatedAt: ISO,
      };
      db.prepare('INSERT INTO "tasks" (seq, payload) VALUES (?, ?)').run(99, JSON.stringify(v1OnlyTask));
      const vtabSpy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
        if (/\bfts_records\s+MATCH\b/i.test(sql)) {
          return {
            all: () => {
              throw new Error('SQLITE_CORRUPT_VTAB');
            },
          } as unknown as ReturnType<Database.Database['prepare']>;
        }
        return origPrepare(sql);
      });
      const vtabErrorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const v1Hits = repo.searchRecords({ query: 'V1源表兜底任务' });
        expect(v1Hits.map((r) => r.recordKey)).toEqual(['task:t-v1-only']);
        expect(v1Hits[0]?.matchSource).toBe('like');
      } finally {
        vtabSpy.mockRestore();
        vtabErrorSpy.mockRestore();
      }

      // 5. requireAllTerms: false OR-LIKE query '苹果 C' matches 'notes/c-lang.md'
      repo.syncNotesBatch([
        { notePath: 'notes/c-lang.md', title: '语言笔记', content: 'C编程入门与指针内存模型', tags: [] },
      ]);
      const orLikeSingleChar = repo.searchNotes({ query: '苹果 C', requireAllTerms: false });
      expect(orLikeSingleChar.map((n) => n.notePath)).toContain('notes/c-lang.md');
    } finally {
      db.close();
    }
  });

  it('AI-101, AI-160, AI-162: signals fts_records rebuild pending, applies dayStartHour to task dates, and supports noteListFallback beyond 500 cache', async () => {
    const { hasFtsRecordsRebuildPending, clearFtsRecordsRebuildPending } = await import('./schema');
    const legacyDb = new Database(':memory:');
    legacyDb.exec(`
      CREATE TABLE "meta" (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      INSERT INTO "meta" VALUES ('schema_version', '2');
      CREATE VIRTUAL TABLE "fts_records" USING fts5(record_key UNINDEXED, source_type UNINDEXED, record_date UNINDEXED, content_hash UNINDEXED, title, segmented_text);
    `);
    ensureSchema(legacyDb);
    expect(hasFtsRecordsRebuildPending(legacyDb)).toBe(true);
    clearFtsRecordsRebuildPending(legacyDb);
    expect(hasFtsRecordsRebuildPending(legacyDb)).toBe(false);
    legacyDb.close();

    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createFtsIndexRepository(db);

    // AI-160: 01:30 local time with dayStartHour=4 maps to previous logical day
    const localMidnight = new Date(2026, 9, 18, 1, 30, 0);
    repo.syncRecordsFromSnapshot({
      ...buildEmptyDbData(),
      settings: { schedule: { dayStartHour: 4 } } as DBData['settings'],
      tasks: [
        {
          id: 't-late-night',
          title: '深夜任务',
          description: '凌晨一点半创建',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: localMidnight.toISOString(),
          updatedAt: localMidnight.toISOString(),
        } as DBData['tasks'][number],
      ],
    });
    const dateHits = repo.searchRecords({ query: '深夜任务' });
    expect(dateHits[0]?.recordDate).toBe('2026-10-17');

    // AI-162: noteListFallback finds notes beyond 500-entry LRU cache when FTS fails
    const origPrepare = db.prepare.bind(db);
    const spy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (/\bfts_notes\s+MATCH\b/i.test(sql)) {
        return {
          all: () => {
            throw new Error('SQLITE_CORRUPT_VTAB');
          },
        } as unknown as ReturnType<Database.Database['prepare']>;
      }
      return origPrepare(sql);
    });
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const hits = repo.searchNotes({
        query: '超早历史笔记',
        noteListFallback: () => [
          { notePath: 'notes/ancient.md', title: '远古笔记', content: '超早历史笔记内容', tags: ['历史'] },
        ],
      });
      expect(hits.map((h) => h.notePath)).toEqual(['notes/ancient.md']);
      expect(hits[0]?.matchSource).toBe('like');

      // AI-098: two-phase sync skips segmentForFtsIndex on unchanged records & notes
      const segMod = await import('./zhSegmenter');
      const segSpy = vi.spyOn(segMod, 'segmentForFtsIndex');
      try {
        repo.syncNotesBatch([{ notePath: 'notes/skip.md', title: '跳过分词', content: '未变化内容', tags: ['tag'] }]);
        expect(segSpy).toHaveBeenCalled();
        segSpy.mockClear();

        const unchangedRec = repo.syncRecordsFromSnapshot({
          ...buildEmptyDbData(),
          settings: { schedule: { dayStartHour: 4 } } as DBData['settings'],
          tasks: [
            {
              id: 't-late-night',
              title: '深夜任务',
              description: '凌晨一点半创建',
              status: 'todo',
              isDailyPlan: false,
              timeSpent: 0,
              createdAt: localMidnight.toISOString(),
              updatedAt: localMidnight.toISOString(),
            } as DBData['tasks'][number],
          ],
        });
        expect(unchangedRec.skipped).toBe(1);
        expect(unchangedRec.updated).toBe(0);
        expect(segSpy).not.toHaveBeenCalled();

        const unchangedNote = repo.upsertNoteIndex({
          notePath: 'notes/skip.md',
          title: '跳过分词',
          content: '未变化内容',
          tags: ['tag'],
        });
        expect(unchangedNote.action).toBe('skipped');
        expect(segSpy).not.toHaveBeenCalled();
      } finally {
        segSpy.mockRestore();
      }
    } finally {
      spy.mockRestore();
      errSpy.mockRestore();
      db.close();
    }
  });

  it('A-SV-04 / A-SV-06 / A-SV-07: lazy-prepares statements on empty DB, aligns uppercase boolean words across FTS/LIKE, and prefers noteListFallback even when ftsFailed=false', () => {
    // A-SV-04: creating repository on an empty DB without FTS tables must not throw
    const bareDb = new Database(':memory:');
    const bareRepo = createFtsIndexRepository(bareDb);
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(bareRepo.searchRecords({ query: '高数' })).toEqual([]);
    expect(
      bareRepo.searchNotes({
        query: '远古笔记',
        noteListFallback: () => [
          { notePath: 'notes/bare.md', title: '远古笔记', content: '缺失FTS表仍可兜底命中', tags: [] },
        ],
      }).map((h) => h.notePath),
    ).toEqual(['notes/bare.md']);
    bareDb.close();

    // A-SV-06: uppercase AND/OR/NOT/NEAR treated as literal lowercase words consistently in both FTS and LIKE
    const db = new Database(':memory:');
    ensureSchema(db);
    const repo = createFtsIndexRepository(db);
    repo.syncNotesBatch([
      { notePath: 'notes/math.md', title: '高数复习', content: '复习高数洛必达法则', tags: [] },
      { notePath: 'notes/logic.md', title: '逻辑笔记', content: 'fish and chips logic', tags: [] },
    ]);
    // Without literal 'and' in math.md, both FTS and LIKE (forced failure) return [] for requireAllTerms=true
    expect(repo.searchNotes({ query: '高数 AND 洛必达' })).toEqual([]);
    const origPrepare = db.prepare.bind(db);
    const ftsFailSpy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
      if (/\bfts_notes\s+MATCH\b/i.test(sql)) {
        return {
          all: () => {
            throw new Error('SQLITE_CORRUPT_VTAB');
          },
        } as unknown as ReturnType<Database.Database['prepare']>;
      }
      return origPrepare(sql);
    });
    expect(repo.searchNotes({ query: '高数 AND 洛必达' })).toEqual([]);
    expect(repo.searchNotes({ query: 'fish AND chips' }).map((h) => h.notePath)).toEqual(['notes/logic.md']);
    ftsFailSpy.mockRestore();

    // A-SV-07: when ftsFailed=false and LIKE returns 0 hits, activeListFallback is still queried
    repo.setNoteListFallback(() => [
      { notePath: 'notes/beyond-500.md', title: '超缓存笔记', content: '仅存在于全量枚举回退源', tags: ['回退'] },
    ]);
    const listHits = repo.searchNotes({ query: '全量枚举回退源' });
    expect(listHits.map((h) => h.notePath)).toEqual(['notes/beyond-500.md']);
    errSpy.mockRestore();
    db.close();
  });

  it('matches weeklyReview and reflectionLetter by overlapping date range in FTS and source-table fallback (TM-39)', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    try {
      const repo = createFtsIndexRepository(db);
      const review = {
        id: 'wr-range-1',
        startDate: '2026-04-06',
        endDate: '2026-04-12',
        content: '本周深度复盘区间检索测试',
        createdAt: ISO,
        updatedAt: ISO,
      };
      const letter = {
        id: 'rl-range-1',
        weekStart: '2026-04-06',
        weekEnd: '2026-04-12',
        encouragement: '本周回顾信区间检索测试',
        createdAt: ISO,
        updatedAt: ISO,
      };

      repo.syncRecordsFromSnapshot({
        ...buildEmptyDbData(),
        weeklyReviews: [review as any],
        reflectionLetters: [letter as any],
      });

      // Querying only the tail end of the week (2026-04-10 ~ 2026-04-12) must still hit both records
      const overlapHits = repo.searchRecords({
        query: '区间检索测试',
        startDate: '2026-04-10',
        endDate: '2026-04-12',
      });
      expect(overlapHits.map((h) => h.recordKey)).toEqual(
        expect.arrayContaining(['weeklyReview:wr-range-1', 'reflectionLetter:rl-range-1']),
      );

      // Non-overlapping later or earlier ranges must NOT match
      expect(
        repo.searchRecords({ query: '区间检索测试', startDate: '2026-04-13', endDate: '2026-04-19' }),
      ).toEqual([]);
      expect(
        repo.searchRecords({ query: '区间检索测试', startDate: '2026-04-01', endDate: '2026-04-05' }),
      ).toEqual([]);

      // Also verify source-table fallback when FTS MATCH fails
      db.prepare('INSERT INTO "weeklyReviews" (seq, payload) VALUES (?, ?)').run(1, JSON.stringify(review));
      db.prepare('INSERT INTO "reflectionLetters" (seq, payload) VALUES (?, ?)').run(1, JSON.stringify(letter));
      const origPrepare = db.prepare.bind(db);
      const failSpy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
        if (/\bfts_records\s+MATCH\b/i.test(sql)) {
          return {
            all: () => {
              throw new Error('SQLITE_CORRUPT_VTAB');
            },
          } as unknown as ReturnType<Database.Database['prepare']>;
        }
        return origPrepare(sql);
      });
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const fallbackHits = repo.searchRecords({
          query: '区间检索测试',
          startDate: '2026-04-11',
          endDate: '2026-04-15',
        });
        expect(fallbackHits.map((h) => h.recordKey)).toEqual(
          expect.arrayContaining(['weeklyReview:wr-range-1', 'reflectionLetter:rl-range-1']),
        );
      } finally {
        failSpy.mockRestore();
        errSpy.mockRestore();
      }
    } finally {
      db.close();
    }
  });

  it('indexes multi-day range/progress task endDate spans across FTS5 and source fallback and prunes orphan fts_record_ranges rows', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    try {
      const repo = createFtsIndexRepository(db);
      const rangeTask = {
        id: 'task-range-span',
        title: '跨周系统架构重构计划',
        description: '从月初持续到月末的区间任务',
        status: 'todo' as const,
        dateMode: 'range' as const,
        startDate: '2026-12-01',
        endDate: '2026-12-31',
        planDate: '2026-12-01',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: ISO,
        updatedAt: ISO,
      };
      const progressTask = {
        id: 'task-progress-span',
        title: '刷完算法题单 100 道',
        description: '进度型任务跨月检索',
        status: 'todo' as const,
        dateMode: 'progress' as const,
        startDate: '2026-12-02',
        endDate: '2026-12-28',
        planDate: '2026-12-02',
        isDailyPlan: false,
        timeSpent: 0,
        createdAt: ISO,
        updatedAt: ISO,
      };

      const firstSync = repo.syncRecordsFromSnapshot({
        ...buildEmptyDbData(),
        tasks: [rangeTask, progressTask],
      });
      expect(firstSync).toEqual({ inserted: 2, updated: 0, skipped: 0, deleted: 0 });

      // Mid-month window (2026-12-15 ~ 2026-12-20) must hit both span tasks
      const midRangeHits = repo.searchRecords({
        query: '系统架构重构',
        startDate: '2026-12-15',
        endDate: '2026-12-20',
      });
      expect(midRangeHits.map((h) => h.recordKey)).toEqual(['task:task-range-span']);

      const midProgressHits = repo.searchRecords({
        query: '算法题单',
        startDate: '2026-12-15',
        endDate: '2026-12-20',
      });
      expect(midProgressHits.map((h) => h.recordKey)).toEqual(['task:task-progress-span']);

      // Extending endDate must update fts_record_ranges and register as updated
      const extendedSync = repo.syncRecordsFromSnapshot({
        ...buildEmptyDbData(),
        tasks: [{ ...rangeTask, endDate: '2027-01-15' }, progressTask],
      });
      expect(extendedSync.updated).toBe(1);
      expect(
        repo.searchRecords({
          query: '系统架构重构',
          startDate: '2027-01-10',
          endDate: '2027-01-12',
        }).map((h) => h.recordKey),
      ).toEqual(['task:task-range-span']);

      // Orphan fts_record_ranges row (not in fts_records) must be pruned on sync
      db.prepare(
        `INSERT INTO "fts_record_ranges" (record_key, source_type, record_date, record_end_date)
         VALUES ('task:orphan-ghost', 'task', '2026-12-01', '2026-12-31')`,
      ).run();
      repo.syncRecordsFromSnapshot(
        {
          ...buildEmptyDbData(),
          tasks: [{ ...rangeTask, deletedAt: ISO }, progressTask],
        },
        { collections: new Set(['tasks']) },
      );

      const remainingRanges = db
        .prepare('SELECT record_key FROM "fts_record_ranges" ORDER BY record_key')
        .all() as Array<{ record_key: string }>;
      expect(remainingRanges.map((r) => r.record_key)).toEqual(['task:task-progress-span']);

      // Source-table fallback must also honor range/progress task endDate
      db.prepare('INSERT INTO "tasks" (seq, ext_id, payload) VALUES (?, ?, ?)').run(
        1,
        progressTask.id,
        JSON.stringify(progressTask),
      );
      const origPrepare = db.prepare.bind(db);
      const failSpy = vi.spyOn(db, 'prepare').mockImplementation((sql: string) => {
        if (/\bfts_records\s+MATCH\b/i.test(sql)) {
          return {
            all: () => {
              throw new Error('SQLITE_CORRUPT_VTAB');
            },
          } as unknown as ReturnType<Database.Database['prepare']>;
        }
        return origPrepare(sql);
      });
      const errSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      try {
        const fallbackHits = repo.searchRecords({
          query: '算法题单',
          startDate: '2026-12-20',
          endDate: '2026-12-25',
        });
        expect(fallbackHits.map((h) => h.recordKey)).toEqual(['task:task-progress-span']);
      } finally {
        failSpy.mockRestore();
        errSpy.mockRestore();
      }
    } finally {
      db.close();
    }
  });

  it('AUD-004: full syncRecordsFromSnapshot removes orphan fts_record_ranges rows absent from fts_records', () => {
    const db = new Database(':memory:');
    ensureSchema(db);
    try {
      const repo = createFtsIndexRepository(db);
      db.prepare(`
        CREATE TABLE IF NOT EXISTS "fts_record_ranges" (
          record_key TEXT PRIMARY KEY,
          source_type TEXT NOT NULL,
          record_date TEXT NOT NULL,
          record_end_date TEXT NOT NULL
        )
      `).run();
      db.prepare(
        'INSERT INTO "fts_record_ranges" (record_key, source_type, record_date, record_end_date) VALUES (?, ?, ?, ?)',
      ).run('weeklyReview:orphan-1', 'weeklyReview', '2026-04-01', '2026-04-07');
      repo.syncRecordsFromSnapshot(buildEmptyDbData());
      const orphans = db
        .prepare('SELECT record_key FROM "fts_record_ranges" WHERE record_key = ?')
        .all('weeklyReview:orphan-1');
      expect(orphans).toEqual([]);
    } finally {
      db.close();
    }
  });
});

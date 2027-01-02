// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { DBData } from '../../src/types';
import { createAgentMemoryRepository } from '../storage/agentMemoryRepository';
import { SqliteStore } from '../storage/sqliteStore';
import { DryRunBlockedError, executeDryRunPreview, runDryRunPreview } from './dryRunPlanner';

const NOW_ISO = '2026-12-18T09:30:00.000Z';

const createSeedDb = (): DBData => ({
  tasks: [
    {
      id: 'task-1',
      title: '整理期末复习大纲',
      description: '线性代数重点章节',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      planDate: '2026-12-18',
      startDate: '2026-12-18',
      dateMode: 'single',
      isDailyPlan: true,
      estimatedTime: 60,
      timeSpent: 0,
      createdAt: '2026-12-17T08:00:00.000Z',
      updatedAt: '2026-12-18T08:00:00.000Z',
    },
    {
      id: 'task-2',
      title: '核对实验报告格式',
      status: 'todo',
      scene: 'study',
      quadrant: 'q2',
      planDate: '2026-12-18',
      startDate: '2026-12-18',
      dateMode: 'single',
      isDailyPlan: false,
      timeSpent: 0,
      createdAt: '2026-12-17T09:00:00.000Z',
      updatedAt: '2026-12-18T08:15:00.000Z',
    },
  ],
  habits: [],
  habitRecords: [],
  focusLogs: [],
  countdowns: [],
  journals: {
    '2026-12-18': {
      date: '2026-12-18',
      lifeLog: '上午先梳理数学框架。',
      showInLibrary: true,
      updatedAt: '2026-12-18T08:30:00.000Z',
    },
  },
  dailyStats: [],
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [],
  sleepRecords: [],
  dietRecords: [],
  waterRecords: [],
});

const tempDirs: string[] = [];

const makeTempNotesRoot = async (): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-dryrun-test-notes-'));
  tempDirs.push(dir);
  await fs.mkdir(path.join(dir, 'study'), { recursive: true });
  await fs.writeFile(
    path.join(dir, 'study', 'plan.md'),
    '# 学习计划\n\n第一阶段：完成高数复习。\n',
    'utf8',
  );
  await fs.mkdir(path.join(dir, '.lifemanager'), { recursive: true });
  await fs.writeFile(
    path.join(dir, '.lifemanager', 'note-meta.json'),
    JSON.stringify({ version: 1, docs: { 'study/plan.md': { tags: ['math'], starred: true } } }, null, 2),
    'utf8',
  );
  return dir;
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true });
    }
  }
});

describe('dryRunPlanner', () => {
  it('previews task.create (R1) with exact field diffs and zero mutation on real DBData', async () => {
    const liveDb = createSeedDb();
    const beforeSnapshotJson = JSON.stringify(liveDb);

    let seq = 0;
    const diffSummary = await executeDryRunPreview({
      toolName: 'task.create',
      args: {
        title: '补充英语听力练习',
        planDate: '2026-12-19',
        quadrant: 'q2',
        scene: 'study',
        isDailyPlan: true,
        estimatedTime: 45,
      },
      getSnapshot: () => liveDb,
      nowIso: NOW_ISO,
      createId: () => `dry-task-${++seq}`,
    });

    expect(diffSummary.dryRun).toBe(true);
    expect(diffSummary.toolName).toBe('task.create');
    expect(diffSummary.riskLevel).toBe('R1');
    expect(diffSummary.willRequireLease).toBe(true);
    expect(diffSummary.summary.startsWith('【预演·未落盘】')).toBe(true);
    expect(diffSummary.summary).not.toContain('已创建');
    expect(diffSummary.summary).toContain('将创建');
    expect(diffSummary.affectedCollections).toEqual(['tasks']);
    expect(diffSummary.affectedPaths).toEqual([]);
    expect(diffSummary.diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collection: 'tasks',
          entityId: 'dry-task-1',
          changeType: 'added',
          before: null,
          after: expect.objectContaining({
            id: 'dry-task-1',
            title: '补充英语听力练习',
            planDate: '2026-12-19',
          }),
        }),
      ]),
    );
    expect(JSON.stringify(liveDb)).toBe(beforeSnapshotJson);
  });

  it('previews tasks.batch_reschedule (R2) with field-level before/after diffs for every task and zero DB mutation', async () => {
    const liveDb = createSeedDb();
    const beforeSnapshotJson = JSON.stringify(liveDb);

    const diffSummary = await executeDryRunPreview({
      toolName: 'tasks.batch_reschedule',
      args: {
        items: [
          { taskId: 'task-1', planDate: '2026-12-20', startTime: '09:00', endTime: '10:30' },
          { taskId: 'task-2', planDate: '2026-12-21' },
        ],
      },
      getSnapshot: () => liveDb,
      nowIso: NOW_ISO,
    });

    expect(diffSummary.dryRun).toBe(true);
    expect(diffSummary.riskLevel).toBe('R2');
    expect(diffSummary.willRequireLease).toBe(true);
    expect(diffSummary.affectedCollections).toEqual(['tasks']);
    expect(diffSummary.diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collection: 'tasks',
          entityId: 'task-1',
          field: 'planDate',
          changeType: 'modified',
          before: '2026-12-18',
          after: '2026-12-20',
        }),
        expect.objectContaining({
          collection: 'tasks',
          entityId: 'task-1',
          field: 'startTime',
          changeType: 'added',
          before: undefined,
          after: '09:00',
        }),
        expect.objectContaining({
          collection: 'tasks',
          entityId: 'task-2',
          field: 'planDate',
          changeType: 'modified',
          before: '2026-12-18',
          after: '2026-12-21',
        }),
      ]),
    );
    expect(JSON.stringify(liveDb)).toBe(beforeSnapshotJson);
  });

  it('previews journal.replaceDay (R2) with before/after lifeLog diff and zero DB mutation', async () => {
    const liveDb = createSeedDb();
    const beforeSnapshotJson = JSON.stringify(liveDb);

    const diffSummary = await executeDryRunPreview({
      toolName: 'journal.replaceDay',
      args: {
        date: '2026-12-18',
        content: '全天专注数学与实验报告，晚上复盘总结。',
      },
      getSnapshot: () => liveDb,
      nowIso: NOW_ISO,
    });

    expect(diffSummary.dryRun).toBe(true);
    expect(diffSummary.riskLevel).toBe('R2');
    expect(diffSummary.willRequireLease).toBe(true);
    expect(diffSummary.affectedCollections).toEqual(['journals']);
    expect(diffSummary.diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collection: 'journals',
          entityId: '2026-12-18',
          field: 'lifeLog',
          changeType: 'modified',
          before: '上午先梳理数学框架。',
          after: '全天专注数学与实验报告，晚上复盘总结。',
        }),
      ]),
    );
    expect(JSON.stringify(liveDb)).toBe(beforeSnapshotJson);
  });

  it('previews notes.update_note (R2) inside sandboxed notes clone with byte-identical real files on disk', async () => {
    const notesRoot = await makeTempNotesRoot();
    const targetFile = path.join(notesRoot, 'study', 'plan.md');
    const beforeDiskBytes = await fs.readFile(targetFile);
    const liveDb = createSeedDb();

    const diffSummary = await executeDryRunPreview({
      toolName: 'notes.update_note',
      args: {
        relativePath: 'study/plan.md',
        searchReplace: {
          oldText: '第一阶段：完成高数复习。',
          newText: '第一阶段：完成高数与线代全部真题演练。',
        },
      },
      getSnapshot: () => liveDb,
      getNotesRoot: () => notesRoot,
      nowIso: NOW_ISO,
    });

    expect(diffSummary.dryRun).toBe(true);
    expect(diffSummary.riskLevel).toBe('R2');
    expect(diffSummary.willRequireLease).toBe(true);
    expect(diffSummary.affectedCollections).toContain('notes');
    expect(diffSummary.affectedPaths).toEqual(['study/plan.md']);
    expect(diffSummary.diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collection: 'notes',
          path: 'study/plan.md',
          changeType: 'modified',
          before: '# 学习计划\n\n第一阶段：完成高数复习。\n',
          after: '# 学习计划\n\n第一阶段：完成高数与线代全部真题演练。\n',
        }),
      ]),
    );

    const afterDiskBytes = await fs.readFile(targetFile);
    expect(afterDiskBytes.equals(beforeDiskBytes)).toBe(true);
  });

  it('reports R0 read-only tools with willRequireLease=false and blocks R3 forbidden tools', async () => {
    const liveDb = createSeedDb();
    const readSummary = await executeDryRunPreview({
      toolName: 'context.get_daily_snapshot',
      args: { date: '2026-12-18' },
      getSnapshot: () => liveDb,
      nowIso: NOW_ISO,
    });

    expect(readSummary.riskLevel).toBe('R0');
    expect(readSummary.willRequireLease).toBe(false);
    expect(readSummary.diffs).toEqual([]);

    await expect(
      executeDryRunPreview({
        toolName: 'system.clear_all',
        args: {},
        getSnapshot: () => liveDb,
        nowIso: NOW_ISO,
      }),
    ).rejects.toBeInstanceOf(DryRunBlockedError);

    const r3Outcome = await runDryRunPreview({
      toolName: 'task.create',
      args: { title: '危险操作', hardDelete: true },
      getSnapshot: () => liveDb,
      nowIso: NOW_ISO,
    });
    expect(r3Outcome.ok).toBe(false);
    expect(r3Outcome.riskLevel).toBe('R3');
    expect(r3Outcome.errorCode).toBe('tier_c_forbidden');
  });

  it('skips notes sandbox cloning for non-notes tools and ignores .git, node_modules, and binary files for notes previews', async () => {
    const liveDb = createSeedDb();
    const getNotesRootSpy = vi.fn(() => {
      throw new Error('getNotesRoot should not be called for task.create');
    });

    const taskDiff = await executeDryRunPreview({
      toolName: 'task.create',
      args: { title: '纯数据库任务预演', planDate: '2026-12-19' },
      getSnapshot: () => liveDb,
      getNotesRoot: getNotesRootSpy,
      nowIso: NOW_ISO,
    });
    expect(taskDiff.affectedCollections).toEqual(['tasks']);
    expect(getNotesRootSpy).not.toHaveBeenCalled();

    const notesRoot = await makeTempNotesRoot();
    await fs.mkdir(path.join(notesRoot, '.git'), { recursive: true });
    await fs.writeFile(path.join(notesRoot, '.git', 'HEAD'), 'ref: refs/heads/main\n', 'utf8');
    await fs.mkdir(path.join(notesRoot, 'node_modules', 'pkg'), { recursive: true });
    await fs.writeFile(path.join(notesRoot, 'node_modules', 'pkg', 'index.js'), 'export {};\n', 'utf8');
    await fs.writeFile(path.join(notesRoot, 'photo.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0xff]));

    const notesDiff = await executeDryRunPreview({
      toolName: 'notes.update_note',
      args: {
        relativePath: 'study/plan.md',
        searchReplace: {
          oldText: '第一阶段：完成高数复习。',
          newText: '第一阶段：完成高数强化训练。',
        },
      },
      getSnapshot: () => liveDb,
      getNotesRoot: () => notesRoot,
      nowIso: NOW_ISO,
    });
    expect(notesDiff.affectedPaths).toEqual(['study/plan.md']);
    expect(notesDiff.diffs.every((d) => !d.path?.includes('.git') && !d.path?.includes('node_modules') && !d.path?.endsWith('.png'))).toBe(true);
  });

  it('supports focus.get_live_snapshot, focus.start, and memory.save_fact in default runDryRunPreview without mutating live SQLite DB', async () => {
    const liveDb = createSeedDb();

    // 1. focus.get_live_snapshot (R0) succeeds with headless in-memory focus runtime
    const liveFocusRes = await runDryRunPreview({
      toolName: 'focus.get_live_snapshot',
      args: {},
      getSnapshot: () => liveDb,
      nowIso: NOW_ISO,
    });
    expect(liveFocusRes.ok).toBe(true);
    expect(liveFocusRes.riskLevel).toBe('R0');
    expect(liveFocusRes.dryRunSummary?.willRequireLease).toBe(false);
    expect(liveFocusRes.outcome.kind).toBe('ok');
    if (liveFocusRes.outcome.kind === 'ok') {
      expect(liveFocusRes.outcome.data).toMatchObject({
        available: true,
        snapshot: expect.objectContaining({ status: 'idle' }),
      });
    }

    // 2. focus.start (R1) succeeds in sandbox focus runtime without leaking timers
    const focusStartRes = await runDryRunPreview({
      toolName: 'focus.start',
      args: {
        mode: 'pomodoro',
        customMinutes: 25,
        selection: { type: 'custom', label: '数学刷题' },
      },
      getSnapshot: () => liveDb,
      nowIso: NOW_ISO,
    });
    expect(focusStartRes.ok).toBe(true);
    expect(focusStartRes.riskLevel).toBe('R1');
    expect(focusStartRes.dryRunSummary?.willRequireLease).toBe(true);
    expect(focusStartRes.dryRunSummary?.summary).toContain('【预演·未落盘】');
    expect(focusStartRes.dryRunSummary?.summary).toContain('将启动');

    // 3. memory.save_fact (R1) succeeds with empty default in-memory memoryRepo
    const emptyMemRes = await runDryRunPreview({
      toolName: 'memory.save_fact',
      args: {
        domain: 'study',
        title: '早上背单词效率高',
        content: '用户通常在早上 8 点到 9 点记忆英语词汇效果最好。',
        importance: 7,
      },
      getSnapshot: () => liveDb,
      nowIso: NOW_ISO,
    });
    expect(emptyMemRes.ok).toBe(true);
    expect(emptyMemRes.riskLevel).toBe('R1');
    expect(emptyMemRes.dryRunSummary?.affectedCollections).toContain('memoryItems');
    expect(emptyMemRes.dryRunSummary?.diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collection: 'memoryItems',
          changeType: 'added',
          after: expect.objectContaining({ title: '早上背单词效率高' }),
        }),
      ]),
    );

    // 4. memory.save_fact + memory.search against cloned live SQLite DB leaves live DB untouched
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-dryrun-mem-'));
    tempDirs.push(tmpDir);
    const store = SqliteStore.open(path.join(tmpDir, 'lifemanager.db'));
    try {
      const liveRepo = createAgentMemoryRepository(store.getDatabase());
      liveRepo.addMemoryItem({
        id: 'live-mem-1',
        memoryType: 'semantic',
        domain: 'diet',
        title: '不喝冰美式',
        content: '用户喝冰咖啡容易胃不舒服，平时偏好热美式。',
      });

      const clonedSaveRes = await runDryRunPreview({
        toolName: 'memory.save_fact',
        args: {
          domain: 'sleep',
          title: '十一点前准备睡觉',
          content: '用户希望工作日 23:00 前放下手机进入睡前放松。',
        },
        getSnapshot: () => liveDb,
        getSqliteDatabase: () => store.getDatabase(),
        nowIso: NOW_ISO,
      });
      expect(clonedSaveRes.ok).toBe(true);
      expect(clonedSaveRes.dryRunSummary?.affectedCollections).toContain('memoryItems');
      // Real SQLite DB must still contain ONLY live-mem-1
      const allLiveItems = liveRepo.searchMemories({
        limit: 50,
        includeArchived: true,
        includeInvalidated: true,
        includeLocalOnly: true,
        includeExcluded: true,
      });
      expect(allLiveItems.map((item) => item.id)).toEqual(['live-mem-1']);

      // And memory.search in dry-run sees the cloned live-mem-1!
      const searchRes = await runDryRunPreview({
        toolName: 'memory.search',
        args: { query: '冰咖啡' },
        getSnapshot: () => liveDb,
        getSqliteDatabase: () => store.getDatabase(),
        nowIso: NOW_ISO,
      });
      expect(searchRes.ok).toBe(true);
      expect(searchRes.riskLevel).toBe('R0');
      if (searchRes.outcome.kind === 'ok') {
        expect(JSON.stringify(searchRes.outcome.data)).toContain('不喝冰美式');
      }
    } finally {
      store.close();
    }
  });

  it('EXT-13: hydrates sandboxFocusRuntime from live running/paused focus snapshot for pause/resume/stop/start dry-run', async () => {
    const liveDb = createSeedDb();
    const runningSnapshot = {
      status: 'running' as const,
      mode: 'pomodoro' as const,
      customMinutes: 25,
      selection: { type: 'custom' as const, label: '写设计文档' },
      hasStarted: true,
      isActive: true,
      timeSeconds: 1200,
      initialTimeSeconds: 1500,
      elapsedMs: 300_000,
      startedAtMs: Date.parse('2026-12-18T09:55:00.000Z'),
      startedDate: '2026-12-18',
      startedTime: '09:55',
      displayTime: '20:00',
      statusLabel: '专注中' as const,
      modeStatusLabel: '番茄钟 · 专注中',
      progressPercent: 20,
      completedAtMs: null,
      lastEvent: 'started' as const,
      cycle: null,
      cumulativeFocusMs: 300_000,
    };

    // 1. focus.pause during live running succeeds and reports focusSession diff
    const pauseRes = await runDryRunPreview({
      toolName: 'focus.pause',
      args: {},
      getSnapshot: () => liveDb,
      getLiveFocusSnapshot: () => runningSnapshot,
      nowIso: NOW_ISO,
    });
    expect(pauseRes.ok).toBe(true);
    expect(pauseRes.dryRunSummary?.affectedCollections).toContain('focusSession');
    expect(pauseRes.dryRunSummary?.diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collection: 'focusSession',
          before: expect.objectContaining({ status: 'running' }),
          after: expect.objectContaining({ status: 'paused' }),
        }),
      ]),
    );
    // Live snapshot object was NOT mutated
    expect(runningSnapshot.status).toBe('running');

    // 2. focus.start during live running is blocked with conflict instead of falsely succeeding
    const startConflictRes = await runDryRunPreview({
      toolName: 'focus.start',
      args: { mode: 'pomodoro', customMinutes: 25, selection: { type: 'custom', label: '新任务' } },
      getSnapshot: () => liveDb,
      getLiveFocusSnapshot: () => runningSnapshot,
      nowIso: NOW_ISO,
    });
    expect(startConflictRes.ok).toBe(false);
    expect(startConflictRes.errorCode).toBe('conflict');

    // 3. focus.stop (save: true) during live running succeeds and diffs both focusSession and focusLogs
    const stopRes = await runDryRunPreview({
      toolName: 'focus.stop',
      args: { save: true },
      getSnapshot: () => liveDb,
      getLiveFocusSnapshot: () => runningSnapshot,
      nowIso: NOW_ISO,
    });
    expect(stopRes.ok).toBe(true);
    expect(stopRes.dryRunSummary?.affectedCollections).toEqual(
      expect.arrayContaining(['focusLogs', 'focusSession']),
    );
    expect(liveDb.focusLogs).toHaveLength(0);

    // 4. focus.resume during live paused succeeds and transitions paused -> running
    const pausedSnapshot = {
      ...runningSnapshot,
      status: 'paused' as const,
      isActive: false,
      statusLabel: '暂停中' as const,
      modeStatusLabel: '番茄钟 · 暂停中',
      lastEvent: 'paused' as const,
    };
    const resumeRes = await runDryRunPreview({
      toolName: 'focus.resume',
      args: {},
      getSnapshot: () => liveDb,
      getLiveFocusSnapshot: () => pausedSnapshot,
      nowIso: NOW_ISO,
    });
    expect(resumeRes.ok).toBe(true);
    expect(resumeRes.dryRunSummary?.affectedCollections).toContain('focusSession');
    expect(resumeRes.dryRunSummary?.diffs).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          collection: 'focusSession',
          before: expect.objectContaining({ status: 'paused' }),
          after: expect.objectContaining({ status: 'running' }),
        }),
      ]),
    );
  });

  it('AUD-006: enforces allowLocalRecordsRead and notesReadOnly in dry-run preview and redacts before diffs', async () => {
    const baseDb = createSeedDb();
    const restrictedDb: DBData = {
      ...baseDb,
      settings: {
        ...baseDb.settings,
        ai: {
          ...(baseDb.settings?.ai ?? {}),
          allowLocalRecordsRead: false,
          notesReadOnly: true,
        },
      } as DBData['settings'],
      tasks: [
        {
          id: 'secret-t1',
          title: '私密任务原文',
          status: 'todo',
          isDailyPlan: false,
          timeSpent: 0,
          createdAt: NOW_ISO,
          updatedAt: NOW_ISO,
        },
      ],
    };

    const readRes = await runDryRunPreview({
      toolName: 'notes.read',
      args: { path: 'secret.md' },
      getSnapshot: () => restrictedDb,
      nowIso: NOW_ISO,
    });
    expect(readRes.ok).toBe(false);
    expect(readRes.errorCode).toBe('permission_denied');

    const noteWriteRes = await runDryRunPreview({
      toolName: 'notes.create_note',
      args: { path: 'new.md', content: 'x' },
      getSnapshot: () => restrictedDb,
      nowIso: NOW_ISO,
    });
    expect(noteWriteRes.ok).toBe(false);
    expect(noteWriteRes.errorCode).toBe('permission_denied');

    const taskUpdateRes = await runDryRunPreview({
      toolName: 'task.updateFields',
      args: { taskId: 'secret-t1', changes: { title: '新标题' } },
      getSnapshot: () => restrictedDb,
      nowIso: NOW_ISO,
    });
    expect(taskUpdateRes.ok).toBe(true);
    const serializedDiffs = JSON.stringify(taskUpdateRes.dryRunSummary?.diffs ?? []);
    expect(serializedDiffs).not.toContain('私密任务原文');
    expect(serializedDiffs).not.toContain('新标题');
    expect(serializedDiffs).toContain('[已受隐私策略隐藏]');
    expect(taskUpdateRes.dryRunSummary?.summary).toContain('详细内容受隐私策略隐藏');
    expect(taskUpdateRes.dryRunSummary?.summary).not.toContain('新标题');
    expect(taskUpdateRes.dryRunSummary?.summary).not.toContain('私密任务原文');
  });

  it('RW-06: registers summary tools (without disk export) and forwards checkFocusLockGate in default dry-run toolBus', async () => {
    const liveDb = createSeedDb();
    const summaryPayloadRes = await runDryRunPreview({
      toolName: 'summary.get_export_payload',
      args: { template: 'daily', date: '2026-12-20' },
      getSnapshot: () => liveDb,
      nowIso: NOW_ISO,
    });
    expect(summaryPayloadRes.ok).toBe(true);
    expect(summaryPayloadRes.riskLevel).toBe('R0');

    const summaryExportRes = await runDryRunPreview({
      toolName: 'summary.export_image',
      args: { template: 'daily', date: '2026-12-20' },
      getSnapshot: () => liveDb,
      nowIso: NOW_ISO,
    });
    expect(summaryExportRes.ok).toBe(false);
    expect(summaryExportRes.outcome.kind).toBe('blocked');

    const runningSnapshot = {
      status: 'running' as const,
      mode: 'pomodoro' as const,
      customMinutes: 25,
      selection: { type: 'custom' as const, label: '锁屏预演专注' },
      hasStarted: true,
      isActive: true,
      timeSeconds: 1200,
      initialTimeSeconds: 1500,
      elapsedMs: 300_000,
      startedAtMs: Date.parse(NOW_ISO) - 300_000,
      startedDate: '2026-12-20',
      startedTime: '09:55',
      displayTime: '20:00',
      statusLabel: '专注中' as const,
      modeStatusLabel: '番茄钟 · 专注中',
      progressPercent: 20,
      completedAtMs: null,
      lastEvent: 'started' as const,
      cycle: null,
      cumulativeFocusMs: 300_000,
    };

    const lockedStopRes = await runDryRunPreview({
      toolName: 'focus.stop',
      args: { save: true },
      getSnapshot: () => liveDb,
      getLiveFocusSnapshot: () => runningSnapshot,
      checkFocusLockGate: () => ({
        allowed: false,
        mode: 'offscreen',
        reason: '离屏锁屏期间禁止预演停止专注',
      }),
      nowIso: NOW_ISO,
    });
    expect(lockedStopRes.ok).toBe(false);
    expect(lockedStopRes.errorCode).toBe('permission_denied');
    expect(lockedStopRes.errorMessage).toContain('离屏锁屏期间禁止预演停止专注');
  });

  it('R2-5-07: skips .lifemanager/undo-snapshots when cloning sandbox while preserving note-meta.json, trash, and ordinary undo-snapshots dirs', async () => {
    const notesRoot = await makeTempNotesRoot();
    await fs.mkdir(path.join(notesRoot, '.lifemanager', 'undo-snapshots', 'b1'), { recursive: true });
    await fs.writeFile(path.join(notesRoot, '.lifemanager', 'undo-snapshots', 'b1', 'snap.md'), 'old snap', 'utf8');
    await fs.mkdir(path.join(notesRoot, '.lifemanager', 'trash'), { recursive: true });
    await fs.writeFile(path.join(notesRoot, '.lifemanager', 'trash', 'trashed.md'), 'trash note', 'utf8');
    await fs.mkdir(path.join(notesRoot, 'undo-snapshots'), { recursive: true });
    await fs.writeFile(path.join(notesRoot, 'undo-snapshots', 'keep.md'), 'user normal note', 'utf8');

    const copiedSources: string[] = [];
    const origCopyFile = fs.copyFile.bind(fs);
    const copySpy = vi.spyOn(fs, 'copyFile').mockImplementation(async (src, dest, mode) => {
      copiedSources.push(path.relative(notesRoot, String(src)).split(path.sep).join('/'));
      return origCopyFile(src, dest, mode);
    });

    try {
      const liveDb = createSeedDb();
      const diffSummary = await executeDryRunPreview({
        toolName: 'notes.update_note',
        args: {
          relativePath: 'undo-snapshots/keep.md',
          searchReplace: {
            oldText: 'user normal note',
            newText: 'updated user normal note',
          },
        },
        getSnapshot: () => liveDb,
        getNotesRoot: () => notesRoot,
        nowIso: NOW_ISO,
      });

      expect(diffSummary.affectedPaths).toEqual(['undo-snapshots/keep.md']);
      expect(copiedSources).toContain('.lifemanager/note-meta.json');
      expect(copiedSources).toContain('.lifemanager/trash/trashed.md');
      expect(copiedSources).toContain('undo-snapshots/keep.md');
      expect(copiedSources.some((rel) => rel.startsWith('.lifemanager/undo-snapshots/'))).toBe(false);
    } finally {
      copySpy.mockRestore();
    }
  });
});

// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../src/types';
import {
  captureExpectedVersions,
  classifyWriteRisk,
  computeIdempotencyKey,
  splitMixedRiskSettingsPatch,
  verifyExpectedVersions,
} from './hitlGate';

const createBaseSnapshot = (): DBData => ({
  tasks: [
    {
      id: 'task-1',
      title: '复习线性代数',
      status: 'todo',
      scene: 'study',
      quadrant: 'q1',
      planDate: '2026-12-11',
      startDate: '2026-12-11',
      dateMode: 'single',
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: '2026-12-10T08:00:00.000Z',
      updatedAt: '2026-12-11T09:00:00.000Z',
    },
    {
      id: 'task-2',
      title: '写实验报告',
      status: 'todo',
      scene: 'study',
      quadrant: 'q2',
      planDate: '2026-12-11',
      startDate: '2026-12-11',
      dateMode: 'single',
      isDailyPlan: false,
      timeSpent: 15,
      createdAt: '2026-12-10T09:00:00.000Z',
      updatedAt: '2026-12-11T09:30:00.000Z',
    },
  ],
  habits: [
    {
      id: 'habit-1',
      title: '早起',
      type: 'boolean',
      goal: 1,
      unit: '次',
      frequency: { type: 'daily' },
      archived: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-10T07:00:00.000Z',
      deletedAt: null,
    },
  ],
  habitRecords: [],
  focusLogs: [],
  progressRecords: [],
  countdowns: [
    {
      id: 'cd-1',
      title: '期末考试',
      targetDate: '2026-12-30',
      category: 'exam',
      createdAt: '2026-12-01T10:00:00.000Z',
    },
  ],
  journals: {
    '2026-12-11': {
      date: '2026-12-11',
      lifeLog: '上午完成了高数练习。',
      updatedAt: '2026-12-11T11:00:00.000Z',
    },
  },
  courses: [],
  courseExceptions: [],
  semesters: [],
  weeklyReviews: [
    {
      id: 'wr-1',
      startDate: '2026-12-07',
      endDate: '2026-12-13',
      content: '本周推进顺利',
      createdAt: '2026-12-07T08:00:00.000Z',
      updatedAt: '2026-12-11T10:00:00.000Z',
      deletedAt: null,
    },
  ],
  sleepRecords: [
    {
      id: 'sleep-1',
      date: '2026-12-11',
      bedTime: '23:30',
      wakeTime: '07:00',
      duration: 450,
      quality: 4,
      tags: [],
      createdAt: '2026-12-11T07:05:00.000Z',
      updatedAt: '2026-12-11T07:05:00.000Z',
      deletedAt: null,
    },
  ],
  dietRecords: [],
  waterRecords: [
    {
      id: 'water:2026-12-11',
      date: '2026-12-11',
      amount: 500,
      goal: 2000,
      goalUpdatedAt: '2026-12-11T00:00:00.000Z',
      intakes: [
        {
          intakeId: 'intake-1',
          time: '08:30',
          amount: 250,
          createdAt: '2026-12-11T08:30:00.000Z',
          updatedAt: '2026-12-11T08:30:00.000Z',
          deletedAt: null,
        },
        {
          intakeId: 'intake-2',
          time: '10:30',
          amount: 250,
          createdAt: '2026-12-11T10:30:00.000Z',
          updatedAt: '2026-12-11T10:30:00.000Z',
          deletedAt: null,
        },
      ],
      createdAt: '2026-12-11T00:00:00.000Z',
      updatedAt: '2026-12-11T10:30:00.000Z',
      deletedAt: null,
    },
  ],
});

describe('hitlGate', () => {
  describe('classifyWriteRisk', () => {
    it('classifies Tier C tools and explicit hard-purge flags as tier_c even when proactive', () => {
      const tierCTools = [
        'blocked.sync',
        'blocked.account',
        'blocked.delete',
        'system.clear_all',
        'db.clear_all',
        'settings.api_key',
        'settings.privacy',
        'records.hard_delete',
        'tasks.hard_delete',
        'task.hardDelete',
      ];

      for (const toolName of tierCTools) {
        expect(classifyWriteRisk({ toolName, isProactiveSuggestion: false })).toBe('tier_c');
        expect(classifyWriteRisk({ toolName, isProactiveSuggestion: true })).toBe('tier_c');
      }

      expect(
        classifyWriteRisk({
          toolName: 'task.softDelete',
          args: { taskId: 'task-1', hardDelete: true },
        }),
      ).toBe('tier_c');
      expect(
        classifyWriteRisk({
          toolName: 'task.create',
          args: { title: 'Test', clearAll: true },
        }),
      ).toBe('tier_c');
      expect(
        classifyWriteRisk({
          toolName: 'task.updateFields',
          args: { taskId: 'task-1', changes: { modifySecrets: true } },
        }),
      ).toBe('tier_c');
    });

    it('elevates ANY proactive suggestion (even single creates) to tier_b', () => {
      const singleCreateTools = [
        'task.create',
        'diet.create',
        'water.setAmount',
        'focusLog.create',
        'habit.checkIn',
        'habit.create',
        'countdown.upsert',
        'progress.log',
        'journal.appendDailySummary',
        'weeklyReview.append',
        'course.upsert',
        'sleep.upsert',
      ];

      for (const toolName of singleCreateTools) {
        expect(
          classifyWriteRisk({
            toolName,
            args: {},
            isProactiveSuggestion: false,
            targetCount: 1,
          }),
        ).toBe('tier_a');

        expect(
          classifyWriteRisk({
            toolName,
            args: {},
            isProactiveSuggestion: true,
            targetCount: 1,
          }),
        ).toBe('tier_b');
      }
    });

    it('classifies batch writes, soft deletes, archives, replaces, and notes writes as tier_b', () => {
      const tierBTools = [
        'task.softDelete',
        'sleep.softDelete',
        'diet.softDelete',
        'water.softDeleteIntake',
        'habit.archive',
        'focusLog.delete',
        'journal.replaceDay',
        'weeklyReview.replace',
        'weeklyReview.softDelete',
        'semester.upsert',
        'tasks.batch_reschedule',
        'tasks.batch_update',
        'course.setException',
        'course.softDelete',
        'countdown.softDelete',
        'notes.create',
        'notes.update',
        'notes.delete',
      ];

      for (const toolName of tierBTools) {
        expect(classifyWriteRisk({ toolName })).toBe('tier_b');
      }

      expect(
        classifyWriteRisk({
          toolName: 'task.create',
          targetCount: 2,
        }),
      ).toBe('tier_b');
    });

    it('handles task.updateFields and sleep.upsert risk elevation accurately', () => {
      expect(
        classifyWriteRisk({
          toolName: 'task.markStatus',
          args: { taskId: 'task-1', status: 'completed' },
        }),
      ).toBe('tier_a');

      expect(
        classifyWriteRisk({
          toolName: 'task.updateFields',
          args: { taskId: 'task-1', changes: { quadrant: 'q1', description: 'detail' } },
        }),
      ).toBe('tier_a');

      expect(
        classifyWriteRisk({
          toolName: 'task.updateFields',
          args: { taskId: 'task-1', changes: { planDate: '2026-12-15' } },
        }),
      ).toBe('tier_b');

      expect(
        classifyWriteRisk({
          toolName: 'task.updateFields',
          args: { taskId: 'task-1', changes: { title: '重命名任务' } },
        }),
      ).toBe('tier_b');

      expect(
        classifyWriteRisk({
          toolName: 'task.updateFields',
          args: {
            taskId: 'task-1',
            changes: { progressConfig: { type: 'count', total: 8, unit: '章' } },
          },
        }),
      ).toBe('tier_b');

      expect(
        classifyWriteRisk({
          toolName: 'task.updateFields',
          args: { taskId: 'task-1', changes: { projectKind: 'continuous' } },
        }),
      ).toBe('tier_b');

      expect(
        classifyWriteRisk({
          toolName: 'task.updateFields',
          args: { taskId: 'task-1', changes: { quadrant: 'q1' } },
          targetCount: 2,
        }),
      ).toBe('tier_b');

      expect(
        classifyWriteRisk({
          toolName: 'sleep.upsert',
          args: { date: '2026-12-12', bedtime: '23:00', wakeTime: '07:00' },
          overwritesExisting: false,
        }),
      ).toBe('tier_a');

      expect(
        classifyWriteRisk({
          toolName: 'sleep.upsert',
          args: { date: '2026-12-11', bedtime: '23:00', wakeTime: '07:00' },
          overwritesExisting: true,
        }),
      ).toBe('tier_b');
    });

    it('fails safe to tier_b for unrecognized non-blocked tool names', () => {
      expect(classifyWriteRisk({ toolName: 'experimental.writeSomething' })).toBe('tier_b');
    });

    it('syncs all Tier A tools, exempts read-only notes tools, and elevates high-impact habit/settings/course mutations to tier_b (Wave 1)', () => {
      const syncedTierATools = [
        'task.restore',
        'taskOccurrence.upsert',
        'taskProgress.set_status',
        'focusLog.restore',
        'habit.update',
        'dietFavorite.upsert',
        'water.set_goal',
        'water.restore_intake',
        'sleep.batch_upsert',
        'journal.update_meta',
        'reflectionLetter.generate_or_save',
        'reflectionLetter.act',
        'settings.update_public',
        'memory.save_fact',
        'memory.save_commitment',
        'profile.propose_update',
        'memory.consolidate',
        'focus.start',
        'focus.pause',
        'focus.resume',
        'focus.stop',
        'focus.set_idle_preview',
        'focus.floating_control',
      ];
      for (const toolName of syncedTierATools) {
        expect(classifyWriteRisk({ toolName, targetCount: 1 }), `${toolName} should be tier_a`).toBe('tier_a');
      }

      for (const readOnlyNotesTool of ['notes.list_tree', 'notes.search', 'notes.read', 'notes.meta_get']) {
        expect(classifyWriteRisk({ toolName: readOnlyNotesTool }), `${readOnlyNotesTool} should be read`).toBe('read');
      }

      // Conditional Tier B escalations
      expect(classifyWriteRisk({ toolName: 'habit.update', args: { habitId: 'h1', archived: true } })).toBe('tier_b');
      expect(classifyWriteRisk({ toolName: 'habit.update', args: { habitId: 'h1', archived: false } })).toBe('tier_a');
      expect(
        classifyWriteRisk({
          toolName: 'settings.update_public',
          args: { patch: { ai: { allowWellnessWrites: false } } },
        }),
      ).toBe('tier_b');
      expect(
        classifyWriteRisk({
          toolName: 'settings.update_public',
          args: { patch: { general: { username: '阿满' } } },
        }),
      ).toBe('tier_a');
      expect(classifyWriteRisk({ toolName: 'course.upsert', overwritesExisting: true })).toBe('tier_b');
      expect(classifyWriteRisk({ toolName: 'course.upsert', overwritesExisting: false })).toBe('tier_a');
    });

    it('treats tools.load_extra as read-only and elevates args.requireConfirmation === true to tier_b', () => {
      expect(classifyWriteRisk({ toolName: 'tools.load_extra' })).toBe('read');
      expect(
        classifyWriteRisk({
          toolName: 'task.create',
          args: { title: '看一篇分布式系统笔记（下午）', planDate: '2026-12-23' },
        }),
      ).toBe('tier_a');
      expect(
        classifyWriteRisk({
          toolName: 'task.create',
          args: { title: '看一篇分布式系统笔记（下午）', planDate: '2026-12-23', requireConfirmation: true },
        }),
      ).toBe('tier_b');
      // Tier C hard-blocked tools remain tier_c even if requireConfirmation is passed
      expect(
        classifyWriteRisk({
          toolName: 'task.softDelete',
          args: { taskId: 'task-1', hardDelete: true, requireConfirmation: true },
        }),
      ).toBe('tier_c');
    });

    it('detects nested Tier C flags via deep traversal up to depth 12 (BUG-03c)', () => {
      expect(
        classifyWriteRisk({
          toolName: 'settings.update_public',
          args: { patch: { focus: { clearAll: true } } },
        }),
      ).toBe('tier_c');
      expect(
        classifyWriteRisk({
          toolName: 'tasks.batch_update',
          args: { updates: [{ taskId: 'task-1', changes: { hardDelete: true } }] },
        }),
      ).toBe('tier_c');
    });
  });

  describe('splitMixedRiskSettingsPatch', () => {
    it('splits bundled safe settings + ai.allowWellnessWrites into separate Tier A and Tier B patches', () => {
      const splitCrossSection = splitMixedRiskSettingsPatch({
        patch: {
          interface: { colorModePref: 'dark' },
          ai: { allowWellnessWrites: false },
        },
      });
      expect(splitCrossSection).toEqual({
        safeArgs: { patch: { interface: { colorModePref: 'dark' } } },
        permissionArgs: { patch: { ai: { allowWellnessWrites: false } } },
      });

      const splitWithinAi = splitMixedRiskSettingsPatch({
        patch: {
          ai: { replyLength: 'concise', allowWellnessWrites: true },
        },
      });
      expect(splitWithinAi).toEqual({
        safeArgs: { patch: { ai: { replyLength: 'concise' } } },
        permissionArgs: { patch: { ai: { allowWellnessWrites: true } } },
      });

      const splitTopLevelAliases = splitMixedRiskSettingsPatch({
        companion: { tone: 'gentle' },
        ai: { allowWellnessWrites: false },
      });
      expect(splitTopLevelAliases).toEqual({
        safeArgs: { patch: { companion: { tone: 'gentle' } } },
        permissionArgs: { patch: { ai: { allowWellnessWrites: false } } },
      });
    });

    it('returns null for pure Tier A, pure Tier B, or any payload containing sensitive keys / credentials / Tier C flags', () => {
      expect(splitMixedRiskSettingsPatch({ patch: { interface: { colorModePref: 'dark' } } })).toBeNull();
      expect(splitMixedRiskSettingsPatch({ patch: { ai: { allowWellnessWrites: false } } })).toBeNull();
      expect(
        splitMixedRiskSettingsPatch({
          patch: {
            interface: { colorModePref: 'dark' },
            ai: { allowWellnessWrites: false, apiKey: 'sk-1234567890abcdef1234567890' },
          },
        }),
      ).toBeNull();
      expect(
        splitMixedRiskSettingsPatch({
          patch: {
            general: { signature: 'sk-live-secret-token-1234567890abcdef' },
            ai: { allowWellnessWrites: false },
          },
        }),
      ).toBeNull();
      expect(
        splitMixedRiskSettingsPatch({
          modifySecrets: true,
          patch: { interface: { colorModePref: 'dark' }, ai: { allowWellnessWrites: false } },
        }),
      ).toBeNull();
    });
  });

  describe('computeIdempotencyKey', () => {
    it('generates deterministic SHA-256 hex digest invariant to key order and undefined props', () => {
      const keyA = computeIdempotencyKey('run-1', 'call-1', 'tasks.batch_reschedule', {
        z: 1,
        items: [
          { taskId: 't1', planDate: '2026-12-12', startTime: undefined },
          { planDate: '2026-12-13', taskId: 't2' },
        ],
        optionalUndefined: undefined,
      });

      const keyB = computeIdempotencyKey('run-1', 'call-1', 'tasks.batch_reschedule', {
        items: [
          { planDate: '2026-12-12', taskId: 't1' },
          { taskId: 't2', planDate: '2026-12-13' },
        ],
        z: 1,
      });

      expect(keyA).toMatch(/^[0-9a-f]{64}$/);
      expect(keyA).toBe(keyB);
    });

    it('produces different digests when array order, callId, runId, or args change', () => {
      const base = computeIdempotencyKey('run-1', 'call-1', 'tasks.batch_reschedule', {
        items: [{ taskId: 't1' }, { taskId: 't2' }],
      });
      const reorderedArray = computeIdempotencyKey('run-1', 'call-1', 'tasks.batch_reschedule', {
        items: [{ taskId: 't2' }, { taskId: 't1' }],
      });
      const diffCall = computeIdempotencyKey('run-1', 'call-2', 'tasks.batch_reschedule', {
        items: [{ taskId: 't1' }, { taskId: 't2' }],
      });
      const diffRun = computeIdempotencyKey('run-2', 'call-1', 'tasks.batch_reschedule', {
        items: [{ taskId: 't1' }, { taskId: 't2' }],
      });

      expect(reorderedArray).not.toBe(base);
      expect(diffCall).not.toBe(base);
      expect(diffRun).not.toBe(base);
    });
  });

  describe('captureExpectedVersions & verifyExpectedVersions', () => {
    it('captures updatedAt, createdAt fallback for countdowns, journal date key, and water intake versions', async () => {
      const snapshot = createBaseSnapshot();
      const captured = captureExpectedVersions(snapshot, [
        { collection: 'tasks', entityId: 'task-1' },
        { collection: 'countdowns', entityId: 'cd-1' },
        { collection: 'journals', entityId: '2026-12-11', date: '2026-12-11' },
        { collection: 'journals', entityId: '2026-12-12', date: '2026-12-12' },
        { collection: 'waterRecords', entityId: 'intake-1', date: '2026-12-11' },
        { collection: 'sleepRecords', entityId: 'sleep-1' },
      ]);

      expect(captured).toEqual([
        {
          collection: 'tasks',
          entityId: 'task-1',
          expectedUpdatedAt: '2026-12-11T09:00:00.000Z',
        },
        {
          collection: 'countdowns',
          entityId: 'cd-1',
          expectedUpdatedAt: '2026-12-01T10:00:00.000Z',
        },
        {
          collection: 'journals',
          entityId: '2026-12-11',
          date: '2026-12-11',
          expectedUpdatedAt: '2026-12-11T11:00:00.000Z',
        },
        {
          collection: 'journals',
          entityId: '2026-12-12',
          date: '2026-12-12',
          expectedUpdatedAt: null,
        },
        {
          collection: 'waterRecords',
          entityId: 'intake-1',
          date: '2026-12-11',
          expectedUpdatedAt: '2026-12-11T08:30:00.000Z',
        },
        {
          collection: 'sleepRecords',
          entityId: 'sleep-1',
          expectedUpdatedAt: '2026-12-11T07:05:00.000Z',
        },
      ]);

      await expect(
        verifyExpectedVersions({
          snapshot,
          expectedVersions: captured,
        }),
      ).resolves.toEqual({ ok: true });
    });

    it('detects version mismatch, soft deletion, hard deletion, and concurrent creation', async () => {
      const snapshot = createBaseSnapshot();
      const expected = captureExpectedVersions(snapshot, [
        { collection: 'tasks', entityId: 'task-1' },
        { collection: 'tasks', entityId: 'task-2' },
        { collection: 'journals', entityId: '2026-12-12', date: '2026-12-12' },
        { collection: 'waterRecords', entityId: 'intake-1', date: '2026-12-11' },
      ]);

      // Simulate concurrent mutations:
      // 1) task-1 updated
      snapshot.tasks[0].updatedAt = '2026-12-11T12:00:00.000Z';
      // 2) task-2 soft-deleted even without changing updatedAt
      snapshot.tasks[1].deletedAt = '2026-12-11T12:01:00.000Z';
      // 3) journal for 2026-12-12 created concurrently
      snapshot.journals['2026-12-12'] = {
        date: '2026-12-12',
        lifeLog: '并发新增日记',
        updatedAt: '2026-12-12T08:00:00.000Z',
      };
      // 4) water intake-1 soft-deleted
      snapshot.waterRecords[0].intakes[0].deletedAt = '2026-12-11T12:05:00.000Z';

      const result = await verifyExpectedVersions({
        snapshot,
        expectedVersions: expected,
      });

      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.conflicts).toHaveLength(4);
        expect(result.conflicts[0]).toMatchObject({
          collection: 'tasks',
          entityId: 'task-1',
          expected: '2026-12-11T09:00:00.000Z',
          actual: '2026-12-11T12:00:00.000Z',
          reason: 'version_mismatch',
        });
        expect(result.conflicts[1]).toMatchObject({
          collection: 'tasks',
          entityId: 'task-2',
          expected: '2026-12-11T09:30:00.000Z',
          actual: null,
          reason: 'missing_or_deleted',
        });
        expect(result.conflicts[2]).toMatchObject({
          collection: 'journals',
          entityId: '2026-12-12',
          expected: null,
          actual: '2026-12-12T08:00:00.000Z',
          reason: 'created_concurrently',
        });
        expect(result.conflicts[3]).toMatchObject({
          collection: 'waterRecords',
          entityId: 'intake-1',
          expected: '2026-12-11T08:30:00.000Z',
          actual: null,
          reason: 'missing_or_deleted',
        });
      }
    });

    it('re-validates live note file content hashes via readNoteContentHash', async () => {
      const snapshot = createBaseSnapshot();
      const readNoteContentHash = vi.fn(async (notePath: string) => {
        if (notePath === 'study/math.md') {
          return 'hash-v2';
        }
        if (notePath === 'study/deleted.md') {
          return null;
        }
        return 'hash-match';
      });

      const okRes = await verifyExpectedVersions({
        snapshot,
        expectedVersions: [
          {
            collection: 'notes',
            entityId: 'study/clean.md',
            notePath: 'study/clean.md',
            expectedContentHash: 'hash-match',
          },
        ],
        readNoteContentHash,
      });
      expect(okRes).toEqual({ ok: true });

      const conflictRes = await verifyExpectedVersions({
        snapshot,
        expectedVersions: [
          {
            collection: 'notes',
            entityId: 'study/math.md',
            notePath: 'study/math.md',
            expectedContentHash: 'hash-v1',
          },
          {
            collection: 'notes',
            entityId: 'study/deleted.md',
            notePath: 'study/deleted.md',
            expectedContentHash: 'hash-old',
          },
        ],
        readNoteContentHash,
      });
      expect(conflictRes.ok).toBe(false);
      if (!conflictRes.ok) {
        expect(conflictRes.conflicts).toEqual([
          {
            collection: 'notes',
            entityId: 'study/math.md',
            expected: 'hash-v1',
            actual: 'hash-v2',
            reason: 'content_hash_mismatch',
          },
          {
            collection: 'notes',
            entityId: 'study/deleted.md',
            expected: 'hash-old',
            actual: null,
            reason: 'missing_or_deleted',
          },
        ]);
      }

      const missingReaderRes = await verifyExpectedVersions({
        snapshot,
        expectedVersions: [
          {
            collection: 'notes',
            entityId: 'study/clean.md',
            notePath: 'study/clean.md',
            expectedContentHash: 'hash-match',
          },
        ],
      });
      expect(missingReaderRes.ok).toBe(false);
      if (!missingReaderRes.ok) {
        expect(missingReaderRes.conflicts[0].reason).toBe('note_reader_unavailable');
      }
    });

    it('AI-072: excludes non-archived soft-deleted habits from OCC while enforcing OCC on real dual-flag archived habits (archived=true + deletedAt)', async () => {
      const snapshot = {
        habits: [
          {
            id: 'h-soft-deleted',
            title: '非归档软删习惯',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'daily' },
            archived: false,
            createdAt: '2026-10-01T00:00:00.000Z',
            updatedAt: '2026-10-02T00:00:00.000Z',
            deletedAt: '2026-10-03T00:00:00.000Z',
          },
          {
            id: 'h-archived-dual-flag',
            title: '真实双标记归档习惯',
            type: 'boolean',
            goal: 1,
            unit: '次',
            frequency: { type: 'daily' },
            archived: true,
            createdAt: '2026-10-01T00:00:00.000Z',
            updatedAt: '2026-10-02T00:00:00.000Z',
            deletedAt: '2026-10-03T00:00:00.000Z',
          },
        ],
      } as unknown as DBData;

      // 1. Non-archived soft-deleted habit is treated as non-existent
      const capturedDeleted = captureExpectedVersions(snapshot, [
        { collection: 'habits', entityId: 'h-soft-deleted' },
      ]);
      expect(capturedDeleted).toEqual([
        { collection: 'habits', entityId: 'h-soft-deleted', expectedUpdatedAt: null },
      ]);

      const verifiedDeleted = await verifyExpectedVersions({
        snapshot,
        expectedVersions: [
          {
            collection: 'habits',
            entityId: 'h-soft-deleted',
            expectedUpdatedAt: '2026-10-02T00:00:00.000Z',
          },
        ],
      });
      expect(verifiedDeleted.ok).toBe(false);
      if (!verifiedDeleted.ok) {
        expect(verifiedDeleted.conflicts[0]?.reason).toBe('missing_or_deleted');
      }

      // 2. Real archived habit (archived: true + deletedAt) captures real version & enforces OCC
      const capturedArchived = captureExpectedVersions(snapshot, [
        { collection: 'habits', entityId: 'h-archived-dual-flag' },
      ]);
      expect(capturedArchived).toEqual([
        {
          collection: 'habits',
          entityId: 'h-archived-dual-flag',
          expectedUpdatedAt: '2026-10-02T00:00:00.000Z',
        },
      ]);

      const verifiedMatching = await verifyExpectedVersions({
        snapshot,
        expectedVersions: capturedArchived,
      });
      expect(verifiedMatching.ok).toBe(true);

      const concurrentEditSnapshot = {
        habits: [
          {
            ...(snapshot.habits[1] as object),
            updatedAt: '2026-10-05T00:00:00.000Z',
          },
        ],
      } as unknown as DBData;
      const verifiedConflict = await verifyExpectedVersions({
        snapshot: concurrentEditSnapshot,
        expectedVersions: capturedArchived,
      });
      expect(verifiedConflict.ok).toBe(false);
      if (!verifiedConflict.ok) {
        expect(verifiedConflict.conflicts[0]?.reason).toBe('version_mismatch');
      }

      const hardRemovedSnapshot = { habits: [] } as unknown as DBData;
      const verifiedRemoved = await verifyExpectedVersions({
        snapshot: hardRemovedSnapshot,
        expectedVersions: capturedArchived,
      });
      expect(verifiedRemoved.ok).toBe(false);
      if (!verifiedRemoved.ok) {
        expect(verifiedRemoved.conflicts[0]?.reason).toBe('missing_or_deleted');
      }
    });

    it('LM-112: hashes journal mood/starred/showInLibrary when updatedAt is absent and reports missing_or_deleted on deleted hash targets', async () => {
      const snapshot = {
        journals: {
          '2026-12-20': { date: '2026-12-20', lifeLog: '平静的一天', mood: '开心', starred: false, showInLibrary: true },
        },
      } as unknown as DBData;

      const captured = captureExpectedVersions(snapshot, [
        { collection: 'journals', entityId: 'journal:2026-12-20', date: '2026-12-20' },
      ]);
      expect(captured[0]?.date).toBe('2026-12-20');
      expect(captured[0]?.expectedContentHash).toBeTruthy();

      snapshot.journals['2026-12-20']!.mood = '疲惫';
      const moodConflict = await verifyExpectedVersions({ snapshot, expectedVersions: captured });
      expect(moodConflict.ok).toBe(false);
      if (!moodConflict.ok) {
        expect(moodConflict.conflicts[0]?.reason).toBe('version_mismatch');
      }

      delete snapshot.journals['2026-12-20'];
      const missingConflict = await verifyExpectedVersions({ snapshot, expectedVersions: captured });
      expect(missingConflict.ok).toBe(false);
      if (!missingConflict.ok) {
        expect(missingConflict.conflicts[0]?.reason).toBe('missing_or_deleted');
      }
    });
  });
});

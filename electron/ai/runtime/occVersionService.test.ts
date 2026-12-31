// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../src/types';
import type { AgentPendingActionDraft } from '../../../src/types/aiAgent';
import { createOccVersionService } from './occVersionService';

const tempDirs: string[] = [];

afterEach(async () => {
  vi.restoreAllMocks();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe('occVersionService', () => {
  it('A-LP-13: returns invalid (not missing) when lstat fails with EACCES/EBUSY in computePathTreeFingerprint', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'occ-test-'));
    tempDirs.push(root);
    const target = path.join(root, 'busy.md');
    await fs.writeFile(target, '# hello', 'utf8');

    const service = createOccVersionService({
      getSnapshot: () => ({ tasks: [] } as unknown as DBData),
      resolveNotesRoot: async () => root,
      getMemoryRepo: () => null,
    });

    const draft: AgentPendingActionDraft = {
      toolCallId: 'tc-1',
      toolName: 'notes.soft_delete',
      riskTier: 'tier_b',
      label: '删除笔记',
      summary: '删除 busy.md',
      args: { relativePath: 'busy.md' },
      expectedVersions: [],
      idempotencyKey: 'idem-1',
    };

    const realLstat = fs.lstat.bind(fs);
    const lstatSpy = vi.spyOn(fs, 'lstat').mockImplementation(async (p) => {
      if (String(p) === target) {
        const err = Object.assign(new Error('resource busy'), { code: 'EBUSY' });
        throw err;
      }
      return realLstat(p);
    });
    const busyToken = await service.refreshCustomOccToken(draft);
    expect(busyToken).toBe('invalid');

    lstatSpy.mockImplementation(async (p) => {
      if (String(p) === target) {
        const err = Object.assign(new Error('not found'), { code: 'ENOENT' });
        throw err;
      }
      return realLstat(p);
    });
    const missingToken = await service.refreshCustomOccToken(draft);
    expect(missingToken).toBe('missing');
  });

  it('A-LP-04: catches resolveNotesRoot failures in refreshCustomOccToken and fails closed on corrupted sentinel', async () => {
    const service = createOccVersionService({
      getSnapshot: () => ({ tasks: [] } as unknown as DBData),
      resolveNotesRoot: async () => {
        throw new Error('notes directory unavailable');
      },
      getMemoryRepo: () => null,
    });

    const token = await service.refreshCustomOccToken({
      toolCallId: 'tc-restore',
      toolName: 'notes.restore',
      riskTier: 'tier_b',
      label: '恢复笔记',
      summary: '恢复',
      args: { trashId: 'tr-1' },
      expectedVersions: [],
      idempotencyKey: 'idem-restore',
    });
    expect(token).toBe('invalid');

    const verifyCorrupt = await service.verifyForResume([
      { collection: '__corrupted__', entityId: '__corrupted__', unrefreshableReason: 'path_denied' },
    ]);
    expect(verifyCorrupt.ok).toBe(false);
  });

  it('forwards date in refreshForPending for waterRecords and matches invalid/case-only rename customOccToken semantics', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'occ-rename-test-'));
    const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'occ-outside-'));
    tempDirs.push(root, outside);
    await fs.writeFile(path.join(root, 'case-file.md'), '# casing', 'utf8');
    const outsideSubDir = path.join(outside, 'linked-dir');
    await fs.mkdir(outsideSubDir, { recursive: true });
    await fs.writeFile(path.join(outsideSubDir, 'secret.md'), '# secret', 'utf8');
    await fs.symlink(
      outsideSubDir,
      path.join(root, 'sym-dir'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    const service = createOccVersionService({
      getSnapshot: () => ({
        tasks: [],
        waterRecords: [
          {
            date: '2026-12-19',
            goal: 2000,
            intakes: [
              {
                intakeId: 'intake-1',
                amount: 250,
                timestamp: '2026-12-19T08:00:00.000Z',
                updatedAt: '2026-12-19T08:05:00.000Z',
              },
            ],
          },
          {
            date: '2026-12-20',
            goal: 2000,
            intakes: [
              {
                intakeId: 'intake-1',
                amount: 350,
                timestamp: '2026-12-20T08:00:00.000Z',
                updatedAt: '2026-12-20T09:15:00.000Z',
              },
            ],
          },
        ],
      } as unknown as DBData),
      resolveNotesRoot: async () => root,
      getMemoryRepo: () => null,
    });

    const refreshed = await service.refreshForPending([
      {
        collection: 'waterRecords',
        entityId: 'intake-1',
        date: '2026-12-20',
        expectedUpdatedAt: '2026-12-20T08:00:00.000Z',
      },
    ]);
    expect(refreshed).toEqual([
      {
        collection: 'waterRecords',
        entityId: 'intake-1',
        date: '2026-12-20',
        expectedUpdatedAt: '2026-12-20T09:15:00.000Z',
      },
    ]);

    const symRenameToken = await service.refreshCustomOccToken({
      toolCallId: 'tc-sym-rename',
      toolName: 'notes.rename',
      riskTier: 'tier_b',
      label: '重命名',
      summary: '重命名',
      args: { sourcePath: 'sym-dir', targetPath: 'sym-dir-new' },
      expectedVersions: [],
      idempotencyKey: 'idem-sym',
    });
    expect(symRenameToken).toBe('invalid');

    const { createNotesTools } = await import('../tools/notesTools');
    const { createAgentToolRegistry } = await import('../tools/toolRegistry');
    const bus = createAgentToolRegistry(createNotesTools({ getNotesRoot: () => root }));
    const draftOutcome = await bus.executeToolCall(
      { id: 'tc-case', name: 'notes.rename', args: { sourcePath: 'case-file.md', targetPath: 'Case-File.md' } },
      { runId: 'run-case', sessionId: 'sess-case', nowIso: '2026-12-20T10:00:00.000Z', userInput: '改大小写' },
    );
    expect(draftOutcome.kind).toBe('needs_approval');
    if (draftOutcome.kind === 'needs_approval') {
      const refreshedToken = await service.refreshCustomOccToken(draftOutcome.draft);
      expect(refreshedToken).toBe(draftOutcome.draft.customOccToken);
    }
  });
});

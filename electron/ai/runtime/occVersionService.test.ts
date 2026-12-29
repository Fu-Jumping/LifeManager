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
});

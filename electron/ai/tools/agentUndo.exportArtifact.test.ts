// @vitest-environment node
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { DBData } from '../../../src/types';
import {
  executeAgentUndoToken,
  EXPORT_ARTIFACT_HASH_MISMATCH_MESSAGE,
} from './agentUndo';
import { serializeTypedUndoToken, type ExportImageDeleteUndoToken } from './undoTypes';

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

const tempDirs: string[] = [];

const makeTempDir = async (prefix: string): Promise<string> => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
});

const sha256Hex = (buf: Buffer): string =>
  createHash('sha256').update(buf).digest('hex');

const dummyMutateDB = async <T,>(
  mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
): Promise<T> => mutator({} as DBData).result;

const makeToken = (
  filePath: string,
  buf: Buffer,
  artifactId = 'art-undo-1',
): string => {
  const token: ExportImageDeleteUndoToken = {
    version: 2,
    domain: 'exportArtifacts',
    kind: 'export-image-delete',
    artifactId,
    filePath,
    expectedSha256: sha256Hex(buf),
    expectedByteSize: buf.byteLength,
  };
  return serializeTypedUndoToken(token);
};

describe('agentUndo exportArtifacts (ExportImageDeleteUndoToken)', () => {
  it('deletes only the newly exported PNG when path, non-symlink, and SHA-256 fingerprint match', async () => {
    const exportDir = await makeTempDir('lm-undo-png-');
    const targetPng = path.join(exportDir, '每日总结_2026-12-25.png');
    const siblingPng = path.join(exportDir, '每日总结_2026-12-24.png');
    await fs.writeFile(targetPng, PNG_BYTES);
    await fs.writeFile(siblingPng, PNG_BYTES);

    const undoToken = makeToken(targetPng, PNG_BYTES);
    const res = await executeAgentUndoToken(
      { undoToken, toolName: 'summary.export_image' },
      { mutateDB: dummyMutateDB },
    );

    expect(res.ok).toBe(true);
    expect(res.changedKeys).toEqual(['exportArtifacts']);
    await expect(fs.access(targetPng)).rejects.toThrow();
    await expect(fs.access(siblingPng)).resolves.toBeUndefined();
  });

  it('refuses to delete and reports conflict when file bytes were modified after export (SHA-256 mismatch)', async () => {
    const exportDir = await makeTempDir('lm-undo-tamper-');
    const targetPng = path.join(exportDir, '每日总结_2026-12-25.png');
    await fs.writeFile(targetPng, PNG_BYTES);
    const undoToken = makeToken(targetPng, PNG_BYTES);

    // Modify the file after export
    await fs.writeFile(targetPng, Buffer.concat([PNG_BYTES, Buffer.from([0xff])]));

    const res = await executeAgentUndoToken(
      { undoToken, toolName: 'summary.export_image' },
      { mutateDB: dummyMutateDB },
    );

    expect(res.ok).toBe(false);
    expect(res.conflict).toBe(true);
    expect(res.conflictMessage).toBe(EXPORT_ARTIFACT_HASH_MISMATCH_MESSAGE);
    // File must remain untouched on disk
    await expect(fs.access(targetPng)).resolves.toBeUndefined();
  });

  it('rejects non-PNG files, sensitive userDataDir paths, and symlinks even if force=true', async () => {
    const baseDir = await makeTempDir('lm-undo-sec-');
    const userDataDir = path.join(baseDir, 'userdata');
    const safeDir = path.join(baseDir, 'exports');
    await fs.mkdir(userDataDir, { recursive: true });
    await fs.mkdir(safeDir, { recursive: true });

    // 1. Non-.png file
    const txtFile = path.join(safeDir, 'notes.txt');
    await fs.writeFile(txtFile, PNG_BYTES);
    const txtRes = await executeAgentUndoToken(
      { undoToken: makeToken(txtFile, PNG_BYTES), force: true },
      { mutateDB: dummyMutateDB, getUserDataDir: () => userDataDir },
    );
    expect(txtRes.ok).toBe(false);
    await expect(fs.access(txtFile)).resolves.toBeUndefined();

    // 2. File inside userDataDir
    const internalPng = path.join(userDataDir, 'secret.png');
    await fs.writeFile(internalPng, PNG_BYTES);
    const internalRes = await executeAgentUndoToken(
      { undoToken: makeToken(internalPng, PNG_BYTES), force: true },
      { mutateDB: dummyMutateDB, getUserDataDir: () => userDataDir },
    );
    expect(internalRes.ok).toBe(false);
    await expect(fs.access(internalPng)).resolves.toBeUndefined();

    // 3. Symlink to a PNG file (skip gracefully only if OS denies symlink creation)
    const realPng = path.join(safeDir, 'real.png');
    const linkPng = path.join(safeDir, 'link.png');
    await fs.writeFile(realPng, PNG_BYTES);
    let symlinkCreated = false;
    try {
      await fs.symlink(realPng, linkPng);
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }
    if (symlinkCreated) {
      const linkRes = await executeAgentUndoToken(
        { undoToken: makeToken(linkPng, PNG_BYTES), force: true },
        { mutateDB: dummyMutateDB, getUserDataDir: () => userDataDir },
      );
      expect(linkRes.ok).toBe(false);
      await expect(fs.lstat(linkPng)).resolves.toBeDefined();
      await expect(fs.access(realPng)).resolves.toBeUndefined();
    }
  });

  it('delegates to injected deleteExportArtifact or exportArtifactRegistry when provided', async () => {
    const exportDir = await makeTempDir('lm-undo-delegate-');
    const targetPng = path.join(exportDir, '周报_2026-12-21_2026-12-27.png');
    const undoToken = makeToken(targetPng, PNG_BYTES, 'art-del-1');

    const deleteExportArtifact = vi.fn(async () => ({
      ok: true,
      changedKeys: ['exportArtifacts'],
      message: '已安全删除导出图片',
    }));
    const res1 = await executeAgentUndoToken(
      { undoToken, force: false },
      { mutateDB: dummyMutateDB, deleteExportArtifact },
    );
    expect(res1.ok).toBe(true);
    expect(deleteExportArtifact).toHaveBeenCalledWith(
      expect.objectContaining({
        artifactId: 'art-del-1',
        filePath: targetPng,
        expectedSha256: sha256Hex(PNG_BYTES),
        expectedByteSize: PNG_BYTES.byteLength,
      }),
      false,
    );

    const safeDeleteByUndoToken = vi.fn(async () => ({
      ok: false,
      conflict: true,
      conflictMessage: '文件已变动',
      message: '文件已变动',
    }));
    const res2 = await executeAgentUndoToken(
      { undoToken, force: false },
      {
        mutateDB: dummyMutateDB,
        exportArtifactRegistry: { safeDeleteByUndoToken },
        getUserDataDir: () => 'C:\\app\\userdata',
      },
    );
    expect(res2.ok).toBe(false);
    expect(res2.conflict).toBe(true);
    expect(safeDeleteByUndoToken).toHaveBeenCalledWith(
      expect.objectContaining({ artifactId: 'art-del-1' }),
      { userDataDir: 'C:\\app\\userdata', force: false },
    );
  });
});

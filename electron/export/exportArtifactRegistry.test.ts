// @vitest-environment node
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createExportArtifactRegistry } from './exportArtifactRegistry';

// Minimal valid 1x1 PNG buffer
const SAMPLE_PNG_A = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2dIAAAAASUVORK5CYII=',
  'base64',
);
const SAMPLE_PNG_B = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

const sha256Hex = (buf: Buffer): string => createHash('sha256').update(buf).digest('hex');

describe('exportArtifactRegistry', () => {
  let rootDir: string;
  let userDataDir: string;
  let exportDir: string;

  beforeEach(() => {
    rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lm-export-registry-'));
    userDataDir = path.join(rootDir, 'userdata');
    exportDir = path.join(rootDir, 'exports');
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.mkdirSync(exportDir, { recursive: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    if (rootDir && fs.existsSync(rootDir)) {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  });

  it('registers artifacts in memory LRU, persists compact sidecar without base64, and reloads cleanly', async () => {
    const fileA = path.join(exportDir, 'daily-2026-12-25.png');
    fs.writeFileSync(fileA, SAMPLE_PNG_A);

    const registry = createExportArtifactRegistry({
      getUserDataDir: () => userDataDir,
      maxMemoryEntries: 3,
      maxPersistedEntries: 2,
    });

    const id1 = await registry.register({
      artifactId: 'exp_1',
      filePath: fileA,
      sha256: sha256Hex(SAMPLE_PNG_A),
      byteSize: SAMPLE_PNG_A.byteLength,
      artifact: {
        artifactId: 'exp_1',
        template: 'daily',
        templateLabel: '每日总结',
        rangeLabel: '2026-12-25',
        fileName: 'daily-2026-12-25.png',
        filePath: fileA,
        dirDisplayPath: exportDir,
        width: 1080,
        height: 1800,
        byteSize: SAMPLE_PNG_A.byteLength,
        thumbnailDataUrl: 'data:image/jpeg;base64,SHOULD_NOT_BE_PERSISTED',
        createdAt: '2026-12-25T10:00:00.000Z',
      },
    });
    expect(id1).toBe('exp_1');
    expect(registry.getById('exp_1')?.artifact?.thumbnailDataUrl).toContain('SHOULD_NOT_BE_PERSISTED');

    // Sidecar must exist and exclude base64 thumbnail
    const sidecarPath = path.join(userDataDir, 'export-artifacts-registry.json');
    expect(fs.existsSync(sidecarPath)).toBe(true);
    const sidecarRaw = fs.readFileSync(sidecarPath, 'utf-8');
    expect(sidecarRaw).not.toContain('SHOULD_NOT_BE_PERSISTED');

    // Fill past maxMemoryEntries (3) and maxPersistedEntries (2)
    await registry.register({
      artifactId: 'exp_2',
      filePath: fileA,
      sha256: sha256Hex(SAMPLE_PNG_A),
      byteSize: SAMPLE_PNG_A.byteLength,
    });
    // Touch exp_1 so exp_2 becomes oldest
    expect(registry.getById('exp_1')).not.toBeNull();
    await registry.register({
      artifactId: 'exp_3',
      filePath: fileA,
      sha256: sha256Hex(SAMPLE_PNG_A),
      byteSize: SAMPLE_PNG_A.byteLength,
    });
    await registry.register({
      artifactId: 'exp_4',
      filePath: fileA,
      sha256: sha256Hex(SAMPLE_PNG_A),
      byteSize: SAMPLE_PNG_A.byteLength,
    });

    // LRU evicted exp_2 (oldest untouched), retained exp_1, exp_3, exp_4
    expect(registry.getById('exp_2')).toBeNull();
    expect(registry.getById('exp_1')).not.toBeNull();
    expect(registry.getById('exp_3')).not.toBeNull();
    expect(registry.getById('exp_4')).not.toBeNull();

    // Fresh registry instance reloads only the newest maxPersistedEntries (2) from sidecar
    const reloaded = createExportArtifactRegistry({
      getUserDataDir: () => userDataDir,
    });
    expect(reloaded.getById('exp_3')).not.toBeNull();
    expect(reloaded.getById('exp_4')).not.toBeNull();
    expect(reloaded.getById('exp_1')).toBeNull();
  });

  it('verifies matching PNG files and rejects tampered content, missing files, symlinks, non-png, and sensitive paths', async () => {
    const validPng = path.join(exportDir, 'valid.png');
    fs.writeFileSync(validPng, SAMPLE_PNG_A);

    const registry = createExportArtifactRegistry({
      getUserDataDir: () => userDataDir,
    });

    const artifactId = await registry.register({
      filePath: validPng,
      sha256: sha256Hex(SAMPLE_PNG_A),
      byteSize: SAMPLE_PNG_A.byteLength,
    });

    const okRes = await registry.verifyFileMatchesArtifact(artifactId);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.filePath).toBe(path.resolve(validPng));
      expect(okRes.sha256).toBe(sha256Hex(SAMPLE_PNG_A));
    }

    const resolvedOk = await registry.resolveVerifiedPath(artifactId);
    expect(resolvedOk.ok).toBe(true);

    // Unregistered ID rejected
    const notFound = await registry.verifyFileMatchesArtifact('exp_missing');
    expect(notFound.ok).toBe(false);
    if (!notFound.ok) expect(notFound.errorCode).toBe('NOT_FOUND');

    // Tampered file rejected with conflict
    fs.writeFileSync(validPng, SAMPLE_PNG_B);
    const tampered = await registry.verifyFileMatchesArtifact(artifactId);
    expect(tampered.ok).toBe(false);
    if (!tampered.ok) {
      expect(['SIZE_MISMATCH', 'HASH_MISMATCH']).toContain(tampered.errorCode);
      expect(tampered.conflict).toBe(true);
    }

    // Restore original content, then test symlink rejection via lstat spy
    fs.writeFileSync(validPng, SAMPLE_PNG_A);
    const lstatSpy = vi.spyOn(fs.promises, 'lstat').mockResolvedValueOnce({
      isSymbolicLink: () => true,
      isFile: () => false,
      size: SAMPLE_PNG_A.byteLength,
    } as unknown as fs.Stats);
    const symRes = await registry.verifyFileMatchesArtifact(artifactId);
    lstatSpy.mockRestore();
    expect(symRes.ok).toBe(false);
    if (!symRes.ok) expect(symRes.errorCode).toBe('SYMLINK_FORBIDDEN');

    // Non-.png rejected
    const txtPath = path.join(exportDir, 'note.txt');
    fs.writeFileSync(txtPath, SAMPLE_PNG_A);
    const nonPngId = await registry.register({
      filePath: txtPath,
      sha256: sha256Hex(SAMPLE_PNG_A),
      byteSize: SAMPLE_PNG_A.byteLength,
    });
    const nonPngRes = await registry.verifyFileMatchesArtifact(nonPngId);
    expect(nonPngRes.ok).toBe(false);
    if (!nonPngRes.ok) expect(nonPngRes.errorCode).toBe('INVALID_PATH');

    // Sensitive userData directory rejected
    const insideUserData = path.join(userDataDir, 'secret.png');
    fs.writeFileSync(insideUserData, SAMPLE_PNG_A);
    const sensitiveId = await registry.register({
      filePath: insideUserData,
      sha256: sha256Hex(SAMPLE_PNG_A),
      byteSize: SAMPLE_PNG_A.byteLength,
    });
    const sensitiveRes = await registry.verifyFileMatchesArtifact(sensitiveId);
    expect(sensitiveRes.ok).toBe(false);
    if (!sensitiveRes.ok) expect(sensitiveRes.errorCode).toBe('SENSITIVE_PATH');
  });

  it('safely deletes matching PNG via undo token, protects tampered files unless forced, and never bypasses symlink/sensitive blocks', async () => {
    const filePath = path.join(exportDir, 'undo-target.png');
    fs.writeFileSync(filePath, SAMPLE_PNG_A);

    const registry = createExportArtifactRegistry({
      getUserDataDir: () => userDataDir,
    });
    const hashA = sha256Hex(SAMPLE_PNG_A);
    const artifactId = await registry.register({
      filePath,
      sha256: hashA,
      byteSize: SAMPLE_PNG_A.byteLength,
    });

    // 1. Tamper file -> non-force undo must refuse with conflict=true and preserve file
    fs.writeFileSync(filePath, SAMPLE_PNG_B);
    const conflictRes = await registry.safeDeleteByUndoToken({
      artifactId,
      filePath,
      expectedSha256: hashA,
      expectedByteSize: SAMPLE_PNG_A.byteLength,
    });
    expect(conflictRes.ok).toBe(false);
    expect(conflictRes.conflict).toBe(true);
    expect(fs.existsSync(filePath)).toBe(true);

    // 2. Even with force=true, symlink must NEVER be deleted
    const lstatSpy = vi.spyOn(fs.promises, 'lstat').mockResolvedValueOnce({
      isSymbolicLink: () => true,
      isFile: () => false,
      size: SAMPLE_PNG_B.byteLength,
    } as unknown as fs.Stats);
    const forceSymRes = await registry.safeDeleteByUndoToken(
      {
        artifactId,
        filePath,
        expectedSha256: hashA,
        expectedByteSize: SAMPLE_PNG_A.byteLength,
      },
      { force: true },
    );
    lstatSpy.mockRestore();
    expect(forceSymRes.ok).toBe(false);
    expect(fs.existsSync(filePath)).toBe(true);

    // 3. Mismatched path vs registered artifactId must be rejected even with force=true
    const otherFile = path.join(exportDir, 'other.png');
    fs.writeFileSync(otherFile, SAMPLE_PNG_A);
    const spoofedRes = await registry.safeDeleteByUndoToken(
      {
        artifactId,
        filePath: otherFile,
        expectedSha256: hashA,
        expectedByteSize: SAMPLE_PNG_A.byteLength,
      },
      { force: true },
    );
    expect(spoofedRes.ok).toBe(false);
    expect(fs.existsSync(otherFile)).toBe(true);

    // 4. Restore original bytes -> normal undo deletes file and removes whitelist entry
    fs.writeFileSync(filePath, SAMPLE_PNG_A);
    const deleteRes = await registry.safeDeleteByUndoToken({
      artifactId,
      filePath,
      expectedSha256: hashA,
      expectedByteSize: SAMPLE_PNG_A.byteLength,
    });
    expect(deleteRes.ok).toBe(true);
    expect(fs.existsSync(filePath)).toBe(false);
    expect(registry.getById(artifactId)).toBeNull();
    // Sibling file untouched
    expect(fs.existsSync(otherFile)).toBe(true);

    // 5. Unregistered artifactId must be rejected (fail-closed) even with force=true
    const unregisteredFile = path.join(exportDir, 'unregistered.png');
    fs.writeFileSync(unregisteredFile, SAMPLE_PNG_A);
    const unregisteredRes = await registry.safeDeleteByUndoToken(
      {
        artifactId: 'exp_never_registered',
        filePath: unregisteredFile,
        expectedSha256: hashA,
        expectedByteSize: SAMPLE_PNG_A.byteLength,
      },
      { force: true },
    );
    expect(unregisteredRes.ok).toBe(false);
    expect(fs.existsSync(unregisteredFile)).toBe(true);
  });

  it('rejects POSIX userDataDir nested under os.tmpdir() before tmp exemption', async () => {
    const posixTmpBase = os.tmpdir().startsWith('/') ? os.tmpdir() : '/tmp';
    const posixTmpUserData = path.posix.join(posixTmpBase, 'lm-tmp-userdata');
    const nestedPng = path.posix.join(posixTmpUserData, 'internal.png');
    const registry = createExportArtifactRegistry({
      getUserDataDir: () => posixTmpUserData,
      platform: 'linux',
    });
    const artifactId = await registry.register({
      artifactId: 'exp_tmp_ud',
      filePath: nestedPng,
      sha256: sha256Hex(SAMPLE_PNG_A),
      byteSize: SAMPLE_PNG_A.byteLength,
    });
    const res = await registry.verifyFileMatchesArtifact(artifactId, {
      userDataDir: posixTmpUserData,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errorCode).toBe('SENSITIVE_PATH');
    }
  });
});

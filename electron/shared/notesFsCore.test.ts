// @vitest-environment node
import fs from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  assertValidMoveTarget,
  assertWritableNoteTarget,
  buildFileTree,
  cleanupNotesMetaOnDelete,
  getRelativeWithinRoot,
  isMarkdownFileName,
  migrateNotesMetaOnPathChange,
  readNotesMetaFromRoot,
  resolveAndValidateTargetPath,
  resolvePathInRoot,
  searchNotes,
  validateNoteSegmentName,
  writeNotesMetaToRoot,
} from './notesFsCore';

describe('pure node notesFsCore (zero electron mock)', () => {
  let rootDir = '';
  let outsideDir = '';

  beforeEach(async () => {
    rootDir = await fs.mkdtemp(path.join(tmpdir(), 'lm-notes-core-'));
    outsideDir = await fs.mkdtemp(path.join(tmpdir(), 'lm-notes-outside-'));
  });

  afterEach(async () => {
    if (rootDir) {
      await fs.rm(rootDir, { recursive: true, force: true });
    }
    if (outsideDir) {
      await fs.rm(outsideDir, { recursive: true, force: true });
    }
  });

  it('validates markdown filenames and note segment names', () => {
    expect(isMarkdownFileName('daily.md')).toBe(true);
    expect(isMarkdownFileName('README.MD')).toBe(true);
    expect(isMarkdownFileName('plain.txt')).toBe(false);

    expect(validateNoteSegmentName('学习笔记.md')).toBe('学习笔记.md');
    expect(validateNoteSegmentName('todo-2026.md')).toBe('todo-2026.md');

    for (const invalid of ['', '   ', '.', '..', '.hidden', '..todo.md', 'a/b.md', 'a\\b.md', 'bad:name.md', 'bad?.md', 'a\u0001b.md']) {
      expect(() => validateNoteSegmentName(invalid)).toThrow();
    }
  });

  it('resolves paths inside root and blocks parent traversal and symlink escapes', async () => {
    expect(resolvePathInRoot('study/math.md', rootDir)).toBe(path.join(rootDir, 'study', 'math.md'));
    expect(resolvePathInRoot('..todo.md', rootDir)).toBe(path.join(rootDir, '..todo.md'));

    expect(() => resolvePathInRoot('..', rootDir)).toThrow();
    expect(() => resolvePathInRoot('../outside.md', rootDir)).toThrow();
    expect(() => resolvePathInRoot(path.join(outsideDir, 'secret.md'), rootDir)).toThrow();

    expect(() => resolveAndValidateTargetPath('study/valid.md', rootDir)).not.toThrow();
    expect(() => resolveAndValidateTargetPath('study/', rootDir)).toThrow();
    expect(() => resolveAndValidateTargetPath('.hidden/note.md', rootDir)).toThrow();

    // Test directory junction / symlink escape on real filesystem
    await fs.writeFile(path.join(outsideDir, 'escape.md'), '# Outside', 'utf8');
    const junctionPath = path.join(rootDir, 'linked-outside');
    let linkCreated = false;
    try {
      await fs.symlink(outsideDir, junctionPath, process.platform === 'win32' ? 'junction' : 'dir');
      linkCreated = true;
    } catch {
      linkCreated = false;
    }

    if (linkCreated) {
      expect(() => resolvePathInRoot('linked-outside/escape.md', rootDir)).toThrow();
    }
  });

  it('reads, writes, migrates, and cleans up .lifemanager/note-meta.json', async () => {
    expect(await readNotesMetaFromRoot(rootDir)).toEqual({ version: 1, docs: {} });

    await writeNotesMetaToRoot(rootDir, {
      version: 1,
      docs: {
        'draft.md': { tags: [' 复盘 ', ''], starred: true },
        'empty.md': { tags: [], starred: false },
        'folder/nested.md': { tags: ['周报'] },
      },
    });

    const loaded = await readNotesMetaFromRoot(rootDir);
    expect(loaded).toEqual({
      version: 1,
      docs: {
        'draft.md': { tags: ['复盘'], starred: true },
        'folder/nested.md': { tags: ['周报'] },
      },
    });

    await migrateNotesMetaOnPathChange(
      rootDir,
      path.join(rootDir, 'draft.md'),
      path.join(rootDir, 'archive', 'final.md'),
    );
    const afterMigrate = await readNotesMetaFromRoot(rootDir);
    expect(afterMigrate.docs['draft.md']).toBeUndefined();
    expect(afterMigrate.docs[path.join('archive', 'final.md')]).toEqual({ tags: ['复盘'], starred: true });

    await cleanupNotesMetaOnDelete(rootDir, path.join(rootDir, 'folder'));
    const afterCleanup = await readNotesMetaFromRoot(rootDir);
    expect(afterCleanup.docs['folder/nested.md']).toBeUndefined();
    expect(afterCleanup.docs[path.join('archive', 'final.md')]).toEqual({ tags: ['复盘'], starred: true });
  });

  it('builds directory tree and searches notes with title-first and multi-token ranking', async () => {
    await fs.mkdir(path.join(rootDir, '.lifemanager'), { recursive: true });
    await fs.writeFile(path.join(rootDir, '.lifemanager', 'note-meta.json'), '{}', 'utf8');
    await fs.mkdir(path.join(rootDir, 'projects'), { recursive: true });
    await fs.writeFile(path.join(rootDir, 'projects', 'alpha-plan.md'), '# Plan\nExecution steps', 'utf8');
    await fs.writeFile(path.join(rootDir, 'beta.MD'), '# Beta\nContains plan keyword in body', 'utf8');
    await fs.writeFile(path.join(rootDir, 'ignored.txt'), 'plan', 'utf8');

    const tree = await buildFileTree(rootDir);
    expect(tree.map((node) => node.title)).toEqual(['projects', 'beta.MD']);
    expect(tree[0]?.children?.map((node) => node.title)).toEqual(['alpha-plan.md']);

    const results = await searchNotes(rootDir, 'plan', { limit: 10 });
    expect(results.map((item) => item.title)).toEqual(['alpha-plan.md', 'beta.MD']);
    expect(results[0]?.matchType).toBe('title');
    expect(results[1]?.matchType).toBe('content');
  });

  it('validates writable note targets and move targets', async () => {
    await fs.mkdir(path.join(rootDir, 'folder', 'nested'), { recursive: true });
    await fs.writeFile(path.join(rootDir, 'note.md'), '# Note', 'utf8');

    await expect(assertWritableNoteTarget(path.join(rootDir, 'note.md'))).resolves.toBeUndefined();
    await expect(assertWritableNoteTarget(path.join(rootDir, 'missing.md'))).rejects.toMatchObject({
      code: 'NOTE_TARGET_MISSING',
    });
    await expect(assertWritableNoteTarget(path.join(rootDir, 'folder'))).rejects.toMatchObject({
      code: 'NOTE_TARGET_NOT_FILE',
    });

    await expect(
      assertValidMoveTarget(
        path.join(rootDir, 'folder'),
        path.join(rootDir, 'folder', 'nested', 'folder'),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_MOVE_TARGET' });
  });

  it('NT-5: allows case-only directory rename on win32/darwin while still blocking same-path and descendant moves', async () => {
    const projectDir = path.join(rootDir, 'project');
    await fs.mkdir(projectDir, { recursive: true });

    await expect(
      assertValidMoveTarget(projectDir, projectDir),
    ).rejects.toMatchObject({ code: 'INVALID_MOVE_TARGET' });

    await fs.mkdir(path.join(projectDir, 'sub'), { recursive: true });
    await expect(
      assertValidMoveTarget(projectDir, path.join(rootDir, 'Project', 'sub', 'moved')),
    ).rejects.toMatchObject({ code: 'INVALID_MOVE_TARGET' });

    if (process.platform === 'win32' || process.platform === 'darwin') {
      await expect(
        assertValidMoveTarget(projectDir, path.join(rootDir, 'Project', 'sub')),
      ).rejects.toMatchObject({ code: 'INVALID_MOVE_TARGET' });
      await expect(
        assertValidMoveTarget(projectDir, path.join(rootDir, 'Project')),
      ).resolves.toBeUndefined();

      // Sibling directory sharing the same name prefix must NOT be falsely rejected as nested
      const siblingDir = path.join(rootDir, 'project-extra');
      await fs.mkdir(siblingDir, { recursive: true });
      await expect(
        assertValidMoveTarget(projectDir, path.join(siblingDir, 'moved-project')),
      ).resolves.toBeUndefined();

      // Case-insensitive nested metadata migration and deletion must preserve suffix casing without ../ escape
      await writeNotesMetaToRoot(rootDir, {
        version: 1,
        docs: {
          'project/Sub/DeepNote.md': { tags: ['重点'], starred: true },
        },
      });
      await migrateNotesMetaOnPathChange(
        rootDir,
        path.join(rootDir, 'Project'),
        path.join(rootDir, 'Archive', 'Renamed'),
      );
      const migrated = await readNotesMetaFromRoot(rootDir);
      expect(migrated.docs['project/Sub/DeepNote.md']).toBeUndefined();
      expect(migrated.docs[path.join('Archive', 'Renamed', 'Sub', 'DeepNote.md')]).toEqual({
        tags: ['重点'],
        starred: true,
      });

      await cleanupNotesMetaOnDelete(rootDir, path.join(rootDir, 'archive', 'renamed'));
      const cleaned = await readNotesMetaFromRoot(rootDir);
      expect(cleaned.docs[path.join('Archive', 'Renamed', 'Sub', 'DeepNote.md')]).toBeUndefined();
    }
  });

  it('T10-06: writeMergedNotesMetaToRoot 增量合并元数据并在扫描时温和清理已确认不存在的条目', async () => {
    const rootDir = await fs.mkdtemp(path.join(tmpdir(), 'lm-notes-meta-merge-'));
    try {
      const keepFile = path.join(rootDir, 'keep.md');
      const keepUnlisted = path.join(rootDir, 'other.md');
      await fs.writeFile(keepFile, '# Keep', 'utf8');
      await fs.writeFile(keepUnlisted, '# Other', 'utf8');

      const { writeMergedNotesMetaToRoot } = await import('./notesFsCore');
      await writeMergedNotesMetaToRoot(rootDir, {
        docs: {
          'keep.md': { tags: ['alpha'], starred: true },
          'deleted.md': { tags: ['stale'], starred: false },
        },
      });
      const merged = await writeMergedNotesMetaToRoot(rootDir, {
        docs: {
          'other.md': { tags: ['beta'] },
        },
      });
      expect(merged.docs['keep.md']?.tags).toEqual(['alpha']);
      expect(merged.docs['other.md']?.tags).toEqual(['beta']);
      // writeMergedNotesMetaToRoot incrementally merges without deleting existing entries
      expect(merged.docs['deleted.md']?.tags).toEqual(['stale']);

      // buildFileTree gently prunes confirmed ENOENT entries while keeping existing files
      await buildFileTree(rootDir);
      const afterScan = await readNotesMetaFromRoot(rootDir);
      expect(afterScan.docs['keep.md']?.tags).toEqual(['alpha']);
      expect(afterScan.docs['other.md']?.tags).toEqual(['beta']);
      expect(afterScan.docs['deleted.md']).toBeUndefined();
    } finally {
      await fs.rm(rootDir, { recursive: true, force: true });
    }
  });

  it('LM-115: serializes concurrent writeMergedNotesMetaToRoot writes per root without losing updates', async () => {
    const rootDir = await fs.mkdtemp(path.join(tmpdir(), 'lm-notes-meta-lock-'));
    try {
      const { writeMergedNotesMetaToRoot } = await import('./notesFsCore');
      await Promise.all(
        Array.from({ length: 12 }, (_, idx) =>
          writeMergedNotesMetaToRoot(rootDir, {
            docs: { [`note-${idx}.md`]: { tags: [`t-${idx}`] } },
          }),
        ),
      );
      const finalMeta = await readNotesMetaFromRoot(rootDir);
      for (let idx = 0; idx < 12; idx += 1) {
        expect(finalMeta.docs[`note-${idx}.md`]?.tags).toEqual([`t-${idx}`]);
      }
    } finally {
      await fs.rm(rootDir, { recursive: true, force: true });
    }
  });

  it('getRelativeWithinRoot handles darwin/win32 case-insensitive roots without sibling collisions and stays case-sensitive on linux', () => {
    expect(getRelativeWithinRoot('/Users/Alice/Notes/Sub/A.md', '/users/alice/notes', 'darwin')).toBe('Sub/A.md');
    expect(getRelativeWithinRoot('/Users/Alice/Notes', '/users/alice/notes', 'darwin')).toBe('');
    expect(getRelativeWithinRoot('/Users/Alice/Notes-extra/A.md', '/users/alice/notes', 'darwin')).toBeNull();

    expect(getRelativeWithinRoot('C:\\Users\\Alice\\Notes\\Sub\\A.md', 'c:\\users\\alice\\notes', 'win32')).toBe('Sub\\A.md');
    expect(getRelativeWithinRoot('D:\\Users\\Alice\\Notes\\A.md', 'C:\\Users\\Alice\\Notes', 'win32')).toBeNull();

    expect(getRelativeWithinRoot('/Users/Alice/Notes/A.md', '/users/alice/notes', 'linux')).toBeNull();
    expect(getRelativeWithinRoot('/Users/Alice/Notes/A.md', '/Users/Alice/Notes', 'linux')).toBe('A.md');
  });
});

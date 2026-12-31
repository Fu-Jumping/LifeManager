// @vitest-environment node
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DBData } from '../../../src/types';
import { createFtsIndexRepository } from '../../storage/ftsIndexRepository';
import { ensureSchema } from '../../storage/schema';
import { executeAgentUndoToken } from './agentUndo';
import { verifyExpectedVersions } from './hitlGate';
import {
  classifyNotesFsError,
  createNotesTools,
  isWithinResolvedRoot,
  MAX_NOTE_FILE_BYTES,
  renameWithRetry,
} from './notesTools';
import { executeNotesUndoToken } from './notesUndo';
import type { AgentToolContext } from './toolContract';
import { createAgentToolRegistry } from './toolRegistry';

const sha256 = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

const makeContext = (overrides: Partial<AgentToolContext> = {}): AgentToolContext => ({
  runId: 'run-notes-1',
  sessionId: 'session-notes-1',
  nowIso: '2026-10-18T10:00:00.000Z',
  userInput: '整理笔记',
  ...overrides,
});

describe('notesTools (real fs + os.tmpdir + FTS5)', () => {
  let rootDir = '';
  let outsideDir = '';
  let db: Database.Database | null = null;

  beforeEach(async () => {
    rootDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-notes-root-'));
    outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-notes-outside-'));
    db = new Database(':memory:');
    ensureSchema(db);
  });

  afterEach(async () => {
    db?.close();
    db = null;
    if (rootDir) {
      await fs.rm(rootDir, { recursive: true, force: true });
    }
    if (outsideDir) {
      await fs.rm(outsideDir, { recursive: true, force: true });
    }
  });

  it('blocks path traversal, absolute outside paths, hidden paths, and non-.md files with path_denied', async () => {
    const outsideFile = path.join(outsideDir, 'secret.md');
    await fs.writeFile(outsideFile, '# Secret\noutside', 'utf8');
    await fs.mkdir(path.join(rootDir, '.hidden'), { recursive: true });
    await fs.writeFile(path.join(rootDir, '.hidden', 'secret.md'), '# Hidden', 'utf8');
    await fs.writeFile(path.join(rootDir, '.env.md'), '# Dotfile', 'utf8');
    await fs.writeFile(path.join(rootDir, 'plain.txt'), 'plain text', 'utf8');
    await fs.mkdir(path.join(rootDir, 'study'), { recursive: true });

    const bus = createAgentToolRegistry(
      createNotesTools({ getNotesRoot: () => rootDir }),
    );

    const dangerousTargets = [
      '../secret.md',
      '..\\secret.md',
      'study/../../secret.md',
      outsideFile,
      '.hidden/secret.md',
      '.lifemanager/note-meta.json',
      '.env.md',
      'plain.txt',
      'note\0.md',
      '.',
    ];

    for (const target of dangerousTargets) {
      const readOutcome = await bus.executeToolCall(
        { id: `r-${target}`, name: 'notes.read', args: { relativePath: target } },
        makeContext(),
      );
      expect(readOutcome, `notes.read should deny ${target}`).toMatchObject({
        kind: 'blocked',
        code: 'path_denied',
        recoverable: false,
      });

      const createOutcome = await bus.executeToolCall(
        {
          id: `c-${target}`,
          name: 'notes.create_note',
          args: { relativePath: target, content: 'hack' },
        },
        makeContext({ approvedToolCallIds: new Set([`c-${target}`]) }),
      );
      expect(createOutcome, `notes.create_note should deny ${target}`).toMatchObject({
        kind: 'blocked',
        code: 'path_denied',
        recoverable: false,
      });
    }

    const hiddenSubDir = await bus.executeToolCall(
      { id: 'tree-hidden', name: 'notes.list_tree', args: { subDir: '.hidden' } },
      makeContext(),
    );
    expect(hiddenSubDir).toMatchObject({
      kind: 'blocked',
      code: 'path_denied',
      recoverable: false,
    });

    const escapeSubDir = await bus.executeToolCall(
      { id: 'tree-escape', name: 'notes.list_tree', args: { subDir: '../' } },
      makeContext(),
    );
    expect(escapeSubDir).toMatchObject({
      kind: 'blocked',
      code: 'path_denied',
      recoverable: false,
    });

    // 若操作系统允许创建符号链接，验证外部符号链接同样被拦截
    const symlinkPath = path.join(rootDir, 'escape-link.md');
    let symlinkCreated = false;
    try {
      await fs.symlink(outsideFile, symlinkPath);
      symlinkCreated = true;
    } catch {
      symlinkCreated = false;
    }
    if (symlinkCreated) {
      const symlinkRead = await bus.executeToolCall(
        { id: 'r-symlink', name: 'notes.read', args: { relativePath: 'escape-link.md' } },
        makeContext(),
      );
      expect(symlinkRead).toMatchObject({
        kind: 'blocked',
        code: 'path_denied',
        recoverable: false,
      });
    }
  });

  it('lists directory tree cleanly while ignoring hidden entries and non-.md files', async () => {
    await fs.mkdir(path.join(rootDir, '.lifemanager'), { recursive: true });
    await fs.writeFile(path.join(rootDir, '.lifemanager', 'note-meta.json'), '{}', 'utf8');
    await fs.mkdir(path.join(rootDir, 'study', 'math'), { recursive: true });
    await fs.writeFile(path.join(rootDir, 'study', 'math', 'calculus.md'), '# Calculus', 'utf8');
    await fs.writeFile(path.join(rootDir, 'study', 'notes.txt'), 'ignore', 'utf8');
    await fs.writeFile(path.join(rootDir, 'inbox.md'), '# Inbox', 'utf8');

    const bus = createAgentToolRegistry(
      createNotesTools({ getNotesRoot: () => rootDir }),
    );

    const treeOutcome = await bus.executeToolCall(
      { id: 't1', name: 'notes.list_tree', args: {} },
      makeContext(),
    );
    expect(treeOutcome.kind).toBe('ok');
    if (treeOutcome.kind === 'ok') {
      const entries = (treeOutcome.data as {
        entries: Array<{ relativePath: string; type: string; children?: Array<{ relativePath: string }> }>;
      }).entries;
      expect(entries.map((e) => e.relativePath)).toEqual(['study', 'inbox.md']);
      expect(entries[0]?.children?.map((c) => c.relativePath)).toEqual(['study/math']);
    }

    const missingSub = await bus.executeToolCall(
      { id: 't2', name: 'notes.list_tree', args: { subDir: 'missing-dir' } },
      makeContext(),
    );
    expect(missingSub).toMatchObject({
      kind: 'blocked',
      code: 'not_found',
      recoverable: true,
    });
  });

  it('notes.read returns full content without truncation, supports line range and markdown heading extraction', async () => {
    const longBody = '长文正文段落。'.repeat(80);
    const mdContent = [
      '# 课程总览',
      '',
      '```bash',
      '## 假标题不要匹配',
      'echo hello',
      '```',
      '',
      '## 学习目标',
      '掌握微积分基本定理。',
      longBody,
      '',
      '### 子目标',
      '每天做 3 道习题。',
      '',
      '## 参考书目',
      '同济高数第七版',
    ].join('\n');

    await fs.mkdir(path.join(rootDir, 'study'), { recursive: true });
    await fs.writeFile(path.join(rootDir, 'study', 'math.md'), mdContent, 'utf8');

    const bus = createAgentToolRegistry(
      createNotesTools({ getNotesRoot: () => rootDir }),
    );

    const fullOutcome = await bus.executeToolCall(
      { id: 'r1', name: 'notes.read', args: { relativePath: 'study/math.md' } },
      makeContext(),
    );
    expect(fullOutcome.kind).toBe('ok');
    if (fullOutcome.kind === 'ok') {
      const data = fullOutcome.data as {
        relativePath: string;
        content: string;
        totalLines: number;
        contentHash: string;
      };
      expect(data.relativePath).toBe('study/math.md');
      expect(data.content).toBe(mdContent);
      expect(data.content.length).toBeGreaterThan(500);
      expect(data.totalLines).toBe(16);
      expect(data.contentHash).toBe(sha256(mdContent));
    }

    const lineSliceOutcome = await bus.executeToolCall(
      {
        id: 'r2',
        name: 'notes.read',
        args: { relativePath: 'study/math.md', startLine: 12, endLine: 13 },
      },
      makeContext(),
    );
    expect(lineSliceOutcome.kind).toBe('ok');
    if (lineSliceOutcome.kind === 'ok') {
      expect((lineSliceOutcome.data as { content: string }).content).toBe(
        '### 子目标\n每天做 3 道习题。',
      );
    }

    const headingOutcome = await bus.executeToolCall(
      {
        id: 'r3',
        name: 'notes.read',
        args: { relativePath: 'study/math.md', heading: '学习目标' },
      },
      makeContext(),
    );
    expect(headingOutcome.kind).toBe('ok');
    if (headingOutcome.kind === 'ok') {
      const section = (headingOutcome.data as { content: string; startLine: number; endLine: number });
      expect(section.startLine).toBe(8);
      expect(section.endLine).toBe(14);
      expect(section.content).toContain('### 子目标');
      expect(section.content).not.toContain('## 参考书目');
    }

    const codeBlockHeading = await bus.executeToolCall(
      {
        id: 'r4',
        name: 'notes.read',
        args: { relativePath: 'study/math.md', heading: '假标题不要匹配' },
      },
      makeContext(),
    );
    expect(codeBlockHeading).toMatchObject({ kind: 'blocked', code: 'not_found' });
  });

  it('notes.search uses FTS5 when indexed and falls back to disk search cleanly', async () => {
    const ftsRepo = createFtsIndexRepository(db!);
    await fs.mkdir(path.join(rootDir, 'plans'), { recursive: true });
    await fs.writeFile(
      path.join(rootDir, 'plans', 'weekly.md'),
      '# 周计划\n这周要重点复习线性代数与矩阵分解。',
      'utf8',
    );

    // 1) 未进 FTS 索引时，自动回退磁盘 searchNotes 依然能查到
    const busWithEmptyFts = createAgentToolRegistry(
      createNotesTools({ getNotesRoot: () => rootDir, ftsRepo }),
    );
    const fallbackRes = await busWithEmptyFts.executeToolCall(
      { id: 's1', name: 'notes.search', args: { query: '矩阵分解' } },
      makeContext(),
    );
    expect(fallbackRes.kind).toBe('ok');
    if (fallbackRes.kind === 'ok') {
      const data = fallbackRes.data as {
        source: string;
        results: Array<{ relativePath: string }>;
      };
      expect(data.source).toBe('fs');
      expect(data.results[0]?.relativePath).toBe('plans/weekly.md');
    }

    // 2) 建立 FTS 索引后优先走 FTS
    ftsRepo.upsertNoteIndex({
      notePath: 'plans/weekly.md',
      title: 'weekly',
      content: '# 周计划\n这周要重点复习线性代数与矩阵分解。',
    });
    const ftsRes = await busWithEmptyFts.executeToolCall(
      { id: 's2', name: 'notes.search', args: { query: '矩阵分解' } },
      makeContext(),
    );
    expect(ftsRes.kind).toBe('ok');
    if (ftsRes.kind === 'ok') {
      const data = ftsRes.data as {
        source: string;
        results: Array<{ relativePath: string }>;
      };
      expect(data.source).toBe('fts');
      expect(data.results[0]?.relativePath).toBe('plans/weekly.md');
    }
  });

  it('notes.search hits projects/thesis-outline.md for multi-keyword query across empty FTS, unsynced FTS, and FTS LIKE fallback', async () => {
    const thesisContent = '# 毕业论文开题提纲\n采用中文预分词与 BM25 排序实现本地全量检索。';
    await fs.mkdir(path.join(rootDir, 'projects'), { recursive: true });
    await fs.writeFile(
      path.join(rootDir, 'projects', 'thesis-outline.md'),
      thesisContent,
      'utf8',
    );

    const query = '开题提纲 中文预分词 BM25';

    // 1) 空 FTS 场景：FTS 表无任何文档，自动回退磁盘搜索一次命中
    const ftsRepo = createFtsIndexRepository(db!);
    const bus = createAgentToolRegistry(
      createNotesTools({ getNotesRoot: () => rootDir, ftsRepo }),
    );
    const emptyFtsRes = await bus.executeToolCall(
      { id: 'multi-empty-fts', name: 'notes.search', args: { query } },
      makeContext(),
    );
    expect(emptyFtsRes.kind).toBe('ok');
    if (emptyFtsRes.kind === 'ok') {
      const data = emptyFtsRes.data as {
        source: string;
        results: Array<{ relativePath: string; excerpt: string }>;
      };
      expect(data.source).toBe('fs');
      expect(data.results.map((r) => r.relativePath)).toContain('projects/thesis-outline.md');
    }

    // 2) 未同步 FTS 场景：FTS 表已索引其他无关笔记，但未索引 thesis-outline.md，仍一次命中
    ftsRepo.upsertNoteIndex({
      notePath: 'plans/unrelated.md',
      title: 'unrelated',
      content: '# 无关记录\n今天天气不错。',
    });
    const unsyncedFtsRes = await bus.executeToolCall(
      { id: 'multi-unsynced-fts', name: 'notes.search', args: { query } },
      makeContext(),
    );
    expect(unsyncedFtsRes.kind).toBe('ok');
    if (unsyncedFtsRes.kind === 'ok') {
      const data = unsyncedFtsRes.data as {
        source: string;
        results: Array<{ relativePath: string }>;
      };
      expect(data.source).toBe('fs');
      expect(data.results.map((r) => r.relativePath)).toContain('projects/thesis-outline.md');
    }

    // 3) 多词 FTS LIKE 回退路径：当未预分词导致 FTS MATCH 返回 0 条且全部关键词均存在时，仍可在 FTS 表中通过严格 AND-LIKE 召回
    db!.prepare(
      'INSERT INTO "fts_notes" (note_path, content_hash, title, segmented_text, tags_text) VALUES (?, ?, ?, ?, ?)',
    ).run(
      'projects/thesis-outline.md',
      'hash-like-fallback',
      'thesis-outline',
      '毕业论文开题提纲采用中文预分词与BM25方法排序检索',
      '',
    );
    const likeFallbackFtsRes = await bus.executeToolCall(
      { id: 'multi-like-fallback-fts', name: 'notes.search', args: { query } },
      makeContext(),
    );
    expect(likeFallbackFtsRes.kind).toBe('ok');
    if (likeFallbackFtsRes.kind === 'ok') {
      const data = likeFallbackFtsRes.data as {
        source: string;
        results: Array<{ relativePath: string; matchSource: string }>;
      };
      expect(data.source).toBe('fts');
      expect(data.results[0]?.relativePath).toBe('projects/thesis-outline.md');
      expect(data.results[0]?.matchSource).toBe('like');
    }

    // 4) 完整同步 FTS 索引后走 FTS5 BM25 命中
    ftsRepo.upsertNoteIndex({
      notePath: 'projects/thesis-outline.md',
      title: 'thesis-outline',
      content: thesisContent,
    });
    const syncedFtsRes = await bus.executeToolCall(
      { id: 'multi-synced-fts', name: 'notes.search', args: { query } },
      makeContext(),
    );
    expect(syncedFtsRes.kind).toBe('ok');
    if (syncedFtsRes.kind === 'ok') {
      const data = syncedFtsRes.data as {
        source: string;
        results: Array<{ relativePath: string; matchSource: string }>;
      };
      expect(data.source).toBe('fts');
      expect(data.results[0]?.relativePath).toBe('projects/thesis-outline.md');
      expect(data.results[0]?.matchSource).toBe('fts');
    }
  });

  it('Tier B write tools require approval, populate expectedContentHash, persist changes, and sync FTS5', async () => {
    const ftsRepo = createFtsIndexRepository(db!);
    const bus = createAgentToolRegistry(
      createNotesTools({ getNotesRoot: () => rootDir, ftsRepo }),
    );

    // 1. notes.create_note: 未批准返回 needs_approval，且磁盘尚未创建
    const initialContent = '# 备忘录\n\n## 待办\n- 整理书桌\n\n## 总结\n今天效率不错';
    const createDraftRes = await bus.executeToolCall(
      {
        id: 'call-create-1',
        name: 'notes.create_note',
        args: { relativePath: 'daily/memo.md', content: initialContent },
      },
      makeContext(),
    );
    expect(createDraftRes.kind).toBe('needs_approval');
    await expect(fs.access(path.join(rootDir, 'daily', 'memo.md'))).rejects.toThrow();

    // 批准后创建成功并同步到 FTS5
    const createExecRes = await bus.executeToolCall(
      {
        id: 'call-create-1',
        name: 'notes.create_note',
        args: { relativePath: 'daily/memo.md', content: initialContent },
      },
      makeContext({ approvedToolCallIds: new Set(['call-create-1']) }),
    );
    expect(createExecRes.kind).toBe('ok');
    expect(await fs.readFile(path.join(rootDir, 'daily', 'memo.md'), 'utf8')).toBe(initialContent);
    expect(ftsRepo.searchNotes({ query: '整理书桌' }).map((n) => n.notePath)).toContain('daily/memo.md');

    // 再次创建同名文件直接阻断（version_conflict）
    const duplicateCreate = await bus.executeToolCall(
      {
        id: 'call-create-2',
        name: 'notes.create_note',
        args: { relativePath: 'daily/memo.md', content: '覆盖' },
      },
      makeContext({ approvedToolCallIds: new Set(['call-create-2']) }),
    );
    expect(duplicateCreate).toMatchObject({ kind: 'blocked', code: 'version_conflict' });

    // 2. notes.append_to_note: 暂停返回 expectedContentHash，批准后按 heading 追加并同步 FTS
    const appendDraftRes = await bus.executeToolCall(
      {
        id: 'call-append-1',
        name: 'notes.append_to_note',
        args: {
          relativePath: 'daily/memo.md',
          heading: '待办',
          content: '- 补充阅读论文',
        },
      },
      makeContext(),
    );
    expect(appendDraftRes.kind).toBe('needs_approval');
    if (appendDraftRes.kind === 'needs_approval') {
      expect(appendDraftRes.draft.expectedVersions).toEqual([
        {
          collection: 'notes',
          entityId: 'daily/memo.md',
          notePath: 'daily/memo.md',
          expectedContentHash: sha256(initialContent),
        },
      ]);
    }

    const appendExecRes = await bus.executeToolCall(
      {
        id: 'call-append-1',
        name: 'notes.append_to_note',
        args: {
          relativePath: 'daily/memo.md',
          heading: '待办',
          content: '- 补充阅读论文',
        },
      },
      makeContext({ approvedToolCallIds: new Set(['call-append-1']) }),
    );
    expect(appendExecRes.kind).toBe('ok');
    const afterAppend = await fs.readFile(path.join(rootDir, 'daily', 'memo.md'), 'utf8');
    expect(afterAppend).toBe('# 备忘录\n\n## 待办\n- 整理书桌\n- 补充阅读论文\n\n## 总结\n今天效率不错');
    expect(ftsRepo.searchNotes({ query: '补充阅读论文' })).toHaveLength(1);

    // 3. notes.update_note: 校验 expectedVersions 与 searchReplace（含 $1 特殊字符不损坏）
    const updateDraftRes = await bus.executeToolCall(
      {
        id: 'call-update-1',
        name: 'notes.update_note',
        args: {
          relativePath: 'daily/memo.md',
          searchReplace: {
            oldText: '今天效率不错',
            newText: '预算控制在 $100 以内，状态极佳',
          },
        },
      },
      makeContext(),
    );
    expect(updateDraftRes.kind).toBe('needs_approval');
    if (updateDraftRes.kind === 'needs_approval') {
      expect(updateDraftRes.draft.expectedVersions[0]?.expectedContentHash).toBe(
        sha256(afterAppend),
      );
    }

    // 过期的 expectedContentHash 触发 version_conflict
    const staleUpdate = await bus.executeToolCall(
      {
        id: 'call-update-stale',
        name: 'notes.update_note',
        args: {
          relativePath: 'daily/memo.md',
          content: '已被覆盖',
          expectedContentHash: 'stale-hash-000',
        },
      },
      makeContext({ approvedToolCallIds: new Set(['call-update-stale']) }),
    );
    expect(staleUpdate).toMatchObject({ kind: 'blocked', code: 'version_conflict' });

    // 批准后精准替换成功并同步 FTS
    const updateExecRes = await bus.executeToolCall(
      {
        id: 'call-update-1',
        name: 'notes.update_note',
        args: {
          relativePath: 'daily/memo.md',
          searchReplace: {
            oldText: '今天效率不错',
            newText: '预算控制在 $100 以内，状态极佳',
          },
        },
      },
      makeContext({ approvedToolCallIds: new Set(['call-update-1']) }),
    );
    expect(updateExecRes.kind).toBe('ok');
    const afterUpdate = await fs.readFile(path.join(rootDir, 'daily', 'memo.md'), 'utf8');
    expect(afterUpdate).toContain('预算控制在 $100 以内，状态极佳');
    expect(ftsRepo.searchNotes({ query: '状态极佳' })).toHaveLength(1);

    // 4. searchReplace 不唯一或不存在时精准报错
    await fs.writeFile(path.join(rootDir, 'daily', 'dup.md'), 'repeat\nrepeat\n', 'utf8');
    const ambiguousUpdate = await bus.executeToolCall(
      {
        id: 'call-dup',
        name: 'notes.update_note',
        args: {
          relativePath: 'daily/dup.md',
          searchReplace: { oldText: 'repeat', newText: 'once' },
        },
      },
      makeContext({ approvedToolCallIds: new Set(['call-dup']) }),
    );
    expect(ambiguousUpdate).toMatchObject({ kind: 'blocked', code: 'invalid_args' });

    const missingTargetReplace = await bus.executeToolCall(
      {
        id: 'call-miss',
        name: 'notes.update_note',
        args: {
          relativePath: 'daily/dup.md',
          searchReplace: { oldText: 'nonexistent', newText: 'once' },
        },
      },
      makeContext({ approvedToolCallIds: new Set(['call-miss']) }),
    );
    expect(missingTargetReplace).toMatchObject({ kind: 'blocked', code: 'not_found' });

    // 5. 支持通过 approvedIdempotencyKeys 放行，以及无 heading 末尾追加与整篇替换模式
    const endAppendDraft = await bus.executeToolCall(
      {
        id: 'call-end-append',
        name: 'notes.append_to_note',
        args: { relativePath: 'daily/dup.md', content: 'tail-line' },
      },
      makeContext(),
    );
    expect(endAppendDraft.kind).toBe('needs_approval');
    if (endAppendDraft.kind === 'needs_approval') {
      const approvedByKey = await bus.executeToolCall(
        {
          id: 'call-end-append',
          name: 'notes.append_to_note',
          args: { relativePath: 'daily/dup.md', content: 'tail-line' },
        },
        makeContext({ approvedIdempotencyKeys: new Set([endAppendDraft.draft.idempotencyKey]) }),
      );
      expect(approvedByKey.kind).toBe('ok');
      expect(await fs.readFile(path.join(rootDir, 'daily', 'dup.md'), 'utf8')).toBe(
        'repeat\nrepeat\ntail-line',
      );
    }

    const fullReplaceRes = await bus.executeToolCall(
      {
        id: 'call-full-replace',
        name: 'notes.update_note',
        args: { relativePath: 'daily/dup.md', content: '# Clean\nReplaced entirely' },
      },
      makeContext({ approvedToolCallIds: new Set(['call-full-replace']) }),
    );
    expect(fullReplaceRes.kind).toBe('ok');
    expect(await fs.readFile(path.join(rootDir, 'daily', 'dup.md'), 'utf8')).toBe(
      '# Clean\nReplaced entirely',
    );

    const invalidBoth = await bus.executeToolCall(
      {
        id: 'call-both',
        name: 'notes.update_note',
        args: {
          relativePath: 'daily/dup.md',
          content: 'a',
          searchReplace: { oldText: 'Clean', newText: 'Dirty' },
        },
      },
      makeContext(),
    );
    expect(invalidBoth).toMatchObject({ kind: 'blocked', code: 'invalid_args' });
  });

  it('supports meta_get/meta_set, create_dir, rename, move, soft_delete with FTS5 & note-meta sync and bypassHitlWithSnapshot', async () => {
    const ftsRepo = createFtsIndexRepository(db!);
    const bus = createAgentToolRegistry(
      createNotesTools({
        getNotesRoot: () => rootDir,
        ftsRepo,
        now: () => '2026-12-18T10:00:00.000Z',
      }),
    );

    const bypassCtx = makeContext({ bypassHitlWithSnapshot: true });

    // 1. create_dir requires HITL by default, skips when bypassHitlWithSnapshot=true
    const dirDraft = await bus.executeToolCall(
      { id: 'dir-draft', name: 'notes.create_dir', args: { relativePath: 'projects/sub' } },
      makeContext(),
    );
    expect(dirDraft.kind).toBe('needs_approval');

    const dirOk = await bus.executeToolCall(
      { id: 'dir-ok', name: 'notes.create_dir', args: { relativePath: 'projects/sub' } },
      bypassCtx,
    );
    expect(dirOk.kind).toBe('ok');
    expect((await fs.stat(path.join(rootDir, 'projects', 'sub'))).isDirectory()).toBe(true);

    // 2. create_note + meta_set + meta_get + FTS5 tags sync
    const createOk = await bus.executeToolCall(
      {
        id: 'create-ok',
        name: 'notes.create_note',
        args: { relativePath: 'projects/sub/alpha.md', content: '# Alpha\n初版内容' },
      },
      bypassCtx,
    );
    expect(createOk.kind).toBe('ok');

    const metaSetOk = await bus.executeToolCall(
      {
        id: 'meta-set',
        name: 'notes.meta_set',
        args: {
          relativePath: 'projects/sub/alpha.md',
          tags: ['重点', '复盘'],
          starred: true,
        },
      },
      bypassCtx,
    );
    expect(metaSetOk).toMatchObject({
      kind: 'ok',
      data: {
        relativePath: 'projects/sub/alpha.md',
        tags: ['重点', '复盘'],
        starred: true,
        previousMeta: { tags: [], starred: false },
      },
    });

    const metaGetOk = await bus.executeToolCall(
      {
        id: 'meta-get',
        name: 'notes.meta_get',
        args: { relativePath: 'projects/sub/alpha.md' },
      },
      makeContext(),
    );
    expect(metaGetOk).toMatchObject({
      kind: 'ok',
      data: {
        relativePath: 'projects/sub/alpha.md',
        tags: ['重点', '复盘'],
        starred: true,
      },
    });

    // 3. rename note file updates disk, note-meta.json, and FTS5 index
    const renameOk = await bus.executeToolCall(
      {
        id: 'rename-file',
        name: 'notes.rename',
        args: {
          sourcePath: 'projects/sub/alpha.md',
          targetPath: 'projects/sub/beta.md',
        },
      },
      bypassCtx,
    );
    expect(renameOk.kind).toBe('ok');
    await expect(fs.access(path.join(rootDir, 'projects', 'sub', 'alpha.md'))).rejects.toThrow();
    expect(await fs.readFile(path.join(rootDir, 'projects', 'sub', 'beta.md'), 'utf8')).toBe(
      '# Alpha\n初版内容',
    );
    expect(ftsRepo.searchNotes({ query: '初版内容' }).map((r) => r.notePath)).toEqual([
      'projects/sub/beta.md',
    ]);
    const metaAfterRename = await bus.executeToolCall(
      { id: 'meta-after-rename', name: 'notes.meta_get', args: { relativePath: 'projects/sub/beta.md' } },
      makeContext(),
    );
    expect(metaAfterRename).toMatchObject({
      kind: 'ok',
      data: { tags: ['重点', '复盘'], starred: true },
    });

    // 4. move directory moves nested notes, meta, and FTS5; blocks self-nesting
    const invalidSelfMove = await bus.executeToolCall(
      {
        id: 'move-self',
        name: 'notes.move',
        args: { sourcePath: 'projects/sub', targetPath: 'projects/sub/nested' },
      },
      bypassCtx,
    );
    expect(invalidSelfMove.kind).toBe('blocked');

    const mkdirArchive = await bus.executeToolCall(
      { id: 'dir-archive', name: 'notes.create_dir', args: { relativePath: 'archive' } },
      bypassCtx,
    );
    expect(mkdirArchive.kind).toBe('ok');

    const moveDirOk = await bus.executeToolCall(
      {
        id: 'move-dir',
        name: 'notes.move',
        args: { sourcePath: 'projects/sub', targetPath: 'archive/sub' },
      },
      bypassCtx,
    );
    expect(moveDirOk.kind).toBe('ok');
    expect(ftsRepo.searchNotes({ query: '初版内容' }).map((r) => r.notePath)).toEqual([
      'archive/sub/beta.md',
    ]);
    const metaAll = await bus.executeToolCall(
      { id: 'meta-all', name: 'notes.meta_get', args: {} },
      makeContext(),
    );
    expect(metaAll).toMatchObject({
      kind: 'ok',
      data: {
        docs: {
          'archive/sub/beta.md': { tags: ['重点', '复盘'], starred: true },
        },
      },
    });

    // 5. soft_delete moves into controlled trash, removes FTS5 + meta, returns restore metadata
    const deleteOk = await bus.executeToolCall(
      {
        id: 'soft-delete',
        name: 'notes.soft_delete',
        args: { relativePath: 'archive/sub/beta.md' },
      },
      bypassCtx,
    );
    expect(deleteOk.kind).toBe('ok');
    if (deleteOk.kind === 'ok') {
      const data = deleteOk.data as {
        relativePath: string;
        trashMethod: string;
        trashPath: string;
        deletedNotePaths: string[];
        previousMetaDocs: Record<string, unknown>;
      };
      expect(data.relativePath).toBe('archive/sub/beta.md');
      expect(data.trashMethod).toBe('controlled_trash');
      expect(data.deletedNotePaths).toEqual(['archive/sub/beta.md']);
      expect(data.previousMetaDocs).toHaveProperty('archive/sub/beta.md');
      expect(path.isAbsolute(data.trashPath)).toBe(false);
      expect(data.trashPath).toMatch(/^\.lifemanager\/trash\/[^/]+\/archive\/sub\/beta\.md$/);
      expect(await fs.readFile(path.join(rootDir, data.trashPath), 'utf8')).toBe('# Alpha\n初版内容');
    }
    await expect(fs.access(path.join(rootDir, 'archive', 'sub', 'beta.md'))).rejects.toThrow();
    expect(ftsRepo.searchNotes({ query: '初版内容' })).toEqual([]);
    const metaAfterDelete = await bus.executeToolCall(
      { id: 'meta-after-del', name: 'notes.meta_get', args: {} },
      makeContext(),
    );
    expect(metaAfterDelete).toMatchObject({
      kind: 'ok',
      data: { docs: {} },
    });
  });

  it('preserves existing FTS5 note tags on append/update and leaves no .tmp residue (L-4)', async () => {
    const ftsRepo = createFtsIndexRepository(db!);
    const bus = createAgentToolRegistry(
      createNotesTools({
        getNotesRoot: () => rootDir,
        ftsRepo,
        now: () => '2026-12-18T10:00:00.000Z',
      }),
    );
    const bypassCtx = makeContext({ bypassHitlWithSnapshot: true });

    const createRes = await bus.executeToolCall(
      {
        id: 'l4-create',
        name: 'notes.create_note',
        args: { relativePath: 'study/math.md', content: '# 高数笔记\n极限定义' },
      },
      bypassCtx,
    );
    expect(createRes.kind).toBe('ok');

    const metaRes = await bus.executeToolCall(
      {
        id: 'l4-meta',
        name: 'notes.meta_set',
        args: { relativePath: 'study/math.md', tags: ['考研', '高数'] },
      },
      bypassCtx,
    );
    expect(metaRes.kind).toBe('ok');

    const beforeSearch = await bus.executeToolCall(
      { id: 'l4-search-0', name: 'notes.search', args: { query: '考研' } },
      makeContext(),
    );
    expect(beforeSearch).toMatchObject({
      kind: 'ok',
      data: {
        source: 'fts',
        results: [expect.objectContaining({ relativePath: 'study/math.md', tags: ['考研', '高数'] })],
      },
    });

    const appendRes = await bus.executeToolCall(
      {
        id: 'l4-append',
        name: 'notes.append_to_note',
        args: { relativePath: 'study/math.md', content: '\n泰勒展开' },
      },
      bypassCtx,
    );
    expect(appendRes.kind).toBe('ok');

    const afterAppendSearch = await bus.executeToolCall(
      { id: 'l4-search-1', name: 'notes.search', args: { query: '考研' } },
      makeContext(),
    );
    expect(afterAppendSearch).toMatchObject({
      kind: 'ok',
      data: {
        source: 'fts',
        results: [expect.objectContaining({ relativePath: 'study/math.md', tags: ['考研', '高数'] })],
      },
    });

    const updateRes = await bus.executeToolCall(
      {
        id: 'l4-update',
        name: 'notes.update_note',
        args: {
          relativePath: 'study/math.md',
          searchReplace: { oldText: '泰勒展开', newText: '洛必达法则' },
        },
      },
      bypassCtx,
    );
    expect(updateRes.kind).toBe('ok');

    const afterUpdateSearch = await bus.executeToolCall(
      { id: 'l4-search-2', name: 'notes.search', args: { query: '考研' } },
      makeContext(),
    );
    expect(afterUpdateSearch).toMatchObject({
      kind: 'ok',
      data: {
        source: 'fts',
        results: [expect.objectContaining({ relativePath: 'study/math.md', tags: ['考研', '高数'] })],
      },
    });
    expect(ftsRepo.searchNotes({ query: '洛必达法则' })[0]?.tags).toEqual(['考研', '高数']);

    const studyFiles = await fs.readdir(path.join(rootDir, 'study'));
    expect(studyFiles.filter((f) => f.includes('.tmp'))).toEqual([]);
    const metaFiles = await fs.readdir(path.join(rootDir, '.lifemanager'));
    expect(metaFiles.filter((f) => f.includes('.tmp'))).toEqual([]);
  });

  it('Wave 3: enriches notes.list_tree & fs notes.search with tags/starred and restores soft-deleted notes via notes.restore', async () => {
    const ftsRepo = createFtsIndexRepository(db!);

    const bus = createAgentToolRegistry(
      createNotesTools({
        getNotesRoot: () => rootDir,
        ftsRepo,
        isNotesFtsInitialized: () => false, // force fs fallback on search
        now: () => '2026-12-22T09:00:00.000Z',
      }),
    );
    const bypassCtx = makeContext({ bypassHitlWithSnapshot: true });

    await bus.executeToolCall(
      {
        id: 'w3-create',
        name: 'notes.create_note',
        args: { relativePath: 'reading/summary.md', content: '# 读书笔记\n核心结论：持续积累' },
      },
      bypassCtx,
    );
    await bus.executeToolCall(
      {
        id: 'w3-meta',
        name: 'notes.meta_set',
        args: { relativePath: 'reading/summary.md', tags: ['阅读', '复盘'], starred: true },
      },
      bypassCtx,
    );

    const treeRes = await bus.executeToolCall(
      { id: 'w3-tree', name: 'notes.list_tree', args: {} },
      makeContext(),
    );
    expect(treeRes.kind).toBe('ok');
    if (treeRes.kind === 'ok') {
      const entries = (treeRes.data as { entries: Array<{ name: string; children?: Array<{ relativePath: string; tags?: string[]; starred?: boolean }> }> }).entries;
      const readingDir = entries.find((e) => e.name === 'reading');
      expect(readingDir?.children?.[0]).toMatchObject({
        relativePath: 'reading/summary.md',
        tags: ['阅读', '复盘'],
        starred: true,
      });
    }

    const searchFsRes = await bus.executeToolCall(
      { id: 'w3-search-fs', name: 'notes.search', args: { query: '持续积累' } },
      makeContext(),
    );
    expect(searchFsRes).toMatchObject({
      kind: 'ok',
      data: {
        source: 'fs',
        results: [
          expect.objectContaining({
            relativePath: 'reading/summary.md',
            tags: ['阅读', '复盘'],
            starred: true,
          }),
        ],
      },
    });

    const delRes = await bus.executeToolCall(
      { id: 'w3-del', name: 'notes.soft_delete', args: { relativePath: 'reading/summary.md' } },
      bypassCtx,
    );
    expect(delRes.kind).toBe('ok');
    const trashId = delRes.kind === 'ok' ? (delRes.data as { trashId?: string }).trashId : undefined;
    expect(trashId).toBeTruthy();

    const trashTree = await bus.executeToolCall(
      { id: 'w3-tree-trash', name: 'notes.list_tree', args: { includeTrash: true } },
      makeContext(),
    );
    expect(trashTree).toMatchObject({
      kind: 'ok',
      data: {
        trashItems: [expect.objectContaining({ trashId, relativePath: 'reading/summary.md' })],
      },
    });

    // notes.restore pauses for approval first (Tier B), then restores file + meta + FTS
    const restoreDraft = await bus.executeToolCall(
      { id: 'w3-restore', name: 'notes.restore', args: { relativePath: 'reading/summary.md' } },
      makeContext(),
    );
    expect(restoreDraft.kind).toBe('needs_approval');

    const restoreOk = await bus.executeToolCall(
      { id: 'w3-restore', name: 'notes.restore', args: { trashId } },
      bypassCtx,
    );
    expect(restoreOk.kind).toBe('ok');
    const restoredContent = await fs.readFile(path.join(rootDir, 'reading', 'summary.md'), 'utf8');
    expect(restoredContent).toContain('核心结论：持续积累');

    const metaAfter = await bus.executeToolCall(
      { id: 'w3-meta-after', name: 'notes.meta_get', args: { relativePath: 'reading/summary.md' } },
      makeContext(),
    );
    expect(metaAfter).toMatchObject({
      kind: 'ok',
      data: { tags: ['阅读', '复盘'], starred: true },
    });
    expect(ftsRepo.searchNotes({ query: '持续积累' })).toHaveLength(1);
  });

  it('RC-5: notes.create_note populates expectedContentHash: null on pause draft and detects created_concurrently via verifyExpectedVersions', async () => {
    const bus = createAgentToolRegistry(
      createNotesTools({ getNotesRoot: () => rootDir }),
    );

    const draftOutcome = await bus.executeToolCall(
      {
        id: 'call-create-occ-1',
        name: 'notes.create_note',
        args: { relativePath: 'plans/concurrent.md', content: '# 计划草案' },
      },
      makeContext(),
    );
    expect(draftOutcome.kind).toBe('needs_approval');
    if (draftOutcome.kind !== 'needs_approval') {
      throw new Error('expected needs_approval');
    }

    expect(draftOutcome.draft.expectedVersions).toEqual([
      {
        collection: 'notes',
        entityId: 'plans/concurrent.md',
        notePath: 'plans/concurrent.md',
        expectedContentHash: null,
      },
    ]);

    const readNoteContentHash = async (notePath: string): Promise<string | null> => {
      try {
        const text = await fs.readFile(path.join(rootDir, notePath), 'utf8');
        return sha256(text);
      } catch {
        return null;
      }
    };

    // Before file exists -> OCC passes
    const preCheck = await verifyExpectedVersions({
      snapshot: {} as never,
      expectedVersions: draftOutcome.draft.expectedVersions,
      readNoteContentHash,
    });
    expect(preCheck).toEqual({ ok: true });

    // User creates the file concurrently while approval card is waiting
    await fs.mkdir(path.join(rootDir, 'plans'), { recursive: true });
    await fs.writeFile(path.join(rootDir, 'plans', 'concurrent.md'), '# 用户抢先创建的内容', 'utf8');

    const postCheck = await verifyExpectedVersions({
      snapshot: {} as never,
      expectedVersions: draftOutcome.draft.expectedVersions,
      readNoteContentHash,
    });
    expect(postCheck.ok).toBe(false);
    if (!postCheck.ok) {
      expect(postCheck.conflicts).toEqual([
        expect.objectContaining({
          collection: 'notes',
          entityId: 'plans/concurrent.md',
          expected: null,
          reason: 'created_concurrently',
        }),
      ]);
    }
  });

  it('RC-5: supports one-click undo for all 8/9 notes write tools, sidecar snapshots (>128KB), conflict detection, force override, and path traversal denial', async () => {
    const ftsRepo = createFtsIndexRepository(db!);
    const onNotesMutated = vi.fn();
    const bus = createAgentToolRegistry(
      createNotesTools({
        getNotesRoot: () => rootDir,
        ftsRepo,
        onNotesMutated,
        now: () => '2026-12-22T10:00:00.000Z',
      }),
    );
    const bypassCtx = makeContext({ bypassHitlWithSnapshot: true });
    const mutateDBSpy = vi.fn(async <T,>(
      mutator: (draft: DBData) => { changedKeys: Array<keyof DBData>; result: T },
    ): Promise<T> => mutator({} as DBData).result);

    const undoNote = (undoToken: string, force = false) =>
      executeAgentUndoToken(
        { undoToken, force },
        {
          mutateDB: mutateDBSpy,
          getNotesRoot: () => rootDir,
          ftsRepo,
          onNotesMutated,
          now: () => '2026-12-22T10:05:00.000Z',
        },
      );

    // 1. notes.create_note -> conflict after manual edit -> force rollback
    const createRes = await bus.executeToolCall(
      {
        id: 'u-create',
        name: 'notes.create_note',
        args: { relativePath: 'undo/created.md', content: '# 初始笔记\n第一行' },
      },
      bypassCtx,
    );
    expect(createRes.kind).toBe('ok');
    if (createRes.kind !== 'ok' || !createRes.undoToken) throw new Error('expected undoToken');

    // Manual edit blocks normal undo
    await fs.writeFile(path.join(rootDir, 'undo', 'created.md'), '# 初始笔记\n用户手改内容', 'utf8');
    const createConflict = await undoNote(createRes.undoToken);
    expect(createConflict).toMatchObject({ ok: false, conflict: true });
    expect(await fs.readFile(path.join(rootDir, 'undo', 'created.md'), 'utf8')).toContain('用户手改内容');

    // force: true removes created note + cleans FTS
    const createForced = await undoNote(createRes.undoToken, true);
    expect(createForced.ok).toBe(true);
    await expect(fs.access(path.join(rootDir, 'undo', 'created.md'))).rejects.toThrow();
    expect(ftsRepo.searchNotes({ query: '初始笔记' })).toEqual([]);

    // 2. notes.create_dir -> conflict when non-empty -> force remove
    const dirRes = await bus.executeToolCall(
      { id: 'u-dir', name: 'notes.create_dir', args: { relativePath: 'undo/empty-folder' } },
      bypassCtx,
    );
    expect(dirRes.kind).toBe('ok');
    if (dirRes.kind !== 'ok' || !dirRes.undoToken) throw new Error('expected undoToken');
    await fs.writeFile(path.join(rootDir, 'undo', 'empty-folder', 'manual.md'), '# 手动放入', 'utf8');
    const dirConflict = await undoNote(dirRes.undoToken);
    expect(dirConflict).toMatchObject({ ok: false, conflict: true });
    const dirForce = await undoNote(dirRes.undoToken, true);
    expect(dirForce.ok).toBe(true);
    await expect(fs.access(path.join(rootDir, 'undo', 'empty-folder'))).rejects.toThrow();

    // Clean empty dir undo without force
    const dirRes2 = await bus.executeToolCall(
      { id: 'u-dir-2', name: 'notes.create_dir', args: { relativePath: 'undo/clean-folder' } },
      bypassCtx,
    );
    expect(dirRes2.kind).toBe('ok');
    if (dirRes2.kind !== 'ok' || !dirRes2.undoToken) throw new Error('expected undoToken');
    const dirUndoClean = await undoNote(dirRes2.undoToken);
    expect(dirUndoClean.ok).toBe(true);
    await expect(fs.access(path.join(rootDir, 'undo', 'clean-folder'))).rejects.toThrow();

    // 3. notes.append_to_note & notes.update_note (including >128KB sidecar snapshot)
    const baseRes = await bus.executeToolCall(
      {
        id: 'u-base',
        name: 'notes.create_note',
        args: { relativePath: 'undo/doc.md', content: '# 文档\n原始段落' },
      },
      bypassCtx,
    );
    expect(baseRes.kind).toBe('ok');
    const appendRes = await bus.executeToolCall(
      {
        id: 'u-append',
        name: 'notes.append_to_note',
        args: { relativePath: 'undo/doc.md', content: 'AI 追加的行' },
      },
      bypassCtx,
    );
    expect(appendRes.kind).toBe('ok');
    if (appendRes.kind !== 'ok' || !appendRes.undoToken) throw new Error('expected undoToken');
    await fs.writeFile(path.join(rootDir, 'undo', 'doc.md'), '# 文档\n原始段落\nAI 追加的行\n用户再补一行', 'utf8');
    expect(await undoNote(appendRes.undoToken)).toMatchObject({ ok: false, conflict: true });
    expect((await undoNote(appendRes.undoToken, true)).ok).toBe(true);
    expect(await fs.readFile(path.join(rootDir, 'undo', 'doc.md'), 'utf8')).toBe('# 文档\n原始段落');

    // Large file (>128KB) uses sidecar snapshot in .lifemanager/undo-snapshots/
    const largeOriginal = `# 大文件\n${'长文本内容测试行0123456789\n'.repeat(6500)}`;
    expect(Buffer.byteLength(largeOriginal, 'utf8')).toBeGreaterThan(128 * 1024);
    await fs.writeFile(path.join(rootDir, 'undo', 'large.md'), largeOriginal, 'utf8');
    const largeUpdate = await bus.executeToolCall(
      {
        id: 'u-large-upd',
        name: 'notes.update_note',
        args: { relativePath: 'undo/large.md', content: '# 精简版\n已替换' },
      },
      bypassCtx,
    );
    expect(largeUpdate.kind).toBe('ok');
    if (largeUpdate.kind !== 'ok' || !largeUpdate.undoToken) throw new Error('expected undoToken');
    const parsedLargeToken = JSON.parse(largeUpdate.undoToken) as {
      previousContentSnapshotId?: string;
      previousContent?: string;
    };
    expect(parsedLargeToken.previousContentSnapshotId).toBeTruthy();
    expect(parsedLargeToken.previousContent).toBeUndefined();
    const undoLarge = await undoNote(largeUpdate.undoToken);
    expect(undoLarge.ok).toBe(true);
    expect(await fs.readFile(path.join(rootDir, 'undo', 'large.md'), 'utf8')).toBe(largeOriginal);

    // 4. notes.meta_set -> conflict on manual meta change -> force restore
    const metaRes = await bus.executeToolCall(
      {
        id: 'u-meta',
        name: 'notes.meta_set',
        args: { relativePath: 'undo/doc.md', tags: ['工作'], starred: true },
      },
      bypassCtx,
    );
    expect(metaRes.kind).toBe('ok');
    if (metaRes.kind !== 'ok' || !metaRes.undoToken) throw new Error('expected undoToken');
    // Second manual meta change creates conflict for the first undoToken
    await bus.executeToolCall(
      {
        id: 'u-meta-manual',
        name: 'notes.meta_set',
        args: { relativePath: 'undo/doc.md', tags: ['工作', '手动补充'], starred: true },
      },
      bypassCtx,
    );
    expect(await undoNote(metaRes.undoToken)).toMatchObject({ ok: false, conflict: true });
    expect((await undoNote(metaRes.undoToken, true)).ok).toBe(true);
    const metaRestored = await bus.executeToolCall(
      { id: 'u-meta-get', name: 'notes.meta_get', args: { relativePath: 'undo/doc.md' } },
      makeContext(),
    );
    expect(metaRestored).toMatchObject({
      kind: 'ok',
      data: { tags: [], starred: false },
    });

    // 5. notes.rename & notes.move -> revert path + meta + FTS (plus conflict when original occupied or target edited)
    await bus.executeToolCall(
      {
        id: 'u-meta-for-rename',
        name: 'notes.meta_set',
        args: { relativePath: 'undo/doc.md', tags: ['核心'], starred: true },
      },
      bypassCtx,
    );
    const renameRes = await bus.executeToolCall(
      {
        id: 'u-rename',
        name: 'notes.rename',
        args: { sourcePath: 'undo/doc.md', targetPath: 'undo/doc-renamed.md' },
      },
      bypassCtx,
    );
    expect(renameRes.kind).toBe('ok');
    if (renameRes.kind !== 'ok' || !renameRes.undoToken) throw new Error('expected undoToken');

    // Original spot occupied -> conflict
    await fs.writeFile(path.join(rootDir, 'undo', 'doc.md'), '# 占坑文件', 'utf8');
    expect(await undoNote(renameRes.undoToken)).toMatchObject({ ok: false, conflict: true });
    await fs.unlink(path.join(rootDir, 'undo', 'doc.md'));

    // Normal revert succeeds & restores meta and FTS
    expect((await undoNote(renameRes.undoToken)).ok).toBe(true);
    expect(await fs.readFile(path.join(rootDir, 'undo', 'doc.md'), 'utf8')).toBe('# 文档\n原始段落');
    expect(ftsRepo.searchNotes({ query: '原始段落' }).map((n) => n.notePath)).toContain('undo/doc.md');
    const metaAfterRevert = await bus.executeToolCall(
      { id: 'u-meta-revert', name: 'notes.meta_get', args: { relativePath: 'undo/doc.md' } },
      makeContext(),
    );
    expect(metaAfterRevert).toMatchObject({
      kind: 'ok',
      data: { tags: ['核心'], starred: true },
    });

    // notes.move undo
    await bus.executeToolCall(
      { id: 'u-move-dir', name: 'notes.create_dir', args: { relativePath: 'moved' } },
      bypassCtx,
    );
    const moveRes = await bus.executeToolCall(
      {
        id: 'u-move',
        name: 'notes.move',
        args: { sourcePath: 'undo/doc.md', targetPath: 'moved/doc.md' },
      },
      bypassCtx,
    );
    expect(moveRes.kind).toBe('ok');
    if (moveRes.kind !== 'ok' || !moveRes.undoToken) throw new Error('expected undoToken');
    expect((await undoNote(moveRes.undoToken)).ok).toBe(true);
    expect(await fs.readFile(path.join(rootDir, 'undo', 'doc.md'), 'utf8')).toBe('# 文档\n原始段落');

    // 6. notes.soft_delete (controlled trash) -> undo restores file + meta + FTS; system trash emits NO undoToken
    const delRes = await bus.executeToolCall(
      { id: 'u-del', name: 'notes.soft_delete', args: { relativePath: 'undo/doc.md' } },
      bypassCtx,
    );
    expect(delRes.kind).toBe('ok');
    if (delRes.kind !== 'ok' || !delRes.undoToken) throw new Error('expected undoToken');
    await expect(fs.access(path.join(rootDir, 'undo', 'doc.md'))).rejects.toThrow();

    expect((await undoNote(delRes.undoToken)).ok).toBe(true);
    expect(await fs.readFile(path.join(rootDir, 'undo', 'doc.md'), 'utf8')).toBe('# 文档\n原始段落');
    expect(ftsRepo.searchNotes({ query: '原始段落' }).map((n) => n.notePath)).toContain('undo/doc.md');

    const systemTrashBus = createAgentToolRegistry(
      createNotesTools({
        getNotesRoot: () => rootDir,
        trashItem: async (absPath) => {
          await fs.unlink(absPath);
        },
      }),
    );
    await fs.writeFile(path.join(rootDir, 'undo', 'sys-trash.md'), '# 系统回收站', 'utf8');
    const sysDelRes = await systemTrashBus.executeToolCall(
      { id: 'u-sys-del', name: 'notes.soft_delete', args: { relativePath: 'undo/sys-trash.md' } },
      bypassCtx,
    );
    expect(sysDelRes.kind).toBe('ok');
    if (sysDelRes.kind === 'ok') {
      expect(sysDelRes.undoToken).toBeUndefined();
    }

    // 7. notes.restore -> notes-redelete-restored undo (plus conflict after edit -> force)
    const delForRestore = await bus.executeToolCall(
      { id: 'u-del2', name: 'notes.soft_delete', args: { relativePath: 'undo/doc.md' } },
      bypassCtx,
    );
    expect(delForRestore.kind).toBe('ok');
    const trashId = delForRestore.kind === 'ok' ? (delForRestore.data as { trashId?: string }).trashId : undefined;
    const restoreRes = await bus.executeToolCall(
      { id: 'u-restore', name: 'notes.restore', args: { trashId } },
      bypassCtx,
    );
    expect(restoreRes.kind).toBe('ok');
    if (restoreRes.kind !== 'ok' || !restoreRes.undoToken) throw new Error('expected undoToken');
    await fs.writeFile(path.join(rootDir, 'undo', 'doc.md'), '# 恢复后手改', 'utf8');
    expect(await undoNote(restoreRes.undoToken)).toMatchObject({ ok: false, conflict: true });
    expect((await undoNote(restoreRes.undoToken, true)).ok).toBe(true);
    await expect(fs.access(path.join(rootDir, 'undo', 'doc.md'))).rejects.toThrow();

    // 8. Security: forged path traversal / hidden path / bad snapshotId / bad trashId tokens are rejected
    const outsideSecret = path.join(outsideDir, 'must-stay.md');
    await fs.writeFile(outsideSecret, '# 不可删除的外部文件', 'utf8');
    const maliciousTokens = [
      JSON.stringify({ kind: 'notes-create-rollback', domain: 'notes', relativePath: '../must-stay.md' }),
      JSON.stringify({ kind: 'notes-create-rollback', domain: 'notes', relativePath: outsideSecret }),
      JSON.stringify({ kind: 'notes-create-rollback', domain: 'notes', relativePath: '.lifemanager/note-meta.json' }),
      JSON.stringify({
        kind: 'notes-restore-content',
        domain: 'notes',
        relativePath: 'undo/large.md',
        previousContentSnapshotId: '../../escape',
      }),
      JSON.stringify({
        kind: 'notes-restore-trash',
        domain: 'notes',
        trashId: '../escape',
        relativePath: 'undo/doc.md',
      }),
    ];
    for (const badToken of maliciousTokens) {
      const res = await undoNote(badToken, true);
      expect(res.ok).toBe(false);
    }
    expect(await fs.readFile(outsideSecret, 'utf8')).toBe('# 不可删除的外部文件');
    expect(mutateDBSpy).not.toHaveBeenCalled();
    expect(onNotesMutated).toHaveBeenCalled();
  });

  it('Stage 2: enforces OCC version_conflict and content-aware duplicate_idempotency across create_dir, meta_set, directory rename/soft_delete, and restore', async () => {
    const ftsRepo = createFtsIndexRepository(db!);
    const bus = createAgentToolRegistry(
      createNotesTools({
        getNotesRoot: () => rootDir,
        ftsRepo,
        now: () => '2026-12-23T10:00:00.000Z',
      }),
    );

    // 1. notes.create_dir OCC: directory created concurrently between draft and approve -> version_conflict
    const dirDraft = await bus.executeToolCall(
      { id: 'occ-dir-1', name: 'notes.create_dir', args: { relativePath: 'occ-folder' } },
      makeContext(),
    );
    expect(dirDraft.kind).toBe('needs_approval');
    if (dirDraft.kind === 'needs_approval') {
      expect(dirDraft.draft.expectedVersions.length).toBeGreaterThan(0);
    }
    await fs.mkdir(path.join(rootDir, 'occ-folder'), { recursive: true });
    const dirConflict = await bus.executeToolCall(
      { id: 'occ-dir-1', name: 'notes.create_dir', args: { relativePath: 'occ-folder' } },
      makeContext({ approvedToolCallIds: new Set(['occ-dir-1']) }),
    );
    expect(dirConflict).toMatchObject({ kind: 'blocked', code: 'version_conflict' });

    // 2. notes.meta_set OCC: metadata mutated concurrently between draft and approve -> version_conflict
    await fs.writeFile(path.join(rootDir, 'occ-folder', 'doc.md'), '# OCC\n初始内容', 'utf8');
    const metaDraft = await bus.executeToolCall(
      {
        id: 'occ-meta-1',
        name: 'notes.meta_set',
        args: { relativePath: 'occ-folder/doc.md', tags: ['AI标签'], starred: true },
      },
      makeContext(),
    );
    expect(metaDraft.kind).toBe('needs_approval');

    // Concurrent meta change via another approved call
    const concurrentMeta = await bus.executeToolCall(
      {
        id: 'occ-meta-concurrent',
        name: 'notes.meta_set',
        args: { relativePath: 'occ-folder/doc.md', tags: ['用户标签'], starred: false },
      },
      makeContext({ bypassHitlWithSnapshot: true }),
    );
    expect(concurrentMeta.kind).toBe('ok');

    const metaConflict = await bus.executeToolCall(
      {
        id: 'occ-meta-1',
        name: 'notes.meta_set',
        args: { relativePath: 'occ-folder/doc.md', tags: ['AI标签'], starred: true },
      },
      makeContext({ approvedToolCallIds: new Set(['occ-meta-1']) }),
    );
    expect(metaConflict).toMatchObject({ kind: 'blocked', code: 'version_conflict' });

    // Replaying exact same approved meta_set triggers duplicate_idempotency
    const metaReplay = await bus.executeToolCall(
      {
        id: 'occ-meta-concurrent',
        name: 'notes.meta_set',
        args: { relativePath: 'occ-folder/doc.md', tags: ['用户标签'], starred: false },
      },
      makeContext({ bypassHitlWithSnapshot: true }),
    );
    expect(metaReplay).toMatchObject({ kind: 'blocked', code: 'duplicate_idempotency' });

    // 3. Directory notes.rename OCC: file inside directory edited between draft and approve -> version_conflict
    const renDraft = await bus.executeToolCall(
      {
        id: 'occ-ren-dir',
        name: 'notes.rename',
        args: { sourcePath: 'occ-folder', targetPath: 'occ-folder-renamed' },
      },
      makeContext(),
    );
    expect(renDraft.kind).toBe('needs_approval');
    await fs.writeFile(path.join(rootDir, 'occ-folder', 'doc.md'), '# OCC\n用户刚改过', 'utf8');
    const renConflict = await bus.executeToolCall(
      {
        id: 'occ-ren-dir',
        name: 'notes.rename',
        args: { sourcePath: 'occ-folder', targetPath: 'occ-folder-renamed' },
      },
      makeContext({ approvedToolCallIds: new Set(['occ-ren-dir']) }),
    );
    expect(renConflict).toMatchObject({ kind: 'blocked', code: 'version_conflict' });

    // 4. Directory notes.soft_delete OCC: new file added in directory between draft and approve -> version_conflict
    const delDraft = await bus.executeToolCall(
      {
        id: 'occ-del-dir',
        name: 'notes.soft_delete',
        args: { relativePath: 'occ-folder' },
      },
      makeContext(),
    );
    expect(delDraft.kind).toBe('needs_approval');
    await fs.writeFile(path.join(rootDir, 'occ-folder', 'extra.md'), '# 新增文件', 'utf8');
    const delConflict = await bus.executeToolCall(
      {
        id: 'occ-del-dir',
        name: 'notes.soft_delete',
        args: { relativePath: 'occ-folder' },
      },
      makeContext({ approvedToolCallIds: new Set(['occ-del-dir']) }),
    );
    expect(delConflict).toMatchObject({ kind: 'blocked', code: 'version_conflict' });

    // 5. notes.restore OCC: target path concurrently recreated between draft and approve -> version_conflict
    const actualDel = await bus.executeToolCall(
      {
        id: 'occ-del-file-ok',
        name: 'notes.soft_delete',
        args: { relativePath: 'occ-folder/extra.md' },
      },
      makeContext({ bypassHitlWithSnapshot: true }),
    );
    expect(actualDel.kind).toBe('ok');
    const trashId = actualDel.kind === 'ok'
      ? (actualDel.data as { trashId?: string }).trashId
      : undefined;
    expect(trashId).toBeTruthy();

    const restoreDraft = await bus.executeToolCall(
      {
        id: 'occ-restore-1',
        name: 'notes.restore',
        args: { trashId },
      },
      makeContext(),
    );
    expect(restoreDraft.kind).toBe('needs_approval');

    await fs.writeFile(path.join(rootDir, 'occ-folder', 'extra.md'), '# 占坑新文件', 'utf8');
    const restoreConflict = await bus.executeToolCall(
      {
        id: 'occ-restore-1',
        name: 'notes.restore',
        args: { trashId },
      },
      makeContext({ approvedToolCallIds: new Set(['occ-restore-1']) }),
    );
    expect(restoreConflict).toMatchObject({ kind: 'blocked', code: 'version_conflict' });
  });

  it('AI-017/018/158/188: meta_set merges incrementally, readTrashManifests rejects traversal, search drops deleted FTS hits, and ADS/foreign trash meta keys are blocked', async () => {
    const ftsRepo = createFtsIndexRepository(db!);
    const bus = createAgentToolRegistry(
      createNotesTools({
        getNotesRoot: () => rootDir,
        ftsRepo,
        now: () => '2026-12-27T10:00:00.000Z',
      }),
    );
    const bypass = makeContext({ bypassHitlWithSnapshot: true });

    await bus.executeToolCall(
      { id: 'c-a', name: 'notes.create_note', args: { relativePath: 'a.md', content: '笔记 A' } },
      bypass,
    );
    await bus.executeToolCall(
      { id: 'c-b', name: 'notes.create_note', args: { relativePath: 'b.md', content: '笔记 B' } },
      bypass,
    );

    // AI-017: prepare meta_set for A, concurrently modify B's meta, then approve A -> B's meta must survive!
    const metaDraft = await bus.executeToolCall(
      { id: 'm-a', name: 'notes.meta_set', args: { relativePath: 'a.md', tags: ['标签A'] } },
      makeContext(),
    );
    expect(metaDraft.kind).toBe('needs_approval');
    await bus.executeToolCall(
      { id: 'm-b', name: 'notes.meta_set', args: { relativePath: 'b.md', tags: ['标签B'], starred: true } },
      bypass,
    );
    const metaApprove = await bus.executeToolCall(
      { id: 'm-a', name: 'notes.meta_set', args: { relativePath: 'a.md', tags: ['标签A'] } },
      makeContext({ approvedToolCallIds: new Set(['m-a']) }),
    );
    expect(metaApprove.kind).toBe('ok');
    const finalMeta = await bus.executeToolCall({ id: 'm-get', name: 'notes.meta_get', args: {} }, makeContext());
    expect(finalMeta).toMatchObject({
      kind: 'ok',
      data: {
        docs: {
          'a.md': { tags: ['标签A'] },
          'b.md': { tags: ['标签B'], starred: true },
        },
      },
    });

    // AI-188: ADS colon segment blocked in notes.read
    const adsRes = await bus.executeToolCall(
      { id: 'ads-1', name: 'notes.read', args: { relativePath: 'a.md:stream.md' } },
      makeContext(),
    );
    expect(adsRes).toMatchObject({ kind: 'blocked', code: 'path_denied' });

    // AI-158: FTS ghost hit whose backing file was deleted externally is excluded
    await fs.unlink(path.join(rootDir, 'b.md'));
    const ghostSearch = await bus.executeToolCall(
      { id: 'ghost-s', name: 'notes.search', args: { query: '笔记 B' } },
      makeContext(),
    );
    expect(ghostSearch).toMatchObject({ kind: 'ok', data: { results: [], total: 0 } });

    // AI-018: tampered trash manifest with '..' is ignored
    const evilBucket = path.join(rootDir, '.lifemanager', 'trash', 'evil-1');
    await fs.mkdir(evilBucket, { recursive: true });
    await fs.writeFile(
      path.join(evilBucket, 'trash-manifest.json'),
      JSON.stringify({
        version: 1,
        trashId: 'evil-1',
        relativePath: '../../outside.md',
        targetType: 'file',
        deletedAt: '2026-12-27T09:00:00.000Z',
        deletedNotePaths: [],
        previousMetaDocs: {},
      }),
      'utf8',
    );
    const evilRestore = await bus.executeToolCall(
      { id: 'evil-r', name: 'notes.restore', args: { trashId: 'evil-1' } },
      bypass,
    );
    expect(evilRestore).toMatchObject({ kind: 'blocked', code: 'not_found' });

    // AI-188: foreign key in trash manifest previousMetaDocs is not injected
    const validDel = await bus.executeToolCall(
      { id: 'vd-a', name: 'notes.soft_delete', args: { relativePath: 'a.md' } },
      bypass,
    );
    expect(validDel.kind).toBe('ok');
    const trashId = validDel.kind === 'ok' ? (validDel.data as { trashId?: string }).trashId! : '';
    const manifestPath = path.join(rootDir, '.lifemanager', 'trash', trashId, 'trash-manifest.json');
    const rawManifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'));
    rawManifest.previousMetaDocs['other.md'] = { tags: ['污染'], starred: true };
    await fs.writeFile(manifestPath, JSON.stringify(rawManifest), 'utf8');
    const restoreOk = await bus.executeToolCall(
      { id: 'vr-a', name: 'notes.restore', args: { trashId } },
      bypass,
    );
    expect(restoreOk.kind).toBe('ok');
    const metaAfter = await bus.executeToolCall({ id: 'm-after', name: 'notes.meta_get', args: {} }, makeContext());
    expect(metaAfter.kind).toBe('ok');
    if (metaAfter.kind === 'ok') {
      const docs = (metaAfter.data as { docs: Record<string, unknown> }).docs;
      expect(docs['other.md']).toBeUndefined();
      expect(docs['a.md']).toMatchObject({ tags: ['标签A'] });
    }
  });

  it('LM-045: rejects FTS hits whose parent directory is a symlink/junction escaping notesRoot', async () => {
    const outsideSubDir = path.join(outsideDir, 'linked-sub');
    await fs.mkdir(outsideSubDir, { recursive: true });
    await fs.writeFile(path.join(outsideSubDir, 'secret-note.md'), '# 越界秘密\n关键词ZebraToken', 'utf8');

    const linkPath = path.join(rootDir, 'sub');
    await fs.symlink(outsideSubDir, linkPath, process.platform === 'win32' ? 'junction' : 'dir');

    const ftsRepo = createFtsIndexRepository(db!);
    ftsRepo.syncNotesBatch([
      {
        notePath: 'sub/secret-note.md',
        title: '越界秘密',
        content: '关键词ZebraToken',
        tags: [],
        mtimeMs: Date.now(),
      },
    ]);

    const bus = createAgentToolRegistry(
      createNotesTools({
        getNotesRoot: () => rootDir,
        ftsRepo,
        isNotesFtsInitialized: () => true,
      }),
    );

    const searchRes = await bus.executeToolCall(
      { id: 'search-symlink', name: 'notes.search', args: { query: 'ZebraToken' } },
      makeContext(),
    );
    expect(searchRes.kind).toBe('ok');
    if (searchRes.kind === 'ok') {
      const results = (searchRes.data as { results: Array<{ relativePath: string }> }).results;
      expect(results.some((r) => r.relativePath.includes('secret-note.md'))).toBe(false);
    }
  });

  it('LM-114: refuses soft_delete controlled_trash when .lifemanager/trash is a symlink/junction escaping root', async () => {
    await fs.writeFile(path.join(rootDir, 'victim.md'), '# 不可搬出根目录', 'utf8');
    const escapedTrash = path.join(outsideDir, 'evil-trash');
    await fs.mkdir(escapedTrash, { recursive: true });
    await fs.mkdir(path.join(rootDir, '.lifemanager'), { recursive: true });
    await fs.symlink(
      escapedTrash,
      path.join(rootDir, '.lifemanager', 'trash'),
      process.platform === 'win32' ? 'junction' : 'dir',
    );

    const bus = createAgentToolRegistry(
      createNotesTools({ getNotesRoot: () => rootDir }),
    );
    const delRes = await bus.executeToolCall(
      { id: 'lm114-del', name: 'notes.soft_delete', args: { relativePath: 'victim.md' } },
      makeContext({ bypassHitlWithSnapshot: true }),
    );
    expect(delRes).toMatchObject({ kind: 'blocked', code: 'path_denied' });
    expect(await fs.readFile(path.join(rootDir, 'victim.md'), 'utf8')).toBe('# 不可搬出根目录');
  });

  it('A-TL-01 (P0): force notes-restore-trash and notes-revert-path preserve existing live notes when payload is oversized, symlinked, or rename fails', async () => {
    // 1. notes-restore-trash: oversized directory in trash + live occupied directory
    const liveDir = path.join(rootDir, 'proj');
    await fs.mkdir(liveDir, { recursive: true });
    await fs.writeFile(path.join(liveDir, 'live.md'), '# 线上重要笔记', 'utf8');

    const trashId = 'trash-oversize-dir-1';
    const bucketDir = path.join(rootDir, '.lifemanager', 'trash', trashId);
    const payloadDir = path.join(bucketDir, 'proj');
    await fs.mkdir(payloadDir, { recursive: true });
    await fs.writeFile(path.join(payloadDir, 'huge.md'), Buffer.alloc(MAX_NOTE_FILE_BYTES + 16, 0x61));
    await fs.writeFile(
      path.join(bucketDir, 'trash-manifest.json'),
      JSON.stringify({
        version: 1,
        trashId,
        relativePath: 'proj',
        targetType: 'directory',
        deletedAt: '2026-12-29T01:00:00.000Z',
        deletedNotePaths: ['proj/huge.md'],
        previousMetaDocs: {},
      }),
      'utf8',
    );

    const restoreOversize = await executeNotesUndoToken(
      { kind: 'notes-restore-trash', domain: 'notes', trashId, relativePath: 'proj', targetType: 'directory' },
      { getNotesRoot: () => rootDir, force: true, nowIso: '2026-12-29T02:00:00.000Z' },
    );
    expect(restoreOversize.ok).toBe(false);
    expect(await fs.readFile(path.join(liveDir, 'live.md'), 'utf8')).toBe('# 线上重要笔记');

    // 2. notes-restore-trash: symlink payload must NOT delete existing live file
    await fs.writeFile(path.join(rootDir, 'keep.md'), '# 必须保留', 'utf8');
    const outsideSecret = path.join(outsideDir, 'secret.md');
    await fs.writeFile(outsideSecret, 'secret', 'utf8');
    const symTrashId = 'trash-sym-1';
    const symBucket = path.join(rootDir, '.lifemanager', 'trash', symTrashId);
    await fs.mkdir(symBucket, { recursive: true });
    await fs.symlink(outsideSecret, path.join(symBucket, 'keep.md'));
    await fs.writeFile(
      path.join(symBucket, 'trash-manifest.json'),
      JSON.stringify({
        version: 1,
        trashId: symTrashId,
        relativePath: 'keep.md',
        targetType: 'file',
        deletedAt: '2026-12-29T01:00:00.000Z',
        deletedNotePaths: ['keep.md'],
        previousMetaDocs: {},
      }),
      'utf8',
    );
    const restoreSym = await executeNotesUndoToken(
      { kind: 'notes-restore-trash', domain: 'notes', trashId: symTrashId, relativePath: 'keep.md', targetType: 'file' },
      { getNotesRoot: () => rootDir, force: true, nowIso: '2026-12-29T02:00:00.000Z' },
    );
    expect(restoreSym.ok).toBe(false);
    expect(await fs.readFile(path.join(rootDir, 'keep.md'), 'utf8')).toBe('# 必须保留');

    // 3. notes-restore-trash: rename failure after backup restores original note intact
    const okTrashId = 'trash-ebusy-1';
    const okBucket = path.join(rootDir, '.lifemanager', 'trash', okTrashId);
    await fs.mkdir(okBucket, { recursive: true });
    await fs.writeFile(path.join(okBucket, 'keep.md'), '# 回收站旧版本', 'utf8');
    await fs.writeFile(
      path.join(okBucket, 'trash-manifest.json'),
      JSON.stringify({
        version: 1,
        trashId: okTrashId,
        relativePath: 'keep.md',
        targetType: 'file',
        deletedAt: '2026-12-29T01:00:00.000Z',
        deletedNotePaths: ['keep.md'],
        previousMetaDocs: {},
      }),
      'utf8',
    );
    const realRename = fs.rename.bind(fs);
    const renameSpy = vi.spyOn(fs, 'rename').mockImplementation(async (oldP, newP) => {
      if (String(oldP) === path.join(okBucket, 'keep.md')) {
        const err = new Error('resource busy') as NodeJS.ErrnoException;
        err.code = 'EXDEV';
        throw err;
      }
      return realRename(oldP, newP);
    });
    try {
      const failedSwap = await executeNotesUndoToken(
        { kind: 'notes-restore-trash', domain: 'notes', trashId: okTrashId, relativePath: 'keep.md', targetType: 'file' },
        { getNotesRoot: () => rootDir, force: true, nowIso: '2026-12-29T02:00:00.000Z' },
      );
      expect(failedSwap.ok).toBe(false);
      expect(await fs.readFile(path.join(rootDir, 'keep.md'), 'utf8')).toBe('# 必须保留');
    } finally {
      renameSpy.mockRestore();
    }

    // 4. notes-revert-path: oversized target must NOT delete occupied source
    await fs.writeFile(path.join(rootDir, 'origin.md'), '# 原位置重要文件', 'utf8');
    await fs.writeFile(path.join(rootDir, 'moved-big.md'), Buffer.alloc(MAX_NOTE_FILE_BYTES + 16, 0x62));
    const revertOversize = await executeNotesUndoToken(
      { kind: 'notes-revert-path', domain: 'notes', sourcePath: 'origin.md', targetPath: 'moved-big.md', movedType: 'file' },
      { getNotesRoot: () => rootDir, force: true, nowIso: '2026-12-29T02:00:00.000Z' },
    );
    expect(revertOversize.ok).toBe(false);
    expect(await fs.readFile(path.join(rootDir, 'origin.md'), 'utf8')).toBe('# 原位置重要文件');

    // 5. notes-restore-trash: valid force swap succeeds and cleans up temp backup
    const goodForce = await executeNotesUndoToken(
      { kind: 'notes-restore-trash', domain: 'notes', trashId: okTrashId, relativePath: 'keep.md', targetType: 'file' },
      { getNotesRoot: () => rootDir, force: true, nowIso: '2026-12-29T02:00:00.000Z' },
    );
    expect(goodForce.ok).toBe(true);
    expect(await fs.readFile(path.join(rootDir, 'keep.md'), 'utf8')).toBe('# 回收站旧版本');
    const rootEntries = await fs.readdir(rootDir);
    expect(rootEntries.some((name) => name.includes('.~lm-undo-bak-'))).toBe(false);
  });

  it('A-TL-05 / A-TL-07 / A-TL-11 / A-TL-17 / A-TL-18: directory restore size check, manifest rollback, FTS best-effort/fallback, empty root block, and rename retry', async () => {
    // A-TL-07: empty getNotesRoot is blocked instead of resolving to process.cwd()
    const emptyRootBus = createAgentToolRegistry(createNotesTools({ getNotesRoot: () => '   ' }));
    const emptyRootRes = await emptyRootBus.executeToolCall(
      { id: 'empty-root', name: 'notes.list_tree', args: {} },
      makeContext(),
    );
    expect(emptyRootRes).toMatchObject({ kind: 'blocked', code: 'path_denied' });

    // A-TL-05: FTS failure on create_note preserves kind: 'ok' and undoToken
    const brokenFts = {
      upsertNoteIndex: vi.fn(() => {
        throw new Error('fts write failed');
      }),
      removeNoteIndex: vi.fn(() => {
        throw new Error('fts remove failed');
      }),
      searchNotes: vi.fn(() => {
        throw new Error('fts5: syntax error');
      }),
    } as unknown as ReturnType<typeof createFtsIndexRepository>;
    const bus = createAgentToolRegistry(
      createNotesTools({ getNotesRoot: () => rootDir, ftsRepo: brokenFts }),
    );
    const created = await bus.executeToolCall(
      { id: 'fts-fail-create', name: 'notes.create_note', args: { relativePath: 'alpha.md', content: '关键词Nebula' } },
      makeContext({ bypassHitlWithSnapshot: true }),
    );
    expect(created.kind).toBe('ok');
    if (created.kind === 'ok') {
      expect(created.undoToken).toBeTruthy();
    }

    // A-TL-11: notes.search falls back to FS when ftsRepo.searchNotes throws, even if note-meta.json is corrupt
    await fs.mkdir(path.join(rootDir, '.lifemanager'), { recursive: true });
    await fs.writeFile(path.join(rootDir, '.lifemanager', 'note-meta.json'), '{not-valid-json', 'utf8');
    const searchRes = await bus.executeToolCall(
      { id: 'fts-fallback-search', name: 'notes.search', args: { query: 'Nebula' } },
      makeContext(),
    );
    expect(searchRes).toMatchObject({ kind: 'ok', data: { source: 'fs' } });
    if (searchRes.kind === 'ok') {
      expect((searchRes.data as { total: number }).total).toBeGreaterThan(0);
    }

    // A-TL-05: notes.restore blocks directory containing >5MB file before moving it
    const bigTrashId = 'trash-dir-big-restore';
    const bigBucket = path.join(rootDir, '.lifemanager', 'trash', bigTrashId);
    await fs.mkdir(path.join(bigBucket, 'bigdir'), { recursive: true });
    await fs.writeFile(path.join(bigBucket, 'bigdir', 'too-big.md'), Buffer.alloc(MAX_NOTE_FILE_BYTES + 10, 0x63));
    await fs.writeFile(
      path.join(bigBucket, 'trash-manifest.json'),
      JSON.stringify({
        version: 1,
        trashId: bigTrashId,
        relativePath: 'bigdir',
        targetType: 'directory',
        deletedAt: '2026-12-29T01:00:00.000Z',
        deletedNotePaths: ['bigdir/too-big.md'],
        previousMetaDocs: {},
      }),
      'utf8',
    );
    const restoreBigDir = await bus.executeToolCall(
      { id: 'restore-big-dir', name: 'notes.restore', args: { trashId: bigTrashId } },
      makeContext({ bypassHitlWithSnapshot: true }),
    );
    expect(restoreBigDir).toMatchObject({ kind: 'blocked', code: 'validation_error' });

    // A-TL-18: soft_delete prepare catches NoteFileTooLargeError and returns validation_error
    await fs.writeFile(path.join(rootDir, 'giant.md'), Buffer.alloc(MAX_NOTE_FILE_BYTES + 10, 0x64));
    const giantDel = await bus.executeToolCall(
      { id: 'giant-del', name: 'notes.soft_delete', args: { relativePath: 'giant.md' } },
      makeContext({ bypassHitlWithSnapshot: true }),
    );
    expect(giantDel).toMatchObject({ kind: 'blocked', code: 'validation_error' });

    // A-TL-17: renameWithRetry retries transient EBUSY and succeeds
    const srcRetry = path.join(rootDir, 'retry-src.md');
    const dstRetry = path.join(rootDir, 'retry-dst.md');
    await fs.writeFile(srcRetry, 'retry', 'utf8');
    const origRename = fs.rename.bind(fs);
    let attempts = 0;
    const retrySpy = vi.spyOn(fs, 'rename').mockImplementation(async (oldP, newP) => {
      if (String(oldP) === srcRetry && attempts === 0) {
        attempts += 1;
        const err = new Error('busy') as NodeJS.ErrnoException;
        err.code = 'EBUSY';
        throw err;
      }
      return origRename(oldP, newP);
    });
    try {
      await renameWithRetry(srcRetry, dstRetry);
      expect(attempts).toBe(1);
      expect(await fs.readFile(dstRetry, 'utf8')).toBe('retry');
    } finally {
      retrySpy.mockRestore();
    }

    // A-TL-07: lstat EACCES/EBUSY must NOT be swallowed as not_found
    const realLstat = fs.lstat.bind(fs);
    const lstatTarget = path.join(rootDir, 'alpha.md');
    const lstatSpy = vi.spyOn(fs, 'lstat').mockImplementation(async (p, opts) => {
      if (String(p) === lstatTarget) {
        const err = new Error('permission denied') as NodeJS.ErrnoException;
        err.code = 'EACCES';
        throw err;
      }
      return realLstat(p, opts);
    });
    try {
      const readDenied = await bus.executeToolCall(
        { id: 'read-eacces', name: 'notes.read', args: { relativePath: 'alpha.md' } },
        makeContext(),
      );
      expect(readDenied.kind).toBe('blocked');
      if (readDenied.kind === 'blocked') {
        expect(readDenied.code).not.toBe('not_found');
      }
    } finally {
      lstatSpy.mockRestore();
    }
    expect(classifyNotesFsError({ code: 'ENOENT' }, '笔记').code).toBe('not_found');
    expect(classifyNotesFsError({ code: 'EACCES' }, '笔记').code).toBe('permission_denied');
    expect(classifyNotesFsError({ code: 'EBUSY' }, '笔记').message).toContain('占用');

    // A-TL-05: soft_delete compensates rename when trash-manifest.json write fails
    await fs.writeFile(path.join(rootDir, 'safe-del.md'), '# 删除失败须还原', 'utf8');
    const realManifestRename = fs.rename.bind(fs);
    const manifestRenameSpy = vi.spyOn(fs, 'rename').mockImplementation(async (oldP, newP) => {
      if (String(newP).endsWith('trash-manifest.json')) {
        throw new Error('disk full');
      }
      return realManifestRename(oldP, newP);
    });
    try {
      const delFail = await bus.executeToolCall(
        { id: 'del-manifest-fail', name: 'notes.soft_delete', args: { relativePath: 'safe-del.md' } },
        makeContext({ bypassHitlWithSnapshot: true }),
      );
      expect(delFail).toMatchObject({ kind: 'blocked', code: 'error' });
      expect(await fs.readFile(path.join(rootDir, 'safe-del.md'), 'utf8')).toBe('# 删除失败须还原');
    } finally {
      manifestRenameSpy.mockRestore();
    }
  });

  it('passes Tier B OCC resume verification for case-only notes.rename and isolates onNotesMutated errors in notes.create_dir', async () => {
    await fs.writeFile(path.join(rootDir, 'case-note.md'), '# 大小写测试', 'utf8');
    const bus = createAgentToolRegistry(
      createNotesTools({
        getNotesRoot: () => rootDir,
        onNotesMutated: () => {
          throw new Error('watcher notification failed');
        },
      }),
    );

    const renameDraft = await bus.executeToolCall(
      { id: 'tc-case-rename', name: 'notes.rename', args: { sourcePath: 'case-note.md', targetPath: 'Case-Note.md' } },
      makeContext(),
    );
    expect(renameDraft.kind).toBe('needs_approval');

    const renameResumed = await bus.executeToolCall(
      { id: 'tc-case-rename', name: 'notes.rename', args: { sourcePath: 'case-note.md', targetPath: 'Case-Note.md' } },
      makeContext({ approvedToolCallIds: new Set(['tc-case-rename']) }),
    );
    expect(renameResumed.kind).toBe('ok');
    const entriesAfterRename = await fs.readdir(rootDir);
    expect(entriesAfterRename).toContain('Case-Note.md');

    const createDirRes = await bus.executeToolCall(
      { id: 'tc-create-dir-notify', name: 'notes.create_dir', args: { relativePath: 'safe-folder' } },
      makeContext({ bypassHitlWithSnapshot: true }),
    );
    expect(createDirRes.kind).toBe('ok');
    if (createDirRes.kind === 'ok') {
      expect(createDirRes.undoToken).toBeTruthy();
    }
  });

  it('catches NoteFileTooLargeError in notes.soft_delete verifyResumeOcc and allows ..-prefixed basenames inside root', async () => {
    expect(isWithinResolvedRoot(path.join(rootDir, '..todo.md'), rootDir)).toBe(true);
    expect(isWithinResolvedRoot(path.join(rootDir, '..', 'escape.md'), rootDir)).toBe(false);

    const targetPath = path.join(rootDir, 'grow-before-delete.md');
    await fs.writeFile(targetPath, '# 初始小文件', 'utf8');
    const bus = createAgentToolRegistry(createNotesTools({ getNotesRoot: () => rootDir }));

    const draft = await bus.executeToolCall(
      { id: 'tc-del-large', name: 'notes.soft_delete', args: { relativePath: 'grow-before-delete.md' } },
      makeContext(),
    );
    expect(draft.kind).toBe('needs_approval');
    if (draft.kind !== 'needs_approval') {
      throw new Error('expected needs_approval');
    }

    // Grow single file beyond MAX_NOTE_FILE_BYTES between pause and resume -> blocked cleanly without uncaught error
    await fs.writeFile(targetPath, Buffer.alloc(MAX_NOTE_FILE_BYTES + 16, 0x61));

    const resumed = await bus.executeToolCall(
      { id: 'tc-del-large', name: 'notes.soft_delete', args: { relativePath: 'grow-before-delete.md' } },
      makeContext({
        approvedToolCallIds: new Set(['tc-del-large']),
        expectedVersions: draft.draft.expectedVersions,
        customOccToken: draft.draft.customOccToken,
      }),
    );
    expect(resumed).toMatchObject({ kind: 'blocked', code: 'validation_error' });

    // Directory soft_delete: adding a new >5MB file into an approved directory exercises computePathTreeFingerprint's NoteFileTooLargeError catch
    const folderPath = path.join(rootDir, 'grow-dir-before-delete');
    await fs.mkdir(folderPath, { recursive: true });
    const dirDraft = await bus.executeToolCall(
      { id: 'tc-del-large-dir', name: 'notes.soft_delete', args: { relativePath: 'grow-dir-before-delete' } },
      makeContext(),
    );
    expect(dirDraft.kind).toBe('needs_approval');
    if (dirDraft.kind !== 'needs_approval') {
      throw new Error('expected needs_approval');
    }
    await fs.writeFile(path.join(folderPath, 'huge.md'), Buffer.alloc(MAX_NOTE_FILE_BYTES + 16, 0x61));
    const dirResumed = await bus.executeToolCall(
      { id: 'tc-del-large-dir', name: 'notes.soft_delete', args: { relativePath: 'grow-dir-before-delete' } },
      makeContext({
        approvedToolCallIds: new Set(['tc-del-large-dir']),
        expectedVersions: dirDraft.draft.expectedVersions,
        customOccToken: dirDraft.draft.customOccToken,
      }),
    );
    expect(dirResumed).toMatchObject({ kind: 'blocked', code: 'version_conflict' });
  });

  it('handles case-insensitive root containment on macOS (darwin) and Windows in notesSecurity helpers', async () => {
    const {
      assertRealRelativePathSafe,
      isWithinRealRoot,
    } = await import('./notes/notesSecurity');

    expect(isWithinRealRoot('/Users/Alice/Documents/Notes/daily.md', '/users/alice/documents/notes', 'darwin')).toBe(true);
    expect(isWithinRealRoot('/Users/Alice/Documents/Notes/daily.md', '/users/alice/documents/notes', 'linux')).toBe(false);
    expect(isWithinRealRoot('C:\\Users\\Alice\\Notes\\daily.md', 'c:\\users\\alice\\notes', 'win32')).toBe(true);

    expect(
      assertRealRelativePathSafe('/users/alice/documents/notes', '/Users/Alice/Documents/Notes/sub/a.md', 'darwin'),
    ).toEqual({ ok: true });
    expect(
      assertRealRelativePathSafe('/users/alice/documents/notes', '/Users/Alice/Documents/Notes/.lifemanager/trash/a.md', 'darwin'),
    ).toMatchObject({ ok: false });
    expect(
      assertRealRelativePathSafe('/users/alice/documents/notes', '/Users/Alice/Documents/Other/a.md', 'darwin'),
    ).toMatchObject({ ok: false });
  });
});

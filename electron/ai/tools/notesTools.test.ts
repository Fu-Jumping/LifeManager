// @vitest-environment node
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => {
  const electronMock = {
    ipcMain: {
      handle: vi.fn(),
      removeHandler: vi.fn(),
      on: vi.fn(),
      removeListener: vi.fn(),
    },
    app: {
      getPath: vi.fn(() => os.tmpdir()),
    },
    shell: {
      trashItem: vi.fn(),
      showItemInFolder: vi.fn(),
      openPath: vi.fn(),
    },
    BrowserWindow: class {},
    dialog: {
      showSaveDialog: vi.fn(),
    },
  };
  return { ...electronMock, default: electronMock };
});

vi.mock('electron-store', () => ({
  default: class {
    get = vi.fn(() => undefined);
    set = vi.fn();
  },
}));

import { createFtsIndexRepository } from '../../storage/ftsIndexRepository';
import { ensureSchema } from '../../storage/schema';
import { createNotesTools } from './notesTools';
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

    // 3) 多词 FTS LIKE 回退路径：当 FTS MATCH 返回 0 条且 fallbackTerms >= 2 时，仍可在 FTS 表中通过 LIKE 召回
    db!.prepare(
      'INSERT INTO "fts_notes" (note_path, content_hash, title, segmented_text, tags_text) VALUES (?, ?, ?, ?, ?)',
    ).run(
      'projects/thesis-outline.md',
      'hash-like-fallback',
      'thesis-outline',
      '毕业论文开题提纲采用中文预分词方法与排序检索',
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
});

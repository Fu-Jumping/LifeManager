// @vitest-environment node
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src/shared/settings';
import type { DBData } from '../../src/types';
import { ensureSchema } from '../storage/schema';
import { buildFtsMatchQuery } from '../storage/zhSegmenter';
import {
  MOBILE_LAN_SYNC_ENDPOINTS,
  MOBILE_LAN_SYNC_IPC_CHANNELS,
  MobileLanSyncHttpError,
  decryptApiKeyEnvelope,
  type LanSyncAiV2Payload,
  type MobileLanSyncDeltaResponse,
  type MobileLanSyncNotesResponse,
  type MobileLanSyncPairResponse,
  type MobileLanSyncStatusSnapshot,
} from './mobileLanSyncContract';
import {
  createDesktopAiV2SyncAdapter,
  createDesktopLanNotesStore,
  createMobileLanSyncMainController,
} from './mobileLanSyncMainBridge';

const sha256 = (text: string): string =>
  createHash('sha256').update(text, 'utf8').digest('hex');

const createEmptyDBData = (): DBData => ({
  tasks: [],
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
  waterRecords: [],
  aiChatSessions: [],
  aiChatMessages: [],
  aiActionProposals: [],
  aiActionExecutions: [],
  aiAssistantProfiles: [],
  aiExternalToolConfigs: [],
  reflectionLetters: [],
  settings: structuredClone(DEFAULT_SETTINGS),
});

describe('mobileLanSyncMainBridge', () => {
  const tempDirs: string[] = [];
  const openDbs: Database.Database[] = [];
  const activeCleanups: Array<() => Promise<void>> = [];

  const makeTempDir = async (prefix: string): Promise<string> => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    tempDirs.push(dir);
    return dir;
  };

  const makeMemoryDb = (): Database.Database => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    ensureSchema(db);
    openDbs.push(db);
    return db;
  };

  afterEach(async () => {
    vi.restoreAllMocks();
    while (activeCleanups.length > 0) {
      const cleanup = activeCleanups.pop()!;
      await cleanup().catch(() => undefined);
    }
    while (openDbs.length > 0) {
      const db = openDbs.pop()!;
      if (db.open) {
        db.close();
      }
    }
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop()!;
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  describe('createDesktopLanNotesStore', () => {
    it('supports list/read/write/delete/meta and skips internal/hidden/oversized/non-md entries', async () => {
      const root = await makeTempDir('lm-lan-notes-');
      const onNotesMutated = vi.fn();
      const store = createDesktopLanNotesStore({
        getNotesRoot: () => root,
        onNotesMutated,
      });

      const targetTime = '2026-12-30T10:15:00.000Z';
      await store.writeFile('projects/plan.md', '# 计划\n正文内容', targetTime);
      await store.writeFile('daily.md', '# 日常', targetTime);

      // Seed excluded directories/files directly on disk
      await fs.mkdir(path.join(root, '.git'), { recursive: true });
      await fs.writeFile(path.join(root, '.git', 'HEAD.md'), 'hidden', 'utf8');
      await fs.mkdir(path.join(root, 'node_modules', 'pkg'), { recursive: true });
      await fs.writeFile(path.join(root, 'node_modules', 'pkg', 'README.md'), 'pkg', 'utf8');
      await fs.mkdir(path.join(root, '.conflicts'), { recursive: true });
      await fs.writeFile(path.join(root, '.conflicts', 'bak.md'), 'bak', 'utf8');
      await fs.writeFile(path.join(root, '.hidden.md'), 'secret', 'utf8');
      await fs.writeFile(path.join(root, 'image.png'), 'not-markdown', 'utf8');
      await fs.writeFile(path.join(root, 'huge.md'), 'a'.repeat(5 * 1024 * 1024 + 10), 'utf8');

      const listed = await store.listFiles();
      expect(listed.map((f) => f.path)).toEqual(['daily.md', 'projects/plan.md']);

      const readHit = await store.readFile('projects/plan.md');
      expect(readHit?.content).toBe('# 计划\n正文内容');
      expect(Date.parse(readHit?.updatedAt ?? '')).toBeGreaterThan(0);

      expect(await store.readFile('missing.md')).toBeNull();

      // Metadata read/write round-trip
      await store.writeMeta?.({
        'projects/plan.md': { tags: ['规划', '重点'], starred: true },
        'daily.md': { tags: ['日常'], starred: false },
      });
      const metaAfterWrite = await store.readMeta?.();
      expect(metaAfterWrite).toEqual({
        'projects/plan.md': { tags: ['规划', '重点'], starred: true },
        'daily.md': { tags: ['日常'] },
      });

      // Deleting a note removes both file and its metadata entry
      await store.deleteFile?.('daily.md');
      expect(await store.readFile('daily.md')).toBeNull();
      expect(await store.readMeta?.()).toEqual({
        'projects/plan.md': { tags: ['规划', '重点'], starred: true },
      });

      // Deleting missing file is a clean no-op
      await expect(store.deleteFile?.('never-existed.md')).resolves.toBeUndefined();
      expect(onNotesMutated).toHaveBeenCalled();
    });

    it('performs two-hop atomic renameFile for NFD->NFC, distinct target overwrite, and rollback on failure', async () => {
      const root = await makeTempDir('lm-lan-rename-');
      const onNotesMutated = vi.fn();
      const store = createDesktopLanNotesStore({
        getNotesRoot: () => root,
        onNotesMutated,
      });

      // 1. NFD -> NFC atomic two-hop rename
      const nfdName = 'cafe\u0301.md';
      const nfcName = 'caf\u00e9.md';
      await fs.writeFile(path.join(root, nfdName), '# 旧咖啡笔记', 'utf8');
      await store.writeMeta?.({
        [nfcName]: { tags: ['咖啡'], starred: true },
      });

      await store.renameFile?.(nfdName, nfcName);

      const entriesAfterNfc = await fs.readdir(root);
      expect(entriesAfterNfc).toContain(nfcName);
      if (process.platform !== 'darwin') {
        expect(entriesAfterNfc).not.toContain(nfdName);
      }
      const nfcRead = await store.readFile(nfcName);
      expect(nfcRead?.content).toBe('# 旧咖啡笔记');

      // 2. Distinct-inode overwrite
      await store.writeFile('src.md', 'source content', '2026-12-30T10:00:00.000Z');
      await store.writeFile('dst.md', 'old destination', '2026-12-30T09:00:00.000Z');
      await store.renameFile?.('src.md', 'dst.md');
      expect(await store.readFile('src.md')).toBeNull();
      expect((await store.readFile('dst.md'))?.content).toBe('source content');

      // 3. Rollback absTemp -> absFrom if hop 2 fails
      await store.writeFile('keep.md', 'precious content', '2026-12-30T11:00:00.000Z');
      const realRename = fs.rename.bind(fs);
      let callCount = 0;
      const renameSpy = vi.spyOn(fs, 'rename').mockImplementation(async (oldPath, newPath) => {
        callCount += 1;
        if (callCount === 2) {
          const err = new Error('simulated second hop failure') as NodeJS.ErrnoException;
          err.code = 'EXDEV';
          throw err;
        }
        return realRename(oldPath, newPath);
      });

      await expect(store.renameFile?.('keep.md', 'broken.md')).rejects.toThrow(
        /simulated second hop failure/,
      );
      renameSpy.mockRestore();

      // Original file must still be intact and no temp files left behind
      expect((await store.readFile('keep.md'))?.content).toBe('precious content');
      const leftover = (await fs.readdir(root)).filter((name) => name.startsWith('.lm-rename-'));
      expect(leftover).toEqual([]);
      expect(onNotesMutated).toHaveBeenCalled();
    });

    it('rejects path traversal, restricted segments, and symlink traversal attacks', async () => {
      const root = await makeTempDir('lm-lan-sec-root-');
      const outsideDir = await makeTempDir('lm-lan-sec-outside-');
      await fs.writeFile(path.join(outsideDir, 'secret.md'), 'top secret', 'utf8');

      const store = createDesktopLanNotesStore({
        getNotesRoot: () => root,
      });

      await expect(store.readFile('../secret.md')).rejects.toThrow();
      await expect(store.writeFile('/etc/passwd.md', 'x', '2026-12-30T00:00:00.000Z')).rejects.toThrow();
      await expect(store.readFile('.lifemanager/note-meta.json')).rejects.toThrow();
      await expect(store.writeFile('node_modules/evil.md', 'x', '2026-12-30T00:00:00.000Z')).rejects.toThrow();
      await expect(store.deleteFile!('.git/config.md')).rejects.toThrow();

      // Create directory symlink (junction on Windows works without elevated privileges)
      const linkDir = path.join(root, 'escaped-link');
      await fs.symlink(
        outsideDir,
        linkDir,
        process.platform === 'win32' ? 'junction' : 'dir',
      );

      // listFiles must not descend into symlinked directories
      expect(await store.listFiles()).toEqual([]);

      // Direct read/write/delete/rename through symlink must be rejected
      await expect(store.readFile('escaped-link/secret.md')).rejects.toThrow(/符号链接|outside/);
      await expect(
        store.writeFile('escaped-link/pwn.md', 'hack', '2026-12-30T00:00:00.000Z'),
      ).rejects.toThrow(/符号链接|outside/);
      await expect(store.deleteFile!('escaped-link/secret.md')).rejects.toThrow(/符号链接|outside/);
      await store.writeFile('legit.md', 'ok', '2026-12-30T00:00:00.000Z');
      await expect(store.renameFile?.('legit.md', 'escaped-link/moved.md')).rejects.toThrow(
        /符号链接|outside/,
      );
    });
  });

  describe('createDesktopAiV2SyncAdapter', () => {
    it('round-trips all 6 AI v2 SQLite tables, resolves superseded_by FKs, deduplicates logs, and rebuilds memory_items_fts', () => {
      const db = makeMemoryDb();
      const onAiMemoryChanged = vi.fn();
      const adapter = createDesktopAiV2SyncAdapter({
        getSqliteDatabase: () => db,
        onAiMemoryChanged,
      });

      const payload: LanSyncAiV2Payload = {
        userProfileFields: [
          {
            fieldKey: 'sleep_goal',
            category: 'wellness',
            label: '理想睡眠时长',
            valueText: '每晚保证 7.5 小时睡眠',
            authority: 'user_locked',
            confidence: 0.95,
            evidenceCount: 3,
            evidenceRefs: [{ sourceType: 'journal', sourceId: '2026-12-28', date: '2026-12-28' }],
            privacyLevel: 'standard',
            updatedBy: 'user',
            createdAt: '2026-12-20T08:00:00.000Z',
            updatedAt: '2026-12-29T09:00:00.000Z',
          },
        ],
        profileRevisionProposals: [
          {
            id: 'prop-1',
            fieldKey: 'study_focus',
            currentValue: '上午高效',
            proposedValue: '早晨图书馆复习效率最高',
            rationale: '连续三天回顾记录提及图书馆专注体验最佳',
            evidenceRefs: [{ sourceType: 'journal', sourceId: '2026-12-29' }],
            confidence: 0.85,
            status: 'pending',
            cooldownUntil: null,
            createdAt: '2026-12-29T10:00:00.000Z',
            resolvedAt: null,
          },
        ],
        // Put invalidated item referencing supersededBy='mem-new' BEFORE 'mem-new' to verify two-pass FK resolution
        memoryItems: [
          {
            id: 'mem-old',
            memoryType: 'semantic',
            domain: 'study',
            title: '旧复习习惯',
            content: '之前习惯在宿舍复习高数',
            segmentedText: '',
            tags: ['高数', '旧习惯'],
            validFrom: '2026-12-01',
            validTo: null,
            createdAt: '2026-12-01T08:00:00.000Z',
            invalidAt: '2026-12-29T10:00:00.000Z',
            supersededBy: 'mem-new',
            status: 'invalidated',
            importance: 6,
            confidence: 0.75,
            evidenceCount: 2,
            lastAccessedAt: null,
            lastConfirmedAt: '2026-12-15T08:00:00.000Z',
            pinned: false,
            authority: 'ai_inferred',
            privacyLevel: 'standard',
            deletedAt: null,
            provenance: [],
          },
          {
            id: 'mem-new',
            memoryType: 'semantic',
            domain: 'study',
            title: '图书馆专注偏好',
            content: '早晨在图书馆三楼复习高等数学效率明显更高',
            segmentedText: '',
            tags: ['图书馆', '高数'],
            validFrom: '2026-12-29',
            validTo: null,
            createdAt: '2026-12-29T10:00:00.000Z',
            invalidAt: null,
            supersededBy: null,
            status: 'active',
            importance: 8,
            confidence: 0.9,
            evidenceCount: 4,
            lastAccessedAt: '2026-12-30T08:00:00.000Z',
            lastConfirmedAt: '2026-12-30T08:00:00.000Z',
            pinned: true,
            authority: 'user_explicit',
            privacyLevel: 'standard',
            deletedAt: null,
            provenance: [],
          },
          {
            id: 'mem-deleted',
            memoryType: 'episodic',
            domain: 'general',
            title: '已遗忘记忆',
            content: '这条软删除记忆不应出现在 FTS 索引里',
            segmentedText: '',
            tags: ['临时'],
            validFrom: '2026-12-25',
            validTo: null,
            createdAt: '2026-12-25T08:00:00.000Z',
            invalidAt: null,
            supersededBy: null,
            status: 'active',
            importance: 3,
            confidence: 0.6,
            evidenceCount: 1,
            lastAccessedAt: null,
            lastConfirmedAt: '2026-12-25T08:00:00.000Z',
            pinned: false,
            authority: 'ai_inferred',
            privacyLevel: 'standard',
            deletedAt: '2026-12-30T09:00:00.000Z',
            provenance: [],
          },
        ],
        memoryProvenance: [
          {
            memoryId: 'mem-new',
            sourceType: 'journal',
            sourceId: '2026-12-29',
            sourceDate: '2026-12-29',
            sourceExcerpt: '早上在图书馆三楼刷完两章高数题',
            createdAt: '2026-12-29T21:00:00.000Z',
          },
        ],
        memoryAuditLog: [
          {
            targetTable: 'memory_items',
            targetId: 'mem-new',
            action: 'create',
            actor: 'user',
            beforeJson: null,
            afterJson: '{"id":"mem-new"}',
            reason: 'sync-test',
            createdAt: '2026-12-29T21:00:00.000Z',
          },
        ],
        agentPendingRuns: [
          {
            runId: 'run-sync-1',
            sessionId: 'sess-1',
            assistantMessageId: 'msg-1',
            stateJson: '{"step":2}',
            expectedVersions: [{ collection: 'tasks', entityId: 't1', updatedAt: '2026-12-30T00:00:00.000Z' }],
            idempotencyKey: 'idem-1',
            status: 'awaiting_approval',
            expiresAt: '2026-12-31T00:00:00.000Z',
            createdAt: '2026-12-30T08:00:00.000Z',
            updatedAt: '2026-12-30T08:05:00.000Z',
          },
        ],
      };

      adapter.applyAiV2Snapshot(payload);
      // Re-apply to confirm idempotent deduplication of provenance & audit log
      adapter.applyAiV2Snapshot(payload);

      expect(onAiMemoryChanged).toHaveBeenCalledTimes(2);

      const snapshot = adapter.getAiV2Snapshot();
      expect(snapshot.userProfileFields).toHaveLength(1);
      expect(snapshot.userProfileFields?.[0]?.fieldKey).toBe('sleep_goal');
      expect(snapshot.userProfileFields?.[0]?.authority).toBe('user_locked');

      expect(snapshot.profileRevisionProposals).toHaveLength(1);
      expect(snapshot.profileRevisionProposals?.[0]?.id).toBe('prop-1');

      expect(snapshot.memoryItems).toHaveLength(3);
      const oldMem = snapshot.memoryItems?.find((m) => m.id === 'mem-old');
      const newMem = snapshot.memoryItems?.find((m) => m.id === 'mem-new');
      expect(oldMem?.supersededBy).toBe('mem-new');
      expect(newMem?.pinned).toBe(true);
      expect(newMem?.segmentedText).toContain('图书');
      expect(newMem?.segmentedText).toContain('书馆');
      expect(newMem?.provenance).toHaveLength(1);

      expect(snapshot.memoryProvenance).toHaveLength(1);
      expect(snapshot.memoryAuditLog).toHaveLength(1);
      expect(snapshot.agentPendingRuns).toHaveLength(1);
      expect(snapshot.agentPendingRuns?.[0]?.runId).toBe('run-sync-1');
      expect(snapshot.agentPendingRuns?.[0]?.expectedVersions).toHaveLength(1);

      // Verify memory_items_fts only indexes active non-deleted items and matches Chinese segmented terms
      const ftsAll = db
        .prepare('SELECT memory_id FROM "memory_items_fts"')
        .all() as Array<{ memory_id: string }>;
      expect(ftsAll.map((r) => r.memory_id)).toEqual(['mem-new']);

      const matchQuery = buildFtsMatchQuery('图书馆 高数');
      expect(matchQuery).toBeTruthy();
      const ftsHits = db
        .prepare('SELECT memory_id FROM "memory_items_fts" WHERE memory_items_fts MATCH ?')
        .all(matchQuery!) as Array<{ memory_id: string }>;
      expect(ftsHits.map((r) => r.memory_id)).toEqual(['mem-new']);
    });

    it('gracefully degrades to empty snapshot / no-op when SQLite DB is null or closed', () => {
      const nullAdapter = createDesktopAiV2SyncAdapter({
        getSqliteDatabase: () => null,
      });
      expect(nullAdapter.getAiV2Snapshot()).toEqual({});
      expect(() => nullAdapter.applyAiV2Snapshot({ userProfileFields: [] })).not.toThrow();

      const closedDb = makeMemoryDb();
      closedDb.close();
      const closedAdapter = createDesktopAiV2SyncAdapter({
        getSqliteDatabase: () => closedDb,
      });
      expect(closedAdapter.getAiV2Snapshot()).toEqual({});
      expect(() => closedAdapter.applyAiV2Snapshot({ userProfileFields: [] })).not.toThrow();
    });
  });

  describe('createMobileLanSyncMainController (end-to-end HTTP)', () => {
    it('runs full lifecycle: start -> pair -> delta -> notes -> API key toggle -> revoke -> stop', async () => {
      const notesRoot = await makeTempDir('lm-lan-e2e-notes-');
      const db = makeMemoryDb();
      let storedDeviceId: string | null = null;
      let dbData = createEmptyDBData();
      let backupInFlight = false;
      let externalLeaseActive = false;

      const replaceAllSnapshot = vi.fn(async (next: DBData) => {
        dbData = structuredClone(next);
      });
      const syncFtsRecords = vi.fn();
      const reconcileJournalMirror = vi.fn();
      const broadcastJournalLibraryChanged = vi.fn();
      const broadcastAllDBCollections = vi.fn();
      const syncNotesFtsBestEffort = vi.fn();
      const broadcastNotesChanged = vi.fn();
      const onAiMemoryChanged = vi.fn();
      const statusEvents: MobileLanSyncStatusSnapshot[] = [];

      const desktopSecret = 'sk-qingzhu-lan-secret-2026';

      const controller = createMobileLanSyncMainController({
        host: '127.0.0.1',
        port: 0,
        advertiseHost: '127.0.0.1',
        readStoredDeviceId: () => storedDeviceId,
        writeStoredDeviceId: (id) => {
          storedDeviceId = id;
        },
        getDeviceName: () => 'Test-Desktop',
        getSnapshot: () => dbData,
        replaceAllSnapshot,
        withDBLock: async (task) => task(),
        isBackupInFlight: () => backupInFlight,
        isExternalWriteLeaseActive: () => externalLeaseActive,
        syncFtsRecords,
        reconcileJournalMirror,
        broadcastJournalLibraryChanged,
        broadcastAllDBCollections,
        getNotesRoot: () => notesRoot,
        syncNotesFtsBestEffort,
        broadcastNotesChanged,
        getSqliteDatabase: () => db,
        onAiMemoryChanged,
        getApiKey: () => desktopSecret,
        hasDesktopAiApiKey: () => true,
        onStatusChanged: (status) => {
          statusEvents.push(status);
        },
      });
      activeCleanups.push(async () => {
        await controller.stop();
      });

      // Persisted deviceId generated on first creation
      expect(storedDeviceId).toMatch(/^desktop-[0-9a-f-]{36}$/i);

      // Before start: refreshPairing rejects with user-friendly message
      const initialStatus = await controller.getStatus();
      expect(initialStatus.running).toBe(false);
      expect(initialStatus.pairing).toBeNull();
      expect(initialStatus.hasDesktopAiApiKey).toBe(true);
      await expect(controller.refreshPairing()).rejects.toThrow('请先开启同 Wi-Fi 同步服务');

      // Start service
      const started = await controller.start();
      expect(started.running).toBe(true);
      expect(started.port).toBeGreaterThan(0);
      expect(started.hostUrl).toBe(`http://127.0.0.1:${started.port}`);
      expect(started.allowApiKeyTransfer).toBe(false);
      expect(started.pairing?.pairingCode).toMatch(/^\d{6}$/);
      const baseUrl = started.hostUrl!;

      // Pair over real HTTP (with allowApiKeyTransfer = false)
      const pairRes = await fetch(`${baseUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: started.pairing!.pairingCode,
          mobileDeviceId: 'mobile-iphone-1',
          mobileDeviceName: 'iPhone 测试机',
          requestApiKey: true,
        }),
      });
      expect(pairRes.status).toBe(200);
      const pairJson = (await pairRes.json()) as MobileLanSyncPairResponse;
      expect(pairJson.ok).toBe(true);
      expect(pairJson.sessionToken).toBeTruthy();
      expect(pairJson.encryptedApiKeyEnvelope).toBeUndefined();

      const statusAfterPair = await controller.getStatus();
      expect(statusAfterPair.pairedDevices).toHaveLength(1);
      expect(statusAfterPair.pairedDevices[0]?.mobileDeviceId).toBe('mobile-iphone-1');
      expect(statusAfterPair.lastReceipt?.kind).toBe('pair');
      // Never leak plaintext API key or session token in status snapshot
      expect(JSON.stringify(statusAfterPair)).not.toContain(desktopSecret);
      expect(JSON.stringify(statusAfterPair)).not.toContain(pairJson.sessionToken);

      // Delta sync with task + journal + AI v2 memory item
      const deltaRes = await fetch(`${baseUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pairJson.sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            collections: {
              tasks: [
                {
                  id: 'task-mobile-1',
                  title: '手机端新增待办',
                  completed: false,
                  priority: 'medium',
                  quadrant: 'q2',
                  tags: ['同步'],
                  createdAt: '2026-12-30T10:00:00.000Z',
                  updatedAt: '2026-12-30T10:00:00.000Z',
                },
              ],
            },
            journals: {
              '2026-12-30': {
                date: '2026-12-30',
                mood: 'good',
                lifeLog: '手机同步写下的今日随笔',
                updatedAt: '2026-12-30T10:05:00.000Z',
              },
            },
            aiV2: {
              memoryItems: [
                {
                  id: 'mem-mobile-1',
                  memoryType: 'semantic',
                  domain: 'wellness',
                  title: '晚间拉伸习惯',
                  content: '睡前十分钟肩颈拉伸有助于入睡',
                  segmentedText: '',
                  tags: ['拉伸', '睡眠'],
                  validFrom: '2026-12-30',
                  validTo: null,
                  createdAt: '2026-12-30T10:00:00.000Z',
                  invalidAt: null,
                  supersededBy: null,
                  status: 'active',
                  importance: 7,
                  confidence: 0.88,
                  evidenceCount: 1,
                  lastAccessedAt: null,
                  lastConfirmedAt: '2026-12-30T10:00:00.000Z',
                  pinned: false,
                  authority: 'user_explicit',
                  privacyLevel: 'standard',
                  deletedAt: null,
                  provenance: [],
                },
              ],
            },
          },
        }),
      });
      expect(deltaRes.status).toBe(200);
      const deltaJson = (await deltaRes.json()) as MobileLanSyncDeltaResponse;
      expect(deltaJson.ok).toBe(true);
      expect(deltaJson.appliedCount).toBe(3);

      expect(replaceAllSnapshot).toHaveBeenCalledTimes(1);
      expect(syncFtsRecords).toHaveBeenCalledTimes(1);
      expect(reconcileJournalMirror).toHaveBeenCalledTimes(1);
      expect(broadcastJournalLibraryChanged).toHaveBeenCalledTimes(1);
      expect(broadcastAllDBCollections).toHaveBeenCalledTimes(1);
      expect(onAiMemoryChanged).toHaveBeenCalledTimes(1);

      expect(dbData.tasks).toHaveLength(1);
      expect(dbData.journals['2026-12-30']?.lifeLog).toBe('手机同步写下的今日随笔');
      const memRow = db
        .prepare('SELECT id, title FROM "memory_items" WHERE id = ?')
        .get('mem-mobile-1') as { id: string; title: string } | undefined;
      expect(memRow?.title).toBe('晚间拉伸习惯');

      // Backup / external write lease mutex must block delta writes cleanly with typed HTTP codes
      backupInFlight = true;
      const blockedRes = await fetch(`${baseUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pairJson.sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            collections: {
              tasks: [
                {
                  id: 'task-blocked',
                  title: '备份期间写入',
                  completed: false,
                  priority: 'low',
                  quadrant: 'q4',
                  tags: [],
                  createdAt: '2026-12-30T11:00:00.000Z',
                  updatedAt: '2026-12-30T11:00:00.000Z',
                },
              ],
            },
          },
        }),
      });
      expect(blockedRes.status).toBe(503);
      expect(blockedRes.headers.get('retry-after')).toBe('3');
      const blockedBody = (await blockedRes.json()) as { ok: boolean; error: string };
      expect(blockedBody).toMatchObject({ ok: false, error: 'BACKUP_IN_FLIGHT' });
      expect(dbData.tasks.find((t) => t.id === 'task-blocked')).toBeUndefined();
      backupInFlight = false;

      externalLeaseActive = true;
      const leaseBlockedRes = await fetch(`${baseUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pairJson.sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            collections: {
              tasks: [
                {
                  id: 'task-lease-blocked',
                  title: '外部租约期间写入',
                  completed: false,
                  priority: 'low',
                  quadrant: 'q4',
                  tags: [],
                  createdAt: '2026-12-30T11:05:00.000Z',
                  updatedAt: '2026-12-30T11:05:00.000Z',
                },
              ],
            },
          },
        }),
      });
      expect(leaseBlockedRes.status).toBe(409);
      expect(leaseBlockedRes.headers.get('retry-after')).toBe('2');
      const leaseBlockedBody = (await leaseBlockedRes.json()) as { ok: boolean; error: string };
      expect(leaseBlockedBody).toMatchObject({ ok: false, error: 'EXTERNAL_WRITE_LEASE_ACTIVE' });
      expect(dbData.tasks.find((t) => t.id === 'task-lease-blocked')).toBeUndefined();
      externalLeaseActive = false;

      // Notes sync: seed an existing file to delete + an NFD file to overwrite as NFC, and push a new note
      await fs.writeFile(path.join(notesRoot, 'to-delete.md'), 'bye', 'utf8');
      await fs.writeFile(path.join(notesRoot, 'cafe\u0301.md'), 'old-nfd', 'utf8');

      const newContent = '# 手机同步笔记\n内容正文';
      const nfcContent = '# 更新后的 NFC 笔记';
      const notesRes = await fetch(`${baseUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pairJson.sessionToken}`,
        },
        body: JSON.stringify({
          clientManifest: [
            { path: 'mobile/note.md', sha256: sha256(newContent), updatedAt: '2026-12-30T12:00:00.000Z' },
          ],
          pushFiles: [
            {
              path: 'mobile/note.md',
              content: newContent,
              sha256: sha256(newContent),
              updatedAt: '2026-12-30T12:00:00.000Z',
            },
            {
              path: 'caf\u00e9.md',
              content: nfcContent,
              sha256: sha256(nfcContent),
              updatedAt: '2026-12-30T12:01:00.000Z',
              prevSha256: sha256('old-nfd'),
            },
          ],
          deletedFiles: [{ path: 'to-delete.md', prevSha256: sha256('bye') }],
          noteMeta: {
            'mobile/note.md': { tags: ['手机'], starred: true },
          },
        }),
      });
      expect(notesRes.status).toBe(200);
      const notesJson = (await notesRes.json()) as MobileLanSyncNotesResponse;
      expect(notesJson.ok).toBe(true);
      expect(notesJson.notesSynced).toBeGreaterThanOrEqual(3);
      expect(syncNotesFtsBestEffort).toHaveBeenCalled();
      expect(broadcastNotesChanged).toHaveBeenCalled();
      expect(await fs.readFile(path.join(notesRoot, 'mobile', 'note.md'), 'utf8')).toBe(newContent);
      expect(await fs.readFile(path.join(notesRoot, 'caf\u00e9.md'), 'utf8')).toBe(nfcContent);
      await expect(fs.access(path.join(notesRoot, 'to-delete.md'))).rejects.toThrow();

      // Enable API key transfer + refreshPairing -> new code pairs & delivers encrypted API key envelope
      const toggledStatus = await controller.setAllowApiKeyTransfer(true);
      expect(toggledStatus.allowApiKeyTransfer).toBe(true);
      const refreshed = await controller.refreshPairing();
      expect(refreshed.allowApiKeyTransfer).toBe(true);
      const newCode = refreshed.pairing!.pairingCode;

      const pairWithKeyRes = await fetch(`${baseUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: newCode,
          mobileDeviceId: 'mobile-iphone-2',
          mobileDeviceName: 'iPhone 2',
          requestApiKey: true,
        }),
      });
      expect(pairWithKeyRes.status).toBe(200);
      const pairWithKeyJson = (await pairWithKeyRes.json()) as MobileLanSyncPairResponse;
      expect(pairWithKeyJson.encryptedApiKeyEnvelope).toBeDefined();
      expect(decryptApiKeyEnvelope(pairWithKeyJson.encryptedApiKeyEnvelope!, newCode)).toBe(
        desktopSecret,
      );

      // revokeSessions kicks paired devices AND regenerates fresh pairing code while running
      const revokedStatus = await controller.revokeSessions();
      expect(revokedStatus.running).toBe(true);
      expect(revokedStatus.pairedDevices).toHaveLength(0);
      expect(revokedStatus.pairing).not.toBeNull();
      expect(revokedStatus.pairing?.apiKeyTransferred).toBe(false);

      const kickedDelta = await fetch(`${baseUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${pairJson.sessionToken}`,
        },
        body: JSON.stringify({ sinceCursor: null, clientChanges: {} }),
      });
      expect(kickedDelta.status).toBe(401);

      // Stop cleanly closes HTTP socket
      const stoppedStatus = await controller.stop();
      expect(stoppedStatus.running).toBe(false);
      expect(stoppedStatus.pairing).toBeNull();
      expect(stoppedStatus.hostUrl).toBeNull();
      await expect(fetch(`${baseUrl}${MOBILE_LAN_SYNC_ENDPOINTS.health}`)).rejects.toThrow();

      // Verify state change notifications were delivered
      expect(statusEvents.length).toBeGreaterThan(0);
    });
  });

  describe('preload mobileSync IPC contract', () => {
    it('exposes all 7 mobileSync* methods bound to exact MOBILE_LAN_SYNC_IPC_CHANNELS', async () => {
      const exposedApis: Record<string, Record<string, unknown>> = {};
      const invokeMock = vi.fn(async () => ({}));
      const onMock = vi.fn();
      const removeListenerMock = vi.fn();

      vi.resetModules();
      vi.doMock('electron', () => ({
        contextBridge: {
          exposeInMainWorld: vi.fn((key: string, api: Record<string, unknown>) => {
            exposedApis[key] = api;
          }),
        },
        ipcRenderer: {
          invoke: invokeMock,
          on: onMock,
          removeListener: removeListenerMock,
          send: vi.fn(),
          sendSync: vi.fn(),
        },
        webUtils: {
          getPathForFile: vi.fn(),
        },
      }));

      (globalThis as { window?: unknown }).window = {
        location: { protocol: 'file:', search: '' },
      };

      try {
        await import('../preload');
        const api = exposedApis.electronAPI as Record<string, (...args: unknown[]) => unknown>;
        expect(api).toBeDefined();

        await api.mobileSyncGetStatus();
        expect(invokeMock).toHaveBeenLastCalledWith(MOBILE_LAN_SYNC_IPC_CHANNELS.getStatus);

        await api.mobileSyncStart();
        expect(invokeMock).toHaveBeenLastCalledWith(MOBILE_LAN_SYNC_IPC_CHANNELS.start);

        await api.mobileSyncStart({ allowApiKeyTransfer: true });
        expect(invokeMock).toHaveBeenLastCalledWith(MOBILE_LAN_SYNC_IPC_CHANNELS.start, {
          allowApiKeyTransfer: true,
        });

        await api.mobileSyncStop();
        expect(invokeMock).toHaveBeenLastCalledWith(MOBILE_LAN_SYNC_IPC_CHANNELS.stop);

        await api.mobileSyncRefreshPairing();
        expect(invokeMock).toHaveBeenLastCalledWith(MOBILE_LAN_SYNC_IPC_CHANNELS.refreshPairing);

        await api.mobileSyncSetAllowApiKey(true);
        expect(invokeMock).toHaveBeenLastCalledWith(
          MOBILE_LAN_SYNC_IPC_CHANNELS.setAllowApiKey,
          true,
        );

        await api.mobileSyncRevokeSessions();
        expect(invokeMock).toHaveBeenLastCalledWith(MOBILE_LAN_SYNC_IPC_CHANNELS.revokeSessions);

        const listener = vi.fn();
        const unsubscribe = api.mobileSyncSubscribeStatus(listener) as () => void;
        expect(onMock).toHaveBeenCalledWith(
          MOBILE_LAN_SYNC_IPC_CHANNELS.statusChanged,
          expect.any(Function),
        );
        const registeredHandler = onMock.mock.calls.find(
          (call) => call[0] === MOBILE_LAN_SYNC_IPC_CHANNELS.statusChanged,
        )?.[1] as ((event: unknown, payload: unknown) => void) | undefined;
        expect(registeredHandler).toBeTypeOf('function');
        const mockSnapshot = { running: true };
        registeredHandler?.({}, mockSnapshot);
        expect(listener).toHaveBeenCalledWith(mockSnapshot);

        unsubscribe();
        expect(removeListenerMock).toHaveBeenCalledWith(
          MOBILE_LAN_SYNC_IPC_CHANNELS.statusChanged,
          registeredHandler,
        );
      } finally {
        delete (globalThis as { window?: unknown }).window;
        vi.doUnmock('electron');
        vi.resetModules();
      }
    });
  });

  describe('M5-A cross-cutting audit hardening regressions', () => {
    it('rejects non-Markdown files for read/write/delete/rename and enforces 5MB write cap', async () => {
      const root = await makeTempDir('lm-lan-md-only-');
      await fs.writeFile(path.join(root, 'photo.png'), 'pngdata', 'utf8');
      const store = createDesktopLanNotesStore({ getNotesRoot: () => root });

      await expect(store.readFile('photo.png')).rejects.toThrow(/Markdown/);
      await expect(
        store.writeFile('script.bat', 'echo hi', '2026-12-30T00:00:00.000Z'),
      ).rejects.toThrow(/Markdown/);
      await expect(store.deleteFile!('photo.png')).rejects.toThrow(/Markdown/);
      await store.writeFile('valid.md', '# ok', '2026-12-30T00:00:00.000Z');
      await expect(store.renameFile!('valid.md', 'valid.ps1')).rejects.toThrow(/Markdown/);

      // Exceeding 5MB UTF-8 limit must reject before touching disk
      const oversized = 'a'.repeat(5 * 1024 * 1024 + 1);
      await expect(
        store.writeFile('huge.md', oversized, '2026-12-30T00:00:00.000Z'),
      ).rejects.toThrow(/5MB/);
      expect(await store.readFile('huge.md')).toBeNull();
      // Original non-md file untouched
      expect(await fs.readFile(path.join(root, 'photo.png'), 'utf8')).toBe('pngdata');
    });

    it('clears stale NFD keys in writeMeta and rejects symlinked .lifemanager directory', async () => {
      const root = await makeTempDir('lm-lan-meta-nfd-');
      const nfdKey = 'Cafe\u0301/note.md';
      const nfcKey = nfdKey.normalize('NFC');
      await fs.mkdir(path.join(root, '.lifemanager'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.lifemanager', 'note-meta.json'),
        JSON.stringify({
          version: 1,
          docs: {
            [nfdKey]: { tags: ['old-tag'], starred: true },
          },
        }),
        'utf8',
      );

      const store = createDesktopLanNotesStore({ getNotesRoot: () => root });
      await store.writeMeta!({ [nfcKey]: { tags: ['new-tag'], starred: false } });
      const rawAfterUpdate = JSON.parse(
        await fs.readFile(path.join(root, '.lifemanager', 'note-meta.json'), 'utf8'),
      ) as { docs: Record<string, unknown> };
      expect(Object.prototype.hasOwnProperty.call(rawAfterUpdate.docs, nfdKey)).toBe(false);
      expect(rawAfterUpdate.docs[nfcKey]).toEqual({ tags: ['new-tag'] });

      // Clearing tags & star removes both NFC and any NFD keys
      await store.writeMeta!({ [nfcKey]: { tags: [], starred: false } });
      const rawAfterClear = JSON.parse(
        await fs.readFile(path.join(root, '.lifemanager', 'note-meta.json'), 'utf8'),
      ) as { docs: Record<string, unknown> };
      expect(Object.keys(rawAfterClear.docs)).toHaveLength(0);

      // Symlinked .lifemanager must be rejected
      const symRoot = await makeTempDir('lm-lan-meta-sym-');
      const outside = await makeTempDir('lm-lan-meta-outside-');
      await fs.symlink(
        outside,
        path.join(symRoot, '.lifemanager'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      const symStore = createDesktopLanNotesStore({ getNotesRoot: () => symRoot });
      await expect(symStore.writeMeta!({ 'a.md': { tags: ['t'] } })).rejects.toThrow(
        /符号链接|outside/,
      );
    });

    it('executes delta read-merge-write atomically under withDBLock, preserves broadcast when journal mirror fails, preserves allowApiKeyTransfer across start(), and stops cleanly with open keep-alive sockets', async () => {
      const notesRoot = await makeTempDir('lm-lan-audit-ctrl-');
      const sqliteDb = makeMemoryDb();
      let dbSnapshot: DBData = createEmptyDBData();
      let lockActive = false;
      let snapshotReadInsideLock = false;
      let lockQueue: Promise<void> = Promise.resolve();
      const withDBLock = async <T>(task: () => Promise<T>): Promise<T> => {
        const prev = lockQueue;
        let release!: () => void;
        lockQueue = new Promise<void>((resolve) => {
          release = resolve;
        });
        await prev;
        lockActive = true;
        try {
          return await task();
        } finally {
          lockActive = false;
          release();
        }
      };

      const broadcastAllDBCollections = vi.fn();
      const reconcileJournalMirror = vi.fn(async () => {
        throw new Error('simulated EBUSY on journal mirror');
      });

      const controller = createMobileLanSyncMainController({
        host: '127.0.0.1',
        advertiseHost: '127.0.0.1',
        getDeviceName: () => 'Audit Desktop',
        readStoredDeviceId: () => 'desktop-audit-1',
        writeStoredDeviceId: () => undefined,
        getSnapshot: () => {
          snapshotReadInsideLock = lockActive;
          return dbSnapshot;
        },
        replaceAllSnapshot: (next) => {
          dbSnapshot = next;
        },
        withDBLock,
        isBackupInFlight: () => false,
        isExternalWriteLeaseActive: () => false,
        reconcileJournalMirror,
        broadcastAllDBCollections,
        getNotesRoot: () => notesRoot,
        getSqliteDatabase: () => sqliteDb,
        getApiKey: () => 'sk-audit-key',
        hasDesktopAiApiKey: () => true,
      });

      // Pre-configuring allowApiKeyTransfer while stopped must persist across start() without options
      await controller.setAllowApiKeyTransfer(true);
      const started = await controller.start();
      expect(started.allowApiKeyTransfer).toBe(true);
      expect(started.pairing?.allowApiKeyTransfer).toBe(true);

      const pairRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: started.pairing!.pairingCode,
          mobileDeviceId: 'phone-audit',
          mobileDeviceName: 'Audit Phone',
        }),
      });
      const { sessionToken } = (await pairRes.json()) as { sessionToken: string };

      // Concurrent desktop write enters withDBLock before delta arrives; delta must wait and preserve desktop task
      let releaseDesktopWrite!: () => void;
      const desktopWritePromise = withDBLock(async () => {
        await new Promise<void>((resolve) => {
          releaseDesktopWrite = resolve;
        });
        dbSnapshot = {
          ...dbSnapshot,
          tasks: [
            ...dbSnapshot.tasks,
            {
              id: 'desktop-concurrent-task',
              title: '桌面并发写入任务',
              status: 'todo',
              dateMode: 'single',
              planDate: '2026-12-30',
              isDailyPlan: true,
              timeSpent: 0,
              createdAt: '2026-12-30T09:00:00.000Z',
              updatedAt: '2026-12-30T09:00:00.000Z',
            },
          ],
        };
      });

      const deltaPromise = fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          clientChanges: {
            journals: {
              '2026-12-30': {
                date: '2026-12-30',
                lifeLog: '手机日记变更',
                updatedAt: '2026-12-30T10:00:00.000Z',
              },
            },
            aiV2: {
              userProfileFields: [
                {
                  fieldKey: 'audit_key',
                  category: 'test',
                  label: '审计验证',
                  valueText: '保留成功',
                  authority: 'user_edited',
                  confidence: 1,
                  evidenceCount: 1,
                  evidenceRefs: [],
                  privacyLevel: 'standard',
                  updatedBy: 'user',
                  createdAt: '2026-12-30T10:00:00.000Z',
                  updatedAt: '2026-12-30T10:00:00.000Z',
                },
              ],
            },
          },
        }),
      });

      await new Promise((r) => setTimeout(r, 20));
      releaseDesktopWrite();
      await desktopWritePromise;

      const deltaRes = await deltaPromise;
      expect(deltaRes.status).toBe(200);
      expect(snapshotReadInsideLock).toBe(true);
      expect(dbSnapshot.tasks.some((t) => t.id === 'desktop-concurrent-task')).toBe(true);
      expect(reconcileJournalMirror).toHaveBeenCalledTimes(1);
      // Even though reconcileJournalMirror threw, broadcastAllDBCollections & AI v2 merge MUST succeed
      expect(broadcastAllDBCollections).toHaveBeenCalledTimes(1);
      const profileRows = sqliteDb
        .prepare('SELECT field_key FROM user_profile_fields WHERE field_key = ?')
        .all('audit_key');
      expect(profileRows).toHaveLength(1);

      // Hold a raw stalled TCP socket open and confirm stop() still resolves promptly (< 2s)
      const net = await import('node:net');
      const parsedUrl = new URL(started.hostUrl!);
      const stalledSocket = net.connect(Number(parsedUrl.port), parsedUrl.hostname);
      await new Promise<void>((resolve) => stalledSocket.once('connect', resolve));
      stalledSocket.write(
        `POST ${MOBILE_LAN_SYNC_ENDPOINTS.pair} HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 100\r\n\r\n{`,
      );
      await new Promise((r) => setTimeout(r, 30));

      const stopStartedAt = Date.now();
      const stopped = await controller.stop();
      expect(stopped.running).toBe(false);
      expect(Date.now() - stopStartedAt).toBeLessThan(2_000);
      stalledSocket.destroy();
    });
  });

  describe('Round-2 audit fixes', () => {
    it('blocks pull-only /notes/sync and /delta with 503 during backup/shutdown and 409 during external write lease, and guards notes store reads', async () => {
      const notesRoot = await makeTempDir('lm-lan-r2-gate-');
      await fs.writeFile(path.join(notesRoot, 'hello.md'), '# hello\nbody', 'utf8');

      let backupInFlight = false;
      let externalLeaseActive = false;
      let shuttingDown = false;
      let dbData = createEmptyDBData();
      const db = makeMemoryDb();

      // Direct notes store reads must enforce assertWriteAllowed too
      const guardedStore = createDesktopLanNotesStore({
        getNotesRoot: () => notesRoot,
        assertWriteAllowed: () => {
          if (backupInFlight) {
            throw new MobileLanSyncHttpError(
              503,
              'BACKUP_IN_FLIGHT',
              '正在执行备份或恢复操作，请等待完成后再同步',
              3,
            );
          }
        },
      });
      backupInFlight = true;
      await expect(guardedStore.listFiles()).rejects.toThrow(MobileLanSyncHttpError);
      await expect(guardedStore.readFile('hello.md')).rejects.toThrow(MobileLanSyncHttpError);
      await expect(guardedStore.readMeta!()).rejects.toThrow(MobileLanSyncHttpError);
      backupInFlight = false;

      const controller = createMobileLanSyncMainController({
        host: '127.0.0.1',
        port: 0,
        advertiseHost: '127.0.0.1',
        readStoredDeviceId: () => 'desktop-r2-gate',
        writeStoredDeviceId: () => undefined,
        getDeviceName: () => 'R2-Gate-Desktop',
        getSnapshot: () => dbData,
        replaceAllSnapshot: (next) => {
          dbData = next;
        },
        withDBLock: async (task) => task(),
        isShuttingDown: () => shuttingDown,
        isBackupInFlight: () => backupInFlight,
        isExternalWriteLeaseActive: () => externalLeaseActive,
        broadcastAllDBCollections: vi.fn(),
        getNotesRoot: () => notesRoot,
        getSqliteDatabase: () => db,
      });
      activeCleanups.push(async () => {
        await controller.stop();
      });

      const started = await controller.start();
      const pairRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: started.pairing!.pairingCode,
          mobileDeviceId: 'phone-r2-gate',
          mobileDeviceName: 'R2 Gate Phone',
        }),
      });
      const { sessionToken } = (await pairRes.json()) as { sessionToken: string };
      const pullOnlyBody = JSON.stringify({ clientManifest: [], pushFiles: [] });

      // 1. Backup in flight -> 503 BACKUP_IN_FLIGHT + Retry-After: 3
      backupInFlight = true;
      const notesBackupRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: pullOnlyBody,
      });
      expect(notesBackupRes.status).toBe(503);
      expect(notesBackupRes.headers.get('retry-after')).toBe('3');
      expect(await notesBackupRes.json()).toMatchObject({ ok: false, error: 'BACKUP_IN_FLIGHT' });
      backupInFlight = false;

      // 2. External write lease active -> 409 EXTERNAL_WRITE_LEASE_ACTIVE + Retry-After: 2
      externalLeaseActive = true;
      const notesLeaseRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: pullOnlyBody,
      });
      expect(notesLeaseRes.status).toBe(409);
      expect(notesLeaseRes.headers.get('retry-after')).toBe('2');
      expect(await notesLeaseRes.json()).toMatchObject({
        ok: false,
        error: 'EXTERNAL_WRITE_LEASE_ACTIVE',
      });
      externalLeaseActive = false;

      // 3. App shutting down -> 503 APP_SHUTTING_DOWN on both /notes/sync and /delta
      shuttingDown = true;
      const notesShutdownRes = await fetch(
        `${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`,
          },
          body: pullOnlyBody,
        },
      );
      expect(notesShutdownRes.status).toBe(503);
      expect(await notesShutdownRes.json()).toMatchObject({ ok: false, error: 'APP_SHUTTING_DOWN' });

      const deltaShutdownRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ sinceCursor: null, clientChanges: {} }),
      });
      expect(deltaShutdownRes.status).toBe(503);
      expect(await deltaShutdownRes.json()).toMatchObject({ ok: false, error: 'APP_SHUTTING_DOWN' });
      shuttingDown = false;

      // 4. Once clear, pull-only /notes/sync succeeds and returns hello.md
      const okNotesRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: pullOnlyBody,
      });
      expect(okNotesRes.status).toBe(200);
      const okNotesJson = (await okNotesRes.json()) as MobileLanSyncNotesResponse;
      expect(okNotesJson.pullFiles.map((f) => f.path)).toEqual(['hello.md']);
    });

    it('rejects symlinked .lifemanager in readMeta/deleteFile/renameFile and filters non-.md/skipped keys in readMeta/writeMeta', async () => {
      const symRoot = await makeTempDir('lm-lan-r2-sym-meta-');
      const outside = await makeTempDir('lm-lan-r2-outside-');
      await fs.writeFile(
        path.join(outside, 'note-meta.json'),
        JSON.stringify({ version: 1, docs: { 'a.md': { tags: ['outside'] } } }),
        'utf8',
      );
      await fs.symlink(
        outside,
        path.join(symRoot, '.lifemanager'),
        process.platform === 'win32' ? 'junction' : 'dir',
      );
      await fs.writeFile(path.join(symRoot, 'a.md'), '# keep me', 'utf8');

      const symStore = createDesktopLanNotesStore({ getNotesRoot: () => symRoot });
      await expect(symStore.readMeta!()).rejects.toThrow(/符号链接|outside/);
      await expect(symStore.deleteFile!('a.md')).rejects.toThrow(/符号链接|outside/);
      await expect(symStore.renameFile!('a.md', 'b.md')).rejects.toThrow(/符号链接|outside/);
      // File must not be deleted or renamed when metadata directory symlink guard trips
      expect(await fs.readFile(path.join(symRoot, 'a.md'), 'utf8')).toBe('# keep me');

      // Filter non-.md and skipped-segment keys in readMeta and writeMeta
      const filterRoot = await makeTempDir('lm-lan-r2-filter-meta-');
      await fs.mkdir(path.join(filterRoot, '.lifemanager'), { recursive: true });
      await fs.writeFile(
        path.join(filterRoot, '.lifemanager', 'note-meta.json'),
        JSON.stringify({
          version: 1,
          docs: {
            'valid.md': { tags: ['ok'], starred: true },
            'photo.png': { tags: ['img'] },
            'node_modules/pkg/README.md': { tags: ['dep'] },
          },
        }),
        'utf8',
      );

      const filterStore = createDesktopLanNotesStore({ getNotesRoot: () => filterRoot });
      expect(await filterStore.readMeta!()).toEqual({
        'valid.md': { tags: ['ok'], starred: true },
      });

      await filterStore.writeMeta!({
        'valid.md': { tags: ['updated'], starred: false },
        'evil.png': { tags: ['bad'] },
        'node_modules/evil/hack.md': { tags: ['bad'] },
      });

      const rawMeta = JSON.parse(
        await fs.readFile(path.join(filterRoot, '.lifemanager', 'note-meta.json'), 'utf8'),
      ) as { docs: Record<string, unknown> };
      expect(rawMeta.docs['valid.md']).toEqual({ tags: ['updated'] });
      expect(Object.prototype.hasOwnProperty.call(rawMeta.docs, 'evil.png')).toBe(false);
      expect(
        Object.prototype.hasOwnProperty.call(rawMeta.docs, 'node_modules/evil/hack.md'),
      ).toBe(false);
      // Pre-existing non-LAN keys remain untouched
      expect(rawMeta.docs['photo.png']).toEqual({ tags: ['img'] });
      expect(rawMeta.docs['node_modules/pkg/README.md']).toEqual({ tags: ['dep'] });
    });

    it('cleans and migrates note-meta.json across NFD/NFC keys on deleteFile and renameFile', async () => {
      const root = await makeTempDir('lm-lan-r2-nfc-meta-');
      const store = createDesktopLanNotesStore({ getNotesRoot: () => root });
      const nfdName = 'cafe\u0301.md';
      const nfcName = 'caf\u00e9.md';

      // 1. deleteFile(NFD) removes NFC metadata entry while preserving unrelated keys
      await fs.writeFile(path.join(root, nfdName), '# nfd note', 'utf8');
      await fs.mkdir(path.join(root, '.lifemanager'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.lifemanager', 'note-meta.json'),
        JSON.stringify({
          version: 1,
          docs: {
            [nfcName]: { tags: ['咖啡'], starred: true },
            'keep.md': { tags: ['保留'] },
          },
        }),
        'utf8',
      );

      await store.deleteFile!(nfdName);
      const afterDeleteNfd = JSON.parse(
        await fs.readFile(path.join(root, '.lifemanager', 'note-meta.json'), 'utf8'),
      ) as { docs: Record<string, unknown> };
      expect(Object.prototype.hasOwnProperty.call(afterDeleteNfd.docs, nfcName)).toBe(false);
      expect(afterDeleteNfd.docs['keep.md']).toEqual({ tags: ['保留'] });

      // 2. deleteFile(NFC) removes NFD metadata entry
      await fs.writeFile(path.join(root, nfcName), '# nfc note', 'utf8');
      await fs.writeFile(
        path.join(root, '.lifemanager', 'note-meta.json'),
        JSON.stringify({
          version: 1,
          docs: {
            [nfdName]: { tags: ['拿铁'], starred: true },
          },
        }),
        'utf8',
      );
      await store.deleteFile!(nfcName);
      const afterDeleteNfc = JSON.parse(
        await fs.readFile(path.join(root, '.lifemanager', 'note-meta.json'), 'utf8'),
      ) as { docs: Record<string, unknown> };
      expect(Object.keys(afterDeleteNfc.docs)).toEqual([]);

      // 3. renameFile(NFD -> NFC) migrates NFD metadata key to canonical NFC key
      await fs.writeFile(path.join(root, nfdName), '# rename nfd->nfc', 'utf8');
      await fs.writeFile(
        path.join(root, '.lifemanager', 'note-meta.json'),
        JSON.stringify({
          version: 1,
          docs: {
            [nfdName]: { tags: ['手冲'], starred: true },
          },
        }),
        'utf8',
      );
      await store.renameFile!(nfdName, nfcName);
      const afterRenameToNfc = JSON.parse(
        await fs.readFile(path.join(root, '.lifemanager', 'note-meta.json'), 'utf8'),
      ) as { docs: Record<string, unknown> };
      expect(Object.prototype.hasOwnProperty.call(afterRenameToNfc.docs, nfdName)).toBe(false);
      expect(afterRenameToNfc.docs[nfcName]).toEqual({ tags: ['手冲'], starred: true });

      // 4. renameFile(NFD -> other.md) migrates NFC metadata key to other.md
      await fs.unlink(path.join(root, nfcName));
      await fs.writeFile(path.join(root, nfdName), '# rename nfd->other', 'utf8');
      await fs.writeFile(
        path.join(root, '.lifemanager', 'note-meta.json'),
        JSON.stringify({
          version: 1,
          docs: {
            [nfcName]: { tags: ['美式'], starred: true },
          },
        }),
        'utf8',
      );
      await store.renameFile!(nfdName, 'latte.md');
      const afterRenameToOther = JSON.parse(
        await fs.readFile(path.join(root, '.lifemanager', 'note-meta.json'), 'utf8'),
      ) as { docs: Record<string, unknown> };
      expect(Object.prototype.hasOwnProperty.call(afterRenameToOther.docs, nfcName)).toBe(false);
      expect(afterRenameToOther.docs['latte.md']).toEqual({ tags: ['美式'], starred: true });
    });

    it('invokes onCollectionsSynced with changedCollections (isolated from broadcast) and emits fresh status on notifyStatusChanged()', async () => {
      const notesRoot = await makeTempDir('lm-lan-r2-hooks-');
      const db = makeMemoryDb();
      let dbData = createEmptyDBData();
      let hasApiKey = true;

      const syncedCalls: string[][] = [];
      const onCollectionsSynced = vi.fn((changed: string[]) => {
        syncedCalls.push([...changed]);
        throw new Error('simulated side-effect failure');
      });
      const broadcastAllDBCollections = vi.fn();
      const statusEvents: MobileLanSyncStatusSnapshot[] = [];

      const controller = createMobileLanSyncMainController({
        host: '127.0.0.1',
        port: 0,
        advertiseHost: '127.0.0.1',
        readStoredDeviceId: () => 'desktop-r2-hooks',
        writeStoredDeviceId: () => undefined,
        getDeviceName: () => 'R2-Hooks-Desktop',
        getSnapshot: () => dbData,
        replaceAllSnapshot: (next) => {
          dbData = structuredClone(next);
        },
        withDBLock: async (task) => task(),
        onCollectionsSynced,
        broadcastAllDBCollections,
        getNotesRoot: () => notesRoot,
        getSqliteDatabase: () => db,
        hasDesktopAiApiKey: () => hasApiKey,
        onStatusChanged: (status) => {
          statusEvents.push(status);
        },
      });
      activeCleanups.push(async () => {
        await controller.stop();
      });

      const started = await controller.start();
      const pairRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: started.pairing!.pairingCode,
          mobileDeviceId: 'phone-r2-hooks',
          mobileDeviceName: 'R2 Hooks Phone',
        }),
      });
      const { sessionToken } = (await pairRes.json()) as { sessionToken: string };

      const deltaRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            collections: {
              dietRecords: [
                {
                  id: 'diet-r2-1',
                  date: '2026-12-30',
                  mealType: 'lunch',
                  foods: [{ name: '番茄炒蛋' }],
                  createdAt: '2026-12-30T12:00:00.000Z',
                  updatedAt: '2026-12-30T12:00:00.000Z',
                },
              ],
            },
            settings: {
              general: {
                username: '同步新昵称',
              },
            },
          },
        }),
      });
      expect(deltaRes.status).toBe(200);
      expect(onCollectionsSynced).toHaveBeenCalledTimes(1);
      expect(syncedCalls[0]).toEqual(expect.arrayContaining(['dietRecords', 'settings']));
      // Hook exception must NOT abort broadcastAllDBCollections
      expect(broadcastAllDBCollections).toHaveBeenCalledTimes(1);

      // notifyStatusChanged() emits fresh snapshot reflecting updated hasDesktopAiApiKey
      statusEvents.length = 0;
      hasApiKey = false;
      controller.notifyStatusChanged();
      await vi.waitFor(() => {
        expect(statusEvents.length).toBeGreaterThanOrEqual(1);
        expect(statusEvents[statusEvents.length - 1]?.hasDesktopAiApiKey).toBe(false);
      });
    });
  });

  describe('Round-3 audit fixes', () => {
    it('coalesces FTS & notes:changed once per /notes/sync batch, drains desktop queue first, pins notesRoot mid-batch, exposes isNotesSyncActive(), and blocks waitForNotesSyncIdle() until completion', async () => {
      const rootA = await makeTempDir('lm-lan-r3-root-a-');
      const rootB = await makeTempDir('lm-lan-r3-root-b-');
      const db = makeMemoryDb();
      let dbData = createEmptyDBData();
      let currentRoot = rootA;
      let backupInFlight = false;

      let resolveDrainGate!: () => void;
      let resolveDrainStarted!: () => void;
      let drainGate: Promise<void> | null = new Promise<void>((resolve) => {
        resolveDrainGate = resolve;
      });
      const drainStarted = new Promise<void>((resolve) => {
        resolveDrainStarted = resolve;
      });

      let resolveFtsGate!: () => void;
      let resolveFtsStarted!: () => void;
      let ftsGate: Promise<void> | null = new Promise<void>((resolve) => {
        resolveFtsGate = resolve;
      });
      const ftsStarted = new Promise<void>((resolve) => {
        resolveFtsStarted = resolve;
      });

      let activeDuringDrain = false;
      let activeDuringWrite = false;
      let activeDuringFts = false;
      let activeDuringBroadcast = false;

      const drainNotesRootQueue = vi.fn(async (_root: string) => {
        activeDuringDrain = controller.isNotesSyncActive();
        if (drainGate) {
          resolveDrainStarted();
          const gate = drainGate;
          drainGate = null;
          await gate;
        }
      });
      const syncNotesFtsBestEffort = vi.fn(async () => {
        activeDuringFts = controller.isNotesSyncActive();
        if (ftsGate) {
          resolveFtsStarted();
          const gate = ftsGate;
          ftsGate = null;
          await gate;
        }
      });
      const broadcastNotesChanged = vi.fn(() => {
        activeDuringBroadcast = controller.isNotesSyncActive();
      });

      const controller = createMobileLanSyncMainController({
        host: '127.0.0.1',
        port: 0,
        advertiseHost: '127.0.0.1',
        readStoredDeviceId: () => 'desktop-r3-batch',
        writeStoredDeviceId: () => undefined,
        getDeviceName: () => 'R3-Batch-Desktop',
        getSnapshot: () => dbData,
        replaceAllSnapshot: (next) => {
          dbData = structuredClone(next);
        },
        withDBLock: async (task) => task(),
        isBackupInFlight: () => backupInFlight,
        broadcastAllDBCollections: vi.fn(),
        getNotesRoot: () => currentRoot,
        drainNotesRootQueue,
        syncNotesFtsBestEffort,
        broadcastNotesChanged,
        getSqliteDatabase: () => db,
      });
      activeCleanups.push(async () => {
        await controller.stop();
      });

      expect(controller.isNotesSyncActive()).toBe(false);
      await expect(controller.waitForNotesSyncIdle()).resolves.toBeUndefined();

      const started = await controller.start();
      const pairRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: started.pairing!.pairingCode,
          mobileDeviceId: 'phone-r3-batch',
          mobileDeviceName: 'R3 Batch Phone',
        }),
      });
      const { sessionToken } = (await pairRes.json()) as { sessionToken: string };

      // Flip currentRoot to rootB after the first pushed note finishes writing to verify pinnedNotesRoot
      const realUtimes = fs.utimes.bind(fs);
      let utimesCallCount = 0;
      const utimesSpy = vi.spyOn(fs, 'utimes').mockImplementation(async (targetPath, atime, mtime) => {
        utimesCallCount += 1;
        if (utimesCallCount === 1) {
          activeDuringWrite = controller.isNotesSyncActive();
          currentRoot = rootB;
        }
        return realUtimes(targetPath, atime, mtime);
      });

      const content1 = '# 笔记一\n第一篇';
      const content2 = '# 笔记二\n第二篇';
      const content3 = '# 笔记三\n第三篇';
      const batchPromise = fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          clientManifest: [],
          pushFiles: [
            {
              path: 'batch/a.md',
              content: content1,
              sha256: sha256(content1),
              updatedAt: '2026-12-30T10:00:00.000Z',
            },
            {
              path: 'batch/b.md',
              content: content2,
              sha256: sha256(content2),
              updatedAt: '2026-12-30T10:01:00.000Z',
            },
            {
              path: 'batch/c.md',
              content: content3,
              sha256: sha256(content3),
              updatedAt: '2026-12-30T10:02:00.000Z',
            },
          ],
          noteMeta: {
            'batch/a.md': { tags: ['一'], starred: true },
            'batch/b.md': { tags: ['二'], starred: false },
          },
        }),
      });

      // Wait until drainNotesRootQueue has started
      await drainStarted;
      expect(drainNotesRootQueue).toHaveBeenCalledTimes(1);
      expect(drainNotesRootQueue).toHaveBeenCalledWith(rootA);
      expect(activeDuringDrain).toBe(true);
      expect(controller.isNotesSyncActive()).toBe(true);
      // No mutations may happen before drainNotesRootQueue completes
      expect(await fs.readdir(rootA)).toEqual([]);

      let idleResolved = false;
      const idlePromise = controller.waitForNotesSyncIdle().then(() => {
        idleResolved = true;
      });
      await new Promise((r) => setTimeout(r, 20));
      expect(idleResolved).toBe(false);

      // Release drain -> batch writes 3 files + meta, then coalesces into 1 FTS flush
      resolveDrainGate();
      await ftsStarted;
      expect(activeDuringWrite).toBe(true);
      expect(activeDuringFts).toBe(true);
      // waitForNotesSyncIdle must STILL wait until FTS flush & broadcast complete
      await new Promise((r) => setTimeout(r, 20));
      expect(idleResolved).toBe(false);

      resolveFtsGate();
      const [batchRes] = await Promise.all([batchPromise, idlePromise]);
      utimesSpy.mockRestore();

      expect(batchRes.status).toBe(200);
      expect(idleResolved).toBe(true);
      expect(controller.isNotesSyncActive()).toBe(false);
      expect(activeDuringBroadcast).toBe(true);

      // Coalesced: 3 files + 1 meta write -> exactly 1 FTS rebuild & 1 broadcast
      expect(syncNotesFtsBestEffort).toHaveBeenCalledTimes(1);
      expect(broadcastNotesChanged).toHaveBeenCalledTimes(1);

      // All 3 files + metadata landed in pinned rootA, nothing leaked into rootB
      expect(await fs.readFile(path.join(rootA, 'batch', 'a.md'), 'utf8')).toBe(content1);
      expect(await fs.readFile(path.join(rootA, 'batch', 'b.md'), 'utf8')).toBe(content2);
      expect(await fs.readFile(path.join(rootA, 'batch', 'c.md'), 'utf8')).toBe(content3);
      const rawMetaA = JSON.parse(
        await fs.readFile(path.join(rootA, '.lifemanager', 'note-meta.json'), 'utf8'),
      ) as { docs: Record<string, unknown> };
      expect(rawMetaA.docs['batch/a.md']).toEqual({ tags: ['一'], starred: true });
      expect(await fs.readdir(rootB)).toEqual([]);

      // Pull-only sync does not trigger FTS or broadcast
      currentRoot = rootA;
      const pullRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({ clientManifest: [], pushFiles: [] }),
      });
      expect(pullRes.status).toBe(200);
      expect(syncNotesFtsBestEffort).toHaveBeenCalledTimes(1);
      expect(broadcastNotesChanged).toHaveBeenCalledTimes(1);

      // Partial batch failure (backup starts after file 1) still flushes FTS & broadcast once and clears active state
      const partial1 = '# 部分写入一';
      const partial2 = '# 部分写入二';
      let partialUtimesSeen = 0;
      const partialSpy = vi.spyOn(fs, 'utimes').mockImplementation(async (targetPath, atime, mtime) => {
        partialUtimesSeen += 1;
        if (partialUtimesSeen === 1) {
          backupInFlight = true;
        }
        return realUtimes(targetPath, atime, mtime);
      });
      const partialRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          clientManifest: [],
          pushFiles: [
            {
              path: 'partial/one.md',
              content: partial1,
              sha256: sha256(partial1),
              updatedAt: '2026-12-30T11:00:00.000Z',
            },
            {
              path: 'partial/two.md',
              content: partial2,
              sha256: sha256(partial2),
              updatedAt: '2026-12-30T11:01:00.000Z',
            },
          ],
        }),
      });
      partialSpy.mockRestore();
      backupInFlight = false;

      expect(partialRes.status).toBe(503);
      expect(controller.isNotesSyncActive()).toBe(false);
      expect(await fs.readFile(path.join(rootA, 'partial', 'one.md'), 'utf8')).toBe(partial1);
      await expect(fs.access(path.join(rootA, 'partial', 'two.md'))).rejects.toThrow();
      expect(syncNotesFtsBestEffort).toHaveBeenCalledTimes(2);
      expect(broadcastNotesChanged).toHaveBeenCalledTimes(2);
    });

    it('picks up a just-finished root switch during drainNotesRootQueue and re-checks write guard after drain', async () => {
      const rootA = await makeTempDir('lm-lan-r3-switch-a-');
      const rootB = await makeTempDir('lm-lan-r3-switch-b-');
      const db = makeMemoryDb();
      let dbData = createEmptyDBData();
      let currentRoot = rootA;
      let backupInFlight = false;
      let triggerBackupOnDrain = false;
      let switchRootOnDrain = true;

      const drainedRoots: string[] = [];
      const syncNotesFtsBestEffort = vi.fn();
      const broadcastNotesChanged = vi.fn();

      const controller = createMobileLanSyncMainController({
        host: '127.0.0.1',
        port: 0,
        advertiseHost: '127.0.0.1',
        readStoredDeviceId: () => 'desktop-r3-drain-switch',
        writeStoredDeviceId: () => undefined,
        getDeviceName: () => 'R3-Switch-Desktop',
        getSnapshot: () => dbData,
        replaceAllSnapshot: (next) => {
          dbData = structuredClone(next);
        },
        withDBLock: async (task) => task(),
        isBackupInFlight: () => backupInFlight,
        broadcastAllDBCollections: vi.fn(),
        getNotesRoot: () => currentRoot,
        drainNotesRootQueue: async (root) => {
          drainedRoots.push(root);
          if (switchRootOnDrain && root === rootA) {
            switchRootOnDrain = false;
            currentRoot = rootB;
          }
          if (triggerBackupOnDrain) {
            backupInFlight = true;
          }
        },
        syncNotesFtsBestEffort,
        broadcastNotesChanged,
        getSqliteDatabase: () => db,
      });
      activeCleanups.push(async () => {
        await controller.stop();
      });

      const started = await controller.start();
      const pairRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: started.pairing!.pairingCode,
          mobileDeviceId: 'phone-r3-switch',
          mobileDeviceName: 'R3 Switch Phone',
        }),
      });
      const { sessionToken } = (await pairRes.json()) as { sessionToken: string };

      const content = '# 切根后写入';
      const switchedRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          clientManifest: [],
          pushFiles: [
            {
              path: 'switched.md',
              content,
              sha256: sha256(content),
              updatedAt: '2026-12-30T12:00:00.000Z',
            },
          ],
        }),
      });
      expect(switchedRes.status).toBe(200);
      expect(drainedRoots).toEqual([rootA, rootB]);
      expect(await fs.readdir(rootA)).toEqual([]);
      expect(await fs.readFile(path.join(rootB, 'switched.md'), 'utf8')).toBe(content);
      expect(syncNotesFtsBestEffort).toHaveBeenCalledTimes(1);
      expect(broadcastNotesChanged).toHaveBeenCalledTimes(1);

      // If backup starts while draining, post-drain assertSyncWriteAllowed aborts before mutating
      triggerBackupOnDrain = true;
      const blockedContent = '# 不应落盘';
      const abortedRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          clientManifest: [],
          pushFiles: [
            {
              path: 'aborted.md',
              content: blockedContent,
              sha256: sha256(blockedContent),
              updatedAt: '2026-12-30T12:05:00.000Z',
            },
          ],
        }),
      });
      expect(abortedRes.status).toBe(503);
      expect(await abortedRes.json()).toMatchObject({ ok: false, error: 'BACKUP_IN_FLIGHT' });
      expect(controller.isNotesSyncActive()).toBe(false);
      await expect(fs.access(path.join(rootB, 'aborted.md'))).rejects.toThrow();
      expect(syncNotesFtsBestEffort).toHaveBeenCalledTimes(1);
      expect(broadcastNotesChanged).toHaveBeenCalledTimes(1);
    });

    it('clears stale target metadata when renameFile source has no metadata, does not create note-meta.json on NFD->NFC without metadata, and captures root once in standalone renameFile', async () => {
      // 1. Source has no metadata, destination has stale metadata -> destination metadata is cleared
      const root = await makeTempDir('lm-lan-r3-rename-meta-');
      const store = createDesktopLanNotesStore({ getNotesRoot: () => root });
      await fs.writeFile(path.join(root, 'src.md'), '# source without meta', 'utf8');
      await fs.writeFile(path.join(root, 'dst.md'), '# old destination', 'utf8');
      await fs.mkdir(path.join(root, '.lifemanager'), { recursive: true });
      await fs.writeFile(
        path.join(root, '.lifemanager', 'note-meta.json'),
        JSON.stringify({
          version: 1,
          docs: {
            'dst.md': { tags: ['old'], starred: true },
            'keep.md': { tags: ['保留'], starred: true },
          },
        }),
        'utf8',
      );

      await store.renameFile!('src.md', 'dst.md');
      expect((await store.readFile('dst.md'))?.content).toBe('# source without meta');
      const rawAfterOverwrite = JSON.parse(
        await fs.readFile(path.join(root, '.lifemanager', 'note-meta.json'), 'utf8'),
      ) as { docs: Record<string, unknown> };
      expect(Object.prototype.hasOwnProperty.call(rawAfterOverwrite.docs, 'dst.md')).toBe(false);
      expect(rawAfterOverwrite.docs['keep.md']).toEqual({ tags: ['保留'], starred: true });

      // 2. Source has no metadata, destination has stale NFD key -> cleared cleanly too
      const nfdTarget = 'cafe\u0301.md';
      const nfcTarget = 'caf\u00e9.md';
      await fs.writeFile(path.join(root, 'plain.md'), '# plain source', 'utf8');
      await fs.writeFile(
        path.join(root, '.lifemanager', 'note-meta.json'),
        JSON.stringify({
          version: 1,
          docs: {
            [nfdTarget]: { tags: ['stale-nfd'], starred: true },
          },
        }),
        'utf8',
      );
      await store.renameFile!('plain.md', nfcTarget);
      const rawAfterNfdClear = JSON.parse(
        await fs.readFile(path.join(root, '.lifemanager', 'note-meta.json'), 'utf8'),
      ) as { docs: Record<string, unknown> };
      expect(Object.keys(rawAfterNfdClear.docs)).toEqual([]);

      // 3. NFD -> NFC rename when NO note-meta.json exists must NOT create .lifemanager/note-meta.json
      const cleanRoot = await makeTempDir('lm-lan-r3-clean-nfd-');
      const cleanStore = createDesktopLanNotesStore({ getNotesRoot: () => cleanRoot });
      await fs.writeFile(path.join(cleanRoot, nfdTarget), '# no metadata at all', 'utf8');
      await cleanStore.renameFile!(nfdTarget, nfcTarget);
      expect((await cleanStore.readFile(nfcTarget))?.content).toBe('# no metadata at all');
      await expect(
        fs.access(path.join(cleanRoot, '.lifemanager', 'note-meta.json')),
      ).rejects.toThrow();

      // 4. Plain src -> dst rename when neither has metadata must also NOT create note-meta.json
      await fs.writeFile(path.join(cleanRoot, 'alpha.md'), '# alpha', 'utf8');
      await cleanStore.renameFile!('alpha.md', 'beta.md');
      expect((await cleanStore.readFile('beta.md'))?.content).toBe('# alpha');
      await expect(
        fs.access(path.join(cleanRoot, '.lifemanager', 'note-meta.json')),
      ).rejects.toThrow();

      // 5. Standalone renameFile captures getNotesRoot() once per call
      const otherRoot = await makeTempDir('lm-lan-r3-other-root-');
      let rootCalls = 0;
      const singleCaptureStore = createDesktopLanNotesStore({
        getNotesRoot: () => {
          rootCalls += 1;
          return rootCalls === 1 ? cleanRoot : otherRoot;
        },
      });
      await singleCaptureStore.renameFile!('beta.md', 'gamma.md');
      expect(rootCalls).toBe(1);
      expect(await fs.readFile(path.join(cleanRoot, 'gamma.md'), 'utf8')).toBe('# alpha');
      expect(await fs.readdir(otherRoot)).toEqual([]);
    });
  });

  describe('Round-4 audit fixes', () => {
    it('preserves desktop tags, starred state, and canonical casing on NFD/NFC and case-variant collisions in writeMeta & readMeta', async () => {
      // 1. NFD/NFC collision in readMeta and writeMeta (all platforms)
      const nfdRoot = await makeTempDir('lm-lan-r4-meta-nfd-');
      const nfdKey = 'Cafe\u0301/Plan.md';
      const nfcKey = nfdKey.normalize('NFC');
      await fs.mkdir(path.join(nfdRoot, '.lifemanager'), { recursive: true });
      await fs.writeFile(
        path.join(nfdRoot, '.lifemanager', 'note-meta.json'),
        JSON.stringify({
          version: 1,
          docs: {
            [nfdKey]: { tags: ['手冲', '共享'], starred: true },
            [nfcKey]: { tags: ['共享', '拿铁'] },
          },
        }),
        'utf8',
      );

      const nfdStore = createDesktopLanNotesStore({ getNotesRoot: () => nfdRoot });
      const readNfdMerged = await nfdStore.readMeta!();
      expect(Object.keys(readNfdMerged)).toEqual([nfcKey]);
      expect(readNfdMerged[nfcKey]).toEqual({
        tags: ['手冲', '共享', '拿铁'],
        starred: true,
      });

      // Colliding NFD + NFC entries in writeMeta merge union tags/starred and purge NFD without wiping NFC
      await nfdStore.writeMeta!({
        [nfdKey]: { tags: ['桌面标签', '重合'], starred: true },
        [nfcKey]: { tags: ['重合', '手机标签'], starred: false },
      });
      const rawNfdAfterMerge = JSON.parse(
        await fs.readFile(path.join(nfdRoot, '.lifemanager', 'note-meta.json'), 'utf8'),
      ) as { docs: Record<string, unknown> };
      expect(Object.keys(rawNfdAfterMerge.docs)).toEqual([nfcKey]);
      expect(rawNfdAfterMerge.docs[nfcKey]).toEqual({
        tags: ['桌面标签', '重合', '手机标签'],
        starred: true,
      });

      // Colliding NFD (empty/unstarred) + NFC (tagged/starred) must NOT wipe tags or star
      await nfdStore.writeMeta!({
        [nfcKey]: { tags: ['保底标签'], starred: true },
        [nfdKey]: { tags: [], starred: false },
      });
      const rawNfdAfterEmptyCollision = JSON.parse(
        await fs.readFile(path.join(nfdRoot, '.lifemanager', 'note-meta.json'), 'utf8'),
      ) as { docs: Record<string, unknown> };
      expect(Object.keys(rawNfdAfterEmptyCollision.docs)).toEqual([nfcKey]);
      expect(rawNfdAfterEmptyCollision.docs[nfcKey]).toEqual({
        tags: ['保底标签'],
        starred: true,
      });

      // 2. Case-variant collision on win32 / darwin
      if (process.platform === 'win32' || process.platform === 'darwin') {
        const caseRoot = await makeTempDir('lm-lan-r4-meta-case-');
        await fs.mkdir(path.join(caseRoot, '.lifemanager'), { recursive: true });
        await fs.writeFile(
          path.join(caseRoot, '.lifemanager', 'note-meta.json'),
          JSON.stringify({
            version: 1,
            docs: {
              'Projects/Plan.md': { tags: ['桌面'], starred: true },
              'Cafe\u0301.md': { tags: ['大写NFD'], starred: true },
              'caf\u00e9.md': { tags: ['小写NFC'] },
            },
          }),
          'utf8',
        );

        const caseStore = createDesktopLanNotesStore({ getNotesRoot: () => caseRoot });

        // readMeta merges NFD uppercase + NFC lowercase into a single canonical entry preferring exact NFC rawKey
        const readCaseMeta = await caseStore.readMeta!();
        expect(Object.keys(readCaseMeta).sort()).toEqual(['Projects/Plan.md', 'caf\u00e9.md']);
        expect(readCaseMeta['caf\u00e9.md']).toEqual({
          tags: ['大写NFD', '小写NFC'],
          starred: true,
        });

        // writeMeta with case-variant collision (desktop key + lowercase mobile key) retains desktop canonical casing & merges union
        await caseStore.writeMeta!({
          'projects/plan.md': { tags: ['手机', '桌面'], starred: false },
          'Projects/Plan.md': { tags: ['桌面', '重要'], starred: true },
          'Cafe\u0301.md': { tags: ['合入A'], starred: true },
          'caf\u00e9.md': { tags: ['合入B'], starred: false },
        });
        const rawCaseAfterCollision = JSON.parse(
          await fs.readFile(path.join(caseRoot, '.lifemanager', 'note-meta.json'), 'utf8'),
        ) as { docs: Record<string, unknown> };
        expect(Object.keys(rawCaseAfterCollision.docs).sort()).toEqual([
          'Projects/Plan.md',
          'caf\u00e9.md',
        ]);
        expect(rawCaseAfterCollision.docs['Projects/Plan.md']).toEqual({
          tags: ['手机', '桌面', '重要'],
          starred: true,
        });
        expect(rawCaseAfterCollision.docs['caf\u00e9.md']).toEqual({
          tags: ['合入A', '合入B'],
          starred: true,
        });

        // Case-variant collision where mobile sends empty entry after desktop entry must NOT wipe desktop tags
        await caseStore.writeMeta!({
          'Projects/Plan.md': { tags: ['保留标签'], starred: true },
          'projects/plan.md': { tags: [], starred: false },
        });
        const rawCaseAfterEmpty = JSON.parse(
          await fs.readFile(path.join(caseRoot, '.lifemanager', 'note-meta.json'), 'utf8'),
        ) as { docs: Record<string, unknown> };
        expect(Object.keys(rawCaseAfterEmpty.docs)).toEqual(['Projects/Plan.md']);
        expect(rawCaseAfterEmpty.docs['Projects/Plan.md']).toEqual({
          tags: ['保留标签'],
          starred: true,
        });

        // Single lowercase incoming update still retains desktop's canonical casing
        await caseStore.writeMeta!({
          'projects/plan.md': { tags: ['更新标签'], starred: true },
        });
        const rawCaseSingleLower = JSON.parse(
          await fs.readFile(path.join(caseRoot, '.lifemanager', 'note-meta.json'), 'utf8'),
        ) as { docs: Record<string, unknown> };
        expect(Object.keys(rawCaseSingleLower.docs)).toEqual(['Projects/Plan.md']);
        expect(rawCaseSingleLower.docs['Projects/Plan.md']).toEqual({
          tags: ['更新标签'],
          starred: true,
        });

        // Explicit clear via case-variant key removes desktop entry cleanly
        await caseStore.writeMeta!({
          'projects/plan.md': { tags: [], starred: false },
        });
        const rawCaseAfterClear = JSON.parse(
          await fs.readFile(path.join(caseRoot, '.lifemanager', 'note-meta.json'), 'utf8'),
        ) as { docs: Record<string, unknown> };
        expect(Object.keys(rawCaseAfterClear.docs)).toEqual([]);
      }
    });

    it('rejects a symlinked/junctioned or non-directory notesRoot in readFile and writeFile', async () => {
      const realOutsideDir = await makeTempDir('lm-lan-r4-symroot-outside-');
      const parentDir = await makeTempDir('lm-lan-r4-symroot-parent-');
      await fs.writeFile(path.join(realOutsideDir, 'secret.md'), '# top secret', 'utf8');

      const symlinkNotesRoot = path.join(parentDir, 'linked-notes-root');
      await fs.symlink(
        realOutsideDir,
        symlinkNotesRoot,
        process.platform === 'win32' ? 'junction' : 'dir',
      );

      const symRootStore = createDesktopLanNotesStore({
        getNotesRoot: () => symlinkNotesRoot,
      });

      await expect(symRootStore.readFile('secret.md')).rejects.toThrow(/符号链接|笔记根目录/);
      await expect(
        symRootStore.writeFile('pwn.md', '# hack', '2026-12-30T10:00:00.000Z'),
      ).rejects.toThrow(/符号链接|笔记根目录/);
      await expect(
        symRootStore.writeFile('nested/pwn.md', '# hack', '2026-12-30T10:00:00.000Z'),
      ).rejects.toThrow(/符号链接|笔记根目录/);
      await expect(fs.access(path.join(realOutsideDir, 'pwn.md'))).rejects.toThrow();
      await expect(fs.access(path.join(realOutsideDir, 'nested', 'pwn.md'))).rejects.toThrow();

      // A regular file as notesRoot must also be rejected
      const fileAsRoot = path.join(parentDir, 'not-a-dir');
      await fs.writeFile(fileAsRoot, 'plain file', 'utf8');
      const fileRootStore = createDesktopLanNotesStore({
        getNotesRoot: () => fileAsRoot,
      });
      await expect(fileRootStore.readFile('any.md')).rejects.toThrow(/符号链接|笔记根目录/);
      await expect(
        fileRootStore.writeFile('any.md', '# body', '2026-12-30T10:00:00.000Z'),
      ).rejects.toThrow(/符号链接|笔记根目录/);

      // A missing notesRoot still allows readFile -> null and writeFile -> creates root safely
      const missingRoot = path.join(parentDir, 'fresh-notes-root');
      const freshStore = createDesktopLanNotesStore({
        getNotesRoot: () => missingRoot,
      });
      expect(await freshStore.readFile('missing.md')).toBeNull();
      await freshStore.writeFile('sub/welcome.md', '# hello', '2026-12-30T10:00:00.000Z');
      expect((await freshStore.readFile('sub/welcome.md'))?.content).toBe('# hello');
    });

    it('still invokes broadcastJournalLibraryChanged when reconcileJournalMirror rejects during delta sync', async () => {
      const notesRoot = await makeTempDir('lm-lan-r4-journal-iso-');
      const db = makeMemoryDb();
      let dbData = createEmptyDBData();

      const reconcileJournalMirror = vi.fn(async () => {
        throw new Error('simulated EIO during journal mirror reconcile');
      });
      const broadcastJournalLibraryChanged = vi.fn();
      const broadcastAllDBCollections = vi.fn();

      const controller = createMobileLanSyncMainController({
        host: '127.0.0.1',
        port: 0,
        advertiseHost: '127.0.0.1',
        readStoredDeviceId: () => 'desktop-r4-journal-iso',
        writeStoredDeviceId: () => undefined,
        getDeviceName: () => 'R4-Journal-Iso-Desktop',
        getSnapshot: () => dbData,
        replaceAllSnapshot: (next) => {
          dbData = structuredClone(next);
        },
        withDBLock: async (task) => task(),
        reconcileJournalMirror,
        broadcastJournalLibraryChanged,
        broadcastAllDBCollections,
        getNotesRoot: () => notesRoot,
        getSqliteDatabase: () => db,
      });
      activeCleanups.push(async () => {
        await controller.stop();
      });

      const started = await controller.start();
      const pairRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: started.pairing!.pairingCode,
          mobileDeviceId: 'phone-r4-journal-iso',
          mobileDeviceName: 'R4 Journal Phone',
        }),
      });
      const { sessionToken } = (await pairRes.json()) as { sessionToken: string };

      const deltaRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            journals: {
              '2026-12-31': {
                date: '2026-12-31',
                lifeLog: '跨年日记同步',
                updatedAt: '2026-12-31T20:00:00.000Z',
              },
            },
          },
        }),
      });
      expect(deltaRes.status).toBe(200);
      expect(reconcileJournalMirror).toHaveBeenCalledTimes(1);
      expect(broadcastAllDBCollections).toHaveBeenCalledTimes(1);
      expect(broadcastJournalLibraryChanged).toHaveBeenCalledTimes(1);

      // Even if broadcastJournalLibraryChanged itself throws, delta sync remains isolated and returns 200
      broadcastJournalLibraryChanged.mockImplementationOnce(() => {
        throw new Error('simulated broadcast window destroyed');
      });
      const deltaRes2 = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            journals: {
              '2026-12-31': {
                date: '2026-12-31',
                lifeLog: '跨年日记同步二次更新',
                updatedAt: '2026-12-31T21:00:00.000Z',
              },
            },
          },
        }),
      });
      expect(deltaRes2.status).toBe(200);
      expect(reconcileJournalMirror).toHaveBeenCalledTimes(2);
      expect(broadcastJournalLibraryChanged).toHaveBeenCalledTimes(2);
    });

    it('still invokes onNotesMutated in deleteFile and renameFile even when post-mutation metadata cleanup errors or .lifemanager becomes a symlink mid-flight', async () => {
      // 1. deleteFile: .lifemanager turns into a symlink immediately after fs.unlink
      const deleteRoot = await makeTempDir('lm-lan-r4-del-postmeta-');
      const outsideMetaDir = await makeTempDir('lm-lan-r4-outside-meta-');
      const outsideMetaPath = path.join(outsideMetaDir, 'note-meta.json');
      const untouchedOutsideMeta = JSON.stringify({
        version: 1,
        docs: { 'victim.md': { tags: ['outside'], starred: true } },
      });
      await fs.writeFile(outsideMetaPath, untouchedOutsideMeta, 'utf8');
      await fs.writeFile(path.join(deleteRoot, 'victim.md'), '# to delete', 'utf8');

      const onDeleteMutated = vi.fn();
      const deleteStore = createDesktopLanNotesStore({
        getNotesRoot: () => deleteRoot,
        onNotesMutated: onDeleteMutated,
      });

      const realUnlink = fs.unlink.bind(fs);
      const unlinkSpy = vi.spyOn(fs, 'unlink').mockImplementation(async (target) => {
        await realUnlink(target);
        await fs.symlink(
          outsideMetaDir,
          path.join(deleteRoot, '.lifemanager'),
          process.platform === 'win32' ? 'junction' : 'dir',
        );
      });

      await deleteStore.deleteFile!('victim.md');
      unlinkSpy.mockRestore();

      await expect(fs.access(path.join(deleteRoot, 'victim.md'))).rejects.toThrow();
      expect(onDeleteMutated).toHaveBeenCalledTimes(1);
      // Symlinked outside metadata must NOT be touched
      expect(await fs.readFile(outsideMetaPath, 'utf8')).toBe(untouchedOutsideMeta);

      // 2. renameFile: .lifemanager turns into a symlink immediately after the 2nd rename hop
      const renameRoot = await makeTempDir('lm-lan-r4-ren-postmeta-');
      await fs.writeFile(path.join(renameRoot, 'src.md'), '# moved note', 'utf8');

      const onRenameMutated = vi.fn();
      const renameStore = createDesktopLanNotesStore({
        getNotesRoot: () => renameRoot,
        onNotesMutated: onRenameMutated,
      });

      const realRename = fs.rename.bind(fs);
      let renameCalls = 0;
      const renameSpy = vi.spyOn(fs, 'rename').mockImplementation(async (from, to) => {
        await realRename(from, to);
        renameCalls += 1;
        if (renameCalls === 2) {
          await fs.symlink(
            outsideMetaDir,
            path.join(renameRoot, '.lifemanager'),
            process.platform === 'win32' ? 'junction' : 'dir',
          );
        }
      });

      await renameStore.renameFile!('src.md', 'dst.md');
      renameSpy.mockRestore();

      await expect(fs.access(path.join(renameRoot, 'src.md'))).rejects.toThrow();
      expect(await fs.readFile(path.join(renameRoot, 'dst.md'), 'utf8')).toBe('# moved note');
      expect(onRenameMutated).toHaveBeenCalledTimes(1);
      // Symlinked outside metadata must NOT be touched
      expect(await fs.readFile(outsideMetaPath, 'utf8')).toBe(untouchedOutsideMeta);
    });
  });

  describe('Round-5 audit fixes', () => {
    it('rebuilds derived dailyStats accurately via buildDailyStatsFromFocusLogs when added, updated, and soft-deleted focusLogs sync over /delta while dailyStats is already non-empty', async () => {
      const notesRoot = await makeTempDir('lm-lan-r5-daily-stats-');
      const db = makeMemoryDb();
      let dbData = createEmptyDBData();
      dbData.focusLogs = [
        {
          id: 'focus-1',
          date: '2026-12-28',
          startTime: '09:00',
          endTime: '09:25',
          duration: 25,
          tag: '学习',
          createdAt: '2026-12-28T09:25:00.000Z',
          updatedAt: '2026-12-28T09:25:00.000Z',
        },
        {
          id: 'focus-2',
          date: '2026-12-29',
          startTime: '14:00',
          endTime: '14:30',
          duration: 30,
          tag: '阅读',
          createdAt: '2026-12-29T14:30:00.000Z',
          updatedAt: '2026-12-29T14:30:00.000Z',
        },
      ];
      // Pre-populate non-empty dailyStats (including a stale date to verify full derived rebuild only when focusLogs changes)
      dbData.dailyStats = [
        { date: '2026-12-27', focusDuration: 99 },
        { date: '2026-12-28', focusDuration: 25 },
        { date: '2026-12-29', focusDuration: 30 },
      ];

      const replaceAllSnapshot = vi.fn(async (next: DBData) => {
        dbData = structuredClone(next);
      });
      const broadcastAllDBCollections = vi.fn();

      const controller = createMobileLanSyncMainController({
        host: '127.0.0.1',
        port: 0,
        advertiseHost: '127.0.0.1',
        readStoredDeviceId: () => 'desktop-r5-daily-stats',
        writeStoredDeviceId: () => undefined,
        getDeviceName: () => 'R5-DailyStats-Desktop',
        getSnapshot: () => dbData,
        replaceAllSnapshot,
        withDBLock: async (task) => task(),
        broadcastAllDBCollections,
        getNotesRoot: () => notesRoot,
        getSqliteDatabase: () => db,
      });
      activeCleanups.push(async () => {
        await controller.stop();
      });

      const started = await controller.start();
      const pairRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: started.pairing!.pairingCode,
          mobileDeviceId: 'phone-r5-stats',
          mobileDeviceName: 'R5 Stats Phone',
        }),
      });
      const { sessionToken } = (await pairRes.json()) as { sessionToken: string };

      // 0. Non-focusLogs delta should leave existing dailyStats untouched
      const taskOnlyRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            collections: {
              tasks: [
                {
                  id: 'task-r5-1',
                  title: '不涉及专注日志的任务',
                  completed: false,
                  priority: 'medium',
                  quadrant: 'q2',
                  tags: [],
                  createdAt: '2026-12-30T08:00:00.000Z',
                  updatedAt: '2026-12-30T08:00:00.000Z',
                },
              ],
            },
          },
        }),
      });
      expect(taskOnlyRes.status).toBe(200);
      expect(dbData.dailyStats).toEqual([
        { date: '2026-12-27', focusDuration: 99 },
        { date: '2026-12-28', focusDuration: 25 },
        { date: '2026-12-29', focusDuration: 30 },
      ]);

      // 1. Add focusLogs on an existing date (2026-12-28) and a new date (2026-12-30)
      const addRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            collections: {
              focusLogs: [
                {
                  id: 'focus-3',
                  date: '2026-12-28',
                  startTime: '15:00',
                  endTime: '15:20',
                  duration: 20,
                  tag: '复习',
                  createdAt: '2026-12-28T15:20:00.000Z',
                  updatedAt: '2026-12-28T15:20:00.000Z',
                },
                {
                  id: 'focus-4',
                  date: '2026-12-30',
                  startTime: '10:00',
                  endTime: '10:45',
                  duration: 45,
                  tag: '写作',
                  createdAt: '2026-12-30T10:45:00.000Z',
                  updatedAt: '2026-12-30T10:45:00.000Z',
                },
              ],
            },
          },
        }),
      });
      expect(addRes.status).toBe(200);
      expect(dbData.dailyStats).toEqual([
        { date: '2026-12-28', focusDuration: 45 },
        { date: '2026-12-29', focusDuration: 30 },
        { date: '2026-12-30', focusDuration: 45 },
      ]);

      // 2. Update an existing focusLog's duration (focus-1: 25 -> 50)
      const updateRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            collections: {
              focusLogs: [
                {
                  id: 'focus-1',
                  date: '2026-12-28',
                  startTime: '09:00',
                  endTime: '09:50',
                  duration: 50,
                  tag: '学习',
                  createdAt: '2026-12-28T09:25:00.000Z',
                  updatedAt: '2026-12-30T11:00:00.000Z',
                },
              ],
            },
          },
        }),
      });
      expect(updateRes.status).toBe(200);
      expect(dbData.dailyStats).toEqual([
        { date: '2026-12-28', focusDuration: 70 },
        { date: '2026-12-29', focusDuration: 30 },
        { date: '2026-12-30', focusDuration: 45 },
      ]);

      // 3. Soft-delete focusLogs (focus-2 removes 2026-12-29 entirely; focus-3 reduces 2026-12-28 to 50)
      const deleteRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            collections: {
              focusLogs: [
                {
                  id: 'focus-2',
                  date: '2026-12-29',
                  startTime: '14:00',
                  endTime: '14:30',
                  duration: 30,
                  tag: '阅读',
                  createdAt: '2026-12-29T14:30:00.000Z',
                  updatedAt: '2026-12-30T12:00:00.000Z',
                  deletedAt: '2026-12-30T12:00:00.000Z',
                },
                {
                  id: 'focus-3',
                  date: '2026-12-28',
                  startTime: '15:00',
                  endTime: '15:20',
                  duration: 20,
                  tag: '复习',
                  createdAt: '2026-12-28T15:20:00.000Z',
                  updatedAt: '2026-12-30T12:05:00.000Z',
                  deletedAt: '2026-12-30T12:05:00.000Z',
                },
              ],
            },
          },
        }),
      });
      expect(deleteRes.status).toBe(200);
      expect(dbData.dailyStats).toEqual([
        { date: '2026-12-28', focusDuration: 50 },
        { date: '2026-12-30', focusDuration: 45 },
      ]);
      expect(broadcastAllDBCollections).toHaveBeenCalledTimes(4);

      // 4. Pre-existing corrupted local focusLogs (missing date / non-finite duration / padded date) must not crash dailyStats rebuild
      dbData.focusLogs = [
        ...dbData.focusLogs,
        { id: 'corrupt-no-date', duration: 99 } as unknown as DBData['focusLogs'][number],
        { id: 'corrupt-inf-dur', date: '2026-12-31', duration: Number.POSITIVE_INFINITY } as unknown as DBData['focusLogs'][number],
        {
          id: 'corrupt-pad-date',
          date: ' 2026-12-30 ',
          startTime: '16:00',
          endTime: '16:15',
          duration: 15,
          tag: '补录',
          createdAt: '2026-12-30T16:15:00.000Z',
          updatedAt: '2026-12-30T16:15:00.000Z',
        },
      ];
      const resilientRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            collections: {
              focusLogs: [
                {
                  id: 'focus-5',
                  date: ' 2026-12-30 ',
                  startTime: '17:00',
                  endTime: '17:10',
                  duration: 10,
                  tag: '收尾',
                  createdAt: '2026-12-30T17:10:00.000Z',
                  updatedAt: '2026-12-30T17:10:00.000Z',
                },
              ],
            },
          },
        }),
      });
      expect(resilientRes.status).toBe(200);
      expect(dbData.dailyStats).toEqual([
        { date: '2026-12-28', focusDuration: 50 },
        { date: '2026-12-30', focusDuration: 70 },
      ]);
    });

    it('blocks /delta and /notes/sync with HTTP 409 INTERNAL_AGENT_RUN_ACTIVE when isInternalAgentRunActive() is true and resumes cleanly once false', async () => {
      const notesRoot = await makeTempDir('lm-lan-r5-agent-mutex-');
      const db = makeMemoryDb();
      let dbData = createEmptyDBData();
      let internalAgentActive = true;

      const replaceAllSnapshot = vi.fn(async (next: DBData) => {
        dbData = structuredClone(next);
      });
      const syncNotesFtsBestEffort = vi.fn();
      const broadcastNotesChanged = vi.fn();
      const broadcastAllDBCollections = vi.fn();

      const controller = createMobileLanSyncMainController({
        host: '127.0.0.1',
        port: 0,
        advertiseHost: '127.0.0.1',
        readStoredDeviceId: () => 'desktop-r5-agent-mutex',
        writeStoredDeviceId: () => undefined,
        getDeviceName: () => 'R5-AgentMutex-Desktop',
        getSnapshot: () => dbData,
        replaceAllSnapshot,
        withDBLock: async (task) => task(),
        isInternalAgentRunActive: () => internalAgentActive,
        broadcastAllDBCollections,
        getNotesRoot: () => notesRoot,
        syncNotesFtsBestEffort,
        broadcastNotesChanged,
        getSqliteDatabase: () => db,
      });
      activeCleanups.push(async () => {
        await controller.stop();
      });

      const started = await controller.start();
      const pairRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.pair}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairingCode: started.pairing!.pairingCode,
          mobileDeviceId: 'phone-r5-agent-mutex',
          mobileDeviceName: 'R5 Agent Mutex Phone',
        }),
      });
      const { sessionToken } = (await pairRes.json()) as { sessionToken: string };

      // 1. /delta blocked with 409 INTERNAL_AGENT_RUN_ACTIVE while internal agent is running
      const blockedDeltaRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            collections: {
              tasks: [
                {
                  id: 'task-agent-mutex',
                  title: '内置助手运行时同步任务',
                  completed: false,
                  priority: 'high',
                  quadrant: 'q1',
                  tags: [],
                  createdAt: '2026-12-30T13:00:00.000Z',
                  updatedAt: '2026-12-30T13:00:00.000Z',
                },
              ],
            },
          },
        }),
      });
      expect(blockedDeltaRes.status).toBe(409);
      expect(blockedDeltaRes.headers.get('retry-after')).toBe('2');
      expect(await blockedDeltaRes.json()).toMatchObject({
        ok: false,
        error: 'INTERNAL_AGENT_RUN_ACTIVE',
        message: '内置 AI 助手正在处理对话，请稍后再同步',
      });
      expect(replaceAllSnapshot).not.toHaveBeenCalled();
      expect(dbData.tasks).toEqual([]);

      // 2. /notes/sync blocked with 409 INTERNAL_AGENT_RUN_ACTIVE while internal agent is running
      const noteContent = '# 助手运行结束后同步的笔记';
      const blockedNotesRes = await fetch(
        `${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`,
          },
          body: JSON.stringify({
            clientManifest: [],
            pushFiles: [
              {
                path: 'agent-mutex/note.md',
                content: noteContent,
                sha256: sha256(noteContent),
                updatedAt: '2026-12-30T13:01:00.000Z',
              },
            ],
          }),
        },
      );
      expect(blockedNotesRes.status).toBe(409);
      expect(blockedNotesRes.headers.get('retry-after')).toBe('2');
      expect(await blockedNotesRes.json()).toMatchObject({
        ok: false,
        error: 'INTERNAL_AGENT_RUN_ACTIVE',
        message: '内置 AI 助手正在处理对话，请稍后再同步',
      });
      expect(controller.isNotesSyncActive()).toBe(false);
      await expect(fs.access(path.join(notesRoot, 'agent-mutex', 'note.md'))).rejects.toThrow();
      expect(syncNotesFtsBestEffort).not.toHaveBeenCalled();
      expect(broadcastNotesChanged).not.toHaveBeenCalled();

      // 3. Once internal agent run finishes (false), both /delta and /notes/sync succeed cleanly
      internalAgentActive = false;

      const allowedDeltaRes = await fetch(`${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.delta}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${sessionToken}`,
        },
        body: JSON.stringify({
          sinceCursor: null,
          clientChanges: {
            collections: {
              tasks: [
                {
                  id: 'task-agent-mutex',
                  title: '内置助手运行时同步任务',
                  completed: false,
                  priority: 'high',
                  quadrant: 'q1',
                  tags: [],
                  createdAt: '2026-12-30T13:00:00.000Z',
                  updatedAt: '2026-12-30T13:00:00.000Z',
                },
              ],
            },
          },
        }),
      });
      expect(allowedDeltaRes.status).toBe(200);
      expect(replaceAllSnapshot).toHaveBeenCalledTimes(1);
      expect(dbData.tasks.map((t) => t.id)).toEqual(['task-agent-mutex']);

      const allowedNotesRes = await fetch(
        `${started.hostUrl}${MOBILE_LAN_SYNC_ENDPOINTS.notesSync}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${sessionToken}`,
          },
          body: JSON.stringify({
            clientManifest: [],
            pushFiles: [
              {
                path: 'agent-mutex/note.md',
                content: noteContent,
                sha256: sha256(noteContent),
                updatedAt: '2026-12-30T13:01:00.000Z',
              },
            ],
          }),
        },
      );
      expect(allowedNotesRes.status).toBe(200);
      expect(controller.isNotesSyncActive()).toBe(false);
      expect(await fs.readFile(path.join(notesRoot, 'agent-mutex', 'note.md'), 'utf8')).toBe(
        noteContent,
      );
      expect(syncNotesFtsBestEffort).toHaveBeenCalledTimes(1);
      expect(broadcastNotesChanged).toHaveBeenCalledTimes(1);
    });
  });
});

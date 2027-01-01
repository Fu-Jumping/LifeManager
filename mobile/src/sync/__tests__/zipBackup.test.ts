import zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { BACKUP_FORMAT_VERSION } from '@desktop-core/types/backup';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import { crc32Uint32, sha256Hex } from '@/storage/cryptoHash';
import { createInMemorySqlDriver } from '@/storage/sqliteDriver';
import { createSqlitePlatformAdapter } from '@/storage/sqlitePlatformAdapter';
import {
  createMobileZipBackupService,
  exportBackupZipBytes,
  importBackupZipBytes,
  inflateRawDeflate,
  readZipBytes,
  writeZipBytes,
} from '../zipBackupService';

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8');

const buildDeflateZipBytes = (entries: Array<{ name: string; data: Uint8Array }>): Uint8Array => {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const compressed = new Uint8Array(zlib.deflateRawSync(entry.data));
    const crc = crc32Uint32(entry.data);

    const lh = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 8, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, compressed.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lh.set(nameBytes, 30);

    const ch = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 8, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, compressed.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    ch.set(nameBytes, 46);

    localParts.push(lh, compressed);
    centralParts.push(ch);
    offset += lh.length + compressed.length;
  }

  const cdLen = centralParts.reduce((s, c) => s + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdLen, true);
  ev.setUint32(16, offset, true);

  const total = offset + cdLen + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
};

describe('离线 PKZIP 备份与 RFC 1951 解压兼容（M3-A）', () => {
  it('导出与恢复兼容桌面端 BACKUP_FORMAT_VERSION = 1 且绝不包含任何 API 密钥', async () => {
    const srcAdapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    const secretKey = 'sk-ultra-secret-mobile-key-987654';
    await srcAdapter.secrets.saveApiKey(secretKey);
    await srcAdapter.db.upsertEntity('tasks', {
      id: 'zip-task-1',
      title: '验证备份恢复',
      status: 'todo',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000+08:00`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000+08:00`,
      deletedAt: null,
    });
    await srcAdapter.notes.writeNote('测试/备份验证.md', '# 备份笔记\n\n中文内容完整保留。');

    const exported = await exportBackupZipBytes(srcAdapter.getInternals(), {
      exportedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
    });
    expect(exported.manifest.formatVersion).toBe(BACKUP_FORMAT_VERSION);
    expect(exported.manifest.storageBackend).toBe('json');
    expect(exported.manifest.schemaVersion).toBe(2);
    expect(exported.manifest.secretsExcluded).toBe(true);
    expect(exported.manifest.notesIncluded).toBe(true);

    // 原始 ZIP 字节与所有解压内容都绝不能出现 API Key
    const rawZipText = decoder.decode(exported.bytes);
    expect(rawZipText).not.toContain(secretKey);
    const unzipped = readZipBytes(exported.bytes);
    for (const data of unzipped.values()) {
      expect(decoder.decode(data)).not.toContain(secretKey);
    }
    expect(unzipped.has('db-snapshot.json')).toBe(true);
    expect(unzipped.has('ai-v2-snapshot.json')).toBe(true);
    expect(unzipped.has('notes/.lifemanager/note-meta.json')).toBe(true);
    expect(unzipped.has('notes/测试/备份验证.md')).toBe(true);
    expect(unzipped.has('manifest.json')).toBe(true);

    // note-meta.json 必须采用桌面端规范 { version: 1, docs: ... } 包装
    const exportedMetaEnvelope = JSON.parse(
      decoder.decode(unzipped.get('notes/.lifemanager/note-meta.json')!),
    ) as { version?: number; docs?: Record<string, { tags: string[]; starred?: boolean }> };
    expect(exportedMetaEnvelope.version).toBe(1);
    expect(exportedMetaEnvelope.docs?.['学业/分布式系统期末重点.md']?.starred).toBe(true);

    const dstAdapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
      seedDemoData: false,
    });
    await dstAdapter.db.getSnapshot();
    const restored = await importBackupZipBytes(dstAdapter.getInternals(), exported.bytes);
    expect(restored.manifest.secretsExcluded).toBe(true);
    expect(restored.restoredCounts.userProfileFields).toBeGreaterThan(0);
    expect(restored.restoredCounts.memoryItems).toBeGreaterThan(0);

    const dstSnap = await dstAdapter.db.getSnapshot();
    expect(dstSnap.tasks.some((t) => t.id === 'zip-task-1')).toBe(true);
    expect((await dstAdapter.notes.readNote('测试/备份验证.md'))?.content).toContain('中文内容完整保留');
    expect((await dstAdapter.notes.readMeta())['学业/分布式系统期末重点.md']?.starred).toBe(true);
    expect((await dstAdapter.getInternals().aiMemory.listProfileFields()).length).toBeGreaterThan(0);
    expect((await dstAdapter.getInternals().aiMemory.listMemoryItems()).length).toBeGreaterThan(0);
    expect((await dstAdapter.secrets.getApiKeyStatus()).hasKey).toBe(false);
  });

  it('纯 TS RFC 1951 解压器可还原 Node zlib DEFLATE 压缩的桌面端备份包', async () => {
    const sampleText = '青竹移动端离线备份测试内容！'.repeat(40);
    const rawSample = encoder.encode(sampleText);
    const deflated = new Uint8Array(zlib.deflateRawSync(rawSample));
    expect(decoder.decode(inflateRawDeflate(deflated))).toBe(sampleText);

    const srcAdapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    const snap = await srcAdapter.db.getSnapshot();
    const snapBytes = encoder.encode(JSON.stringify(snap, null, 2));
    const noteBytes = encoder.encode('# 桌面压缩笔记\n\n' + '高压缩重复文本。'.repeat(25));
    const metaBytes = encoder.encode(JSON.stringify({ '学业/桌面.md': { tags: ['同步'], starred: true } }));

    const manifest = {
      formatVersion: BACKUP_FORMAT_VERSION,
      appVersion: '1.0.0',
      exportedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      storageBackend: 'json' as const,
      schemaVersion: 2,
      secretsExcluded: true as const,
      notesIncluded: true,
      summary: {
        tasks: snap.tasks.length,
        habits: snap.habits.length,
        journals: Object.keys(snap.journals).length,
        focusLogs: snap.focusLogs.length,
        weeklyReviews: snap.weeklyReviews.length,
        aiChatSessions: snap.aiChatSessions?.length ?? 0,
        userProfileFields: 0,
        memoryItems: 0,
        notesFiles: 1,
      },
      entries: {
        'db-snapshot.json': { bytes: snapBytes.length, sha256: sha256Hex(snapBytes) },
        'notes/.lifemanager/note-meta.json': { bytes: metaBytes.length, sha256: sha256Hex(metaBytes) },
        'notes/学业/桌面.md': { bytes: noteBytes.length, sha256: sha256Hex(noteBytes) },
      },
    };
    const manifestBytes = encoder.encode(JSON.stringify(manifest));

    const deflateZip = buildDeflateZipBytes([
      { name: 'db-snapshot.json', data: snapBytes },
      { name: 'notes/.lifemanager/note-meta.json', data: metaBytes },
      { name: 'notes/学业/桌面.md', data: noteBytes },
      { name: 'manifest.json', data: manifestBytes },
    ]);

    const dstAdapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
      seedDemoData: false,
    });
    await dstAdapter.db.getSnapshot();
    const restored = await importBackupZipBytes(dstAdapter.getInternals(), deflateZip);
    expect(restored.restoredCounts.notes).toBe(1);
    expect((await dstAdapter.notes.readNote('学业/桌面.md'))?.content).toContain('高压缩重复文本');
  });

  it('严格拒绝未登记条目、SHA-256 失配、CRC-32 损坏与路径越界', async () => {
    const adapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    await adapter.db.getSnapshot();
    const base = await exportBackupZipBytes(adapter.getInternals());
    const baseFiles = Array.from(readZipBytes(base.bytes).entries()).map(([name, data]) => ({
      name,
      data,
    }));

    // 未登记条目
    const extraZip = writeZipBytes([
      ...baseFiles,
      { name: 'sneaky-extra.txt', data: encoder.encode('hack') },
    ]);
    await expect(importBackupZipBytes(adapter.getInternals(), extraZip)).rejects.toThrow(/未登记/);

    // SHA-256 失配
    const tamperedFiles = baseFiles.map((entry) =>
      entry.name === 'notes/随手灵感.md'
        ? { name: entry.name, data: encoder.encode('被篡改的内容') }
        : entry,
    );
    await expect(
      importBackupZipBytes(adapter.getInternals(), writeZipBytes(tamperedFiles)),
    ).rejects.toThrow(/校验和不匹配/);

    // 路径越界
    expect(() =>
      writeZipBytes([{ name: '../escape.md', data: encoder.encode('bad') }]),
    ).toThrow(/越界/);

    // CRC-32 损坏
    const corruptBytes = base.bytes.slice();
    const payloadIdx = corruptBytes.indexOf(0x7b); // '{' in db-snapshot.json
    if (payloadIdx >= 0) {
      corruptBytes[payloadIdx] ^= 0xff;
    }
    expect(() => readZipBytes(corruptBytes)).toThrow(/CRC-32/);

    // 大小写重复条目拒收
    expect(() =>
      writeZipBytes([
        { name: 'Notes/A.md', data: encoder.encode('1') },
        { name: 'notes/a.md', data: encoder.encode('2') },
      ]),
    ).toThrow(/重复条目/);

    // zip-bomb 预算上限截断
    const hugeZeroBytes = new Uint8Array(64 * 1024);
    const bombDeflated = new Uint8Array(zlib.deflateRawSync(hugeZeroBytes));
    expect(() => inflateRawDeflate(bombDeflated, 1024)).toThrow(/maximum uncompressed size/);

    // EOCD 末尾伪造注释字节校验
    const badEocd = base.bytes.slice();
    const extended = new Uint8Array(badEocd.length + 10);
    extended.set(badEocd, 0);
    expect(() => readZipBytes(extended)).toThrow(/目录尾/);

    // SQLite 桌面端原格式包给出清晰引导提示
    const fakeSqliteBytes = encoder.encode('SQLite format 3\0');
    const sqliteManifest = {
      formatVersion: BACKUP_FORMAT_VERSION,
      appVersion: '1.0.0',
      exportedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      storageBackend: 'sqlite' as const,
      schemaVersion: 2,
      secretsExcluded: true as const,
      notesIncluded: false,
      summary: {
        tasks: 0,
        habits: 0,
        journals: 0,
        focusLogs: 0,
        weeklyReviews: 0,
        aiChatSessions: 0,
        userProfileFields: 0,
        memoryItems: 0,
        notesFiles: 0,
      },
      entries: {
        'lifemanager.db': { bytes: fakeSqliteBytes.length, sha256: sha256Hex(fakeSqliteBytes) },
      },
    };
    const sqliteZip = writeZipBytes([
      { name: 'lifemanager.db', data: fakeSqliteBytes },
      { name: 'manifest.json', data: encoder.encode(JSON.stringify(sqliteManifest)) },
    ]);
    await expect(importBackupZipBytes(adapter.getInternals(), sqliteZip)).rejects.toThrow(
      /桌面端 SQLite 格式/,
    );

    // 服务层 export -> import 闭环
    const service = createMobileZipBackupService({
      internals: adapter.getInternals(),
      now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
    });
    const exportRes = await service.exportBackupZip();
    expect(exportRes.ok).toBe(true);
    expect(exportRes.secretsExcluded).toBe(true);
    expect(exportRes.fileUri).toBeTruthy();

    const importRes = await service.importBackupZip(exportRes.fileUri!);
    expect(importRes.ok).toBe(true);
    expect(importRes.secretsExcluded).toBe(true);
  });

  it('R2-Y02/R2-Y03: 恢复时仅清空 6 张 AI v2 表、保留同步设备与幂等记录、过期 pendingRuns，并跳过笔记二进制附件', async () => {
    const srcAdapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    await srcAdapter.db.getSnapshot();
    await srcAdapter.getInternals().aiMemory.savePendingRun({
      runId: 'run-awaiting-1',
      sessionId: 'demo-session-1',
      assistantMessageId: 'demo-msg-1',
      stateJson: { step: 1 },
      status: 'awaiting_approval',
      expiresAt: `${MOBILE_ANCHOR_DATE}T23:59:59.000Z`,
      createdAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T10:00:00.000Z`,
    });
    const baseExport = await exportBackupZipBytes(srcAdapter.getInternals(), {
      exportedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
    });

    // 目标库先写入陈旧 AI v2 数据 + sync_peers + agent_committed_idempotency
    const dstAdapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
      seedDemoData: false,
    });
    await dstAdapter.db.getSnapshot();
    await dstAdapter.getInternals().aiMemory.addMemoryItem({
      id: 'stale-memory-before-restore',
      memoryType: 'semantic',
      domain: 'study',
      title: '恢复前旧记忆',
      content: '恢复后必须被清空',
      createdAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
    });
    await dstAdapter.getInternals().aiMemory.upsertSyncPeer({
      deviceId: 'keep-peer-1',
      deviceName: '保留桌面端',
      hostUrl: 'http://192.168.1.10:39200',
      pairedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      lastSyncedAt: null,
      syncCursor: null,
      deviceFingerprint: null,
    });
    await dstAdapter.getInternals().aiMemory.recordIdempotencyKey({
      key: 'keep-idem-1',
      runId: 'run-old',
      toolCallId: 'tc-1',
      nowIso: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
    });

    // 1. 包含 ai-v2-snapshot.json 与二进制附件 notes/images/cover.png 的备份包
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe]);
    const zipMap = readZipBytes(baseExport.bytes);
    const manifestObj = JSON.parse(decoder.decode(zipMap.get('manifest.json')!)) as {
      entries: Record<string, { bytes: number; sha256: string }>;
    };
    manifestObj.entries['notes/images/cover.png'] = {
      bytes: pngBytes.length,
      sha256: sha256Hex(pngBytes),
    };
    const withAttachmentEntries = Array.from(zipMap.entries())
      .filter(([name]) => name !== 'manifest.json')
      .map(([name, data]) => ({ name, data }));
    withAttachmentEntries.push({ name: 'notes/images/cover.png', data: pngBytes });
    withAttachmentEntries.push({
      name: 'manifest.json',
      data: encoder.encode(JSON.stringify(manifestObj, null, 2)),
    });

    const restored1 = await importBackupZipBytes(
      dstAdapter.getInternals(),
      writeZipBytes(withAttachmentEntries),
    );
    expect(restored1.restoredCounts.notes).toBeGreaterThan(0);
    expect(await dstAdapter.notes.readNote('images/cover.png')).toBeNull();
    const afterAi1 = await dstAdapter.getInternals().aiMemory.exportAiV2Snapshot();
    expect(afterAi1.memories.some((m) => m.id === 'stale-memory-before-restore')).toBe(false);
    expect(afterAi1.pendingRuns.find((r) => r.runId === 'run-awaiting-1')?.status).toBe('expired');
    expect((await dstAdapter.getInternals().aiMemory.listSyncPeers()).map((p) => p.deviceId)).toEqual([
      'keep-peer-1',
    ]);
    const idemRows = await dstAdapter
      .getInternals()
      .driver.getAllAsync<{ idempotency_key: string }>('SELECT idempotency_key FROM "agent_committed_idempotency"');
    expect(idemRows.map((r) => r.idempotency_key)).toEqual(['keep-idem-1']);

    // 2. 不含 ai-v2-snapshot.json 的旧备份包仍须清空 6 张 AI v2 表并保留 sync_peers / 幂等表
    const noAiManifest = JSON.parse(decoder.decode(zipMap.get('manifest.json')!)) as {
      entries: Record<string, { bytes: number; sha256: string }>;
    };
    delete noAiManifest.entries['ai-v2-snapshot.json'];
    const noAiEntries = Array.from(zipMap.entries())
      .filter(([name]) => name !== 'manifest.json' && name !== 'ai-v2-snapshot.json')
      .map(([name, data]) => ({ name, data }));
    noAiEntries.push({
      name: 'manifest.json',
      data: encoder.encode(JSON.stringify(noAiManifest, null, 2)),
    });

    await importBackupZipBytes(dstAdapter.getInternals(), writeZipBytes(noAiEntries));
    const afterAi2 = await dstAdapter.getInternals().aiMemory.exportAiV2Snapshot();
    expect(afterAi2.profileFields).toEqual([]);
    expect(afterAi2.profileProposals).toEqual([]);
    expect(afterAi2.memories).toEqual([]);
    expect(afterAi2.pendingRuns).toEqual([]);
    expect(afterAi2.auditLogs).toEqual([]);
    expect((await dstAdapter.getInternals().aiMemory.listSyncPeers()).map((p) => p.deviceId)).toEqual([
      'keep-peer-1',
    ]);
    const idemRows2 = await dstAdapter
      .getInternals()
      .driver.getAllAsync<{ idempotency_key: string }>('SELECT idempotency_key FROM "agent_committed_idempotency"');
    expect(idemRows2.map((r) => r.idempotency_key)).toEqual(['keep-idem-1']);
  });

  it('R2-Y08: 原生文件系统写入失败必须返回 ok: false，Web 空 URI 才回退内存备份', async () => {
    const adapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    await adapter.db.getSnapshot();

    // 模拟真实原生环境磁盘已满，并验证传入 File 构造函数的必须是原始 Directory 实例且含有效 uri
    vi.resetModules();
    const createdDirs: FakeDirectory[] = [];
    let receivedDirArg: unknown = null;
    class FakeDirectory {
      uri: string;
      constructor(base: { uri?: string }, name: string) {
        this.uri = `${base.uri}/${name}`;
        createdDirs.push(this);
      }
      create() {}
    }
    vi.doMock('expo-file-system', () => ({
      Paths: { document: { uri: 'file:///var/mobile/Documents' } },
      Directory: FakeDirectory,
      File: class {
        uri = 'file:///var/mobile/Documents/qingzhu-backups/test.zip';
        constructor(dirOrUri: unknown) {
          receivedDirArg = dirOrUri;
        }
        create() {}
        async write() {
          throw new Error('ENOSPC: no space left on device');
        }
      },
    }));
    try {
      const mod = await import('../zipBackupService');
      const svc = mod.createMobileZipBackupService({
        internals: adapter.getInternals(),
        now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      });
      const res = await svc.exportBackupZip();
      expect(createdDirs).toHaveLength(1);
      expect(receivedDirArg).toBe(createdDirs[0]);
      expect(receivedDirArg).toBeInstanceOf(FakeDirectory);
      expect((receivedDirArg as FakeDirectory).uri).toBe(
        'file:///var/mobile/Documents/qingzhu-backups',
      );
      expect(res.ok).toBe(false);
      expect(res.error).toContain('ENOSPC');
    } finally {
      vi.doUnmock('expo-file-system');
      vi.resetModules();
    }

    // 模拟 Web 空 URI 桩：允许安全回退内存
    vi.doMock('expo-file-system', () => ({
      Paths: { document: { uri: '' } },
      Directory: class {
        create() {}
      },
      File: class {
        uri = '';
        create() {}
        async write() {
          throw new Error('should not be called');
        }
      },
    }));
    try {
      const mod = await import('../zipBackupService');
      const svc = mod.createMobileZipBackupService({
        internals: adapter.getInternals(),
        now: () => `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      });
      const res = await svc.exportBackupZip();
      expect(res.ok).toBe(true);
      expect(res.fileUri).toContain('file:///qingzhu-backups/');
    } finally {
      vi.doUnmock('expo-file-system');
      vi.resetModules();
    }
  });

  it('R3-Y05/R3-Y06/R3-Y07: 严格校验 AI 快照结构与 .lifemanager 路径、单事务原子回滚并清理同步基线、notesIncluded:true 清空笔记、透传原生读取异常', async () => {
    const srcAdapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    await srcAdapter.db.getSnapshot();
    const baseExport = await exportBackupZipBytes(srcAdapter.getInternals(), {
      exportedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
    });
    const baseMap = readZipBytes(baseExport.bytes);
    const rebuildWith = (
      mutate: (
        entries: Map<string, Uint8Array>,
        manifest: { notesIncluded?: boolean; entries: Record<string, { bytes: number; sha256: string }> },
      ) => void,
    ): Uint8Array => {
      const cloned = new Map(baseMap);
      const manifest = JSON.parse(decoder.decode(cloned.get('manifest.json')!)) as {
        notesIncluded?: boolean;
        entries: Record<string, { bytes: number; sha256: string }>;
      };
      mutate(cloned, manifest);
      const list = Array.from(cloned.entries())
        .filter(([name]) => name !== 'manifest.json')
        .map(([name, data]) => ({ name, data }));
      list.push({ name: 'manifest.json', data: encoder.encode(JSON.stringify(manifest)) });
      return writeZipBytes(list);
    };

    const dstAdapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
      seedDemoData: false,
    });
    await dstAdapter.db.getSnapshot();
    await dstAdapter.db.upsertEntity('tasks', {
      id: 'existing-before-bad-zip',
      title: '恢复失败时必须保留',
      status: 'todo',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      deletedAt: null,
    });
    await dstAdapter.notes.writeNote('保留笔记.md', '# must stay');

    // 1. ai-v2-snapshot.json 为 null / 数组 / 缺少必需字段键均须报错且不改动库或笔记
    for (const badJson of [
      'null',
      '[]',
      '"hello"',
      JSON.stringify({
        exportedAt: MOBILE_ANCHOR_DATE,
        profileFields: [{}],
        profileProposals: [],
        memories: [],
        pendingRuns: [],
        auditLogs: [],
      }),
      JSON.stringify({
        exportedAt: MOBILE_ANCHOR_DATE,
        profileFields: [],
        profileProposals: [],
        memories: [],
        pendingRuns: [],
        auditLogs: [{ targetTable: 't', targetId: '1' }],
      }),
    ]) {
      const badBytes = encoder.encode(badJson);
      const badZip = rebuildWith((entries, manifest) => {
        entries.set('ai-v2-snapshot.json', badBytes);
        manifest.entries['ai-v2-snapshot.json'] = {
          bytes: badBytes.length,
          sha256: sha256Hex(badBytes),
        };
      });
      await expect(importBackupZipBytes(dstAdapter.getInternals(), badZip)).rejects.toThrow(
        /ai-v2-snapshot\.json 格式无效/,
      );
    }

    // 2. notes/ 与 note-meta.json 均拒收 .lifemanager 路径段且不触碰 DB 或笔记
    const evilNoteBytes = encoder.encode('# evil');
    const evilNoteZip = rebuildWith((entries, manifest) => {
      entries.set('notes/.LifeManager/evil.md', evilNoteBytes);
      manifest.entries['notes/.LifeManager/evil.md'] = {
        bytes: evilNoteBytes.length,
        sha256: sha256Hex(evilNoteBytes),
      };
    });
    await expect(importBackupZipBytes(dstAdapter.getInternals(), evilNoteZip)).rejects.toThrow(
      /非法内部路径/,
    );
    const evilMetaBytes = encoder.encode(
      JSON.stringify({ version: 1, docs: { '.lifemanager/note-meta.json': { tags: ['x'] } } }),
    );
    const evilMetaZip = rebuildWith((entries, manifest) => {
      entries.set('notes/.lifemanager/note-meta.json', evilMetaBytes);
      manifest.entries['notes/.lifemanager/note-meta.json'] = {
        bytes: evilMetaBytes.length,
        sha256: sha256Hex(evilMetaBytes),
      };
    });
    await expect(importBackupZipBytes(dstAdapter.getInternals(), evilMetaZip)).rejects.toThrow(
      /非法内部路径/,
    );
    expect((await dstAdapter.db.getSnapshot()).tasks.some((t) => t.id === 'existing-before-bad-zip')).toBe(true);
    expect((await dstAdapter.notes.readNote('保留笔记.md'))?.content).toBe('# must stay');

    // 3. 单事务原子性：导入 AI v2 抛错时，replaceAllFromSnapshot、cursor 与基线清理全部回滚
    await dstAdapter.getInternals().aiMemory.upsertSyncPeer({
      deviceId: 'peer-r3-zip',
      deviceName: '桌面端',
      hostUrl: 'http://192.168.1.10:39200',
      pairedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      lastSyncedAt: null,
      syncCursor: 'cursor-before-restore',
      deviceFingerprint: null,
    });
    for (const key of [
      'mobile_sync_notes_manifest_abc',
      'mobile_sync_settings_baseline_abc',
      'mobile_sync_notes_meta_baseline_abc',
      'demo_seed_initial_settings_baseline',
      'mobileXsyncXnotesXmanifestXkeep',
    ]) {
      await dstAdapter
        .getInternals()
        .driver.runAsync('INSERT OR REPLACE INTO "meta" (key, value) VALUES (?, ?)', [key, '{}']);
    }
    const internals = dstAdapter.getInternals();
    const failAiSpy = vi
      .spyOn(internals.aiMemory, 'importOrMergeAiV2Snapshot')
      .mockRejectedValueOnce(new Error('boom inside tx'));
    await expect(importBackupZipBytes(internals, baseExport.bytes)).rejects.toThrow(/boom inside tx/);
    failAiSpy.mockRestore();
    expect((await dstAdapter.db.getSnapshot()).tasks.some((t) => t.id === 'existing-before-bad-zip')).toBe(true);
    expect((await internals.aiMemory.listSyncPeers())[0]?.syncCursor).toBe('cursor-before-restore');
    const keptMetaKeys = (
      await internals.driver.getAllAsync<{ key: string }>('SELECT key FROM "meta"')
    ).map((r) => r.key);
    expect(keptMetaKeys).toContain('mobile_sync_notes_manifest_abc');
    expect(keptMetaKeys).toContain('demo_seed_initial_settings_baseline');

    // 4. R3-Y07: notesIncluded: true 且无任何笔记条目时仍须清空旧笔记，且成功后重置 sync_cursor 与 4 个 meta 基线
    const emptyNotesZip = rebuildWith((entries, manifest) => {
      manifest.notesIncluded = true;
      for (const key of Array.from(entries.keys())) {
        if (key.startsWith('notes/')) {
          entries.delete(key);
          delete manifest.entries[key];
        }
      }
    });
    const okRes = await importBackupZipBytes(internals, emptyNotesZip);
    expect(okRes.restoredCounts.notes).toBe(0);
    expect(await dstAdapter.notes.readNote('保留笔记.md')).toBeNull();
    expect((await internals.aiMemory.listSyncPeers())[0]?.syncCursor).toBeNull();
    const postMetaKeys = (
      await internals.driver.getAllAsync<{ key: string }>('SELECT key FROM "meta"')
    ).map((r) => r.key);
    expect(postMetaKeys).not.toContain('mobile_sync_notes_manifest_abc');
    expect(postMetaKeys).not.toContain('mobile_sync_settings_baseline_abc');
    expect(postMetaKeys).not.toContain('mobile_sync_notes_meta_baseline_abc');
    expect(postMetaKeys).not.toContain('demo_seed_initial_settings_baseline');
    expect(postMetaKeys).toContain('mobileXsyncXnotesXmanifestXkeep');

    // 5. R3-Y06: loadZipFromUri 透传原生 File.bytes() 真实错误，而非吞成通用提示
    vi.resetModules();
    vi.doMock('expo-file-system', () => ({
      File: class {
        constructor(_uri: string) {}
        async bytes() {
          throw new Error('EACCES: permission denied');
        }
      },
    }));
    try {
      const mod = await import('../zipBackupService');
      const svc = mod.createMobileZipBackupService({ internals });
      const importErr = await svc.importBackupZip('file:///var/mobile/locked.zip');
      expect(importErr.ok).toBe(false);
      expect(importErr.error).toContain('EACCES');
      expect(importErr.message).not.toBe('当前环境无法读取指定备份文件');
    } finally {
      vi.doUnmock('expo-file-system');
      vi.resetModules();
    }
  });

  it('R4-Y01/R4-Y04/R4-Y06/R4-Y07/R4-Y13: 清理全局设置基线、拒绝隐藏路径与文件/目录冲突、严格校验 AI v2 字段范围、笔记失败原子回滚及 Web data: 读取', async () => {
    const srcAdapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    await srcAdapter.db.getSnapshot();
    const baseExport = await exportBackupZipBytes(srcAdapter.getInternals(), {
      exportedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
    });
    const baseMap = readZipBytes(baseExport.bytes);
    const rebuildWith = (
      mutate: (
        entries: Map<string, Uint8Array>,
        manifest: { notesIncluded?: boolean; entries: Record<string, { bytes: number; sha256: string }> },
      ) => void,
    ): Uint8Array => {
      const cloned = new Map(baseMap);
      const manifest = JSON.parse(decoder.decode(cloned.get('manifest.json')!)) as {
        notesIncluded?: boolean;
        entries: Record<string, { bytes: number; sha256: string }>;
      };
      mutate(cloned, manifest);
      const list = Array.from(cloned.entries())
        .filter(([name]) => name !== 'manifest.json')
        .map(([name, data]) => ({ name, data }));
      list.push({ name: 'manifest.json', data: encoder.encode(JSON.stringify(manifest)) });
      return writeZipBytes(list);
    };

    // R4-Y06: 忽略大小写的文件/目录前缀冲突拒收
    expect(() =>
      readZipBytes(
        writeZipBytes([
          { name: 'notes/foo.md', data: encoder.encode('a') },
          { name: 'notes/FOO.MD/bar.md', data: encoder.encode('b') },
        ]),
      ),
    ).toThrow(/文件与目录路径冲突/);
    expect(() =>
      readZipBytes(
        writeZipBytes([
          { name: 'notes/foo.md/bar.md', data: encoder.encode('b') },
          { name: 'notes/FOO.MD', data: encoder.encode('a') },
        ]),
      ),
    ).toThrow(/文件与目录路径冲突/);
    expect(() =>
      readZipBytes(
        buildDeflateZipBytes([
          { name: 'notes/foo.md/', data: new Uint8Array(0) },
          { name: 'notes/foo.md', data: encoder.encode('a') },
        ]),
      ),
    ).toThrow(/文件与目录路径冲突/);

    const dstAdapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
      seedDemoData: false,
    });
    await dstAdapter.db.getSnapshot();
    const internals = dstAdapter.getInternals();
    await dstAdapter.db.upsertEntity('tasks', {
      id: 'r4-keep-task',
      title: '失败时必须保留',
      status: 'todo',
      dateMode: 'single',
      planDate: MOBILE_ANCHOR_DATE,
      isDailyPlan: true,
      timeSpent: 0,
      createdAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      updatedAt: `${MOBILE_ANCHOR_DATE}T08:00:00.000Z`,
      deletedAt: null,
    });
    await dstAdapter.notes.writeNote('原有笔记.md', '# original');
    await dstAdapter.notes.writeMeta('原有笔记.md', { tags: ['保留'], starred: true });
    await internals.driver.runAsync(
      'INSERT OR REPLACE INTO "meta" (key, value) VALUES (?, ?)',
      ['mobile_sync_last_settings_baseline', '{"general":{"username":"old"}}'],
    );

    // R4-Y04: 拒绝任意点开头的隐藏路径
    const hiddenNoteBytes = encoder.encode('# hidden');
    const hiddenNoteZip = rebuildWith((entries, manifest) => {
      entries.set('notes/.env.md', hiddenNoteBytes);
      manifest.entries['notes/.env.md'] = {
        bytes: hiddenNoteBytes.length,
        sha256: sha256Hex(hiddenNoteBytes),
      };
    });
    await expect(importBackupZipBytes(internals, hiddenNoteZip)).rejects.toThrow(/非法内部路径/);

    const hiddenMetaBytes = encoder.encode(
      JSON.stringify({ version: 1, docs: { 'folder/.hidden.md': { tags: ['x'] } } }),
    );
    const hiddenMetaZip = rebuildWith((entries, manifest) => {
      entries.set('notes/.lifemanager/note-meta.json', hiddenMetaBytes);
      manifest.entries['notes/.lifemanager/note-meta.json'] = {
        bytes: hiddenMetaBytes.length,
        sha256: sha256Hex(hiddenMetaBytes),
      };
    });
    await expect(importBackupZipBytes(internals, hiddenMetaZip)).rejects.toThrow(/非法内部路径/);

    // R4-Y07: parseAiV2Snapshot 深度字段/枚举/范围校验
    const validAi = JSON.parse(decoder.decode(baseMap.get('ai-v2-snapshot.json')!)) as {
      profileFields: Array<Record<string, unknown>>;
      memories: Array<Record<string, unknown>>;
      pendingRuns: Array<Record<string, unknown>>;
      auditLogs: Array<Record<string, unknown>>;
    };
    const invalidAiPayloads = [
      {
        ...validAi,
        profileFields: [{ ...validAi.profileFields[0], authority: 'root_admin' }],
      },
      {
        ...validAi,
        profileFields: [{ ...validAi.profileFields[0], confidence: 1.5 }],
      },
      {
        ...validAi,
        profileFields: [{ ...validAi.profileFields[0], evidenceCount: 0 }],
      },
      {
        ...validAi,
        memories: [{ ...validAi.memories[0], importance: 11 }],
      },
      {
        ...validAi,
        memories: [{ ...validAi.memories[0], pinned: 'yes' }],
      },
      {
        ...validAi,
        memories: [{ ...validAi.memories[0], tags: [123] }],
      },
      {
        ...validAi,
        memories: [{ ...validAi.memories[0], provenance: [{ sourceType: 'j' }] }],
      },
      {
        ...validAi,
        pendingRuns: [
          {
            runId: 'r1',
            sessionId: 's1',
            assistantMessageId: 'm1',
            stateJson: '{}',
            expectedVersions: 'not-array',
            idempotencyKey: null,
            status: 'expired',
            expiresAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
            createdAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
            updatedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
          },
        ],
      },
      {
        ...validAi,
        auditLogs: [
          {
            targetTable: 't',
            targetId: '1',
            action: 'insert',
            actor: '',
            beforeJson: null,
            afterJson: null,
            reason: null,
            createdAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000Z`,
          },
        ],
      },
    ];
    for (const badAi of invalidAiPayloads) {
      const badBytes = encoder.encode(JSON.stringify(badAi));
      const badZip = rebuildWith((entries, manifest) => {
        entries.set('ai-v2-snapshot.json', badBytes);
        manifest.entries['ai-v2-snapshot.json'] = {
          bytes: badBytes.length,
          sha256: sha256Hex(badBytes),
        };
      });
      await expect(importBackupZipBytes(internals, badZip)).rejects.toThrow(/ai-v2-snapshot\.json 格式无效/);
    }

    // R4-Y13: 笔记 seedNotes 抛错时必须回滚旧笔记、旧元数据及 SQLite 事务，且不触发 emitChange('all')
    const emitSpy = vi.spyOn(internals, 'emitChange');
    const seedSpy = vi
      .spyOn(internals.notesFs, 'seedNotes')
      .mockRejectedValueOnce(new Error('disk full during notes write'));
    await expect(importBackupZipBytes(internals, baseExport.bytes)).rejects.toThrow(
      /disk full during notes write/,
    );
    seedSpy.mockRestore();
    expect(emitSpy).not.toHaveBeenCalledWith('all');
    emitSpy.mockRestore();
    expect((await dstAdapter.db.getSnapshot()).tasks.some((t) => t.id === 'r4-keep-task')).toBe(true);
    expect((await dstAdapter.notes.readNote('原有笔记.md'))?.content).toBe('# original');
    expect((await dstAdapter.notes.readMeta())['原有笔记.md']).toEqual({
      tags: ['保留'],
      starred: true,
    });
    const keptGlobalBaseline = await internals.driver.getFirstAsync<{ value: string }>(
      'SELECT value FROM "meta" WHERE key = ?',
      ['mobile_sync_last_settings_baseline'],
    );
    expect(keptGlobalBaseline).not.toBeNull();

    // R4-Y01: 恢复成功后删除 mobile_sync_last_settings_baseline
    await importBackupZipBytes(internals, baseExport.bytes);
    const clearedGlobalBaseline = await internals.driver.getFirstAsync<{ value: string }>(
      'SELECT value FROM "meta" WHERE key = ?',
      ['mobile_sync_last_settings_baseline'],
    );
    expect(clearedGlobalBaseline).toBeNull();

    // R4-Y13: Web 上无 file.bytes() 时，data: URI 走 fetch 兜底恢复，file:// 则明确报错
    vi.resetModules();
    vi.doMock('expo-file-system', () => ({
      File: class {
        constructor(_uri: string) {}
      },
    }));
    try {
      const mod = await import('../zipBackupService');
      const svc = mod.createMobileZipBackupService({ internals });
      const dataUrl = `data:application/zip;base64,${Buffer.from(baseExport.bytes).toString('base64')}`;
      const okFromData = await svc.importBackupZip(dataUrl);
      expect(okFromData.ok).toBe(true);

      const badFileUri = await svc.importBackupZip('file:///not-readable-on-web.zip');
      expect(badFileUri.ok).toBe(false);
      expect(badFileUri.message).toBe('当前环境无法读取指定备份文件');
    } finally {
      vi.doUnmock('expo-file-system');
      vi.resetModules();
    }
  });

  it('R5-Y01/R5-Y08: NFC+大小写冲突检查、重复笔记元数据拒收、以及 blob:/data: 优先于 expo-file-system', async () => {
    // R5-Y01: writeZipBytes 拒绝 NFC/NFD 重复与文件/目录冲突（含大小写与 NFC/NFD 差异）
    const nfdName = 'notes/Cafe\u0301.md';
    const nfcName = nfdName.normalize('NFC');
    expect(() =>
      writeZipBytes([
        { name: nfdName, data: encoder.encode('a') },
        { name: nfcName.toLowerCase(), data: encoder.encode('b') },
      ]),
    ).toThrow(/重复条目/);
    expect(() =>
      writeZipBytes([
        { name: 'notes/Cafe\u0301.md', data: encoder.encode('a') },
        { name: 'notes/café.md/sub.md', data: encoder.encode('b') },
      ]),
    ).toThrow(/文件与目录路径冲突/);
    expect(() =>
      writeZipBytes([
        { name: 'notes/café.md/sub.md', data: encoder.encode('b') },
        { name: 'notes/Cafe\u0301.md', data: encoder.encode('a') },
      ]),
    ).toThrow(/文件与目录路径冲突/);

    // R5-Y01: readZipBytes 对绕过 writeZipBytes 构造的 NFC/NFD 重复与目录冲突拒收，同时保留原始 Map 键供 manifest 精确查找
    expect(() =>
      readZipBytes(
        buildDeflateZipBytes([
          { name: nfdName, data: encoder.encode('a') },
          { name: nfcName.toLowerCase(), data: encoder.encode('b') },
        ]),
      ),
    ).toThrow(/重复条目/);
    expect(() =>
      readZipBytes(
        buildDeflateZipBytes([
          { name: 'notes/Cafe\u0301.md/', data: new Uint8Array(0) },
          { name: 'notes/café.md', data: encoder.encode('a') },
        ]),
      ),
    ).toThrow(/文件与目录路径冲突/);

    const preservedZip = readZipBytes(
      buildDeflateZipBytes([{ name: 'notes/MixedCase.md', data: encoder.encode('# hi') }]),
    );
    expect(preservedZip.has('notes/MixedCase.md')).toBe(true);
    expect(preservedZip.has('notes/mixedcase.md')).toBe(false);

    // R5-Y01: importBackupZipBytes 拒绝 note-meta.json 内归一化后重复的键
    const srcAdapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
    });
    await srcAdapter.db.getSnapshot();
    const baseExport = await exportBackupZipBytes(srcAdapter.getInternals(), {
      exportedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
    });
    const baseMap = readZipBytes(baseExport.bytes);
    const dupMetaBytes = encoder.encode(
      JSON.stringify({
        version: 1,
        docs: {
          'Cafe\u0301.md': { tags: ['nfd'] },
          'café.md': { tags: ['nfc'] },
        },
      }),
    );
    const dupMetaManifest = JSON.parse(decoder.decode(baseMap.get('manifest.json')!)) as {
      entries: Record<string, { bytes: number; sha256: string }>;
    };
    dupMetaManifest.entries['notes/.lifemanager/note-meta.json'] = {
      bytes: dupMetaBytes.length,
      sha256: sha256Hex(dupMetaBytes),
    };
    const dupMetaEntries = Array.from(baseMap.entries())
      .filter(([name]) => name !== 'manifest.json' && name !== 'notes/.lifemanager/note-meta.json')
      .map(([name, data]) => ({ name, data }));
    dupMetaEntries.push({ name: 'notes/.lifemanager/note-meta.json', data: dupMetaBytes });
    dupMetaEntries.push({
      name: 'manifest.json',
      data: encoder.encode(JSON.stringify(dupMetaManifest)),
    });
    const dstAdapter = createSqlitePlatformAdapter({
      driver: createInMemorySqlDriver(),
      anchorDate: MOBILE_ANCHOR_DATE,
      seedDemoData: false,
    });
    await dstAdapter.db.getSnapshot();
    await expect(
      importBackupZipBytes(dstAdapter.getInternals(), writeZipBytes(dupMetaEntries)),
    ).rejects.toThrow(/重复路径/);

    // R5-Y08: data:/blob: URI 必须优先走 fetch，不应实例化 expo-file-system File（避免 Web 上构造失败或抛错）
    const fileCtorSpy = vi.fn();
    vi.resetModules();
    vi.doMock('expo-file-system', () => ({
      Paths: { document: { uri: '' } },
      File: class {
        constructor(uri: string) {
          fileCtorSpy(uri);
          throw new Error('File constructor must not be called for blob:/data: URIs');
        }
      },
    }));
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const uri = String(input);
      if (uri.startsWith('blob:')) {
        return new Response(new Uint8Array(baseExport.bytes), { status: 200 });
      }
      return origFetch(input);
    }) as typeof fetch;
    try {
      const mod = await import('../zipBackupService');
      const svc = mod.createMobileZipBackupService({ internals: dstAdapter.getInternals() });
      const dataUrl = `data:application/zip;base64,${Buffer.from(baseExport.bytes).toString('base64')}`;
      const dataRes = await svc.importBackupZip(dataUrl);
      expect(dataRes.error).toBeUndefined();
      expect(dataRes.ok).toBe(true);
      const blobRes = await svc.importBackupZip('blob:https://qingzhu.local/backup-1');
      expect(blobRes.error).toBeUndefined();
      expect(blobRes.ok).toBe(true);
      expect(fileCtorSpy).not.toHaveBeenCalled();
    } finally {
      globalThis.fetch = origFetch;
      vi.doUnmock('expo-file-system');
      vi.resetModules();
    }
  });
});

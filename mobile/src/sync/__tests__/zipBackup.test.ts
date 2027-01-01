import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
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
});

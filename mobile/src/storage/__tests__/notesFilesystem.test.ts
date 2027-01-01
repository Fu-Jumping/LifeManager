import { createHash, createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { MOBILE_ANCHOR_DATE } from '@/contracts/MobilePlatformAdapter';
import {
  crc32Uint32,
  hmacSha256Bytes,
  hmacSha256Hex,
  sha256Bytes,
  sha256Hex,
} from '@/storage/cryptoHash';
import {
  NOTE_META_RELATIVE_PATH,
  createInMemoryNotesBackend,
  createNotesFilesystem,
  normalizeNotePosixPath,
} from '@/storage/notesFilesystem';

function referenceCrc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i];
    for (let bit = 0; bit < 8; bit += 1) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0xedb88320 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

describe('cryptoHash 纯 TS 密码学哈希与校验工具', () => {
  it('sha256Hex 与 sha256Bytes 在空串、中文、emoji、多行及边界长度上与 Node crypto 逐位一致', () => {
    const samples = [
      '',
      'abc',
      'a'.repeat(55),
      'a'.repeat(56),
      'a'.repeat(63),
      'a'.repeat(64),
      'a'.repeat(65),
      '青竹移动端笔记：你好，世界',
      '# 每日复盘\n\n- 完成任务 ✅\n- 记录灵感 🌿\n第二行中文内容',
    ];

    for (const sample of samples) {
      const expectedHex = createHash('sha256').update(sample, 'utf8').digest('hex');
      const expectedBytes = new Uint8Array(createHash('sha256').update(sample, 'utf8').digest());
      expect(sha256Hex(sample)).toBe(expectedHex);
      expect(Array.from(sha256Bytes(sample))).toEqual(Array.from(expectedBytes));
    }

    const binarySample = new Uint8Array(256);
    for (let i = 0; i < 256; i += 1) {
      binarySample[i] = i;
    }
    const expectedBinHex = createHash('sha256').update(binarySample).digest('hex');
    expect(sha256Hex(binarySample)).toBe(expectedBinHex);
  });

  it('crc32Uint32 与标准 IEEE 802.3 测试向量及中文 UTF-8 字节一致', () => {
    const encoder = new TextEncoder();
    expect(crc32Uint32(new Uint8Array(0))).toBe(0x00000000);
    expect(crc32Uint32(encoder.encode('123456789'))).toBe(0xcbf43926);

    const cjkBytes = encoder.encode('青竹离线备份包-2027-01-01');
    expect(crc32Uint32(cjkBytes)).toBe(referenceCrc32(cjkBytes));
  });

  it('hmacSha256Hex 与 hmacSha256Bytes 在短密钥、64 字节密钥、超长密钥下与 Node crypto 一致', () => {
    const encoder = new TextEncoder();
    const message = encoder.encode('qingzhu-sync-payload-2027-01-01-中文');
    const keys = [
      encoder.encode('short-key'),
      encoder.encode('k'.repeat(64)),
      encoder.encode('long-secret-key-'.repeat(8)),
    ];

    for (const key of keys) {
      const expectedHex = createHmac('sha256', key).update(message).digest('hex');
      const expectedBytes = new Uint8Array(createHmac('sha256', key).update(message).digest());
      expect(hmacSha256Hex(key, message)).toBe(expectedHex);
      expect(Array.from(hmacSha256Bytes(key, message))).toEqual(Array.from(expectedBytes));
    }
  });
});

describe('normalizeNotePosixPath 路径规范化与安全校验', () => {
  it('规范化反斜杠、前导 ./ 与重复斜杠', () => {
    expect(normalizeNotePosixPath('学业\\分布式系统.md')).toBe('学业/分布式系统.md');
    expect(normalizeNotePosixPath('./产品/./设计原则.md')).toBe('产品/设计原则.md');
    expect(normalizeNotePosixPath('日记//2027-01-01.md')).toBe('日记/2027-01-01.md');
  });

  it('拒绝目录穿越、绝对路径、盘符前缀、协议前缀、空字符及空路径', () => {
    const invalidPaths = [
      '../secret.md',
      '..\\secret.md',
      'a/../b.md',
      'a/..',
      '/abs/note.md',
      '//server/share/note.md',
      'C:/notes/a.md',
      'D:\\notes\\a.md',
      'c:relative.md',
      'file:///tmp/a.md',
      'note\0.md',
      'note\n.md',
      '',
      '   ',
      'folder/',
    ];

    for (const badPath of invalidPaths) {
      expect(() => normalizeNotePosixPath(badPath)).toThrow();
    }
  });
});

describe('createNotesFilesystem 笔记文件系统与元数据侧车', () => {
  it('支持写入、读取、删除、真实 SHA-256 与 UTF-8 字节统计', async () => {
    const backend = createInMemoryNotesBackend();
    const fs = createNotesFilesystem({ backend, anchorDate: MOBILE_ANCHOR_DATE });

    const content = '# 分布式系统\n\nRaft 选举与日志复制\n';
    const expectedSha = createHash('sha256').update(content, 'utf8').digest('hex');
    const expectedBytes = Buffer.byteLength(content, 'utf8');

    const written = await fs.writeNote('学业\\分布式\\重点.md', content);
    expect(written.path).toBe('学业/分布式/重点.md');
    expect(written.title).toBe('重点');
    expect(written.sha256).toBe(expectedSha);
    expect(written.updatedAt).toBe(`${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`);

    const loaded = await fs.readNote('./学业/分布式/重点.md');
    expect(loaded).not.toBeNull();
    expect(loaded?.content).toBe(content);
    expect(loaded?.sha256).toBe(expectedSha);

    const digests = await fs.listFileDigests();
    expect(digests).toEqual([
      {
        path: '学业/分布式/重点.md',
        sha256: expectedSha,
        bytes: expectedBytes,
        updatedAt: `${MOBILE_ANCHOR_DATE}T12:00:00.000+08:00`,
      },
    ]);

    const rawFiles = await fs.readAllRawFiles();
    expect(rawFiles).toHaveLength(1);
    expect(rawFiles[0].content).toBe(content);
    expect(rawFiles[0].sha256).toBe(expectedSha);

    expect(await fs.deleteNote('学业/分布式/不存在.md')).toBe(false);
    expect(await fs.deleteNote('学业/分布式/重点.md')).toBe(true);
    expect(await fs.readNote('学业/分布式/重点.md')).toBeNull();
  });

  it('将标签与星标持久化至 .lifemanager/note-meta.json 且不污染笔记列表与搜索', async () => {
    const sharedBackend = createInMemoryNotesBackend();
    const fs1 = createNotesFilesystem({ backend: sharedBackend, anchorDate: MOBILE_ANCHOR_DATE });

    await fs1.writeNote('学业/分布式重点.md', '# 重点\n\nRaft 算法精要');
    await fs1.writeMeta('学业/分布式重点.md', { tags: ['期末', '分布式'], starred: true });

    const sidecarEntry = await sharedBackend.readText(NOTE_META_RELATIVE_PATH);
    expect(sidecarEntry).not.toBeNull();
    expect(JSON.parse(sidecarEntry?.content ?? '{}')).toEqual({
      '学业/分布式重点.md': { tags: ['期末', '分布式'], starred: true },
    });

    // 重新基于同一后端创建实例验证侧车持久化
    const fs2 = createNotesFilesystem({ backend: sharedBackend, anchorDate: MOBILE_ANCHOR_DATE });
    expect(await fs2.readMeta()).toEqual({
      '学业/分布式重点.md': { tags: ['期末', '分布式'], starred: true },
    });

    const tree = await fs2.listTree();
    expect(tree).toHaveLength(1);
    expect(tree[0].path).toBe('学业');
    expect(await fs2.listFileDigests()).toHaveLength(1);
    expect(await fs2.readAllRawFiles()).toHaveLength(1);
    expect(await fs2.searchNotes('note-meta')).toEqual([]);
    await expect(fs2.writeNote(NOTE_META_RELATIVE_PATH, '{}')).rejects.toThrow();

    await fs2.deleteNote('学业/分布式重点.md');
    expect(await fs2.readMeta()).toEqual({});
  });

  it('支持多级目录树、标题/内容检索、seedNotes 与 clearAllNotes', async () => {
    const fs = createNotesFilesystem({ anchorDate: MOBILE_ANCHOR_DATE });

    await fs.seedNotes(
      {
        '根笔记.md': '这里是根部随手记录的青竹灵感。',
        '产品/移动端/原则.md': '# 设计原则\n\n暖白纸面与安全确认卡。',
        '学业/操作系统.md': '# 操作系统\n\n页表替换与死锁避免策略，提及设计原则对比。',
      },
      {
        '产品/移动端/原则.md': { tags: ['设计'], starred: true },
      },
    );

    const tree = await fs.listTree();
    expect(tree.map((node) => node.name)).toEqual(['产品', '根笔记', '学业']);
    const mobileDir = tree[0].children?.find((node) => node.name === '移动端');
    expect(mobileDir?.children?.[0].path).toBe('产品/移动端/原则.md');

    const titleHits = await fs.searchNotes('原则');
    expect(titleHits.some((hit) => hit.matchType === 'title' && hit.path === '产品/移动端/原则.md')).toBe(true);

    const contentHits = await fs.searchNotes('设计原则');
    expect(
      contentHits.some(
        (hit) =>
          hit.matchType === 'content' &&
          hit.path === '学业/操作系统.md' &&
          hit.excerpt.includes('设计原则'),
      ),
    ).toBe(true);

    expect(await fs.searchNotes('   ')).toEqual([]);
    expect(await fs.readMeta()).toEqual({
      '产品/移动端/原则.md': { tags: ['设计'], starred: true },
    });

    await fs.clearAllNotes();
    expect(await fs.listTree()).toEqual([]);
    expect(await fs.readMeta()).toEqual({});
  });
});

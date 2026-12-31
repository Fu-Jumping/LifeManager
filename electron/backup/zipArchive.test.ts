// @vitest-environment node
import crypto from 'node:crypto';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import {
  createZipBuffer,
  DEFAULT_MAX_ZIP_ENTRIES,
  extractZipEntryToFile,
  MAX_PKZIP20_ENTRIES,
  normalizeAndValidateZipEntryName,
  readZipBuffer,
  readZipIndexFromFile,
  writeZipFileFromEntries,
  ZipLimitError,
} from './zipArchive';

const buildRawZipWithArbitraryName = (rawName: string, content: Buffer): Buffer => {
  const nameBuf = Buffer.from(rawName, 'utf8');
  const crc = zlib.crc32(content) >>> 0;
  const localLen = 30 + nameBuf.length + content.length;
  const cdLen = 46 + nameBuf.length;
  const out = Buffer.alloc(localLen + cdLen + 22);

  // Local file header
  out.writeUInt32LE(0x04034b50, 0);
  out.writeUInt16LE(20, 4);
  out.writeUInt16LE(0x0800, 6);
  out.writeUInt16LE(0, 8);
  out.writeUInt16LE(0, 10);
  out.writeUInt16LE(0, 12);
  out.writeUInt32LE(crc, 14);
  out.writeUInt32LE(content.length, 18);
  out.writeUInt32LE(content.length, 22);
  out.writeUInt16LE(nameBuf.length, 26);
  out.writeUInt16LE(0, 28);
  nameBuf.copy(out, 30);
  content.copy(out, 30 + nameBuf.length);

  // Central directory header
  const cdPos = localLen;
  out.writeUInt32LE(0x02014b50, cdPos);
  out.writeUInt16LE((3 << 8) | 20, cdPos + 4);
  out.writeUInt16LE(20, cdPos + 6);
  out.writeUInt16LE(0x0800, cdPos + 8);
  out.writeUInt16LE(0, cdPos + 10);
  out.writeUInt16LE(0, cdPos + 12);
  out.writeUInt16LE(0, cdPos + 14);
  out.writeUInt32LE(crc, cdPos + 16);
  out.writeUInt32LE(content.length, cdPos + 20);
  out.writeUInt32LE(content.length, cdPos + 24);
  out.writeUInt16LE(nameBuf.length, cdPos + 28);
  out.writeUInt16LE(0, cdPos + 30);
  out.writeUInt16LE(0, cdPos + 32);
  out.writeUInt16LE(0, cdPos + 34);
  out.writeUInt16LE(0, cdPos + 36);
  out.writeUInt32LE(0, cdPos + 38);
  out.writeUInt32LE(0, cdPos + 42);
  nameBuf.copy(out, cdPos + 46);

  // EOCD
  const eocdPos = localLen + cdLen;
  out.writeUInt32LE(0x06054b50, eocdPos);
  out.writeUInt16LE(0, eocdPos + 4);
  out.writeUInt16LE(0, eocdPos + 6);
  out.writeUInt16LE(1, eocdPos + 8);
  out.writeUInt16LE(1, eocdPos + 10);
  out.writeUInt32LE(cdLen, eocdPos + 12);
  out.writeUInt32LE(cdPos, eocdPos + 16);
  out.writeUInt16LE(0, eocdPos + 20);

  return out;
};

describe('zipArchive', () => {
  it('round-trips Chinese filenames, nested directories, binary SQLite-like bytes, and empty files', () => {
    const binaryPayload = Buffer.alloc(4096);
    for (let i = 0; i < binaryPayload.length; i += 1) {
      binaryPayload[i] = (i * 31 + 7) & 0xff;
    }
    Buffer.from('SQLite format 3\0', 'ascii').copy(binaryPayload, 0);

    const chineseNote = Buffer.from('# 今日复盘\n\n完成备份模块设计与验证。', 'utf-8');
    const nestedJson = Buffer.from(JSON.stringify({ version: 1, docs: { '学习/算法.md': { tags: ['算法'] } } }), 'utf-8');
    const storedText = Buffer.from('uncompressed stored entry', 'utf-8');
    const emptyBuf = Buffer.alloc(0);

    const archive = createZipBuffer([
      { name: 'lifemanager.db', data: binaryPayload, compress: true },
      { name: 'notes/中文目录/今日总结.md', data: chineseNote, compress: true },
      { name: 'notes\\.lifemanager\\note-meta.json', data: nestedJson, compress: true },
      { name: 'plain/stored.txt', data: storedText, compress: false },
      { name: 'empty.txt', data: emptyBuf },
    ]);

    const extracted = readZipBuffer(archive);
    expect(extracted.size).toBe(5);
    expect(extracted.get('lifemanager.db')).toEqual(binaryPayload);
    expect(extracted.get('notes/中文目录/今日总结.md')).toEqual(chineseNote);
    expect(extracted.get('notes/.lifemanager/note-meta.json')).toEqual(nestedJson);
    expect(extracted.get('plain/stored.txt')).toEqual(storedText);
    expect(extracted.get('empty.txt')).toEqual(emptyBuf);
  });

  it('rejects unsafe entry names on normalize/write (Zip-Slip, drive letters, leading slash, control chars, empty)', () => {
    const unsafeNames = [
      '',
      '../evil.txt',
      'notes/../../evil.txt',
      'notes/./file.md',
      '/etc/passwd',
      '\\Windows\\System32\\cmd.exe',
      'C:secret.txt',
      'C:/Users/test/file.txt',
      'notes/bad\0name.md',
      'notes/bad\nname.md',
      'notes/',
      'notes//double.md',
    ];

    for (const unsafe of unsafeNames) {
      expect(() => normalizeAndValidateZipEntryName(unsafe)).toThrow();
      expect(() =>
        createZipBuffer([{ name: unsafe, data: Buffer.from('x') }]),
      ).toThrow();
    }
  });

  it('rejects Zip-Slip and unsafe paths embedded inside raw ZIP bytes on read', () => {
    const maliciousPayloads = [
      '../outside.txt',
      'notes/../../outside.txt',
      '/abs/path.txt',
      'D:/drive.txt',
      'bad\0entry.txt',
    ];

    for (const badName of maliciousPayloads) {
      const rawZip = buildRawZipWithArbitraryName(badName, Buffer.from('payload'));
      expect(() => readZipBuffer(rawZip)).toThrow();
    }
  });

  it('rejects duplicate entry names on create and read', () => {
    expect(() =>
      createZipBuffer([
        { name: 'notes/a.md', data: Buffer.from('1') },
        { name: 'notes\\a.md', data: Buffer.from('2') },
      ]),
    ).toThrow(/Duplicate ZIP entry/i);

    // Craft duplicate entries in raw ZIP by combining two entries with identical name
    const single = createZipBuffer([{ name: 'dup.txt', data: Buffer.from('one') }]);
    const eocdOffset = single.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const cdSize = single.readUInt32LE(eocdOffset + 12);
    const cdOffset = single.readUInt32LE(eocdOffset + 16);
    const cdEntry = single.subarray(cdOffset, cdOffset + cdSize);

    const dupZip = Buffer.concat([
      single.subarray(0, cdOffset),
      cdEntry,
      cdEntry,
      single.subarray(eocdOffset),
    ]);
    const newEocd = dupZip.length - 22;
    dupZip.writeUInt16LE(2, newEocd + 8);
    dupZip.writeUInt16LE(2, newEocd + 10);
    dupZip.writeUInt32LE(cdSize * 2, newEocd + 12);
    dupZip.writeUInt32LE(cdOffset, newEocd + 16);

    expect(() => readZipBuffer(dupZip)).toThrow(/Duplicate ZIP entry/i);
  });

  it('rejects corrupted CRC32 checksums on both STORED and DEFLATE entries', () => {
    const storedZip = createZipBuffer([
      { name: 'stored.txt', data: Buffer.from('hello world'), compress: false },
    ]);
    // Flip a byte inside the local data payload (skipping name and optional extra field)
    const storedCorrupted = Buffer.from(storedZip);
    const localExtraLen = storedCorrupted.readUInt16LE(28);
    const payloadOffset = 30 + 'stored.txt'.length + localExtraLen;
    storedCorrupted[payloadOffset] ^= 0xff;
    expect(() => readZipBuffer(storedCorrupted)).toThrow(/CRC32 mismatch/i);

    const deflateZip = createZipBuffer([
      { name: 'deflate.txt', data: Buffer.from('hello world '.repeat(20)), compress: true },
    ]);
    // Tamper expected CRC32 in Central Directory (+16) and Local Header (+14)
    const deflateCorrupted = Buffer.from(deflateZip);
    const eocdOffset = deflateCorrupted.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const cdOffset = deflateCorrupted.readUInt32LE(eocdOffset + 16);
    deflateCorrupted[14] ^= 0x01;
    deflateCorrupted[cdOffset + 16] ^= 0x01;
    expect(() => readZipBuffer(deflateCorrupted)).toThrow(/CRC32 mismatch/i);
  });

  it('enforces maxEntries and maxTotalBytes limits including deceptive zip-bomb payloads', () => {
    const multiZip = createZipBuffer([
      { name: 'a.txt', data: Buffer.from('aaa') },
      { name: 'b.txt', data: Buffer.from('bbb') },
      { name: 'c.txt', data: Buffer.from('ccc') },
    ]);
    expect(() => readZipBuffer(multiZip, { maxEntries: 2 })).toThrow(/maxEntries/i);

    const bigText = Buffer.from('A'.repeat(20_000));
    const bigZip = createZipBuffer([{ name: 'big.txt', data: bigText, compress: true }]);
    expect(() => readZipBuffer(bigZip, { maxTotalBytes: 1024 })).toThrow(/maxTotalBytes/i);

    // Deceptive zip-bomb: claim uncompressedSize = 10 in headers while compressed payload inflates to 20,000 bytes
    const deceptiveZip = Buffer.from(bigZip);
    const eocdOffset = deceptiveZip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const cdOffset = deceptiveZip.readUInt32LE(eocdOffset + 16);
    deceptiveZip.writeUInt32LE(10, 22);
    deceptiveZip.writeUInt32LE(10, cdOffset + 24);
    expect(() => readZipBuffer(deceptiveZip, { maxTotalBytes: 1024 })).toThrow();
  });

  it('rejects truncated or non-ZIP buffers', () => {
    expect(() => readZipBuffer(Buffer.from('not a zip'))).toThrow();
    expect(() => readZipBuffer(Buffer.alloc(10))).toThrow();
  });

  it('STOR-6: enforces symmetric maxEntries, maxTotalBytes, and PKZIP 2.0 16-bit bounds in createZipBuffer', () => {
    // 1. Custom maxEntries fails early with ZipLimitError and clear Chinese message
    expect(() =>
      createZipBuffer(
        [
          { name: 'a.txt', data: Buffer.from('a') },
          { name: 'b.txt', data: Buffer.from('b') },
          { name: 'c.txt', data: Buffer.from('c') },
        ],
        { maxEntries: 2 },
      ),
    ).toThrow(ZipLimitError);

    try {
      createZipBuffer(
        [
          { name: 'a.txt', data: Buffer.from('a') },
          { name: 'b.txt', data: Buffer.from('b') },
          { name: 'c.txt', data: Buffer.from('c') },
        ],
        { maxEntries: 2 },
      );
      expect.unreachable('should throw ZipLimitError');
    } catch (error) {
      expect(error).toBeInstanceOf(ZipLimitError);
      expect((error as ZipLimitError).reason).toBe('maxEntries');
      expect((error as Error).message).toContain('条目数量超过');
    }

    // 2. Default maxEntries (10,000) matches readZipBuffer symmetrically
    const overDefaultEntries = Array.from({ length: DEFAULT_MAX_ZIP_ENTRIES + 1 }, (_, i) => ({
      name: `notes/f-${i}.md`,
      data: Buffer.alloc(0),
    }));
    expect(() => createZipBuffer(overDefaultEntries)).toThrow(/maxEntries/);

    // 3. PKZIP 2.0 16-bit sentinel (0xffff = 65,535) is rejected even with raised custom maxEntries
    const sentinelEntries = Array.from({ length: MAX_PKZIP20_ENTRIES + 1 }, (_, i) => ({
      name: `n/${i}.txt`,
      data: Buffer.alloc(0),
    }));
    expect(() =>
      createZipBuffer(sentinelEntries, { maxEntries: MAX_PKZIP20_ENTRIES + 100 }),
    ).toThrow(/PKZIP 2\.0/);

    // 4. maxTotalBytes rejects both single oversized entry and cumulative uncompressed total
    expect(() =>
      createZipBuffer([{ name: 'huge.bin', data: Buffer.alloc(2048) }], { maxTotalBytes: 1024 }),
    ).toThrow(/解压后总大小超过/);

    expect(() =>
      createZipBuffer(
        [
          { name: 'p1.bin', data: Buffer.alloc(600) },
          { name: 'p2.bin', data: Buffer.alloc(600) },
        ],
        { maxTotalBytes: 1024 },
      ),
    ).toThrow(ZipLimitError);
  });

  it('STOR-6: rejects case-insensitive duplicate paths on both createZipBuffer and readZipBuffer (Windows/macOS collision)', () => {
    // createZipBuffer rejects filename case collision and directory case collision
    expect(() =>
      createZipBuffer([
        { name: 'notes/Plan.md', data: Buffer.from('# Upper') },
        { name: 'notes/plan.md', data: Buffer.from('# Lower') },
      ]),
    ).toThrow(/case-insensitive path conflict/i);

    expect(() =>
      createZipBuffer([
        { name: 'notes/Work/a.md', data: Buffer.from('1') },
        { name: 'notes/work/a.md', data: Buffer.from('2') },
      ]),
    ).toThrow(/仅大小写不同/);

    // Hand-craft a raw PKZIP archive (as if created on Linux) containing both notes/Plan.md and notes/plan.md
    const buildMultiRawZip = (items: Array<{ name: string; data: Buffer }>): Buffer => {
      const localParts: Buffer[] = [];
      const cdParts: Buffer[] = [];
      let offset = 0;

      for (const item of items) {
        const nameBuf = Buffer.from(item.name, 'utf8');
        const crc = zlib.crc32(item.data) >>> 0;
        const local = Buffer.alloc(30 + nameBuf.length + item.data.length);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6);
        local.writeUInt16LE(0, 8);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(item.data.length, 18);
        local.writeUInt32LE(item.data.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        nameBuf.copy(local, 30);
        item.data.copy(local, 30 + nameBuf.length);
        localParts.push(local);

        const cd = Buffer.alloc(46 + nameBuf.length);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE((3 << 8) | 20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(0x0800, 8);
        cd.writeUInt16LE(0, 10);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(item.data.length, 20);
        cd.writeUInt32LE(item.data.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt32LE(offset, 42);
        nameBuf.copy(cd, 46);
        cdParts.push(cd);

        offset += local.length;
      }

      const cdBuf = Buffer.concat(cdParts);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(items.length, 8);
      eocd.writeUInt16LE(items.length, 10);
      eocd.writeUInt32LE(cdBuf.length, 12);
      eocd.writeUInt32LE(offset, 16);

      return Buffer.concat([...localParts, cdBuf, eocd]);
    };

    const linuxStyleZip = buildMultiRawZip([
      { name: 'notes/Plan.md', data: Buffer.from('# Plan Upper') },
      { name: 'notes/plan.md', data: Buffer.from('# Plan Lower') },
    ]);

    expect(() => readZipBuffer(linuxStyleZip)).toThrow(/case-insensitive path conflict/i);
  });

  it('T04-10: decodes legacy ZIP entry filenames without UTF-8 flag (GB18030 fallback and UTF-8 strict)', () => {
    const buildNonUtf8FlagZip = (nameBytes: Buffer, content: Buffer): Buffer => {
      const crc = zlib.crc32(content) >>> 0;
      const localLen = 30 + nameBytes.length + content.length;
      const cdLen = 46 + nameBytes.length;
      const out = Buffer.alloc(localLen + cdLen + 22);

      out.writeUInt32LE(0x04034b50, 0);
      out.writeUInt16LE(20, 4);
      out.writeUInt16LE(0x0000, 6); // no UTF-8 flag
      out.writeUInt16LE(0, 8);
      out.writeUInt32LE(crc, 14);
      out.writeUInt32LE(content.length, 18);
      out.writeUInt32LE(content.length, 22);
      out.writeUInt16LE(nameBytes.length, 26);
      nameBytes.copy(out, 30);
      content.copy(out, 30 + nameBytes.length);

      const cdPos = localLen;
      out.writeUInt32LE(0x02014b50, cdPos);
      out.writeUInt16LE((3 << 8) | 20, cdPos + 4);
      out.writeUInt16LE(20, cdPos + 6);
      out.writeUInt16LE(0x0000, cdPos + 8); // no UTF-8 flag
      out.writeUInt16LE(0, cdPos + 10);
      out.writeUInt32LE(crc, cdPos + 16);
      out.writeUInt32LE(content.length, cdPos + 20);
      out.writeUInt32LE(content.length, cdPos + 24);
      out.writeUInt16LE(nameBytes.length, cdPos + 28);
      out.writeUInt32LE(0, cdPos + 42);
      nameBytes.copy(out, cdPos + 46);

      const eocdPos = localLen + cdLen;
      out.writeUInt32LE(0x06054b50, eocdPos);
      out.writeUInt16LE(1, eocdPos + 8);
      out.writeUInt16LE(1, eocdPos + 10);
      out.writeUInt32LE(cdLen, eocdPos + 12);
      out.writeUInt32LE(cdPos, eocdPos + 16);

      return out;
    };

    // GB18030 bytes for "notes/中文笔记.md": "中文笔记" = D6 D0 CE C4 B1 CA BC C7
    const gbNameBytes = Buffer.from([
      ...Buffer.from('notes/', 'ascii'),
      0xd6, 0xd0, 0xce, 0xc4, 0xb1, 0xca, 0xbc, 0xc7,
      ...Buffer.from('.md', 'ascii'),
    ]);
    const gbZip = buildNonUtf8FlagZip(gbNameBytes, Buffer.from('gb18030 content'));
    const extractedGb = readZipBuffer(gbZip);
    expect([...extractedGb.keys()]).toEqual(['notes/中文笔记.md']);
    expect(extractedGb.get('notes/中文笔记.md')?.toString('utf8')).toBe('gb18030 content');

    // Valid UTF-8 bytes without bit-11 flag still decode as UTF-8
    const utf8NoFlagZip = buildNonUtf8FlagZip(
      Buffer.from('notes/总结.md', 'utf8'),
      Buffer.from('utf8 no flag'),
    );
    const extractedUtf8 = readZipBuffer(utf8NoFlagZip);
    expect([...extractedUtf8.keys()]).toEqual(['notes/总结.md']);
  });

  it('preserves file and buffer entry mtime across streaming archive creation and extraction (TM-37)', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-zip-mtime-'));
    try {
      const sourceFile = path.join(dir, 'note.md');
      const zipPath = path.join(dir, 'archive.zip');
      const extractedFile = path.join(dir, 'restored.md');
      const extractedBufFile = path.join(dir, 'restored-buf.md');

      const fileMtime = new Date('2024-07-19T14:25:33.000Z');
      const bufMtime = new Date('2023-11-05T03:09:47.000Z');
      await fs.writeFile(sourceFile, 'hello mtime', 'utf8');
      await fs.utimes(sourceFile, fileMtime, fileMtime);

      await writeZipFileFromEntries(zipPath, [
        { name: 'notes/note.md', filePath: sourceFile },
        { name: 'notes/buf.md', data: Buffer.from('buffer mtime', 'utf8'), mtime: bufMtime },
      ]);

      const index = await readZipIndexFromFile(zipPath);
      expect(index.entries.get('notes/note.md')?.mtimeMs).toBe(fileMtime.getTime());
      expect(index.entries.get('notes/buf.md')?.mtimeMs).toBe(bufMtime.getTime());

      await extractZipEntryToFile(zipPath, index.entries.get('notes/note.md')!, extractedFile);
      await extractZipEntryToFile(zipPath, index.entries.get('notes/buf.md')!, extractedBufFile);

      const restoredStat = await fs.stat(extractedFile);
      const restoredBufStat = await fs.stat(extractedBufFile);
      expect(Math.abs(restoredStat.mtimeMs - fileMtime.getTime())).toBeLessThanOrEqual(2000);
      expect(Math.abs(restoredBufStat.mtimeMs - bufMtime.getTime())).toBeLessThanOrEqual(2000);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects same-size in-place file mutation during streaming useStored fallback instead of writing a mismatched CRC32', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-zip-stored-crc-'));
    const sourceFile = path.join(dir, 'incompressible.bin');
    const zipPath = path.join(dir, 'archive.zip');
    const originalBytes = crypto.randomBytes(4096);
    await fs.writeFile(sourceFile, originalBytes);

    const origCreateReadStream = fsSync.createReadStream.bind(fsSync);
    let sourceReadCount = 0;
    const readStreamSpy = vi
      .spyOn(fsSync, 'createReadStream')
      .mockImplementation((targetPath, options) => {
        if (path.resolve(String(targetPath)) === path.resolve(sourceFile)) {
          sourceReadCount += 1;
          if (sourceReadCount === 2) {
            const mutated = Buffer.from(originalBytes);
            mutated[0] ^= 0xff;
            fsSync.writeFileSync(sourceFile, mutated);
          }
        }
        return origCreateReadStream(targetPath, options);
      });

    try {
      await expect(
        writeZipFileFromEntries(zipPath, [{ name: 'notes/incompressible.bin', filePath: sourceFile }]),
      ).rejects.toThrow(/File content changed while archiving ZIP entry/);
      expect(sourceReadCount).toBe(2);
      expect(fsSync.existsSync(zipPath)).toBe(false);
    } finally {
      readStreamSpy.mockRestore();
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects crafted central directory size mismatches before allocating oversized buffers', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-zip-cd-bounds-'));
    const buildBogusCdZip = (totalEntries: number, cdSize: number): Buffer => {
      const buf = Buffer.alloc(cdSize + 22);
      const eocdPos = cdSize;
      buf.writeUInt32LE(0x06054b50, eocdPos);
      buf.writeUInt16LE(0, eocdPos + 4);
      buf.writeUInt16LE(0, eocdPos + 6);
      buf.writeUInt16LE(totalEntries, eocdPos + 8);
      buf.writeUInt16LE(totalEntries, eocdPos + 10);
      buf.writeUInt32LE(cdSize, eocdPos + 12);
      buf.writeUInt32LE(0, eocdPos + 16);
      buf.writeUInt16LE(0, eocdPos + 20);
      return buf;
    };

    try {
      const zeroEntriesNonZeroCd = buildBogusCdZip(0, 64);
      expect(() => readZipBuffer(zeroEntriesNonZeroCd)).toThrow(/non-empty central directory/i);
      const zeroPath = path.join(dir, 'zero-nonzero.zip');
      await fs.writeFile(zeroPath, zeroEntriesNonZeroCd);
      await expect(readZipIndexFromFile(zeroPath)).rejects.toThrow(/non-empty central directory/i);

      const tooSmallCd = buildBogusCdZip(1, 20);
      expect(() => readZipBuffer(tooSmallCd)).toThrow(/smaller than minimum/i);
      const smallPath = path.join(dir, 'too-small.zip');
      await fs.writeFile(smallPath, tooSmallCd);
      await expect(readZipIndexFromFile(smallPath)).rejects.toThrow(/smaller than minimum/i);

      // 1 entry can never exceed 46 + 3 * 65535 = 196651 bytes in central directory
      const inflatedCd = buildBogusCdZip(1, 250_000);
      expect(() => readZipBuffer(inflatedCd)).toThrow(/exceeds plausible limit/i);
      const inflatedPath = path.join(dir, 'inflated-cd.zip');
      await fs.writeFile(inflatedPath, inflatedCd);
      await expect(readZipIndexFromFile(inflatedPath)).rejects.toThrow(/exceeds plausible limit/i);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects file/directory path prefix collisions across create, write, read, and index while allowing normal directory entries', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'lm-zip-path-conflict-'));
    const buildRawMultiEntryZip = (items: ReadonlyArray<{ name: string; content: Buffer }>): Buffer => {
      const localParts: Buffer[] = [];
      const cdParts: Buffer[] = [];
      let offset = 0;
      for (const item of items) {
        const nameBuf = Buffer.from(item.name, 'utf8');
        const crc = zlib.crc32(item.content) >>> 0;
        const local = Buffer.alloc(30 + nameBuf.length + item.content.length);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(20, 4);
        local.writeUInt16LE(0x0800, 6);
        local.writeUInt16LE(0, 8);
        local.writeUInt32LE(crc, 14);
        local.writeUInt32LE(item.content.length, 18);
        local.writeUInt32LE(item.content.length, 22);
        local.writeUInt16LE(nameBuf.length, 26);
        local.writeUInt16LE(0, 28);
        nameBuf.copy(local, 30);
        item.content.copy(local, 30 + nameBuf.length);
        localParts.push(local);

        const cd = Buffer.alloc(46 + nameBuf.length);
        cd.writeUInt32LE(0x02014b50, 0);
        cd.writeUInt16LE((3 << 8) | 20, 4);
        cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(0x0800, 8);
        cd.writeUInt16LE(0, 10);
        cd.writeUInt32LE(crc, 16);
        cd.writeUInt32LE(item.content.length, 20);
        cd.writeUInt32LE(item.content.length, 24);
        cd.writeUInt16LE(nameBuf.length, 28);
        cd.writeUInt32LE(offset, 42);
        nameBuf.copy(cd, 46);
        cdParts.push(cd);

        offset += local.length;
      }
      const cdOffset = offset;
      const cdBuf = Buffer.concat(cdParts);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(items.length, 8);
      eocd.writeUInt16LE(items.length, 10);
      eocd.writeUInt32LE(cdBuf.length, 12);
      eocd.writeUInt32LE(cdOffset, 16);
      return Buffer.concat([...localParts, cdBuf, eocd]);
    };

    try {
      expect(() =>
        createZipBuffer([
          { name: 'notes/sub', data: Buffer.from('file') },
          { name: 'notes/sub/doc.md', data: Buffer.from('nested') },
        ]),
      ).toThrow(/file\/directory path conflict/i);

      expect(() =>
        createZipBuffer([
          { name: 'notes/sub/doc.md', data: Buffer.from('nested') },
          { name: 'notes/SUB', data: Buffer.from('case conflict file') },
        ]),
      ).toThrow(/file\/directory path conflict/i);

      await expect(
        writeZipFileFromEntries(path.join(dir, 'conflict-write.zip'), [
          { name: 'notes/sub', data: Buffer.from('file') },
          { name: 'notes/sub/doc.md', data: Buffer.from('nested') },
        ]),
      ).rejects.toThrow(/file\/directory path conflict/i);

      // Crafted archives with file + child file or directory entry + same-named file must be rejected on read/index
      const rawFileVsChild = buildRawMultiEntryZip([
        { name: 'notes/sub', content: Buffer.from('file') },
        { name: 'notes/sub/doc.md', content: Buffer.from('nested') },
      ]);
      expect(() => readZipBuffer(rawFileVsChild)).toThrow(/file\/directory path conflict/i);
      const fileVsChildPath = path.join(dir, 'raw-file-child.zip');
      await fs.writeFile(fileVsChildPath, rawFileVsChild);
      await expect(readZipIndexFromFile(fileVsChildPath)).rejects.toThrow(/file\/directory path conflict/i);

      const rawDirVsFile = buildRawMultiEntryZip([
        { name: 'notes/sub/', content: Buffer.alloc(0) },
        { name: 'notes/SUB', content: Buffer.from('file') },
      ]);
      expect(() => readZipBuffer(rawDirVsFile)).toThrow(/file\/directory path conflict/i);
      const dirVsFilePath = path.join(dir, 'raw-dir-file.zip');
      await fs.writeFile(dirVsFilePath, rawDirVsFile);
      await expect(readZipIndexFromFile(dirVsFilePath)).rejects.toThrow(/file\/directory path conflict/i);

      // Normal explicit directory entry + child file remains valid
      const rawValidWithDir = buildRawMultiEntryZip([
        { name: 'notes/sub/', content: Buffer.alloc(0) },
        { name: 'notes/sub/doc.md', content: Buffer.from('ok') },
      ]);
      const parsed = readZipBuffer(rawValidWithDir);
      expect(parsed.get('notes/sub/doc.md')?.toString('utf8')).toBe('ok');
      const validPath = path.join(dir, 'raw-valid-dir.zip');
      await fs.writeFile(validPath, rawValidWithDir);
      const indexed = await readZipIndexFromFile(validPath);
      expect(indexed.entries.has('notes/sub/doc.md')).toBe(true);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});

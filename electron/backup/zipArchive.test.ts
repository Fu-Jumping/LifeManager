// @vitest-environment node
import zlib from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  createZipBuffer,
  normalizeAndValidateZipEntryName,
  readZipBuffer,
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
    // Flip a byte inside the local data payload
    const storedCorrupted = Buffer.from(storedZip);
    const payloadOffset = 30 + 'stored.txt'.length;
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
});

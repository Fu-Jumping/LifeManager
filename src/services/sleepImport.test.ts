import { describe, expect, it } from 'vitest';
import {
  decodeCsvBuffer,
  MAX_SLEEP_CSV_ROWS,
  MAX_SLEEP_NAPS_PER_DAY,
  MAX_SLEEP_NIGHT_AWAKENINGS,
  mergeSleepImportBatch,
  parseCsvTable,
  parseMappedSleepCsv,
  parseMappedSleepCsvWithStats,
  parseVendorSleepCsvWithStats,
} from './sleepImport';
import type { SleepRecord } from '../types';

describe('sleepImport', () => {
  it('rejects nonexistent calendar dates via strict round-trip validation', () => {
    const table = parseCsvTable([
      'date,bedTime,wakeTime',
      '2026-02-30,23:00,07:00',
      '2026-04-31,23:00,07:00',
      '2026-02-29,23:00,07:00',
      '2024-02-29,23:00,07:00',
    ].join('\n'));

    const drafts = parseMappedSleepCsv(table, {
      date: 'date',
      bedTime: 'bedTime',
      wakeTime: 'wakeTime',
    });

    expect(drafts).toHaveLength(1);
    expect(drafts[0].date).toBe('2024-02-29');
  });

  it('rejects zero-duration sleep records where bedTime equals wakeTime', () => {
    const table = parseCsvTable([
      'date,bedTime,wakeTime',
      '2026-03-10,23:00,23:00',
      '2026-03-11,23:30,07:00',
    ].join('\n'));

    const drafts = parseMappedSleepCsv(table, {
      date: 'date',
      bedTime: 'bedTime',
      wakeTime: 'wakeTime',
    });

    expect(drafts).toHaveLength(1);
    expect(drafts[0].date).toBe('2026-03-11');

    const batch = mergeSleepImportBatch(
      [],
      [
        { date: '2026-03-12', bedTime: '08:00', wakeTime: '08:00', source: 'import-mapped' },
      ],
      '2026-03-12T10:00:00.000Z',
    );
    expect(batch.records).toHaveLength(0);
    expect(batch.result.skipped).toBe(1);
  });

  it('deduplicates and merges duplicate dates within the same import batch before DB comparison', () => {
    const batch = mergeSleepImportBatch(
      [],
      [
        {
          date: '2026-03-10',
          bedTime: '23:00',
          wakeTime: '06:30',
          memo: 'first row',
          sleepLatencyMinutes: 12,
          source: 'import-huawei',
        },
        {
          date: '2026-03-10',
          bedTime: '23:15',
          wakeTime: '07:15',
          quality: 5,
          source: 'import-huawei',
        },
      ],
      '2026-03-11T08:00:00.000Z',
    );

    expect(batch.records).toHaveLength(1);
    expect(batch.records[0]).toMatchObject({
      date: '2026-03-10',
      bedTime: '23:15',
      wakeTime: '07:15',
      duration: 480,
      quality: 5,
      memo: 'first row',
      sleepLatencyMinutes: 12,
    });
    expect(batch.result).toEqual({
      created: 1,
      updated: 0,
      skipped: 1,
      conflicts: [],
    });
  });

  it('HLTH-07 & HLTH-08: parses datetime, Chinese dates, ISO offsets, Unix timestamps, keeps longest main sleep, and sanitizes numeric fields', () => {
    const localSample = new Date(2026, 4, 9, 23, 20, 0);
    const localWake = new Date(2026, 4, 10, 7, 10, 0);
    const unixBedSec = String(Math.floor(localSample.getTime() / 1000));
    const unixWakeMs = String(localWake.getTime());

    const table = parseCsvTable([
      'date,bedTime,wakeTime,quality,latency,awakenings,wakeEnergy',
      '2026-05-08 22:30:00,2026-05-08 22:30:00,2026-05-09 06:30:00,3.5,-15,-2,4',
      `2026年5月9日,${unixBedSec},${unixWakeMs},5,600,2.6,0`,
      `2026-05-10,${localSample.toISOString()},2026-05-10T07:05:00Z,4,15,1,3`,
      '2026-02-30 23:00:00,23:00,07:00,4,10,0,4',
    ].join('\n'));

    const drafts = parseMappedSleepCsv(table, {
      date: 'date',
      bedTime: 'bedTime',
      wakeTime: 'wakeTime',
      quality: 'quality',
      sleepLatencyMinutes: 'latency',
      nightAwakenings: 'awakenings',
      wakeEnergy: 'wakeEnergy',
    });

    expect(drafts).toHaveLength(3);
    // 非法小数评分/负数耗时/负数夜醒被过滤
    expect(drafts[0]).toMatchObject({
      date: '2026-05-08',
      bedTime: '22:30',
      wakeTime: '06:30',
      quality: undefined,
      sleepLatencyMinutes: undefined,
      nightAwakenings: undefined,
      wakeEnergy: 4,
    });
    // 中文日期 + Unix 秒/毫秒时间戳转本地时间；耗时 600 钳位到 < duration (470 → 469)；夜醒 2.6 → 3；0 精力过滤
    expect(drafts[1]).toMatchObject({
      date: '2026-05-09',
      bedTime: '23:20',
      wakeTime: '07:10',
      quality: 5,
      sleepLatencyMinutes: 469,
      nightAwakenings: 3,
      wakeEnergy: undefined,
    });

    // 同日先有 8h 主睡眠再有一行 30m 午睡，保留 8h 主睡眠并把午睡收入 naps（不把午睡备注混入主睡眠）
    const batch = mergeSleepImportBatch(
      [],
      [
        { date: '2026-05-11', bedTime: '23:00', wakeTime: '07:00', quality: 4, source: 'import-huawei' },
        { date: '2026-05-11', bedTime: '13:00', wakeTime: '13:30', memo: '午睡', source: 'import-huawei' },
      ],
      '2026-05-12T00:00:00.000Z',
    );
    expect(batch.records).toHaveLength(1);
    expect(batch.records[0]).toMatchObject({
      date: '2026-05-11',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 4,
      memo: undefined,
    });
    expect(batch.records[0].naps).toEqual([
      expect.objectContaining({
        startTime: '13:00',
        endTime: '13:30',
        duration: 30,
        note: '午睡',
      }),
    ]);
  });

  it('HLTHSTAT-4: treats unquoted mid-field quotes literally without swallowing subsequent rows', () => {
    const csv = [
      '日期,入睡时间,起床时间,睡眠质量,备注',
      '2026-05-01,23:00,07:00,4,看27"显示器太晚',
      '2026-05-02,23:10,07:10,5,看27"和32"双屏后早睡',
      '2026-05-03,22:50,06:50,4,正常作息',
    ].join('\n');

    const table = parseCsvTable(csv);
    expect(table.warnings).toEqual([]);
    expect(table.rows).toHaveLength(3);
    expect(table.rows[0]['备注']).toBe('看27"显示器太晚');
    expect(table.rows[1]['备注']).toBe('看27"和32"双屏后早睡');
    expect(table.rows[2]['备注']).toBe('正常作息');

    const drafts = parseMappedSleepCsv(table, {
      date: '日期',
      bedTime: '入睡时间',
      wakeTime: '起床时间',
      quality: '睡眠质量',
      memo: '备注',
    });
    expect(drafts).toHaveLength(3);
    expect(drafts.map((item) => item.date)).toEqual(['2026-05-01', '2026-05-02', '2026-05-03']);
  });

  it('HLTHSTAT-4: recovers subsequent rows and emits a warning on unclosed opening quotes', () => {
    const eofUnclosedCsv = [
      '日期,入睡时间,起床时间,睡眠质量,备注',
      '2026-05-01,23:00,07:00,4,"忘记闭合引号',
      '2026-05-02,23:15,07:15,5,正常记录A',
      '2026-05-03,22:45,06:45,4,正常记录B',
    ].join('\n');

    const table1 = parseCsvTable(eofUnclosedCsv);
    expect(table1.warnings?.length).toBeGreaterThan(0);
    expect(table1.warnings?.[0]).toContain('第 2 行');
    expect(table1.rows).toHaveLength(3);
    expect(table1.rows[1]['日期']).toBe('2026-05-02');
    expect(table1.rows[1]['备注']).toBe('正常记录A');
    expect(table1.rows[2]['日期']).toBe('2026-05-03');

    const unclosedBeforeQuotedCsv = [
      '日期,入睡时间,起床时间,睡眠质量,备注',
      '2026-05-01,23:00,07:00,4,"忘记闭合引号',
      '2026-05-02,23:15,07:15,5,"正常带逗号,备注"',
    ].join('\n');

    const table2 = parseCsvTable(unclosedBeforeQuotedCsv);
    expect(table2.warnings?.length).toBeGreaterThan(0);
    expect(table2.warnings?.[0]).toContain('第 2 行');
    expect(table2.rows).toHaveLength(2);
    expect(table2.rows[1]['日期']).toBe('2026-05-02');
    expect(table2.rows[1]['备注']).toBe('正常带逗号,备注');
  });

  it('T11-02: decodes UTF-8, BOM, and GB18030 Chinese Excel/watch CSV buffers without mojibake', () => {
    const utf8Text = '日期,入睡时间,起床时间,备注\n2026-05-09,23:20,06:50,深睡';
    const utf8Buf = new TextEncoder().encode(utf8Text).buffer;
    expect(decodeCsvBuffer(utf8Buf)).toEqual({ text: utf8Text, encoding: 'utf-8' });

    // 构造 GB18030 / GBK 字节流："日期,入睡时间,起床时间,备注\n2026-05-09,23:20,06:50,早睡"
    const gbkBytes = new Uint8Array([
      0xc8, 0xd5, 0xc6, 0xda, 0x2c, // 日期,
      0xc8, 0xeb, 0xcb, 0xaf, 0xca, 0xb1, 0xbc, 0xe4, 0x2c, // 入睡时间,
      0xc6, 0xf0, 0xb4, 0xb2, 0xca, 0xb1, 0xbc, 0xe4, 0x2c, // 起床时间,
      0xb1, 0xb8, 0xd7, 0xa2, 0x0a, // 备注\n
      0x32, 0x30, 0x32, 0x36, 0x2d, 0x30, 0x35, 0x2d, 0x30, 0x39, 0x2c, // 2026-05-09,
      0x32, 0x33, 0x3a, 0x32, 0x30, 0x2c, // 23:20,
      0x30, 0x36, 0x3a, 0x35, 0x30, 0x2c, // 06:50,
      0xd4, 0xe7, 0xcb, 0xaf, // 早睡
    ]);
    const decodedGbk = decodeCsvBuffer(gbkBytes.buffer);
    expect(decodedGbk.encoding).toBe('gb18030');
    expect(decodedGbk.text).toBe('日期,入睡时间,起床时间,备注\n2026-05-09,23:20,06:50,早睡');

    const table = parseCsvTable(decodedGbk.text);
    const parsed = parseVendorSleepCsvWithStats('huawei', table);
    expect(parsed?.drafts).toHaveLength(1);
    expect(parsed?.drafts[0]).toMatchObject({
      date: '2026-05-09',
      bedTime: '23:20',
      wakeTime: '06:50',
      memo: '早睡',
    });
  });

  it('T11-03: handles leading whitespace before quoted CSV fields, parses ms/offset datetimes, tracks skipped counts, and clamps awakenings', () => {
    const csv = [
      '日期,入睡时间,起床时间,夜醒次数,备注',
      '2026-05-09, 2026-05-09 23:20:00.000, 2026-05-10 07:05:00+08:00, 99, "梦多, 早醒"',
      '2026-02-30, 23:00, 07:00, 1, 无效日期',
      '2026-05-10, 23:00, 23:00, 0, 同刻零时长',
      '2099-01-01, 23:00, 07:00, 0, 未来日期',
    ].join('\n');

    const table = parseCsvTable(csv);
    expect(table.rows[0]['备注']).toBe('梦多, 早醒');

    const parsed = parseMappedSleepCsvWithStats(table, {
      date: '日期',
      bedTime: '入睡时间',
      wakeTime: '起床时间',
      nightAwakenings: '夜醒次数',
      memo: '备注',
    });

    expect(parsed.drafts).toHaveLength(1);
    expect(parsed.drafts[0]).toMatchObject({
      date: '2026-05-09',
      bedTime: '23:20',
      nightAwakenings: MAX_SLEEP_NIGHT_AWAKENINGS,
      memo: '梦多, 早醒',
    });
    expect(parsed.skippedCount).toBe(3);
    expect(parsed.invalidRowCount).toBe(1);
    expect(parsed.zeroDurationCount).toBe(1);
    expect(parsed.futureRowCount).toBe(1);
    expect(parsed.skippedRowNumbers).toEqual([3, 4, 5]);
    expect(parsed.warnings[0]).toContain('已过滤 3 行');
  });

  it('AUD-065: mergeSleepImportBatch creates daytime nap-only records, supplements manual nap-only night sleep, ignores legacy nightAwakenings=25, and stays idempotent on repeat', () => {
    const existing: SleepRecord[] = [
      {
        id: 'manual-nap-only',
        date: '2026-05-11',
        bedTime: '',
        wakeTime: '',
        duration: 0,
        quality: 3,
        tags: [],
        source: 'manual',
        naps: [{ id: 'n-manual', startTime: '12:50', endTime: '13:20', duration: 30, source: 'manual' }],
        createdAt: '2026-05-11T05:00:00.000Z',
        updatedAt: '2026-05-11T05:30:00.000Z',
        deletedAt: null,
      },
      {
        id: 'legacy-25',
        date: '2026-05-12',
        bedTime: '23:00',
        wakeTime: '07:00',
        duration: 480,
        quality: 4,
        nightAwakenings: 25,
        tags: [],
        source: 'manual',
        createdAt: '2026-05-12T00:00:00.000Z',
        updatedAt: '2026-05-12T07:00:00.000Z',
        deletedAt: null,
      },
    ];

    const first = mergeSleepImportBatch(
      existing,
      [
        { date: '2026-05-10', bedTime: '13:30', wakeTime: '14:15', source: 'import-xiaomi' },
        { date: '2026-05-10', bedTime: '16:10', wakeTime: '16:40', source: 'import-xiaomi' },
        { date: '2026-05-11', bedTime: '23:30', wakeTime: '07:00', source: 'import-xiaomi' },
        { date: '2026-05-12', bedTime: '23:15', wakeTime: '06:45', source: 'import-xiaomi' },
      ],
      '2026-05-13T08:00:00.000Z',
    );

    expect(first.result.created).toBe(1);
    expect(first.result.updated).toBe(1);
    expect(first.result.skipped).toBe(1);
    expect(first.result.conflicts.map((c) => c.date)).toEqual(['2026-05-11']);

    const napOnly = first.records.find((r) => r.date === '2026-05-10')!;
    expect(napOnly.bedTime).toBe('');
    expect(napOnly.wakeTime).toBe('');
    expect(napOnly.duration).toBe(0);
    expect(napOnly.naps).toHaveLength(2);

    // 重复导入非手动记录：同时含夜间与午睡 -> skipped 且保留原 updatedAt 和 nap ID
    const withNightAndNap = mergeSleepImportBatch(
      first.records,
      [
        { date: '2026-05-13', bedTime: '23:00', wakeTime: '07:00', source: 'import-xiaomi' },
        { date: '2026-05-13', bedTime: '13:00', wakeTime: '13:30', source: 'import-xiaomi' },
      ],
      '2026-05-14T08:00:00.000Z',
    );
    const createdDay13 = withNightAndNap.records.find((r) => r.date === '2026-05-13')!;
    const day13UpdatedAt = createdDay13.updatedAt;
    const day13NapId = createdDay13.naps![0]!.id;

    const repeatDay13 = mergeSleepImportBatch(
      withNightAndNap.records,
      [
        { date: '2026-05-13', bedTime: '23:00', wakeTime: '07:00', source: 'import-xiaomi' },
        { date: '2026-05-13', bedTime: '13:00', wakeTime: '13:30', source: 'import-xiaomi' },
      ],
      '2026-05-14T09:00:00.000Z',
    );
    expect(repeatDay13.result.skipped).toBe(1);
    expect(repeatDay13.result.updated).toBe(0);
    expect(repeatDay13.records).toHaveLength(0);
    const day13After = withNightAndNap.records.find((r) => r.date === '2026-05-13')!;
    expect(day13After.updatedAt).toBe(day13UpdatedAt);
    expect(day13After.naps![0]!.id).toBe(day13NapId);
  });

  it('LM-069 / LM-070 / LM-071 / LM-076: re-clamps latency, deduplicates headers, enforces caps/sanitization, and preserves other-source naps', () => {
    // LM-070: duplicate headers collision ("日期,日期 (2),日期" -> 3 unique columns)
    const dupHeaders = parseCsvTable(['日期,日期 (2),日期', '2026-05-01,2026-05-02,2026-05-03'].join('\n'));
    expect(dupHeaders.headers).toEqual(['日期', '日期 (2)', '日期 (3)']);

    // LM-071: row cap warning above MAX_SLEEP_CSV_ROWS
    const hugeLines = ['date,bedTime,wakeTime'];
    for (let i = 0; i < MAX_SLEEP_CSV_ROWS + 5; i += 1) {
      hugeLines.push('2026-05-01,23:00,07:00');
    }
    const hugeTable = parseCsvTable(hugeLines.join('\n'));
    expect(hugeTable.rows).toHaveLength(MAX_SLEEP_CSV_ROWS);
    expect((hugeTable.warnings ?? []).some((w) => w.includes(String(MAX_SLEEP_CSV_ROWS)))).toBe(true);

    // LM-071: memo control/bidi stripping & 200-char cap + nap cap at MAX_SLEEP_NAPS_PER_DAY
    const dirtyMemo = `睡前\u0000\u202E阅读${'A'.repeat(250)}`;
    const napDrafts = Array.from({ length: MAX_SLEEP_NAPS_PER_DAY + 4 }, (_, idx) => {
      const startHour = 10 + Math.floor(idx / 2);
      const startMin = (idx % 2) * 30;
      const endMin = startMin + 20;
      return {
        date: '2026-05-20',
        bedTime: `${String(startHour).padStart(2, '0')}:${String(startMin).padStart(2, '0')}`,
        wakeTime: `${String(startHour).padStart(2, '0')}:${String(endMin).padStart(2, '0')}`,
        memo: dirtyMemo,
        source: 'import-xiaomi' as const,
      };
    });
    const cappedBatch = mergeSleepImportBatch(
      [],
      [
        { date: '2026-05-20', bedTime: '23:00', wakeTime: '07:00', memo: dirtyMemo, source: 'import-xiaomi' },
        ...napDrafts,
      ],
      '2026-05-21T08:00:00.000Z',
    );
    expect(cappedBatch.records[0].memo).toHaveLength(200);
    expect(cappedBatch.records[0].memo?.includes('\u0000')).toBe(false);
    expect(cappedBatch.records[0].memo?.includes('\u202E')).toBe(false);
    expect(cappedBatch.records[0].naps).toHaveLength(MAX_SLEEP_NAPS_PER_DAY);

    // LM-069: supplementing manual nap-only record with night sleep re-clamps oversized latency
    const manualNapOnly: SleepRecord = {
      id: 'manual-nap-only',
      date: '2026-05-21',
      bedTime: '',
      wakeTime: '',
      duration: 0,
      quality: 4,
      tags: [],
      sleepLatencyMinutes: 600,
      naps: [{ id: 'mn1', startTime: '13:00', endTime: '13:30', duration: 30, source: 'manual' }],
      source: 'manual',
      createdAt: '2026-05-21T08:00:00.000Z',
      updatedAt: '2026-05-21T08:00:00.000Z',
      deletedAt: null,
    };
    const supplemented = mergeSleepImportBatch(
      [manualNapOnly],
      [{ date: '2026-05-21', bedTime: '01:00', wakeTime: '05:00', source: 'import-xiaomi' }],
      '2026-05-21T09:00:00.000Z',
    );
    expect(supplemented.records[0].duration).toBe(240);
    expect(supplemented.records[0].sleepLatencyMinutes).toBeLessThan(240);

    // LM-076 (Q10): re-importing import-xiaomi preserves import-huawei naps and deduplicates identical windows
    const existingMixed: SleepRecord = {
      id: 'mixed-day',
      date: '2026-05-22',
      bedTime: '23:00',
      wakeTime: '07:00',
      duration: 480,
      quality: 4,
      tags: [],
      source: 'import-xiaomi',
      naps: [
        { id: 'huawei-nap', startTime: '13:00', endTime: '13:30', duration: 30, source: 'import-huawei' },
        { id: 'xiaomi-old-nap', startTime: '15:00', endTime: '15:30', duration: 30, source: 'import-xiaomi' },
      ],
      createdAt: '2026-05-22T08:00:00.000Z',
      updatedAt: '2026-05-22T08:00:00.000Z',
      deletedAt: null,
    };
    const reimported = mergeSleepImportBatch(
      [existingMixed],
      [
        { date: '2026-05-22', bedTime: '23:10', wakeTime: '07:10', source: 'import-xiaomi' },
        { date: '2026-05-22', bedTime: '13:00', wakeTime: '13:30', source: 'import-xiaomi' },
        { date: '2026-05-22', bedTime: '16:00', wakeTime: '16:25', source: 'import-xiaomi' },
      ],
      '2026-05-22T09:00:00.000Z',
    );
    expect(reimported.records[0].naps?.map((n) => n.id)).toContain('huawei-nap');
    expect(reimported.records[0].naps?.filter((n) => n.startTime === '13:00' && n.endTime === '13:30')).toHaveLength(1);
    expect(reimported.records[0].naps?.some((n) => n.startTime === '16:00' && n.endTime === '16:25')).toBe(true);
    expect(reimported.records[0].naps?.some((n) => n.id === 'xiaomi-old-nap')).toBe(false);
  });

  it('TM-22: rejects inverted or >24h full-timestamp rows, normalizes 24:00 to 00:00, and extracts wake-up date when date column is blank', () => {
    const csv = [
      'date,bedTime,wakeTime',
      '2026-05-08,2026-05-08 14:00:00,2026-05-08 13:30:00',
      '2026-05-08,2026-05-08 23:00:00,2026-05-10 07:00:00',
      '2026-05-08,2026-05-07 23:00:00,2026-05-08 07:00:00',
      '2026-05-09,24:00,07:00',
      '2026-05-10,23:00,24:00',
      ',2026-05-10 23:30:00,2026-05-11 07:15:00',
    ].join('\n');

    const table = parseCsvTable(csv);
    const parsed = parseMappedSleepCsvWithStats(table, {
      date: 'date',
      bedTime: 'bedTime',
      wakeTime: 'wakeTime',
    });

    expect(parsed.invalidRowCount).toBe(2);
    expect(parsed.skippedRowNumbers).toEqual([2, 3]);
    expect(parsed.drafts).toEqual([
      expect.objectContaining({ date: '2026-05-08', bedTime: '23:00', wakeTime: '07:00' }),
      expect.objectContaining({ date: '2026-05-09', bedTime: '00:00', wakeTime: '07:00' }),
      expect.objectContaining({ date: '2026-05-10', bedTime: '23:00', wakeTime: '00:00' }),
      expect.objectContaining({ date: '2026-05-11', bedTime: '23:30', wakeTime: '07:15' }),
    ]);

    const batch = mergeSleepImportBatch([], parsed.drafts, '2026-05-12T00:00:00.000Z');
    const may8 = batch.records.find((r) => r.date === '2026-05-08');
    expect(may8).toMatchObject({ bedTime: '23:00', wakeTime: '07:00', duration: 480 });
    expect(batch.records.find((r) => r.date === '2026-05-11')).toMatchObject({
      bedTime: '23:30',
      wakeTime: '07:15',
      duration: 465,
    });
  });

  it('TM-22: parses vendor CSV without a date column when wakeTime contains full timestamps', () => {
    const csv = [
      '入睡时间,起床时间',
      '2026-05-10 23:20:00,2026-05-11 07:00:00',
    ].join('\n');
    const table = parseCsvTable(csv);
    const parsed = parseVendorSleepCsvWithStats('huawei', table);
    expect(parsed?.drafts).toEqual([
      expect.objectContaining({
        date: '2026-05-11',
        bedTime: '23:20',
        wakeTime: '07:00',
        source: 'import-huawei',
      }),
    ]);
  });
});

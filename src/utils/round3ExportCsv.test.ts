import { afterEach, describe, expect, it, vi } from 'vitest';
import { extractMarkdownImageSources } from './markdownUtils';
import {
  localMediaSourceToFilePath,
  resolveLocalMediaDisplayUrl,
} from './urlUtils';
import { mergeSleepImportBatch, parseCsvTable, parseMappedSleepCsv } from '../services/sleepImport';
import { captureElementToPngDataUrl, ExportTooLargeError } from './exportCapture';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('round3 Slice C: export, media URLs & sleep CSV hardening', () => {
  it('X-06 & X-10 & RC-03: encodes parentheses, parses balanced Markdown images, and blocks UNC network paths', () => {
    const encoded = resolveLocalMediaDisplayUrl('C:\\pics\\cat (1).png');
    expect(encoded).toContain('%281%29');

    expect(localMediaSourceToFilePath('\\\\nas\\share\\photo (2).png')).toBeNull();
    expect(localMediaSourceToFilePath('lifemanager-file://__unc__/nas/share/photo%20%282%29.png')).toBeNull();
    expect(localMediaSourceToFilePath('file://nas/share/photo%20(2).png')).toBeNull();

    const markdown = [
      '![a](https://example.com/a(1).png "title here")',
      '![b](<C:\\pics\\my image (2).png>)',
      '![c](lifemanager-file:///Users/alice/pic%20(3).png)',
    ].join('\n');
    expect(extractMarkdownImageSources(markdown)).toEqual([
      'https://example.com/a(1).png',
      'C:\\pics\\my image (2).png',
      'lifemanager-file:///Users/alice/pic%20(3).png',
    ]);
  });

  it('X-04 & X-12: rejects empty data:, canvas exports and restores html/body inline styles on failure', async () => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'scrollHeight', { value: 200 });
    el.getBoundingClientRect = () => ({ width: 400, height: 200, top: 0, left: 0, right: 400, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
    document.body.appendChild(el);
    document.body.style.setProperty('background-color', 'rgb(10, 20, 30)');

    vi.doMock('html2canvas', () => ({
      default: vi.fn(async () => ({
        width: 400,
        height: 200,
        toDataURL: () => 'data:,',
      })),
    }));

    try {
      await expect(captureElementToPngDataUrl(el, { frameCount: 1 })).rejects.toBeInstanceOf(ExportTooLargeError);
      expect(document.body.style.getPropertyValue('background-color')).toBe('rgb(10, 20, 30)');
      expect(document.body.style.getPropertyValue('transition')).toBe('');
    } finally {
      el.remove();
      document.body.style.removeProperty('background-color');
      vi.doUnmock('html2canvas');
    }
  });

  it('X-09: parses RFC 4180 multiline quoted fields, CR line endings, and duplicate/empty headers', () => {
    const csv = 'date,bedTime,wakeTime,memo,memo,\r2026-03-01,23:00,07:00,"line 1\n""quoted"" line 2",extra,ignored\r2026-03-02,22:30,06:30,"ok",x,y';
    const table = parseCsvTable(csv);
    expect(table.headers).toEqual(['date', 'bedTime', 'wakeTime', 'memo', 'memo (2)', '列6']);
    expect(table.rows).toHaveLength(2);
    expect(table.rows[0].memo).toBe('line 1\n"quoted" line 2');
    expect(table.rows[0]['memo (2)']).toBe('extra');
  });

  it('X-13: skips invalid/out-of-range dates and clamps sleepLatencyMinutes on both merge branches', () => {
    const table = parseCsvTable([
      'date,bedTime,wakeTime,latency',
      '1999-12-31,23:00,07:00,10',
      '2099-01-01,23:00,07:00,10',
      '2026-03-05,23:00,07:00,20',
    ].join('\n'));
    const drafts = parseMappedSleepCsv(table, {
      date: 'date',
      bedTime: 'bedTime',
      wakeTime: 'wakeTime',
      sleepLatencyMinutes: 'latency',
    });
    expect(drafts).toHaveLength(1);
    expect(drafts[0].date).toBe('2026-03-05');

    const batch = mergeSleepImportBatch(
      [
        {
          id: 'manual-1',
          date: '2026-03-05',
          bedTime: '01:00',
          wakeTime: '02:00',
          duration: 60,
          quality: 4,
          tags: [],
          sleepLatencyMinutes: 120,
          naps: [],
          source: 'manual',
          createdAt: '2026-03-05T08:00:00.000Z',
          updatedAt: '2026-03-05T08:00:00.000Z',
          deletedAt: null,
        },
        {
          id: 'imp-1',
          date: '2026-03-06',
          bedTime: '23:00',
          wakeTime: '07:00',
          duration: 480,
          quality: 3,
          tags: [],
          sleepLatencyMinutes: 300,
          naps: [],
          source: 'import-huawei',
          createdAt: '2026-03-06T08:00:00.000Z',
          updatedAt: '2026-03-06T08:00:00.000Z',
          deletedAt: null,
        },
      ],
      [
        { date: '2026-03-05', bedTime: '23:00', wakeTime: '07:00', sleepLatencyMinutes: 20, source: 'import-huawei' },
        { date: '2026-03-06', bedTime: '01:00', wakeTime: '02:00', source: 'import-huawei' },
        { date: '2026-02-30', bedTime: '23:00', wakeTime: '07:00', source: 'import-huawei' },
      ],
      '2026-03-10T10:00:00.000Z',
    );

    const manualMerged = batch.records.find((r) => r.id === 'manual-1');
    const importMerged = batch.records.find((r) => r.id === 'imp-1');
    expect(manualMerged?.sleepLatencyMinutes).toBe(120);
    expect(importMerged?.sleepLatencyMinutes).toBe(59);
    expect(batch.result.skipped).toBe(1);
  });
});

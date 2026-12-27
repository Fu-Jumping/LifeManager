import { describe, expect, it } from 'vitest';
import type { ReflectionLetter } from '../types';
import { resolveWeeklyReflectionExportSummary } from './weeklyReflectionExport';

const makeLetter = (overrides: Partial<ReflectionLetter> = {}): ReflectionLetter => ({
  id: 'letter-1',
  weekStart: '2026-12-14',
  weekEnd: '2026-12-20',
  generatedAt: '2026-12-20T20:00:00.000Z',
  observations: [
    {
      dimension: 'focus',
      dataStatus: 'sufficient',
      text: '本周上午专注密度最高。',
      evidence: ['共完成 12 小时专注', '周三峰值 3 小时'],
    },
  ],
  suggestedAction: {
    title: '每天早上先做 1 轮番茄钟',
    status: 'confirmed',
    confirmedTaskId: 'task-1',
  },
  encouragement: '稳步推进就是最好的节奏。',
  privacyLevel: 'S1-local',
  derivedFrom: ['focusLogs'],
  createdAt: '2026-12-20T20:00:00.000Z',
  updatedAt: '2026-12-20T20:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

describe('resolveWeeklyReflectionExportSummary', () => {
  it('returns undefined when no letters match or all matched letters are soft-deleted', () => {
    expect(resolveWeeklyReflectionExportSummary(undefined, '2026-12-14', '2026-12-20')).toBeUndefined();
    expect(resolveWeeklyReflectionExportSummary([], '2026-12-14', '2026-12-20')).toBeUndefined();
    expect(
      resolveWeeklyReflectionExportSummary(
        [
          makeLetter({ deletedAt: '2026-12-21T00:00:00.000Z' }),
          makeLetter({ id: 'other-week', weekStart: '2026-12-01', weekEnd: '2026-12-07' }),
        ],
        '2026-12-14',
        '2026-12-20',
      ),
    ).toBeUndefined();
  });

  it('prefers exact week match and newest timestamp, mapping fields to WeeklyAiReflectionSummary', () => {
    const overlappingNewer = makeLetter({
      id: 'overlap-newer',
      weekStart: '2026-12-13',
      weekEnd: '2026-12-19',
      generatedAt: '2026-12-21T10:00:00.000Z',
      observations: [{ dimension: 'sleep', dataStatus: 'limited', text: '重叠周', evidence: [] }],
    });
    const exactOlder = makeLetter({
      id: 'exact-older',
      generatedAt: '2026-12-20T18:00:00.000Z',
      observations: [{ dimension: 'task', dataStatus: 'sufficient', text: '较早的精确匹配', evidence: [] }],
    });
    const exactLatest = makeLetter({
      id: 'exact-latest',
      generatedAt: '2026-12-20T22:00:00.000Z',
    });

    const summary = resolveWeeklyReflectionExportSummary(
      [overlappingNewer, exactOlder, exactLatest],
      '2026-12-14',
      '2026-12-20',
    );
    expect(summary).toEqual({
      observations: [
        {
          dimension: '专注',
          status: '数据充足',
          text: '本周上午专注密度最高。',
          evidence: '共完成 12 小时专注；周三峰值 3 小时',
        },
      ],
      action: '每天早上先做 1 轮番茄钟',
      actionAccepted: true,
      encouragement: '稳步推进就是最好的节奏。',
    });
  });

  it('falls back to latest overlapping letter and maps rewritten/rejected actions accurately', () => {
    const rewritten = resolveWeeklyReflectionExportSummary(
      [
        makeLetter({
          weekStart: '2026-12-13',
          weekEnd: '2026-12-19',
          suggestedAction: {
            title: '原建议',
            rewrittenTitle: '改写后的行动',
            status: 'rewritten',
          },
        }),
      ],
      '2026-12-14',
      '2026-12-20',
    );
    expect(rewritten?.action).toBe('改写后的行动');
    expect(rewritten?.actionAccepted).toBe(true);

    const rejected = resolveWeeklyReflectionExportSummary(
      [
        makeLetter({
          suggestedAction: {
            title: '已拒绝行动',
            status: 'rejected',
          },
        }),
      ],
      '2026-12-14',
      '2026-12-20',
    );
    expect(rejected?.action).toBeUndefined();
    expect(rejected?.actionAccepted).toBeUndefined();
  });
});

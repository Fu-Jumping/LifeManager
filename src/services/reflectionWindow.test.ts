// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { ReflectionLetter } from '../types';
import {
  findPreviousReflectionLetter,
  resolveCalendarReflectionAnchor,
  resolveReflectionWindow,
} from './reflectionWindow';

const createLetter = (overrides: Partial<ReflectionLetter> = {}): ReflectionLetter => ({
  id: 'letter-1',
  weekStart: '2026-03-02',
  weekEnd: '2026-03-08',
  generatedAt: '2026-03-08T20:00:00.000Z',
  observations: [],
  suggestedAction: { title: '行动', status: 'suggested' },
  encouragement: '加油',
  privacyLevel: 'S1-local',
  derivedFrom: [],
  createdAt: '2026-03-08T20:00:00.000Z',
  updatedAt: '2026-03-08T20:00:00.000Z',
  deletedAt: null,
  ...overrides,
});

describe('resolveReflectionWindow', () => {
  it('returns a rolling 7-day window ending at the anchor (inclusive)', () => {
    expect(resolveReflectionWindow('2026-03-15')).toEqual({
      weekStart: '2026-03-09',
      weekEnd: '2026-03-15',
    });
  });

  it('keeps the window correct across month and year boundaries', () => {
    expect(resolveReflectionWindow('2026-03-01')).toEqual({
      weekStart: '2026-02-23',
      weekEnd: '2026-03-01',
    });
    expect(resolveReflectionWindow('2026-01-01')).toEqual({
      weekStart: '2025-12-26',
      weekEnd: '2026-01-01',
    });
  });

  it('CAL-10: falls back safely on invalid anchor dates instead of producing Invalid Date', () => {
    const invalidWindow = resolveReflectionWindow('2026-02-31');
    expect(invalidWindow.weekStart).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(invalidWindow.weekEnd).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(invalidWindow.weekStart).not.toContain('Invalid');
    expect(invalidWindow.weekEnd).not.toContain('Invalid');

    expect(resolveCalendarReflectionAnchor('2026-02-31', '2026-03-15')).toBe('2026-03-15');
    expect(resolveCalendarReflectionAnchor('bad', 'bad')).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

describe('resolveCalendarReflectionAnchor', () => {
  it('anchors a past viewed week to its Sunday (natural week alignment)', () => {
    expect(resolveCalendarReflectionAnchor('2026-03-08', '2026-03-15')).toBe('2026-03-08');
  });

  it('anchors the current week to today (rolling window)', () => {
    expect(resolveCalendarReflectionAnchor('2026-03-15', '2026-03-11')).toBe('2026-03-11');
  });
});

describe('findPreviousReflectionLetter', () => {
  it('picks the latest active letter whose window ends before the current window start', () => {
    const letters = [
      createLetter({ id: 'letter-old', weekStart: '2026-02-16', weekEnd: '2026-02-22' }),
      createLetter({ id: 'letter-prev', weekStart: '2026-02-23', weekEnd: '2026-03-01' }),
    ];

    expect(findPreviousReflectionLetter(letters, '2026-03-09')?.id).toBe('letter-prev');
  });

  it('excludes letters whose window overlaps the current window (rolling cadence)', () => {
    const letters = [
      // 两天前生成的信，窗口 03-03 ~ 03-10 与当前窗口 03-06 起点重叠 → 排除。
      createLetter({ id: 'letter-overlap', weekStart: '2026-03-03', weekEnd: '2026-03-10' }),
      createLetter({ id: 'letter-prev', weekStart: '2026-02-24', weekEnd: '2026-03-02' }),
    ];

    expect(findPreviousReflectionLetter(letters, '2026-03-06')?.id).toBe('letter-prev');
  });

  it('keeps legacy natural-week letters compatible as reconciliation targets', () => {
    const letters = [
      createLetter({ id: 'letter-legacy', weekStart: '2026-03-02', weekEnd: '2026-03-08' }),
    ];

    expect(findPreviousReflectionLetter(letters, '2026-03-09')?.id).toBe('letter-legacy');
  });

  it('ignores deleted letters and returns undefined when nothing qualifies', () => {
    const letters = [
      createLetter({ id: 'letter-deleted', deletedAt: '2026-03-09T00:00:00.000Z' }),
      createLetter({ id: 'letter-same-window', weekStart: '2026-03-09', weekEnd: '2026-03-15' }),
    ];

    expect(findPreviousReflectionLetter(letters, '2026-03-09')).toBeUndefined();
    expect(findPreviousReflectionLetter(undefined, '2026-03-09')).toBeUndefined();
  });

  it('ignores letters with invalid calendar dates or inverted ranges when looking up previous letter', () => {
    const letters = [
      createLetter({ id: 'letter-valid', weekStart: '2026-02-22', weekEnd: '2026-02-28' }),
      createLetter({ id: 'letter-invalid-feb', weekStart: '2026-02-25', weekEnd: '2026-02-31' }),
      createLetter({ id: 'letter-inverted', weekStart: '2026-03-05', weekEnd: '2026-03-01' }),
    ];

    expect(findPreviousReflectionLetter(letters, '2026-03-09')?.id).toBe('letter-valid');
    expect(findPreviousReflectionLetter(letters, '2026-02-31')).toBeUndefined();
  });
});

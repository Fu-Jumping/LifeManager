import { describe, expect, it, vi } from 'vitest';
import type { WeeklyReview } from '../types';
import { createWeeklyReviewCommands, findOverlappingWeeklyReviews } from './weeklyReviews';

describe('weekly review commands', () => {
  it('saves a full weekly review record when no active review exists for the week', async () => {
    const writeAll = vi.fn();
    const commands = createWeeklyReviewCommands({
      weeklyReviewRepository: {
        readAll: async () => [],
        writeAll: async (reviews) => {
          writeAll(reviews);
          return reviews;
        },
      },
      createId: () => 'review-new',
    });

    const result = await commands.saveWeeklyReview(
      {
        startDate: '2026-03-09',
        endDate: '2026-03-15',
        content: 'Shipped sync groundwork',
        nextWeekPlan: '- [03-16] Finish calendar sync',
        statsSnapshot: {
          totalFocusMinutes: 320,
          completedTasks: 6,
          completionRate: 75,
        },
      },
      '2026-03-15T12:00:00.000Z',
    );

    expect(writeAll).toHaveBeenCalledWith([
      {
        id: 'review-new',
        startDate: '2026-03-09',
        endDate: '2026-03-15',
        content: 'Shipped sync groundwork',
        nextWeekPlan: '- [03-16] Finish calendar sync',
        statsSnapshot: {
          totalFocusMinutes: 320,
          completedTasks: 6,
          completionRate: 75,
        },
        createdAt: '2026-03-15T12:00:00.000Z',
        updatedAt: '2026-03-15T12:00:00.000Z',
        deletedAt: null,
      },
    ]);
    expect(result.created).toBe(true);
    expect(result.review).toMatchObject({
      id: 'review-new',
      startDate: '2026-03-09',
      endDate: '2026-03-15',
      content: 'Shipped sync groundwork',
      nextWeekPlan: '- [03-16] Finish calendar sync',
      statsSnapshot: {
        totalFocusMinutes: 320,
        completedTasks: 6,
        completionRate: 75,
      },
      createdAt: '2026-03-15T12:00:00.000Z',
      updatedAt: '2026-03-15T12:00:00.000Z',
      deletedAt: null,
    });
  });

  it('reuses the same active record for the same week instead of creating a duplicate', async () => {
    const existingReview: WeeklyReview = {
      id: 'review-existing',
      startDate: '2026-03-09',
      endDate: '2026-03-15',
      content: 'Old content',
      nextWeekPlan: '- [03-16] Old plan',
      statsSnapshot: {
        totalFocusMinutes: 120,
        completedTasks: 2,
        completionRate: 40,
      },
      createdAt: '2026-03-15T08:00:00.000Z',
      updatedAt: '2026-03-15T08:00:00.000Z',
      deletedAt: null,
    };
    const writeAll = vi.fn();
    const commands = createWeeklyReviewCommands({
      weeklyReviewRepository: {
        readAll: async () => [existingReview],
        writeAll: async (reviews) => {
          writeAll(reviews);
          return reviews;
        },
      },
      createId: () => 'review-should-not-be-used',
    });

    const result = await commands.saveWeeklyReview(
      {
        startDate: '2026-03-09',
        endDate: '2026-03-15',
        content: 'Updated content',
        nextWeekPlan: '- [03-16] Updated plan',
        statsSnapshot: {
          totalFocusMinutes: 300,
          completedTasks: 5,
          completionRate: 80,
        },
      },
      '2026-03-15T18:00:00.000Z',
    );

    expect(writeAll).toHaveBeenCalledWith([
      {
        ...existingReview,
        content: 'Updated content',
        nextWeekPlan: '- [03-16] Updated plan',
        statsSnapshot: {
          totalFocusMinutes: 300,
          completedTasks: 5,
          completionRate: 80,
        },
        updatedAt: '2026-03-15T18:00:00.000Z',
        deletedAt: null,
      },
    ]);
    expect(result.created).toBe(false);
    expect(result.review.id).toBe('review-existing');
    expect(result.reviews).toHaveLength(1);
  });

  it('soft deletes a weekly review with tombstone metadata', async () => {
    const existingReview: WeeklyReview = {
      id: 'review-existing',
      startDate: '2026-03-09',
      endDate: '2026-03-15',
      content: 'Old content',
      nextWeekPlan: '- [03-16] Updated plan',
      statsSnapshot: {
        totalFocusMinutes: 300,
        completedTasks: 5,
        completionRate: 80,
      },
      createdAt: '2026-03-15T08:00:00.000Z',
      updatedAt: '2026-03-15T08:00:00.000Z',
      deletedAt: null,
    };
    const writeAll = vi.fn();
    const commands = createWeeklyReviewCommands({
      weeklyReviewRepository: {
        readAll: async () => [existingReview],
        writeAll: async (reviews) => {
          writeAll(reviews);
          return reviews;
        },
      },
    });

    const result = await commands.softDeleteWeeklyReview(
      'review-existing',
      '2026-03-15T19:00:00.000Z',
    );

    expect(writeAll).toHaveBeenCalledWith([
      {
        ...existingReview,
        updatedAt: '2026-03-15T19:00:00.000Z',
        deletedAt: '2026-03-15T19:00:00.000Z',
      },
    ]);
    expect(result.changed).toBe(true);
    expect(result.review).toEqual({
      ...existingReview,
      updatedAt: '2026-03-15T19:00:00.000Z',
      deletedAt: '2026-03-15T19:00:00.000Z',
    });
  });

  it('preserves the saved stats snapshot when a later save omits statsSnapshot', async () => {
    const existingReview: WeeklyReview = {
      id: 'review-existing',
      startDate: '2026-03-09',
      endDate: '2026-03-15',
      content: 'Initial content',
      nextWeekPlan: '- [03-16] Keep plan',
      statsSnapshot: {
        totalFocusMinutes: 240,
        completedTasks: 4,
        completionRate: 66,
      },
      createdAt: '2026-03-15T08:00:00.000Z',
      updatedAt: '2026-03-15T08:00:00.000Z',
      deletedAt: null,
    };
    const writeAll = vi.fn();
    const commands = createWeeklyReviewCommands({
      weeklyReviewRepository: {
        readAll: async () => [existingReview],
        writeAll: async (reviews) => {
          writeAll(reviews);
          return reviews;
        },
      },
    });

    const result = await commands.saveWeeklyReview(
      {
        startDate: '2026-03-09',
        endDate: '2026-03-15',
        content: 'Edited wording only',
      },
      '2026-03-15T20:00:00.000Z',
    );

    expect(writeAll).toHaveBeenCalledWith([
      {
        ...existingReview,
        content: 'Edited wording only',
        updatedAt: '2026-03-15T20:00:00.000Z',
        statsSnapshot: {
          totalFocusMinutes: 240,
          completedTasks: 4,
          completionRate: 66,
        },
      },
    ]);
    expect(result.review.statsSnapshot).toEqual({
      totalFocusMinutes: 240,
      completedTasks: 4,
      completionRate: 66,
    });
  });

  it('LM-085: rejects invalid date ranges and does not reuse a deleted review from a different week', async () => {
    const deletedOtherWeek: WeeklyReview = {
      id: 'review-other-week',
      startDate: '2026-03-02',
      endDate: '2026-03-08',
      content: 'Deleted old week',
      nextWeekPlan: '',
      statsSnapshot: { totalFocusMinutes: 0, completedTasks: 0, completionRate: 0 },
      createdAt: '2026-03-02T08:00:00.000Z',
      updatedAt: '2026-03-08T08:00:00.000Z',
      deletedAt: '2026-03-09T08:00:00.000Z',
    };
    let store: WeeklyReview[] = [deletedOtherWeek];
    const commands = createWeeklyReviewCommands({
      weeklyReviewRepository: {
        readAll: async () => store,
        writeAll: async (reviews) => {
          store = reviews;
          return reviews;
        },
      },
      createId: () => 'review-new-week',
    });

    await expect(
      commands.saveWeeklyReview({ startDate: '2026-03-15', endDate: '2026-03-09', content: 'bad range' }),
    ).rejects.toThrow();
    await expect(
      commands.saveWeeklyReview({ startDate: '2026-02-30', endDate: '2026-03-05', content: 'bad date' }),
    ).rejects.toThrow();

    const saved = await commands.saveWeeklyReview(
      {
        id: 'review-other-week',
        startDate: '2026-03-09',
        endDate: '2026-03-15',
        content: 'New week content',
      },
      '2026-03-15T10:00:00.000Z',
      { rejectIfDeleted: true },
    );
    expect(saved.created).toBe(true);
    expect(saved.review.id).toBe('review-new-week');
    expect(saved.review.deletedAt).toBeNull();
  });

  it('TM-49: finds overlapping active weekly reviews after switching startOfWeek while excluding exact matches and deleted items', () => {
    const reviews: WeeklyReview[] = [
      {
        id: 'exact',
        startDate: '2026-03-09',
        endDate: '2026-03-15',
        content: 'exact',
        createdAt: '2026-03-15T08:00:00.000Z',
        updatedAt: '2026-03-15T09:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'overlap-sunday-start',
        startDate: '2026-03-08',
        endDate: '2026-03-14',
        content: 'old sunday-start week',
        createdAt: '2026-03-14T08:00:00.000Z',
        updatedAt: '2026-03-14T10:00:00.000Z',
        deletedAt: null,
      },
      {
        id: 'overlap-deleted',
        startDate: '2026-03-08',
        endDate: '2026-03-14',
        content: 'deleted',
        createdAt: '2026-03-14T08:00:00.000Z',
        updatedAt: '2026-03-14T11:00:00.000Z',
        deletedAt: '2026-03-14T12:00:00.000Z',
      },
      {
        id: 'disjoint',
        startDate: '2026-03-01',
        endDate: '2026-03-07',
        content: 'previous week',
        createdAt: '2026-03-07T08:00:00.000Z',
        updatedAt: '2026-03-07T10:00:00.000Z',
        deletedAt: null,
      },
    ];

    const overlaps = findOverlappingWeeklyReviews(reviews, '2026-03-09', '2026-03-15');
    expect(overlaps.map((item) => item.id)).toEqual(['overlap-sunday-start']);
  });
});

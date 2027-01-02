import { v4 as uuidv4 } from 'uuid';
import type { WeeklyReview } from '../types';
import {
  weeklyReviewRepository,
  type WeeklyReviewRepository,
} from '../repositories/weeklyReviewRepository';
import { isDBGenerationConflictError } from '../services/db';
import { invalidateRawDbSnapshot } from '../services/dbSnapshot';
import { readCollectionGeneration } from '../repositories/appRepository';
import { enqueueCollectionOp } from '../utils/commandQueue';
import { isValidCalendarDate } from '../utils/logicalDate';

export interface SaveWeeklyReviewInput {
  id?: string;
  startDate: string;
  endDate: string;
  content: string;
  nextWeekPlan?: string;
  statsSnapshot?: WeeklyReview['statsSnapshot'];
}

export interface SaveWeeklyReviewResult {
  review: WeeklyReview;
  reviews: WeeklyReview[];
  created: boolean;
}

export interface SoftDeleteWeeklyReviewResult {
  changed: boolean;
  review?: WeeklyReview;
  reviews?: WeeklyReview[];
}

export interface WeeklyReviewCommands {
  saveWeeklyReview: (
    input: SaveWeeklyReviewInput,
    nowIso?: string,
    options?: { rejectIfDeleted?: boolean },
  ) => Promise<SaveWeeklyReviewResult>;
  softDeleteWeeklyReview: (
    reviewId: string,
    nowIso?: string,
  ) => Promise<SoftDeleteWeeklyReviewResult>;
}

interface WeeklyReviewCommandDeps {
  weeklyReviewRepository?: WeeklyReviewRepository;
  createId?: () => string;
}

const isSameWeekRange = (
  review: Pick<WeeklyReview, 'startDate' | 'endDate'>,
  input: Pick<SaveWeeklyReviewInput, 'startDate' | 'endDate'>,
) => review.startDate === input.startDate && review.endDate === input.endDate;

const isActiveReview = (review: WeeklyReview): boolean => !review.deletedAt;

/**
 * 查找与目标周期存在日期重叠、但起止边界不同的有效周回顾（常见于切换 startOfWeek 后）。
 */
export const findOverlappingWeeklyReviews = (
  reviews: readonly WeeklyReview[] | undefined,
  startDate: string,
  endDate: string,
): WeeklyReview[] => {
  if (!reviews?.length || !isValidCalendarDate(startDate) || !isValidCalendarDate(endDate)) {
    return [];
  }
  return reviews
    .filter((review) => (
      isActiveReview(review)
      && isValidCalendarDate(review.startDate)
      && isValidCalendarDate(review.endDate)
      && !(review.startDate === startDate && review.endDate === endDate)
      && review.endDate >= startDate
      && review.startDate <= endDate
    ))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
};

const resolveTargetReview = (
  reviews: WeeklyReview[],
  input: SaveWeeklyReviewInput,
): WeeklyReview | undefined => {
  const reviewById = input.id
    ? reviews.find((review) => review.id === input.id)
    : undefined;

  if (reviewById && isSameWeekRange(reviewById, input) && isActiveReview(reviewById)) {
    return reviewById;
  }

  const activeSameWeek = reviews.find(
    (review) => isActiveReview(review) && isSameWeekRange(review, input),
  );

  if (activeSameWeek) {
    return activeSameWeek;
  }
  return reviewById && isSameWeekRange(reviewById, input) ? reviewById : undefined;
};

export const createWeeklyReviewCommands = (
  deps: WeeklyReviewCommandDeps = {},
): WeeklyReviewCommands => {
  const repository = deps.weeklyReviewRepository ?? weeklyReviewRepository;
  const createId = deps.createId ?? uuidv4;

  return {
    saveWeeklyReview: (input, nowIso = new Date().toISOString(), options) =>
      enqueueCollectionOp('weeklyReviews', async () => {
        if (
          !isValidCalendarDate(input.startDate)
          || !isValidCalendarDate(input.endDate)
          || input.startDate > input.endDate
        ) {
          throw new Error('周回顾日期范围无效');
        }
        const canGuardGen = !deps.weeklyReviewRepository;
        for (let attempt = 0; attempt < (canGuardGen ? 3 : 1); attempt += 1) {
          if (canGuardGen) {
            invalidateRawDbSnapshot();
          }
          const expectedGen = canGuardGen ? await readCollectionGeneration('weeklyReviews') : undefined;
          const reviews = await repository.readAll();
          const deletedRequestedReview = options?.rejectIfDeleted && input.id
            ? reviews.find(
              (review) =>
                review.id === input.id
                && isSameWeekRange(review, input)
                && Boolean(review.deletedAt),
            )
            : undefined;
          if (deletedRequestedReview) {
            throw new Error('该周回顾已被删除');
          }
          const targetReview = resolveTargetReview(reviews, input);
          if (options?.rejectIfDeleted && targetReview?.deletedAt) {
            throw new Error('该周回顾已被删除');
          }
          const conflictingOtherWeekId = !targetReview && input.id
            ? reviews.some((review) => review.id === input.id && !isSameWeekRange(review, input))
            : false;
          const nextReview: WeeklyReview = {
            id: targetReview?.id ?? (conflictingOtherWeekId ? createId() : (input.id ?? createId())),
            startDate: input.startDate,
            endDate: input.endDate,
            content: input.content,
            nextWeekPlan:
              input.nextWeekPlan !== undefined
                ? input.nextWeekPlan
                : targetReview?.nextWeekPlan,
            statsSnapshot:
              input.statsSnapshot !== undefined
                ? input.statsSnapshot
                : targetReview?.statsSnapshot,
            createdAt: targetReview?.createdAt ?? nowIso,
            updatedAt: nowIso,
            deletedAt: null,
          };

          const activeSameWeekIds = new Set(
            reviews
              .filter(
                (review) =>
                  review.id !== nextReview.id &&
                  isActiveReview(review) &&
                  isSameWeekRange(review, input),
              )
              .map((review) => review.id),
          );

          const nextReviews = targetReview
            ? reviews.map((review) => {
                if (review.id === nextReview.id) {
                  return nextReview;
                }

                if (activeSameWeekIds.has(review.id)) {
                  return {
                    ...review,
                    updatedAt: nowIso,
                    deletedAt: nowIso,
                  };
                }

                return review;
              })
            : [
                ...reviews.map((review) =>
                  activeSameWeekIds.has(review.id)
                    ? {
                        ...review,
                        updatedAt: nowIso,
                        deletedAt: nowIso,
                      }
                    : review,
                ),
                nextReview,
              ];

          try {
            await (expectedGen !== undefined
              ? repository.writeAll(nextReviews, { expectedGeneration: expectedGen, conflictMode: 'reject' })
              : repository.writeAll(nextReviews));
            return {
              review: nextReview,
              reviews: nextReviews,
              created: !targetReview,
            };
          } catch (error) {
            if (canGuardGen && isDBGenerationConflictError(error) && attempt + 1 < 3) {
              continue;
            }
            throw error;
          }
        }
        throw new Error('保存周回顾冲突次数过多，请重试');
      }),
    softDeleteWeeklyReview: (reviewId, nowIso = new Date().toISOString()) =>
      enqueueCollectionOp('weeklyReviews', async () => {
        const canGuardGen = !deps.weeklyReviewRepository;
        for (let attempt = 0; attempt < (canGuardGen ? 3 : 1); attempt += 1) {
          if (canGuardGen) {
            invalidateRawDbSnapshot();
          }
          const expectedGen = canGuardGen ? await readCollectionGeneration('weeklyReviews') : undefined;
          const reviews = await repository.readAll();
          let changed = false;
          let deletedReview: WeeklyReview | undefined;

          const nextReviews = reviews.map((review) => {
            if (review.id !== reviewId) {
              return review;
            }

            deletedReview = review.deletedAt
              ? review
              : {
                  ...review,
                  updatedAt: nowIso,
                  deletedAt: nowIso,
                };
            changed = !review.deletedAt;
            return deletedReview;
          });

          if (!changed) {
            return {
              changed: false,
              review: deletedReview,
              reviews,
            };
          }

          try {
            await (expectedGen !== undefined
              ? repository.writeAll(nextReviews, { expectedGeneration: expectedGen, conflictMode: 'reject' })
              : repository.writeAll(nextReviews));
            return {
              changed: true,
              review: deletedReview,
              reviews: nextReviews,
            };
          } catch (error) {
            if (canGuardGen && isDBGenerationConflictError(error) && attempt + 1 < 3) {
              continue;
            }
            throw error;
          }
        }
        throw new Error('删除周回顾冲突次数过多，请重试');
      }),
  };
};

const defaultWeeklyReviewCommands = createWeeklyReviewCommands();

export const saveWeeklyReview = defaultWeeklyReviewCommands.saveWeeklyReview;
export const softDeleteWeeklyReview =
  defaultWeeklyReviewCommands.softDeleteWeeklyReview;

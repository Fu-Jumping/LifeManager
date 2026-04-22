import type { WeeklyReview } from '../types';
import { appRepository, type AppRepository } from './appRepository';

export interface WeeklyReviewRepository {
  readAll: () => Promise<WeeklyReview[]>;
  writeAll: (reviews: WeeklyReview[]) => Promise<WeeklyReview[]>;
}

export const createWeeklyReviewRepository = (
  deps: { appRepo?: AppRepository } = {},
): WeeklyReviewRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readAll: async () => appRepo.readCollection('weeklyReviews'),
    writeAll: async (reviews) => {
      await appRepo.writeCollection('weeklyReviews', reviews);
      return reviews;
    },
  };
};

export const weeklyReviewRepository = createWeeklyReviewRepository();

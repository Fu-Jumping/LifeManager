import type { WeeklyReview } from '../types';
import { appRepository, type AppRepository } from './appRepository';

import type { DBUpdateOptions } from '../types/electronApi';

export interface WeeklyReviewRepository {
  readAll: () => Promise<WeeklyReview[]>;
  writeAll: (reviews: WeeklyReview[], options?: DBUpdateOptions) => Promise<WeeklyReview[]>;
}

export const createWeeklyReviewRepository = (
  deps: { appRepo?: AppRepository } = {},
): WeeklyReviewRepository => {
  const appRepo = deps.appRepo ?? appRepository;

  return {
    readAll: async () => appRepo.readCollection('weeklyReviews'),
    writeAll: async (reviews, options) => {
      await (options !== undefined
        ? appRepo.writeCollection('weeklyReviews', reviews, options)
        : appRepo.writeCollection('weeklyReviews', reviews));
      return reviews;
    },
  };
};

export const weeklyReviewRepository = createWeeklyReviewRepository();

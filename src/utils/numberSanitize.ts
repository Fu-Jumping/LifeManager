export const toSafeFiniteNonNegative = (value: unknown, fallback = 0): number => {
  const safeFallback =
    typeof fallback === 'number' && Number.isFinite(fallback) && fallback >= 0
      ? (fallback === 0 ? 0 : fallback)
      : 0;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return safeFallback;
  }
  return value === 0 ? 0 : value;
};

export const toSafePositiveNumber = (value: unknown): number => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
};

export const sumSafePositive = (values: Iterable<unknown>): number => {
  let total = 0;
  for (const value of values) {
    total += toSafePositiveNumber(value);
  }
  return total;
};

export const sumSafeNonNegative = (values: Iterable<unknown>): number => {
  let total = 0;
  for (const value of values) {
    total += toSafeFiniteNonNegative(value);
  }
  return total;
};

export interface TaskCompletionSummaryInput {
  total: number;
  completed: number;
  skipped?: number;
}

export interface TaskCompletionStats {
  total: number;
  skipped: number;
  activeTotal: number;
  completed: number;
  pending: number;
  completionRate: number;
}

export const computeTaskCompletionStats = (
  summary: TaskCompletionSummaryInput,
): TaskCompletionStats => {
  const total = toSafeFiniteNonNegative(summary.total);
  const skipped = Math.min(total, toSafeFiniteNonNegative(summary.skipped));
  const activeTotal = Math.max(0, total - skipped);
  const completed = Math.min(activeTotal, toSafeFiniteNonNegative(summary.completed));
  const pending = Math.max(0, activeTotal - completed);
  const completionRate = activeTotal > 0 ? Math.round((completed / activeTotal) * 100) : 0;

  return {
    total,
    skipped,
    activeTotal,
    completed,
    pending,
    completionRate,
  };
};

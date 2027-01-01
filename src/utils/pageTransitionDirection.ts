export type PageTransitionDirection = 'forward' | 'backward' | 'neutral';

const normalizePageKey = (key: string): string => (key === '10' ? '9' : key);

export const resolvePageTransitionDirection = (
  previousKey: string | null | undefined,
  nextKey: string,
  orderedKeys: readonly string[],
): PageTransitionDirection => {
  if (!previousKey) {
    return 'neutral';
  }

  const prev = normalizePageKey(previousKey);
  const next = normalizePageKey(nextKey);
  if (prev === next) {
    return 'neutral';
  }

  const prevIndex = orderedKeys.indexOf(prev);
  const nextIndex = orderedKeys.indexOf(next);
  if (prevIndex < 0 || nextIndex < 0) {
    return 'neutral';
  }

  return nextIndex > prevIndex ? 'forward' : 'backward';
};

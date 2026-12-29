import { useMemo, useCallback, useState, useEffect } from 'react';
import {
  getAphorismCategories,
  getCoreSpirit,
  getDailyQuoteForSeed,
  parseDailyQuoteSeed,
} from '../shared/summaryAggregation/dailyQuote';
import { formatLogicalDate, normalizeDayStartHour } from '../utils/logicalDate';

export const useCoreSpirit = () => {
  return getCoreSpirit();
};

const getCurrentLogicalSeed = (dayStartHour: number): number => {
  const logicalDate = formatLogicalDate(undefined, dayStartHour);
  const parsed = parseDailyQuoteSeed(logicalDate);
  if (parsed !== null) {
    return parsed;
  }
  const today = new Date();
  return today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
};

export const useDailyQuote = (targetDate?: string, dayStartHour = 0) => {
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  const targetSeed = parseDailyQuoteSeed(targetDate);
  const [todaySeed, setTodaySeed] = useState(() => getCurrentLogicalSeed(normalizedHour));

  useEffect(() => {
    if (targetSeed !== null) return undefined;
    const syncSeed = () => {
      const currentSeed = getCurrentLogicalSeed(normalizedHour);
      setTodaySeed((prev) => (prev === currentSeed ? prev : currentSeed));
    };
    syncSeed();
    const timer = setInterval(syncSeed, 60000); // Check every minute
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        syncSeed();
      }
    };
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', syncSeed);
    }
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }
    const unsubscribePowerResume =
      typeof window !== 'undefined'
        ? window.electronAPI?.onPowerResume?.(syncSeed)
        : undefined;
    return () => {
      clearInterval(timer);
      unsubscribePowerResume?.();
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', syncSeed);
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [targetSeed, normalizedHour]);

  const dateSeed = targetSeed ?? todaySeed;

  return useMemo(() => getDailyQuoteForSeed(dateSeed), [dateSeed]);
};

export const useRandomQuote = (categories?: string[]) => {
  const getRandomQuote = useCallback(() => {
    const allCategories = getAphorismCategories();
    let targetCategories = categories;
    if (!targetCategories || targetCategories.length === 0) {
      targetCategories = Object.keys(allCategories);
    }

    const candidateQuotes: string[] = [];
    targetCategories.forEach((cat) => {
      const list = Object.prototype.hasOwnProperty.call(allCategories, cat)
        ? allCategories[cat]
        : undefined;
      if (Array.isArray(list)) {
        candidateQuotes.push(...list);
      }
    });

    if (candidateQuotes.length === 0) return getCoreSpirit();

    const index = Math.floor(Math.random() * candidateQuotes.length);
    return candidateQuotes[index] ?? getCoreSpirit();
  }, [categories]);

  const [quote, setQuote] = useState<string>(getRandomQuote());

  const refresh = useCallback(() => {
    setQuote(getRandomQuote());
  }, [getRandomQuote]);

  return { quote, refresh };
};

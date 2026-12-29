import { useMemo, useCallback, useState, useEffect } from 'react';
import aphorismsData from '../assets/data/aphorisms.json';
import { CORE_SPIRIT } from '../shared/coreSpirit';
import { formatLogicalDate, isValidCalendarDate, normalizeDayStartHour } from '../utils/logicalDate';

// Define the shape of the data
interface AphorismData {
  core: string;
  categories: Record<string, string[]>;
}

const data = aphorismsData as AphorismData;

export const useCoreSpirit = () => {
  return data.core || CORE_SPIRIT;
};

const parseDateSeed = (targetDate?: string): number | null => {
  if (typeof targetDate !== 'string') return null;
  const trimmed = targetDate.trim();
  if (!isValidCalendarDate(trimmed)) return null;
  const [year, month, day] = trimmed.split('-').map(Number);
  return year * 10000 + month * 100 + day;
};

const getCurrentLogicalSeed = (dayStartHour: number): number => {
  const logicalDate = formatLogicalDate(undefined, dayStartHour);
  const parsed = parseDateSeed(logicalDate);
  if (parsed !== null) {
    return parsed;
  }
  const today = new Date();
  return today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
};

export const useDailyQuote = (targetDate?: string, dayStartHour = 0) => {
  const normalizedHour = normalizeDayStartHour(dayStartHour);
  const targetSeed = parseDateSeed(targetDate);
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

  const quote = useMemo(() => {
    // Categories suitable for daily quote
    const dailyCategories = ['action', 'time', 'short', 'wisdom', 'minimalism', 'learning'];
    
    // Flatten all quotes from these categories
    let allQuotes: string[] = [];
    dailyCategories.forEach(cat => {
      if (data.categories[cat]) {
        allQuotes = [...allQuotes, ...data.categories[cat]];
      }
    });

    if (allQuotes.length === 0) return data.core;

    // Use dateSeed directly
    const seed = dateSeed;
    
    // Simple PRNG based on date
    const index = seed % allQuotes.length;
    return allQuotes[index];
  }, [dateSeed]);

  return quote;
};

export const useRandomQuote = (categories?: string[]) => {
  const getRandomQuote = useCallback(() => {
    let targetCategories = categories;
    if (!targetCategories || targetCategories.length === 0) {
      targetCategories = Object.keys(data.categories);
    }

    let candidateQuotes: string[] = [];
    targetCategories.forEach(cat => {
      if (data.categories[cat]) {
        candidateQuotes = [...candidateQuotes, ...data.categories[cat]];
      }
    });

    if (candidateQuotes.length === 0) return data.core;

    const index = Math.floor(Math.random() * candidateQuotes.length);
    return candidateQuotes[index];
  }, [categories]);

  // Initial state
  const [quote, setQuote] = useState<string>(getRandomQuote());

  const refresh = useCallback(() => {
    setQuote(getRandomQuote());
  }, [getRandomQuote]);

  return { quote, refresh };
};

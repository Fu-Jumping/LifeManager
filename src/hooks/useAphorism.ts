import { useMemo, useCallback, useState } from 'react';
import aphorismsData from '../assets/data/aphorisms.json';

// Define the shape of the data
interface AphorismData {
  core: string;
  categories: Record<string, string[]>;
}

const data = aphorismsData as AphorismData;

export const useCoreSpirit = () => {
  return data.core;
};

export const useDailyQuote = () => {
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

    // Use date as seed
    const today = new Date();
    const seed = today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
    
    // Simple PRNG based on date
    const index = seed % allQuotes.length;
    return allQuotes[index];
  }, []);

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

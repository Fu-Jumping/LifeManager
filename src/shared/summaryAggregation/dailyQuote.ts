import aphorismsData from '../../assets/data/aphorisms.json';
import { CORE_SPIRIT } from '../coreSpirit';
import { isValidCalendarDate } from '../../utils/logicalDate';

interface AphorismDataset {
  core: string;
  categories: Record<string, string[]>;
}

const dataset = aphorismsData as AphorismDataset;

const DAILY_QUOTE_CATEGORIES = ['action', 'time', 'short', 'wisdom', 'minimalism', 'learning'] as const;

const buildFlattenedDailyQuotes = (): readonly string[] => {
  const quotes: string[] = [];
  for (const category of DAILY_QUOTE_CATEGORIES) {
    const list = dataset.categories[category];
    if (Array.isArray(list)) {
      for (const quote of list) {
        if (typeof quote === 'string' && quote.length > 0) {
          quotes.push(quote);
        }
      }
    }
  }
  return quotes;
};

const DAILY_QUOTES: readonly string[] = buildFlattenedDailyQuotes();

export function getCoreSpirit(): string {
  return dataset.core || CORE_SPIRIT;
}

export function getAphorismCategories(): Record<string, string[]> {
  return dataset.categories;
}

export function parseDailyQuoteSeed(targetDate?: string): number | null {
  if (typeof targetDate !== 'string') {
    return null;
  }
  const trimmed = targetDate.trim();
  if (!isValidCalendarDate(trimmed)) {
    return null;
  }
  const [year, month, day] = trimmed.split('-').map(Number);
  return year * 10000 + month * 100 + day;
}

export function getDailyQuoteForSeed(seed: number): string {
  if (!Number.isFinite(seed) || DAILY_QUOTES.length === 0) {
    return getCoreSpirit();
  }
  const normalized = Math.abs(Math.trunc(seed));
  return DAILY_QUOTES[normalized % DAILY_QUOTES.length] ?? getCoreSpirit();
}

/**
 * 纯函数每日金句（渲染进程与主进程 AI 100% 同口径）。
 * - 有效 YYYY-MM-DD 按确定性日期种子返回对应金句；
 * - 缺省或非法日期安全回落 CORE_SPIRIT（无系统时钟副作用）。
 */
export function getDailyQuoteForDate(targetDate?: string): string {
  const seed = parseDailyQuoteSeed(targetDate);
  if (seed === null) {
    return getCoreSpirit();
  }
  return getDailyQuoteForSeed(seed);
}
